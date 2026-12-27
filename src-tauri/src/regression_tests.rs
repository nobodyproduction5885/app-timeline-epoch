use std::{
    fs,
    path::{Path, PathBuf},
};

use serde_json::json;
use uuid::Uuid;

use crate::{
    discovery::{DiscoveryIndexOptions, generate_candidate_pairs},
    importer::build_preview,
    model::{
        Claim, CreateClaimInput, CreateEvidenceInput, CreateNodeInput, CreateTimelineInput,
        EpochDataset, EpochNode, Evidence, MergeNodesInput, PathQuery, Timeline, TrailQuery,
        WorkspaceSnapshot,
    },
    store::EpochStore,
    trails::{build_trail, find_path, resolve_timeline},
    validation,
};

const TS: &str = "2026-01-01T00:00:00Z";

fn node(id: &str, title: &str, year: Option<i32>, tags: &[&str]) -> EpochNode {
    EpochNode {
        id: id.into(),
        kind: "idea".into(),
        title: title.into(),
        description: format!("{title} description"),
        year_start: year,
        year_end: year,
        date_start: None,
        date_end: None,
        temporal_precision: if year.is_some() {
            "year".into()
        } else {
            "unknown".into()
        },
        temporal_certainty: if year.is_some() { 0.9 } else { 0.0 },
        aliases: Vec::new(),
        tags: tags.iter().map(|tag| (*tag).to_string()).collect(),
        metadata: json!({}),
        created_at: TS.into(),
        updated_at: TS.into(),
    }
}

fn claim(
    id: &str,
    subject: &str,
    relation: &str,
    object: &str,
    confidence: f64,
    status: &str,
    provenance: &str,
) -> Claim {
    Claim {
        id: id.into(),
        subject_id: subject.into(),
        relation: relation.into(),
        object_id: object.into(),
        status: status.into(),
        provenance: provenance.into(),
        confidence,
        summary: format!("{subject} {relation} {object}"),
        evidence: Vec::new(),
        metadata: json!({}),
        created_at: TS.into(),
    }
}

fn timeline(
    id: &str,
    title: &str,
    nodes: &[&str],
    children: &[&str],
    query_tags: &[&str],
) -> Timeline {
    Timeline {
        id: id.into(),
        title: title.into(),
        description: String::new(),
        node_ids: nodes.iter().map(|value| (*value).to_string()).collect(),
        timeline_ids: children.iter().map(|value| (*value).to_string()).collect(),
        query_tags: query_tags
            .iter()
            .map(|value| (*value).to_string())
            .collect(),
        featured: false,
        created_at: TS.into(),
        updated_at: TS.into(),
    }
}

fn snapshot(
    nodes: Vec<EpochNode>,
    claims: Vec<Claim>,
    timelines: Vec<Timeline>,
) -> WorkspaceSnapshot {
    WorkspaceSnapshot {
        nodes,
        claims,
        timelines,
        suggestions: Vec::new(),
        stats: Default::default(),
    }
}

fn dataset(
    title: &str,
    nodes: Vec<EpochNode>,
    claims: Vec<Claim>,
    timelines: Vec<Timeline>,
) -> EpochDataset {
    EpochDataset {
        schema: "nobodyworld.epoch".into(),
        version: 1,
        title: title.into(),
        description: String::new(),
        exported_at: TS.into(),
        nodes,
        claims,
        timelines,
    }
}

fn temp_store() -> (EpochStore, PathBuf) {
    let path = std::env::temp_dir().join(format!("epoch-regression-{}.sqlite3", Uuid::new_v4()));
    let store = EpochStore::open(&path).expect("temporary EPOCH store should open");
    (store, path)
}

fn cleanup_db(path: &Path) {
    let _ = fs::remove_file(path);
    let raw = path.to_string_lossy();
    let _ = fs::remove_file(format!("{raw}-wal"));
    let _ = fs::remove_file(format!("{raw}-shm"));
}

#[test]
fn small_discovery_remains_exhaustive() {
    let workspace = snapshot(
        vec![
            node("a", "A", Some(1900), &[]),
            node("b", "B", Some(1901), &[]),
            node("c", "C", Some(1902), &[]),
        ],
        Vec::new(),
        Vec::new(),
    );
    let result = generate_candidate_pairs(
        &workspace,
        DiscoveryIndexOptions {
            exhaustive_limit: 10,
            ..DiscoveryIndexOptions::default()
        },
    );
    assert_eq!(result.strategy, "exhaustive");
    assert_eq!(result.total_possible_pairs, 3);
    assert_eq!(result.pairs.len(), 3);
}

