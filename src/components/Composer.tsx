import { TimelineNodePicker } from "./TimelineNodePicker";
import { EpochDialog } from "./EpochDialog";
import { useMemo, useState } from "react";
import { AddIcon, CloseIcon } from "@nobodyworld/ui-icons";
import { Button, Checkbox, Inline, Input, Panel, Select, Stack, Textarea } from "@nobodyworld/ui-react";
import {
  claimStatuses,
  evidenceKinds,
  nodeKinds,
  provenanceKinds,
  relationKinds,
  type CreateClaimInput,
  type CreateNodeInput,
  type CreateTimelineInput,
  type WorkspaceSnapshot,
} from "../domain";

type Mode = "node" | "claim" | "timeline";
interface TimelineSeed {
  title?: string;
  description?: string;
  nodeIds?: string[];
  timelineIds?: string[];
  queryTags?: string[];
  featured?: boolean;
}
interface Props {
  snapshot: WorkspaceSnapshot;
  selectedNodeId: string | null;
  initialMode?: Mode | undefined;
  timelineSeed?: TimelineSeed | undefined;
  onClose: () => void;
  onCreateNode: (input: CreateNodeInput) => Promise<void>;
  onCreateClaim: (input: CreateClaimInput) => Promise<void>;
  onCreateTimeline: (input: CreateTimelineInput) => Promise<void>;
}

const splitList = (value: string) => value.split(",").map((entry) => entry.trim()).filter(Boolean);

