#!/usr/bin/env node

import { resolveTimeline } from "./resolve-timeline.mjs";
import { readFile } from "node:fs/promises";
import { writePortableOutput } from "./epoch-portable-output.mjs";
import { resolve } from "node:path";

function usage() {
  console.error("Usage: node tools/epoch-extract-timeline.mjs <input.epoch.json> --timeline <id-or-exact-title> --out <output.epoch.json>");
  process.exitCode = 2;
}

function parseArgs(argv) {
  const options = { input: "", timeline: "", out: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--timeline") options.timeline = argv[++index] ?? "";
    else if (arg === "--out") options.out = argv[++index] ?? "";
    else if (arg?.startsWith("--")) throw new Error(`Unknown option ${arg}`);
    else if (!options.input) options.input = arg ?? "";
    else throw new Error(`Unexpected argument ${arg}`);
  }
  return options;
}

function findTimeline(dataset, selector) {
  return dataset.timelines.find((timeline) => timeline.id === selector) ?? dataset.timelines.find((timeline) => timeline.title === selector) ?? null;
}


let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  usage();
}

if (options && (!options.input || !options.timeline || !options.out)) {
  usage();
} else if (options) {
  try {
    const dataset = JSON.parse(await readFile(resolve(options.input), "utf8"));
    if (dataset.schema !== "nobodyworld.epoch" || dataset.version !== 1 || !Array.isArray(dataset.nodes) || !Array.isArray(dataset.claims) || !Array.isArray(dataset.timelines)) throw new Error("Expected nobodyworld.epoch version 1 dataset");
    const root = findTimeline(dataset, options.timeline);
    if (!root) throw new Error(`No timeline matches '${options.timeline}' by ID or exact title`);
    const resolved = resolveTimeline(dataset, root.id);
    const now = new Date().toISOString();
    const output = {
      schema: "nobodyworld.epoch",
      version: 1,
      title: root.title,
      description: root.description || `Resolved export of timeline ${root.title}`,
      exportedAt: now,
      nodes: resolved.nodes,
      claims: resolved.claims,
      timelines: resolved.timelines,
    };
    await writePortableOutput(resolve(options.out), `${JSON.stringify(output, null, 2)}\n`);
    console.log(`Wrote ${options.out}`);
    console.log(`${resolved.nodes.length} nodes · ${resolved.claims.length} claims · ${resolved.timelines.length} participating timelines`);
    const direct = resolved.memberships.filter((entry) => entry.directTimelineIds.length).length;
    const dynamic = resolved.memberships.filter((entry) => entry.queryTimelineIds.length).length;
    console.log(`Membership provenance: ${direct} direct/nested memberships · ${dynamic} tag-rule memberships`);
  } catch (error) {
    console.error(`Extraction failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
