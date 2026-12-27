// Match Rust string ordering (Unicode scalar values) independently of system locale.
function ordinal(left, right) {
  if (left === right) return 0;
  let offset = 0;
  while (offset < left.length && offset < right.length) {
    const a = left.codePointAt(offset);
    const b = right.codePointAt(offset);
    if (a !== b) return a - b;
    offset += a > 0xffff ? 2 : 1;
  }
  return left.length - right.length;
}

function byTitle(a, b) {
  return ordinal(a.title, b.title) || ordinal(a.id, b.id);
}

export function chronologicalOrder(a, b) {
  return (a.yearStart ?? Infinity) - (b.yearStart ?? Infinity) || byTitle(a, b);
}

export function resolveTimeline(dataset, rootId) {
  const timelineById = new Map(dataset.timelines.map((timeline) => [timeline.id, timeline]));
  const nodeById = new Map(dataset.nodes.map((node) => [node.id, node]));
  if (!timelineById.has(rootId)) throw new Error(`Timeline '${rootId}' does not exist`);

  const pending = [rootId];
  const visited = new Set();
  const selectedTimelines = [];
  const selectedNodeIds = new Set();
  const memberships = new Map();

  const member = (nodeId) => {
    const prior = memberships.get(nodeId);
    if (prior) return prior;
    const created = { nodeId, directTimelineIds: [], queryTimelineIds: [], matchedQueryTags: [] };
    memberships.set(nodeId, created);
    return created;
  };

  while (pending.length) {
    const timelineId = pending.pop();
    if (visited.has(timelineId)) continue;
    visited.add(timelineId);
    const timeline = timelineById.get(timelineId);
    if (!timeline) throw new Error(`Nested timeline '${timelineId}' is missing`);
    selectedTimelines.push(timeline);

    for (const nodeId of timeline.nodeIds ?? []) {
      if (!nodeById.has(nodeId)) throw new Error(`Timeline '${timeline.id}' references missing node '${nodeId}'`);
      selectedNodeIds.add(nodeId);
      member(nodeId).directTimelineIds.push(timeline.id);
    }

    const queryTags = new Set((timeline.queryTags ?? []).map((tag) => String(tag).trim().toLowerCase()).filter(Boolean));
    if (queryTags.size) {
      for (const node of dataset.nodes) {
        const matched = (node.tags ?? []).map((tag) => String(tag).trim().toLowerCase()).filter((tag) => queryTags.has(tag));
        if (!matched.length) continue;
        selectedNodeIds.add(node.id);
        const membership = member(node.id);
        membership.queryTimelineIds.push(timeline.id);
        membership.matchedQueryTags.push(...matched);
      }
    }

    for (const childId of timeline.timelineIds ?? []) pending.push(childId);
  }

  const nodes = dataset.nodes.filter((node) => selectedNodeIds.has(node.id)).sort(chronologicalOrder);
  selectedTimelines.sort(byTitle);
  const claims = dataset.claims.filter((claim) => selectedNodeIds.has(claim.subjectId) && selectedNodeIds.has(claim.objectId));
  const membershipList = [...memberships.values()].map((entry) => ({
    ...entry,
    directTimelineIds: [...new Set(entry.directTimelineIds)],
    queryTimelineIds: [...new Set(entry.queryTimelineIds)],
    matchedQueryTags: [...new Set(entry.matchedQueryTags)],
  }));
  membershipList.sort((a, b) => byTitle(nodeById.get(a.nodeId), nodeById.get(b.nodeId)));
  return { rootTimelineId: rootId, nodes, claims, timelines: selectedTimelines, memberships: membershipList };
}
