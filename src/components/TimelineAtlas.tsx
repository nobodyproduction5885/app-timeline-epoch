import { EpochDialog } from "./EpochDialog";
import { useMemo, useState } from "react";
import { CloseIcon, GraphIcon } from "@nobodyworld/ui-icons";
import { Badge, Button, Inline, Panel, Stack } from "@nobodyworld/ui-react";
import type { WorkspaceSnapshot } from "../domain";
import { buildTimelineNetwork } from "../lib/timelineNetwork";

interface Props {
  snapshot: WorkspaceSnapshot;
  onClose: () => void;
  onOpenTimeline: (timelineId: string) => void;
}

export function TimelineAtlas({ snapshot, onClose, onOpenTimeline }: Props) {
  const { network, error } = useMemo(() => {
    try { return { network: buildTimelineNetwork(snapshot), error: "" }; }
    catch (cause) { return { network: [], error: cause instanceof Error ? cause.message : String(cause) }; }
  }, [snapshot]);
  const [selectedId, setSelectedId] = useState(network[0]?.timeline.id ?? "");
  const selected = network.find((entry) => entry.timeline.id === selectedId) ?? network[0] ?? null;
  const timelineById = new Map(snapshot.timelines.map((timeline) => [timeline.id, timeline]));
  const nodeById = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const claimById = new Map(snapshot.claims.map((claim) => [claim.id, claim]));

  return <EpochDialog className="epoch-composer" onCancel={onClose} label="Timeline Atlas">
    <Panel className="epoch-atlas" title="Timeline Atlas" description="A graph above the graph: recursive containment, shared nodes, and claims that bridge distinct timelines." padding="sm" actions={<Button variant="ghost" size="sm" leadingIcon={<CloseIcon />} onClick={onClose}>Close</Button>}>
      {error ? <p role="alert">{error}</p> : !selected ? <p className="epoch-muted">Create or import a timeline to build the atlas.</p> : <div className="epoch-atlas-layout">
        <div className="epoch-atlas-list">
          {network.map((entry) => <button key={entry.timeline.id} type="button" className={`epoch-atlas-timeline ${entry.timeline.id === selected.timeline.id ? "is-active" : ""}`} onClick={() => setSelectedId(entry.timeline.id)}>
            <strong>{entry.timeline.title}</strong>
            <span>{entry.resolvedNodeIds.length} nodes · {entry.links.length} connected timelines</span>
            <Inline gap={1}>{entry.timeline.featured ? <Badge variant="info">featured</Badge> : null}{entry.timeline.timelineIds.length ? <Badge>{entry.timeline.timelineIds.length} nested</Badge> : null}</Inline>
          </button>)}
        </div>

        <div className="epoch-atlas-detail">
          <Panel title={selected.timeline.title} description={selected.timeline.description || "No description."} padding="sm" actions={<Button size="sm" leadingIcon={<GraphIcon />} onClick={() => { onOpenTimeline(selected.timeline.id); onClose(); }}>Open timeline</Button>}>
            <Stack gap={3}>
              <Inline gap={1}><Badge>{selected.resolvedNodeIds.length} resolved nodes</Badge><Badge>{selected.resolvedClaimIds.length} internal claims</Badge><Badge>{selected.links.length} timeline links</Badge></Inline>
              {selected.timeline.queryTags.length ? <div><strong className="epoch-small">Dynamic tags</strong><Inline gap={1}>{selected.timeline.queryTags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</Inline></div> : null}
            </Stack>
          </Panel>

          <div className="epoch-atlas-links">
            {selected.links.map((link) => {
              const other = timelineById.get(link.otherTimelineId);
              const sharedNames = link.sharedNodeIds.slice(0, 5).map((nodeId) => nodeById.get(nodeId)?.title ?? nodeId);
              const bridgeClaims = link.bridgeClaimIds.slice(0, 3).map((claimId) => claimById.get(claimId)).filter(Boolean);
              return <article key={link.otherTimelineId} className="epoch-atlas-link">
                <div className="epoch-atlas-link__top"><div><strong>{other?.title ?? link.otherTimelineId}</strong><small>{other?.description ?? "Connected timeline"}</small></div><Button size="sm" variant="ghost" onClick={() => { onOpenTimeline(link.otherTimelineId); onClose(); }}>Open</Button></div>
                <Inline gap={1}>{link.contains ? <Badge variant="info">contains</Badge> : null}{link.containedBy ? <Badge variant="info">inside this</Badge> : null}{link.sharedNodeIds.length ? <Badge variant="success">{link.sharedNodeIds.length} shared nodes</Badge> : null}{link.bridgeClaimIds.length ? <Badge variant="warning">{link.bridgeClaimIds.length} bridge claims</Badge> : null}</Inline>
                {sharedNames.length ? <p><strong>Shared:</strong> {sharedNames.join(", ")}{link.sharedNodeIds.length > sharedNames.length ? ` +${link.sharedNodeIds.length - sharedNames.length}` : ""}</p> : null}
                {bridgeClaims.length ? <div className="epoch-atlas-bridges"><strong>Cross-timeline claims</strong>{bridgeClaims.map((claim) => claim ? <span key={claim.id}>{nodeById.get(claim.subjectId)?.title ?? claim.subjectId} → {claim.relation.replaceAll("_", " ")} → {nodeById.get(claim.objectId)?.title ?? claim.objectId}</span> : null)}</div> : null}
              </article>;
            })}
            {!selected.links.length ? <p className="epoch-muted">This timeline has no nesting, node overlap, or cross-timeline claim bridges yet.</p> : null}
          </div>
        </div>
      </div>}
    </Panel>
  </EpochDialog>;
}
