#!/usr/bin/env node
/**
 * EPOCH's single portable CLI entry.
 *
 * Dispatches to existing domain-owned Node tools. Never writes to SQLite,
 * starts Tauri, installs dependencies, or implicitly approves an import.
 * Named commands are a stable source-checkout interface, not PATH registration.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const tools = join(root, "tools");
const table = Object.freeze({
  "from-events": "epoch-from-events.mjs",
  "add-event": "epoch-add-event.mjs",
  "inspect": "epoch-dataset-inspector.mjs",
  "quality": "epoch-quality-report.mjs",
  "query": "epoch-query.mjs",
  "atlas": "epoch-timeline-atlas.mjs",
  "build-timeline": "epoch-build-timeline.mjs",
  "extract-timeline": "epoch-extract-timeline.mjs",
  "import-preview": "epoch-import-preview.mjs",
  "namespace": "epoch-namespace.mjs",
  "compose": "epoch-compose.mjs",
  "discovery-index": "epoch-discovery-index.mjs",
  "generate-fixture": "epoch-generate-fixture.mjs",
});

function usage() {
  process.stdout.write(`nw-epoch — EPOCH's local portable-file interface

Usage:
  node tools/nw-epoch.mjs <command> [arguments...]

Commands:
  from-events <events.json> <new.epoch.json>   Build one reviewable timeline
  add-event <in.epoch.json> <new.epoch.json> --title <text> [--year <int>]
                                               Append one event to a NEW portable file
  inspect <dataset.epoch.json>                 Validate and summarize a dataset
  quality <dataset.epoch.json>                 Evidence/provenance quality report
  query <dataset.epoch.json> <trail|path> ...  Explore a portable graph
  atlas <dataset.epoch.json>                   Describe timeline relationships
  build-timeline ...                          Create a filtered portable timeline
  extract-timeline ...                        Extract a resolved timeline
  import-preview <current> <incoming>          Preview without importing
  namespace ... | compose ...                 Safely prepare multi-source files
  discovery-index <dataset.epoch.json>         Offline discovery diagnostics
  generate-fixture --out <new.epoch.json> ...  Synthetic benchmark data only
  verify                                      Run portable tests and two fixtures
  --version | --help

Scope: portable files only. EPOCH Rust/SQLite remains the sole desktop
authority. Native import still requires preview and explicit approval.
No global CLI registration, network service, or automatic causal assertions.
`);
}

function invokeNode(args) {
  const result = spawnSync(process.execPath, args, {
    cwd: process.cwd(),
    stdio: "inherit",
    shell: false,
    timeout: 300_000,
    windowsHide: false,
  });
  if (result.error) {
    process.stderr.write(`EPOCH CLI failed: ${result.error.message}\n`);
    return 1;
  }
  if (result.signal) {
    process.stderr.write(`EPOCH CLI interrupted by ${result.signal}.\n`);
    return 1;
  }
  return result.status ?? 1;
}

const [command, ...args] = process.argv.slice(2);
if (!command || command === "--help" || command === "help" || command === "-h") {
  usage();
} else if (command === "--version" || command === "-v") {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  process.stdout.write(`${pkg.name} ${pkg.version}\n`);
} else if (command === "verify") {
  if (args.length) {
    process.stderr.write("verify takes no arguments.\n");
    process.exitCode = 2;
  } else {
    const tests = readdirSync(join(tools, "tests"))
      .filter((entry) => entry.endsWith(".test.mjs"))
      .sort()
      .map((entry) => join(tools, "tests", entry));
    const stages = [
      ["--test", ...tests],
      [join(tools, table.inspect), join(root, "examples", "zero-to-computing.epoch.json")],
      [join(tools, table.inspect), join(root, "examples", "zero-origins-competing-trails.epoch.json")],
      [join(tools, table.quality), join(root, "examples", "zero-origins-competing-trails.epoch.json")],
    ];
    for (const stage of stages) {
      const exit = invokeNode(stage);
      if (exit !== 0) {
        process.exitCode = exit;
        break;
      }
    }
  }
} else if (Object.hasOwn(table, command)) {
  const script = join(tools, table[command]);
  if (!existsSync(script)) {
    process.stderr.write(`Missing reviewed CLI implementation: ${script}\n`);
    process.exitCode = 1;
  } else {
    process.exitCode = invokeNode([script, ...args]);
  }
} else {
  process.stderr.write(`Unknown nw-epoch command: ${command}\n`);
  usage();
  process.exitCode = 2;
}
