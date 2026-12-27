#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { writePortableOutput } from "./epoch-portable-output.mjs";
import { resolve, basename } from "node:path";
import { normalizeEpochImport } from "./simple-event-converter.mjs";

const [input, output] = process.argv.slice(2);
if (!input || !output || process.argv.length !== 4) {
  console.error("Usage: node tools/epoch-from-events.mjs <events.json> <timeline.epoch.json>");
  process.exitCode = 2;
} else {
  try {
    const raw = await readFile(resolve(input), "utf8");
    const title = basename(input).replace(/\.json$/i, "");
    const dataset = normalizeEpochImport(JSON.parse(raw), title);
    // Never overwrite a caller-owned file; review and replacement are separate decisions.
    await writePortableOutput(resolve(output), JSON.stringify(dataset, null, 2) + "\n");
    console.log(`Wrote ${output}: ${dataset.nodes.length} entries, ${dataset.timelines.length} timeline(s), ${dataset.claims.length} asserted connections`);
    console.log("Preview the generated file in EPOCH before importing; no causal relationships are inferred.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
