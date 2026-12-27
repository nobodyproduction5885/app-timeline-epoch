import { useEffect, useMemo, useRef, useState } from "react";
import type { Claim, EpochNode, TimelineView, TrailResult, WorkspaceSnapshot } from "../domain";
import { claimPath, layoutGraph, orderGraphNodes, wrapGraphTitle } from "../lib/graphLayout.mjs";
import { TrailNavigator } from "./TrailNavigator";

const PAGE_SIZE = 120;

interface Props {
  snapshot: WorkspaceSnapshot;
  trail: TrailResult | null;
  timelineView: TimelineView | null;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

function temporalLabel(node: EpochNode): string {
  if (node.dateStart) return node.dateStart;
  if (node.yearStart === null) return "Undated";
  const start = node.yearStart < 0 ? `${Math.abs(node.yearStart)} BCE` : `${node.yearStart}`;
  if (node.yearEnd === null || node.yearEnd === node.yearStart) return start;
  const end = node.yearEnd < 0 ? `${Math.abs(node.yearEnd)} BCE` : `${node.yearEnd}`;
  return `${start}–${end}`;
}

export function TrailCanvas({ snapshot, trail, timelineView, selectedNodeId, onSelectNode }: Props) {
  const [zoom, setZoom] = useState<"fit" | "normal" | "detail">("fit");
  const [viewport, setViewport] = useState({ width: 800, height: 560 });
  const scrollRef = useRef<HTMLDivElement>(null);

  const hasEntries = Boolean(trail ? trail.nodes.length : timelineView ? timelineView.nodes.length : snapshot.nodes.length);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const update = () => {
      const width = Math.round(element.clientWidth);
      const height = Math.round(element.clientHeight);
      if (!width || !height) return;
      setViewport((current) => current.width === width && current.height === height
        ? current
        : { width, height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasEntries]);

  const view = useMemo(() => {
    if (trail) return { nodes: trail.nodes.map((entry) => entry.node), claims: trail.claims };
    if (timelineView) return { nodes: timelineView.nodes, claims: timelineView.claims };
    return { nodes: snapshot.nodes, claims: snapshot.claims };
  }, [snapshot, timelineView, trail]);
  const ordered = useMemo(() => orderGraphNodes(trail
    ? trail.nodes.map(({ node, depth }) => ({ ...node, depth }))
    : view.nodes), [trail, view.nodes]);
  const scope = trail ? "trail:" + trail.startNodeId : timelineView?.rootTimelineId ?? "workspace";
  const [pageChoice, setPageChoice] = useState({ scope: "", selection: selectedNodeId, index: 0 });
  const lastPage = Math.max(0, Math.ceil(ordered.length / PAGE_SIZE) - 1);
  const selectedIndex = useMemo(() => ordered.findIndex(node => node.id === selectedNodeId), [ordered, selectedNodeId]);
  const index = pageChoice.scope === scope && pageChoice.selection === selectedNodeId
    ? Math.min(pageChoice.index, lastPage) : Math.floor(Math.max(0, selectedIndex) / PAGE_SIZE);
  const offset = index * PAGE_SIZE;
  const pageNodes = useMemo(() => ordered.slice(offset, offset + PAGE_SIZE), [ordered, offset]);
  const nodeIds = useMemo(() => new Set(pageNodes.map(node => node.id)), [pageNodes]);
  const visibleClaims: Claim[] = useMemo(
    () => view.claims.filter(claim => nodeIds.has(claim.subjectId) && nodeIds.has(claim.objectId)),
    [view.claims, nodeIds],
  );
  const layout = useMemo(
    () => layoutGraph(pageNodes, viewport.width, viewport.height),
    [pageNodes, viewport.width, viewport.height],
  );
  const turnPage = (next: number) => {
    setPageChoice({ scope, selection: selectedNodeId, index: next });
    scrollRef.current?.scrollTo(0, 0);
  };
  const scale = zoom === "detail" ? 1.5 : zoom === "normal" ? 1.25 : 1;

  if (!view.nodes.length) return <div className="epoch-canvas-empty"><strong>No entries to display.</strong><span>Choose All entries or add an event to this timeline.</span></div>;

  return <div className="epoch-canvas-shell">
    {trail ? <TrailNavigator trail={trail} selectedNodeId={selectedNodeId} onSelectNode={onSelectNode} /> : null}
    <div className="epoch-graph-viewport-bar">
      {lastPage > 0 ? <div role="group" aria-label="Graph pages">
        <button type="button" disabled={index === 0} onClick={() => turnPage(index - 1)}>Previous entries</button>
        <span aria-live="polite">{offset + 1}–{offset + pageNodes.length} of {ordered.length} entries · {visibleClaims.length} connections within this page</span>
        <button type="button" disabled={index === lastPage} onClick={() => turnPage(index + 1)}>Next entries</button>
      </div> : <span>{view.nodes.length} {view.nodes.length === 1 ? "entry" : "entries"} · {visibleClaims.length} recorded {visibleClaims.length === 1 ? "connection" : "connections"} · chronological rows</span>}
      <div role="group" aria-label="Graph zoom">
        <button type="button" aria-pressed={zoom === "fit"} onClick={() => setZoom("fit")}>Fit</button>
        <button type="button" aria-pressed={zoom === "normal"} onClick={() => setZoom("normal")}>125%</button>
        <button type="button" aria-pressed={zoom === "detail"} onClick={() => setZoom("detail")}>150%</button>
      </div>
    </div>
    <div ref={scrollRef} className="epoch-canvas-scroll" aria-label="Temporal graph canvas">
      <svg
        className="epoch-canvas"
        style={{ width: `${layout.width * scale}px`, height: `${layout.height * scale}px` }}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        role="group"
        aria-label={`Temporal graph with ${pageNodes.length} nodes and ${visibleClaims.length} visible claims`}
        data-epoch-layout-columns={layout.columns}
        data-epoch-visible-claims={visibleClaims.length}
      >
        <defs>
          <filter id="epoch-graph-label-backdrop" x="-3%" y="-8%" width="106%" height="116%">
            <feFlood floodColor="var(--epoch-bg)" />
            <feMerge><feMergeNode /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <marker id="epoch-arrow" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="8" markerHeight="8" orient="auto">
            <path d="M 1 1 L 11 6 L 1 11 z" fill="#a9baff" />
          </marker>
        </defs>
        <g className="epoch-edges">
          {visibleClaims.map((claim) => {
            const from = layout.positions.get(claim.subjectId);
            const to = layout.positions.get(claim.objectId);
            if (!from || !to) return null;
            const path = claimPath(from, to, layout.width / layout.columns);
            if (!path) return null;
            const confidence = Math.max(0, Math.min(1, claim.confidence));
            return <path key={claim.id} d={path} data-status={claim.status} data-provenance={claim.provenance}
              style={{ opacity: 0.56 + confidence * 0.36 }} markerEnd="url(#epoch-arrow)">
              <title>{claim.relation.replaceAll("_", " ")} · {claim.status} · {Math.round(confidence * 100)}% · {claim.summary}</title>
            </path>;
          })}
        </g>
        <g className="epoch-nodes">
          {pageNodes.map((node) => {
            const point = layout.positions.get(node.id);
            if (!point) return null;
            const selected = node.id === selectedNodeId;
            const lines = wrapGraphTitle(node.title);
            return <g key={node.id} className={`epoch-node ${selected ? "is-selected" : ""}`}
              data-kind={node.kind} transform={`translate(${point.x} ${point.y})`}
              role="button" tabIndex={0} aria-pressed={selected} aria-label={`${node.title}, ${temporalLabel(node)}`}
              onClick={() => onSelectNode(node.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelectNode(node.id);
                }
              }}>
              <title>{node.title} · {temporalLabel(node)}</title>
              <circle r={selected ? 21 : 18} />
              <circle className="epoch-node__halo" r={selected ? 36 : 29} />
              <text filter="url(#epoch-graph-label-backdrop)" className="epoch-node__title" x={0} y={lines.length === 1 ? -43 : -58} textAnchor="middle">
                {lines.map((line, index) => <tspan key={index} x="0" dy={index === 0 ? 0 : 18}>{line}</tspan>)}
              </text>
              <text className="epoch-node__date" x={0} y={45} textAnchor="middle">{temporalLabel(node)}</text>
            </g>;
          })}
        </g>
      </svg>
    </div>
  </div>;
}
