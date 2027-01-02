import assert from "node:assert/strict";
import test from "node:test";
import { cases, protocol, researchCase } from "../qualification/research-cases.mjs";
import { measure, summarize, compareResearch } from "../qualification/research-measure.mjs";
import { researchPage } from "../qualification/research-report.mjs";

test("each research question has conflicting attributed accounts, controls and unlabeled scorer inputs", () => {
  assert.equal(cases.length, 4);
  for (const item of cases) {
    const small = researchCase(item, 12, 43);
    const large = researchCase(item, 513, 43);
    assert.deepEqual(large, researchCase(item, 513, 43));
    assert.deepEqual(large.labels, small.labels);
    assert.equal(small.labels.positives.length, 8);
    assert.equal(small.labels.negatives.length, 37);
    assert.equal(large.dataset.nodes.length, 513);
    assert.deepEqual(large.dataset.nodes.filter((n) => n.id.length === 1), small.dataset.nodes);
    const accounts = small.dataset.claims.filter((c) => c.status === "disputed");
    assert.equal(accounts.length, 2);
    assert.equal(new Set(accounts.map((c) => c.evidence[0].quote)).size, 2);
    assert.ok(accounts.every((c) => c.provenance === "source_asserted" && c.evidence[0].claimId === c.id));
    assert.ok(small.dataset.nodes.some((n) => n.yearStart === null));
    const input = JSON.stringify(large.dataset);
    assert.ok(!input.includes(item.question));
    for (const { rationale } of large.labels.positives) assert.ok(!input.includes(rationale));
    for (const size of protocol.sizes) {
      const archive = researchCase(item, size, 43);
      assert.equal(new Set(archive.dataset.nodes.map((n) => n.id)).size, size);
    }
  }
});

function mock() {
  const data = researchCase(cases[0], 513, 43);
  const rows = [["d", "b", 0.9], ["a", "i", 0.8], ["a", "g", 0.7],
    ["c", "e", 0.6], ["c", "g", 0.5], ["f", "g", 0.35], ["d", "h", 0.34]]
    .map(([a, b, score]) => ({ pair: [a,b], score, reason: "<script>unsafe</script>" }));
  return { data, output: { strategy: "indexed", generated: rows.length + 1, skippedBuckets: 0, rows } };
}

test("counts the score boundary, unknown judgments and misses without double counting", () => {
  const { data, output } = mock();
  const run = measure(data, output);
  const five = run.byBudget[5];
  assert.deepEqual([five.tp, five.fp, five.unjudged, five.generatedPositive], [3, 1, 1, 5]);
  assert.equal(five.precision, 0.75);
  assert.equal(five.recall, 3 / 8);
  assert.equal(five.precisionLowerBound, 0.6);
  assert.equal(five.precisionUpperBound, 0.8);
  assert.equal(run.byBudget[12].tp, 4);
  const totals = summarize(protocol.sizes.map((size) => ({ ...run, size })));
  assert.deepEqual(totals[0].misses, { "not generated": 3, "below floor": 1, "outside budget": 1 });
  assert.deepEqual(totals[1].misses, { "not generated": 3, "below floor": 1, "outside budget": 0 });
  assert.equal(totals[1].targetMet, false);
  const html = researchPage({ totals, runs: [{ ...run, id: "canal", size: 513 }], seed: 43 },
    [{ id: "canal", dataset: data.dataset, question: "<img src=x>" }]);
  assert.match(html, /&lt;script/);
  assert.doesNotMatch(html, /<script|<img/);
});

test("rejects suppressed, repeated and invalid pairs, including in reverse", () => {
  for (const pair of [["i","j"], ["a","b"], ["b","d"], ["a","a"], ["x","y"]]) {
    const { data, output } = mock();
    output.rows[1].pair = pair;
    assert.throws(() => measure(data, output), /suppressed|Duplicate|Invalid endpoints/);
  }
  const { data, output } = mock();
  data.labels.negatives.push(["d","b"]);
  assert.throws(() => measure(data, output), /Conflicting/);
});

test("unknown returns never fabricate precision or a passing outcome", () => {
  const { data, output } = mock();
  output.rows = [output.rows[2]];
  output.generated = 1;
  const run = measure(data, output);
  assert.equal(run.byBudget[12].precision, null);
  assert.equal(run.byBudget[12].recall, 0);
  assert.equal(run.byBudget[12].unjudged, 1);
  assert.ok(summarize(protocol.sizes.map((size) => ({ ...run, size }))).every((row) => !row.targetMet));
});

test("comparison requires unchanged inputs, judgments, counts and protocol", () => {
  const { data, output } = mock();
  const runs = protocol.sizes.map((size) => ({ ...measure(data, output), size, id: "canal", inputSha256: "abc" }));
  const source = { "research-cases.mjs": "cases", "discovery-metrics.mjs": "metrics" };
  const current = { runs, totals: summarize(runs), protocol, seed: 43, source };
  assert.deepEqual(compareResearch(structuredClone(current), current), current.totals);
  for (const mutate of [
    (r) => { r.seed++; },
    (r) => { r.runs[0].inputSha256 = "other"; },
    (r) => { r.source["research-cases.mjs"] = "other"; },
    (r) => { r.runs[0].review[0].judgment = "unjudged"; },
    (r) => { r.protocol.threshold = 0.1; },
    (r) => { r.totals[0].micro.tp++; },
  ]) {
    const before = structuredClone(current);
    mutate(before);
    assert.throws(() => compareResearch(before, current));
  }
});
