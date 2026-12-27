import { Badge, Button, Inline, Panel } from "@nobodyworld/ui-react";
import { ChevronRightIcon } from "@nobodyworld/ui-icons";
import type { Claim, EpochNode, TrailResult } from "../domain";

interface Props {
  trail: TrailResult;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

interface TrailBranch {
  claim: Claim;
  otherId: string;
  direction: "forward" | "backward";
}

function confidenceVariant(claim: Claim): "neutral" | "info" | "success" | "warning" {
  if (claim.status === "established") return "success";
  if (claim.status === "supported") return "info";
  if (claim.status === "disputed") return "warning";
  return "neutral";
}

function temporalLabel(node: EpochNode): string {
  if (node.dateStart) return node.dateStart;
  if (node.yearStart === null) return "Undated";
  return node.yearStart < 0 ? `${Math.abs(node.yearStart)} BCE` : `${node.yearStart}`;
}

export function TrailNavigator({ trail, selectedNodeId, onSelectNode }: Props) {
  const trailIds = new Set(trail.nodes.map((entry) => entry.node.id));
  const currentId = selectedNodeId && trailIds.has(selectedNodeId) ? selectedNodeId : trail.startNodeId;
  const current = trail.nodes.find((entry) => entry.node.id === currentId)?.node;
  if (!current) return null;
  const nodeById = new Map(trail.nodes.map((entry) => [entry.node.id, entry.node]));
  const branches = trail.claims.flatMap<TrailBranch>((claim) => {
    if (claim.subjectId === currentId && trailIds.has(claim.objectId)) return [{ claim, otherId: claim.objectId, direction: "forward" }];
    if (claim.objectId === currentId && trailIds.has(claim.subjectId)) return [{ claim, otherId: claim.subjectId, direction: "backward" }];
    return [];
  }).sort((a, b) => b.claim.confidence - a.claim.confidence);
  const depth = trail.nodes.find((entry) => entry.node.id === currentId)?.depth ?? 0;

  return <Panel className="epoch-trail-reader" padding="sm" title={current.title} description={`${temporalLabel(current)} · depth ${depth}`}>
    <div className="epoch-trail-reader__body">
      <div className="epoch-trail-reader__current">
        <Inline gap={1}><Badge>{current.kind}</Badge>{current.tags.slice(0, 4).map((tag) => <Badge key={tag} variant="neutral">{tag}</Badge>)}</Inline>
        <p>{current.description || "No description yet."}</p>
      </div>
      <div className="epoch-trail-reader__branches" aria-label="Available trail branches">
        {branches.slice(0, 12).map(({ claim, otherId, direction }) => {
          const other = nodeById.get(otherId);
          if (!other) return null;
          return <Button key={`${claim.id}:${otherId}`} className="epoch-trail-branch" size="sm" variant="ghost" onClick={() => onSelectNode(otherId)} trailingIcon={<ChevronRightIcon />}>
            <span className="epoch-trail-branch__direction">{direction === "forward" ? "→" : "←"}</span>
            <span className="epoch-trail-branch__text"><strong>{claim.relation.replaceAll("_", " ")}</strong><span>{other.title}</span></span>
            <Badge variant={confidenceVariant(claim)}>{claim.status} · {Math.round(claim.confidence * 100)}%</Badge>
          </Button>;
        })}
        {!branches.length ? <span className="epoch-muted">This is an endpoint under the current trail filters.</span> : null}
      </div>
    </div>
  </Panel>;
}
