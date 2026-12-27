import { once } from "node:events";
import { writePortableOutput } from "../epoch-portable-output.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const cli = join(root, "tools/nw-epoch.mjs");
const input = join(root, "examples/zero-to-computing.epoch.json");
const firstTimelineId = JSON.parse(readFileSync(input, "utf8")).timelines[0].id;

function run(command, args) {
  return spawnSync(process.execPath, [cli, command, ...args], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    timeout: 60_000,
  });
}

const writers = [
  ["namespace", (source, out) => [source, "--prefix", "reviewed", "--out", out]],
  ["compose", (source, out) => ["--out", out, source, source]],
  ["extract-timeline", (source, out) => [source, "--timeline", firstTimelineId, "--out", out]],
  ["build-timeline", (source, out) => [source, "--out", out, "--title", "Reviewed selection"]],
  ["atlas", (source, out) => [source, "--out", out]],
  ["generate-fixture", (_source, out) => ["--out", out, "--nodes", "2", "--claims", "1", "--timelines", "1", "--seed", "42"]],
];

test("all six portable writers create once and refuse to replace an existing output", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "epoch-output-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = readFileSync(input);
  for (const [name, args] of writers) {
    const output = join(dir, `${name}.json`);
    const created = run(name, args(input, output));
    assert.equal(created.status, 0, `${name} first write: ${created.stderr}`);
    assert.ok(existsSync(output), `${name} did not create an output`);
    const before = readFileSync(output);
    assert.doesNotThrow(() => JSON.parse(before.toString("utf8")));

    const collision = run(name, args(input, output));
    assert.equal(collision.status, 1, `${name} must reject an existing output`);
    assert.deepEqual(readFileSync(output), before, `${name} changed the existing output`);
    assert.deepEqual(readFileSync(input), original, `${name} changed the source dataset`);
  }
});

test("source-based transformations cannot rewrite their own input", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "epoch-self-overwrite-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = readFileSync(input);
  for (const [name, args] of writers.filter(([op]) => op !== "generate-fixture")) {
    const source = join(dir, `${name}-source.epoch.json`);
    writeFileSync(source, original, { flag: "wx" });
    const attempt = run(name, args(source, source));
    assert.equal(attempt.status, 1, `${name} must reject input as output`);
    assert.deepEqual(readFileSync(source), original, `${name} damaged its own input`);
  }
});

test("process interruption before publication leaves only a staging file and allows a fresh retry", async t => {
  const dir = mkdtempSync(join(tmpdir(), "epoch-output-interruption-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, "research.epoch.json");
  const helper = new URL("../epoch-portable-output.mjs", import.meta.url).href;
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { writePortableOutput } from ${JSON.stringify(helper)};
    async function* document() {
      yield '{"nodes":';
      process.send("staged");
      await new Promise(() => setInterval(() => {}, 1000));
    }
    await writePortableOutput(process.argv[1], document());
  `, output], { stdio: ["ignore", "ignore", "pipe", "ipc"], windowsHide: true });
  const stopped = once(child, "exit");
  t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill(); });
  const ready = await Promise.race([once(child, "message"), stopped.then(() => { throw new Error("Writer exited before staging"); })]);
  assert.equal(ready[0], "staged");
  child.kill();
  await stopped;
  assert.equal(existsSync(output), false);
  const [partial] = readdirSync(dir);
  assert.match(partial, /^\.epoch-output-[\da-f-]+\.partial$/);
  assert.equal(readFileSync(join(dir, partial), "utf8"), '{"nodes":');
  await writePortableOutput(output, '{"nodes":[]}');
  await assert.rejects(writePortableOutput(output, "replacement"), { code: "EEXIST" });
  assert.deepEqual(JSON.parse(readFileSync(output, "utf8")), { nodes: [] });
});
