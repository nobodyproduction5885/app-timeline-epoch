import { TimelineNodePicker } from "./TimelineNodePicker";
import { EpochDialog } from "./EpochDialog";
import { useState, type ReactNode } from "react";
import { CloseIcon, SaveIcon } from "@nobodyworld/ui-icons";
import { Button, Checkbox, Inline, Input, Panel, Select, Stack, Textarea } from "@nobodyworld/ui-react";
import {
  claimStatuses,
  nodeKinds,
  provenanceKinds,
  relationKinds,
  temporalPrecisions,
  type Claim,
  type EpochNode,
  type Timeline,
  type UpdateClaimInput,
  type UpdateNodeInput,
  type UpdateTimelineInput,
  type WorkspaceSnapshot,
} from "../domain";

export type EditTarget = { kind: "node" | "claim" | "timeline"; id: string };
interface Props {
  snapshot: WorkspaceSnapshot;
  target: EditTarget;
  onClose: () => void;
  onUpdateNode: (nodeId: string, input: UpdateNodeInput) => Promise<void>;
  onUpdateClaim: (claimId: string, input: UpdateClaimInput) => Promise<void>;
  onUpdateTimeline: (timelineId: string, input: UpdateTimelineInput) => Promise<void>;
}
const splitList = (value: string) => value.split(",").map((entry) => entry.trim()).filter(Boolean);

