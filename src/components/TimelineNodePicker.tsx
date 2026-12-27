import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { Button, Checkbox, Inline, Input } from "@nobodyworld/ui-react";
import type { EpochNode } from "../domain";

const pageSize = 100;

interface Props {
  nodes: EpochNode[];
  selected: string[];
  setSelected: Dispatch<SetStateAction<string[]>>;
}

export function TimelineNodePicker({ nodes, selected, setSelected }: Props) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term ? nodes.filter(node => node.title.toLowerCase().includes(term) || node.id.toLowerCase().includes(term)) : nodes;
  }, [nodes, query]);
  const lastPage = Math.max(0, Math.ceil(matches.length / pageSize) - 1);
  const current = Math.min(page, lastPage);
  const offset = current * pageSize;
  const selectedIds = new Set(selected);
  return <div className="epoch-check-list" role="group" aria-label="Direct entries">
    {nodes.length > pageSize && <Input label="Find timeline entries" placeholder="Search by title or ID" value={query}
      onChange={event => { setQuery(event.currentTarget.value); setPage(0); }} />}
    {matches.slice(offset, offset + pageSize).map(node => <Checkbox key={node.id} label={node.title}
      checked={selectedIds.has(node.id)}
      onCheckedChange={checked => setSelected(ids => checked ? [...new Set([...ids, node.id])] : ids.filter(id => id !== node.id))} />)}
    {matches.length === 0 && <p role="status">No matching entries.</p>}
    {lastPage > 0 && <Inline gap={2}>
      <Button size="sm" variant="ghost" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous entries</Button>
      <span role="status">{offset + 1}–{Math.min(offset + pageSize, matches.length)} of {matches.length}</span>
      <Button size="sm" variant="ghost" disabled={current === lastPage} onClick={() => setPage(current + 1)}>Next entries</Button>
    </Inline>}
  </div>;
}