#[test]
fn indexed_discovery_bounds_candidate_generation() {
    let workspace = snapshot(
        vec![
            node("a", "Alpha", Some(1900), &["shared"]),
            node("b", "Beta", Some(1901), &["shared"]),
            node("c", "Gamma", Some(1950), &["broad"]),
            node("d", "Delta", Some(1951), &["broad"]),
            node("e", "Epsilon", None, &["broad"]),
        ],
        Vec::new(),
        Vec::new(),
    );
    let result = generate_candidate_pairs(
        &workspace,
        DiscoveryIndexOptions {
            exhaustive_limit: 0,
            tag_bucket_cap: 2,
            term_bucket_cap: 2,
            identity_bucket_cap: 2,
            chronological_neighbors: 1,
        },
    );
    assert_eq!(result.strategy, "indexed");
    assert_eq!(result.total_possible_pairs, 10);
    assert!(result.pairs.len() < result.total_possible_pairs);
    assert!(result.pairs.contains(&("a".into(), "b".into())));
    assert!(result.pairs.contains(&("b".into(), "c".into())));
    assert!(result.pairs.contains(&("c".into(), "d".into())));
    assert!(result.skipped_high_frequency_buckets >= 1);
}

#[test]
fn strongest_path_keeps_depth_as_part_of_search_state() {
    let workspace = snapshot(
        vec![
            node("s", "Start", Some(1900), &[]),
            node("b", "B", Some(1901), &[]),
            node("c", "C", Some(1902), &[]),
            node("x", "X", Some(1903), &[]),
            node("end", "End", Some(1904), &[]),
        ],
        vec![
            claim(
                "s-b",
                "s",
                "influenced",
                "b",
                0.99,
                "supported",
                "source_asserted",
            ),
            claim(
                "b-c",
                "b",
                "influenced",
                "c",
                0.99,
                "supported",
                "source_asserted",
            ),
            claim(
                "c-x",
                "c",
                "influenced",
                "x",
                0.99,
                "supported",
                "source_asserted",
            ),
            claim(
                "s-x",
                "s",
                "influenced",
                "x",
                0.60,
                "supported",
                "source_asserted",
            ),
            claim(
                "x-end",
                "x",
                "influenced",
                "end",
                0.90,
                "supported",
                "source_asserted",
            ),
        ],
        Vec::new(),
    );
    let result = find_path(
        &workspace,
        &PathQuery {
            start_node_id: "s".into(),
            end_node_id: "end".into(),
            direction: "forward".into(),
            relation_types: Vec::new(),
            statuses: Vec::new(),
            provenance: Vec::new(),
            min_confidence: 0.0,
            max_depth: 3,
            strategy: "strongest".into(),
        },
    )
    .expect("strongest path query should succeed");
    assert!(result.found);
    assert_eq!(
        result
            .nodes
            .iter()
            .map(|entry| entry.id.as_str())
            .collect::<Vec<_>>(),
        vec!["s", "x", "end"]
    );
    assert_eq!(
        result
            .claims
            .iter()
            .map(|entry| entry.id.as_str())
            .collect::<Vec<_>>(),
        vec!["s-x", "x-end"]
    );
}

#[test]
fn trail_filters_status_and_provenance_as_hard_constraints() {
    let workspace = snapshot(
        vec![
            node("s", "Start", Some(1900), &[]),
            node("a", "A", Some(1901), &[]),
            node("b", "B", Some(1902), &[]),
        ],
        vec![
            claim(
                "source",
                "s",
                "influenced",
                "a",
                0.8,
                "supported",
                "source_asserted",
            ),
            claim(
                "ai",
                "s",
                "influenced",
                "b",
                0.95,
                "hypothesis",
                "ai_suggested",
            ),
        ],
        Vec::new(),
    );
    let result = build_trail(
        &workspace,
        &TrailQuery {
            start_node_id: "s".into(),
            direction: "forward".into(),
            relation_types: Vec::new(),
            statuses: vec!["supported".into()],
            provenance: vec!["source_asserted".into()],
            min_confidence: 0.0,
            max_depth: 3,
        },
    )
    .expect("trail should resolve");
    assert_eq!(result.claims.len(), 1);
    assert_eq!(result.claims[0].id, "source");
    assert!(result.nodes.iter().any(|entry| entry.node.id == "a"));
    assert!(!result.nodes.iter().any(|entry| entry.node.id == "b"));
}

#[test]
fn recursive_timeline_resolution_is_cycle_safe_and_explainable() {
    let workspace = snapshot(
        vec![
            node("a", "A", Some(1900), &["dynamic"]),
            node("b", "B", Some(1901), &[]),
        ],
        Vec::new(),
        vec![
            timeline("ta", "A timeline", &["a"], &["tb"], &[]),
            timeline("tb", "B timeline", &["b"], &["ta"], &["dynamic"]),
        ],
    );
    let view =
        resolve_timeline(&workspace, "ta").expect("resolver should tolerate existing cycles");
    assert_eq!(view.timelines.len(), 2);
    assert_eq!(view.nodes.len(), 2);
    let a_membership = view
        .memberships
        .iter()
        .find(|entry| entry.node_id == "a")
        .expect("A membership");
    assert!(a_membership.direct_timeline_ids.contains(&"ta".into()));
    assert!(a_membership.query_timeline_ids.contains(&"tb".into()));
}