function Frame({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <EpochDialog className="epoch-composer" onCancel={onClose} label={title}><Panel title={title} padding="sm" actions={<Button variant="ghost" size="sm" leadingIcon={<CloseIcon />} onClick={onClose}>Close</Button>}>{children}</Panel></EpochDialog>;
}

function NodeEditor({ node, onClose, onSave }: { node: EpochNode; onClose: () => void; onSave: (input: UpdateNodeInput) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState(node.title); const [kind, setKind] = useState(node.kind); const [description, setDescription] = useState(node.description);
  const [yearStart, setYearStart] = useState(node.yearStart?.toString() ?? ""); const [yearEnd, setYearEnd] = useState(node.yearEnd?.toString() ?? "");
  const [dateStart, setDateStart] = useState(node.dateStart ?? ""); const [dateEnd, setDateEnd] = useState(node.dateEnd ?? "");
  const [precision, setPrecision] = useState(node.temporalPrecision); const [certainty, setCertainty] = useState(node.temporalCertainty.toString());
  const [aliases, setAliases] = useState(node.aliases.join(", ")); const [tags, setTags] = useState(node.tags.join(", "));
  const submit = async () => {
    setBusy(true);
    try {
      await onSave({ kind, title: title.trim(), description: description.trim(), yearStart: yearStart ? Number(yearStart) : null, yearEnd: yearEnd ? Number(yearEnd) : null, dateStart: dateStart.trim() || null, dateEnd: dateEnd.trim() || null, temporalPrecision: precision, temporalCertainty: Math.max(0, Math.min(1, Number(certainty) || 0)), aliases: splitList(aliases), tags: splitList(tags) });
      onClose();
    } catch {
      // App controller owns the visible error notice; preserve the editor state.
    } finally { setBusy(false); }
  };
  return <Frame title="Edit node" onClose={onClose}><Stack gap={3}>
    <Input label="Title" required value={title} onChange={(event) => setTitle(event.currentTarget.value)} />
    <Select label="Kind" value={kind} options={nodeKinds.map((value) => ({ value, label: value }))} onChange={(event) => setKind(event.currentTarget.value as EpochNode["kind"])} />
    <Textarea label="Description" value={description} onChange={(event) => setDescription(event.currentTarget.value)} />
    <Inline gap={2}><Input label="Start year" type="number" value={yearStart} onChange={(event) => setYearStart(event.currentTarget.value)} /><Input label="End year" type="number" value={yearEnd} onChange={(event) => setYearEnd(event.currentTarget.value)} /></Inline>
    <Inline gap={2}><Input label="Start date" value={dateStart} onChange={(event) => setDateStart(event.currentTarget.value)} /><Input label="End date" value={dateEnd} onChange={(event) => setDateEnd(event.currentTarget.value)} /></Inline>
    <Inline gap={2}><Select label="Temporal precision" value={precision} options={temporalPrecisions.map((value) => ({ value, label: value }))} onChange={(event) => setPrecision(event.currentTarget.value as EpochNode["temporalPrecision"])} /><Input label="Temporal certainty" type="number" min="0" max="1" step="0.05" value={certainty} onChange={(event) => setCertainty(event.currentTarget.value)} /></Inline>
    <Input label="Aliases" value={aliases} onChange={(event) => setAliases(event.currentTarget.value)} /><Input label="Tags" value={tags} onChange={(event) => setTags(event.currentTarget.value)} />
    <Button loading={busy} disabled={!title.trim()} leadingIcon={<SaveIcon />} onClick={() => void submit()}>Save node</Button>
  </Stack></Frame>;
}

function ClaimEditor({ claim, onClose, onSave }: { claim: Claim; onClose: () => void; onSave: (input: UpdateClaimInput) => Promise<void> }) {
  const [busy, setBusy] = useState(false); const [relation, setRelation] = useState(claim.relation); const [status, setStatus] = useState(claim.status); const [provenance, setProvenance] = useState(claim.provenance); const [confidence, setConfidence] = useState(claim.confidence.toString()); const [summary, setSummary] = useState(claim.summary);
  const submit = async () => {
    setBusy(true);
    try {
      await onSave({ relation, status, provenance, confidence: Math.max(0, Math.min(1, Number(confidence) || 0)), summary: summary.trim() });
      onClose();
    } catch {
      // Keep editor open on a rejected update.
    } finally { setBusy(false); }
  };
  return <Frame title="Edit claim" onClose={onClose}><Stack gap={3}>
    <Select label="Relationship" value={relation} options={relationKinds.map((value) => ({ value, label: value.replaceAll("_", " ") }))} onChange={(event) => setRelation(event.currentTarget.value as Claim["relation"])} />
    <Inline gap={2}><Select label="Status" value={status} options={claimStatuses.map((value) => ({ value, label: value }))} onChange={(event) => setStatus(event.currentTarget.value as Claim["status"])} /><Select label="Provenance" value={provenance} options={provenanceKinds.map((value) => ({ value, label: value.replaceAll("_", " ") }))} onChange={(event) => setProvenance(event.currentTarget.value as Claim["provenance"])} /></Inline>
    <Input label="Confidence" type="number" min="0" max="1" step="0.05" value={confidence} onChange={(event) => setConfidence(event.currentTarget.value)} />
    <Textarea label="Claim summary" value={summary} onChange={(event) => setSummary(event.currentTarget.value)} />
    <p className="epoch-muted">Evidence remains attached to this claim. Evidence-item editing is handled independently from the relationship assertion.</p>
    <Button loading={busy} leadingIcon={<SaveIcon />} onClick={() => void submit()}>Save claim</Button>
  </Stack></Frame>;
}

function TimelineEditor({ snapshot, timeline, onClose, onSave }: { snapshot: WorkspaceSnapshot; timeline: Timeline; onClose: () => void; onSave: (input: UpdateTimelineInput) => Promise<void> }) {
  const [busy, setBusy] = useState(false); const [title, setTitle] = useState(timeline.title); const [description, setDescription] = useState(timeline.description); const [tags, setTags] = useState(timeline.queryTags.join(", ")); const [nodeIds, setNodeIds] = useState(timeline.nodeIds); const [timelineIds, setTimelineIds] = useState(timeline.timelineIds); const [featured, setFeatured] = useState(timeline.featured);
  const submit = async () => {
    setBusy(true);
    try {
      await onSave({ title: title.trim(), description: description.trim(), nodeIds, timelineIds, queryTags: splitList(tags), featured });
      onClose();
    } catch {
      // Cycle or validation errors remain visible through the app notice.
    } finally { setBusy(false); }
  };
  return <Frame title="Edit timeline" onClose={onClose}><Stack gap={3}>
    <Input label="Title" required value={title} onChange={(event) => setTitle(event.currentTarget.value)} /><Textarea label="Description" value={description} onChange={(event) => setDescription(event.currentTarget.value)} /><Input label="Dynamic query tags" hint="Any node carrying one of these tags joins this timeline automatically." value={tags} onChange={(event) => setTags(event.currentTarget.value)} />
    <strong>Direct nodes</strong><TimelineNodePicker nodes={snapshot.nodes} selected={nodeIds} setSelected={setNodeIds} />
    <div className="epoch-check-list"><strong>Nested timelines</strong>{snapshot.timelines.filter((entry) => entry.id !== timeline.id).map((entry) => <Checkbox key={entry.id} label={entry.title} description={`${entry.nodeIds.length} direct nodes · ${entry.timelineIds.length} nested`} checked={timelineIds.includes(entry.id)} onCheckedChange={(checked) => setTimelineIds((current) => checked ? [...current, entry.id] : current.filter((id) => id !== entry.id))} />)}</div>
    <Checkbox label="Featured timeline" checked={featured} onCheckedChange={setFeatured} />
    <Button loading={busy} disabled={!title.trim()} leadingIcon={<SaveIcon />} onClick={() => void submit()}>Save timeline</Button>
  </Stack></Frame>;
}

export function Editor({ snapshot, target, onClose, onUpdateNode, onUpdateClaim, onUpdateTimeline }: Props) {
  if (target.kind === "node") { const node = snapshot.nodes.find((entry) => entry.id === target.id); return node ? <NodeEditor node={node} onClose={onClose} onSave={(input) => onUpdateNode(node.id, input)} /> : null; }
  if (target.kind === "claim") { const claim = snapshot.claims.find((entry) => entry.id === target.id); return claim ? <ClaimEditor claim={claim} onClose={onClose} onSave={(input) => onUpdateClaim(claim.id, input)} /> : null; }
  const timeline = snapshot.timelines.find((entry) => entry.id === target.id); return timeline ? <TimelineEditor snapshot={snapshot} timeline={timeline} onClose={onClose} onSave={(input) => onUpdateTimeline(timeline.id, input)} /> : null;
}
