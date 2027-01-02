#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const STOPWORDS = new Set(["the", "and", "for", "with", "from", "that", "this", "into", "through", "over", "under", "about", "after", "before", "between", "without", "within", "their", "there", "which", "were", "was", "are", "has", "have", "had", "not", "but", "its", "they", "them", "then", "than", "when", "where", "what", "who", "how"]);

function usage() {
  console.error("Usage: node tools/epoch-discovery-index.mjs <file.epoch.json> [--json] [--bucket-cap 200] [--chronological-neighbors 8]");
  process.exitCode = 2;
}

function parseArgs(argv) {
  const options = { file: "", json: false, bucketCap: 200, chronologicalNeighbors: 8 };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--json") options.json = true;
    else if (arg === "--bucket-cap") options.bucketCap = Number(argv[++index]);
    else if (arg === "--chronological-neighbors") options.chronologicalNeighbors = Number(argv[++index]);
    else if (arg?.startsWith("--")) throw new Error(`Unknown option ${arg}`);
    else if (!options.file) options.file = arg ?? "";
    else throw new Error(`Unexpected argument ${arg}`);
  }
  if (!Number.isInteger(options.bucketCap) || options.bucketCap < 2) throw new Error("bucket-cap must be an integer >= 2");
  if (!Number.isInteger(options.chronologicalNeighbors) || options.chronologicalNeighbors < 0 || options.chronologicalNeighbors > 100) throw new Error("chronological-neighbors must be 0..100");
  return options;
}

function normalize(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function identityKeys(node) {
  return [...new Set([node.title, ...(node.aliases ?? [])].map(normalize).filter(Boolean))];
}

function terms(node) {
  const text = `${node.title ?? ""} ${node.description ?? ""}`.toLowerCase();
  return [...new Set(text.split(/[^\p{L}\p{N}]+/u).filter((term) => term.length >= 4 && !STOPWORDS.has(term) && !/^\d+$/.test(term)))];
}

function pairKey(left, right) {
  return left < right ? `${left}\u0000${right}` : `${right}\u0000${left}`;
}

function addBucket(map, key, id) {
  if (!key) return;
  const bucket = map.get(key) ?? [];
  bucket.push(id);
  map.set(key, bucket);
}

function emitBucketPairs(map, cap, pairs, reasons, reasonPrefix, skippedBuckets) {
  for (const [key, ids] of map) {
    const unique = [...new Set(ids)];
    if (unique.length < 2) continue;
    if (unique.length > cap) {
      skippedBuckets.push({ reason: reasonPrefix, key, size: unique.length });
      continue;
    }
    for (let left = 0; left < unique.length; left += 1) {
      for (let right = left + 1; right < unique.length; right += 1) {
        const pair = pairKey(unique[left], unique[right]);
        pairs.add(pair);
        const why = reasons.get(pair) ?? new Set();
        why.add(`${reasonPrefix}:${key}`);
        reasons.set(pair, why);
      }
    }
  }
}

// The CLI always limits its sample. Small synthetic reviews can inspect every pair.
export function buildIndex(dataset, options, sampleLimit = 50) {
  if (dataset.schema !== "nobodyworld.epoch" || dataset.version !== 1 || !Array.isArray(dataset.nodes)) throw new Error("Expected nobodyworld.epoch v1 dataset with nodes array");
  const nodes = dataset.nodes;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const identityBuckets = new Map();
  const tagBuckets = new Map();
  const termBuckets = new Map();

  for (const node of nodes) {
    for (const key of identityKeys(node)) addBucket(identityBuckets, key, node.id);
    for (const tag of new Set((node.tags ?? []).map((value) => String(value).trim().toLowerCase()).filter(Boolean))) addBucket(tagBuckets, tag, node.id);
    for (const term of terms(node)) addBucket(termBuckets, term, node.id);
  }

  const pairs = new Set();
  const reasons = new Map();
  const skippedBuckets = [];
  emitBucketPairs(identityBuckets, Math.max(options.bucketCap, 1000), pairs, reasons, "identity", skippedBuckets);
  emitBucketPairs(tagBuckets, options.bucketCap, pairs, reasons, "tag", skippedBuckets);
  emitBucketPairs(termBuckets, Math.min(options.bucketCap, 120), pairs, reasons, "term", skippedBuckets);

  const dated = nodes.filter((node) => typeof node.yearStart === "number").sort((left, right) => left.yearStart - right.yearStart || String(left.id).localeCompare(String(right.id)));
  for (let index = 0; index < dated.length; index += 1) {
    const left = dated[index];
    for (let offset = 1; offset <= options.chronologicalNeighbors; offset += 1) {
      const right = dated[index + offset];
      if (!right) break;
      const pair = pairKey(left.id, right.id);
      pairs.add(pair);
      const why = reasons.get(pair) ?? new Set();
      why.add(`chronology:${Math.abs(right.yearStart - left.yearStart)}y`);
      reasons.set(pair, why);
    }
  }

  const existingPairs = new Set((dataset.claims ?? []).map((claim) => pairKey(claim.subjectId, claim.objectId)));
  const candidates = [...pairs].filter((pair) => !existingPairs.has(pair));
  const totalPossiblePairs = (nodes.length * Math.max(0, nodes.length - 1)) / 2;
  const reduction = totalPossiblePairs === 0 ? 0 : 1 - candidates.length / totalPossiblePairs;
  const reasonCounts = {};
  for (const pair of candidates) {
    for (const reason of reasons.get(pair) ?? []) {
      const type = reason.slice(0, reason.indexOf(":"));
      reasonCounts[type] = (reasonCounts[type] ?? 0) + 1;
    }
  }

  const report = {
    nodes: nodes.length,
    existingConnectedPairs: existingPairs.size,
    totalPossiblePairs,
    generatedUniquePairs: pairs.size,
    candidatePairsAfterExistingClaims: candidates.length,
    reductionVsAllPairs: reduction,
    reductionPercent: Number((reduction * 100).toFixed(3)),
    bucketCap: options.bucketCap,
    chronologicalNeighbors: options.chronologicalNeighbors,
    reasonCounts,
    skippedHighFrequencyBuckets: skippedBuckets.sort((left, right) => right.size - left.size).slice(0, 50),
    sampleCandidates: candidates.slice(0, sampleLimit).map((pair) => {
      const [leftId, rightId] = pair.split("\u0000");
      return {
        leftId,
        leftTitle: byId.get(leftId)?.title ?? leftId,
        rightId,
        rightTitle: byId.get(rightId)?.title ?? rightId,
        reasons: [...(reasons.get(pair) ?? [])],
      };
    }),
  };
  return report;
}

if (import.meta.main) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    usage();
  }

  if (options && !options.file) {
    usage();
  } else if (options) {
    try {
      const dataset = JSON.parse(await readFile(resolve(options.file), "utf8"));
      const report = buildIndex(dataset, options);
      if (options.json) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(`Nodes: ${report.nodes.toLocaleString()}`);
        console.log(`All possible pairs: ${report.totalPossiblePairs.toLocaleString()}`);
        console.log(`Indexed candidate pairs: ${report.candidatePairsAfterExistingClaims.toLocaleString()}`);
        console.log(`Reduction: ${report.reductionPercent}%`);
        console.log(`Candidate reasons: ${Object.entries(report.reasonCounts).map(([key, value]) => `${key}=${value}`).join(", ") || "none"}`);
        if (report.skippedHighFrequencyBuckets.length) console.log(`Skipped ${report.skippedHighFrequencyBuckets.length} high-frequency bucket(s) from the reported top 50.`);
      }
    } catch (error) {
      console.error(`Index prototype failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  }
}
