use std::collections::{HashMap, HashSet};

use crate::model::{
    CreateClaimInput, CreateEvidenceInput, CreateNodeInput, CreateTimelineInput, PathQuery,
    Timeline, TrailQuery, UpdateClaimInput, UpdateNodeInput, WorkspaceSnapshot,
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

fn choice(value: &str, allowed: &[&str], label: &str) -> Result<(), String> {
    if allowed.contains(&value) {
        Ok(())
    } else {
        Err(format!("Unsupported {label} '{value}'."))
    }
}

pub fn fraction(value: f64, label: &str) -> Result<(), String> {
    if value.is_finite() && (0.0..=1.0).contains(&value) {
        Ok(())
    } else {
        Err(format!("{label} must be between 0 and 1."))
    }
}

pub fn years(start: Option<i32>, end: Option<i32>) -> Result<(), String> {
    if [start, end]
        .into_iter()
        .flatten()
        .any(|y| !(-1_000_000..=1_000_000).contains(&y))
    {
        return Err("EPOCH v1 years must be between -1000000 and 1000000.".into());
    }
    if let (Some(start), Some(end)) = (start, end) {
        if end < start {
            return Err("End year cannot be earlier than start year.".into());
        }
    }
    Ok(())
}

pub fn dates(start: Option<&str>, end: Option<&str>) -> Result<(), String> {
    for raw in [start, end].into_iter().flatten() {
        if raw.len() != 10
            || raw.as_bytes().get(4) != Some(&b'-')
            || raw.as_bytes().get(7) != Some(&b'-')
            || time::Date::parse(
                raw,
                time::macros::format_description!("[year]-[month]-[day]"),
            )
            .is_err()
        {
            return Err("Dates must be valid calendar dates in YYYY-MM-DD format.".into());
        }
    }
    if matches!((start, end), (Some(a), Some(b)) if b < a) {
        return Err("End date cannot be earlier than start date.".into());
    }
    Ok(())
}

fn claim_fields(
    relation: &str,
    status: &str,
    provenance: &str,
    confidence: f64,
) -> Result<(), String> {
    choice(relation, RELATIONS, "relationship")?;
    choice(status, CLAIM_STATUSES, "claim status")?;
    choice(provenance, PROVENANCE, "claim provenance")?;
    fraction(confidence, "Claim confidence")
}

fn filters(
    relations: &[String],
    statuses: &[String],
    provenance: &[String],
    confidence: f64,
    depth: u32,
) -> Result<(), String> {
    for value in relations {
        choice(value, RELATIONS, "relationship")?;
    }
    for value in statuses {
        choice(value, CLAIM_STATUSES, "claim status")?;
    }
    for value in provenance {
        choice(value, PROVENANCE, "claim provenance")?;
    }
    fraction(confidence, "Minimum confidence")?;
    if depth == 0 || depth > 20 {
        return Err("Traversal depth must be between 1 and 20.".into());
    }
    Ok(())
}

pub fn create_node(input: &CreateNodeInput) -> Result<(), String> {
    if input.title.trim().is_empty() {
        return Err("Node title is required.".into());
    }
    choice(&input.kind, NODE_KINDS, "node kind")?;
    years(input.year_start, input.year_end)
}

pub fn update_node(input: &UpdateNodeInput) -> Result<(), String> {
    if input.title.trim().is_empty() {
        return Err("Node title is required.".into());
    }
    choice(&input.kind, NODE_KINDS, "node kind")?;
    choice(
        &input.temporal_precision,
        TEMPORAL_PRECISIONS,
        "temporal precision",
    )?;
    fraction(input.temporal_certainty, "Temporal certainty")?;
    dates(input.date_start.as_deref(), input.date_end.as_deref())?;
    years(input.year_start, input.year_end)
}

pub fn evidence(input: &CreateEvidenceInput) -> Result<(), String> {
    choice(&input.kind, EVIDENCE_KINDS, "evidence kind")?;
    fraction(input.confidence, "Evidence confidence")?;
    if input.label.trim().is_empty() {
        return Err("Evidence label is required.".into());
    }
    if let Some(url) = &input.url {
        let trimmed = url.trim();
        if !trimmed.is_empty()
            && !(trimmed.starts_with("https://")
                || trimmed.starts_with("http://")
                || trimmed.starts_with("file://"))
        {
            return Err("Evidence URL must use http, https, or file scheme.".into());
        }
    }
    Ok(())
}

pub fn create_claim(input: &CreateClaimInput) -> Result<(), String> {
    claim_fields(
        &input.relation,
        &input.status,
        &input.provenance,
        input.confidence,
    )?;
    if input.subject_id == input.object_id {
        return Err("A claim cannot connect a node to itself.".into());
    }
    for entry in &input.evidence {
        evidence(entry)?;
    }
    Ok(())
}

pub fn update_claim(input: &UpdateClaimInput) -> Result<(), String> {
    claim_fields(
        &input.relation,
        &input.status,
        &input.provenance,
        input.confidence,
    )
}

pub fn timeline(
    input: &CreateTimelineInput,
    snapshot: &WorkspaceSnapshot,
    editing_id: Option<&str>,
) -> Result<(), String> {
    if input.title.trim().is_empty() {
        return Err("Timeline title is required.".into());
    }
    let node_ids: HashSet<&str> = snapshot.nodes.iter().map(|node| node.id.as_str()).collect();
    let timeline_ids: HashSet<&str> = snapshot
        .timelines
        .iter()
        .map(|entry| entry.id.as_str())
        .collect();
    for node_id in &input.node_ids {
        if !node_ids.contains(node_id.as_str()) {
            return Err(format!("Timeline references unknown node '{node_id}'."));
        }
    }
    for child_id in &input.timeline_ids {
        if Some(child_id.as_str()) == editing_id {
            return Err("A timeline cannot contain itself.".into());
        }
        if !timeline_ids.contains(child_id.as_str()) {
            return Err(format!(
                "Timeline references unknown child timeline '{child_id}'."
            ));
        }
    }
    let unique_nodes: HashSet<&str> = input.node_ids.iter().map(String::as_str).collect();
    if unique_nodes.len() != input.node_ids.len() {
        return Err("Timeline contains duplicate direct node references.".into());
    }
    let unique_children: HashSet<&str> = input.timeline_ids.iter().map(String::as_str).collect();
    if unique_children.len() != input.timeline_ids.len() {
        return Err("Timeline contains duplicate child timeline references.".into());
    }

    if let Some(timeline_id) = editing_id {
        let by_id: HashMap<&str, &Timeline> = snapshot
            .timelines
            .iter()
            .map(|entry| (entry.id.as_str(), entry))
            .collect();
        let mut stack = input.timeline_ids.clone();
        let mut visited = HashSet::new();
        while let Some(current) = stack.pop() {
            if current == timeline_id {
                return Err("Timeline nesting would create a cycle.".into());
            }
            if !visited.insert(current.clone()) {
                continue;
            }
            if let Some(child) = by_id.get(current.as_str()) {
                stack.extend(child.timeline_ids.iter().cloned());
            }
        }
    }
    Ok(())
}

pub fn trail(query: &TrailQuery) -> Result<(), String> {
    filters(
        &query.relation_types,
        &query.statuses,
        &query.provenance,
        query.min_confidence,
        query.max_depth,
    )
}

pub fn path(query: &PathQuery) -> Result<(), String> {
    filters(
        &query.relation_types,
        &query.statuses,
        &query.provenance,
        query.min_confidence,
        query.max_depth,
    )?;
    if !matches!(query.strategy.as_str(), "" | "shortest" | "strongest") {
        return Err("Path strategy must be shortest or strongest.".into());
    }
    Ok(())
}

pub fn relation(value: &str) -> Result<(), String> {
    choice(value, RELATIONS, "relationship")
}
