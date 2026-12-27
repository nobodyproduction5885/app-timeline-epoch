use std::collections::{HashMap, HashSet};

use crate::timestamp::now;
use serde_json::Value;
use uuid::Uuid;

use crate::model::{
    ConnectionSuggestion, EpochDataset, EpochNode, ImportMatch, ImportPreview, WorkspaceSnapshot,
};

const NODE_KINDS: &[&str] = &[
    "event",
    "idea",
    "invention",
    "person",
    "place",
    "organization",
    "artifact",
    "publication",
    "technology",
    "movement",
    "milestone",
    "dataset",
    "other",
];
const RELATIONS: &[&str] = &[
    "precedes",
    "contemporaneous_with",
    "influenced",
    "enabled",
    "contributed_to",
    "derived_from",
    "adopted",
    "transmitted_to",
    "correlates_with",
    "caused",
    "resulted_in",
    "supports",
    "contradicts",
    "disputes",
    "independently_developed",
    "part_of",
    "responds_to",
    "references",
    "associated_with",
];
const CLAIM_STATUSES: &[&str] = &[
    "established",
    "supported",
    "hypothesis",
    "disputed",
    "rejected",
];
const PROVENANCE: &[&str] = &[
    "user_asserted",
    "source_asserted",
    "imported",
    "algorithm_inferred",
    "ai_suggested",
];
const EVIDENCE_KINDS: &[&str] = &[
    "citation",
    "document",
    "dataset",
    "artifact",
    "testimony",
    "observation",
    "analysis",
    "link",
];
const TEMPORAL_PRECISIONS: &[&str] = &[
    "exact", "day", "month", "year", "decade", "century", "range", "unknown",
];
const CANONICAL_METADATA_KEYS: &[&str] =
    &["canonicalId", "wikidata", "doi", "isbn", "orcid", "sameAs"];

pub fn normalize(value: &str) -> String {
    value
        .chars()
        .flat_map(char::to_lowercase)
        .filter(|character| character.is_alphanumeric())
        .collect()
}

pub fn identity_keys(node: &EpochNode) -> HashSet<String> {
    std::iter::once(&node.title)
        .chain(node.aliases.iter())
        .map(|value| normalize(value))
        .filter(|value| !value.is_empty())
        .collect()
}

pub(crate) fn metadata_identity_keys(node: &EpochNode) -> HashSet<String> {
    let mut keys = HashSet::new();
    let Some(object) = node.metadata.as_object() else {
        return keys;
    };
    for field in CANONICAL_METADATA_KEYS {
        let Some(value) = object.get(*field) else {
            continue;
        };
        match value {
            Value::String(raw) if !raw.trim().is_empty() => {
                keys.insert(format!(
                    "{}:{}",
                    field.to_lowercase(),
                    raw.trim().to_lowercase()
                ));
            }
            Value::Array(values) => {
                for entry in values {
                    if let Value::String(raw) = entry {
                        if !raw.trim().is_empty() {
                            keys.insert(format!(
                                "{}:{}",
                                field.to_lowercase(),
                                raw.trim().to_lowercase()
                            ));
                        }
                    }
                }
            }
            _ => {}
        }
    }
    keys
}

fn bounded(value: f64) -> bool {
    value.is_finite() && (0.0..=1.0).contains(&value)
}

fn pair_key(left: &str, right: &str) -> (String, String) {
    if left <= right {
        (left.to_string(), right.to_string())
    } else {
        (right.to_string(), left.to_string())
    }
}

fn shares_tags(left: &EpochNode, right: &EpochNode) -> bool {
    let left_tags: HashSet<String> = left
        .tags
        .iter()
        .map(|tag| tag.trim().to_lowercase())
        .filter(|tag| !tag.is_empty())
        .collect();
    right
        .tags
        .iter()
        .any(|tag| left_tags.contains(&tag.trim().to_lowercase()))
}

