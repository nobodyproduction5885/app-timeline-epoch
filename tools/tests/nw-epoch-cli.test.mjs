import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const executable = join(root, "tools/nw-epoch.mjs");
const sample = join(root, "examples/simple-events.json");

function run(...args) {
  return spawnSync(process.execPath, [executable, ...args], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    timeout: 60_000,
  });
}

test("portable EPOCH CLI offers one scoped entry and rejects unknown operations", () => {
  const help = run("--help");
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /nw-epoch.*local portable-file interface/s);
  assert.match(help.stdout, /Native import still requires preview/);
  const invalid = run("mutate-database");
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /Unknown nw-epoch command/);
});

test("portable CLI creates an inspectable timeline, never overwrites it", () => {
  const working = mkdtempSync(join(tmpdir(), "epoch-cli-acceptance-"));
  const output = join(working, "example.epoch.json");
  try {
    const converted = run("from-events", sample, output);
    assert.equal(converted.status, 0, converted.stderr);
    const bytes = readFileSync(output);
    const payload = JSON.parse(bytes.toString("utf8"));
    assert.equal(payload.schema, "nobodyworld.epoch");
    assert.equal(payload.claims.length, 0, "conversion must not fabricate connections");
    assert.equal(payload.nodes.length, 3);
    assert.equal(payload.timelines.length, 1);
    const inspected = run("inspect", output);
    assert.equal(inspected.status, 0, inspected.stderr);
    assert.match(inspected.stdout, /Status: VALID/);
    const collision = run("from-events", sample, output);
    assert.equal(collision.status, 1);
    assert.deepEqual(readFileSync(output), bytes, "existing bytes must be preserved");
  } finally {
    rmSync(working, { recursive: true, force: true });
  }
});

test("portable CLI cannot interpret an invalid dataset as valid", () => {
  const working = mkdtempSync(join(tmpdir(), "epoch-cli-invalid-"));
  const input = join(working, "invalid.json");
  const output = join(working, "invalid.epoch.json");
  try {
    writeFileSync(input, JSON.stringify({ events: [{ title: "Bad year", year: "2026" }] }));
    const result = run("from-events", input, output);
    assert.equal(result.status, 1);
    assert.equal(existsSync(output), false);
  } finally {
    rmSync(working, { recursive: true, force: true });
  }
});


test("portable add-event writes only a new file and requires explicit timeline membership", () => {
  const working = mkdtempSync(join(tmpdir(), "epoch-cli-append-"));
  try {
    const original = join(working, "original.epoch.json");
    const updated = join(working, "updated.epoch.json");
    assert.equal(run("from-events", sample, original).status, 0);
    const beforeBytes = readFileSync(original);
    const before = JSON.parse(beforeBytes.toString("utf8"));
    const timelineId = before.timelines[0].id;
    const result = run("add-event", original, updated,
      "--title", "Reviewed milestone", "--year", "-500",
      "--description", "A user-authored BCE event", "--timeline", timelineId,
      "--tag", "historical");
    assert.equal(result.status, 0, result.stderr);
    const after = JSON.parse(readFileSync(updated, "utf8"));
    assert.equal(after.nodes.length, before.nodes.length + 1);
    assert.equal(after.claims.length, before.claims.length);
    assert.equal(after.nodes.at(-1).yearStart, -500);
    assert.ok(after.timelines[0].nodeIds.includes(after.nodes.at(-1).id));
    assert.deepEqual(readFileSync(original), beforeBytes, "source dataset must remain untouched");
    const inspect = run("inspect", updated);
    assert.equal(inspect.status, 0, inspect.stderr);
    const collision = run("add-event", original, updated, "--title", "Overwrite attempt");
    assert.equal(collision.status, 1);
    assert.equal(JSON.parse(readFileSync(updated, "utf8")).nodes.length, after.nodes.length);
    const invalid = run("add-event", original, join(working, "invalid.epoch.json"),
      "--title", "Unknown membership", "--timeline", "not-a-timeline");
    assert.equal(invalid.status, 1);
    assert.equal(existsSync(join(working, "invalid.epoch.json")), false);
  } finally {
    rmSync(working, { recursive: true, force: true });
  }
});