#[test]
fn timeline_validation_blocks_new_cycles() {
    let workspace = snapshot(
        Vec::new(),
        Vec::new(),
        vec![
            timeline("ta", "A", &[], &[], &[]),
            timeline("tb", "B", &[], &["ta"], &[]),
        ],
    );
    let input = CreateTimelineInput {
        title: "A".into(),
        description: String::new(),
        node_ids: Vec::new(),
        timeline_ids: vec!["tb".into()],
        query_tags: Vec::new(),
        featured: false,
    };
    let error =
        validation::timeline(&input, &workspace, Some("ta")).expect_err("cycle must be rejected");
    assert!(error.contains("cycle"));
}

#[test]
fn import_identity_requires_corroboration() {
    let existing = node("existing", "Shared Name", Some(1900), &["local"]);
    let incoming = node("incoming", "Shared Name", Some(1900), &["different"]);
    let preview = build_preview(
        &snapshot(vec![existing], Vec::new(), Vec::new()),
        &dataset("incoming", vec![incoming], Vec::new(), Vec::new()),
    )
    .expect("preview should build");
    assert!(preview.exact_matches.is_empty());
    assert!(
        preview
            .candidate_connections
            .iter()
            .any(|candidate| candidate.reason.contains("Potential duplicate identity"))
    );
}

#[test]
fn canonical_identity_requires_matching_kind() {
    let mut existing = node("existing", "Existing Person", Some(1900), &[]);
    existing.kind = "person".into();
    existing.metadata = json!({"wikidata": "Q123"});

    let mut incoming = node("incoming", "Incoming Organization", Some(1900), &[]);
    incoming.kind = "organization".into();
    incoming.metadata = json!({"wikidata": "Q123"});

    let preview = build_preview(
        &snapshot(vec![existing], Vec::new(), Vec::new()),
        &dataset("incoming", vec![incoming], Vec::new(), Vec::new()),
    )
    .expect("preview should build");
    assert!(preview.exact_matches.is_empty());
    assert!(
        preview
            .conflicts
            .iter()
            .any(|conflict| conflict.contains("different kind"))
    );
}

#[test]
fn evidence_lifecycle_updates_parent_claim_transactionally() {
    let (mut store, path) = temp_store();
    let left = store
        .create_node(CreateNodeInput {
            kind: "idea".into(),
            title: "Left".into(),
            description: String::new(),
            year_start: Some(1900),
            year_end: None,
            aliases: Vec::new(),
            tags: Vec::new(),
        })
        .unwrap();
    let right = store
        .create_node(CreateNodeInput {
            kind: "idea".into(),
            title: "Right".into(),
            description: String::new(),
            year_start: Some(1901),
            year_end: None,
            aliases: Vec::new(),
            tags: Vec::new(),
        })
        .unwrap();
    let created = store
        .create_claim(CreateClaimInput {
            subject_id: left.id,
            relation: "influenced".into(),
            object_id: right.id,
            status: "hypothesis".into(),
            provenance: "user_asserted".into(),
            confidence: 0.5,
            summary: String::new(),
            evidence: vec![CreateEvidenceInput {
                kind: "citation".into(),
                label: "Initial".into(),
                url: None,
                citation: Some("Citation".into()),
                quote: None,
                source_date: None,
                confidence: 0.7,
            }],
        })
        .unwrap();
    let evidence_id = created.evidence[0].id.clone();
    let updated = store
        .update_evidence(
            &created.id,
            &evidence_id,
            CreateEvidenceInput {
                kind: "citation".into(),
                label: "Updated".into(),
                url: None,
                citation: Some("Updated citation".into()),
                quote: None,
                source_date: None,
                confidence: 0.9,
            },
        )
        .unwrap();
    assert_eq!(updated.label, "Updated");
    assert_eq!(
        store.workspace().unwrap().claims[0].evidence[0].label,
        "Updated"
    );
    store.delete_evidence(&created.id, &evidence_id).unwrap();
    assert!(store.workspace().unwrap().claims[0].evidence.is_empty());
    drop(store);
    cleanup_db(&path);
}

