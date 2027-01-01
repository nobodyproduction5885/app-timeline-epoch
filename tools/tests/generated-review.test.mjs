import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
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
  assert.match(read(0, "review.html"), /Namesake review/);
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
