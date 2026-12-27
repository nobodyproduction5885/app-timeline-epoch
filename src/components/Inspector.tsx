import { useEffect, useRef, useState } from "react";
import { Badge, Button, Inline, Input, Panel, Select, Stack } from "@nobodyworld/ui-react";
import { AddIcon, DeleteIcon, EditIcon, GraphIcon, SuccessIcon, WarningIcon } from "@nobodyworld/ui-icons";
import {
  relationKinds,
  type Claim,
  type ConnectionSuggestion,
  type CreateEvidenceInput,
  type EpochNode,
  type Evidence,
  type MergeNodesInput,
  type RelationKind,
  type TimelineView,
  type UpdateEvidenceInput,
  type WorkspaceSnapshot,
} from "../domain";
import { diagnoseClaim } from "../lib/claimDiagnostics";
import { EvidenceEditor } from "./EvidenceEditor";
import { NodeMergeDialog } from "./NodeMergeDialog";

interface Props {
  snapshot: WorkspaceSnapshot;
  timelineView: TimelineView | null;
  node: EpochNode | null;
  focusedSuggestion: ConnectionSuggestion | null;
  editable: boolean;
  advanced?: boolean;
  onTrail: (nodeId: string, direction: "forward" | "backward" | "both") => void;
  onEditNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onMergeNodes: (input: MergeNodesInput) => Promise<void>;
  onEditClaim: (claimId: string) => void;
  onDeleteClaim: (claimId: string) => void;
  onCreateEvidence: (claimId: string, input: CreateEvidenceInput) => Promise<void>;
  onUpdateEvidence: (claimId: string, evidenceId: string, input: UpdateEvidenceInput) => Promise<void>;
  onDeleteEvidence: (claimId: string, evidenceId: string) => void;
  onAcceptSuggestion: (suggestionId: string, relation: RelationKind, confidence: number) => void;
  onDismissSuggestion: (suggestionId: string) => void;
}

interface EvidenceTarget { claimId: string; evidence?: Evidence | undefined; }

function year(value: number | null): string { return value === null ? "?" : value < 0 ? `${Math.abs(value)} BCE` : `${value}`; }
function claimVariant(claim: Claim): "neutral" | "info" | "success" | "warning" | "error" {
  if (claim.status === "established") return "success";
  if (claim.status === "disputed") return "warning";
  if (claim.status === "rejected") return "error";
  return claim.status === "supported" ? "info" : "neutral";
}

function transportLabel(metadata: Record<string, unknown>): string | null {
  const source = typeof metadata["sourceDataset"] === "string" ? metadata["sourceDataset"] : null;
  const transport = metadata["transport"] === "epoch_import" ? "Imported" : null;
  if (transport && source) return `${transport} from ${source}`;
  return transport;
}

function SuggestionInspector({ snapshot, suggestion, editable, onAccept, onDismiss }: { snapshot: WorkspaceSnapshot; suggestion: ConnectionSuggestion; editable: boolean; onAccept: Props["onAcceptSuggestion"]; onDismiss: Props["onDismissSuggestion"] }) {
  const [relation, setRelation] = useState<RelationKind>(suggestion.relation);
  const [confidence, setConfidence] = useState("");
  const [hasEditedConfidence, setHasEditedConfidence] = useState(false);
  const reviewHeading = useRef<HTMLParagraphElement>(null);
  useEffect(() => { reviewHeading.current?.focus(); }, [suggestion.id]);
  const subject = snapshot.nodes.find((entry) => entry.id === suggestion.subjectId);
  const object = snapshot.nodes.find((entry) => entry.id === suggestion.objectId);
  const parsedConfidence = Number(confidence);
  const isConfidenceValid = confidence.trim() !== "" && Number.isFinite(parsedConfidence) && parsedConfidence >= 0 && parsedConfidence <= 1;
  return <Panel title="Connection candidate" description={editable ? "Choose what the relationship means before promoting an algorithmic candidate to a claim." : "Browser preview is read-only; inspect the candidate without promoting or dismissing it."} padding="sm"><Stack gap={3}>
    <div className="epoch-claim-chain"><strong>{subject?.title ?? suggestion.subjectId}</strong><span>{suggestion.relation.replaceAll("_", " ")}</span><strong>{object?.title ?? suggestion.objectId}</strong></div>
    <p tabIndex={-1} ref={reviewHeading} aria-label="Candidate review reasons">{suggestion.reason}</p><Badge variant="warning">Similarity {suggestion.score.toFixed(2)} / 1</Badge>
    {suggestion.reason.includes("Potential duplicate identity") ? <p className="epoch-muted">This candidate may represent duplicate identity. In the desktop host, inspect either node and use explicit Merge only if they are genuinely the same entity/concept.</p> : null}
    {editable ? <>
      <Select label="Accept as relationship" value={relation} options={relationKinds.map((value) => ({ value, label: value.replaceAll("_", " ") }))} onChange={(event) => setRelation(event.currentTarget.value as RelationKind)} />
      <Input label="Claim confidence" type="number" min="0" max="1" step="any" value={confidence} placeholder="0 to 1" onChange={(event) => { setHasEditedConfidence(true); setConfidence(event.currentTarget.value); }} />
      {!isConfidenceValid ? <p role={hasEditedConfidence ? "alert" : undefined}>Enter a confidence from 0 to 1 for your claim.</p> : null}
      <Inline gap={2}><Button size="sm" leadingIcon={<SuccessIcon />} disabled={!isConfidenceValid} onClick={() => onAccept(suggestion.id, relation, parsedConfidence)}>Accept as hypothesis</Button><Button size="sm" variant="ghost" onClick={() => onDismiss(suggestion.id)}>Dismiss</Button></Inline>
    </> : <p className="epoch-muted">Connect to the Tauri desktop host to accept, reclassify, dismiss, or merge candidate identities.</p>}
  </Stack></Panel>;
}

