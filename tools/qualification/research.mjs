import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cases, protocol, researchCase } from "./research-cases.mjs";
import { measure, summarize, compareResearch } from "./research-measure.mjs";
import { researchPage } from "./research-report.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const root = import.meta.dirname;
const run = (file, args, input) => {
  const child = spawnSync(file, args, {
    cwd: root, input, encoding: "utf8", timeout: 180000, maxBuffer: 64 * 1024 * 1024, windowsHide: true,
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error((child.stderr || child.stdout).slice(-2000));
  return child.stdout;
};

export async function researchReview({ seed, write, save, compare }) {
  const args = ["build", "--offline", "--locked", "--manifest-path", "research-probe/Cargo.toml", "--message-format=json"];
  const messages = run("cargo", args).trim().split(/\r?\n/).map((line) => JSON.parse(line));
  const artifact = messages.find((m) => m.reason === "compiler-artifact" && m.target.name === "epoch-research-probe" && m.executable);
  if (!artifact) throw new Error("Research executable missing");
  const warnings = messages.filter((m) => m.message?.level === "warning").map((m) => m.message.message);
  const source = {};
  for (const path of ["research-cases.mjs", "research-measure.mjs", "research-probe/main.rs", "research-probe/Cargo.lock",
    "review.mjs", "review-report.mjs", "discovery-metrics.mjs", "research.mjs", "research-report.mjs", "research-probe/Cargo.toml",
    ...["discovery", "importer", "scoring", "model", "timestamp", "validation"].map((f) => "../../src-tauri/src/" + f + ".rs")]) {
    source[path] = hash(await readFile(join(root, path)));
  }
  const toolchain = { node: process.version, cargo: run("cargo", ["--version"]).trim(),
    rust: run("rustc", ["--version"]).trim(), args, warnings, executableSha256: hash(await readFile(artifact.executable)) };
  const runs = [];
  const archives = [];
  for (const item of cases) {
    for (const size of protocol.sizes) {
      const data = researchCase(item, size, seed);
      const { dataset, dismissed, labels } = data;
      const name = item.id + "-" + size;
      const bytes = JSON.stringify(dataset, null, 2) + "\n";
      await write(name + ".epoch.json", bytes);
      if (size === 12) {
        await save(item.id + "-labels.json", { labels, dismissed });
      } else {
        // The larger archive also names the background records in the ranked queue.
        archives.push({ id: item.id, dataset, question: labels.question });
      }
      // The scoring process never receives judgments, questions or expected ranks.
      const output = run(artifact.executable, [], JSON.stringify({ dataset, dismissed }));
      const result = measure(data, JSON.parse(output));
      const row = { id: item.id, size, inputSha256: hash(bytes), scoresSha256: hash(output), ...result };
      runs.push(row);
      console.log(name, result.strategy, result.byBudget[12].tp + "/8 known leads at 12");
    }
  }
  const summary = { protocol, seed, source, toolchain, runs, totals: summarize(runs) };
  if (compare) {
    const prior = await readFile(compare);
    summary.baseline = { sha256: hash(prior), totals: compareResearch(JSON.parse(prior), summary) };
  }
  await save("research.json", summary);
  await write("research.html", researchPage(summary, archives));
  return summary;
}
