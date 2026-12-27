use std::collections::{HashMap, HashSet, VecDeque};

use crate::model::{
    Claim, EpochNode, PathQuery, PathResult, Timeline, TimelineMembership, TimelineView, TrailNode,
    TrailQuery, TrailResult, WorkspaceSnapshot,
};

fn chronological_order(a: &EpochNode, b: &EpochNode) -> std::cmp::Ordering {
    a.year_start
        .is_none()
        .cmp(&b.year_start.is_none())
        .then_with(|| a.year_start.cmp(&b.year_start))
        .then_with(|| a.title.cmp(&b.title))
        .then_with(|| a.id.cmp(&b.id))
}

fn claim_allowed(
    claim: &Claim,
    relation_types: &[String],
    statuses: &[String],
    provenance: &[String],
    min_confidence: f64,
) -> bool {
    claim.status != "rejected"
        && claim.confidence >= min_confidence.clamp(0.0, 1.0)
        && (relation_types.is_empty()
            || relation_types
                .iter()
                .any(|relation| relation == &claim.relation))
        && (statuses.is_empty() || statuses.iter().any(|status| status == &claim.status))
        && (provenance.is_empty() || provenance.iter().any(|source| source == &claim.provenance))
}

fn neighbors<'a>(
    claims: &'a [Claim],
    node_id: &str,
    direction: &str,
    relation_types: &[String],
    statuses: &[String],
    provenance: &[String],
    min_confidence: f64,
) -> Vec<(&'a Claim, &'a str)> {
    let mut output = Vec::new();
    for claim in claims {
        if !claim_allowed(claim, relation_types, statuses, provenance, min_confidence) {
            continue;
        }
        if direction != "backward" && claim.subject_id == node_id {
            output.push((claim, claim.object_id.as_str()));
        }
        if direction != "forward" && claim.object_id == node_id {
            output.push((claim, claim.subject_id.as_str()));
        }
    }
    output
}

pub fn build_trail(
    snapshot: &WorkspaceSnapshot,
    query: &TrailQuery,
) -> Result<TrailResult, String> {
    if !snapshot
        .nodes
        .iter()
        .any(|node| node.id == query.start_node_id)
    {
        return Err("The trail start node does not exist.".into());
    }
    if !matches!(query.direction.as_str(), "forward" | "backward" | "both") {
        return Err("Trail direction must be forward, backward, or both.".into());
    }

    let mut visited: HashSet<String> = HashSet::from([query.start_node_id.clone()]);
    let mut depths: HashMap<String, u32> = HashMap::from([(query.start_node_id.clone(), 0)]);
    let mut frontier: HashSet<String> = HashSet::from([query.start_node_id.clone()]);
    let mut included_claim_ids = HashSet::new();
    let mut claims: Vec<Claim> = Vec::new();

    for depth in 1..=query.max_depth.min(20) {
        if frontier.is_empty() {
            break;
        }
        let mut next = HashSet::new();
        for current in &frontier {
            for (claim, target) in neighbors(
                &snapshot.claims,
                current,
                &query.direction,
                &query.relation_types,
                &query.statuses,
                &query.provenance,
                query.min_confidence,
            ) {
                if included_claim_ids.insert(claim.id.clone()) {
                    claims.push(claim.clone());
                }
                if visited.insert(target.to_string()) {
                    depths.insert(target.to_string(), depth);
                    next.insert(target.to_string());
                }
            }
        }
        frontier = next;
    }

    let mut nodes: Vec<TrailNode> = snapshot
        .nodes
        .iter()
        .filter(|node| visited.contains(&node.id))
        .cloned()
        .map(|node| TrailNode {
            depth: *depths.get(&node.id).unwrap_or(&0),
            node,
        })
        .collect();
    nodes.sort_by(|a, b| {
        a.depth
            .cmp(&b.depth)
            .then_with(|| chronological_order(&a.node, &b.node))
    });
    Ok(TrailResult {
        start_node_id: query.start_node_id.clone(),
        nodes,
        claims,
    })
}

