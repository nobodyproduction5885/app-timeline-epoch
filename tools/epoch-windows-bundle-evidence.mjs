#!/usr/bin/env node
// EPOCH-owned current-source Windows packaging evidence. Never install.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, openSync, closeSync, readFileSync, writeFileSync, readdirSync,
  lstatSync, copyFileSync, constants } from "node:fs";
import { join, resolve, dirname, relative, basename } from "node:path";
import { homedir, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { bundleReceiptSchema, hash, containsPath, assertOrdinary,
  assertFreshReleaseTarget, assertBundleName, assertBundleBytes, verifyBundleReceipt, readPinnedReceipt } from "./epoch-bundle-receipt.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "src-tauri", "target");
const release = join(target, "release");
const bundleRoot = join(root, "src-tauri", "target", "release", "bundle");
const expectedId = "com.nobodyworld.epoch";
const hex = /^[a-f0-9]{40}$/;
function git(...args) {
  return execFileSync("git", ["-C", root, ...args],
    { encoding: "utf8", timeout: 15000 }).trim();
}
function powerShell(text) {
  return execFileSync("pwsh", ["-NoProfile", "-NoLogo", "-NonInteractive", "-Command", text],
    { encoding: "utf8", timeout: 60000, windowsHide: true }).trim();
}
function psString(value) { return "'" + value.replaceAll("'", "''") + "'"; }
function exists(path) {
  try { lstatSync(path); return true; }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}
function inspectPath(path, kind) {
  assertOrdinary(path, kind);
  assert(/^[A-Za-z]:[\\/]/.test(path), "Ordinary local drive path required");
  assert.equal(powerShell("$ErrorActionPreference='Stop'; $p=" + psString(path) +
    "; if ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($p)).DriveType -ne 'Fixed') { throw 'FIXED_DRIVE_REQUIRED' }" +
    "; while($p){ $i=Get-Item -LiteralPath $p -Force -ErrorAction Stop; " +
    "if($i.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'REPARSE_PATH_REFUSED'}; " +
    "$p=[IO.Path]::GetDirectoryName($p) }; 'PASS'"), "PASS");
}
function evidenceRoot() {
  const selected = process.env.EPOCH_ACCEPTANCE_EVIDENCE_ROOT;
  assert(selected && /^[A-Za-z]:[\\/]/.test(selected), "Set the reviewed managed EPOCH_ACCEPTANCE_EVIDENCE_ROOT");
  const path = resolve(selected);
  assert.equal(selected, path, "Noncanonical evidence path");
  inspectPath(path, "directory");
  const exclusions = [root, tmpdir(), join(homedir(), "Downloads"), join(homedir(), "Desktop"),
    resolve(root, git("rev-parse", "--git-common-dir"))];
  for (const name of ["APPDATA", "LOCALAPPDATA"]) {
    assert(process.env[name], name + " is required");
    exclusions.push(join(process.env[name], expectedId));
  }
  for (const entry of git("worktree", "list", "--porcelain", "-z").split("\0")) {
    if (entry.startsWith("worktree ")) exclusions.push(entry.slice(9));
  }
  for (const excluded of exclusions) {
    assert(!containsPath(excluded, path) && !containsPath(path, excluded),
      "Evidence root overlaps source, owner data or excluded storage");
  }
  // The caller's accepted Toolkit admission must additionally verify real
  // storage role, redirected known folders, access and capacity for this run.
  return path;
}
function parse(argv) {
  if (argv.length === 1 && argv[0] === "--help") return { help: true };
  const args = { sha: "", mode: "", receipt: "", digest: "" };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (["--preflight", "--build", "--verify-receipt"].includes(arg)) {
      assert(!args.mode, "Exactly one operation required");
      args.mode = arg;
      if (arg === "--verify-receipt") args.receipt = argv[++i] || "";
    } else if (arg === "--expected-head" || arg === "--expected-receipt-sha256") {
      const key = arg === "--expected-head" ? "sha" : "digest";
      assert(!args[key], "Duplicate argument");
      args[key] = argv[++i] || "";
    } else throw new Error("Unknown argument: " + arg);
  }
  assert(hex.test(args.sha) && args.mode, "Exact --expected-head and one operation required");
  if (args.mode === "--verify-receipt") {
    assert(args.receipt && /^[A-Za-z]:[\\/]/.test(args.receipt) &&
      /^[a-f0-9]{64}$/i.test(args.digest), "Absolute receipt path and independently pinned SHA-256 required");
  } else assert(!args.digest, "Receipt digest applies only to verification");
  return args;
}
function sourceIdentity(source) {
  assert.equal(process.platform, "win32", "Windows native bundle required");
  assert(/^v24\./.test(process.version), "Node 24 required");
  assert.equal(git("rev-parse", "HEAD"), source, "Unexpected source commit");
  assert.equal(git("status", "--porcelain", "--untracked-files=all"), "", "Clean source required");
  const { packageManager } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(packageManager, "pnpm@12.10.1");
  for (const filename of ["tauri.windows.conf.json", "tauri.windows.conf.json5", "Tauri.windows.toml"]) {
    assert(!exists(join(root, "src-tauri", filename)), "Platform configuration requires separate review");
  }
  const config = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
  assert.equal(config.identifier, expectedId);
  assert.equal(config.productName, "EPOCH");
  assert.equal(config.bundle.active, true);
  assert.equal(config.bundle.targets, "all");
  const capability = JSON.parse(readFileSync(join(root, "src-tauri", "capabilities", "default.json"), "utf8"));
  for (const permission of ["dialog:default", "fs:allow-read-text-file", "fs:allow-write-text-file"]) {
    assert(capability.permissions.includes(permission), "Native file operation permission missing: " + permission);
  }
  assert(/^\d+\.\d+\.\d+$/.test(config.version), "Unrecognized EPOCH version");
  assert.deepEqual(config.bundle.windows, { allowDowngrades: false }, "Reviewed downgrade policy required");
  assert(!config.bundle.createUpdaterArtifacts, "Updater artifacts require separate review");
  const lockSha256 = Object.fromEntries(["pnpm-lock.yaml", "src-tauri/Cargo.lock"]
    .map(path => [path, hash(readFileSync(join(root, path)))]));
  return { sourceHead: source, sourceTree: git("rev-parse", "HEAD^{tree}"),
    version: config.version, identifier: config.identifier, lockSha256 };
}
function verifyBuild(source) {
  assert(git("branch", "--show-current"), "Detached build checkout rejected");
  for (const key of ["EPOCH_DEV_DATA_DIR", "WEBVIEW2_USER_DATA_FOLDER",
    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "TAURI_SIGNING_PRIVATE_KEY",
    "TAURI_SIGNING_PRIVATE_KEY_PASSWORD", "CARGO_TARGET_DIR", "CARGO_BUILD_TARGET_DIR",
    "CARGO_BUILD_TARGET", "TAURI_CONFIG"]) {
    assert(!process.env[key], key + " must not be set for private bundle qualification");
  }
  inspectPath(root, "directory");
  inspectPath(join(root, "src-tauri"), "directory");
  if (exists(target)) inspectPath(target, "directory");
  assertFreshReleaseTarget(release);
  const run = (exe, args) => execFileSync(exe, args,
    { cwd: root, encoding: "utf8", timeout: 60000, windowsHide: true }).trim();
  const pnpm = run(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "corepack pnpm@12.10.1 --version"]);
  assert.equal(pnpm, "12.10.1", "Exact pnpm required");
  const toolchain = { node: process.version, pnpm, rustc: run("rustc", ["--version"]),
    cargo: run("cargo", ["--version"]) };
  assert.equal(process.arch, "x64", "Expected x64 host");
  assert.match(run("rustc", ["-vV"]), /^host: x86_64-pc-windows-msvc$/m);
  const metadata = JSON.parse(run("cargo", ["metadata", "--locked", "--no-deps", "--format-version", "1",
    "--manifest-path", join(root, "src-tauri", "Cargo.toml")]));
  assert.equal(relative(target, resolve(metadata.target_directory)), "", "Unexpected Cargo target directory");
  assert.equal(spawnSync(process.execPath, [join(root, "tools", "check-tauri-versions.mjs")],
    { cwd: root, windowsHide: true }).status, 0, "Tauri lockfile parity failed");
  assert.equal(powerShell(
    "$ErrorActionPreference='Stop'; $a=@(Get-CimInstance Win32_Process -Filter \"Name='epoch.exe'\" -ErrorAction Stop); " +
    "if($a.Count){throw 'ACTIVE_EPOCH_PROTECTED'}; " +
    "$b=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -in @(3180,3181)}); " +
    "if($b.Count){throw 'DEV_PORT_IN_USE'}; 'PASS'"), "PASS");
  assert.deepEqual(sourceIdentity(source.sourceHead), source, "Source changed during preflight");
  return toolchain;
}
function signingStatus(path) {
  return powerShell("$ErrorActionPreference='Stop'; (Get-AuthenticodeSignature -LiteralPath " +
    psString(path) + " -ErrorAction Stop).Status.ToString()");
}
function main() {
  const input = parse(process.argv.slice(2));
  if (input.help) {
    process.stdout.write("Usage: node tools/epoch-windows-bundle-evidence.mjs " +
      "--expected-head <40-hex-SHA> (--preflight|--build) or --verify-receipt <absolute-report.json> " +
      "--expected-receipt-sha256 <digest>\n" +
      "Set EPOCH_ACCEPTANCE_EVIDENCE_ROOT to the reviewed managed run directory. Build/verify only; no installation.\n");
    return;
  }
  const source = sourceIdentity(input.sha);
  const selected = evidenceRoot();
  if (input.mode === "--verify-receipt") {
    const receiptPath = resolve(input.receipt);
    assert.equal(input.receipt, receiptPath, "Noncanonical receipt path");
    const directory = dirname(receiptPath);
    assert.equal(basename(receiptPath), "report.json");
    assert.equal(relative(selected, dirname(directory)), "", "Receipt must be in a direct child of the admitted evidence root");
    assert(/^bundle-[0-9a-f-]{36}$/.test(basename(directory)), "Unexpected bundle run directory");
    inspectPath(receiptPath, "file");
    verifyBundleReceipt(readPinnedReceipt(receiptPath, input.digest), source, directory, signingStatus, inspectPath);
    assert.deepEqual(sourceIdentity(input.sha), source, "Source changed during receipt verification");
    process.stdout.write("EPOCH_CURRENT_BUNDLE_RECEIPT=PASS_READ_ONLY\nSOURCE_HEAD=" + input.sha + "\nINSTALLED_LIFECYCLE=HOLD\n");
    return;
  }
  const toolchain = verifyBuild(source);
  if (input.mode === "--preflight") {
    process.stdout.write("EPOCH_WINDOWS_BUNDLE_PREFLIGHT=PASS\nSOURCE_HEAD=" + input.sha +
      "\nSOURCE_TREE=" + source.sourceTree + "\nTARGET=Windows NSIS + MSI\n");
    return;
  }
  assert.equal(evidenceRoot(), selected);
  if (!exists(target)) mkdirSync(target);
  inspectPath(target, "directory");
  mkdirSync(release); // Exclusive reservation also refuses a concurrent build.
  inspectPath(release, "directory");
  const evidence = join(selected, "bundle-" + randomUUID());
  mkdirSync(evidence, { recursive: false });
  inspectPath(evidence, "directory");
  const receipt = { schema: bundleReceiptSchema, status: "HOLD", ...source, toolchain,
    createdAt: new Date().toISOString(), installAcceptance: "NOT_RUN", uninstallAcceptance: "NOT_RUN",
    signatureReleaseApproval: "NOT_GRANTED", releasePublication: "NOT_AUTHORIZED", artifacts: [] };
  try {
    const log = join(evidence, "tauri-build.log");
    const fd = openSync(log, "wx");
    let result;
    try {
      result = spawnSync(process.env.ComSpec || "cmd.exe",
        ["/d", "/s", "/c", "corepack pnpm@12.10.1 exec tauri build --verbose --bundles nsis,msi -- --locked"],
        { cwd: root, windowsHide: true, stdio: ["ignore", fd, fd], timeout: 1800000 });
    } finally { closeSync(fd); }
    receipt.buildExitCode = result.status;
    inspectPath(log, "file");
    receipt.buildLogSha256 = hash(readFileSync(log));
    if (result.error || result.status !== 0) throw new Error("Bundling failed: " + (result.error?.message ?? result.status));
    assert.deepEqual(sourceIdentity(input.sha), source, "Source or locks changed during build");
    assert.equal(evidenceRoot(), selected);
    inspectPath(evidence, "directory");
    inspectPath(bundleRoot, "directory");
    for (const [kind, extension] of [["nsis", ".exe"], ["msi", ".msi"]]) {
      const folder = join(bundleRoot, kind);
      inspectPath(folder, "directory");
      const names = readdirSync(folder).filter(name => name.toLowerCase().endsWith(extension));
      assert.equal(names.length, 1, "Exactly one fresh " + kind + " installer required");
      const name = names[0];
      assertBundleName(kind, name, source.version);
      const path = join(folder, name);
      inspectPath(path, "file");
      const bytes = readFileSync(path);
      assertBundleBytes(kind, name, source.version, bytes);
      assert.equal(signingStatus(path), "NotSigned", "Unexpected signature; review required");
      const copied = join(evidence, name);
      copyFileSync(path, copied, constants.COPYFILE_EXCL);
      inspectPath(copied, "file");
      assert.equal(hash(readFileSync(copied)), hash(bytes), "Copied installer hash mismatch");
      receipt.artifacts.push({ kind, name, bytes: bytes.length, sha256: hash(bytes), signature: signingStatus(copied) });
    }
    receipt.status = "PASS_UNINSTALLED_BUNDLE_ARTIFACTS";
    verifyBundleReceipt(receipt, source, evidence, signingStatus, inspectPath);
  } catch (error) {
    receipt.status = "HOLD";
    receipt.error = error instanceof Error ? error.message : String(error);
    process.exitCode = 1;
  } finally {
    receipt.finishedAt = new Date().toISOString();
    assert.equal(evidenceRoot(), selected);
    inspectPath(evidence, "directory");
    const data = JSON.stringify(receipt, null, 2) + "\n";
    writeFileSync(join(evidence, "report.json"), data, { flag: "wx" });
    process.stdout.write("EPOCH_WINDOWS_BUNDLE=" + receipt.status + "\nSOURCE_HEAD=" + input.sha +
      "\nEVIDENCE=" + evidence + "\nRECEIPT_SHA256=" + hash(data) + "\n" +
      (receipt.error ? "ERROR=" + receipt.error + "\n" : ""));
  }
}
try { main(); } catch (error) {
  process.stderr.write("EPOCH_WINDOWS_BUNDLE_PREFLIGHT_HOLD=" + error.message + "\n");
  process.exitCode = 2;
}
