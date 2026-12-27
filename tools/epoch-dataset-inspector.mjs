#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const RELATIONS = new Set(["precedes", "contemporaneous_with", "influenced", "enabled", "contributed_to", "derived_from", "adopted", "transmitted_to", "correlates_with", "caused", "resulted_in", "supports", "contradicts", "disputes", "independently_developed", "part_of", "responds_to", "references", "associated_with"]);
const STATUSES = new Set(["established", "supported", "hypothesis", "disputed", "rejected"]);
const PROVENANCE = new Set(["user_asserted", "source_asserted", "imported", "algorithm_inferred", "ai_suggested"]);
const NODE_KINDS = new Set(["event", "idea", "invention", "person", "place", "organization", "artifact", "publication", "technology", "movement", "milestone", "dataset", "other"]);
const EVIDENCE_KINDS = new Set(["citation", "document", "dataset", "artifact", "testimony", "observation", "analysis", "link"]);
const TEMPORAL_PRECISIONS = new Set(["exact", "day", "month", "year", "decade", "century", "range", "unknown"]);

function usage() {
  console.error("Usage: node tools/epoch-dataset-inspector.mjs <file.epoch.json> [--json]");
  process.exitCode = 2;
}

function countBy(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Object.fromEntries([...counts.entries()].sort((left, right) => right[1] - left[1] || String(left[0]).localeCompare(String(right[0]))));
}

function duplicates(values) {
  const seen = new Set();
  const repeated = new Set();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    else seen.add(value);
  }
  return [...repeated].sort();
}

function timelineDepth(timelineId, byId, trail = new Set()) {
  if (trail.has(timelineId)) return { depth: 0, cycle: true };
  const timeline = byId.get(timelineId);
  if (!timeline) return { depth: 0, cycle: false };
  const nextTrail = new Set(trail);
  nextTrail.add(timelineId);
  let depth = 1;
  let cycle = false;
  for (const childId of timeline.timelineIds ?? []) {
    const child = timelineDepth(childId, byId, nextTrail);
    depth = Math.max(depth, 1 + child.depth);
    cycle ||= child.cycle;
  }
  return { depth, cycle };
}

function componentStats(nodeIds, claims) {
  const adjacency = new Map([...nodeIds].map((id) => [id, new Set()]));
  for (const claim of claims) {
    adjacency.get(claim.subjectId)?.add(claim.objectId);
    adjacency.get(claim.objectId)?.add(claim.subjectId);
  }
  const visited = new Set();
  const sizes = [];
  for (const start of nodeIds) {
    if (visited.has(start)) continue;
    const stack = [start];
    visited.add(start);
    let size = 0;
    while (stack.length) {
      const current = stack.pop();
      if (!current) continue;
      size += 1;
      for (const next of adjacency.get(current) ?? []) {
        if (!visited.has(next)) { visited.add(next); stack.push(next); }
      }
    }
    sizes.push(size);
  }
  sizes.sort((a, b) => b - a);
  return { count: sizes.length, sizes, largest: sizes[0] ?? 0 };
}

