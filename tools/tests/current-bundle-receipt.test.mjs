import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { bundleReceiptSchema, hash, containsPath, assertBundleBytes,
  assertOrdinary, assertFreshReleaseTarget, readPinnedReceipt, verifyBundleReceipt } from "../epoch-bundle-receipt.mjs";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "epoch-receipt-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = { sourceHead: "a".repeat(40), sourceTree: "b".repeat(40),
    version: "0.2.0", identifier: "com.nobodyworld.epoch",
    lockSha256: { "pnpm-lock.yaml": "C".repeat(64), "src-tauri/Cargo.lock": "D".repeat(64) } };
  const log = Buffer.from("synthetic build log");
  writeFileSync(join(dir, "tauri-build.log"), log);
  const artifacts = [["nsis", "EPOCH_0.2.0_x64-setup.exe", Buffer.from("MZ")],
    ["msi", "EPOCH_0.2.0_x64_en-US.msi", Buffer.from([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1])]]
    .map(([kind, name, header]) => {
      const bytes = Buffer.alloc(65537); header.copy(bytes);
      writeFileSync(join(dir, name), bytes);
      return { kind, name, bytes: bytes.length, sha256: hash(bytes), signature: "NotSigned" };
    });
  const receipt = { schema: bundleReceiptSchema, status: "PASS_UNINSTALLED_BUNDLE_ARTIFACTS",
    ...structuredClone(source), buildExitCode: 0, buildLogSha256: hash(log), artifacts,
    toolchain: { node: "v24.0.0", pnpm: "12.10.1", rustc: "rustc 1.89.0", cargo: "cargo 1.89.0" },
    installAcceptance: "NOT_RUN", uninstallAcceptance: "NOT_RUN",
    signatureReleaseApproval: "NOT_GRANTED", releasePublication: "NOT_AUTHORIZED" };
  return { dir, source, receipt, verify: (candidate = receipt, signature = () => "NotSigned") =>
    verifyBundleReceipt(candidate, source, dir, signature) };
}

test("v2 exact-source unsigned receipt verifies both copied artifact bytes and log", t => {
  const f = fixture(t);
  assert.equal(f.verify(), 2);
});
test("receipt refuses historical, unsuccessful, changed-source, lock and authority claims", t => {
  const f = fixture(t);
  for (const change of [
    { schema: "nw.epoch.windows-bundle-evidence/v1" }, { status: "HOLD" },
    { sourceTree: "f".repeat(40) }, { sourceHead: "f".repeat(40) },
    { lockSha256: {} }, { buildExitCode: 1 }, { installAcceptance: "PASS" },
    { uninstallAcceptance: "PASS" }, { releasePublication: "AUTHORIZED" },
    { signatureReleaseApproval: "GRANTED" }
  ]) assert.throws(() => f.verify({ ...f.receipt, ...change }));
});
test("receipt refuses traversal, duplicate kind, missing artifact and wrong signature", t => {
  const f = fixture(t);
  for (const name of ["../outside.exe", "C:\\outside.exe", "EPOCH_0.2.0_x64-setup.exe.", "CON.0.2.0.exe"]) {
    const bad = structuredClone(f.receipt); bad.artifacts[0].name = name;
    assert.throws(() => f.verify(bad));
  }
  assert.throws(() => f.verify({ ...f.receipt, artifacts: [f.receipt.artifacts[0], f.receipt.artifacts[0]] }));
  assert.throws(() => f.verify({ ...f.receipt, artifacts: [f.receipt.artifacts[0]] }));
  assert.throws(() => f.verify(f.receipt, () => "Valid"));
});
test("receipt detects same-size artifact and build-log changes", t => {
  const f = fixture(t);
  const changed = Buffer.alloc(65537); changed.write("MZ"); changed[100] = 1;
  writeFileSync(join(f.dir, f.receipt.artifacts[0].name), changed);
  assert.throws(() => f.verify(), /digest mismatch/);
  writeFileSync(join(f.dir, "tauri-build.log"), "different log");
  assert.throws(() => f.verify(), /log digest mismatch/);
});
test("receipt rejects directories, unsafe names, header/version mismatch and sibling overlap confusion", t => {
  const f = fixture(t);
  assert.throws(() => assertBundleBytes("nsis", "EPOCH_0.3.0.exe", "0.2.0", Buffer.alloc(65537)));
  assert.throws(() => assertBundleBytes("nsis", "EPOCH_0.2.0_x64-setup.exe", "0.2.0", Buffer.alloc(65537)), /header/);
  assert.throws(() => assertBundleBytes("nsis", "EPOCH_0.2.0_other.exe", "0.2.0", Buffer.alloc(65537)), /installer name/);
  const nsis = join(f.dir, f.receipt.artifacts[0].name);
  rmSync(nsis);
  mkdirSync(nsis);
  assert.throws(() => f.verify(), /path type/);
  assert(containsPath(f.dir, join(f.dir, "nested")));
  assert(!containsPath(f.dir, f.dir + "-sibling"));
});

test("receipt refuses a reparse directory and installer paths through it", t => {
  const f = fixture(t);
  const container = mkdtempSync(join(tmpdir(), "epoch-linked-receipt-"));
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const alias = join(container, "alias");
  symlinkSync(f.dir, alias, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => verifyBundleReceipt(f.receipt, f.source, alias, () => "NotSigned"), /Linked|Aliased/);
  assert.throws(() => assertOrdinary(join(alias, f.receipt.artifacts[0].name), "file"), /Aliased/);
});

test("pinned readback refuses missing or incorrect digest, malformed JSON and an extra physical installer", t => {
  const f = fixture(t);
  const path = join(f.dir, "report.json");
  writeFileSync(path, "{incomplete");
  assert.throws(() => readPinnedReceipt(path, ""));
  assert.throws(() => readPinnedReceipt(path, "0".repeat(64)), /digest mismatch/);
  assert.throws(() => readPinnedReceipt(path, hash("{incomplete")), SyntaxError);
  writeFileSync(join(f.dir, "extra.msi"), "synthetic");
  assert.throws(() => f.verify(), /Unrecorded or missing installer/);
});

test("CLI help is nonmutating and incomplete or ambiguous arguments fail before building", () => {
  const script = fileURLToPath(new URL("../epoch-windows-bundle-evidence.mjs", import.meta.url));
  const run = args => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", timeout: 10000 });
  const help = run(["--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--verify-receipt/);
  for (const args of [[], ["--build"], ["--expected-head", "a".repeat(40), "--build", "--preflight"],
    ["--expected-head", "a".repeat(40), "--verify-receipt", "C:\\test\\report.json"]]) {
    const result = run(args);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /PREFLIGHT_HOLD/);
    assert.doesNotMatch(result.stdout, /PASS_UNINSTALLED_BUNDLE_ARTIFACTS/);
  }
});

test("build admission refuses an existing release directory even when empty", t => {
  const f = fixture(t);
  const release = join(f.dir, "release");
  assert.doesNotThrow(() => assertFreshReleaseTarget(release));
  mkdirSync(release);
  assert.throws(() => assertFreshReleaseTarget(release), /Existing release target refused/);
});
