import { EpochDialog } from "./EpochDialog";
import { Badge, Button, Inline, Panel, Stack } from "@nobodyworld/ui-react";
import type { TimelineView, WorkspaceSnapshot } from "../domain";

export interface TimelineComparisonData {
  left: TimelineView;
  right: TimelineView;
}

export interface DerivedTimelineSeed {
  title: string;
  description: string;
  nodeIds: string[];
  timelineIds: string[];
  queryTags: string[];
  featured: boolean;
}

interface Props {
  snapshot: WorkspaceSnapshot;
  comparison: TimelineComparisonData;
  onClose: () => void;
  onCreateDerived: (seed: DerivedTimelineSeed) => void;
}

function nodeList(ids: Set<string>, snapshot: WorkspaceSnapshot) {
  const nodes = snapshot.nodes.filter((node) => ids.has(node.id));
  return nodes.length ? <div className="epoch-compare-list">{nodes.map((node) => <div key={node.id}><strong>{node.title}</strong><span>{node.kind} · {node.yearStart ?? "undated"}</span></div>)}</div> : <p className="epoch-muted">None.</p>;
}

export function TimelineCompare({ snapshot, comparison, onClose, onCreateDerived }: Props) {
  const leftTimeline = snapshot.timelines.find((timeline) => timeline.id === comparison.left.rootTimelineId);
  const rightTimeline = snapshot.timelines.find((timeline) => timeline.id === comparison.right.rootTimelineId);
  const leftTitle = leftTimeline?.title ?? "Left timeline";
  const rightTitle = rightTimeline?.title ?? "Right timeline";
  const leftNodes = new Set(comparison.left.nodes.map((node) => node.id));
  const rightNodes = new Set(comparison.right.nodes.map((node) => node.id));
  const shared = new Set([...leftNodes].filter((id) => rightNodes.has(id)));
  const leftOnly = new Set([...leftNodes].filter((id) => !rightNodes.has(id)));
  const rightOnly = new Set([...rightNodes].filter((id) => !leftNodes.has(id)));
  const rightClaimIds = new Set(comparison.right.claims.map((claim) => claim.id));
  const sharedClaims = comparison.left.claims.filter((claim) => rightClaimIds.has(claim.id));
  const leftNested = new Set(comparison.left.timelines.map((timeline) => timeline.id));
  const rightNested = new Set(comparison.right.timelines.map((timeline) => timeline.id));
  const sharedTimelines = [...leftNested].filter((id) => rightNested.has(id));

  const composeUnion = () => onCreateDerived({
    title: `${leftTitle} + ${rightTitle}`,
    description: `Composite timeline containing “${leftTitle}” and “${rightTitle}”. Membership stays recursive so future child-timeline changes flow into this parent.`,
    nodeIds: [],
    timelineIds: [comparison.left.rootTimelineId, comparison.right.rootTimelineId],
    queryTags: [],
    featured: false,
  });
  const saveIntersection = () => onCreateDerived({
    title: `${leftTitle} ∩ ${rightTitle}`,
    description: `Static intersection captured from the nodes currently shared by “${leftTitle}” and “${rightTitle}”.`,
    nodeIds: [...shared],
    timelineIds: [],
    queryTags: [],
    featured: false,
  });
  const saveLeftDifference = () => onCreateDerived({
    title: `${leftTitle} − ${rightTitle}`,
    description: `Static difference captured from nodes currently unique to “${leftTitle}” relative to “${rightTitle}”.`,
    nodeIds: [...leftOnly],
    timelineIds: [],
    queryTags: [],
    featured: false,
  });
  const saveRightDifference = () => onCreateDerived({
    title: `${rightTitle} − ${leftTitle}`,
    description: `Static difference captured from nodes currently unique to “${rightTitle}” relative to “${leftTitle}”.`,
    nodeIds: [...rightOnly],
    timelineIds: [],
    queryTags: [],
    featured: false,
  });

  return <EpochDialog className="epoch-compare" onCancel={onClose} label="Timeline comparison"><Panel title="Timeline comparison" description={`${leftTitle} ↔ ${rightTitle}`} padding="sm" actions={<Button size="sm" variant="ghost" onClick={onClose}>Close comparison</Button>}>
    <Stack gap={4}>
      <div className="epoch-compare-summary">
        <div><strong>{comparison.left.nodes.length}</strong><span>{leftTitle} nodes</span></div>
        <div><strong>{shared.size}</strong><span>shared nodes</span></div>
        <div><strong>{comparison.right.nodes.length}</strong><span>{rightTitle} nodes</span></div>
        <div><strong>{sharedClaims.length}</strong><span>shared claims</span></div>
        <div><strong>{sharedTimelines.length}</strong><span>shared nested timelines</span></div>
      </div>
      <Inline gap={2}><Badge>{leftOnly.size} left-only</Badge><Badge variant="info">{shared.size} shared</Badge><Badge>{rightOnly.size} right-only</Badge></Inline>
      <Inline gap={2}>
        <Button size="sm" onClick={composeUnion}>Create live composite</Button>
        <Button size="sm" variant="secondary" disabled={!shared.size} onClick={saveIntersection}>Save intersection</Button>
        <Button size="sm" variant="ghost" disabled={!leftOnly.size} onClick={saveLeftDifference}>Save left difference</Button>
        <Button size="sm" variant="ghost" disabled={!rightOnly.size} onClick={saveRightDifference}>Save right difference</Button>
      </Inline>
      <div className="epoch-compare-columns">
        <Panel title={`${leftTitle} only · ${leftOnly.size}`} padding="sm">{nodeList(leftOnly, snapshot)}</Panel>
        <Panel title={`Shared · ${shared.size}`} padding="sm">{nodeList(shared, snapshot)}</Panel>
        <Panel title={`${rightTitle} only · ${rightOnly.size}`} padding="sm">{nodeList(rightOnly, snapshot)}</Panel>
      </div>
      <Panel title="Interpretation" padding="sm"><p className="epoch-muted">Comparison is structural. The live composite stores child timeline references; intersection and difference snapshots store their current node sets. Shared membership or chronology does not imply shared causation.</p></Panel>
    </Stack>
  </Panel></EpochDialog>;
}
