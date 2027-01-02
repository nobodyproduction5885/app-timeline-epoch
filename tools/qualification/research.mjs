import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cases as development, protocol as defaults, researchCase } from "./research-cases.mjs";
import { validationCase } from "./research-validation.mjs";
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

// Called after compareResearch has matched every input and ordered pair.
export function traceLeads(before, current) {
  const transitions = [];
  for (const run of current.runs) {
    const prior = before.runs.find((r) => r.id === run.id && r.size === run.size);
    const stages = run.leads.map((lead, i) => {
      const { score, rank, outcome } = prior.leads[i];
      assert.ok(score === null || (Number.isFinite(score) && score >= 0 && score <= 1));
      const eligible = score !== null && score >= current.protocol.threshold;
      assert.ok(eligible ? Number.isSafeInteger(rank) && rank > 0 && rank <= prior.eligible : rank === null);
      assert.equal(outcome, score === null ? "not generated" : !eligible ? "below floor" :
        rank > 12 ? "outside top 12" : "found", "Baseline lead outcome disagrees");
      if (outcome === "found") {
        const row = prior.review[rank - 1];
        assert.equal(row?.judgment, "hit");
        assert.deepEqual([...row.pair].sort(), [...lead.pair].sort());
        assert.equal(row.score, score);
      }
      lead.previous = { outcome, score, rank };
      return { from: outcome, to: lead.outcome };
    });
    for (const { from, to } of stages) {
      const existing = transitions.find((t) => t.size === run.size && t.from === from && t.to === to);
      if (existing) existing.count++;
      else transitions.push({ size: run.size, from, to, count: 1 });
    }
  }
  return transitions;
}

export async function researchReview({ seed, suite = "development", write, save, compare }) {
  const args = ["build", "--release", "--offline", "--locked", "--manifest-path", "research-probe/Cargo.toml", "--message-format=json"];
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
  let cases = development;
  let protocol = defaults;
  if (suite !== "development") {
    const files = suite === "audit" ? ["audit.json"] : ["validation-a.json", "validation-b.json", "validation-c.json"];
    cases = [];
    for (const file of files) {
      const bytes = await readFile(join(root, file));
      source[file] = hash(bytes);
      cases.push(...JSON.parse(bytes));
    }
    if (new Set(cases.map((c) => c.id)).size !== cases.length || cases.length !== (suite === "audit" ? 3 : 12)) {
      throw new Error("Incomplete or duplicate research collections");
    }
    source["research-validation.mjs"] = hash(await readFile(join(root, "research-validation.mjs")));
    protocol = { ...defaults, edition: 2, suite, files,
      purpose: suite === "audit" ? "Initial audit" : "Frozen validation replay",
      negative: "Explicitly judged misleading comparisons only.",
    };
  }
  const toolchain = { node: process.version, cargo: run("cargo", ["--version"]).trim(),
    rust: run("rustc", ["--version"]).trim(), args, warnings, executableSha256: hash(await readFile(artifact.executable)) };
  const runs = [];
  const archives = [];
  for (const item of cases) {
    for (const size of protocol.sizes) {
      const data = (suite === "development" ? researchCase : validationCase)(item, size, seed);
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
      const row = { id: item.id, size, inputSha256: hash(bytes), labelsSha256: hash(JSON.stringify({ labels, dismissed })), scoresSha256: hash(output), ...result };
      runs.push(row);
      console.log(name, result.strategy, result.byBudget[12].tp + "/" + labels.positives.length + " known leads at 12");
    }
  }
  const summary = { protocol, seed, source, toolchain, runs, totals: summarize(runs) };
  if (compare) {
    const prior = await readFile(compare);
    const before = JSON.parse(prior);
    summary.baseline = { sha256: hash(prior), totals: compareResearch(before, summary),
      transitions: traceLeads(before, summary) };
  }
  await save("research.json", summary);
  await write("research.html", researchPage(summary, archives));
  return summary;
}