export function Composer({ snapshot, selectedNodeId, initialMode = "node", timelineSeed, onClose, onCreateNode, onCreateClaim, onCreateTimeline }: Props) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [showOtherTypes, setShowOtherTypes] = useState(initialMode !== "node");
  const [nodeTitle, setNodeTitle] = useState("");
  const [nodeDescription, setNodeDescription] = useState("");
  const [nodeKind, setNodeKind] = useState<CreateNodeInput["kind"]>("event");
  const [nodeYear, setNodeYear] = useState("");
  const [nodeEndYear, setNodeEndYear] = useState("");
  const [nodeTags, setNodeTags] = useState("");
  const [nodeAliases, setNodeAliases] = useState("");

  const [subjectId, setSubjectId] = useState(selectedNodeId ?? snapshot.nodes[0]?.id ?? "");
  const [objectId, setObjectId] = useState(snapshot.nodes.find((node) => node.id !== selectedNodeId)?.id ?? "");
  const [relation, setRelation] = useState<CreateClaimInput["relation"]>("influenced");
  const [status, setStatus] = useState<CreateClaimInput["status"]>("hypothesis");
  const [provenance, setProvenance] = useState<CreateClaimInput["provenance"]>("user_asserted");
  const [confidence, setConfidence] = useState("0.6");
  const [claimSummary, setClaimSummary] = useState("");
  const [evidenceLabel, setEvidenceLabel] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [evidenceCitation, setEvidenceCitation] = useState("");
  const [evidenceKind, setEvidenceKind] = useState<CreateClaimInput["evidence"][number]["kind"]>("citation");

  const [timelineTitle, setTimelineTitle] = useState(timelineSeed?.title ?? "");
  const [timelineDescription, setTimelineDescription] = useState(timelineSeed?.description ?? "");
  const [timelineTags, setTimelineTags] = useState((timelineSeed?.queryTags ?? []).join(", "));
  const [timelineNodes, setTimelineNodes] = useState<string[]>(timelineSeed?.nodeIds ?? (selectedNodeId ? [selectedNodeId] : []));
  const [childTimelines, setChildTimelines] = useState<string[]>(timelineSeed?.timelineIds ?? []);
  const [featured, setFeatured] = useState(timelineSeed?.featured ?? false);

  const nodeOptions = useMemo(() => snapshot.nodes.map((node) => ({ value: node.id, label: node.title })), [snapshot.nodes]);
  const submit = async () => {
    setBusy(true);
    try {
      if (mode === "node") {
        await onCreateNode({
          kind: nodeKind,
          title: nodeTitle.trim(),
          description: nodeDescription.trim(),
          yearStart: nodeYear.trim() ? Number(nodeYear) : null,
          yearEnd: nodeEndYear.trim() ? Number(nodeEndYear) : null,
          aliases: splitList(nodeAliases),
          tags: splitList(nodeTags),
        });
      } else if (mode === "claim") {
        const evidence = evidenceLabel.trim() || evidenceUrl.trim() || evidenceCitation.trim()
          ? [{
              kind: evidenceKind,
              label: evidenceLabel.trim() || "Evidence",
              url: evidenceUrl.trim() || null,
              citation: evidenceCitation.trim() || null,
              quote: null,
              sourceDate: null,
              confidence: Math.max(0, Math.min(1, Number(confidence) || 0.5)),
            }]
          : [];
        await onCreateClaim({
          subjectId,
          objectId,
          relation,
          status,
          provenance,
          confidence: Math.max(0, Math.min(1, Number(confidence) || 0)),
          summary: claimSummary.trim(),
          evidence,
        });
      } else {
        await onCreateTimeline({
          title: timelineTitle.trim(),
          description: timelineDescription.trim(),
          nodeIds: timelineNodes,
          timelineIds: childTimelines,
          queryTags: splitList(timelineTags),
          featured,
        });
      }
      onClose();
    } catch {
      // The app controller owns the visible error notice. Keep this form open for correction.
    } finally {
      setBusy(false);
    }
  };

  return (
    <EpochDialog className="epoch-composer" onCancel={onClose} label="Create EPOCH content">
      <Panel title={mode === "node" ? "Add an event" : mode === "claim" ? "Connect two entries" : "Create a timeline"} description={mode === "node" ? "Start with a title and approximate year. You can add details and connections later." : "These advanced details stay editable in your local workspace."} padding="sm" actions={<Button variant="ghost" size="sm" aria-label="Close composer" leadingIcon={<CloseIcon />} onClick={onClose}>Close</Button>}>
        <Stack gap={4}>
          {showOtherTypes ? <Inline gap={2}>{(["node", "claim", "timeline"] as const).map((entry) => <Button key={entry} size="sm" variant={mode === entry ? "primary" : "ghost"} onClick={() => setMode(entry)}>{entry === "node" ? "Event / entry" : entry === "claim" ? "Relationship" : "Timeline"}</Button>)}</Inline>
          : <button type="button" className="epoch-link-action" onClick={() => setShowOtherTypes(true)}>More ways to create: timelines and connections ↗</button>}
          {mode === "node" ? <Stack gap={3}>
            <Input label="What happened?" placeholder="e.g. First prototype completed" required value={nodeTitle} onChange={(event) => setNodeTitle(event.currentTarget.value)} />
            <Input label="Year (optional)" hint="Use a negative year for BCE; leave blank if unknown" type="number" value={nodeYear} onChange={(event) => setNodeYear(event.currentTarget.value)} />
            <Textarea label="A little context (optional)" placeholder="One or two sentences are enough." value={nodeDescription} onChange={(event) => setNodeDescription(event.currentTarget.value)} />
            <details className="epoch-create-details"><summary>More details (optional)</summary><Stack gap={3}>
              <Select label="Entry type" value={nodeKind} options={nodeKinds.map((value) => ({ value, label: value }))} onChange={(event) => setNodeKind(event.currentTarget.value as CreateNodeInput["kind"])} />
              <Input label="End year" type="number" value={nodeEndYear} onChange={(event) => setNodeEndYear(event.currentTarget.value)} />
              <Input label="Other names" hint="Comma separated" value={nodeAliases} onChange={(event) => setNodeAliases(event.currentTarget.value)} />
              <Input label="Tags" hint="Comma separated" value={nodeTags} onChange={(event) => setNodeTags(event.currentTarget.value)} />
            </Stack></details>
          </Stack> : null}
          {mode === "claim" ? <Stack gap={3}>
            <Select label="From" value={subjectId} options={nodeOptions} onChange={(event) => setSubjectId(event.currentTarget.value)} />
            <Select label="Relationship" value={relation} options={relationKinds.map((value) => ({ value, label: value.replaceAll("_", " ") }))} onChange={(event) => setRelation(event.currentTarget.value as CreateClaimInput["relation"])} />
            <Select label="To" value={objectId} options={nodeOptions} onChange={(event) => setObjectId(event.currentTarget.value)} />
            <Inline gap={2}><Select label="Status" value={status} options={claimStatuses.map((value) => ({ value, label: value }))} onChange={(event) => setStatus(event.currentTarget.value as CreateClaimInput["status"])} /><Select label="Provenance" value={provenance} options={provenanceKinds.map((value) => ({ value, label: value.replaceAll("_", " ") }))} onChange={(event) => setProvenance(event.currentTarget.value as CreateClaimInput["provenance"])} /></Inline>
            <Input label="Confidence" type="number" min="0" max="1" step="0.05" value={confidence} onChange={(event) => setConfidence(event.currentTarget.value)} />
            <Textarea label="Claim summary" value={claimSummary} onChange={(event) => setClaimSummary(event.currentTarget.value)} />
            <details className="epoch-create-details"><summary>Add supporting evidence (optional)</summary><div className="epoch-evidence-form"><Select label="Kind" value={evidenceKind} options={evidenceKinds.map((value) => ({ value, label: value }))} onChange={(event) => setEvidenceKind(event.currentTarget.value as typeof evidenceKind)} /><Input label="Label" value={evidenceLabel} onChange={(event) => setEvidenceLabel(event.currentTarget.value)} /><Input label="URL" value={evidenceUrl} onChange={(event) => setEvidenceUrl(event.currentTarget.value)} /><Input label="Citation" value={evidenceCitation} onChange={(event) => setEvidenceCitation(event.currentTarget.value)} /></div></details>
          </Stack> : null}
          {mode === "timeline" ? <Stack gap={3}>
            <Input label="Timeline name" placeholder="e.g. The first computers" required value={timelineTitle} onChange={(event) => setTimelineTitle(event.currentTarget.value)} />
            <Textarea label="What is this timeline about?" value={timelineDescription} onChange={(event) => setTimelineDescription(event.currentTarget.value)} />
            <details className="epoch-create-details" open><summary>Choose entries ({timelineNodes.length} selected)</summary><TimelineNodePicker nodes={snapshot.nodes} selected={timelineNodes} setSelected={setTimelineNodes} /></details>
            {!timelineNodes.length && !childTimelines.length && !timelineTags.trim() ? <p className="epoch-muted">This timeline will start empty unless you choose entries below. You can add them later by editing the timeline.</p> : null}
            <details className="epoch-create-details"><summary>Advanced timeline options</summary><Stack gap={3}>
              <Input label="Automatically include tags" hint="Nodes with these tags join dynamically" value={timelineTags} onChange={(event) => setTimelineTags(event.currentTarget.value)} />
              {snapshot.timelines.length ? <div className="epoch-check-list"><strong>Nested timelines</strong>{snapshot.timelines.map((timeline) => <Checkbox key={timeline.id} label={timeline.title} checked={childTimelines.includes(timeline.id)} onCheckedChange={(checked) => setChildTimelines((current) => checked ? [...current, timeline.id] : current.filter((id) => id !== timeline.id))} />)}</div> : null}
              <Checkbox label="Featured timeline" checked={featured} onCheckedChange={setFeatured} />
            </Stack></details>
          </Stack> : null}
          <Button leadingIcon={<AddIcon />} loading={busy} disabled={mode === "node" ? !nodeTitle.trim() : mode === "claim" ? !subjectId || !objectId || subjectId === objectId : !timelineTitle.trim()} onClick={() => void submit()}>{mode === "node" ? "Save event" : mode === "claim" ? "Save relationship" : "Create timeline"}</Button>
        </Stack>
      </Panel>
    </EpochDialog>
  );
}
