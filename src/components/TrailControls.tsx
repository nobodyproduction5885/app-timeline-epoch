import { useMemo, useState } from "react";
import { GraphIcon, RefreshIcon } from "@nobodyworld/ui-icons";
import { Button, Inline, Input, Panel, Select } from "@nobodyworld/ui-react";
import {
  claimStatuses,
  provenanceKinds,
  relationKinds,
  type ClaimStatus,
  type DiscoveryReport,
  type PathStrategy,
  type ProvenanceKind,
  type RelationKind,
  type TrailQuery,
  type WorkspaceSnapshot,
} from "../domain";
import { backend } from "../lib/backend";
import { errorMessage } from "../lib/runtime";
import { resolveTimelineSnapshot } from "../lib/timelineResolver";
import { TimelineAtlas } from "./TimelineAtlas";
import { TimelineCompare, type DerivedTimelineSeed, type TimelineComparisonData } from "./TimelineCompare";

export interface TrailSettings {
  relationTypes: RelationKind[];
  statuses?: ClaimStatus[] | undefined;
  provenance?: ProvenanceKind[] | undefined;
  minConfidence: number;
  maxDepth: number;
}

interface Props {
  snapshot: WorkspaceSnapshot;
  selectedNodeId: string | null;
  settings: TrailSettings;
  canDiscover: boolean;
  isDiscovering: boolean;
  lastDiscoveryReport: DiscoveryReport | null;
  onSettingsChange: (settings: TrailSettings) => void;
  onTrail: (direction: TrailQuery["direction"]) => void;
  onPath: (targetNodeId: string, direction: TrailQuery["direction"], strategy: PathStrategy) => void;
  onDiscover: (minScore: number, maxSuggestions: number) => void;
  onOpenTimeline: (timelineId: string) => void;
  onCreateDerivedTimeline: (seed: DerivedTimelineSeed) => void;
}

