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
    const targetMet = recall !== null && precision !== null &&
      recall >= protocol.target.recall && precision >= protocol.target.precision;
    const misses = Object.fromEntries(["not generated", "below floor", "outside budget"].map((type) => [
      type, selections.flatMap((run) => run.leads).filter((lead) =>
        type === "outside budget" ? lead.rank !== null && lead.rank > budget : lead.outcome === type).length,
    ]));
    assert.equal(totals.micro.tp + Object.values(misses).reduce((a,b) => a + b, 0), totals.micro.positives);
    return { size, budget, ...totals, targetMet, misses };
  }));
}
