use std::collections::{BTreeSet, HashMap, HashSet};

use crate::{
    importer::{identity_keys, metadata_identity_keys},
    model::WorkspaceSnapshot,
};

const DEFAULT_EXHAUSTIVE_LIMIT: usize = 512;
const DEFAULT_TAG_BUCKET_CAP: usize = 200;
const DEFAULT_TERM_BUCKET_CAP: usize = 120;
const DEFAULT_IDENTITY_BUCKET_CAP: usize = 1000;
const DEFAULT_CHRONOLOGICAL_NEIGHBORS: usize = 8;

#[derive(Clone, Copy, Debug)]
pub struct DiscoveryIndexOptions {
    pub exhaustive_limit: usize,
    pub tag_bucket_cap: usize,
    pub term_bucket_cap: usize,
    pub identity_bucket_cap: usize,
    pub chronological_neighbors: usize,
}

impl Default for DiscoveryIndexOptions {
    fn default() -> Self {
        Self {
            exhaustive_limit: DEFAULT_EXHAUSTIVE_LIMIT,
            tag_bucket_cap: DEFAULT_TAG_BUCKET_CAP,
            term_bucket_cap: DEFAULT_TERM_BUCKET_CAP,
            identity_bucket_cap: DEFAULT_IDENTITY_BUCKET_CAP,
            chronological_neighbors: DEFAULT_CHRONOLOGICAL_NEIGHBORS,
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct CandidateGeneration {
    pub strategy: &'static str,
    pub total_possible_pairs: usize,
    pub pairs: Vec<(String, String)>,
    pub skipped_high_frequency_buckets: usize,
}

fn pair_key(left: &str, right: &str) -> (String, String) {
    if left <= right {
        (left.to_string(), right.to_string())
    } else {
        (right.to_string(), left.to_string())
    }
}

fn terms(title: &str, description: &str) -> HashSet<String> {
    format!("{title} {description}")
        .split(|character: char| !character.is_alphanumeric())
        .filter_map(crate::scoring::index_term)
        .collect()
}

// Ordinals are assigned in stable ID order. Each node enters each posting
// once, so emitting a bucket does not need another set of cloned node IDs.
fn emit_bucket_pairs(
    buckets: HashMap<String, Vec<usize>>,
    cap: usize,
    pairs: &mut BTreeSet<(usize, usize)>,
) -> usize {
    let mut skipped = 0;
    for ids in buckets.into_values() {
        if ids.len() > cap {
            skipped += 1;
            continue;
        }
        for (offset, &left) in ids.iter().enumerate() {
            for &right in &ids[offset + 1..] {
                pairs.insert((left, right));
            }
        }
    }
    skipped
}

fn add_bucket(map: &mut HashMap<String, Vec<usize>>, key: String, ordinal: usize) {
    if !key.is_empty() {
        map.entry(key).or_default().push(ordinal);
    }
}

pub fn generate_candidate_pairs(
    snapshot: &WorkspaceSnapshot,
    options: DiscoveryIndexOptions,
) -> CandidateGeneration {
    let total_possible_pairs = snapshot
        .nodes
        .len()
        .saturating_mul(snapshot.nodes.len().saturating_sub(1))
        / 2;
    if snapshot.nodes.len() <= options.exhaustive_limit {
        let mut pairs = Vec::with_capacity(total_possible_pairs);
        for left in 0..snapshot.nodes.len() {
            for right in (left + 1)..snapshot.nodes.len() {
                pairs.push(pair_key(
                    &snapshot.nodes[left].id,
                    &snapshot.nodes[right].id,
                ));
            }
        }
        return CandidateGeneration {
            strategy: "exhaustive",
            total_possible_pairs,
            pairs,
            skipped_high_frequency_buckets: 0,
        };
    }

    let mut identity_buckets = HashMap::new();
    let mut tag_buckets = HashMap::new();
    let mut term_buckets = HashMap::new();
    let mut nodes: Vec<_> = snapshot.nodes.iter().collect();
    nodes.sort_unstable_by(|a, b| a.id.cmp(&b.id));
    for (ordinal, node) in nodes.iter().enumerate() {
        for key in identity_keys(node) {
            add_bucket(&mut identity_buckets, key, ordinal);
        }
        for key in metadata_identity_keys(node) {
            add_bucket(&mut identity_buckets, format!("external:{key}"), ordinal);
        }
        let tags: HashSet<_> = node
            .tags
            .iter()
            .map(|tag| tag.trim().to_lowercase())
            .collect();
        for tag in tags {
            add_bucket(&mut tag_buckets, tag, ordinal);
        }
        let mut indexed_terms = terms(&node.title, &node.description);
        for alias in &node.aliases {
            indexed_terms.extend(terms(alias, ""));
        }
        if let Some(citation) = node.metadata.get("citation").and_then(|v| v.as_str()) {
            indexed_terms.extend(terms(citation, ""));
        }
        for term in indexed_terms {
            add_bucket(&mut term_buckets, term, ordinal);
        }
    }

    let mut pairs = BTreeSet::new();
    let mut skipped_high_frequency_buckets = 0;
    skipped_high_frequency_buckets += emit_bucket_pairs(
        identity_buckets,
        options.identity_bucket_cap.max(options.tag_bucket_cap),
        &mut pairs,
    );
    skipped_high_frequency_buckets +=
        emit_bucket_pairs(tag_buckets, options.tag_bucket_cap, &mut pairs);
    skipped_high_frequency_buckets +=
        emit_bucket_pairs(term_buckets, options.term_bucket_cap, &mut pairs);

    let mut dated: Vec<_> = nodes
        .iter()
        .enumerate()
        .filter_map(|(i, node)| node.year_start.map(|year| (year, i)))
        .collect();
    dated.sort_unstable();
    for index in 0..dated.len() {
        for offset in 1..=options.chronological_neighbors {
            let Some(right) = dated.get(index + offset) else {
                break;
            };
            pairs.insert((dated[index].1.min(right.1), dated[index].1.max(right.1)));
        }
    }

    CandidateGeneration {
        strategy: "indexed",
        total_possible_pairs,
        pairs: pairs
            .into_iter()
            .map(|(a, b)| (nodes[a].id.clone(), nodes[b].id.clone()))
            .collect(),
        skipped_high_frequency_buckets,
    }
}

#[cfg(test)]
mod benchmark_tests {
    use std::time::Instant;

    use serde_json::json;

    use super::{DiscoveryIndexOptions, generate_candidate_pairs, pair_key};
    use crate::model::{EpochNode, WorkspaceSnapshot};

    const BENCH_TS: &str = "2026-01-01T00:00:00Z";

    fn benchmark_node(index: usize, total: usize) -> EpochNode {
        let denominator = total.saturating_sub(1).max(1) as i64;
        let year = -1000 + ((3000_i64 * index as i64) / denominator) as i32;
        let primary_tag = format!("topic-{:02}", (index % 80) + 1);
        let secondary_tag = format!("topic-{:02}", ((index * 37 + 17) % 80) + 1);
        let mut tags = vec![primary_tag];
        if secondary_tag != tags[0] {
            tags.push(secondary_tag);
        }

        EpochNode {
            id: format!("synthetic-node-{}", index + 1),
            kind: "idea".into(),
            title: format!("Synthetic Node {}", index + 1),
            description: format!(
                "Deterministic synthetic fixture node {} benchmark data.",
                index + 1
            ),
            year_start: Some(year),
            year_end: None,
            date_start: None,
            date_end: None,
            temporal_precision: "year".into(),
            temporal_certainty: 1.0,
            aliases: Vec::new(),
            tags,
            metadata: json!({"syntheticFixture": true, "ordinal": index + 1}),
            created_at: BENCH_TS.into(),
            updated_at: BENCH_TS.into(),
        }
    }

    fn benchmark_snapshot(size: usize) -> WorkspaceSnapshot {
        WorkspaceSnapshot {
            nodes: (0..size).map(|index| benchmark_node(index, size)).collect(),
            claims: Vec::new(),
            timelines: Vec::new(),
            suggestions: Vec::new(),
            stats: Default::default(),
        }
    }

    fn reference_node(
        id: &str,
        kind: &str,
        title: &str,
        description: &str,
        year: i32,
        tags: &[&str],
    ) -> EpochNode {
        EpochNode {
            id: id.into(),
            kind: kind.into(),
            title: title.into(),
            description: description.into(),
            year_start: Some(year),
            year_end: None,
            date_start: None,
            date_end: None,
            temporal_precision: "year".into(),
            temporal_certainty: 0.9,
            aliases: Vec::new(),
            tags: tags.iter().map(|tag| (*tag).to_string()).collect(),
            metadata: json!({"recallReference": true}),
            created_at: BENCH_TS.into(),
            updated_at: BENCH_TS.into(),
        }
    }

    fn recall_snapshot(size: usize) -> WorkspaceSnapshot {
        const REFERENCE_COUNT: usize = 7;
        assert!(size > REFERENCE_COUNT);
        let mut workspace = benchmark_snapshot(size - REFERENCE_COUNT);
        workspace.nodes.extend([
            reference_node(
                "idea-zero-number",
                "idea",
                "Zero as a number",
                "Emergence and formal treatment of zero as a number.",
                628,
                &["mathematics", "numbers", "notation"],
            ),
            reference_node(
                "idea-positional-notation",
                "idea",
                "Positional numeral systems",
                "Place-value notation gives an empty position structural meaning.",
                700,
                &["mathematics", "numbers", "notation"],
            ),
            reference_node(
                "idea-symbolic-algebra",
                "idea",
                "Symbolic algebra",
                "Symbolic notation makes mathematical relationships manipulable as general rules.",
                1100,
                &["mathematics", "algebra", "notation"],
            ),
            reference_node(
                "idea-binary-arithmetic",
                "idea",
                "Binary arithmetic",
                "Two-symbol arithmetic later becomes useful in digital systems.",
                1703,
                &["mathematics", "binary", "logic"],
            ),
            reference_node(
                "idea-boolean-algebra",
                "idea",
                "Boolean algebra",
                "Formal algebra of logical operations that maps naturally to switching systems.",
                1854,
                &["logic", "binary", "computation"],
            ),
            reference_node(
                "idea-switching-logic",
                "technology",
                "Switching logic",
                "Logical operations represented in switching circuits bridge formal logic and digital hardware.",
                1937,
                &["logic", "electronics", "computation"],
            ),
            reference_node(
                "technology-digital-computing",
                "technology",
                "Digital computing",
                "Digital computers combine mathematical, logical, material, organizational, and engineering trails.",
                1940,
                &["computation", "electronics", "binary", "technology"],
            ),
        ]);
        workspace
    }

    #[test]
    #[ignore]
    fn discovery_benchmark_1k_10k() {
        for size in [1_000_usize, 10_000_usize] {
            let workspace = benchmark_snapshot(size);
            let started = Instant::now();
            let result = generate_candidate_pairs(&workspace, DiscoveryIndexOptions::default());
            let elapsed = started.elapsed();
            let reduction_percent = if result.total_possible_pairs == 0 {
                0.0
            } else {
                100.0 * (1.0 - (result.pairs.len() as f64 / result.total_possible_pairs as f64))
            };

            println!(
                "DISCOVERY_BENCHMARK nodes={} strategy={} total_pairs={} candidate_pairs={} reduction_percent={:.3} skipped_buckets={} elapsed_ms={:.3}",
                size,
                result.strategy,
                result.total_possible_pairs,
                result.pairs.len(),
                reduction_percent,
                result.skipped_high_frequency_buckets,
                elapsed.as_secs_f64() * 1000.0
            );

            assert_eq!(result.strategy, "indexed");
            assert!(result.pairs.len() < result.total_possible_pairs);
        }
    }

    #[test]
    #[ignore]
    fn discovery_recall_benchmark_10k() {
        let workspace = recall_snapshot(10_000);
        let expected_pairs = [
            ("idea-zero-number", "idea-positional-notation"),
            ("idea-positional-notation", "idea-symbolic-algebra"),
            ("idea-symbolic-algebra", "idea-binary-arithmetic"),
            ("idea-binary-arithmetic", "idea-boolean-algebra"),
            ("idea-boolean-algebra", "idea-switching-logic"),
            ("idea-switching-logic", "technology-digital-computing"),
        ];

        let started = Instant::now();
        let result = generate_candidate_pairs(&workspace, DiscoveryIndexOptions::default());
        let elapsed = started.elapsed();
        let recalled = expected_pairs
            .iter()
            .filter(|(left, right)| result.pairs.contains(&pair_key(left, right)))
            .count();
        let recall_percent = 100.0 * recalled as f64 / expected_pairs.len() as f64;
        let reduction_percent = if result.total_possible_pairs == 0 {
            0.0
        } else {
            100.0 * (1.0 - (result.pairs.len() as f64 / result.total_possible_pairs as f64))
        };

        println!(
            "DISCOVERY_RECALL nodes={} strategy={} reference_pairs={} recalled={} recall_percent={:.3} total_pairs={} candidate_pairs={} reduction_percent={:.3} skipped_buckets={} elapsed_ms={:.3}",
            workspace.nodes.len(),
            result.strategy,
            expected_pairs.len(),
            recalled,
            recall_percent,
            result.total_possible_pairs,
            result.pairs.len(),
            reduction_percent,
            result.skipped_high_frequency_buckets,
            elapsed.as_secs_f64() * 1000.0
        );

        assert_eq!(result.strategy, "indexed");
        assert_eq!(
            recalled,
            expected_pairs.len(),
            "indexed discovery dropped a known-good Zero → Computing reference relationship"
        );
    }
}