fn reconstruct_path(
    snapshot: &WorkspaceSnapshot,
    query: &PathQuery,
    previous: &HashMap<String, (String, String)>,
    found: bool,
) -> Result<PathResult, String> {
    if !found {
        return Ok(PathResult {
            start_node_id: query.start_node_id.clone(),
            end_node_id: query.end_node_id.clone(),
            found: false,
            nodes: Vec::new(),
            claims: Vec::new(),
            path_confidence: 0.0,
        });
    }
    let node_by_id: HashMap<&str, &EpochNode> = snapshot
        .nodes
        .iter()
        .map(|node| (node.id.as_str(), node))
        .collect();
    let claim_by_id: HashMap<&str, &Claim> = snapshot
        .claims
        .iter()
        .map(|claim| (claim.id.as_str(), claim))
        .collect();
    let mut node_ids = vec![query.end_node_id.clone()];
    let mut claim_ids = Vec::new();
    let mut cursor = query.end_node_id.clone();
    while cursor != query.start_node_id {
        let (prior, claim_id) = previous
            .get(&cursor)
            .cloned()
            .ok_or_else(|| "Path reconstruction failed.".to_string())?;
        claim_ids.push(claim_id);
        node_ids.push(prior.clone());
        cursor = prior;
    }
    node_ids.reverse();
    claim_ids.reverse();
    let nodes: Vec<EpochNode> = node_ids
        .into_iter()
        .filter_map(|node_id| node_by_id.get(node_id.as_str()).map(|node| (*node).clone()))
        .collect();
    let claims: Vec<Claim> = claim_ids
        .into_iter()
        .filter_map(|claim_id| {
            claim_by_id
                .get(claim_id.as_str())
                .map(|claim| (*claim).clone())
        })
        .collect();
    let path_confidence = claims.iter().fold(1.0f64, |score, claim| {
        score * claim.confidence.clamp(0.0, 1.0)
    });
    Ok(PathResult {
        start_node_id: query.start_node_id.clone(),
        end_node_id: query.end_node_id.clone(),
        found: true,
        nodes,
        claims,
        path_confidence,
    })
}

fn reconstruct_strongest_path(
    snapshot: &WorkspaceSnapshot,
    query: &PathQuery,
    previous: &HashMap<(String, u32), ((String, u32), String)>,
    end_depth: Option<u32>,
) -> Result<PathResult, String> {
    let Some(end_depth) = end_depth else {
        return Ok(PathResult {
            start_node_id: query.start_node_id.clone(),
            end_node_id: query.end_node_id.clone(),
            found: false,
            nodes: Vec::new(),
            claims: Vec::new(),
            path_confidence: 0.0,
        });
    };

    let node_by_id: HashMap<&str, &EpochNode> = snapshot
        .nodes
        .iter()
        .map(|node| (node.id.as_str(), node))
        .collect();
    let claim_by_id: HashMap<&str, &Claim> = snapshot
        .claims
        .iter()
        .map(|claim| (claim.id.as_str(), claim))
        .collect();
    let mut state = (query.end_node_id.clone(), end_depth);
    let mut node_ids = vec![state.0.clone()];
    let mut claim_ids = Vec::new();

    while state.0 != query.start_node_id || state.1 != 0 {
        let (prior_state, claim_id) = previous
            .get(&state)
            .cloned()
            .ok_or_else(|| "Strongest-path reconstruction failed.".to_string())?;
        claim_ids.push(claim_id);
        node_ids.push(prior_state.0.clone());
        state = prior_state;
    }

    node_ids.reverse();
    claim_ids.reverse();
    let nodes: Vec<EpochNode> = node_ids
        .into_iter()
        .filter_map(|node_id| node_by_id.get(node_id.as_str()).map(|node| (*node).clone()))
        .collect();
    let claims: Vec<Claim> = claim_ids
        .into_iter()
        .filter_map(|claim_id| {
            claim_by_id
                .get(claim_id.as_str())
                .map(|claim| (*claim).clone())
        })
        .collect();
    let path_confidence = claims.iter().fold(1.0f64, |score, claim| {
        score * claim.confidence.clamp(0.0, 1.0)
    });

    Ok(PathResult {
        start_node_id: query.start_node_id.clone(),
        end_node_id: query.end_node_id.clone(),
        found: true,
        nodes,
        claims,
        path_confidence,
    })
}

fn find_shortest_path(
    snapshot: &WorkspaceSnapshot,
    query: &PathQuery,
) -> Result<PathResult, String> {
    let mut queue = VecDeque::from([(query.start_node_id.clone(), 0u32)]);
    let mut visited = HashSet::from([query.start_node_id.clone()]);
    let mut previous: HashMap<String, (String, String)> = HashMap::new();
    let max_depth = query.max_depth.min(20);

    while let Some((current, depth)) = queue.pop_front() {
        if depth >= max_depth {
            continue;
        }
        for (claim, target) in neighbors(
            &snapshot.claims,
            &current,
            &query.direction,
            &query.relation_types,
            &query.statuses,
            &query.provenance,
            query.min_confidence,
        ) {
            if !visited.insert(target.to_string()) {
                continue;
            }
            previous.insert(target.to_string(), (current.clone(), claim.id.clone()));
            if target == query.end_node_id {
                queue.clear();
                break;
            }
            queue.push_back((target.to_string(), depth + 1));
        }
        if visited.contains(&query.end_node_id) {
            break;
        }
    }
    reconstruct_path(
        snapshot,
        query,
        &previous,
        visited.contains(&query.end_node_id),
    )
}

