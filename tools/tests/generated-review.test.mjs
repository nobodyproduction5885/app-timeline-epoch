import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { buildIndex } from "../epoch-discovery-index.mjs";
import { auditFixture } from "../qualification/review-discovery.mjs";
import { generateFixture } from "../epoch-generate-fixture.mjs";
import { reviewCase } from "../qualification/review-case.mjs";
import { extractTimeline } from "../epoch-extract-timeline.mjs";
import { renderReview } from "../qualification/review-report.mjs";

const root = resolve(import.meta.dirname, "../..");
const run = (...args) => spawnSync(process.execPath, [join(root, "tools/qualification/review.mjs"), ...args], {
  cwd: root, encoding: "utf8", timeout: 90000, windowsHide: true,
});

test("seeded review produces repeatable evidence in independent folders", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "epoch-generated-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const seed of [42, 42, 43]) {
    const result = run("--seed", String(seed), "--out", dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /12\/12 checks passed/);
  }
  const folders = readdirSync(dir).sort();
  assert.equal(folders.length, 3);
  const read = (index, name) => readFileSync(join(dir, folders[index], name), "utf8");
  for (const name of ["summary.json", "harbour.epoch.json", "selected.epoch.json", "513.epoch.json", "review.html"]) {
    assert.equal(read(0, name), read(1, name));
    assert.notEqual(read(0, name), read(2, name));
  }
  const report = JSON.parse(read(0, "summary.json"));
  assert.equal(report.passed, report.total);
  assert.equal(report.seed, 42);
  assert.equal(report.metrics.strongest, 0.855);
  const html = read(0, "review.html");
  assert.match(html, /Namesake review/);
  assert.match(html, /A[.] Reed [(]keeper[)]/);
  assert.match(html, /A[.] Reed [(]printer[)]/);
  assert.match(html, /Why pairs surfaced/);
  assert.match(html, /130,816 possible pairs checked/);
  assert.match(html, /131,328 possible pairs checked/);
  assert.equal(report.metrics.discovery[512].possible + report.metrics.discovery[513].possible, 262144);
});

test("invalid seeds and in-checkout outputs fail before generation", () => {
  for (const seed of ["-1", "0.5", "4294967296", ""]) {
    const result = run("--seed=" + seed);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Expected --seed/);
  }
  assert.match(run("--out", root).stderr, /outside the checkout/);
});

test("ambiguous timeline titles require an explicit ID", () => {
  const { dataset } = reviewCase(0);
  dataset.timelines[1].title = dataset.timelines[0].title;
  assert.throws(() => extractTimeline(dataset, "Harbour records"), /Ambiguous timeline title/);
  assert.equal(extractTimeline(dataset, "log").output.timelines.length, 1);
});

test("failed checks and fictional content are escaped in the offline page", () => {
  const { dataset } = reviewCase(0);
  dataset.title = "<script>bad()</script>";
  const html = renderReview({ seed: 0, passed: 0, total: 1, metrics: {},
    checks: [{ name: "Test", passed: false, detail: "<img src=x>" }] }, dataset);
  assert.match(html, /FAIL/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<script|<img/);
});

test("full discovery review catches a wrong reason beyond the CLI sample", () => {
  const graph = generateFixture({ seed: 43, nodes: 513, claims: 1024, timelines: 12 });
  const settings = { bucketCap: 200, chronologicalNeighbors: 8 };
  const sample = buildIndex(graph, settings);
  const full = buildIndex(graph, settings, 513 * 512 / 2);
  assert.equal(sample.sampleCandidates.length, 50);
  assert.deepEqual(sample.sampleCandidates, full.sampleCandidates.slice(0, 50));
  const counts = auditFixture(graph, full);
  assert.equal(counts.possible, 131328);
  assert.ok(counts.tagOnly && counts.chronologyOnly && counts.both && counts.suppressed);
  const last = full.sampleCandidates.at(-1);
  last.reasons = ["tag:bogus"];
  assert.throws(() => auditFixture(graph, full), /Incorrect reasons/);
  full.sampleCandidates.pop();
  full.candidatePairsAfterExistingClaims--;
  assert.throws(() => auditFixture(graph, full), /Missing candidate/);
});

test("full discovery review catches reversed duplicates, existing pairs and invalid endpoints", () => {
  const graph = generateFixture({ seed: 42, nodes: 512, claims: 1024, timelines: 12 });
  const full = buildIndex(graph, { bucketCap: 200, chronologicalNeighbors: 8 }, 512 * 511 / 2);
  const first = full.sampleCandidates[0];
  const original = structuredClone(full.sampleCandidates.at(-1));
  const last = full.sampleCandidates.at(-1);
  Object.assign(last, { leftId: first.rightId, rightId: first.leftId });
  assert.throws(() => auditFixture(graph, full), /Duplicate candidate/);
  last.leftId = "absent";
  assert.throws(() => auditFixture(graph, full), /Invalid endpoints/);
  const claim = graph.claims.find((c) => Math.abs(
    graph.nodes.findIndex((n) => n.id === c.subjectId) - graph.nodes.findIndex((n) => n.id === c.objectId)
  ) <= 8);
  full.sampleCandidates.pop();
  full.sampleCandidates.push({ leftId: claim.objectId, rightId: claim.subjectId, reasons: [] });
  // Keep the original pair as well so suppression is the only defect.
  full.sampleCandidates.push(original);
  full.candidatePairsAfterExistingClaims++;
  assert.throws(() => auditFixture(graph, full), /Existing connection returned/);
});