fn temporally_compatible(left: &EpochNode, right: &EpochNode) -> bool {
    if let (Some(left_date), Some(right_date)) = (&left.date_start, &right.date_start) {
        if left_date == right_date {
            return true;
        }
    }
    match (
        left.year_start,
        left.year_end,
        right.year_start,
        right.year_end,
    ) {
        (Some(a_start), a_end, Some(b_start), b_end) => {
            let a_end = a_end.unwrap_or(a_start);
            let b_end = b_end.unwrap_or(b_start);
            a_start <= b_end.saturating_add(2) && b_start <= a_end.saturating_add(2)
        }
        _ => false,
    }
}

fn safe_identity_match(incoming: &EpochNode, existing: &EpochNode) -> Option<String> {
    if incoming == existing {
        return Some("Same portable ID and identical complete node record".into());
    }
    if incoming.kind != existing.kind {
        return None;
    }

    let canonical_incoming = metadata_identity_keys(incoming);
    let canonical_existing = metadata_identity_keys(existing);
    let canonical_overlap = canonical_incoming
        .intersection(&canonical_existing)
        .next()
        .cloned();
    if let Some(identifier) = canonical_overlap {
        return Some(format!("Shared canonical identifier {identifier}"));
    }

    let incoming_keys = identity_keys(incoming);
    let existing_keys = identity_keys(existing);
    let overlapping_names = incoming_keys.intersection(&existing_keys).count();
    if overlapping_names == 0 {
        return None;
    }

    let temporal = temporally_compatible(incoming, existing);
    let tag_context = shares_tags(incoming, existing);
    if overlapping_names >= 2 && (temporal || tag_context) {
        return Some("Multiple title/alias identity keys overlap with matching kind and contextual corroboration".into());
    }
    if normalize(&incoming.title) == normalize(&existing.title) && temporal && tag_context {
        return Some(
            "Same normalized title and kind with both temporal and tag corroboration".into(),
        );
    }
    None
}

fn duplicate_ids<'a>(label: &str, ids: impl Iterator<Item = &'a str>, conflicts: &mut Vec<String>) {
    let mut seen = HashSet::new();
    for value in ids {
        if value.trim().is_empty() {
            conflicts.push(format!("{label} contains an empty ID."));
        } else if !seen.insert(value) {
            conflicts.push(format!("Duplicate {label} ID '{value}'."));
        }
    }
}

fn timeline_cycle(
    dataset: &EpochDataset,
    start: &str,
    current: &str,
    visited: &mut HashSet<String>,
) -> bool {
    if !visited.insert(current.to_string()) {
        return false;
    }
    let Some(timeline) = dataset
        .timelines
        .iter()
        .find(|timeline| timeline.id == current)
    else {
        return false;
    };
    for child in &timeline.timeline_ids {
        if child == start {
            return true;
        }
        if timeline_cycle(dataset, start, child, visited) {
            return true;
        }
    }
    false
}

