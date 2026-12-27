import type { TimelineView, WorkspaceSnapshot } from "../src/domain";
export function resolveTimeline(dataset: Pick<WorkspaceSnapshot, "nodes" | "claims" | "timelines">, rootId: string): TimelineView;

export function chronologicalOrder(a: { id: string; title: string; yearStart?: number | null }, b: { id: string; title: string; yearStart?: number | null }): number;
