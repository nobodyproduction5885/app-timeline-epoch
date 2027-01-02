import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { traceLeads } from "../qualification/research.mjs";
import { validationCase } from "../qualification/research-validation.mjs";
import { compareResearch, measure, summarize } from "../qualification/research-measure.mjs";

const read = (file) => JSON.parse(readFileSync(new URL("../qualification/" + file + ".json", import.meta.url)));
const audit = read("audit");
const reserved = ["a","b","c"].flatMap((suffix) => read("validation-" + suffix));

test("new archives keep labels separate and have unique, unsuppressed judgments", () => {
  assert.equal(audit.length, 3);
  assert.equal(reserved.length, 12);
  const ids = new Set();
  for (const item of [...audit, ...reserved]) {
    const data = validationCase(item, 513, 43);
    const small = validationCase(item, 12, 43);
    assert.deepEqual(data.labels, small.labels);
    assert.deepEqual(data, validationCase(item, 513, 43));
    for (const { id } of data.dataset.nodes) {
      assert.ok(!ids.has(id));
      ids.add(id);
    }
    const input = JSON.stringify({ dataset: data.dataset, dismissed: data.dismissed });
    assert.ok(!input.includes(data.labels.question));
    for (const lead of data.labels.positives) assert.ok(lead.rationale && !input.includes(lead.rationale));
    const result = measure(data, { strategy: "indexed", generated: 0, rows: [] });
    assert.equal(result.byBudget[5].positives, 10);
    assert.ok(result.byBudget[5].negatives >= 20);
    assert.equal(result.byBudget[5].precision, null);
  }
});

test("empty positions still count against top-five yield", () => {
  const data = validationCase(audit[0], 513, 43);
  const result = measure(data, { strategy: "indexed", generated: 1,
    rows: [{ pair: data.labels.positives[0].pair, score: 0.7 }] });
  const [five, twelve] = summarize([12,513].map(size => ({ size, ...result })));
  assert.equal(five.micro.precision, 1);
  assert.equal(five.hitsPerSlot, 0.2);
  assert.equal(five.targetMet, null);
  assert.equal(twelve.targetMet, false);
});

test("the reserve replay rejects swapped labels, material or evaluator", () => {
  const data = validationCase(reserved[0], 513, 43);
  const result = measure(data, { strategy: "indexed", generated: 0, rows: [] });
  const runs = [12,513].map(size => ({ size, ...result, id: "example",
    inputSha256: "input", labelsSha256: "labels" }));
  const source = Object.fromEntries(["research-cases.mjs", "discovery-metrics.mjs", "example.json",
    "research-validation.mjs", "research-measure.mjs"].map((id) => [id, "original"]));
  const current = { runs, totals: summarize(runs), protocol: { edition: 2, files: ["example.json"] }, seed: 43, source };
  assert.deepEqual(compareResearch(structuredClone(current), current), current.totals);
  for (const edit of [
    (r) => { r.runs[0].labelsSha256 = "new"; },
    (r) => { r.source["example.json"] = "new"; },
    (r) => { r.source["research-measure.mjs"] = "new"; },
  ]) {
    const prior = structuredClone(current);
    edit(prior);
    assert.throws(() => compareResearch(prior, current), /changed/);
  }
});

test("compare tracks every missed lead through generation, scoring and the queue", () => {
  const data = validationCase(reserved[0], 513, 43);
  const run = (scores) => ({ id: "case", size: 513, ...measure(data, {
    strategy: "indexed", generated: scores.length,
    rows: scores.map((score, i) => ({ pair: data.labels.positives[i].pair, score })),
  }) });
  const before = { runs: [run([0.7, 0.34])] };
  const current = { protocol: { threshold: 0.35 }, runs: [run([0.6, 0.35, 0.2])] };
  assert.deepEqual(traceLeads(before, current), [
    { size: 513, from: "found", to: "found", count: 1 },
    { size: 513, from: "below floor", to: "found", count: 1 },
    { size: 513, from: "not generated", to: "below floor", count: 1 },
    { size: 513, from: "not generated", to: "not generated", count: 7 },
  ]);
  assert.deepEqual(current.runs[0].leads[1].previous, { outcome: "below floor", score: 0.34, rank: null });
  before.runs[0].leads[1].outcome = "not generated";
  assert.throws(() => traceLeads(before, current), /outcome disagrees/);
});
