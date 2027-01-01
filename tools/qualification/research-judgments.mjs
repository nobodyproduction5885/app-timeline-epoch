// Offline review only. Never load judgments into the ranking process.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const hash = (value) => createHash("sha256").update(value).digest("hex");

export async function packet(path) {
  const report = JSON.parse(await readFile(path, "utf8"));
  assert.equal(report.protocol.suite, "validation");
  const cases = [];
  const ids = new Set();
  for (const run of report.runs.filter((row) => row.size === 513)) {
    assert.match(run.id, /^[a-z][a-z0-9-]+$/);
    const unknown = run.review.filter((row) => row.judgment === "unjudged");
    assert.equal(unknown.length, run.byBudget[12].unjudged);
    if (!unknown.length) continue;
    const file = (suffix) => readFile(join(dirname(path), run.id + suffix), "utf8");
    const raw = await file("-513.epoch.json");
    const { labels, dismissed } = JSON.parse(await file("-labels.json"));
    assert.equal(hash(raw), run.inputSha256);
    assert.equal(hash(JSON.stringify({ labels, dismissed })), run.labelsSha256);
    const { nodes, claims } = JSON.parse(raw);
    const core = nodes.filter((n) => !n.id.includes("-box-"));
    const selected = new Set(unknown.flatMap((row) => row.pair));
    const records = nodes.filter((n) => selected.has(n.id) || core.includes(n))
      .sort((a, b) => a.id.localeCompare(b.id));
    const aliases = new Map(records.map((n, i) => [n.id, String.fromCharCode(65 + i)]));
    const alias = (id) => {
      assert.ok(aliases.has(id), "Unknown record");
      return aliases.get(id);
    };
    const pairs = unknown.map(({ pair }) => {
      assert.ok(pair.length === 2 && pair[0] !== pair[1]);
      const key = hash(JSON.stringify([...pair].sort())).slice(0, 16);
      assert.ok(!ids.has(key), "Duplicate review pair");
      ids.add(key);
      return { key, records: pair.map(alias).sort(), relevant: null, reason: "" };
    }).sort((a, b) => a.key.localeCompare(b.key));
    cases.push({
      question: labels.question,
      records: records.map(({ id, title, yearStart, description, aliases, tags }) =>
        ({ record: alias(id), title, yearStart, description, aliases, tags })),
      claims: claims.map(({ subjectId, objectId, relation, status, summary }) =>
        ({ from: alias(subjectId), to: alias(objectId), relation, status, summary })),
      pairs,
    });
  }
  assert.equal(ids.size, report.totals.find((t) => t.size === 513 && t.budget === 12).micro.unjudged);
  // Optional record fields must survive the saved JSON round trip.
  return { instructions: "For each pair, set relevant to true or false and give a reason. Is this comparison worth pursuing for the question, including contradictory evidence? Shared names or dates alone are insufficient.", cases: JSON.parse(JSON.stringify(cases)) };
}

export function reconcile(original, first, second) {
  const judgments = (copy) => {
    const result = new Map();
    const stripped = structuredClone(copy);
    for (const { pairs } of stripped.cases) {
      for (const item of pairs) {
        assert.equal(typeof item.relevant, "boolean", "Missing judgment");
        assert.ok(typeof item.reason === "string" && item.reason.trim(), "Missing reason");
        result.set(item.key, { relevant: item.relevant, reason: item.reason });
        item.relevant = null;
        item.reason = "";
      }
    }
    assert.deepEqual(stripped, original, "Review packet was modified");
    return result;
  };
  const a = judgments(first), b = judgments(second);
  const rows = [...a].map(([key, left]) => {
    const right = b.get(key);
    return { key, left, right, consensus: left.relevant === right.relevant ? left.relevant : null };
  });
  return { total: rows.length, agreed: rows.filter((r) => r.consensus !== null).length, rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [path, ...inputs] = process.argv.slice(2);
  assert.ok(path && [0, 2].includes(inputs.length), "Expected research.json [first.json second.json]");
  if (inputs.length) {
    const [a, b] = await Promise.all(inputs.map((file) => realpath(file)));
    assert.notEqual(a, b, "Supply separate reviewer files");
  }
  const original = await packet(path);
  const reviews = await Promise.all(inputs.map(async (file) => JSON.parse(await readFile(file, "utf8"))));
  console.log(JSON.stringify(inputs.length ? reconcile(original, ...reviews) : original, null, 2));
}