fn validate_dataset(snapshot: &WorkspaceSnapshot, dataset: &EpochDataset) -> Vec<String> {
    let mut conflicts = Vec::new();
    duplicate_ids(
        "node",
        dataset.nodes.iter().map(|node| node.id.as_str()),
        &mut conflicts,
    );
    duplicate_ids(
        "claim",
        dataset.claims.iter().map(|claim| claim.id.as_str()),
        &mut conflicts,
    );
    duplicate_ids(
        "timeline",
        dataset
            .timelines
            .iter()
            .map(|timeline| timeline.id.as_str()),
        &mut conflicts,
    );

    let incoming_node_ids: HashSet<&str> =
        dataset.nodes.iter().map(|node| node.id.as_str()).collect();
    let existing_node_ids: HashSet<&str> =
        snapshot.nodes.iter().map(|node| node.id.as_str()).collect();
    let incoming_timeline_ids: HashSet<&str> = dataset
        .timelines
        .iter()
        .map(|timeline| timeline.id.as_str())
        .collect();
    let existing_timeline_ids: HashSet<&str> = snapshot
        .timelines
        .iter()
        .map(|timeline| timeline.id.as_str())
        .collect();

    for node in &dataset.nodes {
        if node.title.trim().is_empty() {
            conflicts.push(format!("Node '{}' has no title.", node.id));
        }
        if !NODE_KINDS.contains(&node.kind.as_str()) {
            conflicts.push(format!(
                "Node '{}' uses unsupported kind '{}'.",
                node.title, node.kind
            ));
        }
        if !TEMPORAL_PRECISIONS.contains(&node.temporal_precision.as_str()) {
            conflicts.push(format!(
                "Node '{}' uses unsupported temporal precision '{}'.",
                node.title, node.temporal_precision
            ));
        }
        if !bounded(node.temporal_certainty) {
            conflicts.push(format!(
                "Node '{}' has temporal certainty outside 0..1.",
                node.title
            ));
        }
        if let Err(problem) =
            crate::validation::years(node.year_start, node.year_end).and_then(|_| {
                crate::validation::dates(node.date_start.as_deref(), node.date_end.as_deref())
            })
        {
            conflicts.push(format!("Node '{}': {problem}", node.title));
        }
    }

    for claim in &dataset.claims {
        if claim.subject_id == claim.object_id {
            conflicts.push(format!("Claim '{}' connects a node to itself.", claim.id));
        }
        if !incoming_node_ids.contains(claim.subject_id.as_str())
            && !existing_node_ids.contains(claim.subject_id.as_str())
        {
            conflicts.push(format!(
                "Claim '{}' references missing subject '{}'.",
                claim.id, claim.subject_id
            ));
        }
        if !incoming_node_ids.contains(claim.object_id.as_str())
            && !existing_node_ids.contains(claim.object_id.as_str())
        {
            conflicts.push(format!(
                "Claim '{}' references missing object '{}'.",
                claim.id, claim.object_id
            ));
        }
        if !RELATIONS.contains(&claim.relation.as_str()) {
            conflicts.push(format!(
                "Claim '{}' uses unsupported relation '{}'.",
                claim.id, claim.relation
            ));
        }
        if !CLAIM_STATUSES.contains(&claim.status.as_str()) {
            conflicts.push(format!(
                "Claim '{}' uses unsupported status '{}'.",
                claim.id, claim.status
            ));
        }
        if !PROVENANCE.contains(&claim.provenance.as_str()) {
            conflicts.push(format!(
                "Claim '{}' uses unsupported provenance '{}'.",
                claim.id, claim.provenance
            ));
        }
        if !bounded(claim.confidence) {
            conflicts.push(format!("Claim '{}' has confidence outside 0..1.", claim.id));
        }
        let mut evidence_ids = HashSet::new();
        for evidence in &claim.evidence {
            if evidence.id.trim().is_empty() {
                conflicts.push(format!(
                    "Claim '{}' contains evidence with an empty ID.",
                    claim.id
                ));
            } else if !evidence_ids.insert(evidence.id.as_str()) {
                conflicts.push(format!(
                    "Claim '{}' contains duplicate evidence ID '{}'.",
                    claim.id, evidence.id
                ));
            }
            if !evidence.claim_id.trim().is_empty() && evidence.claim_id != claim.id {
                conflicts.push(format!(
                    "Evidence '{}' points to claim '{}' instead of containing claim '{}'.",
                    evidence.id, evidence.claim_id, claim.id
                ));
            }
            if !EVIDENCE_KINDS.contains(&evidence.kind.as_str()) {
                conflicts.push(format!(
                    "Evidence '{}' uses unsupported kind '{}'.",
                    evidence.id, evidence.kind
                ));
            }
            if !bounded(evidence.confidence) {
                conflicts.push(format!(
                    "Evidence '{}' has confidence outside 0..1.",
                    evidence.id
                ));
            }
        }
    }

    for timeline in &dataset.timelines {
        if timeline.title.trim().is_empty() {
            conflicts.push(format!("Timeline '{}' has no title.", timeline.id));
        }
        for node_id in &timeline.node_ids {
            if !incoming_node_ids.contains(node_id.as_str())
                && !existing_node_ids.contains(node_id.as_str())
            {
                conflicts.push(format!(
                    "Timeline '{}' references missing node '{}'.",
                    timeline.title, node_id
                ));
            }
        }
        for child_id in &timeline.timeline_ids {
            if child_id == &timeline.id {
                conflicts.push(format!("Timeline '{}' contains itself.", timeline.title));
            } else if !incoming_timeline_ids.contains(child_id.as_str())
                && !existing_timeline_ids.contains(child_id.as_str())
            {
                conflicts.push(format!(
                    "Timeline '{}' references missing timeline '{}'.",
                    timeline.title, child_id
                ));
            }
        }
        if timeline_cycle(dataset, &timeline.id, &timeline.id, &mut HashSet::new()) {
            conflicts.push(format!(
                "Timeline '{}' participates in a nesting cycle.",
                timeline.title
            ));
        }
    }

    conflicts.sort();
    conflicts.dedup();
    conflicts
}