#[test]
fn node_merge_remaps_claims_and_timeline_membership() {
    let (mut store, path) = temp_store();
    let primary = store
        .create_node(CreateNodeInput {
            kind: "idea".into(),
            title: "Primary".into(),
            description: String::new(),
            year_start: Some(1900),
            year_end: None,
            aliases: Vec::new(),
            tags: vec!["a".into()],
        })
        .unwrap();
    let duplicate = store
        .create_node(CreateNodeInput {
            kind: "idea".into(),
            title: "Duplicate".into(),
            description: String::new(),
            year_start: Some(1900),
            year_end: None,
            aliases: Vec::new(),
            tags: vec!["b".into()],
        })
        .unwrap();
    let other = store
        .create_node(CreateNodeInput {
            kind: "idea".into(),
            title: "Other".into(),
            description: String::new(),
            year_start: Some(1901),
            year_end: None,
            aliases: Vec::new(),
            tags: Vec::new(),
        })
        .unwrap();
    store
        .create_claim(CreateClaimInput {
            subject_id: duplicate.id.clone(),
            relation: "influenced".into(),
            object_id: other.id.clone(),
            status: "supported".into(),
            provenance: "user_asserted".into(),
            confidence: 0.7,
            summary: String::new(),
            evidence: Vec::new(),
        })
        .unwrap();
    store
        .create_timeline(CreateTimelineInput {
            title: "Timeline".into(),
            description: String::new(),
            node_ids: vec![primary.id.clone(), duplicate.id.clone()],
            timeline_ids: Vec::new(),
            query_tags: Vec::new(),
            featured: false,
        })
        .unwrap();

    let report = store
        .merge_nodes(MergeNodesInput {
            primary_node_id: primary.id.clone(),
            duplicate_node_id: duplicate.id.clone(),
        })
        .unwrap();
    assert_eq!(report.claims_remapped, 1);
    assert_eq!(report.timelines_updated, 1);
    let workspace = store.workspace().unwrap();
    assert!(!workspace.nodes.iter().any(|entry| entry.id == duplicate.id));
    assert_eq!(workspace.claims[0].subject_id, primary.id);
    assert_eq!(workspace.timelines[0].node_ids, vec![primary.id.clone()]);
    assert!(
        workspace
            .nodes
            .iter()
            .find(|entry| entry.id == primary.id)
            .unwrap()
            .aliases
            .contains(&"Duplicate".into())
    );
    drop(store);
    cleanup_db(&path);
}

#[test]
fn import_preserves_assertion_provenance_and_marks_transport() {
    let (mut store, path) = temp_store();
    let mut evidence = Evidence {
        id: "evidence-1".into(),
        claim_id: "claim-1".into(),
        kind: "citation".into(),
        label: "Source".into(),
        url: None,
        citation: Some("Citation".into()),
        quote: None,
        source_date: None,
        confidence: 0.9,
        metadata: json!({}),
    };
    evidence.metadata = json!({"publisher": "example"});
    let mut imported_claim = claim(
        "claim-1",
        "n1",
        "influenced",
        "n2",
        0.8,
        "supported",
        "source_asserted",
    );
    imported_claim.evidence = vec![evidence];
    let incoming = dataset(
        "Source dataset",
        vec![
            node("n1", "One", Some(1900), &[]),
            node("n2", "Two", Some(1901), &[]),
        ],
        vec![imported_claim],
        Vec::new(),
    );
    let preview = store.preview_import(incoming).unwrap();
    let report = store.commit_import(&preview.review_id).unwrap();
    assert_eq!(report.claims_added, 1);
    let workspace = store.workspace().unwrap();
    assert_eq!(workspace.claims[0].provenance, "source_asserted");
    assert_eq!(workspace.claims[0].metadata["transport"], "epoch_import");
    assert_eq!(
        workspace.claims[0].evidence[0].metadata["transport"],
        "epoch_import"
    );
    assert_eq!(
        workspace.claims[0].evidence[0].metadata["publisher"],
        "example"
    );
    drop(store);
    cleanup_db(&path);
}

#[test]
fn import_cannot_merge_an_identity_that_was_absent_at_review() {
    let (mut store, path) = temp_store();
    let mut entry = node("incoming", "Register entry", Some(1900), &[]);
    entry.metadata = json!({"canonicalId":"register-7"});
    let incoming = dataset("Register", vec![entry.clone()], vec![], vec![]);
    let reviewed = store.preview_import(incoming.clone()).unwrap();
    assert!(reviewed.exact_matches.is_empty());
    entry.id = "other".into();
    let intervening = dataset("Other", vec![entry], vec![], vec![]);
    let mut other = EpochStore::open(&path).unwrap();
    let other_review = other.preview_import(intervening).unwrap();
    other.commit_import(&other_review.review_id).unwrap();
    drop(other);
    let before = serde_json::to_value(store.workspace().unwrap()).unwrap();
    let result = store.commit_import(&reviewed.review_id);
    let after = serde_json::to_value(store.workspace().unwrap()).unwrap();
    drop(store);
    cleanup_db(&path);
    assert!(
        result.is_err(),
        "The old preview committed a new identity merge: {result:?}"
    );
    assert_eq!(after, before);
}

