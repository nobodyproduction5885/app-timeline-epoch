export const nodeKinds = ["event", "idea", "invention", "person", "place", "organization", "artifact", "publication", "technology", "movement", "milestone", "dataset", "other"] as const;
export type NodeKind = (typeof nodeKinds)[number];
export const relationKinds = ["precedes", "contemporaneous_with", "influenced", "enabled", "contributed_to", "derived_from", "adopted", "transmitted_to", "correlates_with", "caused", "resulted_in", "supports", "contradicts", "disputes", "independently_developed", "part_of", "responds_to", "references", "associated_with"] as const;
export type RelationKind = (typeof relationKinds)[number];
export const claimStatuses = ["established", "supported", "hypothesis", "disputed", "rejected"] as const;
export type ClaimStatus = (typeof claimStatuses)[number];
export const provenanceKinds = ["user_asserted", "source_asserted", "imported", "algorithm_inferred", "ai_suggested"] as const;
export type ProvenanceKind = (typeof provenanceKinds)[number];
export const evidenceKinds = ["citation", "document", "dataset", "artifact", "testimony", "observation", "analysis", "link"] as const;
export type EvidenceKind = (typeof evidenceKinds)[number];
export const temporalPrecisions = ["exact", "day", "month", "year", "decade", "century", "range", "unknown"] as const;
export type TemporalPrecision = (typeof temporalPrecisions)[number];

export interface EpochNode { id: string; kind: NodeKind; title: string; description: string; yearStart: number | null; yearEnd: number | null; dateStart: string | null; dateEnd: string | null; temporalPrecision: TemporalPrecision; temporalCertainty: number; aliases: string[]; tags: string[]; metadata: Record<string, unknown>; createdAt: string; updatedAt: string; }
export interface Evidence { id: string; claimId: string; kind: EvidenceKind; label: string; url: string | null; citation: string | null; quote: string | null; sourceDate: string | null; confidence: number; metadata: Record<string, unknown>; }
export interface Claim { id: string; subjectId: string; relation: RelationKind; objectId: string; status: ClaimStatus; provenance: ProvenanceKind; confidence: number; summary: string; evidence: Evidence[]; metadata: Record<string, unknown>; createdAt: string; }
export interface Timeline { id: string; title: string; description: string; nodeIds: string[]; timelineIds: string[]; queryTags: string[]; featured: boolean; createdAt: string; updatedAt: string; }
export interface TimelineMembership { nodeId: string; directTimelineIds: string[]; queryTimelineIds: string[]; matchedQueryTags: string[]; }
export interface TimelineView { rootTimelineId: string; timelines: Timeline[]; nodes: EpochNode[]; claims: Claim[]; memberships: TimelineMembership[]; }
export interface ConnectionSuggestion { id: string; subjectId: string; objectId: string; relation: RelationKind; score: number; reason: string; state: "pending" | "accepted" | "dismissed"; createdAt: string; }
export interface WorkspaceStats { nodeCount: number; claimCount: number; evidenceCount: number; timelineCount: number; pendingSuggestionCount: number; }
export interface WorkspaceSnapshot { nodes: EpochNode[]; claims: Claim[]; timelines: Timeline[]; suggestions: ConnectionSuggestion[]; stats: WorkspaceStats; }

export interface TrailQuery {
  startNodeId: string;
  direction: "forward" | "backward" | "both";
  relationTypes: RelationKind[];
  statuses?: ClaimStatus[] | undefined;
  provenance?: ProvenanceKind[] | undefined;
  minConfidence: number;
  maxDepth: number;
}
export interface TrailNode { node: EpochNode; depth: number; }
export interface TrailResult { startNodeId: string; nodes: TrailNode[]; claims: Claim[]; }
export type PathStrategy = "shortest" | "strongest";
export interface PathQuery {
  startNodeId: string;
  endNodeId: string;
  direction: TrailQuery["direction"];
  relationTypes: RelationKind[];
  statuses?: ClaimStatus[] | undefined;
  provenance?: ProvenanceKind[] | undefined;
  minConfidence: number;
  maxDepth: number;
  strategy: PathStrategy;
}
export interface PathResult { startNodeId: string; endNodeId: string; found: boolean; nodes: EpochNode[]; claims: Claim[]; pathConfidence: number; }

export interface ImportMatch { incomingId: string; existingId: string; incomingTitle: string; existingTitle: string; reason: string; }
export interface ImportPreview {
  reviewId: string; incomingNodes: number; incomingClaims: number; incomingTimelines: number; exactMatches: ImportMatch[]; candidateConnections: ConnectionSuggestion[]; conflicts: string[]; }
export interface ImportReport { nodesAdded: number; nodesMerged: number; claimsAdded: number; timelinesAdded: number; suggestionsAdded: number; conflicts: string[]; }
export interface EpochDataset { schema: "nobodyworld.epoch"; version: 1; title: string; description: string; exportedAt: string; nodes: EpochNode[]; claims: Claim[]; timelines: Timeline[]; }

export interface CreateNodeInput { kind: NodeKind; title: string; description: string; yearStart: number | null; yearEnd: number | null; aliases: string[]; tags: string[]; }
export interface UpdateNodeInput extends CreateNodeInput { dateStart: string | null; dateEnd: string | null; temporalPrecision: TemporalPrecision; temporalCertainty: number; }
export interface MergeNodesInput { primaryNodeId: string; duplicateNodeId: string; }
export interface MergeNodesReport { primaryNode: EpochNode; claimsRemapped: number; claimsDropped: number; timelinesUpdated: number; suggestionsRemapped: number; suggestionsDropped: number; }
export interface CreateEvidenceInput { kind: EvidenceKind; label: string; url: string | null; citation: string | null; quote: string | null; sourceDate: string | null; confidence: number; }
export type UpdateEvidenceInput = CreateEvidenceInput;
export interface CreateClaimInput { subjectId: string; relation: RelationKind; objectId: string; status: ClaimStatus; provenance: ProvenanceKind; confidence: number; summary: string; evidence: CreateEvidenceInput[]; }
export interface UpdateClaimInput { relation: RelationKind; status: ClaimStatus; provenance: ProvenanceKind; confidence: number; summary: string; }
export interface CreateTimelineInput { title: string; description: string; nodeIds: string[]; timelineIds: string[]; queryTags: string[]; featured: boolean; }
export type UpdateTimelineInput = CreateTimelineInput;
export interface DiscoverConnectionsInput { minScore: number; maxSuggestions: number; }
export interface DiscoveryReport {
  generationMicros: number;
  scoreAndRankMicros: number;
  persistenceMicros: number;
  strategy: "exhaustive" | "indexed" | string;
  totalPossiblePairs: number;
  candidatePairsGenerated: number;
  pairsScanned: number;
  suggestionsAdded: number;
  skippedExistingConnections: number;
  skippedHighFrequencyBuckets: number;
  reductionPercent: number;
}
