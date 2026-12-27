// Product-specific current-source receipt contract; historical v1 is not accepted here.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const bundleReceiptSchema = "nw.epoch.windows-bundle-evidence/v2";
export const hash = data => createHash("sha256").update(data).digest("hex").toUpperCase();
export function containsPath(parent, child) {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep));
}
export function assertOrdinary(path, kind) {
  const info = lstatSync(path);
  assert(!info.isSymbolicLink(), "Linked path refused");
  assert.equal(relative(resolve(path), realpathSync.native(path)), "", "Aliased path refused");
  assert(kind === "directory" ? info.isDirectory() : info.isFile(), "Unexpected path type");
  return info;
}
export function assertFreshReleaseTarget(path) {
  try {
    lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  throw new Error("Existing release target refused; use a fresh isolated worktree");
}

export function assertBundleName(kind, name, version) {
  assert(typeof name === "string" && /^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(name), "Unsafe artifact name");
  assert(!/[. ]$/.test(name), "Unsafe artifact suffix");
  assert(["nsis", "msi"].includes(kind), "Unknown installer type");
  const suffix = kind === "nsis" ? "x64-setup.exe" : "x64_en-US.msi";
  assert.equal(name, `EPOCH_${version}_${suffix}`, "Unexpected installer name for this Windows x64 build");
}
export function assertBundleBytes(kind, name, version, bytes) {
  assertBundleName(kind, name, version);
  assert(bytes.length > 65536, "Installer artifact unexpectedly small");
  const magic = kind === "nsis" ? Buffer.from("MZ") :
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  assert(bytes.subarray(0, magic.length).equals(magic), "Installer header mismatch");
}

// Receipt digest is pinned independently by the caller. A digest binds bytes,
// not build authenticity, security, installation authority or release approval.
export function verifyBundleReceipt(receipt, expected, directory, signatureStatus, inspectPath = assertOrdinary) {
  assert.equal(receipt.schema, bundleReceiptSchema, "Historical or unknown receipt schema");
  assert.equal(receipt.status, "PASS_UNINSTALLED_BUNDLE_ARTIFACTS");
  assert.equal(receipt.buildExitCode, 0);
  for (const field of ["sourceHead", "sourceTree", "version", "identifier"]) {
    assert.equal(receipt[field], expected[field], "Receipt " + field + " mismatch");
  }
  assert.match(receipt.sourceHead, /^[0-9a-f]{40}$/);
  assert.match(receipt.sourceTree, /^[0-9a-f]{40}$/);
  assert.deepEqual(receipt.lockSha256, expected.lockSha256, "Lock identity mismatch");
  for (const field of ["pnpm-lock.yaml", "src-tauri/Cargo.lock"]) {
    assert.match(receipt.lockSha256[field], /^[A-F0-9]{64}$/);
  }
  assert.equal(receipt.installAcceptance, "NOT_RUN");
  assert.equal(receipt.uninstallAcceptance, "NOT_RUN");
  assert.equal(receipt.signatureReleaseApproval, "NOT_GRANTED");
  assert.equal(receipt.releasePublication, "NOT_AUTHORIZED");
  assert.match(receipt.toolchain.node, /^v24\./);
  assert.equal(receipt.toolchain.pnpm, "12.10.1");
  assert.match(receipt.toolchain.rustc, /^rustc \d+\.\d+\.\d+/);
  assert.match(receipt.toolchain.cargo, /^cargo \d+\.\d+\.\d+/);
  assert(Array.isArray(receipt.artifacts) && receipt.artifacts.length === 2, "Two installer artifacts required");
  assert.deepEqual(receipt.artifacts.map(x => x.kind).sort(), ["msi", "nsis"]);
  assert.equal(new Set(receipt.artifacts.map(x => x.name.toLowerCase())).size, 2, "Duplicate artifact names");
  inspectPath(directory, "directory");
  const log = join(directory, "tauri-build.log");
  inspectPath(log, "file");
  assert.equal(hash(readFileSync(log)), receipt.buildLogSha256, "Build log digest mismatch");
  for (const artifact of receipt.artifacts) {
    // Validate the name before joining a path or opening any bytes.
    assertBundleName(artifact.kind, artifact.name, receipt.version);
    const path = join(directory, artifact.name);
    inspectPath(path, "file");
    const bytes = readFileSync(path);
    assertBundleBytes(artifact.kind, artifact.name, receipt.version, bytes);
    assert.equal(bytes.length, artifact.bytes, "Artifact size mismatch");
    assert.equal(hash(bytes), artifact.sha256, "Artifact digest mismatch");
    assert.equal(artifact.signature, "NotSigned", "Unsigned private qualification only");
    assert.equal(signatureStatus(path), artifact.signature, "Artifact signature state changed");
  }
  const actual = readdirSync(directory).filter(name => /\.(exe|msi)$/i.test(name)).sort();
  assert.deepEqual(actual, receipt.artifacts.map(a => a.name).sort(), "Unrecorded or missing installer");
  return receipt.artifacts.length;
}

export function readPinnedReceipt(path, digest) {
  assert.match(digest, /^[a-f0-9]{64}$/i, "An independent receipt digest is required");
  const bytes = readFileSync(path);
  assert.equal(hash(bytes), digest.toUpperCase(), "Receipt digest mismatch");
  return JSON.parse(bytes.toString("utf8"));
}
