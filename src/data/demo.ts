import type { Claim, EpochNode, Timeline, TrailQuery, TrailResult, WorkspaceSnapshot } from "../domain";

const now = "2026-09-09T05:00:00.000Z";
const makeNode = (id: string, title: string, kind: EpochNode["kind"], yearStart: number | null, tags: string[], description: string): EpochNode => ({
  id, title, kind, description, yearStart, yearEnd: null, dateStart: null, dateEnd: null,
  temporalPrecision: yearStart === null ? "unknown" : "century", temporalCertainty: 0.6,
  aliases: [], tags, metadata: { demo: true }, createdAt: now, updatedAt: now,
});

export const demoNodes: EpochNode[] = [
  makeNode("demo-zero", "Zero as a number", "idea", 628, ["mathematics", "numbers", "zero"], "A demonstration node representing the development of zero as a number, with intentionally simplified dating."),
  makeNode("demo-positional", "Positional numeral systems", "idea", 700, ["mathematics", "numbers", "notation"], "Place-value notation makes a zero digit structurally powerful."),
  makeNode("demo-algebra", "Symbolic algebra", "idea", 1100, ["mathematics", "algebra", "notation"], "Symbolic operations turn numeric ideas into reusable rules."),
  makeNode("demo-binary", "Binary arithmetic", "idea", 1703, ["mathematics", "binary", "logic"], "Binary arithmetic provides a compact two-symbol number system."),
  makeNode("demo-boolean", "Boolean algebra", "idea", 1854, ["logic", "binary", "computation"], "Boolean algebra formalizes logical operations that later map naturally to digital circuits."),
  makeNode("demo-computing", "Digital computing", "technology", 1940, ["computation", "binary", "technology"], "Electronic digital computing combines many earlier mathematical and engineering trails."),
];

const makeClaim = (id: string, subjectId: string, relation: Claim["relation"], objectId: string, confidence: number, summary: string): Claim => ({
  id, subjectId, relation, objectId, confidence, summary, status: "hypothesis", provenance: "imported", evidence: [], metadata: { demo: true }, createdAt: now,
});

export const demoClaims: Claim[] = [
  makeClaim("demo-c1", "demo-zero", "enabled", "demo-positional", 0.82, "Illustrative connection: zero and positional notation reinforce one another."),
  makeClaim("demo-c2", "demo-positional", "contributed_to", "demo-algebra", 0.63, "Illustrative trail showing how notation supports symbolic mathematics."),
  makeClaim("demo-c3", "demo-algebra", "influenced", "demo-binary", 0.48, "Illustrative, not a claim of singular causation."),
  makeClaim("demo-c4", "demo-binary", "influenced", "demo-boolean", 0.74, "Illustrative relationship between binary representation and formal logic."),
  makeClaim("demo-c5", "demo-boolean", "enabled", "demo-computing", 0.88, "Illustrative trail into digital computation."),
];

export const demoTimeline: Timeline = {
  id: "demo-timeline-zero-computing", title: "Zero → Computing", description: "An intentionally simplified demonstration trail, not a historical authority.",
  nodeIds: demoNodes.map((node) => node.id), timelineIds: [], queryTags: ["mathematics", "computation"], featured: true, createdAt: now, updatedAt: now,
};

export const demoSnapshot: WorkspaceSnapshot = {
  nodes: demoNodes,
  claims: demoClaims,
  timelines: [demoTimeline],
  suggestions: [],
  stats: { nodeCount: demoNodes.length, claimCount: demoClaims.length, evidenceCount: 0, timelineCount: 1, pendingSuggestionCount: 0 },
};

export function demoTrail(query: TrailQuery): TrailResult {
  const included = new Set<string>([query.startNodeId]);
  let frontier = new Set<string>([query.startNodeId]);
  const depths = new Map<string, number>([[query.startNodeId, 0]]);
  const claims: Claim[] = [];
  for (let depth = 1; depth <= query.maxDepth && frontier.size; depth += 1) {
    const next = new Set<string>();
    for (const claim of demoClaims) {
      if (claim.confidence < query.minConfidence || (query.relationTypes.length && !query.relationTypes.includes(claim.relation))) continue;
      const forward = frontier.has(claim.subjectId) && query.direction !== "backward";
      const backward = frontier.has(claim.objectId) && query.direction !== "forward";
      if (!forward && !backward) continue;
      const target = forward ? claim.objectId : claim.subjectId;
      claims.push(claim);
      if (!included.has(target)) {
        included.add(target); next.add(target); depths.set(target, depth);
      }
    }
    frontier = next;
  }
  return {
    startNodeId: query.startNodeId,
    nodes: demoNodes.filter((node) => included.has(node.id)).map((node) => ({ node, depth: depths.get(node.id) ?? 0 })),
    claims: [...new Map(claims.map((claim) => [claim.id, claim])).values()],
  };
}