function inspect(dataset) {
  const errors = [];
  const warnings = [];
  const nodes = Array.isArray(dataset.nodes) ? dataset.nodes : [];
  const claims = Array.isArray(dataset.claims) ? dataset.claims : [];
  const timelines = Array.isArray(dataset.timelines) ? dataset.timelines : [];

  if (dataset.schema !== "nobodyworld.epoch") errors.push(`Unsupported schema: ${String(dataset.schema)}`);
  if (dataset.version !== 1) errors.push(`Unsupported version: ${String(dataset.version)}`);
  if (!Array.isArray(dataset.nodes)) errors.push("nodes must be an array");
  if (!Array.isArray(dataset.claims)) errors.push("claims must be an array");
  if (!Array.isArray(dataset.timelines)) errors.push("timelines must be an array");

  for (const id of duplicates(nodes.map((node) => node.id))) errors.push(`Duplicate node ID: ${id}`);
  for (const id of duplicates(claims.map((claim) => claim.id))) errors.push(`Duplicate claim ID: ${id}`);
  for (const id of duplicates(timelines.map((timeline) => timeline.id))) errors.push(`Duplicate timeline ID: ${id}`);

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const timelineById = new Map(timelines.map((timeline) => [timeline.id, timeline]));
  let evidenceCount = 0;

  for (const node of nodes) {
    if (!String(node?.id ?? "").trim()) errors.push("Node with missing/empty ID");
    if (!String(node?.title ?? "").trim()) errors.push(`Node ${node?.id ?? "?"} has no title`);
    if (!NODE_KINDS.has(node?.kind)) errors.push(`Node ${node?.id ?? "?"} uses unsupported kind ${String(node?.kind)}`);
    if (!TEMPORAL_PRECISIONS.has(node?.temporalPrecision)) errors.push(`Node ${node?.id ?? "?"} uses unsupported temporal precision ${String(node?.temporalPrecision)}`);
    if (typeof node?.temporalCertainty !== "number" || node.temporalCertainty < 0 || node.temporalCertainty > 1) errors.push(`Node ${node?.id ?? "?"} temporalCertainty is outside 0..1`);
    if (typeof node?.yearStart === "number" && typeof node?.yearEnd === "number" && node.yearEnd < node.yearStart) errors.push(`Node ${node.id} ends before it starts`);
  }

  for (const claim of claims) {
    if (!String(claim?.id ?? "").trim()) errors.push("Claim with missing/empty ID");
    if (!nodeById.has(claim.subjectId)) errors.push(`Claim ${claim.id} references missing subject ${claim.subjectId}`);
    if (!nodeById.has(claim.objectId)) errors.push(`Claim ${claim.id} references missing object ${claim.objectId}`);
    if (claim.subjectId === claim.objectId) errors.push(`Claim ${claim.id} is a self-claim`);
    if (!RELATIONS.has(claim.relation)) errors.push(`Claim ${claim.id} uses unsupported relation ${String(claim.relation)}`);
    if (!STATUSES.has(claim.status)) errors.push(`Claim ${claim.id} uses unsupported status ${String(claim.status)}`);
    if (!PROVENANCE.has(claim.provenance)) errors.push(`Claim ${claim.id} uses unsupported provenance ${String(claim.provenance)}`);
    if (typeof claim.confidence !== "number" || claim.confidence < 0 || claim.confidence > 1) errors.push(`Claim ${claim.id} confidence is outside 0..1`);
    if (["caused", "resulted_in"].includes(claim.relation) && claim.confidence >= 0.8 && !(claim.evidence?.length)) warnings.push(`High-confidence causal claim ${claim.id} has no evidence`);

    const evidenceIds = new Set();
    for (const evidence of claim.evidence ?? []) {
      evidenceCount += 1;
      if (!String(evidence?.id ?? "").trim()) errors.push(`Claim ${claim.id} contains evidence with missing/empty ID`);
      else if (evidenceIds.has(evidence.id)) errors.push(`Claim ${claim.id} contains duplicate evidence ID ${evidence.id}`);
      else evidenceIds.add(evidence.id);
      if (evidence.claimId && evidence.claimId !== claim.id) errors.push(`Evidence ${evidence.id} points to ${evidence.claimId} but is nested under ${claim.id}`);
      if (!EVIDENCE_KINDS.has(evidence.kind)) errors.push(`Evidence ${evidence.id ?? "?"} uses unsupported kind ${String(evidence.kind)}`);
      if (!String(evidence?.label ?? "").trim()) errors.push(`Evidence ${evidence.id ?? "?"} has no label`);
      if (typeof evidence.confidence !== "number" || evidence.confidence < 0 || evidence.confidence > 1) errors.push(`Evidence ${evidence.id ?? "?"} confidence is outside 0..1`);
    }
  }

  const timelineDepths = {};
  for (const timeline of timelines) {
    if (!String(timeline?.id ?? "").trim()) errors.push("Timeline with missing/empty ID");
    if (!String(timeline?.title ?? "").trim()) errors.push(`Timeline ${timeline?.id ?? "?"} has no title`);
    for (const duplicateId of duplicates(timeline.nodeIds ?? [])) errors.push(`Timeline ${timeline.id} repeats node ID ${duplicateId}`);
    for (const duplicateId of duplicates(timeline.timelineIds ?? [])) errors.push(`Timeline ${timeline.id} repeats child timeline ID ${duplicateId}`);
    for (const duplicateTag of duplicates(timeline.queryTags ?? [])) errors.push(`Timeline ${timeline.id} repeats query tag ${duplicateTag}`);
    for (const nodeId of timeline.nodeIds ?? []) if (!nodeById.has(nodeId)) errors.push(`Timeline ${timeline.id} references missing node ${nodeId}`);
    for (const childId of timeline.timelineIds ?? []) if (!timelineById.has(childId)) errors.push(`Timeline ${timeline.id} references missing timeline ${childId}`);
    const { depth, cycle } = timelineDepth(timeline.id, timelineById);
    timelineDepths[timeline.id] = depth;
    if (cycle) errors.push(`Timeline ${timeline.id} participates in a nesting cycle`);
  }

  const touchedNodes = new Set();
  for (const claim of claims) { touchedNodes.add(claim.subjectId); touchedNodes.add(claim.objectId); }
  const disconnectedNodes = nodes.filter((node) => !touchedNodes.has(node.id)).map((node) => node.id);
  if (disconnectedNodes.length) warnings.push(`${disconnectedNodes.length} nodes have no claims`);

  const emptyTimelines = [];
  for (const timeline of timelines) {
    if (!(timeline.nodeIds?.length) && !(timeline.timelineIds?.length) && !(timeline.queryTags?.length)) emptyTimelines.push(timeline.id);
  }
  if (emptyTimelines.length) warnings.push(`${emptyTimelines.length} timelines contain no direct, nested, or tag-rule membership`);

  const components = componentStats(new Set(nodeById.keys()), claims);
  const dateValues = nodes.flatMap((node) => [node.yearStart, node.yearEnd]).filter((value) => typeof value === "number");
  const years = dateValues.length ? { min: Math.min(...dateValues), max: Math.max(...dateValues) } : null;

  return {
    valid: errors.length === 0,
    schema: dataset.schema,
    version: dataset.version,
    title: dataset.title ?? "",
    counts: { nodes: nodes.length, claims: claims.length, evidence: evidenceCount, timelines: timelines.length },
    nodeKinds: countBy(nodes.map((node) => node.kind ?? "unknown")),
    relations: countBy(claims.map((claim) => claim.relation ?? "unknown")),
    statuses: countBy(claims.map((claim) => claim.status ?? "unknown")),
    provenance: countBy(claims.map((claim) => claim.provenance ?? "unknown")),
    confidence: claims.length ? {
      min: Math.min(...claims.map((claim) => claim.confidence ?? 0)),
      max: Math.max(...claims.map((claim) => claim.confidence ?? 0)),
      mean: claims.reduce((sum, claim) => sum + (claim.confidence ?? 0), 0) / claims.length,
    } : null,
    years,
    timelineDepths,
    maxTimelineDepth: Math.max(0, ...Object.values(timelineDepths)),
    graphComponents: components,
    disconnectedNodes,
    emptyTimelines,
    errors: [...new Set(errors)].sort(),
    warnings: [...new Set(warnings)].sort(),
  };
}

