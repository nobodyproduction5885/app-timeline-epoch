#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, isAbsolute, sep } from "node:path";
import { parseArgs } from "node:util";
import { buildIndex } from "../epoch-discovery-index.mjs";
import { auditFixture } from "./review-discovery.mjs";
import { generateFixture } from "../epoch-generate-fixture.mjs";
import { extractTimeline } from "../epoch-extract-timeline.mjs";
import { reviewCase } from "./review-case.mjs";
import { renderReview } from "./review-report.mjs";

const tools = resolve(import.meta.dirname, "..");
const root = resolve(tools, "..");

function run(tool, args, expected = 0) {
  const result = spawnSync(process.execPath, [join(tools, "epoch-" + tool + ".mjs"), ...args], {
    encoding: "utf8", timeout: 30000, windowsHide: true,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, expected, tool + " exited " + result.status + " " + (result.stderr || result.stdout).slice(0, 400));
  return result;
}

const json = (tool, args, expected) => JSON.parse(run(tool, [...args, "--json"], expected).stdout);
const serialize = (data) => JSON.stringify(data, null, 2) + "\n";
const digest = (text) => createHash("sha256").update(text).digest("hex");
const ids = (records) => records.map((record) => record.id);

async function main() {
  const { values } = parseArgs({ options: {
    suite: { type: "string" }, seed: { type: "string", default: "42" }, out: { type: "string" }, research: { type: "boolean" }, compare: { type: "string" },
  } });
  if (values.suite !== undefined && (!values.research || !["development", "audit", "validation"].includes(values.suite))) {
    throw new Error("Use --research --suite development, audit or validation");
  }
  if (values.compare !== undefined && (!values.research || !values.compare)) {
    throw new Error("--compare requires --research and a saved research.json file");
  }
  const seed = Number(values.seed);
  if (!/^(0|[1-9]\d*)$/.test(values.seed) || seed > 4294967295) throw new Error("Expected --seed 0..4294967295");
  const parent = await realpath(values.out ?? tmpdir());
  const rel = relative(await realpath(root), parent);
  if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)) throw new Error("Choose a directory outside the checkout");
  const dir = await mkdtemp(join(parent, "epoch-review-" + seed + "-"));
  console.log("Review folder", dir);
  const file = (name) => join(dir, name);
  // Only synthetic evidence in this fresh directory. The portable CLIs retain atomic publication.
  const write = (name, text) => writeFile(file(name), text, { flag: "wx", mode: 0o600 });
  const save = (name, data) => write(name, serialize(data));
  if (values.research) {
    const { researchReview } = await import("./research.mjs");
    const summary = await researchReview({ seed, suite: values.suite, write, save, compare: values.compare });
    for (const row of summary.totals) {
      console.log(row.size, "budget", row.budget, "hits", row.micro.tp, "false positives", row.micro.fp,
        "unjudged", row.micro.unjudged, row.targetMet === null ? "of " + row.slots + " slots" : row.targetMet ? "targets met" : "targets missed");
    }
    console.log(summary.protocol.purpose, file("research.html"));
    return;
  }
  const { dataset, incoming } = reviewCase(seed);
  const input = file("harbour.epoch.json");
  const output = file("selected.epoch.json");
  await save("harbour.epoch.json", dataset);
  await save("signature.epoch.json", incoming);
  const checks = [];
  const metrics = { discovery: {} };
  async function check(name, fn) {
    try {
      const detail = await fn();
      checks.push({ name, passed: true, detail });
    } catch (error) {
      checks.push({ name, passed: false, detail: error.message.slice(0, 600) });
      console.error(name, error.message);
      process.exitCode = 1;
    }
  }

  await check("Archive integrity", () => {
    const report = json("dataset-inspector", [input]);
    assert.equal(report.valid, true);
    assert.deepEqual(report.counts, { nodes: 5, claims: 5, timelines: 3, evidence: 2 });
    return "Five identities, five claims and two source documents across three timelines.";
  });
  await check("Evidence gaps", async () => {
    const quality = json("quality-report", [input]);
    await save("quality.json", quality);
    metrics.coveragePercent = quality.evidence.claimCoveragePercent;
    assert.equal(metrics.coveragePercent, 40);
    assert.equal(quality.claimPosture.disputed, 1);
    assert.equal(quality.claimPosture.rejected, 1);
    return "Two claims cite evidence. One disputed and one rejected claim remain visible.";
  });
  await check("Namesake review", async () => {
    const preview = json("import-preview", ["--base", input, "--incoming", file("signature.epoch.json")]);
    await save("preview.json", preview);
    assert.equal(preview.commitWouldBeBlocked, false);
    assert.deepEqual(preview.exactMatches, []);
    const matches = preview.candidateConnections.filter((c) => c.potentialDuplicateIdentity);
    assert.deepEqual(matches.map((c) => c.existingId).sort(), ["keeper", "printer"]);
    assert.ok(matches.every((c) => c.relation === "associated_with"));
    return "Both A. Reed records remain candidates. Neither was merged.";
  });
  await check("Ambiguous title", () => {
    for (const args of [["trail", "--start", "A. Reed"], ["path", "--start", "plan", "--end", "A. Reed"]]) {
      assert.match(run("query", [input, ...args, "--json"], 1).stderr, /Ambiguous node title.*node ID/);
    }
    const trail = json("query", [input, "trail", "--start", "printer"]);
    assert.deepEqual(trail.nodes.map((item) => item.node.id), ["printer"]);
    assert.deepEqual(trail.claims, []);
    return "Title lookup requires an ID. The printer’s rejected link is excluded from traversal.";
  });
  await check("Timeline export", async () => {
    await save("selected.epoch.json", extractTimeline(dataset, "harbour", dataset.exportedAt).output);
    assert.equal(json("dataset-inspector", [output]).valid, true);
    const selected = JSON.parse(await readFile(output, "utf8"));
    assert.deepEqual(selected.nodes, ["plan", "trial", "opening", "keeper"].map((id) => dataset.nodes.find((node) => node.id === id)));
    assert.deepEqual(selected.claims, dataset.claims.filter((c) => c.id !== "mistake"));
    assert.deepEqual(selected.timelines, dataset.timelines.slice(0, 2));
    return "Nested records and tag matches resolve once. The undated keeper sorts last. Evidence and assertion provenance survive export.";
  });
  const path = (...args) => json("query", [input, "path", "--start", "plan", "--end", "opening", "--direction", "forward", ...args]);
  await check("Competing routes", () => {
    const shortest = path("--strategy", "shortest");
    const strongest = path("--strategy", "strongest");
    assert.deepEqual(ids(shortest.claims), ["shortcut"]);
    assert.deepEqual(ids(strongest.claims), ["sequence", "service"]);
    assert.deepEqual(ids(path("--provenance", "source_asserted").claims), ["sequence", "service"]);
    assert.equal(path("--status", "supported", "--max-depth", "1").found, false);
    metrics.shortest = shortest.pathConfidence;
    metrics.strongest = strongest.pathConfidence;
    assert.equal(metrics.shortest, 0.4);
    assert.equal(metrics.strongest, 0.855);
    return "The shortest route uses disputed influence. The stronger two-step route shows chronology only.";
  });
  await mkdir(file("invalid"));
  for (const [name, mutate, pattern] of [
    ["cycle", (d) => d.timelines[1].timelineIds.push("harbour"), /nesting cycle/],
    ["missing", (d) => d.timelines[0].timelineIds.push("absent"), /references missing timeline absent/],
    ["evidence", (d) => { d.claims.find((c) => c.id === "service").evidence[0].claimId = "sequence"; }, /nested under service/],
  ]) {
    await check("Reject " + name, async () => {
      const invalid = structuredClone(dataset);
      mutate(invalid);
      const nameOnDisk = "invalid/" + name + ".json";
      await save(nameOnDisk, invalid);
      const report = json("dataset-inspector", [file(nameOnDisk)], 1);
      assert.equal(report.valid, false);
      assert.match(report.errors.join(" "), pattern);
      return report.errors[0];
    });
  }
  for (const size of [512, 513]) {
    await check("Discovery at " + size + " nodes", async () => {
      const fixture = file(size + ".epoch.json");
      await save(size + ".epoch.json", generateFixture({ seed, nodes: size, claims: 1024, timelines: 12 }, dataset.exportedAt));
      const inspection = json("dataset-inspector", [fixture]);
      assert.deepEqual(inspection.counts, { nodes: size, claims: 1024, evidence: 0, timelines: 12 });
      const index = json("discovery-index", [fixture]);
      await save(size + "-index.json", index);
      const raw = await readFile(fixture, "utf8");
      const graph = JSON.parse(raw);
      const all = buildIndex(graph, { bucketCap: 200, chronologicalNeighbors: 8 }, size * (size - 1) / 2);
      assert.deepEqual(index, { ...all, sampleCandidates: all.sampleCandidates.slice(0, 50) });
      const counts = auditFixture(graph, all);
      metrics.discovery[size] = { ...counts, inputSha256: digest(raw) };
      metrics[size] = index.candidatePairsAfterExistingClaims;
      return counts.possible + " pairs checked. All " + metrics[size] + " candidates and their reasons matched.";
    });
  }
  await check("Read-only inputs", async () => {
    assert.equal(await readFile(input, "utf8"), serialize(dataset));
    assert.equal(await readFile(file("signature.epoch.json"), "utf8"), serialize(incoming));
    return "Both generated archive inputs are byte-for-byte unchanged.";
  });
  const passed = checks.filter((c) => c.passed).length;
  const report = { seed, inputSha256: digest(serialize(dataset)), passed, total: checks.length, metrics, checks };
  await save("summary.json", report);
  await write("review.html", renderReview(report, dataset));
  console.log(passed + "/" + checks.length + " checks passed", file("review.html"));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