#[test]
fn import_preserves_independent_claims_about_the_same_relationship() {
    let (mut store, path) = temp_store();
    let incoming = dataset(
        "Two interpretations",
        vec![node("a", "A", None, &[]), node("b", "B", None, &[])],
        vec![
            claim(
                "supported",
                "a",
                "influenced",
                "b",
                0.8,
                "supported",
                "source_asserted",
            ),
            claim(
                "disputed",
                "a",
                "influenced",
                "b",
                0.2,
                "disputed",
                "user_asserted",
            ),
        ],
        vec![],
    );
    let preview = store.preview_import(incoming).unwrap();
    let report = store.commit_import(&preview.review_id).unwrap();
    drop(store);
    cleanup_db(&path);
    assert_eq!(
        report.claims_added, 2,
        "Both assertions must survive a portable round-trip"
    );
}

#[test]
fn import_rollback_and_review_replay_preserve_logical_state() {
    let (mut store, path) = temp_store();
    let incoming = dataset(
        "Rollback",
        vec![node("a", "A", None, &[]), node("b", "B", None, &[])],
        vec![claim(
            "c",
            "a",
            "references",
            "b",
            0.5,
            "hypothesis",
            "user_asserted",
        )],
        vec![],
    );
    let fault = rusqlite::Connection::open(&path).unwrap();
    fault.execute_batch("CREATE TRIGGER fail_claim BEFORE INSERT ON claims BEGIN SELECT RAISE(ABORT, 'synthetic interruption'); END;").unwrap();
    let review = store.preview_import(incoming.clone()).unwrap();
    let before = serde_json::to_value(store.workspace().unwrap()).unwrap();
    assert!(
        store
            .commit_import(&review.review_id)
            .unwrap_err()
            .contains("synthetic interruption")
    );
    assert_eq!(
        serde_json::to_value(store.workspace().unwrap()).unwrap(),
        before
    );
    fault.execute_batch("DROP TRIGGER fail_claim").unwrap();
    drop(fault);
    drop(store);
    let mut reopened = EpochStore::open(&path).unwrap();
    assert_eq!(
        serde_json::to_value(reopened.workspace().unwrap()).unwrap(),
        before
    );
    assert!(reopened.commit_import(&review.review_id).is_err());
    let review = reopened.preview_import(incoming.clone()).unwrap();
    reopened.discard_import(&review.review_id);
    assert!(reopened.commit_import(&review.review_id).is_err());
    let current = reopened.preview_import(incoming).unwrap();
    assert_eq!(
        reopened
            .commit_import(&current.review_id)
            .unwrap()
            .claims_added,
        1
    );
    assert!(reopened.commit_import(&current.review_id).is_err());
    drop(reopened);
    cleanup_db(&path);
}

#[test]
fn linked_sqlite_meets_the_bundled_security_floor() {
    let db = rusqlite::Connection::open_in_memory().unwrap();
    let version: String = db
        .query_row("SELECT sqlite_version()", [], |row| row.get(0))
        .unwrap();
    assert_eq!(version, rusqlite::version());
    assert!(
        rusqlite::version_number() >= 3_054_000,
        "linked SQLite {version}"
    );
    println!("EPOCH_LINKED_SQLITE={version}");
}

#[test]
fn newer_schema_remains_unchanged_on_open() {
    let (store, path) = temp_store();
    drop(store);
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute(
        "UPDATE epoch_meta SET value='2' WHERE key='schema_version'",
        [],
    )
    .unwrap();
    assert!(
        EpochStore::open(&path)
            .err()
            .unwrap()
            .contains("Unsupported EPOCH")
    );
    assert_eq!(
        conn.query_row(
            "SELECT value FROM epoch_meta WHERE key='schema_version'",
            [],
            |row| row.get::<_, String>(0)
        )
        .unwrap(),
        "2"
    );
    drop(conn);
    cleanup_db(&path);
}

#[test]
fn resolved_timeline_matches_the_portable_fixture() {
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../tools/tests/fixtures/timeline-parity.json"
    ))
    .unwrap();
    let data: EpochDataset = serde_json::from_value(fixture["dataset"].clone()).unwrap();
    let mut snap = snapshot(data.nodes, data.claims, data.timelines);
    let trail = build_trail(
        &snap,
        &TrailQuery {
            start_node_id: "a".into(),
            direction: "forward".into(),
            max_depth: 1,
            relation_types: vec![],
            statuses: vec![],
            provenance: vec![],
            min_confidence: 0.0,
        },
    )
    .unwrap();
    assert_eq!(
        json!(
            trail
                .nodes
                .iter()
                .map(|row| &row.node.id)
                .collect::<Vec<_>>()
        ),
        fixture["expectedTrail"]
    );

    let view = resolve_timeline(&snap, "root").unwrap();
    assert_eq!(
        json!({
            "nodes": view.nodes.iter().map(|n| &n.id).collect::<Vec<_>>(),
            "timelines": view.timelines.iter().map(|t| &t.id).collect::<Vec<_>>(),
            "claims": view.claims.iter().map(|c| &c.id).collect::<Vec<_>>(),
            "memberships": view.memberships,
        }),
        fixture["expected"]
    );
    snap.timelines[0].timeline_ids.push("missing".into());
    assert!(
        resolve_timeline(&snap, "root")
            .unwrap_err()
            .contains("missing")
    );
}

