#!/usr/bin/env node
// EPOCH-owned, development-only Windows acceptance driver.
// Operates the REAL Tauri/WebView2 UI, using Playwright mechanics from the
// separately installed Repo Photoshoot checkout. Never controls owner's DB.
// No screenshot capture, automatic baseline approval, or general SQLite CLI.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, writeFileSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { homedir, tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import net from "node:net";
import { DatabaseSync } from "node:sqlite";
import { normalizeEpochImport } from "./simple-event-converter.mjs";
import { exerciseManagement, verifyManagementRestart } from "./epoch-native-management.mjs";
import { readEpochNativeSnapshot } from "./epoch-native-snapshot.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const executable = join(root, "src-tauri", "target", "debug", "epoch.exe");
const EVENT = "EPOCH Acceptance Event";
const TIMELINE = "EPOCH Acceptance Timeline";
const fileDialogScript = join(root, "scripts", "Invoke-EpochNativeFileDialog.ps1");
let dialogContext = null;
const help = "Usage: node tools/epoch-native-e2e.mjs --expected-head <SHA> --photoshoot-root <checkout> [--preflight] [--journeys | --management | --visual-checkpoint | --native-dialogs --file-integrity | --native-dialogs --research | --native-dialogs --scale 1000|10000]\n"
  + "Windows-only: drives the real Tauri WebView2 via temporary loopback CDP.\n"
  + "Requires clean EPOCH/Photoshoot checkouts, a built debug epoch.exe, Node 24,\n"
  + "and Playwright under Photoshoot. Set EPOCH_ACCEPTANCE_EVIDENCE_ROOT to the managed run evidence directory. Generates a NEW isolated\n"
  + "epoch-acceptance-* SQLite profile and private receipt. Never uses the\n"
  + "owner's database. Requires no manual GUI steps or arbitrary write CLI.\n"
  + "Use --native-dialogs for guarded Windows Open, Cancel, Save and re-open acceptance.\n";

function parseArgs(argv) {
  const parsed = { preflight: false, expected: "", photoshoot: "", nativeDialogs: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") return { help: true };
    if (arg === "--preflight") { parsed.preflight = true; continue; }
    if (arg === "--visual-checkpoint") { parsed.visualCheckpoint = true; continue; }
    if (arg === "--research") { parsed.research = true; continue; }
    if (arg === "--file-integrity") { parsed.fileIntegrity = true; continue; }
    if (arg === "--management") { parsed.management = true; continue; }
    if (arg === "--journeys") { parsed.journeys = true; continue; }
    if (arg === "--scale") {
      parsed.scale = Number(argv[++i]);
      assert([1000, 10000].includes(parsed.scale), "Scale fixture must have 1000 or 10000 nodes");
      continue;
    }
    if (arg === "--native-dialogs") { parsed.nativeDialogs = true; continue; }
    if (arg === "--expected-head" || arg === "--photoshoot-root") {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error("Missing argument for " + arg);
      parsed[arg === "--expected-head" ? "expected" : "photoshoot"] = value;
      continue;
    }
    throw new Error("Unexpected argument: " + arg);
  }
  if (!/^[0-9a-f]{40}$/i.test(parsed.expected)) throw new Error("Exact 40-character --expected-head required.");
  if (!parsed.photoshoot) throw new Error("--photoshoot-root required.");
  if (parsed.visualCheckpoint && (parsed.nativeDialogs || parsed.scale || parsed.journeys || parsed.management)) throw new Error("Visual checkpoint needs its own generated profile");
  if (parsed.research && (!parsed.nativeDialogs || parsed.fileIntegrity || parsed.journeys || parsed.visualCheckpoint || parsed.management || parsed.scale)) throw new Error("Research needs native dialogs and its own profile");
  if (parsed.fileIntegrity && (!parsed.nativeDialogs || parsed.journeys || parsed.management || parsed.scale)) throw new Error("File integrity requires --native-dialogs and a separate generated profile");
  if (parsed.management && (parsed.scale || parsed.journeys || parsed.nativeDialogs)) throw new Error("Management requires its own TEMP profile");
  if (parsed.scale && (!parsed.nativeDialogs || parsed.journeys)) throw new Error("Scale needs --native-dialogs and its own TEMP profile");
  return parsed;
}

function acceptanceEvidenceRoot() {
  const selected = process.env.EPOCH_ACCEPTANCE_EVIDENCE_ROOT;
  assert(selected && /^[A-Za-z]:[\\/]/.test(selected),
    "Set EPOCH_ACCEPTANCE_EVIDENCE_ROOT to the existing managed run evidence directory.");
  const directory = resolve(selected);
  assert.equal(relative(directory, realpathSync.native(directory)), "", "Linked evidence root refused");
  assert(statSync(directory).isDirectory(), "Evidence root must be a directory");
  for (const excluded of [root, tmpdir(), join(homedir(), "Downloads"), join(homedir(), "Desktop")]) {
    const path = relative(excluded, directory);
    assert(path && (isAbsolute(path) || path === ".." || path.startsWith(".." + sep)),
      "Evidence must be outside the checkout, TEMP, Downloads and Desktop");
  }
  return directory;
}

