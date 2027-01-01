#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chronologicalOrder } from "./resolve-timeline.mjs";

function usage() {
  console.error(`Usage:
  node tools/epoch-query.mjs <file.epoch.json> trail --start <id-or-title> [--direction forward|backward|both] [--max-depth 5] [--min-confidence 0.35] [--relation influenced] [--status supported] [--provenance source_asserted] [--json]
  node tools/epoch-query.mjs <file.epoch.json> path --start <id-or-title> --end <id-or-title> [--strategy shortest|strongest] [same filters] [--json]`);
  process.exitCode = 2;
}

function parseArgs(argv) {
  const [file = "", mode = ""] = argv;
  const options = { file, mode, start: "", end: "", direction: "both", strategy: "shortest", maxDepth: 5, minConfidence: 0.35, relation: [], status: [], provenance: [], json: false };
  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--start") options.start = argv[++index] ?? "";
    else if (arg === "--end") options.end = argv[++index] ?? "";
    else if (arg === "--direction") options.direction = argv[++index] ?? "both";
    else if (arg === "--strategy") options.strategy = argv[++index] ?? "shortest";
    else if (arg === "--max-depth") options.maxDepth = Number(argv[++index]);
    else if (arg === "--min-confidence") options.minConfidence = Number(argv[++index]);
    else if (arg === "--relation") options.relation.push(argv[++index] ?? "");
    else if (arg === "--status") options.status.push(argv[++index] ?? "");
    else if (arg === "--provenance") options.provenance.push(argv[++index] ?? "");
    else if (arg === "--json") options.json = true;
    else throw new Error(`Unknown argument ${arg}`);
  }
  if (!Number.isInteger(options.maxDepth) || options.maxDepth < 1 || options.maxDepth > 20) throw new Error("max-depth must be 1..20");
  if (!Number.isFinite(options.minConfidence) || options.minConfidence < 0 || options.minConfidence > 1) throw new Error("min-confidence must be 0..1");
  if (!["forward", "backward", "both"].includes(options.direction)) throw new Error("direction must be forward, backward, or both");
  if (!["shortest", "strongest"].includes(options.strategy)) throw new Error("strategy must be shortest or strongest");
  options.relation = options.relation.filter(Boolean);
  options.status = options.status.filter(Boolean);
  options.provenance = options.provenance.filter(Boolean);
  return options;
}

function findNode(dataset, selector) {
  const byId = dataset.nodes.find((node) => node.id === selector);
  if (byId) return byId;
  const matches = dataset.nodes.filter((node) => node.title === selector);
  if (matches.length > 1) throw new Error(`Ambiguous node title '${selector}'. Specify a node ID instead.`);
  return matches[0] ?? null;
}

function allowed(claim, options) {
  return claim.status !== "rejected"
    && claim.confidence >= options.minConfidence
    && (!options.relation.length || options.relation.includes(claim.relation))
    && (!options.status.length || options.status.includes(claim.status))
    && (!options.provenance.length || options.provenance.includes(claim.provenance));
}

function neighbors(dataset, nodeId, options) {
  const result = [];
  for (const claim of dataset.claims) {
    if (!allowed(claim, options)) continue;
    if (options.direction !== "backward" && claim.subjectId === nodeId) result.push({ claim, targetId: claim.objectId, orientation: "forward" });
    if (options.direction !== "forward" && claim.objectId === nodeId) result.push({ claim, targetId: claim.subjectId, orientation: "backward" });
  }
  return result;
}

function trail(dataset, startNode, options) {
  const depthByNode = new Map([[startNode.id, 0]]);
  const includedClaims = new Map();
  let frontier = new Set([startNode.id]);
  for (let depth = 1; depth <= options.maxDepth && frontier.size; depth += 1) {
    const next = new Set();
    for (const current of frontier) {
      for (const { claim, targetId } of neighbors(dataset, current, options)) {
        includedClaims.set(claim.id, claim);
        if (!depthByNode.has(targetId)) {
          depthByNode.set(targetId, depth);
          next.add(targetId);
        }
      }
    }
    frontier = next;
  }
  const nodes = [...depthByNode.entries()].map(([nodeId, depth]) => ({ node: dataset.nodes.find((node) => node.id === nodeId), depth })).filter((entry) => entry.node).sort((left, right) => left.depth - right.depth || chronologicalOrder(left.node, right.node));
  return { startNodeId: startNode.id, nodes, claims: [...includedClaims.values()] };
}

function reconstruct(dataset, startId, endId, previous) {
  const nodeIds = [endId];
  const claimIds = [];
  let cursor = endId;
  while (cursor !== startId) {
    const prior = previous.get(cursor);
    if (!prior) return null;
    nodeIds.push(prior.nodeId);
    claimIds.push(prior.claimId);
    cursor = prior.nodeId;
  }
  nodeIds.reverse();
  claimIds.reverse();
  const nodes = nodeIds.map((id) => dataset.nodes.find((node) => node.id === id)).filter(Boolean);
  const claims = claimIds.map((id) => dataset.claims.find((claim) => claim.id === id)).filter(Boolean);
  return { nodes, claims, pathConfidence: claims.reduce((score, claim) => score * Math.max(0, Math.min(1, claim.confidence)), 1) };
}

