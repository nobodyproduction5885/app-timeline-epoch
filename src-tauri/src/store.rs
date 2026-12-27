use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

use crate::timestamp::now;
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    discovery::{DiscoveryIndexOptions, generate_candidate_pairs},
    importer::build_preview,
    model::{
        Claim, ConnectionSuggestion, CreateClaimInput, CreateEvidenceInput, CreateNodeInput,
        CreateTimelineInput, DiscoverConnectionsInput, DiscoveryReport, EpochDataset, EpochNode,
        Evidence, ImportPreview, ImportReport, MergeNodesInput, MergeNodesReport, Timeline,
        TimelineView, UpdateClaimInput, UpdateEvidenceInput, UpdateNodeInput, UpdateTimelineInput,
        WorkspaceSnapshot, WorkspaceStats,
    },
    scoring::ConnectionScorer,
};

struct PendingImport {
    dataset: EpochDataset,
    preview: ImportPreview,
    revision: (u64, i64),
}

pub struct EpochStore {
    conn: Connection,
    pending_import: Option<PendingImport>,
}

fn id() -> String {
    Uuid::new_v4().to_string()
}
fn to_json<T: serde::Serialize>(value: &T) -> Result<String, String> {
    serde_json::to_string(value).map_err(|error| error.to_string())
}
fn parse_doc<T: serde::de::DeserializeOwned>(raw: String) -> Result<T, String> {
    serde_json::from_str(&raw).map_err(|error| format!("Corrupt local EPOCH record: {error}"))
}
fn unique(mut values: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    values.retain(|value| !value.trim().is_empty() && seen.insert(value.trim().to_lowercase()));
    values
}
fn unique_ids(mut values: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    values.retain(|value| !value.is_empty() && seen.insert(value.clone()));
    values
}
fn clamp(value: f64) -> f64 {
    if value.is_finite() {
        value.clamp(0.0, 1.0)
    } else {
        0.0
    }
}
fn pair_key(left: &str, right: &str) -> (String, String) {
    if left <= right {
        (left.to_string(), right.to_string())
    } else {
        (right.to_string(), left.to_string())
    }
}
fn mark_import_metadata(metadata: &mut Value, dataset_title: &str) {
    let mut object = metadata.as_object().cloned().unwrap_or_default();
    object.insert("transport".into(), json!("epoch_import"));
    object.insert("importedAt".into(), json!(now()));
    object.insert("sourceDataset".into(), json!(dataset_title));
    *metadata = Value::Object(object);
}
fn mark_merge_metadata(metadata: &mut Value, duplicate: &EpochNode) {
    let mut object = metadata.as_object().cloned().unwrap_or_default();
    let mut history = object
        .remove("mergeHistory")
        .and_then(|value| value.as_array().cloned())
        .unwrap_or_default();
    history.push(json!({
        "mergedAt": now(),
        "nodeId": duplicate.id,
        "title": duplicate.title,
        "kind": duplicate.kind,
        "yearStart": duplicate.year_start,
        "yearEnd": duplicate.year_end,
        "metadata": duplicate.metadata,
    }));
    object.insert("mergeHistory".into(), Value::Array(history));
    *metadata = Value::Object(object);
}

fn creates_timeline_cycle(
    snapshot: &WorkspaceSnapshot,
    timeline_id: &str,
    child_ids: &[String],
) -> bool {
    let by_id: HashMap<&str, &Timeline> = snapshot
        .timelines
        .iter()
        .map(|timeline| (timeline.id.as_str(), timeline))
        .collect();
    let mut stack = child_ids.to_vec();
    let mut visited = HashSet::new();
    while let Some(current) = stack.pop() {
        if current == timeline_id {
            return true;
        }
        if !visited.insert(current.clone()) {
            continue;
        }
        if let Some(timeline) = by_id.get(current.as_str()) {
            stack.extend(timeline.timeline_ids.iter().cloned());
        }
    }
    false
}

