import type { Claim, Timeline, WorkspaceSnapshot } from "../domain";
import { resolveTimelineSnapshot } from "./timelineResolver";

export interface TimelineNetworkLink {
  otherTimelineId: string;
  contains: boolean;
  containedBy: boolean;
  sharedNodeIds: string[];
  bridgeClaimIds: string[];
}

export interface TimelineNetworkEntry {
  timeline: Timeline;
  resolvedNodeIds: string[];
  resolvedClaimIds: string[];
  links: TimelineNetworkLink[];
}

function crossClaims(claims: Claim[], leftOnly: Set<string>, rightOnly: Set<string>): string[] {
  return claims.filter((claim) =>
    claim.status !== "rejected" && (
      (leftOnly.has(claim.subjectId) && rightOnly.has(claim.objectId)) ||
      (rightOnly.has(claim.subjectId) && leftOnly.has(claim.objectId))
    ),
  ).map((claim) => claim.id);
}

export function buildTimelineNetwork(snapshot: WorkspaceSnapshot): TimelineNetworkEntry[] {
  const resolved = new Map(snapshot.timelines.map((timeline) => [timeline.id, resolveTimelineSnapshot(snapshot, timeline.id)]));
  const entryById = new Map<string, TimelineNetworkEntry>();

  for (const timeline of snapshot.timelines) {
    const view = resolved.get(timeline.id);
    entryById.set(timeline.id, {
      timeline,
      resolvedNodeIds: view?.nodes.map((node) => node.id) ?? [],
      resolvedClaimIds: view?.claims.map((claim) => claim.id) ?? [],
      links: [],
    });
  }

  const ensureLink = (leftId: string, rightId: string): [TimelineNetworkLink, TimelineNetworkLink] => {
    const left = entryById.get(leftId)!;
    const right = entryById.get(rightId)!;
    let leftLink = left.links.find((link) => link.otherTimelineId === rightId);
    if (!leftLink) {
      leftLink = { otherTimelineId: rightId, contains: false, containedBy: false, sharedNodeIds: [], bridgeClaimIds: [] };
      left.links.push(leftLink);
    }
    let rightLink = right.links.find((link) => link.otherTimelineId === leftId);
    if (!rightLink) {
      rightLink = { otherTimelineId: leftId, contains: false, containedBy: false, sharedNodeIds: [], bridgeClaimIds: [] };
      right.links.push(rightLink);
    }
    return [leftLink, rightLink];
  };

  for (const parent of snapshot.timelines) {
    for (const childId of parent.timelineIds) {
      if (!entryById.has(childId)) continue;
      const [parentLink, childLink] = ensureLink(parent.id, childId);
      parentLink.contains = true;
      childLink.containedBy = true;
    }
  }

  for (let leftIndex = 0; leftIndex < snapshot.timelines.length; leftIndex += 1) {
    const leftTimeline = snapshot.timelines[leftIndex];
    if (!leftTimeline) continue;
    const leftNodes = new Set(entryById.get(leftTimeline.id)?.resolvedNodeIds ?? []);
    for (let rightIndex = leftIndex + 1; rightIndex < snapshot.timelines.length; rightIndex += 1) {
      const rightTimeline = snapshot.timelines[rightIndex];
      if (!rightTimeline) continue;
      const rightNodes = new Set(entryById.get(rightTimeline.id)?.resolvedNodeIds ?? []);
      const shared = [...leftNodes].filter((nodeId) => rightNodes.has(nodeId));
      const leftOnly = new Set([...leftNodes].filter((nodeId) => !rightNodes.has(nodeId)));
      const rightOnly = new Set([...rightNodes].filter((nodeId) => !leftNodes.has(nodeId)));
      const bridges = crossClaims(snapshot.claims, leftOnly, rightOnly);
      if (!shared.length && !bridges.length) continue;
      const [leftLink, rightLink] = ensureLink(leftTimeline.id, rightTimeline.id);
      leftLink.sharedNodeIds = shared;
      rightLink.sharedNodeIds = shared;
      leftLink.bridgeClaimIds = bridges;
      rightLink.bridgeClaimIds = bridges;
    }
  }

  for (const entry of entryById.values()) {
    entry.links.sort((left, right) => {
      const leftStrength = Number(left.contains || left.containedBy) * 10000 + left.sharedNodeIds.length * 100 + left.bridgeClaimIds.length;
      const rightStrength = Number(right.contains || right.containedBy) * 10000 + right.sharedNodeIds.length * 100 + right.bridgeClaimIds.length;
      return rightStrength - leftStrength || left.otherTimelineId.localeCompare(right.otherTimelineId);
    });
  }

  return [...entryById.values()].sort((left, right) => Number(right.timeline.featured) - Number(left.timeline.featured) || left.timeline.title.localeCompare(right.timeline.title));
}
