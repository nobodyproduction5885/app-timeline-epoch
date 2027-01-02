import assert from "node:assert/strict";
import { aggregate, metrics, validateRanking } from "./discovery-metrics.mjs";
import { protocol } from "./research-cases.mjs";

const key = (pair) => JSON.stringify([...pair].sort());

export function measure({ dataset, labels, dismissed }, result) {
  const ids = new Set(dataset.nodes.map((node) => node.id));
  const blocked = [...dismissed, ...dataset.claims.map((c) => [c.subjectId, c.objectId])];
  const classified = new Map();
  const checkPair = (pair) => {
    assert.ok(pair.length === 2 && pair[0] !== pair[1] && pair.every((id) => ids.has(id)), "Invalid endpoints");
  };
  for (const [type, pairs] of [
    ["excluded", blocked], ["hit", labels.positives.map((entry) => entry.pair)], ["false positive", labels.negatives],
  ]) {
    for (const pair of pairs) {
      checkPair(pair);
      assert.ok(!classified.has(key(pair)), "Conflicting or repeated judgment");
      classified.set(key(pair), type);
    }
  }
  const { rows, strategy, generated, skippedBuckets } = result;
  const possible = ids.size * (ids.size - 1) / 2;
  assert.equal(strategy, ids.size > 512 ? "indexed" : "exhaustive");
  assert.ok(Number.isSafeInteger(generated) && rows.length <= generated && generated <= possible);
  assert.ok(generated - rows.length <= blocked.length);
  if (strategy === "exhaustive") assert.equal(generated, possible);
  const positions = new Map();
  let previous = Infinity;
  for (const [i, row] of rows.entries()) {
    checkPair(row.pair);
    const id = key(row.pair);
    assert.notEqual(classified.get(id), "excluded", "Scored a suppressed pair");
    assert.ok(!positions.has(id), "Duplicate score");
    assert.ok(Number.isFinite(row.score) && row.score >= 0 && row.score <= 1 && row.score <= previous, "Invalid score order");
    previous = row.score;
    positions.set(id, i);
  }
  const eligible = rows.filter((row) => row.score >= protocol.threshold);
  const review = eligible.slice(0, Math.max(...protocol.budgets)).map((row, index) => ({
    ...row, rank: index + 1, judgment: classified.get(key(row.pair)) ?? "unjudged",
  }));
  const leads = labels.positives.map(({ pair, rationale }) => {
    const position = positions.get(key(pair));
    const row = rows[position];
    const rank = row && row.score >= protocol.threshold ? position + 1 : null;
    return { pair, rationale, score: row?.score ?? null, reason: row?.reason ?? null, rank,
      outcome: !row ? "not generated" : !rank ? "below floor" : rank > 12 ? "outside top 12" : "found" };
  });
  const byBudget = {};
  for (const budget of protocol.budgets) {
    const ranked = review.slice(0, budget);
    validateRanking(ranked, rows, { budget, threshold: protocol.threshold, suppressed: blocked });
    const count = (type) => ranked.filter((r) => r.judgment === type).length;
    byBudget[budget] = metrics({
      tp: count("hit"), fp: count("false positive"), unjudged: count("unjudged"),
      generatedPositive: leads.filter((r) => r.score !== null).length,
      positives: leads.length, negatives: labels.negatives.length,
    });
  }
  return { strategy, generated, skippedBuckets, eligible: eligible.length,
    excluded: generated - rows.length, byBudget, leads, review };
}

export function summarize(runs) {
  return protocol.sizes.flatMap((size) => protocol.budgets.map((budget) => {
    const selections = runs.filter((run) => run.size === size);
    assert.ok(selections.length, "Missing workload");
    const totals = aggregate(selections.map((run) => run.byBudget[budget]));
    const { recall, precision } = totals.micro;
    const targetMet = budget === 5 ? null : recall !== null && precision !== null &&
      recall >= protocol.target.recall && precision >= protocol.target.precision;
    const misses = Object.fromEntries(["not generated", "below floor", "outside budget"].map((type) => [
      type, selections.flatMap((run) => run.leads).filter((lead) =>
        type === "outside budget" ? lead.rank !== null && lead.rank > budget : lead.outcome === type).length,
    ]));
    assert.equal(totals.micro.tp + Object.values(misses).reduce((a,b) => a + b, 0), totals.micro.positives);
    const slots = selections.length * budget;
    return { size, budget, ...totals, targetMet, misses, slots, hitsPerSlot: totals.micro.tp / slots };
  }));
}

// Recompute the reference rates from the case rows. A different seed, label
// source or input cannot serve as a before/after comparison.
export function compareResearch(before, current) {
  assert.equal(before.seed, current.seed, "Baseline seed changed");
  assert.deepEqual(before.protocol, current.protocol, "Evaluation settings changed");
  const sources = ["research-cases.mjs", "discovery-metrics.mjs"];
  if (current.protocol.files) sources.push(...current.protocol.files, "research-validation.mjs", "research-measure.mjs");
  for (const source of sources) {
    assert.ok(current.source[source] && before.source[source] === current.source[source], "Labels or metrics changed");
  }
  assert.equal(before.runs.length, current.runs.length, "Workloads changed");
  for (const run of current.runs) {
    const prior = before.runs.find((r) => r.size === run.size && r.id === run.id);
    assert.ok(prior && prior.inputSha256 === run.inputSha256, "Baseline input changed");
    if (current.protocol.files || prior.labelsSha256) assert.equal(prior.labelsSha256, run.labelsSha256, "Judgments or dismissals changed");
    assert.deepEqual(prior.leads.map((r) => key(r.pair)), run.leads.map((r) => key(r.pair)), "Known leads changed");
    for (const budget of protocol.budgets) {
      const ranked = prior.review.slice(0, budget);
      const counts = prior.byBudget[budget];
      for (const [field, name] of [["tp", "hit"], ["fp", "false positive"], ["unjudged", "unjudged"]]) {
        assert.equal(counts[field], ranked.filter((r) => r.judgment === name).length, "Baseline ranks disagree");
      }
      assert.equal(counts.positives, run.byBudget[budget].positives);
      assert.equal(counts.negatives, run.byBudget[budget].negatives);
    }
  }
  const totals = summarize(before.runs);
  // Original development reports predate the fixed slot denominator.
  const legacy = current.protocol.edition === 1 && before.totals.every((row) => !("slots" in row));
  assert.deepEqual(legacy ? totals.map(({ slots, hitsPerSlot, ...row }) =>
    ({ ...row, targetMet: row.targetMet ?? false })) : totals, before.totals, "Baseline totals disagree");
  return totals;
}
