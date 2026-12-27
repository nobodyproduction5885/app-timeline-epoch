#!/usr/bin/env node

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { writePortableOutput } from "./epoch-portable-output.mjs";
import { basename, resolve } from "node:path";

function usage() {
  console.error("Usage: node tools/epoch-compose.mjs --out <combined.epoch.json> [--title <title>] [--description <text>] <a.epoch.json> <b.epoch.json> [...]");
  process.exitCode = 2;
}

function parseArgs(argv) {
  const inputs = [];
  let out = "";
  let title = "Composite EPOCH dataset";
  let description = "Composite portable dataset created without semantic identity merging.";
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out") out = argv[++index] ?? "";
    else if (arg === "--title") title = argv[++index] ?? title;
    else if (arg === "--description") description = argv[++index] ?? description;
    else if (arg?.startsWith("--")) throw new Error(`Unknown option ${arg}`);
    else if (arg) inputs.push(arg);
  }
  return { inputs, out, title, description };
}

function stableString(value) {
  if (Array.isArray(value)) return `[${value.map(stableString).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableString(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function mergeRecords(target, records, kind, sourceName) {
  for (const record of records) {
    if (!record?.id) throw new Error(`${sourceName}: ${kind} record is missing id`);
    const prior = target.get(record.id);
    if (!prior) {
      target.set(record.id, { record, source: sourceName });
      continue;
    }
    if (stableString(prior.record) !== stableString(record)) {
      throw new Error(`${sourceName}: ${kind} ID collision '${record.id}' differs from record already supplied by ${prior.source}`);
    }
  }
}

function rootTimelines(dataset) {
  const childIds = new Set(dataset.timelines.flatMap((timeline) => timeline.timelineIds ?? []));
  const roots = dataset.timelines.filter((timeline) => !childIds.has(timeline.id));
  return roots.length ? roots : dataset.timelines;
}

function uniqueTimelineId(occupied) {
  let id = `timeline-composite-${randomUUID()}`;
  while (occupied.has(id)) id = `timeline-composite-${randomUUID()}`;
  return id;
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  usage();
}

if (options && (!options.out || options.inputs.length < 2)) {
  usage();
} else if (options) {
  try {
    const nodes = new Map();
    const claims = new Map();
    const timelines = new Map();
    const rootTimelineIds = [];
    const sourceSummary = [];

    for (const input of options.inputs) {
      const path = resolve(input);
      const sourceName = basename(path);
      const dataset = JSON.parse(await readFile(path, "utf8"));
      if (dataset.schema !== "nobodyworld.epoch" || dataset.version !== 1) throw new Error(`${sourceName}: expected nobodyworld.epoch version 1`);
      if (!Array.isArray(dataset.nodes) || !Array.isArray(dataset.claims) || !Array.isArray(dataset.timelines)) throw new Error(`${sourceName}: nodes, claims, and timelines must be arrays`);

      mergeRecords(nodes, dataset.nodes, "node", sourceName);
      mergeRecords(claims, dataset.claims, "claim", sourceName);
      mergeRecords(timelines, dataset.timelines, "timeline", sourceName);
      const roots = rootTimelines(dataset);
      rootTimelineIds.push(...roots.map((timeline) => timeline.id));
      sourceSummary.push({ file: sourceName, roots: roots.length, nodes: dataset.nodes.length, claims: dataset.claims.length, timelines: dataset.timelines.length });
    }

    const parentId = uniqueTimelineId(new Set(timelines.keys()));
    const now = new Date().toISOString();
    const parent = {
      id: parentId,
      title: options.title,
      description: options.description,
      nodeIds: [],
      timelineIds: [...new Set(rootTimelineIds)],
      queryTags: [],
      featured: true,
      createdAt: now,
      updatedAt: now,
    };
    timelines.set(parentId, { record: parent, source: "composite" });

    const output = {
      schema: "nobodyworld.epoch",
      version: 1,
      title: options.title,
      description: options.description,
      exportedAt: now,
      nodes: [...nodes.values()].map(({ record }) => record),
      claims: [...claims.values()].map(({ record }) => record),
      timelines: [...timelines.values()].map(({ record }) => record),
    };

    await writePortableOutput(resolve(options.out), `${JSON.stringify(output, null, 2)}\n`);
    console.log(`Wrote ${options.out}`);
    console.log(`Composite parent timeline: ${parentId}`);
    console.log(`Counts: ${output.nodes.length} nodes · ${output.claims.length} claims · ${output.timelines.length} timelines`);
    for (const source of sourceSummary) console.log(`- ${source.file}: ${source.nodes} nodes · ${source.claims} claims · ${source.timelines} timelines · ${source.roots} root timeline(s)`);
    console.log("Identical shared IDs were deduplicated. Conflicting shared IDs abort composition. No semantic/name-based identity merge was performed; use EPOCH import reconciliation for that.");
  } catch (error) {
    console.error(`Composition failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
