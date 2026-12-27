#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { writePortableOutput } from "./epoch-portable-output.mjs";
import { resolve } from "node:path";

function usage() {
  console.error("Usage: node tools/epoch-namespace.mjs <input.epoch.json> --prefix <source-prefix> --out <output.epoch.json>");
  process.exitCode = 2;
}

function parseArgs(argv) {
  const options = { input: "", prefix: "", out: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--prefix") options.prefix = argv[++index] ?? "";
    else if (arg === "--out") options.out = argv[++index] ?? "";
    else if (arg?.startsWith("--")) throw new Error(`Unknown option ${arg}`);
    else if (!options.input) options.input = arg ?? "";
    else throw new Error(`Unexpected argument ${arg}`);
  }
  return options;
}

function normalizedPrefix(value) {
  const prefix = value.normalize("NFKC").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!prefix) throw new Error("prefix must contain at least one ASCII letter, number, dot, underscore, or hyphen");
  return prefix;
}

function mapId(prefix, kind, id) {
  if (!String(id ?? "").trim()) throw new Error(`${kind} contains an empty ID`);
  return `${prefix}:${kind}:${id}`;
}

function evidenceKey(claimId, evidenceId) {
  return JSON.stringify([String(claimId), String(evidenceId)]);
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  usage();
}

if (options && (!options.input || !options.prefix || !options.out)) {
  usage();
} else if (options) {
  try {
    const prefix = normalizedPrefix(options.prefix);
    const dataset = JSON.parse(await readFile(resolve(options.input), "utf8"));
    if (dataset.schema !== "nobodyworld.epoch" || dataset.version !== 1 || !Array.isArray(dataset.nodes) || !Array.isArray(dataset.claims) || !Array.isArray(dataset.timelines)) throw new Error("Expected nobodyworld.epoch version 1 dataset");

    const nodeMap = new Map(dataset.nodes.map((node) => [node.id, mapId(prefix, "node", node.id)]));
    const claimMap = new Map(dataset.claims.map((claim) => [claim.id, mapId(prefix, "claim", claim.id)]));
    const timelineMap = new Map(dataset.timelines.map((timeline) => [timeline.id, mapId(prefix, "timeline", timeline.id)]));
    const evidenceMap = new Map();
    let evidenceCount = 0;

    for (const claim of dataset.claims) {
      const seenWithinClaim = new Set();
      for (const evidence of claim.evidence ?? []) {
        if (!String(evidence.id ?? "").trim()) throw new Error(`Claim '${claim.id}' contains evidence with an empty ID`);
        if (seenWithinClaim.has(evidence.id)) throw new Error(`Claim '${claim.id}' contains duplicate evidence ID '${evidence.id}'`);
        seenWithinClaim.add(evidence.id);
        const key = evidenceKey(claim.id, evidence.id);
        evidenceMap.set(key, mapId(prefix, "evidence", `${claim.id}:${evidence.id}`));
        evidenceCount += 1;
      }
    }

    const nodes = dataset.nodes.map((node) => ({
      ...node,
      id: nodeMap.get(node.id),
      metadata: {
        ...(node.metadata ?? {}),
        epochOriginalId: node.id,
        epochNamespace: prefix,
      },
    }));

    const claims = dataset.claims.map((claim) => {
      const subjectId = nodeMap.get(claim.subjectId);
      const objectId = nodeMap.get(claim.objectId);
      if (!subjectId || !objectId) throw new Error(`Claim '${claim.id}' references a node outside this dataset; namespacing requires self-contained claim endpoints`);
      const newClaimId = claimMap.get(claim.id);
      return {
        ...claim,
        id: newClaimId,
        subjectId,
        objectId,
        evidence: (claim.evidence ?? []).map((evidence) => ({
          ...evidence,
          id: evidenceMap.get(evidenceKey(claim.id, evidence.id)),
          claimId: newClaimId,
          metadata: {
            ...(evidence.metadata ?? {}),
            epochOriginalId: evidence.id,
            epochNamespace: prefix,
          },
        })),
        metadata: {
          ...(claim.metadata ?? {}),
          epochOriginalId: claim.id,
          epochNamespace: prefix,
        },
      };
    });

    const timelines = dataset.timelines.map((timeline) => ({
      ...timeline,
      id: timelineMap.get(timeline.id),
      nodeIds: (timeline.nodeIds ?? []).map((nodeId) => {
        const mapped = nodeMap.get(nodeId);
        if (!mapped) throw new Error(`Timeline '${timeline.id}' references node '${nodeId}' outside this dataset`);
        return mapped;
      }),
      timelineIds: (timeline.timelineIds ?? []).map((timelineId) => {
        const mapped = timelineMap.get(timelineId);
        if (!mapped) throw new Error(`Timeline '${timeline.id}' references timeline '${timelineId}' outside this dataset`);
        return mapped;
      }),
    }));

    const output = {
      ...dataset,
      title: dataset.title ? `${dataset.title} [${prefix}]` : `Namespaced EPOCH dataset [${prefix}]`,
      exportedAt: new Date().toISOString(),
      nodes,
      claims,
      timelines,
    };

    await writePortableOutput(resolve(options.out), `${JSON.stringify(output, null, 2)}\n`);
    console.log(`Wrote ${options.out}`);
    console.log(`Namespace: ${prefix}`);
    console.log(`Rewrote ${nodes.length} nodes · ${claims.length} claims · ${evidenceCount} evidence · ${timelines.length} timelines`);
    console.log("Evidence IDs are namespaced by claim because EPOCH evidence identity is claim-scoped. Titles, semantic fields, assertion provenance, confidence, and canonical metadata identifiers were preserved. Original local IDs are recorded in metadata.");
  } catch (error) {
    console.error(`Namespacing failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
