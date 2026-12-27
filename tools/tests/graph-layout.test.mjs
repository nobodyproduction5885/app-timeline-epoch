import assert from "node:assert/strict";
import { test } from "node:test";
import { claimPath, layoutGraph, wrapGraphTitle } from "../../src/lib/graphLayout.mjs";

const events = [
  ["zero", "Zero as a number", 628],
  ["positional", "Positional numeral systems", 700],
  ["algebra", "Symbolic algebra", 1100],
  ["binary", "Binary arithmetic", 1703],
  ["boolean", "Boolean algebra", 1854],
  ["computing", "Digital computing", 1940],
].map(([id, title, yearStart]) => ({ id, title, yearStart, yearEnd: null }));

test("wide graph uses responsive, readable chronological rows, not a 1400-unit shrink", () => {
  const result = layoutGraph([...events].reverse(), 804, 580);
  assert.equal(result.width, 804);
  assert.equal(result.columns, 3);
  assert.equal(result.rows, 2);
  assert.ok(result.height >= 580);
  const p = events.map((node) => result.positions.get(node.id));
  assert.ok(p.every((point) => point && point.x > 0 && point.x < result.width &&
    point.y > 0 && point.y < result.height));
  assert.ok(p[0].x < p[1].x && p[1].x < p[2].x);
  assert.ok(p[2].y < p[3].y);
  assert.ok(p[3].x < p[4].x && p[4].x < p[5].x);
});

test("980px-window center uses two columns and vertical scrolling instead of tiny text", () => {
  const result = layoutGraph(events, 520, 480);
  assert.equal(result.width, 520);
  assert.equal(result.columns, 2);
  assert.equal(result.rows, 3);
  assert.ok(result.height > 480);
  assert.ok(result.positions.get("algebra").y > result.positions.get("zero").y);
});

test("edges avoid node centers, arc when same-row, and handle distant rows", () => {
  const graph = layoutGraph(events, 804, 580);
  const start = graph.positions.get("zero");
  const next = graph.positions.get("positional");
  const lastOfRow = graph.positions.get("algebra");
  const firstOfNextRow = graph.positions.get("binary");
  const horizontal = claimPath(start, next, graph.width / graph.columns);
  const crossover = claimPath(lastOfRow, firstOfNextRow, graph.width / graph.columns);
  assert.match(horizontal, /^M /);
  assert.match(horizontal, / Q /, "same-row edges curve instead of disappearing beneath nodes");
  const gutterRoute = crossover.match(/^M ([\d.]+) ([\d.]+) H ([\d.]+) V ([\d.]+) H ([\d.]+) V ([\d.]+) H ([\d.]+)$/);
  assert.ok(gutterRoute, "cross-row claims travel via the row and column gutters");
  const [, , startY, firstX, laneY, secondX, endY] = gutterRoute.map(Number);
  assert.ok(laneY > startY + 50 && laneY < endY - 72);
  for (const node of graph.positions.values()) {
    assert.ok(Math.abs(node.x - firstX) > 100 && Math.abs(node.x - secondX) > 100);
  }
  assert.notEqual(horizontal, claimPath(next, start, graph.width / graph.columns));
  assert.equal(claimPath(start, start, graph.width / graph.columns), "");
});

test("graph labels preserve full titles in accessible names and wrap visible labels", () => {
  assert.deepEqual(wrapGraphTitle("Digital computing"), ["Digital computing"]);
  const wrapped = wrapGraphTitle("Positional numeral systems");
  assert.equal(wrapped.length, 2);
  assert.equal(wrapped.join(" "), "Positional numeral systems");
  assert.ok(wrapped.every((line) => line.length <= 21));
  assert.deepEqual(wrapGraphTitle(""), [""]);
});

test("trail depths determine chronological-row order without changing the input", () => {
  const trail = [
    { ...events[0], depth: 2 },
    { ...events[1], depth: 0 },
    { ...events[2], depth: 1 },
  ];
  const original = trail.map((node) => node.id);
  const result = layoutGraph(trail, 620, 480);
  assert.deepEqual(trail.map((node) => node.id), original);
  const first = result.positions.get("positional");
  const second = result.positions.get("algebra");
  const third = result.positions.get("zero");
  assert.equal(first.y, second.y);
  assert.ok(first.x < second.x);
  assert.ok(second.y < third.y);
});
