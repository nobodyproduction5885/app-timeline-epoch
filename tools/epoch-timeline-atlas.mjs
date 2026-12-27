#!/usr/bin/env node

import { resolveTimeline } from "./resolve-timeline.mjs";
import { readFile } from "node:fs/promises";
import { writePortableOutput } from "./epoch-portable-output.mjs";
import { resolve } from "node:path";

function usage() {
  console.error("Usage: node tools/epoch-timeline-atlas.mjs <file.epoch.json> [--out atlas.json] [--json]");
  process.exitCode = 2;
}

function parseArgs(argv) {
  const options = { file: "", out: "", json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out") options.out = argv[++index] ?? "";
    else if (arg === "--json") options.json = true;
    else if (arg?.startsWith("--")) throw new Error(`Unknown option ${arg}`);
    else if (!options.file) options.file = arg ?? "";
    else throw new Error(`Unexpected argument ${arg}`);
  }
  return options;
}

function pairId(left, right) {
  return left < right ? `${left}\u0000${right}` : `${right}\u0000${left}`;
}

function atlas(dataset) {
  const resolved = new Map(dataset.timelines.map((timeline) => {
    const view = resolveTimeline(dataset, timeline.id);
    return [timeline.id, { nodeIds: new Set(view.nodes.map(n => n.id)), timelineIds: new Set(view.timelines.map(t => t.id)), claimIds: new Set(view.claims.map(c => c.id)) }];
  }));
  const edges = new Map();

  const ensure = (leftId, rightId) => {
    const key = pairId(leftId, rightId);
    const prior = edges.get(key);
    if (prior) return prior;
    const edge = {
      id: key.replace("\u0000", "::"),
      leftTimelineId: leftId < rightId ? leftId : rightId,
      rightTimelineId: leftId < rightId ? rightId : leftId,
      containment: [],
      sharedNodeIds: [],
      bridgeClaimIds: [],
    };
    edges.set(key, edge);
    return edge;
  };

  for (const parent of dataset.timelines) {
    for (const childId of parent.timelineIds ?? []) {
      const edge = ensure(parent.id, childId);
      edge.containment.push({ parentTimelineId: parent.id, childTimelineId: childId });
    }
  }

  for (let leftIndex = 0; leftIndex < dataset.timelines.length; leftIndex += 1) {
    const left = dataset.timelines[leftIndex];
    const leftView = resolved.get(left.id);
    for (let rightIndex = leftIndex + 1; rightIndex < dataset.timelines.length; rightIndex += 1) {
      const right = dataset.timelines[rightIndex];
      const rightView = resolved.get(right.id);
      const shared = [...leftView.nodeIds].filter((nodeId) => rightView.nodeIds.has(nodeId));
      const leftOnly = new Set([...leftView.nodeIds].filter((nodeId) => !rightView.nodeIds.has(nodeId)));
      const rightOnly = new Set([...rightView.nodeIds].filter((nodeId) => !leftView.nodeIds.has(nodeId)));
      const bridges = dataset.claims.filter((claim) =>
        claim.status !== "rejected" && (
          (leftOnly.has(claim.subjectId) && rightOnly.has(claim.objectId)) ||
          (rightOnly.has(claim.subjectId) && leftOnly.has(claim.objectId))
        ),
      ).map((claim) => claim.id);
      if (!shared.length && !bridges.length) continue;
      const edge = ensure(left.id, right.id);
      edge.sharedNodeIds = shared;
      edge.bridgeClaimIds = bridges;
    }
  }

  const timelineNodes = dataset.timelines.map((timeline) => {
    const view = resolved.get(timeline.id);
    return {
      id: timeline.id,
      title: timeline.title,
      featured: Boolean(timeline.featured),
      directNodeCount: (timeline.nodeIds ?? []).length,
      childTimelineCount: (timeline.timelineIds ?? []).length,
      queryTagCount: (timeline.queryTags ?? []).length,
      resolvedNodeCount: view.nodeIds.size,
      resolvedClaimCount: view.claimIds.size,
      participatingTimelineCount: view.timelineIds.size,
    };
  });

  return {
    schema: "nobodyworld.epoch.timeline-atlas",
    version: 1,
    sourceDataset: dataset.title ?? "",
    generatedAt: new Date().toISOString(),
    bridgeClaimPolicy: "non-rejected-only",
    timelines: timelineNodes,
    edges: [...edges.values()].filter((edge) => edge.containment.length || edge.sharedNodeIds.length || edge.bridgeClaimIds.length),
  };
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  usage();
}

if (options && !options.file) {
  usage();
} else if (options) {
  try {
    const dataset = JSON.parse(await readFile(resolve(options.file), "utf8"));
    if (dataset.schema !== "nobodyworld.epoch" || dataset.version !== 1 || !Array.isArray(dataset.nodes) || !Array.isArray(dataset.claims) || !Array.isArray(dataset.timelines)) throw new Error("Expected nobodyworld.epoch version 1 dataset");
    const result = atlas(dataset);
    if (options.out) await writePortableOutput(resolve(options.out), `${JSON.stringify(result, null, 2)}\n`);
    if (options.json || !options.out) console.log(JSON.stringify(result, null, 2));
    else console.log(`Wrote ${options.out}: ${result.timelines.length} timelines · ${result.edges.length} timeline edges`);
  } catch (error) {
    console.error(`Timeline Atlas failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