fn refuse_database_sidecars(path: &Path) -> Result<(), String> {
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut sidecar = path.as_os_str().to_owned();
        sidecar.push(suffix);
        match std::fs::symlink_metadata(&sidecar) {
            Ok(_) => {
                return Err(format!(
                    "A SQLite {suffix} file already exists at that name. Choose a fresh database filename."
                ));
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}

fn suggestion_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ConnectionSuggestion> {
    Ok(ConnectionSuggestion {
        id: row.get(0)?,
        subject_id: row.get(1)?,
        object_id: row.get(2)?,
        relation: row.get(3)?,
        score: row.get(4)?,
        reason: row.get(5)?,
        state: row.get(6)?,
        created_at: row.get(7)?,
    })
}

impl EpochStore {
    pub fn open(path: &Path) -> Result<Self, String> {
        if !path.try_exists().map_err(|error| error.to_string())? {
            refuse_database_sidecars(path)?;
        }
        let conn = Connection::open(path)
            .map_err(|error| format!("Could not open EPOCH database: {error}"))?;
        let has_meta: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='epoch_meta')",
            [], |row| row.get(0),
        ).map_err(|error| error.to_string())?;
        if !has_meta {
            let occupied: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%')",
                    [],
                    |row| row.get(0),
                )
                .map_err(|error| error.to_string())?;
            if occupied {
                return Err("The selected SQLite file has no EPOCH schema identity.".into());
            }
        }
        if has_meta {
            let version: Option<String> = conn
                .query_row(
                    "SELECT value FROM epoch_meta WHERE key='schema_version'",
                    [],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|error| error.to_string())?;
            if version.as_deref() != Some("1") {
                return Err(format!(
                    "Unsupported EPOCH workspace schema version: {}.",
                    version.as_deref().unwrap_or("missing")
                ));
            }
        }
        conn.execute_batch(
            "PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;",
        )
        .map_err(|error| error.to_string())?;
        let store = Self {
            conn,
            pending_import: None,
        };
        store.migrate()?;
        Ok(store)
    }

    fn migrate(&self) -> Result<(), String> {
        let tx = self
            .conn
            .unchecked_transaction()
            .map_err(|error| error.to_string())?;
        tx.execute_batch(r#"
            CREATE TABLE IF NOT EXISTS epoch_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS nodes (
                id TEXT PRIMARY KEY,
                title_norm TEXT NOT NULL,
                year_start INTEGER,
                year_end INTEGER,
                doc TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_nodes_title_norm ON nodes(title_norm);
            CREATE INDEX IF NOT EXISTS idx_nodes_year_start ON nodes(year_start);
            CREATE TABLE IF NOT EXISTS claims (
                id TEXT PRIMARY KEY,
                subject_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
                object_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
                relation TEXT NOT NULL,
                confidence REAL NOT NULL,
                doc TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_claims_subject ON claims(subject_id);
            CREATE INDEX IF NOT EXISTS idx_claims_object ON claims(object_id);
            CREATE INDEX IF NOT EXISTS idx_claims_relation ON claims(relation);
            CREATE TABLE IF NOT EXISTS timelines (
                id TEXT PRIMARY KEY,
                title_norm TEXT NOT NULL,
                doc TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_timelines_title ON timelines(title_norm);
            CREATE TABLE IF NOT EXISTS suggestions (
                id TEXT PRIMARY KEY,
                subject_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
                object_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
                relation TEXT NOT NULL,
                score REAL NOT NULL,
                reason TEXT NOT NULL,
                state TEXT NOT NULL,
                created_at TEXT NOT NULL,
                UNIQUE(subject_id, object_id, relation, state)
            );
            INSERT INTO epoch_meta(key, value) VALUES('schema_version', '1') ON CONFLICT(key) DO NOTHING;
        "#).map_err(|error| format!("Could not migrate EPOCH database: {error}"))?;
        tx.commit().map_err(|error| error.to_string())
    }

    pub fn workspace(&self) -> Result<WorkspaceSnapshot, String> {
        let nodes = self.load_nodes()?;
        let claims = self.load_claims()?;
        let timelines = self.load_timelines()?;
        let suggestions = self.load_suggestions()?;
        let stats = WorkspaceStats {
            node_count: nodes.len(),
            claim_count: claims.len(),
            evidence_count: claims.iter().map(|claim| claim.evidence.len()).sum(),
            timeline_count: timelines.len(),
            pending_suggestion_count: suggestions
                .iter()
                .filter(|suggestion| suggestion.state == "pending")
                .count(),
        };
        Ok(WorkspaceSnapshot {
            nodes,
            claims,
            timelines,
            suggestions,
            stats,
        })
    }

    pub fn timeline_view(&self, timeline_id: &str) -> Result<TimelineView, String> {
        crate::trails::resolve_timeline(&self.workspace()?, timeline_id)
    }

    fn load_nodes(&self) -> Result<Vec<EpochNode>, String> {
        let mut statement = self
            .conn
            .prepare("SELECT doc FROM nodes ORDER BY COALESCE(year_start, 2147483647), title_norm")
            .map_err(|error| error.to_string())?;
        let raws = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        raws.into_iter().map(parse_doc).collect()
    }

    fn load_claims(&self) -> Result<Vec<Claim>, String> {
        let mut statement = self
            .conn
            .prepare("SELECT doc FROM claims ORDER BY created_at, id")
            .map_err(|error| error.to_string())?;
        let raws = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        raws.into_iter().map(parse_doc).collect()
    }

    fn load_timelines(&self) -> Result<Vec<Timeline>, String> {
        let mut statement = self
            .conn
            .prepare("SELECT doc FROM timelines ORDER BY title_norm")
            .map_err(|error| error.to_string())?;
        let raws = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        let mut timelines = raws
            .into_iter()
            .map(parse_doc)
            .collect::<Result<Vec<Timeline>, String>>()?;
        timelines.sort_by_key(|timeline| !timeline.featured);
        Ok(timelines)
    }

    fn load_suggestions(&self) -> Result<Vec<ConnectionSuggestion>, String> {
        let mut statement = self.conn.prepare("SELECT id, subject_id, object_id, relation, score, reason, state, created_at FROM suggestions ORDER BY CASE state WHEN 'pending' THEN 0 ELSE 1 END, score DESC, subject_id, object_id, id").map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], suggestion_row)
            .map_err(|error| error.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())
    }

    fn node_exists(&self, node_id: &str) -> Result<bool, String> {
        self.conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM nodes WHERE id = ?1)",
                [node_id],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|error| error.to_string())
    }
    fn load_node(&self, node_id: &str) -> Result<EpochNode, String> {
        self.conn
            .query_row("SELECT doc FROM nodes WHERE id=?1", [node_id], |row| {
                row.get::<_, String>(0)
            })
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "Node not found.".to_string())
            .and_then(parse_doc)
    }
    fn load_claim(&self, claim_id: &str) -> Result<Claim, String> {
        self.conn
            .query_row("SELECT doc FROM claims WHERE id=?1", [claim_id], |row| {
                row.get::<_, String>(0)
            })
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "Claim not found.".to_string())
            .and_then(parse_doc)
    }
    fn load_timeline(&self, timeline_id: &str) -> Result<Timeline, String> {
        self.conn
            .query_row(
                "SELECT doc FROM timelines WHERE id=?1",
                [timeline_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "Timeline not found.".to_string())
            .and_then(parse_doc)
    }

    fn put_node_tx(tx: &Transaction<'_>, node: &EpochNode) -> Result<(), String> {
        tx.execute("INSERT INTO nodes(id, title_norm, year_start, year_end, doc, updated_at) VALUES(?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(id) DO UPDATE SET title_norm=excluded.title_norm, year_start=excluded.year_start, year_end=excluded.year_end, doc=excluded.doc, updated_at=excluded.updated_at", params![node.id, crate::importer::normalize(&node.title), node.year_start, node.year_end, to_json(node)?, node.updated_at]).map_err(|error| error.to_string())?;
        Ok(())
    }
    fn put_claim_tx(tx: &Transaction<'_>, claim: &Claim) -> Result<(), String> {
        tx.execute("INSERT INTO claims(id, subject_id, object_id, relation, confidence, doc, created_at) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT(id) DO UPDATE SET subject_id=excluded.subject_id, object_id=excluded.object_id, relation=excluded.relation, confidence=excluded.confidence, doc=excluded.doc", params![claim.id, claim.subject_id, claim.object_id, claim.relation, claim.confidence, to_json(claim)?, claim.created_at]).map_err(|error| error.to_string())?;
        Ok(())
    }
    fn put_timeline_tx(tx: &Transaction<'_>, timeline: &Timeline) -> Result<(), String> {
        tx.execute("INSERT INTO timelines(id, title_norm, doc, updated_at) VALUES(?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET title_norm=excluded.title_norm, doc=excluded.doc, updated_at=excluded.updated_at", params![timeline.id, crate::importer::normalize(&timeline.title), to_json(timeline)?, timeline.updated_at]).map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn create_node(&mut self, input: CreateNodeInput) -> Result<EpochNode, String> {
        if input.title.trim().is_empty() {
            return Err("Node title is required.".into());
        }
        let timestamp = now();
        let node = EpochNode {
            id: id(),
            kind: input.kind,
            title: input.title.trim().to_string(),
            description: input.description.trim().to_string(),
            year_start: input.year_start,
            year_end: input.year_end,
            date_start: None,
            date_end: None,
            temporal_precision: if input.year_start.is_some() {
                "year".into()
            } else {
                "unknown".into()
            },
            temporal_certainty: if input.year_start.is_some() { 0.8 } else { 0.0 },
            aliases: unique(input.aliases),
            tags: unique(input.tags),
            metadata: json!({}),
            created_at: timestamp.clone(),
            updated_at: timestamp,
        };
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        Self::put_node_tx(&tx, &node)?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(node)
    }

    pub fn update_node(
        &mut self,
        node_id: &str,
        input: UpdateNodeInput,
    ) -> Result<EpochNode, String> {
        if input.title.trim().is_empty() {
            return Err("Node title is required.".into());
        }
        let mut node = self.load_node(node_id)?;
        node.kind = input.kind;
        node.title = input.title.trim().to_string();
        node.description = input.description.trim().to_string();
        node.year_start = input.year_start;
        node.year_end = input.year_end;
        node.date_start = input.date_start.filter(|value| !value.trim().is_empty());
        node.date_end = input.date_end.filter(|value| !value.trim().is_empty());
        node.temporal_precision = if input.temporal_precision.trim().is_empty() {
            if node.year_start.is_some() {
                "year".into()
            } else {
                "unknown".into()
            }
        } else {
            input.temporal_precision
        };
        node.temporal_certainty = clamp(input.temporal_certainty);
        node.aliases = unique(input.aliases);
        node.tags = unique(input.tags);
        node.updated_at = now();
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        Self::put_node_tx(&tx, &node)?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(node)
    }

    pub fn merge_nodes(&mut self, input: MergeNodesInput) -> Result<MergeNodesReport, String> {
        if input.primary_node_id == input.duplicate_node_id {
            return Err("Primary and duplicate node must be different.".into());
        }
        let mut primary = self.load_node(&input.primary_node_id)?;
        let duplicate = self.load_node(&input.duplicate_node_id)?;
        let claims = self.load_claims()?;
        let timelines = self.load_timelines()?;
        let suggestions = self.load_suggestions()?;

        primary.aliases = unique(
            primary
                .aliases
                .into_iter()
                .chain(duplicate.aliases.iter().cloned())
                .chain(std::iter::once(duplicate.title.clone()))
                .collect(),
        );
        primary.tags = unique(
            primary
                .tags
                .into_iter()
                .chain(duplicate.tags.iter().cloned())
                .collect(),
        );
        if primary.description.trim().is_empty() && !duplicate.description.trim().is_empty() {
            primary.description = duplicate.description.clone();
        }
        if primary.year_start.is_none() {
            primary.year_start = duplicate.year_start;
        }
        if primary.year_end.is_none() {
            primary.year_end = duplicate.year_end;
        }
        if primary.date_start.is_none() {
            primary.date_start = duplicate.date_start.clone();
        }
        if primary.date_end.is_none() {
            primary.date_end = duplicate.date_end.clone();
        }
        if primary.temporal_precision == "unknown" && duplicate.temporal_precision != "unknown" {
            primary.temporal_precision = duplicate.temporal_precision.clone();
        }
        primary.temporal_certainty = primary
            .temporal_certainty
            .max(duplicate.temporal_certainty)
            .clamp(0.0, 1.0);
        mark_merge_metadata(&mut primary.metadata, &duplicate);
        primary.updated_at = now();

        let mut report = MergeNodesReport {
            primary_node: primary.clone(),
            claims_remapped: 0,
            claims_dropped: 0,
            timelines_updated: 0,
            suggestions_remapped: 0,
            suggestions_dropped: 0,
        };
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        Self::put_node_tx(&tx, &primary)?;

        for mut claim in claims {
            let touches_duplicate =
                claim.subject_id == duplicate.id || claim.object_id == duplicate.id;
            if !touches_duplicate {
                continue;
            }
            if claim.subject_id == duplicate.id {
                claim.subject_id = primary.id.clone();
            }
            if claim.object_id == duplicate.id {
                claim.object_id = primary.id.clone();
            }
            if claim.subject_id == claim.object_id {
                tx.execute("DELETE FROM claims WHERE id=?1", [&claim.id])
                    .map_err(|error| error.to_string())?;
                report.claims_dropped += 1;
                continue;
            }
            Self::put_claim_tx(&tx, &claim)?;
            report.claims_remapped += 1;
        }

        for mut timeline in timelines {
            if !timeline
                .node_ids
                .iter()
                .any(|node_id| node_id == &duplicate.id)
            {
                continue;
            }
            timeline.node_ids = unique_ids(
                timeline
                    .node_ids
                    .into_iter()
                    .map(|node_id| {
                        if node_id == duplicate.id {
                            primary.id.clone()
                        } else {
                            node_id
                        }
                    })
                    .collect(),
            );
            timeline.updated_at = now();
            Self::put_timeline_tx(&tx, &timeline)?;
            report.timelines_updated += 1;
        }

        for mut suggestion in suggestions {
            if suggestion.subject_id != duplicate.id && suggestion.object_id != duplicate.id {
                continue;
            }
            tx.execute("DELETE FROM suggestions WHERE id=?1", [&suggestion.id])
                .map_err(|error| error.to_string())?;
            if suggestion.subject_id == duplicate.id {
                suggestion.subject_id = primary.id.clone();
            }
            if suggestion.object_id == duplicate.id {
                suggestion.object_id = primary.id.clone();
            }
            if suggestion.subject_id == suggestion.object_id {
                report.suggestions_dropped += 1;
                continue;
            }
            let inserted = tx.execute(
                "INSERT OR IGNORE INTO suggestions(id, subject_id, object_id, relation, score, reason, state, created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
                params![suggestion.id, suggestion.subject_id, suggestion.object_id, suggestion.relation, suggestion.score, suggestion.reason, suggestion.state, suggestion.created_at],
            ).map_err(|error| error.to_string())?;
            if inserted == 1 {
                report.suggestions_remapped += 1;
            } else {
                report.suggestions_dropped += 1;
            }
        }

        tx.execute("DELETE FROM nodes WHERE id=?1", [&duplicate.id])
            .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;
        report.primary_node = primary;
        Ok(report)
    }

    pub fn create_claim(&mut self, input: CreateClaimInput) -> Result<Claim, String> {
        if input.subject_id == input.object_id {
            return Err("A claim cannot connect a node to itself.".into());
        }
        if !self.node_exists(&input.subject_id)? || !self.node_exists(&input.object_id)? {
            return Err("Both claim endpoints must exist.".into());
        }
        let claim_id = id();
        let evidence = input
            .evidence
            .into_iter()
            .map(|entry| Evidence {
                id: id(),
                claim_id: claim_id.clone(),
                kind: entry.kind,
                label: entry.label.trim().to_string(),
                url: entry.url,
                citation: entry.citation,
                quote: entry.quote,
                source_date: entry.source_date,
                confidence: clamp(entry.confidence),
                metadata: json!({}),
            })
            .collect();
        let claim = Claim {
            id: claim_id,
            subject_id: input.subject_id,
            relation: input.relation,
            object_id: input.object_id,
            status: input.status,
            provenance: input.provenance,
            confidence: clamp(input.confidence),
            summary: input.summary.trim().to_string(),
            evidence,
            metadata: json!({}),
            created_at: now(),
        };
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        Self::put_claim_tx(&tx, &claim)?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(claim)
    }

    pub fn update_claim(
        &mut self,
        claim_id: &str,
        input: UpdateClaimInput,
    ) -> Result<Claim, String> {
        let mut claim = self.load_claim(claim_id)?;
        claim.relation = input.relation;
        claim.status = input.status;
        claim.provenance = input.provenance;
        claim.confidence = clamp(input.confidence);
        claim.summary = input.summary.trim().to_string();
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        Self::put_claim_tx(&tx, &claim)?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(claim)
    }

    pub fn create_evidence(
        &mut self,
        claim_id: &str,
        input: CreateEvidenceInput,
    ) -> Result<Evidence, String> {
        let mut claim = self.load_claim(claim_id)?;
        let evidence = Evidence {
            id: id(),
            claim_id: claim.id.clone(),
            kind: input.kind,
            label: input.label.trim().to_string(),
            url: input.url.filter(|value| !value.trim().is_empty()),
            citation: input.citation.filter(|value| !value.trim().is_empty()),
            quote: input.quote.filter(|value| !value.trim().is_empty()),
            source_date: input.source_date.filter(|value| !value.trim().is_empty()),
            confidence: clamp(input.confidence),
            metadata: json!({}),
        };
        claim.evidence.push(evidence.clone());
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        Self::put_claim_tx(&tx, &claim)?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(evidence)
    }

    pub fn update_evidence(
        &mut self,
        claim_id: &str,
        evidence_id: &str,
        input: UpdateEvidenceInput,
    ) -> Result<Evidence, String> {
        let mut claim = self.load_claim(claim_id)?;
        let evidence = claim
            .evidence
            .iter_mut()
            .find(|entry| entry.id == evidence_id)
            .ok_or_else(|| "Evidence item not found on this claim.".to_string())?;
        evidence.kind = input.kind;
        evidence.label = input.label.trim().to_string();
        evidence.url = input.url.filter(|value| !value.trim().is_empty());
        evidence.citation = input.citation.filter(|value| !value.trim().is_empty());
        evidence.quote = input.quote.filter(|value| !value.trim().is_empty());
        evidence.source_date = input.source_date.filter(|value| !value.trim().is_empty());
        evidence.confidence = clamp(input.confidence);
        let updated = evidence.clone();
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        Self::put_claim_tx(&tx, &claim)?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(updated)
    }

    pub fn delete_evidence(&mut self, claim_id: &str, evidence_id: &str) -> Result<(), String> {
        let mut claim = self.load_claim(claim_id)?;
        let before = claim.evidence.len();
        claim.evidence.retain(|entry| entry.id != evidence_id);
        if claim.evidence.len() == before {
            return Err("Evidence item not found on this claim.".into());
        }
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        Self::put_claim_tx(&tx, &claim)?;
        tx.commit().map_err(|error| error.to_string())
    }

    pub fn create_timeline(&mut self, input: CreateTimelineInput) -> Result<Timeline, String> {
        if input.title.trim().is_empty() {
            return Err("Timeline title is required.".into());
        }
        let snapshot = self.workspace()?;
        let valid_nodes: HashSet<_> = snapshot.nodes.iter().map(|node| node.id.as_str()).collect();
        let valid_timelines: HashSet<_> = snapshot
            .timelines
            .iter()
            .map(|timeline| timeline.id.as_str())
            .collect();
        let timestamp = now();
        let timeline = Timeline {
            id: id(),
            title: input.title.trim().to_string(),
            description: input.description.trim().to_string(),
            node_ids: unique_ids(
                input
                    .node_ids
                    .into_iter()
                    .filter(|node_id| valid_nodes.contains(node_id.as_str()))
                    .collect(),
            ),
            timeline_ids: unique_ids(
                input
                    .timeline_ids
                    .into_iter()
                    .filter(|timeline_id| valid_timelines.contains(timeline_id.as_str()))
                    .collect(),
            ),
            query_tags: unique(input.query_tags),
            featured: input.featured,
            created_at: timestamp.clone(),
            updated_at: timestamp,
        };
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        Self::put_timeline_tx(&tx, &timeline)?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(timeline)
    }

    pub fn update_timeline(
        &mut self,
        timeline_id: &str,
        input: UpdateTimelineInput,
    ) -> Result<Timeline, String> {
        if input.title.trim().is_empty() {
            return Err("Timeline title is required.".into());
        }
        let snapshot = self.workspace()?;
        let mut timeline = self.load_timeline(timeline_id)?;
        let valid_nodes: HashSet<_> = snapshot.nodes.iter().map(|node| node.id.as_str()).collect();
        let valid_timelines: HashSet<_> = snapshot
            .timelines
            .iter()
            .map(|entry| entry.id.as_str())
            .collect();
        let child_ids = unique_ids(
            input
                .timeline_ids
                .into_iter()
                .filter(|child_id| {
                    child_id != timeline_id && valid_timelines.contains(child_id.as_str())
                })
                .collect(),
        );
        if creates_timeline_cycle(&snapshot, timeline_id, &child_ids) {
            return Err("Timeline nesting would create a cycle.".into());
        }
        timeline.title = input.title.trim().to_string();
        timeline.description = input.description.trim().to_string();
        timeline.node_ids = unique_ids(
            input
                .node_ids
                .into_iter()
                .filter(|node_id| valid_nodes.contains(node_id.as_str()))
                .collect(),
        );
        timeline.timeline_ids = child_ids;
        timeline.query_tags = unique(input.query_tags);
        timeline.featured = input.featured;
        timeline.updated_at = now();
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        Self::put_timeline_tx(&tx, &timeline)?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(timeline)
    }

    pub fn delete_node(&mut self, node_id: &str) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        tx.execute("DELETE FROM nodes WHERE id = ?1", [node_id])
            .map_err(|error| error.to_string())?;
        let mut statement = tx
            .prepare("SELECT doc FROM timelines")
            .map_err(|error| error.to_string())?;
        let raws = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        drop(statement);
        for raw in raws {
            let mut timeline: Timeline = parse_doc(raw)?;
            let before = timeline.node_ids.len();
            timeline.node_ids.retain(|id| id != node_id);
            if timeline.node_ids.len() != before {
                timeline.updated_at = now();
                Self::put_timeline_tx(&tx, &timeline)?;
            }
        }
        tx.commit().map_err(|error| error.to_string())
    }

    pub fn delete_claim(&mut self, claim_id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM claims WHERE id = ?1", [claim_id])
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn delete_timeline(&mut self, timeline_id: &str) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        tx.execute("DELETE FROM timelines WHERE id = ?1", [timeline_id])
            .map_err(|error| error.to_string())?;
        let mut statement = tx
            .prepare("SELECT doc FROM timelines")
            .map_err(|error| error.to_string())?;
        let raws = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        drop(statement);
        for raw in raws {
            let mut timeline: Timeline = parse_doc(raw)?;
            let before = timeline.timeline_ids.len();
            timeline.timeline_ids.retain(|id| id != timeline_id);
            if timeline.timeline_ids.len() != before {
                timeline.updated_at = now();
                Self::put_timeline_tx(&tx, &timeline)?;
            }
        }
        tx.commit().map_err(|error| error.to_string())
    }

    /// Build a consistent standalone SQLite backup. The final name appears only
    /// after validation and cannot replace an existing file.
    pub fn backup_to_new(&self, destination: &Path) -> Result<(), String> {
        use std::fs::{self, OpenOptions};
        let parent = destination
            .parent()
            .filter(|_| destination.is_absolute())
            .ok_or("Choose an absolute backup filename.")?;
        if destination.exists() {
            return Err(
                "A file already exists at that location. Choose a new backup filename.".into(),
            );
        }
        refuse_database_sidecars(destination)?;
        let temporary = parent.join(format!(".epoch-backup-{}.partial", Uuid::new_v4()));
        let file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temporary)
            .map_err(|err| format!("Cannot create the backup: {err}"))?;
        let result = (|| {
            let path = temporary
                .to_str()
                .ok_or("The backup destination is not valid Unicode.")?;
            self.conn
                .execute("VACUUM INTO ?1", [path])
                .map_err(|err| err.to_string())?;
            let copy =
                Connection::open_with_flags(&temporary, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                    .map_err(|err| err.to_string())?;
            let integrity: String = copy
                .query_row("PRAGMA quick_check", [], |row| row.get(0))
                .map_err(|err| err.to_string())?;
            if integrity != "ok" {
                return Err(format!("Backup integrity check failed: {integrity}"));
            }
            drop(copy);
            file.sync_all().map_err(|err| err.to_string())?;
            refuse_database_sidecars(destination)?;
            fs::hard_link(&temporary, destination)
                .map_err(|err| format!("Cannot publish the backup. Choose a new filename on a filesystem supporting hard links. {err}"))
        })();
        drop(file);
        // This operation owns only the exclusively created staging name.
        let cleanup = fs::remove_file(&temporary);
        result?;
        cleanup.map_err(|err| format!("Backup saved, but its temporary link remains: {err}"))
    }

    pub fn export_dataset(&self) -> Result<EpochDataset, String> {
        let snapshot = self.workspace()?;
        Ok(EpochDataset {
            schema: "nobodyworld.epoch".into(),
            version: 1,
            title: "EPOCH workspace export".into(),
            description: "Portable local EPOCH temporal graph dataset.".into(),
            exported_at: now(),
            nodes: snapshot.nodes,
            claims: snapshot.claims,
            timelines: snapshot.timelines,
        })
    }

    pub fn erase_all(&mut self) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(|error| error.to_string())?;
        tx.execute("DELETE FROM suggestions", [])
            .map_err(|error| error.to_string())?;
        tx.execute("DELETE FROM claims", [])
            .map_err(|error| error.to_string())?;
        tx.execute("DELETE FROM timelines", [])
            .map_err(|error| error.to_string())?;
        tx.execute("DELETE FROM nodes", [])
            .map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())
    }

    pub fn discover_connections(
        &mut self,
        input: DiscoverConnectionsInput,
    ) -> Result<DiscoveryReport, String> {
        let read = self
            .conn
            .unchecked_transaction()
            .map_err(|error| error.to_string())?;
        let revision = self.import_revision()?;
        let snapshot = self.workspace()?;
        read.commit().map_err(|error| error.to_string())?;
        let started = std::time::Instant::now();
        let threshold = clamp(input.min_score).max(0.05);
        let max_suggestions = input.max_suggestions.clamp(1, 5000);
        let generation = generate_candidate_pairs(&snapshot, DiscoveryIndexOptions::default());
        let generation_micros = started.elapsed().as_micros() as u64;
        let score_started = std::time::Instant::now();
        let scorer = ConnectionScorer::new(snapshot.nodes.iter());
        let candidate_pairs_generated = generation.pairs.len();
        let reduction_percent = if generation.total_possible_pairs == 0 {
            0.0
        } else {
            ((1.0 - candidate_pairs_generated as f64 / generation.total_possible_pairs as f64)
                * 100.0)
                .clamp(0.0, 100.0)
        };
        let mut report = DiscoveryReport {
            generation_micros,
            strategy: generation.strategy.to_string(),
            total_possible_pairs: generation.total_possible_pairs,
            candidate_pairs_generated,
            skipped_high_frequency_buckets: generation.skipped_high_frequency_buckets,
            reduction_percent,
            ..DiscoveryReport::default()
        };

        let mut connected: HashSet<(String, String)> = snapshot
            .claims
            .iter()
            .map(|claim| pair_key(&claim.subject_id, &claim.object_id))
            .collect();
        connected.extend(
            snapshot
                .suggestions
                .iter()
                .map(|suggestion| pair_key(&suggestion.subject_id, &suggestion.object_id)),
        );
        let node_by_id: HashMap<&str, &EpochNode> = snapshot
            .nodes
            .iter()
            .map(|node| (node.id.as_str(), node))
            .collect();
        let mut candidates: Vec<(f64, String, String, String)> = Vec::new();

        let ranked = |a: &(f64, String, String, String), b: &(f64, String, String, String)| {
            b.0.total_cmp(&a.0)
                .then_with(|| a.1.cmp(&b.1))
                .then_with(|| a.2.cmp(&b.2))
        };
        for (left_id, right_id) in generation.pairs {
            report.pairs_scanned += 1;
            let key = pair_key(&left_id, &right_id);
            if connected.contains(&key) {
                report.skipped_existing_connections += 1;
                continue;
            }
            let Some(left) = node_by_id.get(left_id.as_str()).copied() else {
                continue;
            };
            let Some(right) = node_by_id.get(right_id.as_str()).copied() else {
                continue;
            };
            let (score, reason) = scorer.score(left, right);
            if score < threshold {
                continue;
            }
            let (subject, object) = match (left.year_start, right.year_start) {
                (Some(a), Some(b)) if a > b => (&right.id, &left.id),
                _ => (&left.id, &right.id),
            };
            candidates.push((score, subject.clone(), object.clone(), reason));
            if candidates.len() == 2 * max_suggestions {
                candidates.select_nth_unstable_by(max_suggestions, ranked);
                candidates.truncate(max_suggestions);
            }
        }

        candidates.sort_by(ranked);
        report.score_and_rank_micros = score_started.elapsed().as_micros() as u64;
        let persist_started = std::time::Instant::now();
        let tx = Transaction::new_unchecked(&self.conn, rusqlite::TransactionBehavior::Immediate)
            .map_err(|error| error.to_string())?;
        if self.import_revision()? != revision {
            return Err("The workspace changed during discovery. Run discovery again to review current records.".into());
        }
        for (score, subject_id, object_id, reason) in candidates.into_iter().take(max_suggestions) {
            let inserted = tx.execute("INSERT OR IGNORE INTO suggestions(id, subject_id, object_id, relation, score, reason, state, created_at) VALUES(?1,?2,?3,'associated_with',?4,?5,'pending',?6)", params![id(), subject_id, object_id, score, reason, now()]).map_err(|error| error.to_string())?;
            report.suggestions_added += inserted;
        }
        tx.commit().map_err(|error| error.to_string())?;
        report.persistence_micros = persist_started.elapsed().as_micros() as u64;
        Ok(report)
    }

    fn import_revision(&self) -> Result<(u64, i64), String> {
        // SQLite tracks this connection's writes and other connections' commits separately.
        let external = self
            .conn
            .query_row("PRAGMA data_version", [], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        Ok((self.conn.total_changes(), external))
    }

    pub fn preview_import(&mut self, dataset: EpochDataset) -> Result<ImportPreview, String> {
        let tx = self
            .conn
            .unchecked_transaction()
            .map_err(|error| error.to_string())?;
        let revision = self.import_revision()?;
        let preview = build_preview(&self.workspace()?, &dataset)?;
        tx.commit().map_err(|error| error.to_string())?;
        self.pending_import = if preview.conflicts.is_empty() {
            Some(PendingImport {
                dataset,
                preview: preview.clone(),
                revision,
            })
        } else {
            None
        };
        Ok(preview)
    }

    pub fn discard_import(&mut self, review_id: &str) {
        if self
            .pending_import
            .as_ref()
            .is_some_and(|r| r.preview.review_id == review_id)
        {
            self.pending_import = None;
        }
    }

    pub fn commit_import(&mut self, review_id: &str) -> Result<ImportReport, String> {
        let reviewed = self
            .pending_import
            .as_ref()
            .filter(|r| r.preview.review_id == review_id)
            .ok_or(
                "This import review has expired. Cancel and reopen the file for a new review.",
            )?;
        let tx = Transaction::new_unchecked(&self.conn, rusqlite::TransactionBehavior::Immediate)
            .map_err(|error| error.to_string())?;
        if self.import_revision()? != reviewed.revision {
            return Err("The workspace changed after this preview. Cancel and reopen the file to review the current matches.".into());
        }
        let dataset = &reviewed.dataset;
        let preview = &reviewed.preview;
        let before = self.workspace()?;
        let mut report = ImportReport {
            conflicts: preview.conflicts.clone(),
            ..ImportReport::default()
        };
        let exact: HashMap<&str, &str> = preview
            .exact_matches
            .iter()
            .map(|item| (item.incoming_id.as_str(), item.existing_id.as_str()))
            .collect();
        let existing_ids: HashSet<String> =
            before.nodes.iter().map(|node| node.id.clone()).collect();
        let mut node_map: HashMap<String, String> = HashMap::new();

        for incoming in &dataset.nodes {
            if let Some(existing_id) = exact.get(incoming.id.as_str()) {
                let existing = before
                    .nodes
                    .iter()
                    .find(|node| node.id == *existing_id)
                    .ok_or_else(|| "Exact import match disappeared.".to_string())?;
                let mut merged = existing.clone();
                merged.aliases = unique(
                    merged
                        .aliases
                        .into_iter()
                        .chain(incoming.aliases.iter().cloned())
                        .chain(std::iter::once(incoming.title.clone()))
                        .collect(),
                );
                merged.tags = unique(
                    merged
                        .tags
                        .into_iter()
                        .chain(incoming.tags.iter().cloned())
                        .collect(),
                );
                if merged.description.trim().is_empty() && !incoming.description.trim().is_empty() {
                    merged.description = incoming.description.clone();
                }
                if merged.year_start.is_none() {
                    merged.year_start = incoming.year_start;
                }
                if merged.year_end.is_none() {
                    merged.year_end = incoming.year_end;
                }
                merged.temporal_certainty = merged
                    .temporal_certainty
                    .max(incoming.temporal_certainty)
                    .clamp(0.0, 1.0);
                mark_import_metadata(&mut merged.metadata, &dataset.title);
                merged.updated_at = now();
                Self::put_node_tx(&tx, &merged)?;
                node_map.insert(incoming.id.clone(), merged.id.clone());
                report.nodes_merged += 1;
            } else {
                let mut node = incoming.clone();
                if existing_ids.contains(&node.id) || node.id.trim().is_empty() {
                    node.id = id();
                }
                node.aliases = unique(node.aliases);
                node.tags = unique(node.tags);
                mark_import_metadata(&mut node.metadata, &dataset.title);
                node.updated_at = now();
                if node.created_at.trim().is_empty() {
                    node.created_at = node.updated_at.clone();
                }
                Self::put_node_tx(&tx, &node)?;
                node_map.insert(incoming.id.clone(), node.id.clone());
                report.nodes_added += 1;
            }
        }

        let claim_ids: HashSet<String> =
            before.claims.iter().map(|claim| claim.id.clone()).collect();
        for incoming in &dataset.claims {
            let Some(subject_id) = node_map.get(&incoming.subject_id).cloned().or_else(|| {
                if existing_ids.contains(&incoming.subject_id) {
                    Some(incoming.subject_id.clone())
                } else {
                    None
                }
            }) else {
                report
                    .conflicts
                    .push(format!("Claim '{}' subject is missing.", incoming.id));
                continue;
            };
            let Some(object_id) = node_map.get(&incoming.object_id).cloned().or_else(|| {
                if existing_ids.contains(&incoming.object_id) {
                    Some(incoming.object_id.clone())
                } else {
                    None
                }
            }) else {
                report
                    .conflicts
                    .push(format!("Claim '{}' object is missing.", incoming.id));
                continue;
            };
            if subject_id == object_id {
                report.conflicts.push(format!(
                    "Claim '{}' collapsed to one merged node and was skipped.",
                    incoming.id
                ));
                continue;
            }
            // Preview already verified all content for an existing claim ID.
            // Independent assertions can legitimately share endpoints and type.
            if claim_ids.contains(&incoming.id) {
                continue;
            }
            let mut claim = incoming.clone();
            claim.subject_id = subject_id;
            claim.object_id = object_id;
            mark_import_metadata(&mut claim.metadata, &dataset.title);
            claim.created_at = if claim.created_at.trim().is_empty() {
                now()
            } else {
                claim.created_at.clone()
            };
            claim.evidence = claim
                .evidence
                .into_iter()
                .map(|mut evidence| {
                    if evidence.id.trim().is_empty() {
                        evidence.id = id();
                    }
                    evidence.claim_id = claim.id.clone();
                    mark_import_metadata(&mut evidence.metadata, &dataset.title);
                    evidence
                })
                .collect();
            Self::put_claim_tx(&tx, &claim)?;
            report.claims_added += 1;
        }

        let existing_timeline_ids: HashSet<String> = before
            .timelines
            .iter()
            .map(|timeline| timeline.id.clone())
            .collect();
        let mut timeline_map = HashMap::new();
        for timeline in &dataset.timelines {
            timeline_map.insert(
                timeline.id.clone(),
                if existing_timeline_ids.contains(&timeline.id) || timeline.id.trim().is_empty() {
                    id()
                } else {
                    timeline.id.clone()
                },
            );
        }
        for incoming in &dataset.timelines {
            let mut timeline = incoming.clone();
            timeline.id = timeline_map[&incoming.id].clone();
            timeline.node_ids = unique_ids(
                incoming
                    .node_ids
                    .iter()
                    .filter_map(|node_id| {
                        node_map.get(node_id).cloned().or_else(|| {
                            if existing_ids.contains(node_id) {
                                Some(node_id.clone())
                            } else {
                                None
                            }
                        })
                    })
                    .collect(),
            );
            timeline.timeline_ids = unique_ids(
                incoming
                    .timeline_ids
                    .iter()
                    .filter_map(|timeline_id| {
                        timeline_map.get(timeline_id).cloned().or_else(|| {
                            if existing_timeline_ids.contains(timeline_id) {
                                Some(timeline_id.clone())
                            } else {
                                None
                            }
                        })
                    })
                    .filter(|child| child != &timeline.id)
                    .collect(),
            );
            timeline.query_tags = unique(timeline.query_tags);
            timeline.updated_at = now();
            if timeline.created_at.trim().is_empty() {
                timeline.created_at = timeline.updated_at.clone();
            }
            Self::put_timeline_tx(&tx, &timeline)?;
            report.timelines_added += 1;
        }

        for candidate in &preview.candidate_connections {
            let Some(subject_id) = node_map.get(&candidate.subject_id).cloned() else {
                continue;
            };
            let object_id = &candidate.object_id;
            if &subject_id == object_id {
                continue;
            }
            let inserted = tx.execute("INSERT OR IGNORE INTO suggestions(id, subject_id, object_id, relation, score, reason, state, created_at) VALUES(?1,?2,?3,?4,?5,?6,'pending',?7)", params![id(), subject_id, object_id, candidate.relation, candidate.score, candidate.reason, now()]).map_err(|error| error.to_string())?;
            report.suggestions_added += inserted;
        }
        tx.commit().map_err(|error| error.to_string())?;
        self.pending_import = None;
        Ok(report)
    }

    pub fn accept_suggestion(
        &mut self,
        suggestion_id: &str,
        relation: String,
        confidence: f64,
    ) -> Result<Claim, String> {
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|error| error.to_string())?;
        let row: Option<(String, String, String, f64)> = tx
            .query_row(
                "UPDATE suggestions SET state='accepted' WHERE id=?1 AND state='pending'
             RETURNING subject_id, object_id, reason, score",
                [suggestion_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let Some((subject_id, object_id, reason, score)) = row else {
            return Err("Connection suggestion is no longer pending.".into());
        };
        let claim = Claim {
            id: id(),
            subject_id,
            relation,
            object_id,
            status: "hypothesis".into(),
            provenance: "user_asserted".into(),
            confidence: clamp(if confidence.is_finite() {
                confidence
            } else {
                score
            }),
            summary: reason,
            evidence: Vec::new(),
            metadata: json!({"acceptedFromSuggestion": suggestion_id}),
            created_at: now(),
        };
        Self::put_claim_tx(&tx, &claim)?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(claim)
    }

    pub fn dismiss_suggestion(
        &mut self,
        suggestion_id: &str,
    ) -> Result<ConnectionSuggestion, String> {
        self.conn
            .query_row(
                "UPDATE suggestions SET state='dismissed' WHERE id=?1 AND state='pending'
             RETURNING id, subject_id, object_id, relation, score, reason, state, created_at",
                [suggestion_id],
                suggestion_row,
            )
            .optional()
            .map_err(|error| error.to_string())?
            .ok_or_else(|| "Connection suggestion is no longer pending.".to_owned())
    }
}