fn find_strongest_path(
    snapshot: &WorkspaceSnapshot,
    query: &PathQuery,
) -> Result<PathResult, String> {
    let max_depth = query.max_depth.min(20);
    let mut frontier: Vec<(String, u32, f64)> = vec![(query.start_node_id.clone(), 0, 1.0)];
    let mut best_score: HashMap<(String, u32), f64> =
        HashMap::from([((query.start_node_id.clone(), 0), 1.0)]);
    let mut previous: HashMap<(String, u32), ((String, u32), String)> = HashMap::new();
    let mut best_target: Option<(u32, f64)> = None;

    while !frontier.is_empty() {
        let best_index = frontier
            .iter()
            .enumerate()
            .max_by(|(_, left), (_, right)| {
                left.2
                    .total_cmp(&right.2)
                    .then_with(|| right.1.cmp(&left.1))
            })
            .map(|(index, _)| index)
            .unwrap_or(0);
        let (current, depth, score) = frontier.swap_remove(best_index);
        let state_key = (current.clone(), depth);
        if score + f64::EPSILON < best_score.get(&state_key).copied().unwrap_or(-1.0) {
            continue;
        }
        if let Some((_, target_score)) = best_target {
            if score + f64::EPSILON < target_score {
                continue;
            }
        }
        if current == query.end_node_id {
            match best_target {
                None => best_target = Some((depth, score)),
                Some((best_depth, best_value))
                    if score > best_value + 1e-12
                        || ((score - best_value).abs() <= 1e-12 && depth < best_depth) =>
                {
                    best_target = Some((depth, score))
                }
                _ => {}
            }
            continue;
        }
        if depth >= max_depth {
            continue;
        }

        for (claim, target) in neighbors(
            &snapshot.claims,
            &current,
            &query.direction,
            &query.relation_types,
            &query.statuses,
            &query.provenance,
            query.min_confidence,
        ) {
            let next_depth = depth + 1;
            let candidate_score = score * claim.confidence.clamp(0.0, 1.0);
            let next_key = (target.to_string(), next_depth);
            let prior_best = best_score.get(&next_key).copied().unwrap_or(-1.0);
            if candidate_score <= prior_best + 1e-12 {
                continue;
            }
            best_score.insert(next_key.clone(), candidate_score);
            previous.insert(next_key.clone(), (state_key.clone(), claim.id.clone()));
            frontier.push((target.to_string(), next_depth, candidate_score));
        }
    }

    reconstruct_strongest_path(
        snapshot,
        query,
        &previous,
        best_target.map(|(depth, _)| depth),
    )
}

pub fn find_path(snapshot: &WorkspaceSnapshot, query: &PathQuery) -> Result<PathResult, String> {
    if !matches!(query.direction.as_str(), "forward" | "backward" | "both") {
        return Err("Path direction must be forward, backward, or both.".into());
    }
    let node_ids: HashSet<&str> = snapshot.nodes.iter().map(|node| node.id.as_str()).collect();
    if !node_ids.contains(query.start_node_id.as_str())
        || !node_ids.contains(query.end_node_id.as_str())
    {
        return Err("Both path endpoints must exist.".into());
    }
    if query.start_node_id == query.end_node_id {
        let node = snapshot
            .nodes
            .iter()
            .find(|node| node.id == query.start_node_id)
            .cloned()
            .ok_or_else(|| "Path start node does not exist.".to_string())?;
        return Ok(PathResult {
            start_node_id: query.start_node_id.clone(),
            end_node_id: query.end_node_id.clone(),
            found: true,
            nodes: vec![node],
            claims: Vec::new(),
            path_confidence: 1.0,
        });
    }
    if query.strategy == "strongest" {
        find_strongest_path(snapshot, query)
    } else {
        find_shortest_path(snapshot, query)
    }
}

