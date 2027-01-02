#!/usr/bin/env node

import { writePortableOutput } from "./epoch-portable-output.mjs";
import { resolve } from "node:path";

const relations = ["precedes", "influenced", "enabled", "contributed_to", "derived_from", "correlates_with", "references", "associated_with"];
const kinds = ["event", "idea", "invention", "person", "artifact", "publication", "technology", "milestone"];
const tagPool = Array.from({ length: 80 }, (_, index) => `topic-${String(index + 1).padStart(2, "0")}`);

function usage() {
  console.error("Usage: node tools/epoch-generate-fixture.mjs --out <fixture.epoch.json> [--nodes 10000] [--claims 30000] [--timelines 100] [--seed 42]");
  process.exitCode = 2;
}

function parseArgs(argv) {
  const options = { out: "", nodes: 1000, claims: 3000, timelines: 40, seed: 42 };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out") options.out = argv[++index] ?? "";
    else if (arg === "--nodes") options.nodes = Number(argv[++index]);
    else if (arg === "--claims") options.claims = Number(argv[++index]);
    else if (arg === "--timelines") options.timelines = Number(argv[++index]);
    else if (arg === "--seed") options.seed = Number(argv[++index]);
    else throw new Error(`Unknown option ${arg}`);
  }
  for (const [name, value] of Object.entries(options)) {
    if (name === "out") continue;
    if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a non-negative integer`);
  }
  if (options.nodes < 1) throw new Error("nodes must be at least 1");
  const unorderedPairs = (options.nodes * Math.max(0, options.nodes - 1)) / 2;
  const maxUniqueClaims = unorderedPairs * relations.length;
  if (options.claims > maxUniqueClaims) throw new Error(`claims exceeds this generator's ${maxUniqueClaims} unique chronological pair/relationship combinations`);
  return options;
}

function mulberry32(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6D2B79F5;
    let next = value;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateFixture(options, now = new Date().toISOString()) {
  const random = mulberry32(options.seed);
  const nodes = Array.from({ length: options.nodes }, (_, index) => {
    const year = -1000 + Math.floor((3000 * index) / Math.max(options.nodes - 1, 1));
    const primaryTag = tagPool[index % tagPool.length];
    const secondaryTag = tagPool[Math.floor(random() * tagPool.length)];
    return {
      id: `synthetic-node-${index + 1}`,
      kind: kinds[index % kinds.length],
      title: `Synthetic Node ${index + 1}`,
      description: `Deterministic synthetic fixture node ${index + 1}. This is generated benchmark data, not a historical assertion.`,
      yearStart: year,
      yearEnd: null,
      dateStart: null,
      dateEnd: null,
      temporalPrecision: "year",
      temporalCertainty: 1,
      aliases: [],
      tags: primaryTag === secondaryTag ? [primaryTag] : [primaryTag, secondaryTag],
      metadata: { syntheticFixture: true, ordinal: index + 1 },
      createdAt: now,
      updatedAt: now,
    };
  });

  const claims = [];
  const pairs = new Set();
  let attempts = 0;
  const maxAttempts = Math.max(options.claims * 20, 1000);
  while (claims.length < options.claims && attempts < maxAttempts) {
    attempts += 1;
    const leftIndex = Math.floor(random() * options.nodes);
    let rightIndex = Math.floor(random() * options.nodes);
    if (rightIndex === leftIndex) rightIndex = (rightIndex + 1) % options.nodes;
    const subjectIndex = Math.min(leftIndex, rightIndex);
    const objectIndex = Math.max(leftIndex, rightIndex);
    const relation = relations[claims.length % relations.length];
    const pair = `${subjectIndex}:${objectIndex}:${relation}`;
    if (pairs.has(pair)) continue;
    pairs.add(pair);
    const confidence = 0.35 + random() * 0.64;
    claims.push({
      id: `synthetic-claim-${claims.length + 1}`,
      subjectId: nodes[subjectIndex].id,
      relation,
      objectId: nodes[objectIndex].id,
      status: confidence >= 0.75 ? "supported" : "hypothesis",
      provenance: "algorithm_inferred",
      confidence: Number(confidence.toFixed(4)),
      summary: "Synthetic benchmark relationship. It exists only to exercise graph traversal/discovery performance.",
      evidence: [],
      metadata: { syntheticFixture: true },
      createdAt: now,
    });
  }
  if (claims.length !== options.claims) throw new Error(`Could only generate ${claims.length} unique claims after ${attempts} attempts`);

  const timelineCount = Math.min(options.timelines, options.nodes);
  const timelines = Array.from({ length: timelineCount }, (_, index) => {
    const directNodeIds = [];
    for (let nodeIndex = index; nodeIndex < nodes.length; nodeIndex += Math.max(1, timelineCount)) directNodeIds.push(nodes[nodeIndex].id);
    const childTimelineIds = index > 0 && index % 5 === 0 ? [`synthetic-timeline-${index}`] : [];
    return {
      id: `synthetic-timeline-${index + 1}`,
      title: `Synthetic Timeline ${index + 1}`,
      description: "Generated benchmark timeline.",
      nodeIds: directNodeIds.slice(0, 200),
      timelineIds: childTimelineIds,
      queryTags: index % 3 === 0 ? [tagPool[index % tagPool.length]] : [],
      featured: index === 0,
      createdAt: now,
      updatedAt: now,
    };
  });

  return {
    schema: "nobodyworld.epoch",
    version: 1,
    title: `Synthetic EPOCH fixture (${options.nodes} nodes)`,
    description: `Deterministic synthetic fixture seed=${options.seed}; benchmark data only.`,
    exportedAt: now,
    nodes,
    claims,
    timelines,
  };
}

if (import.meta.main) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    usage();
  }

  if (options && !options.out) {
    usage();
  } else if (options) {
    const dataset = generateFixture(options);
    const { nodes, claims, timelines } = dataset;
    try {
      await writePortableOutput(resolve(options.out), `${JSON.stringify(dataset, null, 2)}\n`);
      console.log(`Wrote ${options.out}`);
      console.log(`${nodes.length} nodes · ${claims.length} claims · ${timelines.length} timelines · seed ${options.seed}`);
      console.log(`Generator capacity: ${((options.nodes * Math.max(0, options.nodes - 1)) / 2) * relations.length} unique chronological pair/relationship combinations.`);
    } catch (error) {
      console.error(`Fixture generation failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  }
}
