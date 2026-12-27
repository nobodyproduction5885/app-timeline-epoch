import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import test from "node:test";
import { resolveTimeline } from "../resolve-timeline.mjs";

test("portable and preview timeline views retain normalized membership and chronological order", () => {
  const { dataset, expected } = JSON.parse(readFileSync(new URL("./fixtures/timeline-parity.json", import.meta.url)));
  const view = resolveTimeline(dataset, "root");
  const ids = rows => rows.map(row => row.id);
  assert.deepEqual({ nodes: ids(view.nodes), timelines: ids(view.timelines), claims: ids(view.claims), memberships: view.memberships }, expected);
  dataset.timelines[1].timelineIds.push("root");
  assert.deepEqual(ids(resolveTimeline(dataset, "root").nodes), expected.nodes);
  dataset.timelines[0].timelineIds.push("missing");
  assert.throws(() => resolveTimeline(dataset, "root"), /missing/);
});

test("portable trail visits dated siblings before undated siblings at each depth", () => {
  const { dataset, expectedTrail } = JSON.parse(readFileSync(new URL("./fixtures/timeline-parity.json", import.meta.url)));
  const dir = mkdtempSync(join(tmpdir(), "epoch-trail-test-"));
  try {
    const file = join(dir, "fixture.epoch.json");
    writeFileSync(file, JSON.stringify(dataset), { flag: "wx" });
    const cli = fileURLToPath(new URL("../nw-epoch.mjs", import.meta.url));
    const trail = JSON.parse(execFileSync(process.execPath, [cli, "query", file, "trail", "--start", "a", "--direction", "forward", "--max-depth", "1", "--min-confidence", "0", "--json"], { encoding: "utf8" }));
    assert.deepEqual(trail.nodes.map(row => row.node.id), expectedTrail);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
