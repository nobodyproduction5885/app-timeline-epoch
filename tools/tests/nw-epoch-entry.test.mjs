import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const cli = resolve(root, "tools/nw-epoch.mjs");
const run = (...args) => spawnSync(process.execPath, [cli, ...args], {
  cwd: root, encoding: "utf8", timeout: 30_000,
});

test("canonical CLI advertises supported entrypoint and boundaries", () => {
  const result = run("--help");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /nw-epoch/);
  assert.match(result.stdout, /portable/i);
  assert.match(result.stdout, /verify/);
});

test("canonical CLI rejects unknown commands, including prototype names", () => {
  for (const command of ["not-a-command", "__proto__"]) {
    const result = run(command);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /Unknown nw-epoch command/);
  }
});

test("canonical CLI rejects extra verify arguments before running tests", () => {
  const result = run("verify", "unexpected");
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /verify takes no arguments/);
});

test("canonical CLI forwards portable inspection and produces a valid JSON result", () => {
  const result = run("inspect", "examples/zero-to-computing.epoch.json", "--json");
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.schema, "nobodyworld.epoch");
  assert.equal(report.version, 1);
  assert.equal(report.valid, true);
});

test("canonical CLI preserves child nonzero status for missing input", () => {
  const result = run("inspect", "nonexistent-cli-test.epoch.json");
  assert.notEqual(result.status, 0);
});