#[test]
fn workspace_backup_reopens_with_stable_ids_provenance_and_decisions_and_refuses_overwrite() {
    let (mut store, source) = temp_store();
    let backup = source.with_file_name(format!("epoch-regression-copy-{}.sqlite3", Uuid::new_v4()));
    let data: EpochDataset = serde_json::from_str(include_str!(
        "../../examples/zero-origins-competing-trails.epoch.json"
    ))
    .unwrap();
    let review = store.preview_import(data).unwrap();
    store.commit_import(&review.review_id).unwrap();
    store
        .discover_connections(crate::model::DiscoverConnectionsInput {
            min_score: 0.05,
            max_suggestions: 50,
        })
        .unwrap();
    let first = store.workspace().unwrap().suggestions[0].id.clone();
    store.dismiss_suggestion(&first).unwrap();
    let before = serde_json::to_value(store.workspace().unwrap()).unwrap();
    store.backup_to_new(&backup).unwrap();
    let saved = fs::read(&backup).unwrap();
    assert!(store.backup_to_new(&backup).is_err());
    assert_eq!(fs::read(&backup).unwrap(), saved);
    assert!(
        store
            .backup_to_new(&backup.join("missing-directory/test.sqlite3"))
            .is_err()
    );
    assert_eq!(
        serde_json::to_value(store.workspace().unwrap()).unwrap(),
        before
    );
    drop(store);
    let restored = EpochStore::open(&backup).unwrap();
    assert_eq!(
        serde_json::to_value(restored.workspace().unwrap()).unwrap(),
        before
    );
    drop(restored);
    cleanup_db(&backup);
    cleanup_db(&source);
}

