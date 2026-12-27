import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const tools = (name) => resolve(root, "tools", name);
const TS = "2026-01-01T00:00:00.000Z";

function node(id, title, kind = "idea", yearStart = null, yearEnd = null, tags = []) {
  return {
    id,
    kind,
    title,
    description: `${title} description`,
    yearStart,
    yearEnd,
    dateStart: null,
    dateEnd: null,
    temporalPrecision: yearStart == null ? "unknown" : yearEnd != null && yearEnd !== yearStart ? "range" : "year",
    temporalCertainty: yearStart == null ? 0 : 0.9,
    aliases: [],
    tags,
    metadata: {},
    createdAt: TS,
    updatedAt: TS,
  };
}

function evidence(id, claimId, label = "Source") {
  return {
    id,
    claimId,
    kind: "citation",
    label,
    url: null,
    citation: "Citation",
    quote: null,
    sourceDate: null,
    confidence: 0.9,
    metadata: {},
  };
}

function claim(id, subjectId, objectId, overrides = {}) {
  return {
    id,
    subjectId,
    relation: "associated_with",
    objectId,
    status: "supported",
    provenance: "source_asserted",
    confidence: 0.8,
    summary: `${subjectId} relates to ${objectId}`,
    evidence: [],
    metadata: {},
    createdAt: TS,
    ...overrides,
  };
}

function timeline(id, title, nodeIds = [], timelineIds = [], queryTags = []) {
  return {
    id,
    title,
    description: "",
    nodeIds,
    timelineIds,
    queryTags,
    featured: false,
    createdAt: TS,
    updatedAt: TS,
  };
}

function dataset(title, nodes, claims = [], timelines = []) {
  return {
    schema: "nobodyworld.epoch",
    version: 1,
    title,
    description: "",
    exportedAt: TS,
    nodes,
    claims,
    timelines,
  };
}

