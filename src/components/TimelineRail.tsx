import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Badge, Button, Panel, Stack } from "@nobodyworld/ui-react";
import { DeleteIcon, EditIcon, GraphIcon, HistoryIcon } from "@nobodyworld/ui-icons";
import type { ConnectionSuggestion, EpochNode, Timeline, WorkspaceSnapshot } from "../domain";

interface Props {
  snapshot: WorkspaceSnapshot;
  activeTimelineId: string | null;
  query: string;
  editable: boolean;
  onSelectTimeline: (timelineId: string | null) => void;
  onSelectNode: (nodeId: string) => void;
  onSelectSuggestion: (suggestion: ConnectionSuggestion) => void;
  onEditTimeline: (timelineId: string) => void;
  onDeleteTimeline: (timelineId: string) => void;
  showConnections?: boolean;
}

const suggestionsPerPage = 24;

function searchable(node: EpochNode): string { return [node.title, node.description, ...node.aliases, ...node.tags].join(" ").toLowerCase(); }

function TimelineEntry({ timeline, depth, active, editable, expanded, hasChildren, onToggle, onSelect, onEdit, onDelete }: {
  timeline: Timeline;
  depth: number;
  active: boolean;
  editable: boolean;
  expanded: boolean;
  hasChildren: boolean;
  onToggle: () => void;
  onSelect: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return <div className="epoch-timeline-entry" style={{ "--epoch-depth": Math.min(depth, 2) } as CSSProperties}>
    <div className="epoch-timeline-entry__line">
      {hasChildren ? <button className="epoch-tree-toggle" type="button"
        aria-label={`${expanded ? "Collapse" : "Expand"} child timelines of ${timeline.title}`}
        aria-expanded={expanded} onClick={onToggle}
        title={expanded ? "Collapse child timelines" : "Expand child timelines"}>
        <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
      </button> : <span className="epoch-tree-icon" aria-hidden="true"><HistoryIcon /></span>}
      <button className={`epoch-rail-item ${active ? "is-active" : ""}`}
        type="button" onClick={onSelect} title={timeline.title} aria-current={active ? "page" : undefined}>
        <span className="epoch-rail-item__text">
          <strong>{timeline.title}</strong>
          <small>{timeline.nodeIds.length} {hasChildren || timeline.queryTags.length > 0 ? "direct " : ""}{timeline.nodeIds.length === 1 ? "entry" : "entries"}
            {timeline.timelineIds.length ? ` · ${timeline.timelineIds.length} nested` : ""}
            {timeline.queryTags.length > 0 ? " · " + timeline.queryTags.length + (timeline.queryTags.length === 1 ? " tag rule" : " tag rules") : ""}
          </small>
        </span>
      </button>
    </div>
    {active && editable ? <div className="epoch-timeline-entry__actions">
      <Button size="sm" variant="ghost" leadingIcon={<EditIcon />} onClick={onEdit}>Edit timeline</Button>
      <Button size="sm" variant="ghost" leadingIcon={<DeleteIcon />} onClick={onDelete}>Delete</Button>
    </div> : null}
  </div>;
}

export function TimelineRail({ snapshot, activeTimelineId, query, editable, onSelectTimeline, onSelectNode, onSelectSuggestion, onEditTimeline, onDeleteTimeline, showConnections = false }: Props) {
  const [expandedById, setExpandedById] = useState<Record<string, boolean>>({});
  const normalized = query.trim().toLowerCase();
  const searchResults = normalized ? snapshot.nodes.filter((node) => searchable(node).includes(normalized)).slice(0, 30) : [];
  const [suggestionPage, setSuggestionPage] = useState(0);
  const pending = useMemo(() => snapshot.suggestions.filter((suggestion) => suggestion.state === "pending"), [snapshot.suggestions]);
  const rail = useRef<HTMLDivElement>(null);
  const lastReview = useRef<{ id: string; index: number } | null>(null);
  const lastPage = Math.max(0, Math.ceil(pending.length / suggestionsPerPage) - 1);
  const currentPage = Math.min(suggestionPage, lastPage);
  const start = currentPage * suggestionsPerPage;
  const visible = pending.slice(start, start + suggestionsPerPage);
  useEffect(() => {
    const prior = lastReview.current;
    if (!prior || pending.some(item => item.id === prior.id)) return;
    lastReview.current = null;
    const choices = rail.current?.querySelectorAll<HTMLButtonElement>("button.epoch-suggestion");
    const next = choices?.[Math.min(prior.index, choices.length - 1)];
    (next ?? rail.current?.querySelector<HTMLButtonElement>("button"))?.focus();
  }, [pending]);
  const nodeById = useMemo(() => new Map(snapshot.nodes.map((node) => [node.id, node])), [snapshot.nodes]);
  const timelineById = new Map(snapshot.timelines.map((timeline) => [timeline.id, timeline]));
  const referenced = new Set(snapshot.timelines.flatMap((timeline) => timeline.timelineIds));
  const roots = snapshot.timelines.filter((timeline) => !referenced.has(timeline.id));
  const startingTimelines = roots.length ? roots : snapshot.timelines;

  const renderTimeline = (timeline: Timeline, depth: number, path: Set<string>): ReactNode => {
    if (path.has(timeline.id)) return <div key={`${timeline.id}-cycle-${depth}`} className="epoch-cycle-note">Cycle reference: {timeline.title}</div>;
    const nextPath = new Set(path);
    nextPath.add(timeline.id);
    const children = timeline.timelineIds
      .map((childId) => timelineById.get(childId))
      .filter((entry): entry is Timeline => Boolean(entry));
    // Open root branches for orientation; allow deeply nested branches to expand on demand.
    const expanded = expandedById[timeline.id] ?? depth === 0;
    return <div key={`${timeline.id}-${[...path].join(":")}`} className="epoch-tree-branch">
      <TimelineEntry timeline={timeline} depth={depth} active={activeTimelineId === timeline.id}
        editable={editable} hasChildren={children.length > 0} expanded={expanded}
        onToggle={() => setExpandedById((current) => ({ ...current, [timeline.id]: !expanded }))}
        onSelect={() => onSelectTimeline(timeline.id)}
        onEdit={() => onEditTimeline(timeline.id)} onDelete={() => onDeleteTimeline(timeline.id)} />
      {expanded && children.length ? <div className="epoch-tree-children">
        {children.map((child) => renderTimeline(child, depth + 1, nextPath))}
      </div> : null}
    </div>;
  };

  return <div className="epoch-rail" ref={rail}>
    <Panel title="Timelines" description={editable ? "Choose a timeline to explore its entries." : "Browse the example timelines in read-only mode."} padding="sm"><Stack gap={2}>
      <Button variant={activeTimelineId === null ? "primary" : "ghost"} size="sm" onClick={() => onSelectTimeline(null)} leadingIcon={<GraphIcon />}>All entries</Button>
      <div className="epoch-timeline-tree">{startingTimelines.map((timeline) => renderTimeline(timeline, 0, new Set()))}</div>
    </Stack></Panel>

    {normalized ? <Panel title={`Search · ${searchResults.length}`} padding="sm"><div className="epoch-rail-list">{searchResults.map((node) => <button key={node.id} className="epoch-search-result" type="button" onClick={() => onSelectNode(node.id)}><strong>{node.title}</strong><span>{node.kind} · {node.yearStart ?? "undated"}</span></button>)}{!searchResults.length ? <p className="epoch-muted">No matching nodes.</p> : null}</div></Panel> : null}

    {pending.length ? <Panel title="Connections to review" description={showConnections ? "Review these suggestions before accepting them as claims." : "These are suggestions, not facts."} padding="sm" actions={<Badge variant={pending.length ? "warning" : "neutral"}>{pending.length}</Badge>}><div className="epoch-rail-list">
      {visible.map((suggestion, index) => <button key={suggestion.id} className="epoch-suggestion" type="button" onClick={() => { lastReview.current = { id: suggestion.id, index }; onSelectSuggestion(suggestion); }}><span>{nodeById.get(suggestion.subjectId)?.title ?? suggestion.subjectId}</span><strong>{suggestion.relation.replaceAll("_", " ")}</strong><span>{nodeById.get(suggestion.objectId)?.title ?? suggestion.objectId}</span><small>Similarity {suggestion.score.toFixed(2)}</small></button>)}
      {lastPage > 0 ? <div role="group" aria-label="Suggestion pages">
        <Button size="sm" variant="ghost" disabled={currentPage === 0} onClick={() => setSuggestionPage(currentPage - 1)}>Previous suggestions</Button>
        <span aria-live="polite">{start + 1}–{start + visible.length} of {pending.length}</span>
        <Button size="sm" variant="ghost" disabled={currentPage === lastPage} onClick={() => setSuggestionPage(currentPage + 1)}>Next suggestions</Button>
      </div> : null}
    </div></Panel> : null}
  </div>;
}