function printHuman(report) {
  console.log(`EPOCH dataset: ${report.title || "(untitled)"}`);
  console.log(`Schema: ${report.schema} v${report.version}`);
  console.log(`Status: ${report.valid ? "VALID" : "INVALID"}`);
  console.log(`Counts: ${report.counts.nodes} nodes · ${report.counts.claims} claims · ${report.counts.evidence} evidence · ${report.counts.timelines} timelines`);
  if (report.years) console.log(`Temporal span: ${report.years.min} → ${report.years.max}`);
  console.log(`Timeline depth: ${report.maxTimelineDepth}`);
  console.log(`Graph components: ${report.graphComponents.count} (largest ${report.graphComponents.largest})`);
  console.log(`Relations: ${Object.entries(report.relations).map(([key, value]) => `${key}=${value}`).join(", ") || "none"}`);
  console.log(`Statuses: ${Object.entries(report.statuses).map(([key, value]) => `${key}=${value}`).join(", ") || "none"}`);
  console.log(`Provenance: ${Object.entries(report.provenance).map(([key, value]) => `${key}=${value}`).join(", ") || "none"}`);
  if (report.confidence) console.log(`Claim confidence: min ${report.confidence.min.toFixed(2)} · mean ${report.confidence.mean.toFixed(2)} · max ${report.confidence.max.toFixed(2)}`);
  if (report.errors.length) {
    console.log("\nErrors:");
    report.errors.forEach((error) => console.log(`  - ${error}`));
  }
  if (report.warnings.length) {
    console.log("\nWarnings:");
    report.warnings.forEach((warning) => console.log(`  - ${warning}`));
  }
}

const args = process.argv.slice(2);
const json = args.includes("--json");
const file = args.find((arg) => !arg.startsWith("--"));
if (!file) {
  usage();
} else {
  try {
    const text = await readFile(resolve(file), "utf8");
    const dataset = JSON.parse(text);
    const report = inspect(dataset);
    if (json) console.log(JSON.stringify(report, null, 2));
    else printHuman(report);
    if (!report.valid) process.exitCode = 1;
  } catch (error) {
    console.error(`Could not inspect dataset: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
