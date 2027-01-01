// File-free evaluation of the product modules. No SQLite, Tauri or owner profile.
#[path = "../../../src-tauri/src/discovery.rs"]
mod discovery;
#[path = "../../../src-tauri/src/importer.rs"]
mod importer;
#[path = "../../../src-tauri/src/model.rs"]
mod model;
#[path = "../../../src-tauri/src/scoring.rs"]
mod scoring;
#[path = "../../../src-tauri/src/timestamp.rs"]
mod timestamp;
#[path = "../../../src-tauri/src/validation.rs"]
mod validation;

use model::{EpochDataset, WorkspaceSnapshot};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Deserialize)]
struct Input {
    dataset: EpochDataset,
    dismissed: Vec<[String; 2]>,
}

#[derive(Serialize)]
struct Row {
    pair: [String; 2],
    score: f64,
    reason: String,
}

fn key(a: &str, b: &str) -> [String; 2] {
    let mut ids = [a.to_owned(), b.to_owned()];
    ids.sort();
    ids
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let Input { dataset, dismissed } = serde_json::from_reader(std::io::stdin().lock())?;
    if dataset.nodes.len() > 513
        || dataset
            .nodes
            .iter()
            .any(|n| n.metadata["syntheticFixture"] != true)
    {
        return Err("Expected a bounded synthetic archive".into());
    }
    let mut snapshot = WorkspaceSnapshot::default();
    let preview = importer::build_preview(&snapshot, &dataset)?;
    if !preview.conflicts.is_empty() {
        return Err(preview.conflicts.join("; ").into());
    }
    snapshot.nodes = dataset.nodes;
    snapshot.claims = dataset.claims;
    snapshot.timelines = dataset.timelines;
    let nodes: HashMap<_, _> = snapshot.nodes.iter().map(|n| (&n.id, n)).collect();
    let mut excluded: HashSet<_> = snapshot
        .claims
        .iter()
        .map(|c| key(&c.subject_id, &c.object_id))
        .collect();
    for [a, b] in dismissed {
        if a == b
            || !nodes.contains_key(&a)
            || !nodes.contains_key(&b)
            || !excluded.insert(key(&a, &b))
        {
            return Err("Invalid dismissal".into());
        }
    }
    let generated = discovery::generate_candidate_pairs(&snapshot, Default::default());
    let scorer = scoring::ConnectionScorer::new(snapshot.nodes.iter());
    let mut rows = Vec::new();
    for (a, b) in &generated.pairs {
        if excluded.contains(&key(a, b)) {
            continue;
        }
        let (left, right) = (nodes[a], nodes[b]);
        let (score, reason) = scorer.score(left, right);
        if !score.is_finite() {
            return Err("Invalid score".into());
        }
        // Same orientation and tie order as Store::discover_connections.
        let pair = match (left.year_start, right.year_start) {
            (Some(x), Some(y)) if x > y => [b.clone(), a.clone()],
            _ => [a.clone(), b.clone()],
        };
        rows.push(Row {
            pair,
            score,
            reason,
        });
    }
    rows.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| a.pair.cmp(&b.pair))
    });
    serde_json::to_writer(
        std::io::stdout().lock(),
        &serde_json::json!({
            "strategy":generated.strategy, "generated":generated.pairs.len(),
            "skippedBuckets":generated.skipped_high_frequency_buckets, "rows":rows
        }),
    )?;
    Ok(())
}
