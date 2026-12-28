import { test } from "node:test";
import assert from "node:assert/strict";
import { auditTauriVersions, CLI, PAIRS } from "../tauri-version-contract.mjs";

const versions = new Map([
  ["tauri", "2.11.5"], ["@tauri-apps/api", "2.11.1"],
  ["tauri-plugin-clipboard-manager", "2.3.3"], ["@tauri-apps/plugin-clipboard-manager", "2.3.3"],
  ["tauri-plugin-dialog", "2.7.3"], ["@tauri-apps/plugin-dialog", "2.7.3"],
  ["tauri-plugin-fs", "2.5.2"], ["@tauri-apps/plugin-fs", "2.5.2"],
  ["tauri-plugin-store", "2.4.4"], ["@tauri-apps/plugin-store", "2.4.4"],
  [CLI, "2.11.5"],
]);
const guests = [...PAIRS.map(([, npm]) => npm), CLI];

function fixture() {
  const packageJson = JSON.stringify({
    dependencies: Object.fromEntries(guests.filter(g => g !== CLI).map(g => [g, versions.get(g)])),
    devDependencies: { [CLI]: versions.get(CLI) },
  });
  const cargoToml = PAIRS.map(([rust]) =>
    rust === "tauri"
      ? 'tauri = { version = "=2.11.5", features = [] }'
      : rust + ' = "=' + versions.get(rust) + '"').join("\n");
  const cargoLock = [
    '[[package]]\nname = "base64"\nversion = "0.21.0"',
    '[[package]]\nname = "base64"\nversion = "0.22.1"',
    ...PAIRS.map(([rust]) =>
      '[[package]]\nname = "' + rust + '"\nversion = "' + versions.get(rust) + '"'),
  ].join("\n\n");
  const pnpmWorkspace = 'packages:\n  - .\n\noverrides:\n'
    + guests.map(g => '  "' + g + '": ' + versions.get(g)).join("\n")
    + "\n\nregistries:\n  example: https://example.invalid/\n";
  // pnpm 12 may prepend its package-manager dependency as a separate YAML doc.
  const pnpmLock = [
    "---",
    "lockfileVersion: '9.0'",
    "importers:",
    "",
    "  .:",
    "    packageManagerDependencies:",
    "      pnpm:",
    "        specifier: 12.10.1",
    "        version: 12.10.1",
    "",
    "packages:",
    "  pnpm@12.10.1:",
    "    resolution: {integrity: example}",
    "",
    "---",
    "lockfileVersion: '9.0'",
    "settings: {}",
    "importers:",
    "",
    "  .:",
    "    dependencies:",
    ...guests.filter(g => g !== CLI).flatMap(g => [
      "      '" + g + "':",
      "        specifier: " + versions.get(g),
      "        version: " + versions.get(g),
    ]),
    "    devDependencies:",
    "      '" + CLI + "':",
    "        specifier: " + versions.get(CLI),
    "        version: " + versions.get(CLI),
    "",
    "packages:",
    ...guests.flatMap(g => [
      "  '" + g + "@" + versions.get(g) + "':",
      "    resolution: {integrity: example}",
    ]),
    "",
    "snapshots:",
    "",
    "  '@nobodyworld/platform-tauri@0.1.0':",
    "    dependencies:",
    ...guests.filter(g => g !== CLI).map(g =>
      "      '" + g + "': " + versions.get(g)),
    "",
    ...guests.map(g => "  '" + g + "@" + versions.get(g) + "': {}"),
  ].join("\n");
  return { packageJson, cargoToml, pnpmLock, cargoLock, pnpmWorkspace };
}

test("matching core and all four plugins passes across the two pnpm 12 documents", () => {
  const input = fixture();
  input.pnpmWorkspace = input.pnpmWorkspace.replace("overrides:", "overrides:\n  vite: 7.3.7\n  zod@4.6.5: 4.6.6");
  const result = auditTauriVersions(input);
  assert.equal(result.ok, true, result.errors.join("\n"));
  assert.equal(result.versions.tauri.rust, "2.11.5");
  assert.equal(result.versions.tauri.npm, "2.11.1");
});
test("a newer npm guest minor cannot masquerade as compatible", () => {
  const value = fixture();
  value.pnpmLock = value.pnpmLock.replaceAll("@tauri-apps/plugin-fs@2.5.2", "@tauri-apps/plugin-fs@2.6.0")
    .replaceAll("'@tauri-apps/plugin-fs': 2.5.2", "'@tauri-apps/plugin-fs': 2.6.0")
    .replace("        version: 2.5.2", "        version: 2.6.0");
  const result = auditTauriVersions(value);
  assert.equal(result.ok, false);
  assert(result.errors.some(e => e.includes("Tauri core/plugin minor mismatch") || e.includes("Mixed")));
});
test("adapter resolves same guest, not a duplicated newer npm version", () => {
  const value = fixture();
  value.pnpmLock = value.pnpmLock.replace(
    "      '@tauri-apps/plugin-dialog': 2.7.3",
    "      '@tauri-apps/plugin-dialog': 2.8.1"
  );
  const result = auditTauriVersions(value);
  assert(!result.ok);
  assert(result.errors.some(e => e.includes("@nobodyworld/platform-tauri snapshot")));
});
test("any extra resolved copy is refused even if the root importer stays pinned", () => {
  const value = fixture();
  value.pnpmLock += "\n  '@tauri-apps/api@2.12.1': {}\n";
  const result = auditTauriVersions(value);
  assert(!result.ok);
  assert(result.errors.some(e => e.includes("Multiple or absent resolved npm guest")));
});
test("missing overrides, unpinned Cargo manifests and absent importer fail closed", () => {
  let input = fixture();
  input.pnpmWorkspace = input.pnpmWorkspace.replace('  "@tauri-apps/api": 2.11.1\n', "");
  assert(auditTauriVersions(input).errors.some(e => e.includes("pnpm-workspace.yaml override")));
  input = fixture();
  input.cargoToml = input.cargoToml.replace('tauri-plugin-store = "=2.4.4"', 'tauri-plugin-store = "2"');
  assert(auditTauriVersions(input).errors.some(e => e.includes("Cargo.toml")));
  input = fixture();
  input.pnpmLock = input.pnpmLock.replace("        version: 2.11.1", "        version: missing");
  assert(auditTauriVersions(input).errors.some(e => e.includes("invalid pnpm importer version")));
});

test("file adapter must resolve exactly once and match the root importer", () => {
  const input = fixture();
  const manifest = JSON.parse(input.packageJson);
  const local = "file:vendor/platform-tauri";
  manifest.dependencies["@nobodyworld/platform-tauri"] = local;
  input.packageJson = JSON.stringify(manifest);
  const slot = "      '@nobodyworld/platform-tauri':\n        specifier: " + local + "\n        version: " + local + "\n";
  input.pnpmLock = input.pnpmLock.replace("    dependencies:\n", "    dependencies:\n" + slot)
    .replace("platform-tauri@0.1.0", "platform-tauri@" + local);
  assert.deepEqual(auditTauriVersions(input).errors, []);
  for (const pnpmLock of [
    input.pnpmLock.replace(slot, ""),
    input.pnpmLock.replace("platform-tauri@" + local, "platform-tauri@0.1.0"),
    input.pnpmLock + "\n  '@nobodyworld/platform-tauri@0.1.0':\n",
    input.pnpmLock.replace("version: " + local, "version: file:vendor/other"),
  ]) assert.equal(auditTauriVersions({ ...input, pnpmLock }).ok, false);
});
