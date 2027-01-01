import assert from "node:assert/strict";
import { node, background, protocol } from "./research-cases.mjs";

// Only the evaluator reads judgments. Even record IDs are remapped so that the
// order in which an author wrote the records cannot decide tied rankings.
export function validationCase(item, size, seed) {
  assert.ok(protocol.sizes.includes(size));
  assert.match(item.id, /^[a-z][a-z0-9-]+$/);
  assert.equal(item.records.length, 12);
  assert.ok(Number.isInteger(item.records[0][1]));
  const letters = "abcdefghijkl";
  const id = (letter) => {
    const i = letters.indexOf(letter);
    assert.ok(letter.length === 1 && i >= 0);
    return item.id + "-" + ((7 * i + seed) % 12 + 101);
  };
  const pair = (key) => {
    assert.match(key, /^[a-l]{2}$/);
    assert.notEqual(key[0], key[1]);
    return [...key].map(id);
  };
  const nodes = item.records.map((row, i) => node(id(letters[i]), row, "artifact"));
  const createdAt = nodes[0].createdAt;
  const metadata = { syntheticFixture: true };
  assert.equal(item.accounts.length, 2);
  const claims = [...item.accounts, [item.reference]].map(([key, label, quote], i) => {
    const [subjectId, objectId] = pair(key);
    const claimId = item.id + "-claim-" + i;
    const disputed = i < 2;
    if (disputed) assert.ok(label && quote);
    return {
      id: claimId, subjectId, objectId, relation: disputed ? "associated_with" : "references",
      status: disputed ? "disputed" : "supported", provenance: "source_asserted",
      confidence: disputed ? 0.5 : 0.8, summary: quote ?? "The catalogue references the item.",
      createdAt, metadata, evidence: disputed ? [{
        id: claimId + "-source", claimId, kind: "document", label, quote, confidence: 0.6,
        url: null, citation: item.title + " / " + label, sourceDate: null, metadata,
      }] : [],
    };
  });
  assert.equal(new Set(claims.map((c) => c.objectId)).size, 1);
  const timeline = (suffix, nodeIds) => ({
    id: item.id + "-" + suffix, title: item.title + " / " + suffix, nodeIds, timelineIds: [],
    queryTags: [], description: "Fictional collection", featured: false, createdAt, updatedAt: createdAt,
  });
  const timelines = item.groups.map((group, i) => timeline("series-" + i, [...group].map(id)));
  for (let i = 0; i < size - 12; i++) {
    const extra = background(i, seed, item.records[0][1]);
    extra.id = item.id + "-" + extra.id;
    nodes.push(extra);
  }
  if (size > 12) timelines.push(timeline("municipal", nodes.slice(12).map((n) => n.id)));
  if (seed % 2) nodes.reverse();
  const dataset = { schema: "nobodyworld.epoch", version: 1, exportedAt: createdAt,
    title: item.title, description: "Fictional research archive.", nodes, claims, timelines };
  const positives = Object.entries(item.leads).map(([key, rationale]) => ({ pair: pair(key), rationale }));
  const negatives = item.negatives.trim().split(/\s+/).map(pair);
  assert.equal(positives.length, 10);
  assert.ok(negatives.length >= 20);
  return { dataset, dismissed: [pair(item.dismissed)], labels: { question: item.question, positives, negatives } };
}
