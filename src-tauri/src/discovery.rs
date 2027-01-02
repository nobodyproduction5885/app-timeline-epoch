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

// Discovery-only context. Never use a review lead for identity reconciliation.
const REVIEW_GROUP_CAP: usize = 24;

#[derive(Default)]
pub(crate) struct ReviewLinks {
    pub timelines: BTreeSet<usize>,
    pub topics: BTreeSet<usize>,
    pub anchors: BTreeSet<usize>,
    pub disputes: BTreeSet<usize>,
    pub paired_disputes: BTreeSet<usize>,
    pub references: BTreeSet<usize>,
    pub periods: Vec<(i32, i32)>,
    pub testimony: BTreeSet<String>,
}

pub(crate) fn review_links(snapshot: &WorkspaceSnapshot) -> HashMap<&str, ReviewLinks> {
    let mut links: HashMap<&str, ReviewLinks> = HashMap::new();
    let years: HashMap<_, _> = snapshot
        .nodes
        .iter()
        .filter_map(|n| {
            n.year_start
                .map(|start| (&n.id, (start, n.year_end.unwrap_or(start))))
        })
        .collect();
    for (i, timeline) in snapshot.timelines.iter().enumerate() {
        // No recursive expansion or broad dynamic tag groups. Direct co-membership
        // is context for comparison, never evidence that two records agree.
        if (2..=REVIEW_GROUP_CAP).contains(&timeline.node_ids.len()) {
            let dated: Vec<_> = timeline
                .node_ids
                .iter()
                .filter_map(|id| years.get(id))
                .collect();
            let period = if dated.len() >= 3 {
                let start = dated.iter().map(|r| r.0).min().unwrap();
                let end = dated.iter().map(|r| r.1).max().unwrap();
                (end.saturating_sub(start) <= 5).then_some((start, end))
            } else {
                None
            };
            for id in &timeline.node_ids {
                let link = links.entry(id).or_default();
                link.timelines.insert(i);
                if !years.contains_key(id) {
                    link.periods.extend(period);
                }
            }
        }
    }
    let mut accounts: HashMap<&str, BTreeSet<&str>> = HashMap::new();
    let mut references: HashMap<&str, BTreeSet<&str>> = HashMap::new();
    for c in &snapshot.claims {
        if c.status != "rejected" && c.relation == "references" {
            references
                .entry(&c.object_id)
                .or_default()
                .insert(&c.subject_id);
        }
        if c.status == "rejected" || c.evidence.is_empty() {
            continue;
        }
        if c.status == "disputed" {
            for (anchor, other) in [(&c.subject_id, &c.object_id), (&c.object_id, &c.subject_id)] {
                accounts.entry(anchor).or_default().insert(other);
            }
        }
        // Bound the amount of source text indexed per record. Keep a stable
        // lexical subset even when claim or evidence order changes.
        for quote in c.evidence.iter().filter_map(|e| e.quote.as_deref()) {
            for token in quote
                .split(|ch: char| !ch.is_alphanumeric())
                .take(128)
                .filter_map(crate::scoring::index_term)
            {
                for id in [&c.subject_id, &c.object_id] {
                    let terms = &mut links.entry(id).or_default().testimony;
                    terms.insert(token.clone());
                    if terms.len() > 64 {
                        terms.pop_last();
                    }
                }
            }
        }
    }
    for (i, (anchor, peers)) in accounts.iter().enumerate() {
        let sources = references.get(anchor);
        if peers.len() + sources.map_or(0, BTreeSet::len) > REVIEW_GROUP_CAP {
            continue;
        }
        if let Some(sources) = sources {
            for source in sources {
                links.entry(source).or_default().references.insert(i);
            }
        }
        if peers.len() >= 2 || sources.is_some() {
            links.entry(anchor).or_default().anchors.insert(i);
            for peer in peers {
                let link = links.entry(peer).or_default();
                link.disputes.insert(i);
                if peers.len() == 2 {
                    link.paired_disputes.insert(i);
                }
            }
        }
    }
    // Propagate context one step only. A direct account or reference
    // connects its small timeline to the dispute. Never expand nested views
    // or infer additional claims. Keep only a bounded set per timeline.
    for timeline in &snapshot.timelines {
        if !(2..=REVIEW_GROUP_CAP).contains(&timeline.node_ids.len()) {
            continue;
        }
        let mut topics = BTreeSet::new();
        for id in &timeline.node_ids {
            let link = &links[id.as_str()];
            topics.extend(
                link.disputes
                    .union(&link.references)
                    .take(REVIEW_GROUP_CAP + 1)
                    .copied(),
            );
            if topics.len() > REVIEW_GROUP_CAP {
                break;
            }
        }
        if !topics.is_empty() && topics.len() <= REVIEW_GROUP_CAP {
            for id in &timeline.node_ids {
                let link = links.get_mut(id.as_str()).unwrap();
                link.topics.extend(&topics);
            }
        }
    }
    links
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

    let context = review_links(snapshot);
    let mut groups = HashMap::new();
    // A large import can push rare kinds apart in chronological order.
    // Keep a small minority kind searchable across dates and timelines,
    // including undated records. Membership never contributes to the score.
    let mut kinds = HashMap::new();
    let mut identity_buckets = HashMap::new();
    let mut tag_buckets = HashMap::new();
    let mut term_buckets = HashMap::new();
    let mut quote_buckets = HashMap::new();
    let mut nodes: Vec<_> = snapshot.nodes.iter().collect();
    nodes.sort_unstable_by(|a, b| a.id.cmp(&b.id));
    for (ordinal, node) in nodes.iter().enumerate() {
        add_bucket(&mut kinds, node.kind.clone(), ordinal);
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
        if let Some(links) = context.get(node.id.as_str()) {
            for token in &links.testimony {
                add_bucket(&mut quote_buckets, token.clone(), ordinal);
            }
            for group in &links.timelines {
                add_bucket(&mut groups, format!("timeline:{group}"), ordinal);
            }
            for group in links.disputes.union(&links.references) {
                add_bucket(&mut groups, format!("dispute:{group}"), ordinal);
            }
        }
        for term in indexed_terms {
            add_bucket(&mut term_buckets, term, ordinal);
        }
    }

    let mut pairs = BTreeSet::new();
    // One kind per node bounds additional work to at most 23 peers each.
    // Common kinds are outside this fallback, not skipped term buckets.
    kinds.retain(|_, ids| ids.len() <= REVIEW_GROUP_CAP && ids.len() <= nodes.len() / 4);
    emit_bucket_pairs(kinds, REVIEW_GROUP_CAP, &mut pairs);
    let mut skipped_high_frequency_buckets =
        emit_bucket_pairs(groups, REVIEW_GROUP_CAP, &mut pairs);
    skipped_high_frequency_buckets += emit_bucket_pairs(
        identity_buckets,
        options.identity_bucket_cap.max(options.tag_bucket_cap),
        &mut pairs,
    );
    skipped_high_frequency_buckets +=
        emit_bucket_pairs(tag_buckets, options.tag_bucket_cap, &mut pairs);
    // Join quotations to record text separately. Repeated quotations must
    // never evict an existing text bucket or link two sources by quotation alone.
    for (term, sources) in quote_buckets {
        let Some(records) = term_buckets.get(&term) else {
            continue;
        };
        if sources.len() > options.term_bucket_cap || records.len() > options.term_bucket_cap {
            skipped_high_frequency_buckets += 1;
            continue;
        }
        for &source in &sources {
            for &record in records {
                if source != record {
                    pairs.insert((source.min(record), source.max(record)));
                }
            }
        }
    }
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

#[cfg(test)]
mod review_tests {
    use super::*;
    use crate::model::{Claim, EpochNode, Evidence, Timeline};
    use crate::scoring::ConnectionScorer;
    use serde_json::json;

    fn record(id: &str, title: &str, description: &str) -> EpochNode {
        EpochNode {
            id: id.into(),
            title: title.into(),
            description: description.into(),
            kind: "artifact".into(),
            year_start: None,
            year_end: None,
            date_start: None,
            date_end: None,
            temporal_precision: "unknown".into(),
            temporal_certainty: 0.0,
            tags: vec![],
            aliases: vec![],
            metadata: json!({}),
            created_at: "2000-01-01T00:00:00Z".into(),
            updated_at: "2000-01-01T00:00:00Z".into(),
        }
    }

    fn account(id: &str, subject: &str, quote: &str) -> Claim {
        Claim {
            id: id.into(),
            subject_id: subject.into(),
            object_id: "meeting".into(),
            relation: "associated_with".into(),
            status: "disputed".into(),
            provenance: "source_asserted".into(),
            summary: quote.into(),
            metadata: json!({}),
            confidence: 0.5,
            created_at: "2000-01-01T00:00:00Z".into(),
            evidence: vec![Evidence {
                id: format!("{id}-source"),
                claim_id: id.into(),
                kind: "document".into(),
                label: "Test source".into(),
                url: None,
                citation: None,
                quote: Some(quote.into()),
                source_date: None,
                confidence: 0.6,
                metadata: json!({}),
            }],
        }
    }

    fn archive() -> WorkspaceSnapshot {
        WorkspaceSnapshot {
            nodes: vec![
                record("a", "Dispatch", "Supplies arrived intact"),
                record("b", "Minutes", "Porters reported damage"),
                record("meeting", "Inquiry", ""),
                record("c", "Stock count", "Porcelain"),
            ],
            claims: vec![
                account("first", "a", "Porcelain"),
                account("second", "b", "Crates"),
            ],
            ..Default::default()
        }
    }

    fn indexed(s: &WorkspaceSnapshot) -> Vec<(String, String)> {
        generate_candidate_pairs(
            s,
            DiscoveryIndexOptions {
                exhaustive_limit: 0,
                chronological_neighbors: 0,
                ..Default::default()
            },
        )
        .pairs
    }

    #[test]
    fn disputed_accounts_are_comparable_without_asserting_agreement() {
        let mut s = archive();
        let before = serde_json::to_value(&s).unwrap();
        let pairs = indexed(&s);
        assert!(pairs.contains(&pair_key("a", "b")));
        let scorer = ConnectionScorer::for_discovery(&s);
        let score = scorer.score(&s.nodes[0], &s.nodes[1]);
        assert!(score.0 >= 0.35 && score.1.contains("disputed"));
        assert_eq!(score, scorer.score(&s.nodes[1], &s.nodes[0]));
        assert_eq!(before, serde_json::to_value(&s).unwrap());
        s.claims.reverse();
        s.nodes.reverse();
        assert_eq!(pairs, indexed(&s));
        assert_eq!(
            score,
            ConnectionScorer::for_discovery(&s).score(&s.nodes[3], &s.nodes[2])
        );
    }

    #[test]
    fn focused_disputes_get_priority_without_promoting_every_pair_in_a_group() {
        let mut s = archive();
        let compare = |s: &WorkspaceSnapshot| {
            ConnectionScorer::for_discovery(s).score(&s.nodes[0], &s.nodes[1])
        };
        let original = compare(&s);
        assert!(original.1.contains("two accounts"));
        s.claims.push(account("third", "c", "Spillage"));
        let broad = compare(&s);
        assert!(broad.0 < original.0 && !broad.1.contains("two accounts"));
        s.claims[2].status = "rejected".into();
        assert_eq!(compare(&s), original);
    }

    #[test]
    fn isolated_calendar_words_do_not_outrank_distinctive_matches() {
        let mut s = archive();
        s.claims.clear();
        s.nodes[0].description = "June delivery".into();
        s.nodes[1].description = "June departure".into();
        let ordinary = ConnectionScorer::new(s.nodes.iter()).score(&s.nodes[0], &s.nodes[1]);
        let weak = ConnectionScorer::for_discovery(&s).score(&s.nodes[0], &s.nodes[1]);
        assert!(!ordinary.1.contains("calendar"));
        assert!(weak.1.contains("calendar") && weak.0 <= ordinary.0);
        s.nodes[1].description = "June delivery".into();
        let strong = ConnectionScorer::for_discovery(&s).score(&s.nodes[0], &s.nodes[1]);
        assert!(strong.0 > weak.0 && !strong.1.contains("calendar"));
    }

    #[test]
    fn quotation_bridges_different_terms_and_rejection_removes_it() {
        let mut s = archive();
        s.nodes[0].tags.push("fragile".into());
        s.nodes[3].tags.push("fragile".into());
        let score = ConnectionScorer::for_discovery(&s).score(&s.nodes[0], &s.nodes[3]);
        assert!(score.0 >= 0.35 && score.1.contains("porcelain"));
        s.nodes[0].tags.clear();
        s.nodes[3].tags.clear();
        assert!(indexed(&s).contains(&pair_key("a", "c")));
        assert!(
            ConnectionScorer::new(s.nodes.iter())
                .score(&s.nodes[0], &s.nodes[3])
                .0
                < 0.35
        );
        s.claims[0].status = "rejected".into();
        assert!(!indexed(&s).contains(&pair_key("a", "c")));
        assert!(!indexed(&s).contains(&pair_key("a", "b")));
        assert!(
            ConnectionScorer::for_discovery(&s)
                .score(&s.nodes[0], &s.nodes[3])
                .0
                < 0.35
        );
    }

    #[test]
    fn references_can_surface_but_large_dispute_groups_do_not_expand() {
        let mut s = archive();
        s.claims[1].relation = "references".into();
        s.claims[1].status = "supported".into();
        let result = ConnectionScorer::for_discovery(&s).score(&s.nodes[0], &s.nodes[1]);
        assert!(result.0 >= 0.35 && result.1.contains("reference"));
        for i in 0..REVIEW_GROUP_CAP {
            let id = format!("witness{i}");
            s.nodes.push(record(&id, &id, ""));
            s.claims.push(account(&id, &id, ""));
        }
        assert!(!indexed(&s).contains(&pair_key("a", "b")));
    }

    #[test]
    fn undated_members_keep_their_dates_unknown_and_external_ids_still_work() {
        let mut s = archive();
        s.claims.clear();
        for n in &mut s.nodes[1..] {
            n.year_start = Some(1730);
        }
        s.nodes[0].description = "Ferryman at the causeway".into();
        s.nodes.push(record("late", "Ferry service", "Ferryman"));
        s.nodes[4].year_start = Some(1910);
        s.timelines.push(Timeline {
            id: "early".into(),
            title: "Early notes".into(),
            description: String::new(),
            node_ids: s.nodes[..4].iter().map(|n| n.id.clone()).collect(),
            timeline_ids: vec![],
            query_tags: vec![],
            featured: false,
            created_at: String::new(),
            updated_at: String::new(),
        });
        let result = ConnectionScorer::for_discovery(&s).score(&s.nodes[0], &s.nodes[4]);
        assert!(result.0 < 0.35 && result.1.contains("period"));
        assert_eq!(s.nodes[0].year_start, None);
        assert!(indexed(&s).contains(&pair_key("a", "b")));
        s.nodes[0].metadata = json!({"doi":"10.1234/Test"});
        s.nodes[4].metadata = json!({"doi":"10.1234/test"});
        assert!(
            ConnectionScorer::for_discovery(&s)
                .score(&s.nodes[0], &s.nodes[4])
                .0
                >= 0.7
        );
    }

    #[test]
    fn repeated_titles_need_independent_support() {
        let mut s = archive();
        s.claims.clear();
        s.nodes[0].title = "Gilded mirror".into();
        s.nodes[1].title = "Gilded mirror".into();
        s.nodes[3].description = "Gilded mirror".into();
        let result = ConnectionScorer::for_discovery(&s).score(&s.nodes[0], &s.nodes[3]);
        assert!(result.0 < 0.35 && result.1.contains("title reused"));
        s.nodes[0].description = "Fractured silver backing".into();
        s.nodes[3].description = "Fractured silver backing".into();
        let scorer = ConnectionScorer::for_discovery(&s);
        let strong = scorer.score(&s.nodes[0], &s.nodes[3]);
        assert!(strong.0 >= 0.35);
        assert_eq!(strong, scorer.score(&s.nodes[3], &s.nodes[0]));
    }

    #[test]
    fn quote_frequency_cannot_evict_a_text_pair_or_create_self_links() {
        let mut s = archive();
        s.nodes.push(record("d", "Invoice", "Porcelain"));
        s.claims.push(account("third", "b", "Porcelain"));
        let generated = generate_candidate_pairs(
            &s,
            DiscoveryIndexOptions {
                exhaustive_limit: 0,
                term_bucket_cap: 2,
                chronological_neighbors: 0,
                ..Default::default()
            },
        );
        assert!(generated.pairs.contains(&pair_key("c", "d")));
        assert!(!generated.pairs.contains(&pair_key("a", "c")));
        assert!(indexed(&s).iter().all(|(a, b)| a != b));
    }

    fn timeline(id: &str, nodes: &[&str]) -> Timeline {
        Timeline {
            id: id.into(),
            title: id.into(),
            description: String::new(),
            node_ids: nodes.iter().map(|id| id.to_string()).collect(),
            timeline_ids: vec![],
            query_tags: vec![],
            featured: false,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn minority_kinds_recover_undated_pairs_without_adding_score_or_dense_groups() {
        let mut s = archive();
        s.claims.clear();
        for i in 0..510 {
            let id = format!("box{i}");
            let mut n = record(&id, &id, "");
            n.kind = "dataset".into();
            s.nodes.push(n);
        }
        let generated = generate_candidate_pairs(&s, Default::default());
        assert_eq!(generated.strategy, "indexed");
        assert_eq!(generated.pairs.len(), 6);
        assert!(generated.pairs.contains(&pair_key("b", "c")));
        let score = ConnectionScorer::for_discovery(&s).score(&s.nodes[1], &s.nodes[3]);
        assert_eq!(score.0, 0.0);
        s.nodes.reverse();
        assert_eq!(generated.pairs, indexed(&s));
        for i in 4..=REVIEW_GROUP_CAP {
            let id = format!("slip{i}");
            s.nodes.push(record(&id, &id, ""));
        }
        assert!(indexed(&s).is_empty());
    }

    #[test]
    fn dispute_context_requires_direct_membership_and_stops_at_one_hop() {
        let mut s = archive();
        s.nodes.push(record("d", "Daybook", "Scattered fragments"));
        s.nodes.push(record("e", "Deposition", "Warehouse"));
        s.nodes[3].tags.push("inventory".into());
        s.nodes[4].tags.push("inventory".into());
        s.timelines = vec![
            timeline("first", &["a", "c", "d"]),
            timeline("second", &["c", "e"]),
        ];
        let links = review_links(&s);
        assert!(!links["c"].topics.is_empty());
        assert!(links["e"].topics.is_empty());
        let compare = |s: &WorkspaceSnapshot| {
            ConnectionScorer::for_discovery(s).score(&s.nodes[3], &s.nodes[4])
        };
        let supported = compare(&s);
        assert!(supported.0 >= 0.35 && supported.1.contains("common dispute"));
        let import = ConnectionScorer::new(s.nodes.iter()).score(&s.nodes[3], &s.nodes[4]);
        assert!(import.0 < 0.35);
        s.timelines.reverse();
        assert_eq!(compare(&s), supported);
        s.claims[0].status = "rejected".into();
        assert!(compare(&s).0 < 0.35);
        assert_eq!(
            import,
            ConnectionScorer::new(s.nodes.iter()).score(&s.nodes[3], &s.nodes[4])
        );
    }

    #[test]
    fn matching_body_codes_can_distinguish_a_reused_title() {
        let mut s = archive();
        s.claims.clear();
        s.nodes[0].title = "Invoice".into();
        s.nodes[1].title = "Invoice".into();
        s.nodes[0].description = "Crate V72 loaded".into();
        s.nodes[1].description = "Crate V27 lost".into();
        s.nodes[3].description = "Seal V72 broken".into();
        let scorer = ConnectionScorer::for_discovery(&s);
        let matching = scorer.score(&s.nodes[0], &s.nodes[3]);
        assert!(matching.0 >= 0.35 && matching.1.contains("v72"));
        assert!(scorer.score(&s.nodes[1], &s.nodes[3]).0 < 0.35);
    }

    #[test]
    fn title_echo_alone_is_weak_but_independent_descriptions_can_confirm_it() {
        let mut s = archive();
        s.claims.clear();
        s.nodes[0].title = "Beacon Hill".into();
        s.nodes[1].description = "Beacon Hill".into();
        let compare = |s: &WorkspaceSnapshot| {
            ConnectionScorer::for_discovery(s).score(&s.nodes[0], &s.nodes[1])
        };
        assert!(compare(&s).0 < 0.35 && compare(&s).1.contains("namesakes"));
        s.nodes[0].description = "Damaged copper beacon".into();
        s.nodes[1].description = "Beacon Hill damaged copper roof".into();
        assert!(compare(&s).0 >= 0.35);
    }

    #[test]
    fn short_forms_and_numbers_need_a_common_dispute_across_series() {
        let mut s = archive();
        s.nodes.push(record("d", "Notebook", "One lens"));
        s.timelines = vec![
            timeline("early", &["a", "c"]),
            timeline("late", &["b", "d"]),
        ];
        let compare = |s: &WorkspaceSnapshot| {
            ConnectionScorer::for_discovery(s).score(&s.nodes[0], &s.nodes[4])
        };
        s.nodes[0].description = "Broken rods".into();
        s.nodes[4].description = "Metal rod".into();
        let result = compare(&s);
        assert!(result.0 >= 0.35 && result.1.contains("plural"));
        s.nodes[0].description = "Parcel 54".into();
        s.nodes[4].description = "Receipt 54".into();
        assert!(compare(&s).0 < 0.35);
        s.nodes[0].year_start = Some(1910);
        s.nodes[4].year_start = Some(1912);
        let result = compare(&s);
        assert!(result.0 >= 0.35 && result.1.contains("matching number"));
        s.claims.clear();
        assert!(compare(&s).0 < 0.35);
        s.nodes[0].description = "Broken rods".into();
        s.nodes[4].description = "Metal rod".into();
        assert!(compare(&s).0 < 0.35);
    }

    #[test]
    fn nearby_clock_readings_need_temporal_and_collection_context() {
        let mut s = archive();
        s.claims.clear();
        s.nodes[0].description = "Left at three thirty.".into();
        s.nodes[1].description = "Return logged 15:45.".into();
        let compare = |s: &WorkspaceSnapshot| {
            ConnectionScorer::for_discovery(s).score(&s.nodes[0], &s.nodes[1])
        };
        s.nodes[0].year_start = Some(1921);
        s.nodes[1].year_start = Some(1921);
        assert!(compare(&s).0 < 0.35);
        s.timelines.push(timeline("hours", &["a", "b"]));
        let result = compare(&s);
        assert!(result.0 >= 0.35 && result.1.contains("AM or PM"));
        assert_eq!(
            result,
            ConnectionScorer::for_discovery(&s).score(&s.nodes[1], &s.nodes[0])
        );
        assert!(
            ConnectionScorer::new(s.nodes.iter())
                .score(&s.nodes[0], &s.nodes[1])
                .0
                < 0.35
        );
        for invalid in ["15:46", "27:30", "15:30 pm", "15:60", "15:3"] {
            s.nodes[1].description = invalid.into();
            assert!(compare(&s).0 < 0.35);
        }
        s.nodes[1].description = "15:30".into();
        s.nodes[1].year_start = Some(1890);
        assert!(compare(&s).0 < 0.35);
    }

    #[test]
    fn counts_match_only_with_the_following_word_and_context() {
        let mut s = archive();
        s.nodes[0].description = "Two crates arrived".into();
        s.nodes[3].description = "Sent 2 crates".into();
        let compare = |s: &WorkspaceSnapshot| {
            ConnectionScorer::for_discovery(s).score(&s.nodes[0], &s.nodes[3])
        };
        assert!(compare(&s).1.contains("same count"));
        for variant in ["3 crates", "2 boxes", "Two sealed crates"] {
            s.nodes[3].description = variant.into();
            assert!(!compare(&s).1.contains("same count"));
        }
        s.claims.clear();
        s.nodes[3].description = "Sent 2 crates".into();
        assert!(!compare(&s).1.contains("same count"));
    }

    #[test]
    fn a_namesake_does_not_inherit_the_other_records_dispute_context() {
        let mut s = archive();
        s.nodes.push(record("d", "Dispatch", "Porcelain"));
        s.timelines.push(timeline("claims", &["a", "b"]));
        let compare = |s: &WorkspaceSnapshot| {
            ConnectionScorer::for_discovery(s).score(&s.nodes[3], &s.nodes[4])
        };
        assert!(compare(&s).1.contains("different record"));
        s.nodes.reverse();
        s.claims.clear();
        let scorer = ConnectionScorer::for_discovery(&s);
        assert!(
            !scorer
                .score(&s.nodes[1], &s.nodes[0])
                .1
                .contains("different record")
        );
    }
}