pub fn resolve_timeline(
    snapshot: &WorkspaceSnapshot,
    timeline_id: &str,
) -> Result<TimelineView, String> {
    let timeline_by_id: HashMap<&str, &Timeline> = snapshot
        .timelines
        .iter()
        .map(|timeline| (timeline.id.as_str(), timeline))
        .collect();
    if !timeline_by_id.contains_key(timeline_id) {
        return Err("Timeline does not exist.".into());
    }
    let valid_node_ids: HashSet<&str> =
        snapshot.nodes.iter().map(|node| node.id.as_str()).collect();

    let mut pending = vec![timeline_id.to_string()];
    let mut visited_timelines = HashSet::new();
    let mut selected_timelines = Vec::new();
    let mut memberships: HashMap<String, TimelineMembership> = HashMap::new();

    while let Some(current_id) = pending.pop() {
        if !visited_timelines.insert(current_id.clone()) {
            continue;
        }
        let timeline = timeline_by_id
            .get(current_id.as_str())
            .ok_or_else(|| format!("Nested timeline '{current_id}' is missing."))?;
        selected_timelines.push((*timeline).clone());

        for node_id in &timeline.node_ids {
            if !valid_node_ids.contains(node_id.as_str()) {
                return Err(format!(
                    "Timeline '{}' references missing node '{node_id}'.",
                    timeline.id
                ));
            }
            let membership =
                memberships
                    .entry(node_id.clone())
                    .or_insert_with(|| TimelineMembership {
                        node_id: node_id.clone(),
                        ..TimelineMembership::default()
                    });
            if !membership.direct_timeline_ids.contains(&timeline.id) {
                membership.direct_timeline_ids.push(timeline.id.clone());
            }
        }

        let normalized_query_tags: HashSet<String> = timeline
            .query_tags
            .iter()
            .map(|tag| tag.trim().to_lowercase())
            .filter(|tag| !tag.is_empty())
            .collect();
        if !normalized_query_tags.is_empty() {
            for node in &snapshot.nodes {
                let matched_tags: Vec<String> = node
                    .tags
                    .iter()
                    .map(|tag| tag.trim().to_lowercase())
                    .filter(|tag| normalized_query_tags.contains(tag))
                    .collect();
                if matched_tags.is_empty() {
                    continue;
                }
                let membership =
                    memberships
                        .entry(node.id.clone())
                        .or_insert_with(|| TimelineMembership {
                            node_id: node.id.clone(),
                            ..TimelineMembership::default()
                        });
                if !membership.query_timeline_ids.contains(&timeline.id) {
                    membership.query_timeline_ids.push(timeline.id.clone());
                }
                membership.matched_query_tags.extend(matched_tags);
            }
        }

        for child_id in &timeline.timeline_ids {
            if child_id != &current_id {
                pending.push(child_id.clone());
            }
        }
    }

    let node_ids: HashSet<String> = memberships.keys().cloned().collect();
    let mut nodes: Vec<EpochNode> = snapshot
        .nodes
        .iter()
        .filter(|node| node_ids.contains(&node.id))
        .cloned()
        .collect();
    nodes.sort_by(chronological_order);
    let claims = snapshot
        .claims
        .iter()
        .filter(|claim| node_ids.contains(&claim.subject_id) && node_ids.contains(&claim.object_id))
        .cloned()
        .collect();
    selected_timelines.sort_by(|a, b| a.title.cmp(&b.title).then_with(|| a.id.cmp(&b.id)));

    let node_title_by_id: HashMap<&str, &str> = snapshot
        .nodes
        .iter()
        .map(|node| (node.id.as_str(), node.title.as_str()))
        .collect();
    let mut membership_values: Vec<TimelineMembership> = memberships
        .into_values()
        .map(|mut membership| {
            membership.direct_timeline_ids.sort();
            membership.direct_timeline_ids.dedup();
            membership.query_timeline_ids.sort();
            membership.query_timeline_ids.dedup();
            membership.matched_query_tags.sort();
            membership.matched_query_tags.dedup();
            membership
        })
        .collect();
    membership_values.sort_by(|a, b| {
        node_title_by_id
            .get(a.node_id.as_str())
            .copied()
            .unwrap_or("")
            .cmp(
                node_title_by_id
                    .get(b.node_id.as_str())
                    .copied()
                    .unwrap_or(""),
            )
            .then_with(|| a.node_id.cmp(&b.node_id))
    });

    Ok(TimelineView {
        root_timeline_id: timeline_id.to_string(),
        timelines: selected_timelines,
        nodes,
        claims,
        memberships: membership_values,
    })
}
