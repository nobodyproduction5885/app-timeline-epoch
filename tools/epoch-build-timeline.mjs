#!/usr/bin/env node

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { writePortableOutput } from "./epoch-portable-output.mjs";
import { resolve } from "node:path";

function usage() {
  console.error(`Usage:
  node tools/epoch-build-timeline.mjs <input.epoch.json> --out <output.epoch.json> --title <title>
    [--description <text>]
    [--tag <tag>]... [--kind <kind>]...
    [--year-from <year>] [--year-to <year>] [--text <substring>]
    [--query-tag <tag>]... [--include-timeline <id-or-exact-title>]...
    [--featured]`);
  process.exitCode = 2;
}

function parseArgs(argv) {
  const options = { input: "", out: "", title: "", description: "", tags: [], kinds: [], yearFrom: null, yearTo: null, text: "", queryTags: [], includeTimelines: [], featured: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out") options.out = argv[++index] ?? "";
    else if (arg === "--title") options.title = argv[++index] ?? "";
    else if (arg === "--description") options.description = argv[++index] ?? "";
    else if (arg === "--tag") options.tags.push(argv[++index] ?? "");
    else if (arg === "--kind") options.kinds.push(argv[++index] ?? "");
    else if (arg === "--year-from") options.yearFrom = Number(argv[++index]);
    else if (arg === "--year-to") options.yearTo = Number(argv[++index]);
    else if (arg === "--text") options.text = argv[++index] ?? "";
    else if (arg === "--query-tag") options.queryTags.push(argv[++index] ?? "");
    else if (arg === "--include-timeline") options.includeTimelines.push(argv[++index] ?? "");
    else if (arg === "--featured") options.featured = true;
    else if (arg?.startsWith("--")) throw new Error(`Unknown option ${arg}`);
    else if (!options.input) options.input = arg ?? "";
    else throw new Error(`Unexpected argument ${arg}`);
  }
  options.tags = options.tags.map((value) => value.trim().toLowerCase()).filter(Boolean);
  options.kinds = options.kinds.map((value) => value.trim().toLowerCase()).filter(Boolean);
  options.queryTags = options.queryTags.map((value) => value.trim().toLowerCase()).filter(Boolean);
  options.includeTimelines = options.includeTimelines.filter(Boolean);
  if (options.yearFrom !== null && !Number.isFinite(options.yearFrom)) throw new Error("year-from must be numeric");
  if (options.yearTo !== null && !Number.isFinite(options.yearTo)) throw new Error("year-to must be numeric");
  if (options.yearFrom !== null && options.yearTo !== null && options.yearTo < options.yearFrom) throw new Error("year-to cannot be earlier than year-from");
  return options;
}

function nodeMatches(node, options) {
  if (options.tags.length) {
    const tags = new Set((node.tags ?? []).map((tag) => String(tag).trim().toLowerCase()));
    if (!options.tags.every((tag) => tags.has(tag))) return false;
  }
  if (options.kinds.length && !options.kinds.includes(String(node.kind).toLowerCase())) return false;

  if (options.yearFrom !== null || options.yearTo !== null) {
    const start = typeof node.yearStart === "number" ? node.yearStart : typeof node.yearEnd === "number" ? node.yearEnd : null;
    const end = typeof node.yearEnd === "number" ? node.yearEnd : typeof node.yearStart === "number" ? node.yearStart : null;
    if (start === null || end === null) return false;
    if (options.yearFrom !== null && end < options.yearFrom) return false;
    if (options.yearTo !== null && start > options.yearTo) return false;
  }

  if (options.text) {
    const haystack = [node.title, node.description, ...(node.aliases ?? []), ...(node.tags ?? [])].join(" ").toLowerCase();
    if (!haystack.includes(options.text.toLowerCase())) return false;
  }
  return true;
}

function resolveTimelineSelector(dataset, selector) {
  const matches = dataset.timelines.filter((timeline) => timeline.id === selector || timeline.title === selector);
  if (!matches.length) throw new Error(`No timeline matches '${selector}' by ID or exact title`);
  if (matches.length > 1) throw new Error(`Timeline selector '${selector}' is ambiguous; use the exact ID`);
  return matches[0].id;
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  usage();
}

if (options && (!options.input || !options.out || !options.title.trim())) {
  usage();
} else if (options) {
  try {
    const dataset = JSON.parse(await readFile(resolve(options.input), "utf8"));
    if (dataset.schema !== "nobodyworld.epoch" || dataset.version !== 1 || !Array.isArray(dataset.nodes) || !Array.isArray(dataset.timelines)) throw new Error("Expected nobodyworld.epoch version 1 dataset");

    const nodeIds = dataset.nodes.filter((node) => nodeMatches(node, options)).map((node) => node.id);
    const timelineIds = [...new Set(options.includeTimelines.map((selector) => resolveTimelineSelector(dataset, selector)))];
    const now = new Date().toISOString();
    const occupied = new Set(dataset.timelines.map((timeline) => timeline.id));
    let id = `timeline-derived-${randomUUID()}`;
    while (occupied.has(id)) id = `timeline-derived-${randomUUID()}`;

    const timeline = {
      id,
      title: options.title.trim(),
      description: options.description.trim() || `Derived timeline created from portable EPOCH filters. ${nodeIds.length} direct nodes selected.`,
      nodeIds,
      timelineIds,
      queryTags: [...new Set(options.queryTags)],
      featured: options.featured,
      createdAt: now,
      updatedAt: now,
    };

    const output = { ...dataset, exportedAt: now, timelines: [...dataset.timelines, timeline] };
    await writePortableOutput(resolve(options.out), `${JSON.stringify(output, null, 2)}\n`);
    console.log(`Wrote ${options.out}`);
    console.log(`Timeline ${timeline.title} (${timeline.id})`);
    console.log(`${nodeIds.length} direct node matches · ${timelineIds.length} nested timelines · ${timeline.queryTags.length} live query tags`);
    if (options.yearFrom !== null || options.yearTo !== null) console.log("Year filters use interval overlap: a ranged node is selected when its temporal range intersects the requested range.");
    if (!nodeIds.length && !timelineIds.length && !timeline.queryTags.length) console.log("Warning: the new timeline has no membership rule or content.");
  } catch (error) {
    console.error(`Timeline build failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
