import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "../..");
const cli = join(root, "tools", "epoch-native-e2e.mjs");
const source = readFileSync(cli, "utf8");

test("native acceptance advertises an isolated, automated GUI workflow", () => {
  const result = spawnSync(process.execPath, [cli, "--help"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /drives the real Tauri WebView2/);
  assert.match(result.stdout, /epoch-acceptance-/);
  assert.match(result.stdout, /--expected-head/);
  assert.match(result.stdout, /--photoshoot-root/);
});

test("native acceptance rejects arbitrary SQLite paths instead of enabling general DB writes", () => {
  const result = spawnSync(process.execPath, [cli, "--db", "test.sqlite3"], { cwd: root, encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Unexpected argument/);
  assert.match(source, /mkdtempSync\(join\(tmpdir\(\), "epoch-acceptance-native-e2e-"\)\)/);
  assert.match(source, /DatabaseSync\(dbPath, \{ readOnly: true \}\)/);
  assert.doesNotMatch(source, /taskkill|Stop-Process|TerminateProcess/);
});

test("native acceptance requires exact source and bounded owned Windows window operations", () => {
  assert.match(source, /verifiedRepo\(root, args.expected\)/);
  assert.match(source, /checkNoExistingNative\(\)/);
  assert.match(source, /EPOCH_EXECUTABLE_CHANGED/);
  assert.match(source, /CloseMainWindow/);
  assert.match(source, /--remote-debugging-address=127\.0\.0\.1/);
  // The default native E2E remains a no-picker acceptance; OS dialogs
  // require the explicit --native-dialogs opt-in.
  assert.match(source, /nativeFilePicker: args\.nativeDialogs \? "PENDING" : "NOT_TESTED"/);
  assert.match(source, /baselineApproval: "NOT_PERFORMED"/);
});


test("native 980px Inspector check reselects persisted entry after reload", () => {
  const begin = source.indexOf("async function phaseTwo(page) {");
  const end = source.indexOf("async function phaseThree(page) {", begin);
  assert(begin >= 0 && end > begin);
  const phaseTwo = source.slice(begin, end);
  const reload = phaseTwo.indexOf("await page.reload();");
  const select = phaseTwo.indexOf("await selectAcceptanceEvent(page);", reload);
  const graph = phaseTwo.indexOf('await page.locator(\'button[data-epoch-tab="graph"]\').click();', select);
  const resize = phaseTwo.indexOf('ownerWin32("resize", 980, 800)', graph);
  assert(reload >= 0 && select > reload && graph > select && resize > graph,
    "a new Tauri UI after reload must select an entry before Inspector checks");
  assert.match(source, /async function selectAcceptanceEvent\(page\)/);
  assert.match(source, /selectedEntryDisplayed/);
  assert.match(source, /rightRailRect/);
  assert.match(source, /rightRailDisplay/);
});

test("failed native cycle records diagnostic reason and preserves evidence", () => {
  assert.match(source, /report\.result = "HOLD"/);
  assert.match(source, /report\.failure = \{/);
  assert.match(source, /"cycle-" \+ index \+ "\.json"/);
  assert.match(source, /nativeFilePicker: dialogContext \? "WINDOWS_OPEN_CANCEL_IMPORT_PASS" : "NOT_TESTED"/);
  assert.match(source, /nativeFilePicker: args\.nativeDialogs \? "PENDING" : "NOT_TESTED"/);
});
