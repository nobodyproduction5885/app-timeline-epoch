#!/usr/bin/env node
/**
 * Add exactly one user-authored event to a COPY of an EPOCH portable dataset.
 * Does not connect facts, use the native database, or modify the input file.
 */
import { readFile, stat } from "node:fs/promises";
import { writePortableOutput } from "./epoch-portable-output.mjs";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

function parse(argv) {
  if (argv.length < 4) throw new Error("Usage: epoch-add-event <input.epoch.json> <new.epoch.json> --title <text> [--year <integer>] [--description <text>] [--timeline <existing-id>] [--tag <text> ...]");
  const [input, output, ...flags] = argv;
  const opts = { input: resolve(input), output: resolve(output), title: "", description: "", year: null, timeline: "", tags: [] };
  for (let index = 0; index < flags.length; index += 2) {
    const key = flags[index], value = flags[index + 1];
    if (!key || !value) throw new Error("Every flag requires a nonempty value.");
    if (key === "--title") opts.title = value.trim();
    else if (key === "--year") {
      if (!/^-?\d+$/.test(value)) throw new Error("Year must be a signed integer.");
      const year = Number(value);
      if (!Number.isSafeInteger(year) || year < -1_000_000 || year > 1_000_000) throw new Error("Year outside the EPOCH v1 range.");
      opts.year = year;
    } else if (key === "--description") opts.description = value;
    else if (key === "--timeline") opts.timeline = value;
    else if (key === "--tag") opts.tags.push(value.trim());
    else throw new Error(`Unknown option: ${key}`);
  }
  if (!opts.title || opts.title.length > 240) throw new Error("Title must contain 1–240 characters.");
  if (opts.description.length > 10000) throw new Error("Description too long.");
  if (opts.tags.length > 50 || opts.tags.some(tag => !tag || tag.length > 120)) throw new Error("Tags must be 1–120 characters, at most 50.");
  if (opts.input === opts.output) throw new Error("Output must be a new file, not the input.");
  return opts;
}

async function main() {
  const args = parse(process.argv.slice(2));
  if ((await stat(args.input)).size > 50_000_000) throw new Error("Input dataset is too large for portable event editing (50 MB).");
  const data = JSON.parse(await readFile(args.input, "utf8"));
  if (data?.schema !== "nobodyworld.epoch" || data.version !== 1 ||
      !Array.isArray(data.nodes) || !Array.isArray(data.claims) || !Array.isArray(data.timelines)) {
    throw new Error("Expected a full EPOCH v1 dataset. Convert a simple event-list JSON file first.");
  }
  const timeline = args.timeline ? data.timelines.find(entry => entry.id === args.timeline) : null;
  if (args.timeline && !timeline) throw new Error("Unknown timeline ID. Event not written.");
  const stamp = new Date().toISOString();
  const id = `epoch-cli-event-${randomUUID()}`;
  data.nodes.push({
    id,
    kind: "event",
    title: args.title,
    description: args.description,
    yearStart: args.year,
    yearEnd: null,
    dateStart: null,
    dateEnd: null,
    temporalPrecision: args.year === null ? "unknown" : "year",
    temporalCertainty: args.year === null ? 0 : 1,
    aliases: [],
    tags: [...new Set(args.tags)],
    metadata: { sourceFormat: "epoch-cli-event-v1" },
    createdAt: stamp,
    updatedAt: stamp,
  });
  // Timeline membership must be an explicit caller choice.
  if (timeline) {
    timeline.nodeIds.push(id);
    timeline.updatedAt = stamp;
  }
  // Exclusive create, never in-place; the native importer remains authoritative.
  await writePortableOutput(args.output, JSON.stringify(data, null, 2) + "\n");
  process.stdout.write(`Added event ${id} to ${args.output} (${timeline ? "explicit timeline" : "global graph only"}).\n`);
  process.stdout.write("Review and import the new portable file in the native EPOCH desktop app.\n");
}

main().catch(error => {
  process.stderr.write(`EPOCH add-event: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
