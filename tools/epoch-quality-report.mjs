#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

function usage() {
  console.error("Usage: node tools/epoch-quality-report.mjs <file.epoch.json> [--json]");
  process.exitCode = 2;
}

function percentage(value, total) {
  return total ? Number(((value / total) * 100).toFixed(2)) : 0;
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function groupBy(values, keyOf) {
  const groups = new Map();
  for (const value of values) {
    const key = keyOf(value);
    const list = groups.get(key) ?? [];
    list.push(value);
    groups.set(key, list);
  }
  return groups;
}

function coverageRows(groups) {
  return Object.fromEntries([...groups.entries()].sort(([left], [right]) => String(left).localeCompare(String(right))).map(([key, claims]) => {
    const withEvidence = claims.filter((claim) => (claim.evidence?.length ?? 0) > 0).length;
    return [key, { claims: claims.length, withEvidence, evidenceCoveragePercent: percentage(withEvidence, claims.length), meanConfidence: Number(average(claims.map((claim) => Number(claim.confidence) || 0)).toFixed(4)) }];
  }));
}

function normalizedTag(value) {
  return String(value ?? "").trim().toLowerCase();
}

function inspect(dataset) {
  const nodes = dataset.nodes ?? [];
  const claims = dataset.claims ?? [];
  const timelines = dataset.timelines ?? [];
  const causalRelations = new Set(["caused", "resulted_in"]);
  const influenceRelations = new Set(["influenced", "enabled", "contributed_to", "derived_from", "transmitted_to", "adopted"]);

  const evidenceItems = claims.flatMap((claim) => claim.evidence ?? []);
  const claimsWithEvidence = claims.filter((claim) => (claim.evidence?.length ?? 0) > 0);
  const causalClaims = claims.filter((claim) => causalRelations.has(claim.relation));
  const unsupportedCausal = causalClaims.filter((claim) => claim.confidence >= 0.75 && !(claim.evidence?.length));
  const strongInfluenceWithoutEvidence = claims.filter((claim) => influenceRelations.has(claim.relation) && claim.confidence >= 0.8 && !(claim.evidence?.length));
  const establishedWithoutEvidence = claims.filter((claim) => claim.status === "established" && !(claim.evidence?.length));
  const algorithmEstablished = claims.filter((claim) => claim.status === "established" && ["algorithm_inferred", "ai_suggested"].includes(claim.provenance));
  const disputed = claims.filter((claim) => claim.status === "disputed");
  const hypotheses = claims.filter((claim) => claim.status === "hypothesis");
  const rejected = claims.filter((claim) => claim.status === "rejected");
  const sourceAsserted = claims.filter((claim) => claim.provenance === "source_asserted");
  const userAsserted = claims.filter((claim) => claim.provenance === "user_asserted");
  const inferred = claims.filter((claim) => ["algorithm_inferred", "ai_suggested"].includes(claim.provenance));

  const transportedNodes = nodes.filter((node) => node.metadata?.transport === "epoch_import");
  const transportedClaims = claims.filter((claim) => claim.metadata?.transport === "epoch_import");
  const transportedEvidence = evidenceItems.filter((evidence) => evidence.metadata?.transport === "epoch_import");
  const sourceDatasets = new Set([...transportedNodes, ...transportedClaims, ...transportedEvidence].map((record) => record.metadata?.sourceDataset).filter((value) => typeof value === "string"));

  const directTimelineNodes = new Set(timelines.flatMap((timeline) => timeline.nodeIds ?? []));
  const tagRules = timelines.flatMap((timeline) => timeline.queryTags ?? []).map(normalizedTag).filter(Boolean);
  const tagRuleSet = new Set(tagRules);
  const nodesMatchingAnyTagRule = new Set(nodes.filter((node) => (node.tags ?? []).some((tag) => tagRuleSet.has(normalizedTag(tag)))).map((node) => node.id));
  const timelineCoveredNodes = new Set([...directTimelineNodes, ...nodesMatchingAnyTagRule]);

  const temporalCertainty = nodes.map((node) => Number(node.temporalCertainty)).filter(Number.isFinite);
  const undatedNodes = nodes.filter((node) => node.yearStart == null && !node.dateStart);
  const uncertainNodes = nodes.filter((node) => Number(node.temporalCertainty) < 0.5);

  const evidenceConfidence = evidenceItems.map((evidence) => Number(evidence.confidence)).filter(Number.isFinite);
  const claimsByRelation = groupBy(claims, (claim) => claim.relation ?? "unknown");
  const claimsByStatus = groupBy(claims, (claim) => claim.status ?? "unknown");
  const claimsByProvenance = groupBy(claims, (claim) => claim.provenance ?? "unknown");

  const warnings = [];
  if (unsupportedCausal.length) warnings.push(`${unsupportedCausal.length} high-confidence causal claims have no evidence.`);
  if (strongInfluenceWithoutEvidence.length) warnings.push(`${strongInfluenceWithoutEvidence.length} high-confidence influence/enablement/derivation claims have no evidence.`);
  if (establishedWithoutEvidence.length) warnings.push(`${establishedWithoutEvidence.length} established claims have no evidence.`);
  if (algorithmEstablished.length) warnings.push(`${algorithmEstablished.length} AI/algorithm-inferred claims are marked established.`);
  if (nodes.length && percentage(timelineCoveredNodes.size, nodes.length) < 50) warnings.push("Less than half of nodes have direct or tag-rule timeline membership in this portable file.");
  if (nodes.length && percentage(undatedNodes.length, nodes.length) > 40) warnings.push("More than 40% of nodes are undated.");

  return {
    title: dataset.title ?? "",
    counts: { nodes: nodes.length, claims: claims.length, evidence: evidenceItems.length, timelines: timelines.length },
    evidence: {
      claimsWithEvidence: claimsWithEvidence.length,
      claimCoveragePercent: percentage(claimsWithEvidence.length, claims.length),
      meanEvidencePerClaim: claims.length ? Number((evidenceItems.length / claims.length).toFixed(4)) : 0,
      meanEvidenceConfidence: Number(average(evidenceConfidence).toFixed(4)),
      byRelation: coverageRows(claimsByRelation),
      byStatus: coverageRows(claimsByStatus),
      byProvenance: coverageRows(claimsByProvenance),
    },
    claimPosture: {
      causalClaims: causalClaims.length,
      unsupportedHighConfidenceCausal: unsupportedCausal.length,
      unsupportedHighConfidenceInfluence: strongInfluenceWithoutEvidence.length,
      establishedWithoutEvidence: establishedWithoutEvidence.length,
      algorithmOrAiEstablished: algorithmEstablished.length,
      disputed: disputed.length,
      disputedPercent: percentage(disputed.length, claims.length),
      hypotheses: hypotheses.length,
      hypothesisPercent: percentage(hypotheses.length, claims.length),
      rejected: rejected.length,
      sourceAsserted: sourceAsserted.length,
      userAsserted: userAsserted.length,
      algorithmOrAiInferred: inferred.length,
    },
    temporal: {
      undatedNodes: undatedNodes.length,
      undatedPercent: percentage(undatedNodes.length, nodes.length),
      below50PercentCertainty: uncertainNodes.length,
      below50PercentCertaintyPercent: percentage(uncertainNodes.length, nodes.length),
      meanCertainty: Number(average(temporalCertainty).toFixed(4)),
    },
    timelines: {
      directMemberNodes: directTimelineNodes.size,
      dynamicTagMatchedNodes: nodesMatchingAnyTagRule.size,
      coveredNodeUnion: timelineCoveredNodes.size,
      portableCoveragePercent: percentage(timelineCoveredNodes.size, nodes.length),
      dynamicTagRuleCount: tagRules.length,
      uniqueDynamicTagRuleCount: tagRuleSet.size,
      recursiveReferenceCount: timelines.reduce((sum, timeline) => sum + (timeline.timelineIds?.length ?? 0), 0),
    },
    transport: {
      importedNodes: transportedNodes.length,
      importedClaims: transportedClaims.length,
      importedEvidence: transportedEvidence.length,
      sourceDatasets: [...sourceDatasets].sort(),
    },
    warnings,
  };
}

function print(report) {
  console.log(`EPOCH quality: ${report.title || "(untitled)"}`);
  console.log(`${report.counts.nodes} nodes · ${report.counts.claims} claims · ${report.counts.evidence} evidence · ${report.counts.timelines} timelines`);
  console.log(`Evidence coverage: ${report.evidence.claimCoveragePercent}% of claims · ${report.evidence.meanEvidencePerClaim} evidence/claim`);
  console.log(`Temporal: ${report.temporal.undatedPercent}% undated · ${report.temporal.meanCertainty} mean certainty`);
  console.log(`Timeline coverage: ${report.timelines.portableCoveragePercent}% of nodes directly/tag matched`);
  console.log(`Claim posture: ${report.claimPosture.hypotheses} hypotheses · ${report.claimPosture.disputed} disputed · ${report.claimPosture.causalClaims} causal`);
  if (report.transport.sourceDatasets.length) console.log(`Imported from: ${report.transport.sourceDatasets.join(", ")}`);
  if (report.warnings.length) {
    console.log("\nWarnings:");
    report.warnings.forEach((warning) => console.log(`  - ${warning}`));
  }
}

const args = process.argv.slice(2);
const json = args.includes("--json");
const file = args.find((arg) => !arg.startsWith("--"));
if (!file) {
  usage();
} else {
  try {
    const dataset = JSON.parse(await readFile(resolve(file), "utf8"));
    if (dataset.schema !== "nobodyworld.epoch" || dataset.version !== 1) throw new Error("Expected nobodyworld.epoch version 1 dataset");
    const report = inspect(dataset);
    if (json) console.log(JSON.stringify(report, null, 2)); else print(report);
  } catch (error) {
    console.error(`Quality report failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
