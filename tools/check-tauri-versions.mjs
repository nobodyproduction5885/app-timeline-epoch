#!/usr/bin/env node
// Read-only Tauri lockfile audit: fail closed on any cross-language drift.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { auditTauriVersions } from "./tauri-version-contract.mjs";

if (process.argv.length !== 2) {
  process.stderr.write("Usage: node tools/check-tauri-versions.mjs (no arguments)\n");
  process.exitCode = 2;
} else {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const read = path => readFileSync(join(root, path), "utf8");
  try {
    const result = auditTauriVersions({
      packageJson: read("package.json"),
      cargoToml: read("src-tauri/Cargo.toml"),
      pnpmLock: read("pnpm-lock.yaml"),
      cargoLock: read("src-tauri/Cargo.lock"),
      pnpmWorkspace: read("pnpm-workspace.yaml"),
    });
    if (!result.ok) {
      for (const problem of result.errors) process.stderr.write("EPOCH_TAURI_VERSION_HOLD=" + problem + "\n");
      process.exitCode = 1;
    } else {
      process.stdout.write("EPOCH_TAURI_VERSIONS=PASS\n" + JSON.stringify(result.versions) + "\n");
    }
  } catch (error) {
    process.stderr.write("EPOCH_TAURI_VERSION_ERROR=" + error.message + "\n");
    process.exitCode = 2;
  }
}
