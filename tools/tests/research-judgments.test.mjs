import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { packet, reconcile } from "../qualification/research-judgments.mjs";

test("blinded packets bind unordered pairs to exact records and withhold scores, labels and ranks", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "epoch-pairs-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const save = (name, value) => writeFile(join(dir, name), JSON.stringify(value));
  const digest = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
  const dataset = { nodes: ["a", "b", "c"].map((id) => ({ id, title: id })), claims: [] };
  const labels = { labels: { question: "Which accounts disagree?", positives: ["secret"] }, dismissed: [] };
  const run = { id: "sample", size: 513, inputSha256: digest(dataset), labelsSha256: digest(labels),
    byBudget: { 12: { unjudged: 1 } }, review: [
      { pair: ["a", "b"], judgment: "unjudged", rank: 2, reason: "secret", score: 0.64 },
      { pair: ["a", "c"], judgment: "hit" },
    ] };
  const report = { protocol: { suite: "validation" }, runs: [run],
    totals: [{ size: 513, budget: 12, micro: { unjudged: 1 } }] };
  await save("sample-513.epoch.json", dataset);
  await save("sample-labels.json", labels);
  await save("research.json", report);
  const original = await packet(join(dir, "research.json"));
  assert.doesNotMatch(JSON.stringify(original), /secret|score|rank|unjudged/);
  assert.equal(original.cases[0].pairs.length, 1);
  const saved = JSON.parse(JSON.stringify(original));
  Object.assign(saved.cases[0].pairs[0], { relevant: true, reason: "Contradictory accounts" });
  assert.equal(reconcile(original, saved, structuredClone(saved)).agreed, 1);
  run.review.reverse();
  run.review[1].pair.reverse();
  await save("research.json", report);
  assert.deepEqual(await packet(join(dir, "research.json")), original);
  await save("sample-labels.json", { ...labels, dismissed: [["a", "c"]] });
  await assert.rejects(packet(join(dir, "research.json")));
});

test("a disagreement stays open and missing or edited records are rejected", () => {
  const original = { cases: [{ question: "When?", pairs: [{ key: "a", relevant: null, reason: "" }] }] };
  const fill = (value) => {
    const copy = structuredClone(original);
    Object.assign(copy.cases[0].pairs[0], { relevant: value, reason: "Evidence" });
    return copy;
  };
  assert.equal(reconcile(original, fill(true), fill(false)).rows[0].consensus, null);
  assert.equal(reconcile(original, fill(false), fill(false)).rows[0].consensus, false);
  assert.throws(() => reconcile(original, original, fill(true)), /Missing judgment/);
  const edited = fill(true);
  edited.cases[0].question = "Where?";
  assert.throws(() => reconcile(original, edited, fill(true)), /modified/);
});