function shortestPath(dataset, start, end, options) {
  const queue = [{ nodeId: start.id, depth: 0 }];
  const visited = new Set([start.id]);
  const previous = new Map();
  while (queue.length) {
    const current = queue.shift();
    if (!current || current.depth >= options.maxDepth) continue;
    for (const { claim, targetId } of neighbors(dataset, current.nodeId, options)) {
      if (visited.has(targetId)) continue;
      visited.add(targetId);
      previous.set(targetId, { nodeId: current.nodeId, claimId: claim.id });
      if (targetId === end.id) return reconstruct(dataset, start.id, end.id, previous);
      queue.push({ nodeId: targetId, depth: current.depth + 1 });
    }
  }
  return null;
}

function strongestPath(dataset, start, end, options) {
  const frontier = [{ nodeId: start.id, depth: 0, score: 1 }];
  const best = new Map([[`${start.id}:0`, 1]]);
  const previousState = new Map();
  let bestEndState = null;

  while (frontier.length) {
    frontier.sort((left, right) => right.score - left.score || left.depth - right.depth);
    const current = frontier.shift();
    if (!current) break;
    const currentKey = `${current.nodeId}:${current.depth}`;
    if (current.score + Number.EPSILON < (best.get(currentKey) ?? -1)) continue;
    if (current.nodeId === end.id) { bestEndState = currentKey; break; }
    if (current.depth >= options.maxDepth) continue;

    for (const { claim, targetId } of neighbors(dataset, current.nodeId, options)) {
      const nextDepth = current.depth + 1;
      const score = current.score * Math.max(0, Math.min(1, claim.confidence));
      const nextKey = `${targetId}:${nextDepth}`;
      if (score <= (best.get(nextKey) ?? -1) + 1e-12) continue;
      best.set(nextKey, score);
      previousState.set(nextKey, { priorState: currentKey, claimId: claim.id });
      frontier.push({ nodeId: targetId, depth: nextDepth, score });
    }
  }

  if (!bestEndState) return null;
  const nodeIds = [];
  const claimIds = [];
  let state = bestEndState;
  while (state) {
    const separator = state.lastIndexOf(":");
    const nodeId = state.slice(0, separator);
    nodeIds.push(nodeId);
    const prior = previousState.get(state);
    if (!prior) break;
    claimIds.push(prior.claimId);
    state = prior.priorState;
  }
  nodeIds.reverse(); claimIds.reverse();
  const nodes = nodeIds.map((id) => dataset.nodes.find((node) => node.id === id)).filter(Boolean);
  const claims = claimIds.map((id) => dataset.claims.find((claim) => claim.id === id)).filter(Boolean);
  return { nodes, claims, pathConfidence: best.get(bestEndState) ?? 0 };
}

function printTrail(result) {
  console.log(`${result.nodes.length} nodes · ${result.claims.length} claims`);
  for (const entry of result.nodes) console.log(`${"  ".repeat(entry.depth)}${entry.depth}. ${entry.node.title} (${entry.node.id})`);
}

function printPath(result, strategy) {
  if (!result) { console.log("No matching path found."); return; }
  console.log(`${strategy} path · ${result.claims.length} hops · ${(result.pathConfidence * 100).toFixed(2)}% combined confidence`);
  for (let index = 0; index < result.nodes.length; index += 1) {
    const node = result.nodes[index];
    console.log(`${index + 1}. ${node.title} (${node.id})`);
    const claim = result.claims[index];
    if (claim) console.log(`   -> ${claim.relation} [${claim.status}, ${claim.provenance}, ${(claim.confidence * 100).toFixed(1)}%]`);
  }
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  usage();
}

if (options && (!options.file || !["trail", "path"].includes(options.mode) || !options.start || (options.mode === "path" && !options.end))) {
  usage();
} else if (options) {
  try {
    const dataset = JSON.parse(await readFile(resolve(options.file), "utf8"));
    if (dataset.schema !== "nobodyworld.epoch" || dataset.version !== 1 || !Array.isArray(dataset.nodes) || !Array.isArray(dataset.claims)) throw new Error("Expected nobodyworld.epoch version 1 dataset");
    const start = findNode(dataset, options.start);
    if (!start) throw new Error(`No start node matches '${options.start}' by ID or exact title`);
    if (options.mode === "trail") {
      const result = trail(dataset, start, options);
      if (options.json) console.log(JSON.stringify(result, null, 2)); else printTrail(result);
    } else {
      const end = findNode(dataset, options.end);
      if (!end) throw new Error(`No end node matches '${options.end}' by ID or exact title`);
      const result = options.strategy === "strongest" ? strongestPath(dataset, start, end, options) : shortestPath(dataset, start, end, options);
      const payload = result ? { startNodeId: start.id, endNodeId: end.id, strategy: options.strategy, found: true, ...result } : { startNodeId: start.id, endNodeId: end.id, strategy: options.strategy, found: false, nodes: [], claims: [], pathConfidence: 0 };
      if (options.json) console.log(JSON.stringify(payload, null, 2)); else printPath(result, options.strategy);
    }
  } catch (error) {
    console.error(`Query failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