async function fixture(t, files) {
  const dir = await mkdtemp(join(tmpdir(), "epoch-portable-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const paths = {};
  for (const [name, value] of Object.entries(files)) {
    const path = join(dir, name);
    await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    paths[name] = path;
  }
  return { dir, paths };
}

async function run(script, args = []) {
  return execFileAsync(process.execPath, [tools(script), ...args], { cwd: root, maxBuffer: 10 * 1024 * 1024 });
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

test("inspector treats evidence IDs as claim-scoped", async (t) => {
  const c1 = claim("c1", "n1", "n2", { evidence: [evidence("shared-evidence", "c1")] });
  const c2 = claim("c2", "n2", "n3", { evidence: [evidence("shared-evidence", "c2")] });
  const { paths } = await fixture(t, {
    "input.epoch.json": dataset("claim-scoped evidence", [node("n1", "One"), node("n2", "Two"), node("n3", "Three")], [c1, c2]),
  });
  const { stdout } = await run("epoch-dataset-inspector.mjs", [paths["input.epoch.json"], "--json"]);
  const report = JSON.parse(stdout);
  assert.equal(report.valid, true);
  assert.equal(report.counts.evidence, 2);
});

test("namespacer rewrites duplicate claim-scoped evidence IDs safely", async (t) => {
  const c1 = claim("c1", "n1", "n2", { evidence: [evidence("e1", "c1")] });
  const c2 = claim("c2", "n2", "n3", { evidence: [evidence("e1", "c2")] });
  const { dir, paths } = await fixture(t, {
    "input.epoch.json": dataset("namespace", [node("n1", "One"), node("n2", "Two"), node("n3", "Three")], [c1, c2]),
  });
  const out = join(dir, "namespaced.epoch.json");
  await run("epoch-namespace.mjs", [paths["input.epoch.json"], "--prefix", "source-a", "--out", out]);
  const result = await readJson(out);
  assert.equal(result.claims[0].evidence[0].claimId, result.claims[0].id);
  assert.equal(result.claims[1].evidence[0].claimId, result.claims[1].id);
  assert.notEqual(result.claims[0].evidence[0].id, result.claims[1].evidence[0].id);
});

test("timeline builder uses interval overlap for year filters", async (t) => {
  const { dir, paths } = await fixture(t, {
    "input.epoch.json": dataset("ranges", [
      node("span", "Long span", "event", 1900, 2000),
      node("early", "Early", "event", 1800, 1810),
    ]),
  });
  const out = join(dir, "built.epoch.json");
  await run("epoch-build-timeline.mjs", [
    paths["input.epoch.json"], "--out", out, "--title", "Mid-century", "--year-from", "1950", "--year-to", "1960",
  ]);
  const result = await readJson(out);
  const derived = result.timelines.at(-1);
  assert.deepEqual(derived.nodeIds, ["span"]);
});

test("offline import preview does not auto-merge name-only identity", async (t) => {
  const existing = node("existing", "Shared Name", "person", 1900, 1900, ["local"]);
  const incoming = node("incoming", "Shared Name", "person", 1900, 1900, ["different"]);
  const { paths } = await fixture(t, {
    "base.epoch.json": dataset("base", [existing]),
    "incoming.epoch.json": dataset("incoming", [incoming]),
  });
  const { stdout } = await run("epoch-import-preview.mjs", ["--base", paths["base.epoch.json"], "--incoming", paths["incoming.epoch.json"], "--json"]);
  const report = JSON.parse(stdout);
  assert.equal(report.exactMatches.length, 0);
  assert.equal(report.commitWouldBeBlocked, false);
  assert.equal(report.candidateConnections.some((entry) => entry.potentialDuplicateIdentity), true);
});

test("offline import preview blocks canonical identifier kind conflicts", async (t) => {
  const existing = node("existing", "Existing Person", "person", 1900, 1900);
  existing.metadata.wikidata = "Q123";
  const incoming = node("incoming", "Incoming Organization", "organization", 1900, 1900);
  incoming.metadata.wikidata = "Q123";
  const { paths } = await fixture(t, {
    "base.epoch.json": dataset("base", [existing]),
    "incoming.epoch.json": dataset("incoming", [incoming]),
  });
  const { stdout } = await run("epoch-import-preview.mjs", ["--base", paths["base.epoch.json"], "--incoming", paths["incoming.epoch.json"], "--json"]);
  const report = JSON.parse(stdout);
  assert.equal(report.exactMatches.length, 0);
  assert.equal(report.commitWouldBeBlocked, true);
  assert.equal(report.conflicts.some((entry) => entry.includes("kinds differ")), true);
});

test("Timeline Atlas excludes rejected claims as bridges", async (t) => {
  const rejected = claim("rejected", "a", "b", { status: "rejected" });
  const { paths } = await fixture(t, {
    "input.epoch.json": dataset(
      "atlas",
      [node("a", "A"), node("b", "B")],
      [rejected],
      [timeline("ta", "Timeline A", ["a"]), timeline("tb", "Timeline B", ["b"])],
    ),
  });
  const { stdout } = await run("epoch-timeline-atlas.mjs", [paths["input.epoch.json"], "--json"]);
  const report = JSON.parse(stdout);
  assert.equal(report.edges.length, 0);
});

test("timeline extractor resolves nested timelines and query tags", async (t) => {
  const { dir, paths } = await fixture(t, {
    "input.epoch.json": dataset(
      "extract",
      [node("direct", "Direct"), node("tagged", "Tagged", "idea", null, null, ["dynamic"])],
      [],
      [timeline("root", "Root", ["direct"], ["child"]), timeline("child", "Child", [], [], ["dynamic"])],
    ),
  });
  const out = join(dir, "extracted.epoch.json");
  await run("epoch-extract-timeline.mjs", [paths["input.epoch.json"], "--timeline", "root", "--out", out]);
  const result = await readJson(out);
  assert.deepEqual(new Set(result.nodes.map((entry) => entry.id)), new Set(["direct", "tagged"]));
  assert.deepEqual(new Set(result.timelines.map((entry) => entry.id)), new Set(["root", "child"]));
});

test("composer aborts conflicting shared IDs instead of merging semantically", async (t) => {
  const { dir, paths } = await fixture(t, {
    "a.epoch.json": dataset("a", [node("same", "Alpha")], [], [timeline("ta", "A", ["same"])]),
    "b.epoch.json": dataset("b", [node("same", "Beta")], [], [timeline("tb", "B", ["same"])]),
  });
  const out = join(dir, "combined.epoch.json");
  await assert.rejects(
    run("epoch-compose.mjs", ["--out", out, paths["a.epoch.json"], paths["b.epoch.json"]]),
    /ID collision 'same'/,
  );
});