// Transport annotations may differ after an export. Every assertion field and
// every attached evidence record remains part of a stable claim's identity check.
fn assertion_content(claim: &crate::model::Claim) -> crate::model::Claim {
    fn remove_transport(metadata: &mut Value) {
        if let Some(fields) = metadata.as_object_mut() {
            if fields.get("transport").and_then(Value::as_str) == Some("epoch_import") {
                for name in ["transport", "sourceDataset", "importedAt"] {
                    fields.remove(name);
                }
            }
        }
    }
    let mut content = claim.clone();
    remove_transport(&mut content.metadata);
    for evidence in &mut content.evidence {
        remove_transport(&mut evidence.metadata);
    }
    content
}

pub fn build_preview(
    snapshot: &WorkspaceSnapshot,
    dataset: &EpochDataset,
) -> Result<ImportPreview, String> {
    if dataset.schema != "nobodyworld.epoch" || dataset.version != 1 {
        return Err("Unsupported dataset. Expected schema nobodyworld.epoch version 1.".into());
    }
    let scorer = crate::scoring::ConnectionScorer::new(snapshot.nodes.iter());
    let mut exact_matches = Vec::new();
    let mut candidate_connections = Vec::new();
    let mut conflicts = validate_dataset(snapshot, dataset);

    for incoming in &dataset.nodes {
        let incoming_canonical = metadata_identity_keys(incoming);
        let canonical_kind_conflicts: Vec<&EpochNode> = snapshot
            .nodes
            .iter()
            .filter(|existing| {
                existing.kind != incoming.kind
                    && !incoming_canonical.is_empty()
                    && !incoming_canonical.is_disjoint(&metadata_identity_keys(existing))
            })
            .collect();
        if !canonical_kind_conflicts.is_empty() {
            conflicts.push(format!(
                "Incoming node '{}' shares a canonical identifier with existing node(s) of a different kind: {}. Correct the modeling conflict before import.",
                incoming.title,
                canonical_kind_conflicts.iter().map(|node| format!("{} ({})", node.title, node.kind)).collect::<Vec<_>>().join(", ")
            ));
            continue;
        }

        let safe_matches: Vec<(&EpochNode, String)> = snapshot
            .nodes
            .iter()
            .filter_map(|existing| {
                safe_identity_match(incoming, existing).map(|reason| (existing, reason))
            })
            .collect();
        if safe_matches.len() > 1 {
            conflicts.push(format!("Incoming node '{}' has multiple independently corroborated identity matches; manual correction is required before import.", incoming.title));
            continue;
        }
        if let Some((existing, reason)) = safe_matches.into_iter().next() {
            exact_matches.push(ImportMatch {
                incoming_id: incoming.id.clone(),
                existing_id: existing.id.clone(),
                incoming_title: incoming.title.clone(),
                existing_title: existing.title.clone(),
                reason,
            });
            continue;
        }

        if snapshot.nodes.is_empty() {
            continue;
        }
        let incoming_name_keys = identity_keys(incoming);
        let features = crate::scoring::Profile::new(incoming);
        let mut candidates: Vec<(f64, &EpochNode, String)> = snapshot.nodes.iter().filter_map(|existing| {
            let identity_overlap = !incoming_name_keys.is_disjoint(&identity_keys(existing));
            let (score, reason) = scorer.score_incoming(&features, existing);
            if identity_overlap {
                Some((score.max(0.72), existing, format!("Potential duplicate identity: {reason} EPOCH will not auto-merge without additional corroboration.")))
            } else if score >= 0.32 {
                Some((score, existing, reason))
            } else {
                None
            }
        }).collect();
        candidates.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.id.cmp(&b.1.id)));
        for (score, existing, reason) in candidates.into_iter().take(5) {
            candidate_connections.push(ConnectionSuggestion {
                id: format!("preview-{}", Uuid::new_v4()),
                subject_id: incoming.id.clone(),
                object_id: existing.id.clone(),
                relation: "associated_with".into(),
                score,
                reason,
                state: "pending".into(),
                created_at: now(),
            });
        }
    }

    let identity_map: HashMap<&str, &str> = exact_matches
        .iter()
        .map(|entry| (entry.incoming_id.as_str(), entry.existing_id.as_str()))
        .collect();
    let existing_claims: HashMap<_, _> =
        snapshot.claims.iter().map(|c| (c.id.as_str(), c)).collect();
    let existing_nodes: HashSet<_> = snapshot.nodes.iter().map(|node| node.id.as_str()).collect();
    // Commit assigns a new ID to these incoming nodes. An existing assertion
    // cannot silently keep its old endpoint when the previewed identity changes.
    let reassigned_nodes: HashSet<_> = dataset
        .nodes
        .iter()
        .map(|node| node.id.as_str())
        .filter(|id| existing_nodes.contains(id) && !identity_map.contains_key(id))
        .collect();
    for incoming in &dataset.claims {
        let subject = identity_map
            .get(incoming.subject_id.as_str())
            .copied()
            .unwrap_or(&incoming.subject_id);
        let object = identity_map
            .get(incoming.object_id.as_str())
            .copied()
            .unwrap_or(&incoming.object_id);
        if subject == object {
            conflicts.push(format!(
                "Identity matches would collapse claim '{}' to one node.",
                incoming.id
            ));
        }
        if let Some(existing) = existing_claims.get(incoming.id.as_str()) {
            if reassigned_nodes.contains(incoming.subject_id.as_str())
                || reassigned_nodes.contains(incoming.object_id.as_str())
            {
                conflicts.push(format!("Claim ID '{}' already exists, but an endpoint would receive a new node ID. Review the node and claim identities before importing.", incoming.id));
                continue;
            }
            let mut resolved = incoming.clone();
            resolved.subject_id = subject.to_owned();
            resolved.object_id = object.to_owned();
            if assertion_content(&resolved) != assertion_content(existing) {
                conflicts.push(format!("Claim ID '{}' already identifies a different assertion. Review its identity and evidence before importing.", incoming.id));
            }
        }
    }
    let claimed_pairs: HashSet<(String, String)> = dataset
        .claims
        .iter()
        .map(|claim| {
            let subject = identity_map
                .get(claim.subject_id.as_str())
                .copied()
                .unwrap_or(claim.subject_id.as_str());
            let object = identity_map
                .get(claim.object_id.as_str())
                .copied()
                .unwrap_or(claim.object_id.as_str());
            pair_key(subject, object)
        })
        .collect();
    candidate_connections.retain(|candidate| {
        !claimed_pairs.contains(&pair_key(&candidate.subject_id, &candidate.object_id))
    });

    conflicts.sort();
    conflicts.dedup();
    Ok(ImportPreview {
        review_id: Uuid::new_v4().to_string(),
        incoming_nodes: dataset.nodes.len(),
        incoming_claims: dataset.claims.len(),
        incoming_timelines: dataset.timelines.len(),
        exact_matches,
        candidate_connections,
        conflicts,
    })
}