function runGit(directory, ...args) {
  return execFileSync("git", ["-C", directory, ...args], { encoding: "utf8", timeout: 15000 }).trim();
}
function verifiedRepo(dir, expectedHead = "") {
  assert.equal(runGit(dir, "branch", "--show-current").length > 0, true, "Detached checkout rejected");
  const head = runGit(dir, "rev-parse", "HEAD");
  if (expectedHead) assert.equal(head, expectedHead, "Wrong EPOCH source HEAD");
  assert.equal(runGit(dir, "status", "--porcelain"), "", "Dirty repository: " + dir);
  return head;
}
function onePowerShell(script, timeout = 25000) {
  return execFileSync("pwsh", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", timeout, windowsHide: true }).trim();
}
function psString(text) { return "'" + text.replaceAll("'", "''") + "'"; }
function checkNoExistingNative(cdpPort = 0) {
  assert(Number.isInteger(cdpPort) && cdpPort >= 0 && cdpPort <= 65535);
  const result = onePowerShell(
    "$ErrorActionPreference='Stop'; "
    + "$matches=@(Get-CimInstance Win32_Process -Filter \"Name = 'epoch.exe'\" -ErrorAction Stop); "
    + "if($matches.Count -ne 0){ throw 'EPOCH_PROCESS_ALREADY_RUNNING' }; "
    + "$ports=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -in @(3180,3181," + cdpPort + ") }); "
    + "if($ports.Count -ne 0){ throw 'EPOCH_DEV_PORT_OCCUPIED' }; "
    + "'NATIVE_PRECHECK_PASS'",
    60000
  );
  assert.equal(result, "NATIVE_PRECHECK_PASS");
}
function ownerWin32(verb, width = 0, height = 0) {
  const expected = psString(executable);
  const get = "$ErrorActionPreference='Stop'; "
    + "$a=@(Get-CimInstance Win32_Process -Filter \"Name = 'epoch.exe'\" -ErrorAction Stop | "
    + "Where-Object { $_.ExecutablePath -ieq " + expected + " }); "
    + "if($a.Count -ne 1){throw 'OWNED_EPOCH_IDENTITY_NOT_UNIQUE'}; "
    + "$p=Get-Process -Id $a[0].ProcessId -ErrorAction Stop; "
    + "if($p.Path -ine " + expected + "){throw 'EPOCH_EXECUTABLE_CHANGED'}; "
    + "if($p.MainWindowHandle -eq 0){throw 'EPOCH_WINDOW_NOT_OBSERVED'}; ";
  if (verb === "memory") {
    return onePowerShell(get
      + "$all=@(Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\"); "
      + "$owned=@($p.Id); do { $next=@($all | Where-Object { $_.ParentProcessId -in $owned -and $_.ProcessId -notin $owned } | ForEach-Object ProcessId); $owned+=@($next) } while($next.Count); "
      + "$web=@($all | Where-Object ProcessId -in $owned); "
      + "@{epochWorkingSetBytes=$p.WorkingSet64;epochPrivateBytes=$p.PrivateMemorySize64;webViewProcesses=$web.Count;webViewWorkingSetSumBytes=($web | Measure-Object -Property WorkingSetSize -Sum).Sum} | ConvertTo-Json -Compress");
  }
  if (verb === "close") {
    return onePowerShell(get
      + "if(-not $p.CloseMainWindow()){throw 'EPOCH_WINDOW_CLOSE_REFUSED'}; "
      + "if(-not $p.WaitForExit(20000)){throw 'EPOCH_WINDOW_DID_NOT_CLOSE'}; "
      + "'EPOCH_WINDOW_CLOSED'");
  }
  if (verb !== "resize" || !Number.isInteger(width) || !Number.isInteger(height)
      || width < 980 || height < 680 || width > 2000 || height > 1400) {
    throw new Error("Unsupported native window operation");
  }
  return onePowerShell(get
    + "Add-Type -MemberDefinition '[System.Runtime.InteropServices.DllImport(\"user32.dll\")] public static extern bool MoveWindow(System.IntPtr h,int x,int y,int w,int hgt,bool repaint);' "
    + "-Name 'NativeWindowResize' -Namespace 'EpochTesting'; "
    + "if(-not [EpochTesting.NativeWindowResize]::MoveWindow($p.MainWindowHandle,75,75,"
    + width + "," + height + ",$true)){throw 'EPOCH_WINDOW_RESIZE_FAILED'}; "
    + "'EPOCH_WINDOW_RESIZED'");
}
function validateNativeDialogScript() {
  assert(existsSync(fileDialogScript), "EPOCH native Windows dialog helper missing");
  const check = "$ErrorActionPreference='Stop'; "
    + "$tokens=$null; $errors=$null; "
    + "[System.Management.Automation.Language.Parser]::ParseFile("
    + psString(fileDialogScript) + ",[ref]$tokens,[ref]$errors) | Out-Null; "
    + "if(@($errors).Count -ne 0){throw ('NATIVE_DIALOG_SCRIPT_SYNTAX=' + "
    + "(($errors | ForEach-Object { $_.Message }) -join '; '))}; "
    + "'NATIVE_DIALOG_SCRIPT_SYNTAX=PASS'";
  assert.equal(onePowerShell(check), "NATIVE_DIALOG_SCRIPT_SYNTAX=PASS");
}
// The separately reviewed PowerShell helper can operate only on an EPOCH-owned
// Windows #32770 dialog and two exact disposable fixture/export paths.
function driveNativeDialog(operation, target = "") {
  assert(dialogContext, "Native dialog context not provisioned");
  const args = ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-File", fileDialogScript,
    "-Operation", operation, "-ExpectedExe", executable,
    "-Profile", dialogContext.profile];
  if (target) args.push("-TargetFile", target);
  const stdout = execFileSync("pwsh", args, {
    encoding: "utf8", timeout: 45000, windowsHide: true
  }).trim();
  assert.equal(stdout, "EPOCH_DIALOG_" + operation.toUpperCase() + "=PASS",
    "Native file dialog helper must confirm the exact owned action");
  return stdout;
}
async function waitForExport(path) {
  for (let index = 0; index < 60; index++) {
    if (existsSync(path) && readFileSync(path).length > 0) return;
    await sleep(200);
  }
  throw new Error("Native export did not appear in the disposable profile");
}
function readDatabase(dbPath) {
  assert(existsSync(dbPath), "Isolated SQLite database not created.");
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec("PRAGMA query_only=ON");
    const counts = {};
    for (const table of ["nodes", "claims", "timelines", "suggestions"]) {
      counts[table] = Number(db.prepare("SELECT COUNT(*) AS n FROM " + table).get().n);
    }
    const nodes = db.prepare("SELECT doc FROM nodes").all().map(row => JSON.parse(row.doc));
    const timelines = db.prepare("SELECT doc FROM timelines").all().map(row => JSON.parse(row.doc));
    const claims = db.prepare("SELECT doc FROM claims").all().map(row => JSON.parse(row.doc));
    const integrity = Object.values(db.prepare("PRAGMA quick_check").get())[0];
    return {
      counts, integrity,
      event: nodes.filter(x => x.title === EVENT && x.yearStart === 2026).map(x => x.id),
      timelineContainsEvent: timelines.some(x => x.title === TIMELINE && x.nodeIds.some(id =>
        nodes.some(n => n.id === id && n.title === EVENT))),
      importedClaimProvenances: claims.filter(x => x.metadata?.transport === "epoch_import")
        .map(x => x.provenance),
      timelineNames: timelines.map(x => x.title)
    };
  } finally { db.close(); }
}
function checkDb(state, phase) {
  assert.equal(state.integrity, "ok", phase + ": SQLite quick_check must pass");
  assert.equal(state.event.length, 1, phase + ": missing created event");
  assert(state.timelineContainsEvent, phase + ": missing direct timeline membership");
}
async function availablePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(err => err ? reject(err) : resolvePort(port));
    });
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
function observeOwnedRuntime(port, launcherPid, userData) {
  const script = "$ErrorActionPreference='Stop'; $all=@(Get-CimInstance Win32_Process); " +
    "$root=@($all | Where-Object ProcessId -eq " + launcherPid + "); if($root.Count -ne 1){throw 'EPOCH_LAUNCHER_OWNERSHIP_HOLD'}; " +
    "$birth=@{}; $birth[[int]$root[0].ProcessId]=$root[0].CreationDate; " +
    "do { $next=@($all | Where-Object { $parent=[int]$_.ParentProcessId; $birth.ContainsKey($parent) -and !$birth.ContainsKey([int]$_.ProcessId) -and $_.CreationDate -ge $birth[$parent] }); " +
    "foreach($child in $next){$birth[[int]$child.ProcessId]=$child.CreationDate} } while($next.Count); $ids=@($birth.Keys); " +
    "$owned=@($all | Where-Object ProcessId -in $ids); " +
    "$app=@($owned | Where-Object ExecutablePath -eq " + psString(executable) + "); if($app.Count -ne 1){throw 'EPOCH_BINARY_OWNERSHIP_HOLD'}; " +
    "$ports=@(Get-NetTCPConnection -State Listen | Where-Object LocalPort -in @(3180,3181," + port + ")); " +
    "$cdp=@($ports | Where-Object LocalPort -eq " + port + "); " +
    "if($cdp.Count -ne 1 -or 3180 -notin $ports.LocalPort -or @($ports | Where-Object {$_.LocalAddress -notin @('127.0.0.1','::1') -or $_.OwningProcess -notin $ids}).Count){throw 'EPOCH_LISTENER_OWNERSHIP_HOLD'}; " +
    "$web=@($owned | Where-Object { $_.ProcessId -eq $cdp[0].OwningProcess -and $_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine.IndexOf(" + psString(userData) + ",[StringComparison]::OrdinalIgnoreCase) -ge 0 }); " +
    "if($web.Count -ne 1){throw 'EPOCH_WEBVIEW_PROFILE_HOLD'}; " +
    "@{binary=$app[0].ExecutablePath;webview=$web[0].ProcessId;profile=" + psString(userData) +
    ";listeners=@($ports | Select-Object LocalAddress,LocalPort,OwningProcess);processes=@($owned | ForEach-Object {@{name=$_.Name;pid=$_.ProcessId;created=$_.CreationDate.ToUniversalTime().Ticks.ToString()}})} | ConvertTo-Json -Compress -Depth 4";
  return JSON.parse(onePowerShell(script, 60000));
}
function assertOwnedRuntimeStopped(runtime) {
  const identities = runtime.processes.map(p => {
    assert(Number.isInteger(p.pid) && /^\d+$/.test(p.created));
    return p.pid + "='" + p.created + "'";
  }).join(";");
  const result = onePowerShell("$ErrorActionPreference='Stop'; $expected=@{" + identities + "}; " +
    "$deadline=[datetime]::UtcNow.AddSeconds(45); do { $live=@(Get-CimInstance Win32_Process | Where-Object { " +
    "($expected.ContainsKey([int]$_.ProcessId) -and $expected[[int]$_.ProcessId] -eq $_.CreationDate.ToUniversalTime().Ticks.ToString()) -or " +
    "($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -and $_.CommandLine.IndexOf(" + psString(runtime.profile) +
    ",[StringComparison]::OrdinalIgnoreCase) -ge 0) }); if($live.Count){Start-Sleep -Milliseconds 300} } while($live.Count -and [datetime]::UtcNow -lt $deadline); " +
    "if($live.Count){throw ('EPOCH_OWNED_PROCESSES_REMAIN='+($live.ProcessId -join ','))}; 'STOPPED'", 60000);
  assert.equal(result, "STOPPED");
}
async function connectToOwnedPage(chromium, port, started, userData) {
  let last = "";
  const origin = "http://127.0.0.1:" + port;
  for (let i = 0; i < 200; i++) {
    if (started.exitCode !== null) throw new Error("Tauri runner ended before WebView2 CDP was available.");
    try {
      const response = await fetch(origin + "/json/version", { signal: AbortSignal.timeout(500) });
      if (response.ok) {
        const runtime = observeOwnedRuntime(port, started.pid, userData);
        const browser = await chromium.connectOverCDP(origin, { timeout: 10000 });
        for (let j = 0; j < 100; j++) {
          const page = browser.contexts().flatMap(ctx => ctx.pages())
            .find(p => p.url().startsWith("http://127.0.0.1:3180/"));
          if (page) {
            await page.locator('[data-epoch-host="native"]').waitFor({ timeout: 30000 });
            await page.getByText("Local SQLite workspace").first().waitFor({ timeout: 10000 });
            return { browser, page, runtime };
          }
          await sleep(300);
        }
        await browser.close().catch(() => undefined);
        throw new Error("CDP exposed no matching native EPOCH page.");
      }
    } catch (error) {
      last = error.message;
      if (last.includes("matching native EPOCH page") || last.includes("OWNERSHIP_HOLD") || last.includes("WEBVIEW_PROFILE_HOLD")) throw error;
    }
    await sleep(400);
  }
  throw new Error("Native WebView2 CDP not reachable: " + last);
}
async function waitForCount(page, value, label) {
  await page.locator(".epoch-stats").getByText(String(value) + " " + label, { exact: true })
    .waitFor({ timeout: 30000 });
}
async function previewExample(page) {
  await page.locator(".epoch-toolbar-more > summary").click();
  await page.getByRole("button", { name: "Explore examples" }).click();
  const dialog = page.getByRole("dialog", { name: "Example timelines" });
  await dialog.waitFor();
  await dialog.locator(".epoch-sample-card").filter({ hasText: "From zero to computing" })
    .getByRole("button", { name: "Preview example" }).click();
  const review = page.getByRole("dialog", { name: "Review EPOCH import" });
  await review.waitFor();
  await review.getByText("Valid EPOCH data.").first().waitFor();
  return review;
}
// The native Inspector renders its selected-entry container only after a
// real event is selected. Reloading EPOCH resets that selection by design.
async function selectAcceptanceEvent(page) {
  await page.locator('button[data-epoch-tab="timeline"]').click();
  await page.locator(".epoch-event-card").filter({ hasText: EVENT }).click();
  await page.locator(".epoch-inspector")
    .getByText(EVENT, { exact: true }).first()
    .waitFor({ state: "visible", timeout: 15000 });
}
async function phaseOne(page) {
  await page.getByRole("button", { name: "Add an event" }).click();
  let dialog = page.getByRole("dialog", { name: "Create EPOCH content" });
  await dialog.locator('input[placeholder="e.g. First prototype completed"]').fill(EVENT);
  await dialog.locator('input[type="number"]').first().fill("2026");
  await dialog.getByRole("button", { name: "Save event" }).click();
  await dialog.waitFor({ state: "hidden" });
  await waitForCount(page, 1, "entry");
  await page.locator(".epoch-chronology__actions")
    .getByRole("button", { name: /New timeline/ }).click();
  dialog = page.getByRole("dialog", { name: "Create EPOCH content" });
  await dialog.locator('input[placeholder="e.g. The first computers"]').fill(TIMELINE);
  await dialog.getByRole("checkbox", { name: EVENT }).check();
  await dialog.getByRole("button", { name: "Create timeline" }).click();
  await dialog.waitFor({ state: "hidden" });
  await waitForCount(page, 1, "timeline");
  await selectAcceptanceEvent(page);
  return { ui: "event created, timeline membership selected, Inspector displayed" };
}
async function nativePreviewCounts(page) {
  return page.evaluate(async () => {
    const bridge = globalThis.__TAURI_INTERNALS__;
    if (typeof bridge?.invoke !== "function") throw new Error("Native Tauri IPC unavailable");
    const snapshot = await bridge.invoke("get_workspace");
    return {
      nodes: snapshot.nodes.length, claims: snapshot.claims.length,
      timelines: snapshot.timelines.length, suggestions: snapshot.suggestions.length
    };
  });
}
async function phaseTwo(page) {
  await waitForCount(page, 1, "entry");
  await waitForCount(page, 1, "timeline");
  const before = await nativePreviewCounts(page);
  let review = await previewExample(page);
  await review.getByRole("button", { name: "Keep workspace unchanged" }).click();
  await review.waitFor({ state: "hidden" });
  const afterCancel = await nativePreviewCounts(page);
  assert.deepEqual(afterCancel, before, "Cancelled native import changed SQLite workspace");
  review = await previewExample(page);
  await review.getByRole("button", { name: "Import into EPOCH" }).click();
  await review.waitFor({ state: "hidden", timeout: 30000 });
  await waitForCount(page, 8, "entries");
  await waitForCount(page, 5, "timelines");
  const fromFile = JSON.parse(readFileSync(join(root, "examples", "simple-events.json"), "utf8"));
  const dataset = normalizeEpochImport(fromFile, "My project milestones");
  let result;
  if (dialogContext) {
    // Native OS picker cancellation cannot mutate SQLite or show an import review.
    const beforePicker = await nativePreviewCounts(page);
    const beforePickerSqlite = readEpochNativeSnapshot(join(dialogContext.profile, "epoch.sqlite3"));
    await page.getByRole("button", { name: "Import JSON" }).click();
    driveNativeDialog("Cancel");
    await sleep(250);
    assert.deepEqual(await nativePreviewCounts(page), beforePicker,
      "Cancelling native Windows Open changed the workspace");
    assert.deepEqual(readEpochNativeSnapshot(join(dialogContext.profile, "epoch.sqlite3")), beforePickerSqlite,
      "Cancelling native Windows Open changed SQLite records");
    assert.equal(await page.getByRole("dialog", { name: "Review EPOCH import" }).count(), 0,
      "Cancelling native Windows Open unexpectedly opened an import review");
    // Real OS Open -> released platform adapter -> native Rust import preview.
    // Use exactly the admitted synthetic input path for malformed-file recovery.
    const fixtureBytes = readFileSync(dialogContext.fixture);
    try {
      writeFileSync(dialogContext.fixture, "{invalid JSON");
      await page.getByRole("button", { name: "Import JSON", exact: true }).click();
      driveNativeDialog("Open", dialogContext.fixture);
      await page.getByText(/Import preview failed/).first().waitFor();
      assert.deepEqual(readEpochNativeSnapshot(join(dialogContext.profile, "epoch.sqlite3")), beforePickerSqlite);
    } finally {
      writeFileSync(dialogContext.fixture, fixtureBytes);
    }
    await page.getByRole("button", { name: "Import JSON" }).click();
    driveNativeDialog("Open", dialogContext.fixture);
    const review = page.getByRole("dialog", { name: "Review EPOCH import" });
    await review.waitFor({ timeout: 30000 });
    await review.getByText("Valid EPOCH data.").first().waitFor();
    await review.getByRole("button", { name: "Import into EPOCH" }).click();
    await review.waitFor({ state: "hidden", timeout: 30000 });
    const afterPicker = await nativePreviewCounts(page);
    assert.equal(afterPicker.nodes - beforePicker.nodes, 3,
      "Native Open must add three authored events");
    assert.equal(afterPicker.claims, beforePicker.claims,
      "Native Open must not invent claims");
    assert.equal(afterPicker.timelines - beforePicker.timelines, 1,
      "Native Open must add exactly one timeline");
    result = { nodesAdded: 3, claimsAdded: 0, timelinesAdded: 1 };
  } else {
    // Core E2E retains its independently qualified direct Tauri IPC case.
    result = await page.evaluate(async doc => {
      const bridge = globalThis.__TAURI_INTERNALS__;
      const preview = await bridge.invoke("preview_import", { dataset: doc });
      if (preview.conflicts.length || preview.incomingNodes !== 3 || preview.incomingClaims !== 0
          || preview.incomingTimelines !== 1) throw new Error("Native IPC simple-events preview invalid");
      return bridge.invoke("commit_import", { reviewId: preview.reviewId });
    }, dataset);
  }
  assert.equal(result.nodesAdded, 3, "Simple events must add three native nodes");
  assert.equal(result.claimsAdded, 0, "Simple events must not invent claims");
  assert.equal(result.timelinesAdded, 1, "Simple events must add one timeline");
  await page.reload();
  await page.locator('[data-epoch-host="native"]').waitFor();
  await waitForCount(page, 11, "entries");
  await waitForCount(page, 6, "timelines");
  // Page reload resets selectedNodeId. The placeholder "Entry details"
  // panel has no .epoch-inspector class; reselect before responsive checks.
  await selectAcceptanceEvent(page);
  await page.locator('button[data-epoch-tab="graph"]').click();
  await page.locator(".epoch-edges path").first().waitFor({ timeout: 15000 });
  assert((await page.locator(".epoch-node").count()) >= 11, "Graph nodes missing");
  assert((await page.locator(".epoch-edges path").count()) >= 6, "Graph claims missing");
  assert.equal(ownerWin32("resize", 980, 800), "EPOCH_WINDOW_RESIZED");
  await sleep(500);
  const widthState = await page.evaluate(() => {
    const doc = globalThis.document;
    const inspector = doc.querySelector(".epoch-inspector");
    const rail = doc.querySelector(".epoch-workspace > .nw-workspace-layout__right");
    const panelRect = inspector?.getBoundingClientRect();
    const railRect = rail?.getBoundingClientRect();
    const railDisplay = rail ? globalThis.getComputedStyle(rail).display : null;
    const windowWidth = globalThis.innerWidth;
    const windowHeight = globalThis.innerHeight;
    return {
      windowWidth, windowHeight,
      rootOverflow: doc.documentElement.scrollWidth - doc.documentElement.clientWidth,
      selectedEntryDisplayed: Boolean(inspector?.textContent?.includes("EPOCH Acceptance Event")),
      inspectorVisible: Boolean(panelRect && railRect &&
        panelRect.width > 150 && panelRect.height > 60 && railRect.width > 150 &&
        railDisplay !== "none" && railRect.left >= -2 &&
        railRect.right <= windowWidth + 2 &&
        railRect.top < windowHeight && railRect.bottom > 0),
      inspectorRect: panelRect ? {
        left: panelRect.left, top: panelRect.top,
        width: panelRect.width, height: panelRect.height
      } : null,
      rightRailRect: railRect ? {
        left: railRect.left, right: railRect.right,
        top: railRect.top, bottom: railRect.bottom,
        width: railRect.width, height: railRect.height
      } : null,
      rightRailDisplay: railDisplay
    };
  });
  const responsiveDetails = JSON.stringify(widthState);
  assert(widthState.selectedEntryDisplayed,
    "980px selection missing from Inspector: " + responsiveDetails);
  assert(widthState.rootOverflow <= 2,
    "980px native viewport has horizontal document overflow: " + responsiveDetails);
  assert(widthState.inspectorVisible,
    "980px native selected-entry Inspector off-screen or hidden: " + responsiveDetails);
  return { ui: "import cancel preserved counts, example reviewed and committed, graph/980px inspected",
    nativeSimpleEventsIpc: "3 nodes / 0 claims / 1 timeline",
    nativeFilePicker: dialogContext ? "WINDOWS_OPEN_CANCEL_IMPORT_PASS" : "NOT_TESTED",
    widthState };
}
async function phaseThree(page) {
  await waitForCount(page, 11, "entries");
  await waitForCount(page, 6, "timelines");
  await page.locator('button[data-epoch-tab="graph"]').click();
  assert((await page.locator(".epoch-node").count()) >= 11);
  await selectAcceptanceEvent(page);
  let nativeFileDialog = { status: "NOT_TESTED" };
  if (dialogContext) {
    const beforeExport = await nativePreviewCounts(page);
    const beforeExportSqlite = readEpochNativeSnapshot(join(dialogContext.profile, "epoch.sqlite3"));
    await page.locator(".epoch-toolbar-more > summary").click();
    await page.getByRole("button", { name: "Export JSON" }).click();
    driveNativeDialog("Save", dialogContext.exported);
    await waitForExport(dialogContext.exported);
    const bytes = readFileSync(dialogContext.exported);
    const exported = JSON.parse(bytes.toString("utf8"));
    assert.equal(exported.schema, "nobodyworld.epoch", "Wrong native export schema");
    assert.equal(exported.version, 1);
    assert.equal(exported.nodes.length, 11);
    assert.equal(exported.claims.length, 6);
    assert.equal(exported.timelines.length, 6);
    // Native OS Open of saved JSON -> actual EPOCH/Rust preview, then cancel
    // without duplicating records in the already accepted profile.
    await page.getByRole("button", { name: "Import JSON" }).click();
    driveNativeDialog("Open", dialogContext.exported);
    const review = page.getByRole("dialog", { name: "Review EPOCH import" });
    await review.waitFor({ timeout: 30000 });
    await review.getByText("Valid EPOCH data.").first().waitFor();
    await review.getByRole("button", { name: "Keep workspace unchanged" }).click();
    await review.waitFor({ state: "hidden" });
    assert.deepEqual(await nativePreviewCounts(page), beforeExport,
      "Export/reopen native preview must not mutate SQLite");
    assert.deepEqual(readEpochNativeSnapshot(join(dialogContext.profile, "epoch.sqlite3")), beforeExportSqlite,
      "Export/reopen native preview changed SQLite records");
    const timelinePath = join(dialogContext.profile, "exports", "epoch-timeline.epoch.json");
    await page.locator(".epoch-rail-item").filter({ hasText: TIMELINE }).first().click();
    await page.getByRole("button", { name: "Export timeline", exact: true }).click();
    driveNativeDialog("Save", timelinePath);
    await waitForExport(timelinePath);
    const subset = JSON.parse(readFileSync(timelinePath, "utf8"));
    assert.equal(subset.nodes.length, 1);
    assert.equal(subset.nodes[0].title, EVENT);
    assert.equal(subset.claims.length, 0);
    await page.getByRole("button", { name: "Import JSON", exact: true }).click();
    driveNativeDialog("Open", timelinePath);
    const timelineReview = page.getByRole("dialog", { name: "Review EPOCH import" });
    await timelineReview.waitFor();
    await timelineReview.getByRole("button", { name: "Cancel", exact: true }).click();
    await timelineReview.waitFor({ state: "hidden" });
    assert.deepEqual(readEpochNativeSnapshot(join(dialogContext.profile, "epoch.sqlite3")), beforeExportSqlite);
    const backup = join(dialogContext.profile, "exports", "epoch-backup.sqlite3");
    await page.locator(".epoch-toolbar-more > summary").click();
    await page.getByRole("button", { name: "Back up workspace", exact: true }).click();
    driveNativeDialog("Save", backup);
    await waitForExport(backup);
    await page.getByText(/Workspace backup saved/).waitFor();
    assert.deepEqual(readEpochNativeSnapshot(backup), beforeExportSqlite);
    assert.deepEqual(readEpochNativeSnapshot(join(dialogContext.profile, "epoch.sqlite3")), beforeExportSqlite);
    // Exercise the actual fs plugin on the file picked by this window. Read-only
    // attributes simulate a destination that becomes unwritable after selection.
    const originalMode = statSync(dialogContext.exported).mode & 0o777;
    let writeFailure;
    try {
      chmodSync(dialogContext.exported, 0o444);
      writeFailure = await page.evaluate(async path => {
        const { writeTextFile } = await import("/node_modules/@tauri-apps/plugin-fs/dist-js/index.js");
        const dataset = await globalThis.__TAURI_INTERNALS__.invoke("export_dataset");
        try {
          await writeTextFile(path, JSON.stringify(dataset, null, 2));
          return null;
        } catch (error) {
          return String(error);
        }
      }, dialogContext.exported);
    } finally {
      chmodSync(dialogContext.exported, originalMode);
    }
    assert.match(writeFailure ?? "", /access (?:is )?denied|os error 5|permission denied/i);
    assert.deepEqual(readFileSync(dialogContext.exported), bytes);
    assert.deepEqual(readEpochNativeSnapshot(join(dialogContext.profile, "epoch.sqlite3")), beforeExportSqlite);
    nativeFileDialog = {
      failedWrite: { nativeError: writeFailure, originalExportBytesPreserved: true, logicalWorkspacePreserved: true },
      timelineExport: { nodes: subset.nodes.length, claims: subset.claims.length, reopened: true },
      backup: { logicalTables: Object.keys(beforeExportSqlite), sha256: createHash("sha256").update(readFileSync(backup)).digest("hex") },
      status: "WINDOWS_SAVE_AND_REOPEN_PREVIEW_PASS",
      exportedFile: dialogContext.exported,
      sha256: createHash("sha256").update(bytes).digest("hex")
    };
  }
  return { ui: "full dataset and Inspector persisted through a second desktop restart",
    nativeFileDialog };
}
async function cycle(index, chromium, profile, evidence, phase) {
  checkNoExistingNative();
  const port = await availablePort();
  const userData = join(profile, "webview2-" + index);
  mkdirSync(userData, { recursive: false });
  const log = join(evidence, "tauri-cycle-" + index + ".log");
  const fd = openSync(log, "wx");
  const env = {
    ...process.env,
    EPOCH_DEV_DATA_DIR: profile,
    WEBVIEW2_USER_DATA_FOLDER: userData,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" + port
  };
  let started;
  try {
    started = spawn(process.env.ComSpec || "cmd.exe",
      ["/d", "/s", "/c", "corepack pnpm@12.10.1 tauri:dev"],
      { cwd: root, env, windowsHide: true, stdio: ["ignore", fd, fd] });
  } finally { closeSync(fd); }
  const report = { phase: index, cdpPort: port, startedAt: new Date().toISOString(),
    result: "INCOMPLETE", toolingExitCode: null };
  let browser;
  let ownedPage;
  let nativeClosed = false;
  try {
    const connection = await connectToOwnedPage(chromium, port, started, userData);
    report.runtime = connection.runtime;
    browser = connection.browser;
    const page = connection.page;
    ownedPage = page;
    await page.evaluate(() => {
      const counts = { trustedClicks: 0, scriptedClicks: 0, changes: 0, keydowns: 0 };
      globalThis.epochAcceptanceInputs = counts;
      document.addEventListener("click", event => { counts[event.isTrusted ? "trustedClicks" : "scriptedClicks"]++; }, true);
      document.addEventListener("change", () => { counts.changes++; }, true);
      document.addEventListener("keydown", () => { counts.keydowns++; }, true);
    });
    const outcome = await phase(page);
    report.interactions = await page.evaluate(() => globalThis.epochAcceptanceInputs);
    assert.equal(ownerWin32("close"), "EPOCH_WINDOW_CLOSED");
    nativeClosed = true;
    report.result = "UI_ASSERTIONS_PASS";
    report.outcome = outcome;
  } catch (error) {
    report.result = "HOLD";
    if (ownedPage) {
      report.visibleState = await ownedPage.locator("body").innerText({ timeout: 3000 }).then(text => text.slice(0, 12000)).catch(() => undefined);
    }
    report.failure = {
      message: error instanceof Error ? error.message : String(error),
      phase: index
    };
    throw error;
  } finally {
    if (!nativeClosed) {
      try {
        const result = ownerWin32("close");
        report.emergencyClose = result;
      } catch (error) {
        report.closeWarning = error.message;
        // A failed file-dialog action can leave its owner disabled. Dismiss
        // only the same fully verified EPOCH dialog before closing that owner.
        if (dialogContext && error.message.includes("EPOCH_WINDOW_CLOSE_REFUSED")) {
          try {
            report.recoveryDialog = driveNativeDialog("Cancel");
            report.emergencyClose = ownerWin32("close");
          } catch (recoveryError) {
            report.recoveryWarning = recoveryError.message;
          }
        }
      }
    }
    if (browser) await browser.close().catch(() => undefined);
    if (started.exitCode === null) {
      await Promise.race([
        new Promise(resolveDone => started.once("exit", resolveDone)),
        sleep(20000)
      ]);
    }
    report.toolingExitCode = started.exitCode;
    try {
      assert.equal(started.exitCode, 0, "Owned Tauri launcher did not exit cleanly");
      checkNoExistingNative(port);
      if (report.runtime) assertOwnedRuntimeStopped(report.runtime);
      report.cleanup = "PASS";
    } catch (cleanupError) {
      report.cleanup = "HOLD";
      report.cleanupWarning = cleanupError.message;
    }
    report.finishedAt = new Date().toISOString();
    writeFileSync(join(evidence, "cycle-" + index + ".json"),
      JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  }
  assert.equal(report.cleanup, "PASS", report.cleanupWarning);
  return report;
}
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { process.stdout.write(help); return; }
  // Help and invalid arguments must work without optional native fixtures.
  const { exerciseResearch, exerciseFileIntegrity, exerciseExchangeHistories, exerciseWorkflows, verifyWorkflowRestart, exerciseScale, verifyScaleRestart } = await import("./epoch-native-workflows.mjs");
  assert.equal(process.platform, "win32", "Windows 11 required");
  assert(/^v24\./.test(process.version), "EPOCH requires Node 24");
  for (const name of ["EPOCH_DEV_DATA_DIR", "WEBVIEW2_USER_DATA_FOLDER", "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"]) {
    assert(!process.env[name], "Existing " + name + " override refused");
  }
  const evidenceRoot = acceptanceEvidenceRoot();
  const head = verifiedRepo(root, args.expected);
  const photoshoot = resolve(args.photoshoot);
  const photoHead = verifiedRepo(photoshoot);
  const modulePath = join(photoshoot, "node_modules", "playwright", "index.mjs");
  assert(existsSync(modulePath), "Reuse the already installed Photoshoot Playwright module");
  assert(existsSync(executable), "Build the exact EPOCH debug binary before this acceptance run");
  checkNoExistingNative();
  if (args.nativeDialogs) validateNativeDialogScript();
  if (args.preflight) {
    process.stdout.write(JSON.stringify({ status: "PREFLIGHT_PASS", sourceHead: head,
      photoshootHead: photoHead, executable, playwrightModule: modulePath }) + "\n");
    return;
  }
  const { chromium } = await import(pathToFileURL(modulePath).href);
  const profile = mkdtempSync(join(tmpdir(), "epoch-acceptance-native-e2e-"));
  const evidence = mkdtempSync(join(evidenceRoot, "native-"));
  if (args.nativeDialogs) {
    const fixtureDir = join(profile, "fixtures");
    const exportDir = join(profile, "exports");
    mkdirSync(fixtureDir);
    mkdirSync(exportDir);
    const fixture = join(fixtureDir, "simple-events.json");
    const exported = join(exportDir, "epoch-export.epoch.json");
    writeFileSync(fixture, readFileSync(join(root, "examples", "simple-events.json")),
      { flag: "wx" });
    dialogContext = { profile, fixture, exported };
  }
  const result = { schema: "nw.epoch.native-e2e/v1", status: "HOLD",
    sourceHead: head, photoshootHead: photoHead, profile, evidence,
    nativeUiAutomated: true, nativeFilePicker: args.nativeDialogs ? "PENDING" : "NOT_TESTED",
    nativeWindowCapture: "NOT_TESTED", baselineApproval: "NOT_PERFORMED",
    cycles: [], errors: [] };
  try {
    const context = { profile, root, evidence, resize: (width, height) => ownerWin32("resize", width, height) };
    let phases = [phaseOne, phaseTwo, phaseThree];
    if (args.visualCheckpoint) phases = [async page => {
      await phaseOne(page);
      await page.locator(".epoch-inspector").getByText(EVENT, { exact: true }).first().waitFor();
      ownerWin32("resize", 1440, 900);
      await page.waitForFunction(() => innerWidth >= 1400 && document.fonts.status === "loaded");
      const marker = join(evidence, "visual-ready.json");
      writeFileSync(marker, JSON.stringify({ sourceHead: head, checkpoint: "selected event", evidence }), { flag: "wx" });
      process.stdout.write("EPOCH_VISUAL_CHECKPOINT_READY=" + marker + "\n");
      // The external reviewed capture pipeline records its outcome separately.
      const deadline = Date.now() + 90000;
      const reply = join(evidence, "visual-finished.json");
      while (!existsSync(reply) && Date.now() < deadline) await sleep(250);
      assert(existsSync(reply), "Visual capture window expired");
      return { checkpoint: "selected event" };
    }];
    else if (args.journeys) phases = [async page => ({guided:await exerciseWorkflows(page, context),exchange:await exerciseExchangeHistories(page, context)}), verifyWorkflowRestart];
    else if (args.management) phases = [page => exerciseManagement(page, context), verifyManagementRestart];
    else if (args.scale || args.fileIntegrity || args.research) {
      const fileContext = { ...context, size: args.scale, fixture: dialogContext.fixture,
        memory: () => JSON.parse(ownerWin32("memory")),
        saveResearchFiles: async page => {
          const exportedPath = dialogContext.exported;
          const backupPath = join(profile, "exports", "epoch-backup.sqlite3");
          for (const [action,path] of [["Export JSON",exportedPath],["Back up workspace",backupPath]]) {
            await page.locator(".epoch-toolbar-more > summary").click();
            await page.getByRole("button", {name:action,exact:true}).click();
            driveNativeDialog("Save", path);
            await waitForExport(path);
          }
          return {exportedPath,backupPath};
        },
        openFixture: async page => {
          await page.getByRole("button", { name: "Import JSON", exact: true }).click();
          driveNativeDialog("Open", dialogContext.fixture);
        } };
      phases = args.research ? [page => exerciseResearch(page, fileContext)] : args.fileIntegrity ? [page => exerciseFileIntegrity(page, fileContext)]
        : [page => exerciseScale(page, fileContext)];
      if (args.scale === 1000) phases.push(verifyScaleRestart);
    }
    for (const [index, phase] of phases.entries()) {
      const record = await cycle(index + 1, chromium, profile, evidence, phase);
      result.cycles.push(record);
      const dbPath = join(profile, "epoch.sqlite3");
      const state = readDatabase(dbPath);
      if (args.visualCheckpoint || args.journeys || args.management || args.scale || args.fileIntegrity || args.research) {
        result.cycles[index].sqlite = state;
        continue;
      }
      checkDb(state, "cycle " + (index + 1));
      if (index === 0) {
        assert.deepEqual(state.counts,
          { nodes: 1, claims: 0, timelines: 1, suggestions: 0 });
      } else {
        assert.equal(state.counts.nodes, 11);
        assert.equal(state.counts.claims, 6);
        assert.equal(state.counts.timelines, 6);
        // Import may retain reviewable, unpromoted suggestions; they are not claims.
        assert.equal(state.importedClaimProvenances.length, 6);
      }
      result.cycles[index].sqlite = state;
      result.cycles[index].databaseSha256 =
        createHash("sha256").update(readFileSync(dbPath)).digest("hex");
      writeFileSync(join(evidence, "sqlite-cycle-" + (index + 1) + ".json"),
        JSON.stringify(state, null, 2) + "\n", { flag: "wx" });
    }
    if (args.nativeDialogs && !args.scale && !args.journeys && !args.fileIntegrity && !args.research) {
      assert.equal(result.cycles[1].outcome?.nativeFilePicker,
        "WINDOWS_OPEN_CANCEL_IMPORT_PASS");
      assert.equal(result.cycles[2].outcome?.nativeFileDialog?.status,
        "WINDOWS_SAVE_AND_REOPEN_PREVIEW_PASS");
      result.nativeFilePicker = "WINDOWS_OPEN_CANCEL_SAVE_REOPEN_PREVIEW_PASS";
    }
    if (args.scale) result.nativeFilePicker = "WINDOWS_OPEN_SYNTHETIC_SCALE_FIXTURE_PASS";
    if (args.research) result.nativeFilePicker = "WINDOWS_RESEARCH_OPEN_EXPORT_BACKUP_PASS";
    if (args.fileIntegrity) result.nativeFilePicker = "WINDOWS_OPEN_NEGATIVE_AND_IDENTITY_CASES_PASS";
    result.status = args.research ? "PASS_NATIVE_RESEARCH" : args.visualCheckpoint ? "VISUAL_CHECKPOINT_COMPLETED" : args.fileIntegrity ? "PASS_NATIVE_FILE_INTEGRITY" : args.management ? "PASS_NATIVE_MUTATION_COMPOSITION_RESTART" : args.journeys ? "PASS_REVIEW_DISCOVERY_TRAIL_RESTART" :
      args.scale ? "PASS_NATIVE_DESKTOP_SCALE" : args.nativeDialogs ?
      "PASS_NATIVE_UI_IPC_SQLITE_AND_DIALOGS" : "PASS_NATIVE_UI_IPC_SQLITE";
  } catch (error) {
    result.errors.push(error.message);
    process.exitCode = 1;
  } finally {
    writeFileSync(join(evidence, "report.json"), JSON.stringify(result, null, 2) + "\n",
      { flag: "wx" });
    process.stdout.write("EPOCH_NATIVE_E2E=" + result.status + "\n"
      + "SOURCE_HEAD=" + head + "\nPROFILE=" + profile
      + "\nEVIDENCE=" + evidence + "\n"
      + (result.errors.length ? "ERROR=" + result.errors.join("; ") + "\n" : ""));
  }
}
main().catch(error => {
  process.stderr.write("EPOCH_NATIVE_E2E_PREFLIGHT_FAIL=" + error.message + "\n");
  process.exitCode = 2;
});
