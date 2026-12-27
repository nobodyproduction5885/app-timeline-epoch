import { countLabel } from "../lib/countLabel";
import { useState } from "react";
import type { Claim, EpochNode } from "../domain";

interface Props {
  nodes: EpochNode[];
  claims: Claim[];
  selectedNodeId: string | null;
  title: string;
  query: string;
  onSelectNode: (id: string) => void;
  onAddEvent: () => void;
  onNewTimeline: () => void;
}

function when(node: EpochNode): string {
  if (node.dateStart) return node.dateStart;
  if (node.yearStart === null) return "Date unknown";
  const start = node.yearStart < 0 ? `${Math.abs(node.yearStart)} BCE` : String(node.yearStart);
  if (node.yearEnd === null || node.yearEnd === node.yearStart) return start;
  const end = node.yearEnd < 0 ? `${Math.abs(node.yearEnd)} BCE` : String(node.yearEnd);
  return `${start} – ${end}`;
}

export function Chronology({ nodes, claims, selectedNodeId, title, query, onSelectNode, onAddEvent, onNewTimeline }: Props) {
  const [limit, setLimit] = useState(100);
  const text = query.trim().toLocaleLowerCase();
  const shown = nodes
    .filter((node) => !text || [node.title, node.description, ...node.aliases, ...node.tags].join(" ").toLocaleLowerCase().includes(text))
    .slice()
    .sort((a, b) => (a.yearStart ?? Number.POSITIVE_INFINITY) - (b.yearStart ?? Number.POSITIVE_INFINITY) || a.title.localeCompare(b.title));
  const countByNode = new Map<string, number>();
  for (const claim of claims) {
    if (claim.status === "rejected") continue;
    countByNode.set(claim.subjectId, (countByNode.get(claim.subjectId) ?? 0) + 1);
    countByNode.set(claim.objectId, (countByNode.get(claim.objectId) ?? 0) + 1);
  }
  return <section className="epoch-chronology" aria-label="Chronological timeline">
    <header className="epoch-chronology__header"><div><span className="epoch-eyebrow">TIMELINE</span><h1>{title}</h1><p>{countLabel(shown.length, "entry", "entries")} in chronological order. Select any entry to view its connections and evidence.</p></div><div className="epoch-chronology__actions"><button type="button" className="epoch-link-action" onClick={onAddEvent}>+ Add event</button><button type="button" className="epoch-link-action" onClick={onNewTimeline}>+ New timeline</button></div></header>
    {shown.length ? <ol className="epoch-event-list">{shown.slice(0, limit).map((node) => <li key={node.id}>
      <button type="button" className={`epoch-event-card ${selectedNodeId === node.id ? "is-selected" : ""}`} aria-pressed={selectedNodeId === node.id} onClick={() => onSelectNode(node.id)}>
        <span className="epoch-event-card__date">{when(node)}</span>
        <span className="epoch-event-card__body"><strong>{node.title}</strong><span>{node.description || "No description added yet."}</span><small>{node.kind.replaceAll("_", " ")}{node.tags.length ? ` · ${node.tags.slice(0, 3).join(", ")}` : ""}{(countByNode.get(node.id) ?? 0) ? ` · ${countLabel(countByNode.get(node.id) ?? 0, "connection")}` : ""}</small></span>
        <span className="epoch-event-card__arrow" aria-hidden="true">→</span>
      </button>
    </li>)}{shown.length > limit ? <li className="epoch-event-more"><button className="epoch-link-action" type="button" onClick={() => setLimit((current) => current + 100)}>Show 100 more entries ({shown.length - limit} remaining)</button></li> : null}</ol> : <div className="epoch-chronology__empty"><h2>No matching entries</h2><p>{text ? "Try a different search, or return to the whole timeline." : "This timeline has no entries yet."}</p><button className="epoch-link-action" type="button" onClick={onAddEvent}>Add an event</button></div>}
  </section>;
}
