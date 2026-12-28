// EPOCH-owned, dependency-free consistency contract. Inspect the *resolved*
// lockfile graph including the published Nobodyworld platform adapter.
// No network, package installation, filesystem writes, or environment mutation.
export const PAIRS = Object.freeze([
  ["tauri", "@tauri-apps/api"],
  ["tauri-plugin-clipboard-manager", "@tauri-apps/plugin-clipboard-manager"],
  ["tauri-plugin-dialog", "@tauri-apps/plugin-dialog"],
  ["tauri-plugin-fs", "@tauri-apps/plugin-fs"],
  ["tauri-plugin-store", "@tauri-apps/plugin-store"],
]);
export const CLI = "@tauri-apps/cli";
const valid = /^\d+\.\d+\.\d+$/;
const minor = value => value.split(".").slice(0, 2).join(".");

function rustLockVersions(text, errors) {
  const packages = new Map();
  for (const section of text.split(/(?=^\[\[package\]\]\s*$)/m)) {
    if (!section.startsWith("[[package]]")) continue;
    const name = section.match(/^name = "([^"]+)"\s*$/m)?.[1];
    const version = section.match(/^version = "([^"]+)"\s*$/m)?.[1];
    if (!name || !version) { errors.push("Malformed Cargo.lock package"); continue; }
    // Cargo legitimately locks several versions of unrelated transitive crates.
    // Require uniqueness only for the five directly paired Tauri runtime crates.
    if (!PAIRS.some(([required]) => required === name)) continue;
    if (packages.has(name)) errors.push("Duplicate Cargo.lock Tauri crate: " + name);
    packages.set(name, version);
  }
  return packages;
}
function rustManifestVersion(text, name) {
  const line = text.split(/\r?\n/).find(value => value.startsWith(name + " = "));
  return line?.match(/(?:version\s*=\s*|=\s*)"(=\d+\.\d+\.\d+)"/)?.[1] ?? null;
}
function importerVersions(text, errors) {
  const lines = text.split(/\r?\n/);
  // pnpm 12 writes a leading package-manager dependency lock document,
  // followed by the actual project lock document. Use the *last* importer.
  const start = lines.lastIndexOf("  .:");
  const end = lines.findIndex((line, index) => index > start && line === "packages:");
  if (start < 0 || end <= start) {
    errors.push("Invalid pnpm root importer");
    return new Map();
  }
  const found = new Map();
  let name = null;
  for (const line of lines.slice(start + 1, end)) {
    const next = line.match(/^ {6}'(@tauri-apps\/[^']+)':\s*$/)?.[1];
    if (next) {
      if (found.has(next)) errors.push("Duplicate pnpm importer: " + next);
      name = next;
      found.set(name, {});
      continue;
    }
    if (/^ {0,6}\S/.test(line)) name = null;
    const data = line.match(/^ {8}(specifier|version):\s*(\S+)\s*$/);
    if (name && data) found.get(name)[data[1]] = data[2];
  }
  return found;
}
function overrideVersions(text, errors) {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf("overrides:");
  if (start < 0) { errors.push("Missing pnpm-workspace root overrides"); return new Map(); }
  const found = new Map();
  for (const line of lines.slice(start + 1)) {
    if (line && !line.startsWith(" ")) break;
    if (!line.trim()) continue;
    // Independent exact pins for unscoped build dependencies cannot affect Tauri guests.
    if (/^ {2}[a-z0-9-]+(?:@[\d.]+)?:\s*\d+\.\d+\.\d+\s*$/.test(line)) continue;
    const item = line.match(/^ {2}"(@tauri-apps\/[^"]+)":\s*(\S+)\s*$/);
    if (!item) { errors.push("Unrecognized override " + line.trim()); continue; }
    if (found.has(item[1])) errors.push("Duplicate override " + item[1]);
    found.set(item[1], item[2]);
  }
  return found;
}
function resolvedVersions(text, names) {
  const found = new Map(names.map(name => [name, new Set()]));
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^ {2}'(@tauri-apps\/[^'@]+)@(\d+\.\d+\.\d+)(?:\([^']+\))?':\s*(?:\{\s*\})?\s*$/);
    if (match && found.has(match[1])) found.get(match[1]).add(match[2]);
  }
  return found;
}
function adapterVersions(text, errors, manifest) {
  const lines = text.split(/\r?\n/);
  const snapshots = lines.lastIndexOf("snapshots:");
  const key = "@nobodyworld/platform-tauri";
  const local = manifest.dependencies?.[key] === "file:vendor/platform-tauri";
  const locator = local ? "file:vendor/platform-tauri" : "0.1.0";
  const records = lines.flatMap((line, i) =>
    i > snapshots && line.startsWith("  '" + key + "@") ? [i] : []);
  const start = records[0];
  if (local) {
    const root = lines.slice(lines.lastIndexOf("  .:"), snapshots);
    const slot = root.indexOf("      '" + key + "':");
    if (slot < 0 || root[slot + 1] !== "        specifier: " + locator ||
        root[slot + 2] !== "        version: " + locator) errors.push("Invalid platform-tauri file importer");
  }
  if (snapshots < 0 || records.length !== 1 || lines[start] !== "  '" + key + "@" + locator + "':") {
    errors.push("Missing or ambiguous Nobodyworld platform-tauri lock snapshot");
    return new Map();
  }
  const found = new Map();
  for (const line of lines.slice(start + 1)) {
    if (/^ {2}'[^']+':\s*$/.test(line)) break;
    const item = line.match(/^ {6}'(@tauri-apps\/[^']+)':\s*(\d+\.\d+\.\d+)\s*$/);
    if (item) {
      if (found.has(item[1])) errors.push("Duplicate adapter dependency " + item[1]);
      found.set(item[1], item[2]);
    }
  }
  return found;
}
export function auditTauriVersions({ packageJson, cargoToml, pnpmLock, cargoLock, pnpmWorkspace }) {
  const errors = [];
  let manifest;
  try { manifest = JSON.parse(packageJson); }
  catch { return { ok: false, errors: ["Invalid package.json"] }; }
  const crates = rustLockVersions(cargoLock, errors);
  const importer = importerVersions(pnpmLock, errors);
  const overrides = overrideVersions(pnpmWorkspace, errors);
  const names = [...PAIRS.map(([, guest]) => guest), CLI];
  const foundVersions = resolvedVersions(pnpmLock, names);
  const adapter = adapterVersions(pnpmLock, errors, manifest);
  const versions = {};
  for (const [crate, guest] of PAIRS) {
    const rust = crates.get(crate);
    const entry = importer.get(guest);
    const npm = entry?.version;
    versions[crate] = { rust: rust ?? null, npm: npm ?? null };
    if (!rust || !valid.test(rust)) errors.push("Missing or invalid Cargo.lock version: " + crate);
    if (!npm || !valid.test(npm)) errors.push("Missing or invalid pnpm importer version: " + guest);
    if (rust && rustManifestVersion(cargoToml, crate) !== "=" + rust) {
      errors.push("Cargo.toml must exactly pin " + crate + " to =" + rust);
    }
    if (npm) {
      for (const [source, actual] of [
        ["package.json", manifest.dependencies?.[guest]],
        ["pnpm-lock.yaml specifier", entry?.specifier],
        ["pnpm-workspace.yaml override", overrides.get(guest)],
        ["@nobodyworld/platform-tauri snapshot", adapter.get(guest)],
      ]) {
        if (actual !== npm) errors.push(source + " for " + guest + ": expected " + npm + ", received " + (actual ?? "missing"));
      }
      const installed = foundVersions.get(guest);
      if (!installed?.has(npm) || installed.size !== 1) errors.push("Multiple or absent resolved npm guest versions: " + guest);
    }
    if (rust && npm && minor(rust) !== minor(npm)) {
      errors.push("Tauri core/plugin minor mismatch: " + crate + " " + rust + " / " + guest + " " + npm);
    }
  }
  const cli = importer.get(CLI);
  const cliVersion = cli?.version;
  versions.cli = cliVersion ?? null;
  if (!cliVersion || !valid.test(cliVersion)) errors.push("Missing or invalid @tauri-apps/cli importer");
  if (cliVersion) {
    for (const [source, actual] of [
      ["package.json devDependency", manifest.devDependencies?.[CLI]],
      ["pnpm-lock.yaml specifier", cli?.specifier],
      ["pnpm-workspace.yaml override", overrides.get(CLI)],
    ]) {
      if (actual !== cliVersion) errors.push(source + " for CLI: expected " + cliVersion + ", received " + (actual ?? "missing"));
    }
    const installed = foundVersions.get(CLI);
    if (!installed?.has(cliVersion) || installed.size !== 1) errors.push("Mixed/missing resolved npm CLI versions");
    const core = crates.get("tauri");
    if (core && minor(core) !== minor(cliVersion)) errors.push("Tauri CLI minor mismatch: Rust " + core + " / CLI " + cliVersion);
  }
  return { ok: errors.length === 0, errors, versions };
}
