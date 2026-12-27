import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const read = path => JSON.parse(readFileSync(join(root, ".photoshoot", path), "utf8"));
const project = read("project.json");
const pack = read("packs/web-smoke.json");

test("Photoshoot EPOCH project is a reviewed read-only browser target, never a native guess", () => {
  assert.equal(project.version, 1);
  assert.equal(project.id, "epoch-browser-preview");
  assert.equal(project.target.kind, "web");
  assert.equal(project.target.reuseExisting, false);
  assert.equal(project.target.allowRemote, false);
  assert.match(project.target.url, /^http:\/\/127\.0\.0\.1:/);
  assert.match(project.target.startCommand, /corepack pnpm@12\.10\.1 exec vite/);
  assert.ok(!/TOKEN|PASSWORD|SECRET|github|sqlite|tauri:dev/i.test(project.target.startCommand));
  assert.equal(pack.version, 1);
  assert.deepEqual(pack.shotIds, ["timeline-wide", "timeline-min-width", "graph-wide"]);
});

test("Photoshoot browser shot references and selectors are consistent", () => {
  const scenes = new Map();
  for (const name of ["timeline-preview", "graph-preview"]) {
    const scene = read(`scenes/${name}.json`);
    assert.equal(scene.version, 1);
    assert.equal(scene.id, name);
    assert.equal(scene.path, "/");
    assert.ok(scene.steps.some(step =>
      step.action === "waitFor" && step.selector.includes('data-epoch-host="browser-preview"')));
    assert.ok(scene.steps.every(step => !["fill", "press", "clickPoint"].includes(step.action)));
    scenes.set(name, scene);
  }
  const widths = [];
  for (const id of pack.shotIds) {
    const shot = read(`shots/${id}.json`);
    assert.equal(shot.id, id);
    assert.equal(shot.version, 1);
    assert.ok(scenes.has(shot.sceneId));
    assert.equal(shot.frame.kind, "viewport");
    assert.equal(shot.validation.noHorizontalOverflow, true);
    assert.equal(shot.validation.failOnConsoleError, true);
    assert.ok(shot.validation.requiredSelectors.includes('[data-epoch-host="browser-preview"]'));
    assert.equal(shot.output.approvedDirectory, "docs/assets/photoshoot");
    widths.push(shot.viewport.width);
  }
  assert.ok(widths.includes(980) && widths.includes(1440));
  const graph = read("shots/graph-wide.json");
  assert.ok(graph.validation.requiredSelectors.includes(".epoch-node"));
  assert.ok(graph.validation.requiredSelectors.includes(".epoch-edges path"));
  for (const id of pack.shotIds) {
    assert.ok(read(`shots/${id}.json`).validation.forbiddenText.includes("Browser preview mode:"));
  }
});
