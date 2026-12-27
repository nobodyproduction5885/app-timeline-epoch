import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeEpochImport } from "../simple-event-converter.mjs";

test("simple events become one editable timeline without fabricated claims", () => {
  const dataset = normalizeEpochImport({ title: "Milestones", events: [
    { title: "First step", year: 2001, tags: "research, early" },
    { title: "Second step", year: -350, description: "BCE year" },
    { title: "Unknown date" },
  ] });
  assert.equal(dataset.schema, "nobodyworld.epoch");
  assert.equal(dataset.nodes.length, 3);
  assert.equal(dataset.claims.length, 0);
  assert.deepEqual(dataset.timelines[0].nodeIds, dataset.nodes.map((node) => node.id));
  assert.equal(dataset.nodes[1].yearStart, -350);
  assert.equal(dataset.nodes[2].temporalPrecision, "unknown");
  assert.deepEqual(dataset.nodes[0].tags, ["research", "early"]);
});
test("existing EPOCH exports keep their exact dataset object for native review", () => {
  const dataset = { schema: "nobodyworld.epoch", version: 1, nodes: [], claims: [], timelines: [] };
  assert.equal(normalizeEpochImport(dataset), dataset);
});
test("reject malformed documents without inventing a relationship or date", () => {
  assert.throws(() => normalizeEpochImport({ events: [{ title: "test", year: "2020" }] }), /invalid year/);
  assert.throws(() => normalizeEpochImport({ events: [{ title: "" }] }), /nonempty title/);
  assert.throws(() => normalizeEpochImport({ someOtherData: true }), /Expected an EPOCH export/);
  assert.throws(() => normalizeEpochImport({ events: [] }), /1–10,000/);
});

test("a declared foreign schema cannot fall back to simple events", () => {
  assert.throws(() => normalizeEpochImport({schema: "other", events: [{title: "A"}]}), /Unsupported dataset schema/);
});
