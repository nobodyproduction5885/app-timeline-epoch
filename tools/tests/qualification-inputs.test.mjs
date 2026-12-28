import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { projectHistoryEvents } from "../qualification/project-history.mjs";
import { normalizeEpochImport } from "../simple-event-converter.mjs";

test("isolated Git history survives simple event conversion", async () => {
  await import("../epoch-native-workflows.mjs");
  const history = projectHistoryEvents();
  assert.deepEqual(history, projectHistoryEvents());
  const data = normalizeEpochImport(history);
  assert.deepEqual(data.nodes.map(n => n.yearStart), [2018, 2020, 2023]);
  assert.equal(data.timelines[0].title, "Estuary instrument project history");
  assert.equal(data.claims.length, 0);
  for (const node of data.nodes) assert.match(node.description, / \([a-f0-9]{40,64}\)$/);
});

test("Windows entry points reject an unreviewed source before host checks", { skip: process.platform !== "win32" }, () => {
  for (const script of ["Qualification", "InstalledPreflight", "CurrentInstalledPreflight"]) {
    const args = script === "Qualification" ? ["-Operation", "installed-preflight"] :
      ["-MainRepoPath", process.cwd(), "-BundleReceiptPath", process.execPath, "-ReceiptSha256", "0".repeat(64)];
    const run = spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-File",
      "scripts/Invoke-Epoch" + script + ".ps1", "-ExpectedSourceHead", "0".repeat(40), ...args],
    { encoding: "utf8", timeout: 20000, windowsHide: true });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /EPOCH_(?:SOURCE_HEAD|GIT_IDENTITY)_HOLD/);
    assert.doesNotMatch(run.stdout, /COMPLETED|PASS_READ_ONLY/);
  }
});
