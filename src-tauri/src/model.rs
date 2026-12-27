use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpochNode {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub description: String,
    pub year_start: Option<i32>,
    pub year_end: Option<i32>,
    pub date_start: Option<String>,
    pub date_end: Option<String>,
    pub temporal_precision: String,
    pub temporal_certainty: f64,
    pub aliases: Vec<String>,
    pub tags: Vec<String>,
    pub metadata: Value,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    pub id: String,
    pub claim_id: String,
    pub kind: String,
    pub label: String,
    pub url: Option<String>,
    pub citation: Option<String>,
    pub quote: Option<String>,
    pub source_date: Option<String>,
    pub confidence: f64,
    pub metadata: Value,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Claim {
    pub id: String,
    pub subject_id: String,
    pub relation: String,
    pub object_id: String,
    pub status: String,
    pub provenance: String,
    pub confidence: f64,
    pub summary: String,
    pub evidence: Vec<Evidence>,
    pub metadata: Value,
    pub created_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Timeline {
    pub id: String,
    pub title: String,
    pub description: String,
    pub node_ids: Vec<String>,
    pub timeline_ids: Vec<String>,
    pub query_tags: Vec<String>,
    pub featured: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineMembership {
    pub node_id: String,
    pub direct_timeline_ids: Vec<String>,
    pub query_timeline_ids: Vec<String>,
    pub matched_query_tags: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineView {
    pub root_timeline_id: String,
    pub timelines: Vec<Timeline>,
    pub nodes: Vec<EpochNode>,
    pub claims: Vec<Claim>,
    #[serde(default)]
    pub memberships: Vec<TimelineMembership>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionSuggestion {
    pub id: String,
    pub subject_id: String,
    pub object_id: String,
    pub relation: String,
    pub score: f64,
    pub reason: String,
    pub state: String,
    pub created_at: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceStats {
    pub node_count: usize,
    pub claim_count: usize,
    pub evidence_count: usize,
    pub timeline_count: usize,
    pub pending_suggestion_count: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub nodes: Vec<EpochNode>,
    pub claims: Vec<Claim>,
    pub timelines: Vec<Timeline>,
    pub suggestions: Vec<ConnectionSuggestion>,
    pub stats: WorkspaceStats,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrailQuery {
    pub start_node_id: String,
    pub direction: String,
    pub relation_types: Vec<String>,
    #[serde(default)]
    pub statuses: Vec<String>,
    #[serde(default)]
    pub provenance: Vec<String>,
    pub min_confidence: f64,
    pub max_depth: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrailNode {
    pub node: EpochNode,
    pub depth: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrailResult {
    pub start_node_id: String,
    pub nodes: Vec<TrailNode>,
    pub claims: Vec<Claim>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathQuery {
    pub start_node_id: String,
    pub end_node_id: String,
    pub direction: String,
    pub relation_types: Vec<String>,
    #[serde(default)]
    pub statuses: Vec<String>,
    #[serde(default)]
    pub provenance: Vec<String>,
    pub min_confidence: f64,
    pub max_depth: u32,
    #[serde(default)]
    pub strategy: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathResult {
    pub start_node_id: String,
    pub end_node_id: String,
    pub found: bool,
    pub nodes: Vec<EpochNode>,
    pub claims: Vec<Claim>,
    pub path_confidence: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportMatch {
    pub incoming_id: String,
    pub existing_id: String,
    pub incoming_title: String,
    pub existing_title: String,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub review_id: String,
    pub incoming_nodes: usize,
    pub incoming_claims: usize,
    pub incoming_timelines: usize,
    pub exact_matches: Vec<ImportMatch>,
    pub candidate_connections: Vec<ConnectionSuggestion>,
    pub conflicts: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub nodes_added: usize,
    pub nodes_merged: usize,
    pub claims_added: usize,
    pub timelines_added: usize,
    pub suggestions_added: usize,
    pub conflicts: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpochDataset {
    pub schema: String,
    pub version: u32,
    pub title: String,
    pub description: String,
    pub exported_at: String,
    pub nodes: Vec<EpochNode>,
    pub claims: Vec<Claim>,
    pub timelines: Vec<Timeline>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateNodeInput {
    pub kind: String,
    pub title: String,
    pub description: String,
    pub year_start: Option<i32>,
    pub year_end: Option<i32>,
    pub aliases: Vec<String>,
    pub tags: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNodeInput {
    pub kind: String,
    pub title: String,
    pub description: String,
    pub year_start: Option<i32>,
    pub year_end: Option<i32>,
    pub date_start: Option<String>,
    pub date_end: Option<String>,
    pub temporal_precision: String,
    pub temporal_certainty: f64,
    pub aliases: Vec<String>,
    pub tags: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeNodesInput {
    pub primary_node_id: String,
    pub duplicate_node_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeNodesReport {
    pub primary_node: EpochNode,
    pub claims_remapped: usize,
    pub claims_dropped: usize,
    pub timelines_updated: usize,
    pub suggestions_remapped: usize,
    pub suggestions_dropped: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateEvidenceInput {
    pub kind: String,
    pub label: String,
    pub url: Option<String>,
    pub citation: Option<String>,
    pub quote: Option<String>,
    pub source_date: Option<String>,
    pub confidence: f64,
}

pub type UpdateEvidenceInput = CreateEvidenceInput;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateClaimInput {
    pub subject_id: String,
    pub relation: String,
    pub object_id: String,
    pub status: String,
    pub provenance: String,
    pub confidence: f64,
    pub summary: String,
    pub evidence: Vec<CreateEvidenceInput>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateClaimInput {
    pub relation: String,
    pub status: String,
    pub provenance: String,
    pub confidence: f64,
    pub summary: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTimelineInput {
    pub title: String,
    pub description: String,
    pub node_ids: Vec<String>,
    pub timeline_ids: Vec<String>,
    pub query_tags: Vec<String>,
    pub featured: bool,
}

pub type UpdateTimelineInput = CreateTimelineInput;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverConnectionsInput {
    pub min_score: f64,
    pub max_suggestions: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveryReport {
    pub generation_micros: u64,
    pub score_and_rank_micros: u64,
    pub persistence_micros: u64,
    pub strategy: String,
    pub total_possible_pairs: usize,
    pub candidate_pairs_generated: usize,
    pub pairs_scanned: usize,
    pub suggestions_added: usize,
    pub skipped_existing_connections: usize,
    pub skipped_high_frequency_buckets: usize,
    pub reduction_percent: f64,
}