#[test]
fn interrupted_rust_import_recovers_on_next_open() {
    use std::io::Write;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    const CHILD_DIR: &str = "EPOCH_TEST_INTERRUPTED_IMPORT_DIR";
    let sample = || -> EpochDataset {
        serde_json::from_str(include_str!(
            "../../examples/zero-origins-competing-trails.epoch.json"
        ))
        .unwrap()
    };
    if let Some(directory) = std::env::var_os(CHILD_DIR) {
        let dir = PathBuf::from(directory);
        assert_eq!(dir.parent(), Some(std::env::temp_dir().as_path()));
        assert!(
            dir.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("epoch-regression-crash-")
        );
        assert_eq!(
            dir.canonicalize().unwrap().parent(),
            Some(std::env::temp_dir().canonicalize().unwrap().as_path())
        );
        let mut store = EpochStore::open(&dir.join("epoch.sqlite3")).unwrap();
        let review = store.preview_import(sample()).unwrap();
        fs::File::create_new(dir.join("reviewed"))
            .unwrap()
            .write_all(b"ready")
            .unwrap();
        store.commit_import(&review.review_id).unwrap();
        return;
    }

    let dir = std::env::temp_dir().join(format!("epoch-regression-crash-{}", Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("epoch.sqlite3");
    let initial = EpochStore::open(&path).unwrap();
    let before = serde_json::to_value(initial.workspace().unwrap()).unwrap();
    drop(initial);
    let connection = rusqlite::Connection::open(&path).unwrap();
    // Keep the child's actual import transaction open long enough to interrupt it.
    // The first claim follows the node inserts. Only this disposable DB has the trigger.
    connection.execute_batch("CREATE TRIGGER slow_claim BEFORE INSERT ON claims BEGIN
        SELECT (WITH RECURSIVE n(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM n WHERE x<20000000) SELECT sum(x) FROM n);
        END;").unwrap();
    connection.busy_timeout(Duration::ZERO).unwrap();
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "regression_tests::interrupted_rust_import_recovers_on_next_open",
        ])
        .env(CHILD_DIR, &dir)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let timeout = Instant::now() + Duration::from_secs(20);
    let mut observed_writer = false;
    while Instant::now() < timeout && child.try_wait().unwrap().is_none() {
        if dir.join("reviewed").is_file() {
            match connection.execute_batch("BEGIN IMMEDIATE") {
                Ok(()) => connection.execute_batch("ROLLBACK").unwrap(),
                Err(rusqlite::Error::SqliteFailure(code, _))
                    if code.code == rusqlite::ErrorCode::DatabaseBusy =>
                {
                    observed_writer = true;
                    break;
                }
                Err(_) => break,
            }
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    let _ = child.kill();
    let status = child.wait().unwrap();
    assert!(
        observed_writer && !status.success(),
        "expected to interrupt the owned native test writer"
    );
    drop(connection);
    let mut reopened = EpochStore::open(&path).unwrap();
    assert_eq!(
        serde_json::to_value(reopened.workspace().unwrap()).unwrap(),
        before
    );
    let connection = rusqlite::Connection::open(&path).unwrap();
    assert_eq!(
        connection
            .query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "ok"
    );
    connection.execute_batch("DROP TRIGGER slow_claim").unwrap();
    drop(connection);
    let review = reopened.preview_import(sample()).unwrap();
    assert_eq!(
        reopened
            .commit_import(&review.review_id)
            .unwrap()
            .claims_added,
        9
    );
    drop(reopened);
    cleanup_db(&path);
    fs::remove_file(dir.join("reviewed")).unwrap();
    fs::remove_dir(dir).unwrap();
}

#[test]
fn refuses_unrelated_sqlite_and_unpaired_backup_sidecars() {
    let (store, path) = temp_store();
    let other = path.with_extension("foreign.sqlite3");
    let foreign = rusqlite::Connection::open(&other).unwrap();
    foreign
        .execute_batch("CREATE TABLE observations (label TEXT)")
        .unwrap();
    drop(foreign);
    let bytes = std::fs::read(&other).unwrap();
    assert!(EpochStore::open(&other).is_err());
    assert_eq!(std::fs::read(&other).unwrap(), bytes);
    let destination = path.with_extension("copy.sqlite3");
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut side = destination.as_os_str().to_owned();
        side.push(suffix);
        let side = std::path::PathBuf::from(side);
        std::fs::write(&side, b"synthetic sidecar marker").unwrap();
        assert!(store.backup_to_new(&destination).is_err());
        assert!(EpochStore::open(&destination).is_err());
        assert!(!destination.exists());
        assert_eq!(std::fs::read(&side).unwrap(), b"synthetic sidecar marker");
        std::fs::remove_file(side).unwrap();
    }
    assert!(
        store
            .backup_to_new(&destination.join("unavailable"))
            .is_err()
    );
    drop(store);
    std::fs::remove_file(other).unwrap();
    cleanup_db(&path);
}

#[test]
fn malformed_portable_dates_fail_preview_before_any_mutation() {
    let (mut store, path) = temp_store();
    let bad_dates = [
        ("1900-02-29", None),
        ("2000-02-29", Some("1999-03-01")),
        ("2024-2-1", None),
    ];
    for (start, end) in bad_dates {
        let mut item = node("one", "test", None, &[]);
        item.date_start = Some(start.into());
        item.date_end = end.map(String::from);
        let review = store
            .preview_import(dataset("dates", vec![item], vec![], vec![]))
            .unwrap();
        assert!(!review.conflicts.is_empty());
        assert!(store.commit_import(&review.review_id).is_err());
    }
    assert!(crate::validation::dates(Some("2000-02-29"), None).is_ok());
    assert!(crate::validation::years(Some(i32::MIN), None).is_err());
    assert!(store.workspace().unwrap().nodes.is_empty());
    drop(store);
    cleanup_db(&path);
}

#[test]
fn discovery_distinguishes_a_document_reference_from_generic_tags_and_dates() {
    let mut source = node(
        "a",
        "Cobalt sample receipt",
        Some(1943),
        &["archive", "workshop"],
    );
    source.description = "The operator sealed specimen Q7 with a copper clasp.".into();
    let mut referenced = node("b", "Custody transfer", None, &["accession"]);
    referenced.description =
        "The envelope contains specimen Q7 with its copper clasp intact.".into();
    let mut decoy = node("c", "Open day notice", Some(1943), &["archive", "workshop"]);
    decoy.description = "Public tour of the hall and gardens.".into();
    let mut nodes = vec![source, referenced, decoy];
    for i in 0..12 {
        nodes.push(node(
            &format!("filler-{i}"),
            &format!("Other item {i}"),
            None,
            &["archive", "workshop"],
        ));
    }
    let scorer = crate::scoring::ConnectionScorer::new(nodes.iter());
    let scored = scorer.score(&nodes[0], &nodes[1]);
    assert!(scored.0 >= 0.35 && scored.1.contains("q7"));
    assert_eq!(scored, scorer.score(&nodes[1], &nodes[0]));
    assert!(scorer.score(&nodes[0], &nodes[2]).0 < 0.35);
    let mut first = node("one", "Ravi Leno potter", Some(1820), &[]);
    let mut second = node("two", "Rosa Leno surveyor", Some(1950), &[]);
    first.aliases = vec!["R. Leno".into()];
    second.aliases = first.aliases.clone();
    first.description = "Ceramic kiln inventory".into();
    second.description = "Field distances measured".into();
    let names = [first, second];
    let scorer = crate::scoring::ConnectionScorer::new(names.iter());
    let namesake = scorer.score(&names[0], &names[1]);
    assert!(namesake.0 < 0.35 && namesake.1.contains("shared name discounted"));
}

#[test]
fn indexed_candidates_include_inflected_alias_terms_without_dates_or_tags() {
    let mut a = node("a", "Uncaptioned plate", None, &[]);
    a.aliases = vec!["Accession Q7".into()];
    let mut b = node("b", "Custody record", None, &[]);
    b.description = "Q7".into();
    let mut c = node("c", "Survey sketches", None, &[]);
    c.aliases = vec!["Laminated bridges".into()];
    let mut d = node("d", "Structure drawing", None, &[]);
    d.description = "Bridge".into();
    let result = generate_candidate_pairs(
        &snapshot(vec![a, b, c, d], vec![], vec![]),
        DiscoveryIndexOptions {
            exhaustive_limit: 0,
            ..Default::default()
        },
    );
    assert!(result.pairs.contains(&("a".into(), "b".into())));
    assert!(result.pairs.contains(&("c".into(), "d".into())));
}

#[test]
fn unchanged_undated_export_is_an_exact_reviewed_round_trip() {
    let (mut store, path) = temp_store();
    let original = dataset(
        "Family archive",
        vec![node("card", "Unsigned postcard", None, &[])],
        vec![],
        vec![],
    );
    let imported = store.preview_import(original).unwrap();
    store.commit_import(&imported.review_id).unwrap();
    let exported = store.export_dataset().unwrap();
    let review = store.preview_import(exported).unwrap();
    assert!(review.conflicts.is_empty());
    assert_eq!(review.exact_matches.len(), 1);
    assert_eq!(review.exact_matches[0].existing_id, "card");
    assert!(review.candidate_connections.is_empty());
    let replay = store.commit_import(&review.review_id).unwrap();
    assert_eq!(replay.nodes_added, 0);
    assert_eq!(store.workspace().unwrap().nodes.len(), 1);
    drop(store);
    cleanup_db(&path);
}

#[test]
fn unresolved_endpoint_collision_blocks_reuse_of_an_existing_claim() {
    let (mut store, path) = temp_store();
    let original = dataset(
        "Disputed attribution",
        vec![
            node("card", "Postcard", None, &[]),
            node("bill", "Invoice", Some(1956), &["archive"]),
        ],
        vec![claim(
            "link",
            "card",
            "references",
            "bill",
            0.5,
            "disputed",
            "user_asserted",
        )],
        vec![],
    );
    let first = store.preview_import(original).unwrap();
    store.commit_import(&first.review_id).unwrap();
    let mut changed = store.export_dataset().unwrap();
    let card = changed
        .nodes
        .iter_mut()
        .find(|node| node.id == "card")
        .unwrap();
    card.description = "Different uncorroborated postcard".into();
    let before = serde_json::to_value(store.workspace().unwrap()).unwrap();
    let review = store.preview_import(changed).unwrap();
    assert!(
        !review
            .exact_matches
            .iter()
            .any(|entry| entry.incoming_id == "card")
    );
    assert!(
        review
            .conflicts
            .iter()
            .any(|message| message.contains("endpoint would receive a new node ID"))
    );
    assert!(store.commit_import(&review.review_id).is_err());
    assert_eq!(
        serde_json::to_value(store.workspace().unwrap()).unwrap(),
        before
    );
    drop(store);
    cleanup_db(&path);
}

#[test]
fn external_identifiers_reach_the_index_but_shared_catalogues_alone_are_weak() {
    let mut a = node("a", "Handwritten inventory", None, &[]);
    let mut b = node("b", "Accession ledger", None, &[]);
    a.metadata = json!({"doi": "10.2000/Catalogue "});
    b.metadata = json!({"doi": ["10.2000/catalogue"]});
    let mut c = node("c", "Rookery", None, &[]);
    let mut d = node("d", "Schooner", None, &[]);
    c.metadata = json!({"citation": "Old town papers"});
    d.metadata = c.metadata.clone();
    for n in [&mut a, &mut b, &mut c, &mut d] {
        n.description.clear();
    }
    let mut nodes = vec![a, b, c, d];
    for i in 0..509 {
        nodes.push(node(&format!("filler-{i}"), "Unsorted", None, &[]));
    }
    let workspace = snapshot(nodes, vec![], vec![]);
    let pairs = generate_candidate_pairs(&workspace, DiscoveryIndexOptions::default());
    assert_eq!(pairs.strategy, "indexed");
    assert_eq!(
        pairs
            .pairs
            .iter()
            .filter(|(x, y)| x == "a" && y == "b")
            .count(),
        1
    );
    let scorer = crate::scoring::ConnectionScorer::new(workspace.nodes.iter());
    let (a, b, c, d) = (
        &workspace.nodes[0],
        &workspace.nodes[1],
        &workspace.nodes[2],
        &workspace.nodes[3],
    );
    let forward = scorer.score(a, b);
    assert_eq!(forward, scorer.score(b, a));
    assert!((0.35..=1.0).contains(&forward.0) && forward.1.contains("identifier"));
    assert!(scorer.score(c, d).0 < 0.35);
}