export function TrailControls({ snapshot, selectedNodeId, settings, canDiscover, isDiscovering, lastDiscoveryReport, onSettingsChange, onTrail, onPath, onDiscover, onOpenTimeline, onCreateDerivedTimeline }: Props) {
  const [targetNodeId, setTargetNodeId] = useState("");
  const [pathDirection, setPathDirection] = useState<TrailQuery["direction"]>("both");
  const [pathStrategy, setPathStrategy] = useState<PathStrategy>("shortest");
  const [discoverScore, setDiscoverScore] = useState("0.35");
  const [discoverLimit, setDiscoverLimit] = useState("250");
  const [leftTimelineId, setLeftTimelineId] = useState("");
  const [rightTimelineId, setRightTimelineId] = useState("");
  const [comparison, setComparison] = useState<TimelineComparisonData | null>(null);
  const [atlasOpen, setAtlasOpen] = useState(false);
  const nodeOptions = useMemo(() => snapshot.nodes.filter((node) => node.id !== selectedNodeId).map((node) => ({ value: node.id, label: `${node.title}${node.yearStart === null ? "" : ` · ${node.yearStart}`}` })), [snapshot.nodes, selectedNodeId]);
  const timelineOptions = useMemo(() => snapshot.timelines.map((timeline) => ({ value: timeline.id, label: timeline.title })), [snapshot.timelines]);
  const selectedRelation = settings.relationTypes[0] ?? "__all";
  const selectedStatus = settings.statuses?.[0] ?? "__all";
  const selectedProvenance = settings.provenance?.[0] ?? "__all";
  const theoreticalDiscoveryPairs = (snapshot.nodes.length * Math.max(0, snapshot.nodes.length - 1)) / 2;
  const [compareError, setCompareError] = useState("");
  const compare = async () => {
    setCompareError("");
    try {
      const [left, right] = canDiscover
        ? await backend.compareTimelines(leftTimelineId, rightTimelineId)
        : [resolveTimelineSnapshot(snapshot, leftTimelineId), resolveTimelineSnapshot(snapshot, rightTimelineId)];
      if (!left || !right) throw new Error("A selected timeline no longer exists.");
      setComparison({ left, right });
    } catch (error) {
      setCompareError(errorMessage(error));
    }
  };
  const createDerived = (seed: DerivedTimelineSeed) => {
    setComparison(null);
    onCreateDerivedTimeline(seed);
  };

  return <>
    <Panel className="epoch-explore-controls" padding="sm" title="Explore connections" description="Choose one task at a time. Filters and research tools stay available when you need them.">
      <div className="epoch-tool-sections">
        <details className="epoch-tool-section">
          <summary>Follow connections from a selected entry</summary>
          <div className="epoch-tool-section__body">
            {selectedNodeId ? <Inline gap={2}>
              <Button size="sm" leadingIcon={<GraphIcon />} onClick={() => onTrail("forward")}>Outgoing</Button>
              <Button size="sm" variant="secondary" onClick={() => onTrail("backward")}>Incoming</Button>
              <Button size="sm" variant="ghost" onClick={() => onTrail("both")}>Both directions</Button>
            </Inline> : <p className="epoch-muted">Select a node in the graph or timeline first.</p>}
          </div>
        </details>
        <details className="epoch-tool-section">
          <summary>Find a path between entries</summary>
          <div className="epoch-tool-section__body">
            <div className="epoch-path-controls">
              <Select label="Destination" placeholder="Choose an entry" value={targetNodeId} options={nodeOptions} onChange={(event) => setTargetNodeId(event.currentTarget.value)} />
              <Select label="Search direction" value={pathDirection} options={[{ value: "both", label: "Either direction" }, { value: "forward", label: "Outgoing" }, { value: "backward", label: "Incoming" }]} onChange={(event) => setPathDirection(event.currentTarget.value as TrailQuery["direction"])} />
              <Select label="Prefer" value={pathStrategy} options={[{ value: "shortest", label: "Fewest connections" }, { value: "strongest", label: "Highest combined confidence" }]} onChange={(event) => setPathStrategy(event.currentTarget.value as PathStrategy)} />
              <Button size="sm" disabled={!selectedNodeId || !targetNodeId} onClick={() => onPath(targetNodeId, pathDirection, pathStrategy)}>Find path</Button>
            </div>
            {!selectedNodeId ? <p className="epoch-muted">Select a starting entry in the timeline or graph first.</p> : null}
          </div>
        </details>
        <details className="epoch-tool-section">
          <summary>Compare or combine timelines</summary>
          <div className="epoch-tool-section__body">
            <div className="epoch-compare-controls">
              <Select label="First timeline" placeholder="Choose a timeline" value={leftTimelineId} options={timelineOptions} onChange={(event) => setLeftTimelineId(event.currentTarget.value)} />
              <Select label="Second timeline" placeholder="Choose another timeline" value={rightTimelineId} options={timelineOptions.filter((entry) => entry.value !== leftTimelineId)} onChange={(event) => setRightTimelineId(event.currentTarget.value)} />
              <Button size="sm" disabled={!leftTimelineId || !rightTimelineId || leftTimelineId === rightTimelineId} onClick={() => void compare()}>Compare / combine</Button>
              {compareError ? <p role="alert">{compareError}</p> : null}
              <Button size="sm" variant="ghost" disabled={!snapshot.timelines.length} onClick={() => setAtlasOpen(true)}>Timeline Atlas</Button>
            </div>
          </div>
        </details>
        <details className="epoch-tool-section">
          <summary>Find possible connections to review</summary>
          <div className="epoch-tool-section__body">
            <p className="epoch-muted">EPOCH proposes candidates, not facts. Nothing becomes a claim without your approval.</p>
            <div className="epoch-discovery-controls">
              <Input label="Minimum similarity (0–1)" type="number" min="0.05" max="1" step="0.05" value={discoverScore} onChange={(event) => setDiscoverScore(event.currentTarget.value)} />
              <Input label="Maximum suggestions" type="number" min="1" max="5000" value={discoverLimit} onChange={(event) => setDiscoverLimit(event.currentTarget.value)} />
              <Button size="sm" variant="secondary" disabled={!canDiscover || isDiscovering || snapshot.nodes.length < 2} loading={isDiscovering} leadingIcon={<RefreshIcon />} onClick={() => onDiscover(Math.max(0.05, Math.min(1, Number(discoverScore) || 0.35)), Math.max(1, Math.min(5000, Number(discoverLimit) || 250)))}>Discover suggestions</Button>
            </div>
            <p className="epoch-muted">Workspace size: {theoreticalDiscoveryPairs.toLocaleString()} possible node pairs. EPOCH uses indexed candidate generation for larger graphs.</p>
            {!canDiscover ? <p className="epoch-muted">Discovery requires the desktop workspace.</p> : null}
            <div role="status" aria-live="polite" aria-atomic="true">
              {isDiscovering ? <p>Discovering reviewable suggestions…</p> : lastDiscoveryReport ? <div data-epoch-discovery-report="">
                <strong>Last completed discovery run</strong>
                <dl>
                  <dt>Strategy</dt><dd>{lastDiscoveryReport.strategy}</dd>
                  <dt>Possible pairs</dt><dd>{lastDiscoveryReport.totalPossiblePairs.toLocaleString()}</dd>
                  <dt>Generated candidates</dt><dd>{lastDiscoveryReport.candidatePairsGenerated.toLocaleString()}</dd>
                  <dt>Pairs scanned</dt><dd>{lastDiscoveryReport.pairsScanned.toLocaleString()}</dd>
                  <dt>Candidate reduction</dt><dd>{lastDiscoveryReport.reductionPercent.toFixed(2)}%</dd>
                  <dt>Existing connections skipped</dt><dd>{lastDiscoveryReport.skippedExistingConnections.toLocaleString()}</dd>
                  <dt>High-frequency buckets skipped</dt><dd>{lastDiscoveryReport.skippedHighFrequencyBuckets.toLocaleString()}</dd>
                  <dt>Suggestions added</dt><dd>{lastDiscoveryReport.suggestionsAdded.toLocaleString()}</dd>
                </dl>
                <p className="epoch-muted">These values describe the completed run, not the current graph after later edits. Candidate reduction is not recall or correctness.</p>
              </div> : null}
            </div>
          </div>
        </details>
        <details className="epoch-tool-section">
          <summary>Relationship, evidence and traversal filters</summary>
          <div className="epoch-tool-section__body">
            <p className="epoch-muted">Apply these filters when following connections or finding paths. The defaults include all non-rejected claims.</p>
            <div className="epoch-explore-grid">
              <Select label="Relationship" value={selectedRelation} options={[{ value: "__all", label: "Any relationship" }, ...relationKinds.map((value) => ({ value, label: value.replaceAll("_", " ") }))]} onChange={(event) => onSettingsChange({ ...settings, relationTypes: event.currentTarget.value === "__all" ? [] : [event.currentTarget.value as RelationKind] })} />
              <Input label="Minimum claim confidence" type="number" min="0" max="1" step="0.05" value={settings.minConfidence} onChange={(event) => onSettingsChange({ ...settings, minConfidence: Math.max(0, Math.min(1, Number(event.currentTarget.value) || 0)) })} />
              <Input label="Maximum links in a trail" type="number" min="1" max="20" value={settings.maxDepth} onChange={(event) => onSettingsChange({ ...settings, maxDepth: Math.max(1, Math.min(20, Number(event.currentTarget.value) || 1)) })} />
            </div>
            <div className="epoch-trust-controls">
              <Select label="Claim status" value={selectedStatus} options={[{ value: "__all", label: "Any non-rejected status" }, ...claimStatuses.filter((value) => value !== "rejected").map((value) => ({ value, label: value }))]} onChange={(event) => onSettingsChange({ ...settings, statuses: event.currentTarget.value === "__all" ? [] : [event.currentTarget.value as ClaimStatus] })} />
              <Select label="Assertion source" value={selectedProvenance} options={[{ value: "__all", label: "Any source" }, ...provenanceKinds.map((value) => ({ value, label: value.replaceAll("_", " ") }))]} onChange={(event) => onSettingsChange({ ...settings, provenance: event.currentTarget.value === "__all" ? [] : [event.currentTarget.value as ProvenanceKind] })} />
            </div>
          </div>
        </details>
      </div>
    </Panel>
    {comparison ? <TimelineCompare snapshot={snapshot} comparison={comparison} onClose={() => setComparison(null)} onCreateDerived={createDerived} /> : null}
    {atlasOpen ? <TimelineAtlas snapshot={snapshot} onClose={() => setAtlasOpen(false)} onOpenTimeline={onOpenTimeline} /> : null}
  </>;
}