export function Inspector({ snapshot, timelineView, node, focusedSuggestion, editable, advanced = false, onTrail, onEditNode, onDeleteNode, onMergeNodes, onEditClaim, onDeleteClaim, onCreateEvidence, onUpdateEvidence, onDeleteEvidence, onAcceptSuggestion, onDismissSuggestion }: Props) {
  const [evidenceTarget, setEvidenceTarget] = useState<EvidenceTarget | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const nodeById = new Map(snapshot.nodes.map((entry) => [entry.id, entry]));
  if (focusedSuggestion) return <SuggestionInspector key={focusedSuggestion.id} snapshot={snapshot} suggestion={focusedSuggestion} editable={editable} onAccept={onAcceptSuggestion} onDismiss={onDismissSuggestion} />;
  if (!node) return <Panel title="Entry details" description="Select an entry to see its description, connections and sources." padding="sm" />;

  const claims = snapshot.claims.filter((claim) => claim.subjectId === node.id || claim.objectId === node.id);
  const nodeTransport = transportLabel(node.metadata);
  const membership = timelineView?.memberships.find((entry) => entry.nodeId === node.id) ?? null;
  const timelineById = new Map((timelineView?.timelines ?? []).map((timeline) => [timeline.id, timeline]));
  const rootTimeline = timelineView ? timelineById.get(timelineView.rootTimelineId) : null;

  return <div className="epoch-inspector">
    <Panel title={node.title} description={`${node.kind} · ${year(node.yearStart)}${node.yearEnd !== null ? ` → ${year(node.yearEnd)}` : ""}`} padding="sm" actions={editable ? <Inline gap={1}>{advanced ? <Button size="sm" variant="ghost" onClick={() => setMergeOpen(true)}>Merge identities…</Button> : null}<Button size="sm" variant="ghost" leadingIcon={<EditIcon />} onClick={() => onEditNode(node.id)}>Edit</Button></Inline> : undefined}>
      <Stack gap={3}>
        <p>{node.description || "No description yet."}</p>
        <Inline gap={1}>{node.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</Inline>
        {!editable ? <p className="epoch-muted">Browser preview is read-only. Save changes using the desktop app.</p> : null}
        <details className="epoch-entry-details"><summary>Source and date details</summary>
          {node.aliases.length ? <p className="epoch-small"><strong>Other names:</strong> {node.aliases.join(", ")}</p> : null}
          {nodeTransport ? <p className="epoch-muted"><strong>Imported from:</strong> {nodeTransport}</p> : null}
          <div className="epoch-confidence"><span>Date precision: {node.temporalPrecision}</span><strong>{Math.round(node.temporalCertainty * 100)}% estimate</strong></div>
        </details>
        {advanced ? <Inline gap={2}>
          <Button size="sm" leadingIcon={<GraphIcon />} onClick={() => onTrail(node.id, "forward")}>Outgoing links</Button>
          <Button size="sm" variant="secondary" onClick={() => onTrail(node.id, "backward")}>Incoming links</Button>
          <Button size="sm" variant="ghost" onClick={() => onTrail(node.id, "both")}>All directions</Button>
        </Inline> : claims.length ? <Button size="sm" variant="secondary" leadingIcon={<GraphIcon />} onClick={() => onTrail(node.id, "both")}>Explore {claims.length} connection{claims.length === 1 ? "" : "s"}</Button> : null}
      </Stack>
    </Panel>

    {membership && timelineView ? <Panel title="Why this node is here" description={rootTimeline ? `Membership in resolved timeline “${rootTimeline.title}”` : "Resolved timeline membership"} padding="sm"><Stack gap={2}>
      {membership.directTimelineIds.map((timelineId) => {
        const source = timelineById.get(timelineId);
        return <div key={`direct:${timelineId}`} className="epoch-membership-row"><Badge variant="info">direct</Badge><span>{timelineId === timelineView.rootTimelineId ? "Listed directly in this timeline" : `Listed in nested timeline “${source?.title ?? timelineId}”`}</span></div>;
      })}
      {membership.queryTimelineIds.map((timelineId) => {
        const source = timelineById.get(timelineId);
        return <div key={`query:${timelineId}`} className="epoch-membership-row"><Badge variant="neutral">tag rule</Badge><span>Matched dynamic tag rule in {timelineId === timelineView.rootTimelineId ? "this timeline" : `nested timeline “${source?.title ?? timelineId}”`}</span></div>;
      })}
      {membership.matchedQueryTags.length ? <Inline gap={1}>{membership.matchedQueryTags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</Inline> : null}
    </Stack></Panel> : null}

    <Panel title={`Connections · ${claims.length}`} padding="sm"><div className="epoch-claim-list">
      {claims.map((claim) => {
        const outbound = claim.subjectId === node.id;
        const other = nodeById.get(outbound ? claim.objectId : claim.subjectId);
        const diagnostics = diagnoseClaim(claim, nodeById);
        const claimTransport = transportLabel(claim.metadata);
        return <article key={claim.id} className="epoch-claim-card">
          <div className="epoch-claim-card__top"><Badge variant={claimVariant(claim)}>{claim.status}</Badge><span>{Math.round(claim.confidence * 100)}%</span></div>
          <strong>{outbound ? "→" : "←"} {claim.relation.replaceAll("_", " ")} · {other?.title ?? "Unknown node"}</strong><p>{claim.summary || "No claim summary."}</p>
          {advanced ? <small>Assertion source: {claim.provenance.replaceAll("_", " ")} · {claim.evidence.length} evidence item{claim.evidence.length === 1 ? "" : "s"}</small> : null}
          {advanced && claimTransport ? <small className="epoch-transport">Imported from: {claimTransport}</small> : null}
          {diagnostics.length ? <div className="epoch-diagnostics">{diagnostics.map((diagnostic) => <div key={diagnostic.code} data-severity={diagnostic.severity}><WarningIcon /><span>{diagnostic.message}</span></div>)}</div> : null}
          {claim.evidence.length ? <details className="epoch-entry-details"><summary>Supporting evidence ({claim.evidence.length})</summary><div className="epoch-evidence-list">
            {claim.evidence.map((evidence) => {
              const evidenceTransport = transportLabel(evidence.metadata);
              return <div key={evidence.id} className="epoch-evidence">
                <div className="epoch-evidence__top"><strong>{evidence.label}</strong><span>{evidence.kind} · {Math.round(evidence.confidence * 100)}%</span></div>
                {evidence.citation ? <span>{evidence.citation}</span> : null}
                {evidence.quote ? <span>“{evidence.quote}”</span> : null}
                {evidence.url ? <span>{evidence.url}</span> : null}
                {evidence.sourceDate ? <span>Source date: {evidence.sourceDate}</span> : null}
                {advanced && evidenceTransport ? <span>Imported from: {evidenceTransport}</span> : null}
                {editable && advanced ? <Inline gap={1}><Button size="sm" variant="ghost" leadingIcon={<EditIcon />} onClick={() => setEvidenceTarget({ claimId: claim.id, evidence })}>Edit evidence</Button><Button size="sm" variant="ghost" leadingIcon={<DeleteIcon />} onClick={() => onDeleteEvidence(claim.id, evidence.id)}>Remove</Button></Inline> : null}
              </div>;
            })}
          </div></details> : null}
          {editable && advanced ? <Inline className="epoch-claim-actions" gap={1}>
            <Button size="sm" variant="ghost" leadingIcon={<AddIcon />} onClick={() => setEvidenceTarget({ claimId: claim.id })}>Add evidence</Button>
            <Button size="sm" variant="ghost" leadingIcon={<EditIcon />} onClick={() => onEditClaim(claim.id)}>Edit claim</Button>
            <Button size="sm" variant="ghost" leadingIcon={<DeleteIcon />} onClick={() => onDeleteClaim(claim.id)}>Delete claim</Button>
          </Inline> : null}
        </article>;
      })}
      {!claims.length ? <p className="epoch-muted">No connections have been recorded for this entry. Relationships are optional—EPOCH does not invent them.</p> : null}
    </div></Panel>
    {editable && advanced ? <details className="epoch-entry-details epoch-entry-danger"><summary>Manage or remove this entry</summary><Button variant="danger" size="sm" leadingIcon={<DeleteIcon />} onClick={() => onDeleteNode(node.id)}>Delete entry</Button></details> : null}
    {editable && evidenceTarget ? <EvidenceEditor evidence={evidenceTarget.evidence} onClose={() => setEvidenceTarget(null)} onSave={(input) => evidenceTarget.evidence ? onUpdateEvidence(evidenceTarget.claimId, evidenceTarget.evidence.id, input) : onCreateEvidence(evidenceTarget.claimId, input)} /> : null}
    {editable && mergeOpen ? <NodeMergeDialog snapshot={snapshot} initialNodeId={node.id} onClose={() => setMergeOpen(false)} onMerge={onMergeNodes} /> : null}
  </div>;
}
