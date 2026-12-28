// Counts come from reviewed pairs. Unknown judgments stay out of precision.
const fields = ["tp", "fp", "unjudged", "generatedPositive", "positives", "negatives"];
const rates = ["precision", "recall", "candidateRecall", "f1", "judgmentCoverage",
  "precisionLowerBound", "precisionUpperBound", "reviewsPerHit"];
const ratio = (a, b) => b === 0 ? null : a / b;

export function metrics(counts) {
  const { tp, fp, unjudged, generatedPositive, positives, negatives } = counts;
  const judged = tp + fp;
  const reviews = judged + unjudged;
  if (![...fields.map(k => counts[k]), reviews].every(v => Number.isSafeInteger(v) && v >= 0)) {
    throw new RangeError("Invalid count");
  }
  if (tp > generatedPositive || generatedPositive > positives) throw new RangeError("Invalid positive counts");
  if (fp > negatives) throw new RangeError("Invalid negative counts");
  return {
    tp, fp, unjudged, generatedPositive, positives, negatives, reviews,
    precision: ratio(tp, judged),
    recall: ratio(tp, positives),
    candidateRecall: ratio(generatedPositive, positives),
    f1: positives && judged ? 2 * tp / (positives + judged) : null,
    judgmentCoverage: ratio(judged, reviews),
    precisionLowerBound: ratio(tp, reviews),
    precisionUpperBound: ratio(tp + unjudged, reviews),
    reviewsPerHit: ratio(reviews, tp),
  };
}

export function aggregate(samples) {
  const rows = samples.map(metrics);
  const totals = Object.fromEntries(fields.map(k => [k, rows.reduce((sum, r) => sum + r[k], 0)]));
  const macro = {}, macroContributors = {};
  for (const k of rates) {
    const values = rows.map(r => r[k]).filter(v => v !== null);
    macroContributors[k] = values.length;
    macro[k] = ratio(values.reduce((a, b) => a + b, 0), values.length);
  }
  return { micro: metrics(totals), macro, macroContributors };
}

function key(pair) {
  if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1] ||
      !pair.every(id => typeof id === "string" && id.trim().length)) {
    throw new TypeError("Invalid pair");
  }
  return JSON.stringify([...pair].sort());
}

export function validateRanking(ranked, generated, { budget, threshold, suppressed = [] }) {
  if (!Number.isSafeInteger(budget) || budget < 0 || ranked.length > budget) throw new RangeError("Invalid review budget");
  if (!Number.isFinite(threshold)) throw new RangeError("Invalid score floor");
  const blocked = new Set(suppressed.map(key));
  const available = new Map();
  for (const item of generated) {
    const id = key(item.pair);
    if (available.has(id)) throw new Error("Duplicate generated pair");
    if (!Number.isFinite(item.score)) throw new TypeError("Invalid generated score");
    available.set(id, item.score);
    if (item.excluded) blocked.add(id);
  }
  const seen = new Set();
  let previous = Infinity;
  for (const { pair, score } of ranked) {
    const id = key(pair);
    if (seen.has(id)) throw new Error("Duplicate ranked pair");
    if (!available.has(id)) throw new Error("Ranked an ungenerated pair");
    if (blocked.has(id)) throw new Error("Ranked a suppressed pair");
    if (!Number.isFinite(score) || score !== available.get(id)) throw new Error("Invalid ranked score");
    if (score < threshold) throw new Error("Score below floor");
    if (score > previous) throw new Error("Invalid rank order");
    previous = score;
    seen.add(id);
  }
}
