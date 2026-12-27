use std::{
    fs,
    path::{Path, PathBuf},
};

use uuid::Uuid;

use crate::{
    model::{CreateNodeInput, DiscoverConnectionsInput},
    store::EpochStore,
};

fn temp_store() -> (EpochStore, PathBuf) {
    let path =
        std::env::temp_dir().join(format!("epoch-discovery-store-{}.sqlite3", Uuid::new_v4()));
    let store = EpochStore::open(&path).expect("temporary EPOCH store should open");
    (store, path)
}

fn cleanup_db(path: &Path) {
    let _ = fs::remove_file(path);
    let raw = path.to_string_lossy();
    let _ = fs::remove_file(format!("{raw}-wal"));
    let _ = fs::remove_file(format!("{raw}-shm"));
}

fn create_discoverable_pair(store: &mut EpochStore) -> (String, String) {
    let left = store
        .create_node(CreateNodeInput {
            kind: "idea".into(),
            title: "Shared Alpha".into(),
            description: "Common discovery bridge".into(),
            year_start: Some(1900),
            year_end: None,
            aliases: Vec::new(),
            tags: vec!["shared".into(), "discovery".into()],
        })
        .expect("left node should be created");
    let right = store
        .create_node(CreateNodeInput {
            kind: "idea".into(),
            title: "Shared Beta".into(),
            description: "Common discovery bridge".into(),
            year_start: Some(1901),
            year_end: None,
            aliases: Vec::new(),
            tags: vec!["shared".into(), "discovery".into()],
        })
        .expect("right node should be created");
    (left.id, right.id)
}

fn discover(store: &mut EpochStore) -> crate::model::DiscoveryReport {
    store
        .discover_connections(DiscoverConnectionsInput {
            min_score: 0.5,
            max_suggestions: 10,
        })
        .expect("connection discovery should succeed")
}

#[test]
fn discovery_suggestions_persist_suppress_duplicates_and_remember_dismissal() {
    let (mut store, path) = temp_store();
    create_discoverable_pair(&mut store);

    let first = discover(&mut store);
    assert_eq!(first.strategy, "exhaustive");
    assert_eq!(first.total_possible_pairs, 1);
    assert_eq!(first.candidate_pairs_generated, 1);
    assert_eq!(first.pairs_scanned, 1);
    assert_eq!(first.suggestions_added, 1);
    assert_eq!(first.skipped_existing_connections, 0);
    assert_eq!(first.reduction_percent, 0.0);

    let workspace = store.workspace().expect("workspace should load");
    assert_eq!(workspace.stats.pending_suggestion_count, 1);
    assert_eq!(workspace.suggestions.len(), 1);
    assert_eq!(workspace.suggestions[0].relation, "associated_with");
    assert_eq!(workspace.suggestions[0].state, "pending");
    let suggestion_id = workspace.suggestions[0].id.clone();

    drop(store);
    let mut store = EpochStore::open(&path).expect("store should reopen");
    let reopened = store.workspace().expect("reopened workspace should load");
    assert_eq!(reopened.stats.pending_suggestion_count, 1);
    assert_eq!(reopened.suggestions.len(), 1);
    assert_eq!(reopened.suggestions[0].id, suggestion_id);

    let duplicate_run = discover(&mut store);
    assert_eq!(duplicate_run.suggestions_added, 0);
    assert_eq!(duplicate_run.skipped_existing_connections, 1);
    assert_eq!(
        store
            .workspace()
            .expect("workspace after duplicate discovery")
            .suggestions
            .len(),
        1
    );

    let dismissed = store
        .dismiss_suggestion(&suggestion_id)
        .expect("pending suggestion should dismiss");
    assert_eq!(dismissed.state, "dismissed");
    assert_eq!(
        store
            .workspace()
            .expect("workspace after dismissal")
            .stats
            .pending_suggestion_count,
        0
    );

    drop(store);
    let mut store = EpochStore::open(&path).expect("store should reopen after dismissal");
    let reopened = store.workspace().expect("dismissed workspace should load");
    assert_eq!(reopened.stats.pending_suggestion_count, 0);
    assert_eq!(reopened.suggestions.len(), 1);
    assert_eq!(reopened.suggestions[0].state, "dismissed");

    let after_dismissal = discover(&mut store);
    assert_eq!(after_dismissal.suggestions_added, 0);
    assert_eq!(after_dismissal.skipped_existing_connections, 1);
    assert_eq!(
        store
            .workspace()
            .expect("workspace after rediscovery")
            .suggestions
            .len(),
        1
    );

    drop(store);
    cleanup_db(&path);
}

#[test]
fn accepted_discovery_suggestion_becomes_claim_and_survives_restart() {
    let (mut store, path) = temp_store();
    let (left_id, right_id) = create_discoverable_pair(&mut store);
    let report = discover(&mut store);
    assert_eq!(report.suggestions_added, 1);

    let suggestion_id = store
        .workspace()
        .expect("workspace should load")
        .suggestions[0]
        .id
        .clone();
    let claim = store
        .accept_suggestion(&suggestion_id, "influenced".into(), 0.77)
        .expect("pending suggestion should accept");

    assert_eq!(claim.subject_id, left_id);
    assert_eq!(claim.object_id, right_id);
    assert_eq!(claim.relation, "influenced");
    assert_eq!(claim.status, "hypothesis");
    assert_eq!(claim.provenance, "user_asserted");
    assert!((claim.confidence - 0.77).abs() < 1e-12);
    assert_eq!(claim.metadata["acceptedFromSuggestion"], suggestion_id);

    let accepted = store.workspace().expect("accepted workspace should load");
    assert_eq!(accepted.stats.pending_suggestion_count, 0);
    assert_eq!(accepted.stats.claim_count, 1);
    assert_eq!(accepted.suggestions.len(), 1);
    assert_eq!(accepted.suggestions[0].state, "accepted");

    drop(store);
    let mut store = EpochStore::open(&path).expect("store should reopen after acceptance");
    let reopened = store
        .workspace()
        .expect("accepted workspace should persist");
    assert_eq!(reopened.stats.pending_suggestion_count, 0);
    assert_eq!(reopened.stats.claim_count, 1);
    assert_eq!(reopened.suggestions.len(), 1);
    assert_eq!(reopened.suggestions[0].state, "accepted");
    assert_eq!(reopened.claims[0].relation, "influenced");
    assert_eq!(reopened.claims[0].provenance, "user_asserted");

    let after_acceptance = discover(&mut store);
    assert_eq!(after_acceptance.suggestions_added, 0);
    assert_eq!(after_acceptance.skipped_existing_connections, 1);

    drop(store);
    cleanup_db(&path);
}

#[test]
fn stale_reviews_cannot_reverse_a_decision_or_assert_a_second_claim() {
    let (mut first, path) = temp_store();
    create_discoverable_pair(&mut first);
    discover(&mut first);
    let id = first.workspace().unwrap().suggestions[0].id.clone();
    let mut second = EpochStore::open(&path).unwrap();
    first
        .accept_suggestion(&id, "associated_with".into(), 0.0)
        .unwrap();
    assert!(second.dismiss_suggestion(&id).is_err());
    assert!(
        second
            .accept_suggestion(&id, "influenced".into(), 1.0)
            .is_err()
    );
    let saved = second.workspace().unwrap();
    assert_eq!(saved.claims.len(), 1);
    assert_eq!(saved.claims[0].confidence, 0.0);
    assert_eq!(saved.suggestions[0].state, "accepted");
    drop(first);
    drop(second);
    cleanup_db(&path);
}
