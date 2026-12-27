#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const CANONICAL_KEYS = ["canonicalId", "wikidata", "doi", "isbn", "orcid", "sameAs"];
const NODE_KINDS = new Set(["event", "idea", "invention", "person", "place", "organization", "artifact", "publication", "technology", "movement", "milestone", "dataset", "other"]);
const TEMPORAL_PRECISIONS = new Set(["exact", "day", "month", "year", "decade", "century", "range", "unknown"]);
const RELATIONS = new Set(["precedes", "contemporaneous_with", "influenced", "enabled", "contributed_to", "derived_from", "adopted", "transmitted_to", "correlates_with", "caused", "resulted_in", "supports", "contradicts", "disputes", "independently_developed", "part_of", "responds_to", "references", "associated_with"]);
const CLAIM_STATUSES = new Set(["established", "supported", "hypothesis", "disputed", "rejected"]);
const PROVENANCE = new Set(["user_asserted", "source_asserted", "imported", "algorithm_inferred", "ai_suggested"]);
const EVIDENCE_KINDS = new Set(["citation", "document", "dataset", "artifact", "testimony", "observation", "analysis", "link"]);

function usage() {
  console.error("Usage: node tools/epoch-import-preview.mjs --base <workspace-export.epoch.json> --incoming <incoming.epoch.json> [--json]");
  process.exitCode = 2;
}

function parseArgs(argv) {
  const options = { base: "", incoming: "", json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--base") options.base = argv[++index] ?? "";
    else if (arg === "--incoming") options.incoming = argv[++index] ?? "";
    else if (arg === "--json") options.json = true;
    else throw new Error(`Unknown argument ${arg}`);
  }
  return options;
}

function normalize(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function canonicalNormalize(value) {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase();
}

function identityKeys(node) {
  return new Set([node.title, ...(node.aliases ?? [])].map(normalize).filter(Boolean));
}

function canonicalValues(node) {
  const values = new Set();
  const metadata = node.metadata ?? {};
  for (const key of CANONICAL_KEYS) {
    const value = metadata[key];
    if (Array.isArray(value)) value.forEach((entry) => { const normalized = canonicalNormalize(entry); if (normalized) values.add(`${key}:${normalized}`); });
    else { const normalized = canonicalNormalize(value); if (normalized) values.add(`${key}:${normalized}`); }
  }
  return values;
}

function intersection(left, right) {
  return [...left].filter((entry) => right.has(entry));
}

function temporalContext(left, right) {
  if (typeof left.yearStart !== "number" || typeof right.yearStart !== "number") return false;
  const tolerance = Math.max(left.temporalPrecision === "century" || right.temporalPrecision === "century" ? 100 : 0, left.temporalPrecision === "decade" || right.temporalPrecision === "decade" ? 20 : 0, 5);
  return Math.abs(left.yearStart - right.yearStart) <= tolerance;
}

function tagContext(left, right) {
  const leftTags = new Set((left.tags ?? []).map((tag) => String(tag).trim().toLowerCase()).filter(Boolean));
  const rightTags = new Set((right.tags ?? []).map((tag) => String(tag).trim().toLowerCase()).filter(Boolean));
  return intersection(leftTags, rightTags).length > 0;
}

function identityEvidence(incoming, existing) {
  const sharedCanonical = intersection(canonicalValues(incoming), canonicalValues(existing));
  const sharedKeys = intersection(identityKeys(incoming), identityKeys(existing));
  const sameTitle = normalize(incoming.title) && normalize(incoming.title) === normalize(existing.title);
  const sameKind = incoming.kind === existing.kind;
  const temporal = temporalContext(incoming, existing);
  const tags = tagContext(incoming, existing);

  if (sharedCanonical.length && !sameKind) return { conflict: true, exact: false, potentialDuplicate: false, reason: `Shared canonical identifier (${sharedCanonical.join(", ")}) but node kinds differ (${incoming.kind} vs ${existing.kind})` };
  if (sharedCanonical.length) return { conflict: false, exact: true, potentialDuplicate: false, reason: `Shared canonical identifier: ${sharedCanonical.join(", ")}` };
  if (sharedKeys.length >= 2 && sameKind && (temporal || tags)) return { conflict: false, exact: true, potentialDuplicate: false, reason: `Multiple title/alias identity keys plus matching kind and ${temporal ? "temporal" : "tag"} context` };
  if (sameTitle && sameKind && temporal && tags) return { conflict: false, exact: true, potentialDuplicate: false, reason: "Same normalized title and kind with both temporal and tag corroboration" };
  if (sharedKeys.length) return { conflict: false, exact: false, potentialDuplicate: true, reason: `Potential duplicate identity: shared name/alias (${sharedKeys.slice(0, 4).join(", ")}) without enough corroboration to auto-merge` };
  return { conflict: false, exact: false, potentialDuplicate: false, reason: "" };
}

function words(value) {
  return new Set(String(value ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2));
}

function jaccard(left, right) {
  if (!left.size || !right.size) return 0;
  const shared = intersection(left, right).length;
  return shared / new Set([...left, ...right]).size;
}

function connectionScore(left, right) {
  const leftTags = new Set((left.tags ?? []).map((tag) => String(tag).toLowerCase()));
  const rightTags = new Set((right.tags ?? []).map((tag) => String(tag).toLowerCase()));
  const sharedTags = intersection(leftTags, rightTags);
  const tagScore = jaccard(leftTags, rightTags);
  const titleScore = jaccard(words(`${left.title ?? ""} ${left.description ?? ""}`), words(`${right.title ?? ""} ${right.description ?? ""}`));
  const aliasOverlap = intersection(identityKeys(left), identityKeys(right)).length > 0;
  let temporalScore = 0;
  if (typeof left.yearStart === "number" && typeof right.yearStart === "number") {
    const distance = Math.abs(left.yearStart - right.yearStart);
    temporalScore = distance <= 5 ? 0.15 : distance <= 50 ? 0.08 : distance <= 200 ? 0.03 : 0;
  }
  const score = Math.min(0.98, Math.max(0, tagScore * 0.45 + titleScore * 0.35 + temporalScore + (aliasOverlap ? 0.35 : 0)));
  const reason = aliasOverlap
    ? "Aliases/titles overlap; inspect identity and relationship separately."
    : sharedTags.length
      ? `Shared tags (${sharedTags.join(", ")}) plus temporal/semantic proximity.`
      : "Semantic and temporal proximity; no causal assertion is implied.";
  return { score, reason };
}

function duplicates(values) {
  const seen = new Set();
  const repeated = new Set();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    else seen.add(value);
  }
  return [...repeated];
}

function bounded(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function timelineCycle(incoming, startId) {
  const byId = new Map(incoming.timelines.map((timeline) => [timeline.id, timeline]));
  const walk = (currentId, trail) => {
    const timeline = byId.get(currentId);
    if (!timeline) return false;
    const nextTrail = new Set(trail);
    nextTrail.add(currentId);
    for (const childId of timeline.timelineIds ?? []) {
      if (childId === startId) return true;
      if (nextTrail.has(childId)) continue;
      if (byId.has(childId) && walk(childId, nextTrail)) return true;
    }
    return false;
  };
  return walk(startId, new Set());
}

function structuralConflicts(base, incoming) {
  const conflicts = [];
  const incomingNodeIds = new Set(incoming.nodes.map((node) => node.id));
  const baseNodeIds = new Set(base.nodes.map((node) => node.id));
  const allowedNodeIds = new Set([...baseNodeIds, ...incomingNodeIds]);
  const incomingTimelineIds = new Set(incoming.timelines.map((timeline) => timeline.id));
  const baseTimelineIds = new Set(base.timelines.map((timeline) => timeline.id));
  const allowedTimelineIds = new Set([...baseTimelineIds, ...incomingTimelineIds]);

  for (const id of duplicates(incoming.nodes.map((node) => node.id))) conflicts.push(`Duplicate node ID ${id}`);
  for (const id of duplicates(incoming.claims.map((claim) => claim.id))) conflicts.push(`Duplicate claim ID ${id}`);
  for (const id of duplicates(incoming.timelines.map((timeline) => timeline.id))) conflicts.push(`Duplicate timeline ID ${id}`);

  for (const node of incoming.nodes) {
    if (!String(node.id ?? "").trim()) conflicts.push("Incoming dataset contains a node with an empty ID");
    if (!String(node.title ?? "").trim()) conflicts.push(`Node '${node.id ?? "?"}' has no title`);
    if (!NODE_KINDS.has(node.kind)) conflicts.push(`Node '${node.title ?? node.id}' uses unsupported kind '${String(node.kind)}'`);
    if (!TEMPORAL_PRECISIONS.has(node.temporalPrecision)) conflicts.push(`Node '${node.title ?? node.id}' uses unsupported temporal precision '${String(node.temporalPrecision)}'`);
    if (!bounded(node.temporalCertainty)) conflicts.push(`Node '${node.title ?? node.id}' has temporal certainty outside 0..1`);
    if (typeof node.yearStart === "number" && typeof node.yearEnd === "number" && node.yearEnd < node.yearStart) conflicts.push(`Node '${node.title ?? node.id}' ends before it starts`);
  }

  for (const claim of incoming.claims) {
    if (!allowedNodeIds.has(claim.subjectId)) conflicts.push(`Claim ${claim.id} has missing subject ${claim.subjectId}`);
    if (!allowedNodeIds.has(claim.objectId)) conflicts.push(`Claim ${claim.id} has missing object ${claim.objectId}`);
    if (claim.subjectId === claim.objectId) conflicts.push(`Claim ${claim.id} is a self-claim`);
    if (!RELATIONS.has(claim.relation)) conflicts.push(`Claim ${claim.id} uses unsupported relation '${String(claim.relation)}'`);
    if (!CLAIM_STATUSES.has(claim.status)) conflicts.push(`Claim ${claim.id} uses unsupported status '${String(claim.status)}'`);
    if (!PROVENANCE.has(claim.provenance)) conflicts.push(`Claim ${claim.id} uses unsupported provenance '${String(claim.provenance)}'`);
    if (!bounded(claim.confidence)) conflicts.push(`Claim ${claim.id} has confidence outside 0..1`);

    const evidenceIds = new Set();
    for (const evidence of claim.evidence ?? []) {
      if (!String(evidence.id ?? "").trim()) conflicts.push(`Claim ${claim.id} contains evidence with an empty ID`);
      else if (evidenceIds.has(evidence.id)) conflicts.push(`Claim ${claim.id} contains duplicate evidence ID ${evidence.id}`);
      else evidenceIds.add(evidence.id);
      if (evidence.claimId && evidence.claimId !== claim.id) conflicts.push(`Evidence ${evidence.id} points to ${evidence.claimId} instead of containing claim ${claim.id}`);
      if (!EVIDENCE_KINDS.has(evidence.kind)) conflicts.push(`Evidence ${evidence.id ?? "?"} uses unsupported kind '${String(evidence.kind)}'`);
      if (!bounded(evidence.confidence)) conflicts.push(`Evidence ${evidence.id ?? "?"} has confidence outside 0..1`);
    }
  }

  for (const timeline of incoming.timelines) {
    if (!String(timeline.id ?? "").trim()) conflicts.push("Incoming dataset contains a timeline with an empty ID");
    if (!String(timeline.title ?? "").trim()) conflicts.push(`Timeline '${timeline.id ?? "?"}' has no title`);
    for (const duplicateId of duplicates(timeline.nodeIds ?? [])) conflicts.push(`Timeline ${timeline.id} repeats node ID ${duplicateId}`);
    for (const duplicateId of duplicates(timeline.timelineIds ?? [])) conflicts.push(`Timeline ${timeline.id} repeats child timeline ID ${duplicateId}`);
    for (const nodeId of timeline.nodeIds ?? []) if (!allowedNodeIds.has(nodeId)) conflicts.push(`Timeline ${timeline.id} references missing node ${nodeId}`);
    for (const childId of timeline.timelineIds ?? []) {
      if (childId === timeline.id) conflicts.push(`Timeline ${timeline.id} contains itself`);
      else if (!allowedTimelineIds.has(childId)) conflicts.push(`Timeline ${timeline.id} references missing child timeline ${childId}`);
    }
    if (timelineCycle(incoming, timeline.id)) conflicts.push(`Timeline ${timeline.id} participates in an incoming nesting cycle`);
  }

  return [...new Set(conflicts)].sort();
}

function preview(base, incoming) {
  const conflicts = structuralConflicts(base, incoming);
  const exactMatches = [];
  const candidateConnections = [];

  for (const node of incoming.nodes) {
    const exact = [];
    const duplicateCandidates = [];
    const identityConflicts = [];
    for (const existing of base.nodes) {
      const identity = identityEvidence(node, existing);
      if (identity.conflict) identityConflicts.push({ existing, reason: identity.reason });
      else if (identity.exact) exact.push({ incomingId: node.id, incomingTitle: node.title, existingId: existing.id, existingTitle: existing.title, reason: identity.reason });
      else if (identity.potentialDuplicate) duplicateCandidates.push({ existing, reason: identity.reason });
    }
    if (identityConflicts.length) {
      conflicts.push(`Incoming node '${node.title}' has canonical identity conflicts: ${identityConflicts.map((entry) => `${entry.existing.title} (${entry.existing.kind}) — ${entry.reason}`).join("; ")}`);
      continue;
    }
    if (exact.length > 1) {
      conflicts.push(`Incoming node '${node.title}' has multiple independently corroborated existing identities: ${exact.map((match) => match.existingTitle).join(", ")}`);
      continue;
    }
    if (exact.length === 1) {
      exactMatches.push(exact[0]);
      continue;
    }

    const scored = [];
    for (const existing of base.nodes) {
      const duplicate = duplicateCandidates.find((candidate) => candidate.existing.id === existing.id);
      const similarity = connectionScore(node, existing);
      const score = duplicate ? Math.max(similarity.score, 0.92) : similarity.score;
      const reason = duplicate ? duplicate.reason : similarity.reason;
      if (score >= 0.32) scored.push({ incomingId: node.id, incomingTitle: node.title, existingId: existing.id, existingTitle: existing.title, relation: "associated_with", score, reason, potentialDuplicateIdentity: Boolean(duplicate) });
    }
    scored.sort((left, right) => right.score - left.score || left.existingTitle.localeCompare(right.existingTitle));
    candidateConnections.push(...scored.slice(0, 5));
  }

  const finalConflicts = [...new Set(conflicts)].sort();
  return {
    schema: "nobodyworld.epoch.import-preview",
    version: 1,
    generatedAt: new Date().toISOString(),
    base: { title: base.title ?? "", nodes: base.nodes.length, claims: base.claims.length, timelines: base.timelines.length },
    incoming: { title: incoming.title ?? "", nodes: incoming.nodes.length, claims: incoming.claims.length, timelines: incoming.timelines.length },
    exactMatches,
    candidateConnections,
    scoringScope: "portable-file estimate; final scores and review decisions use the native workspace",
    conflicts: finalConflicts,
    commitWouldBeBlocked: finalConflicts.length > 0,
  };
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  usage();
}

if (options && (!options.base || !options.incoming)) {
  usage();
} else if (options) {
  try {
    const [base, incoming] = await Promise.all([readFile(resolve(options.base), "utf8"), readFile(resolve(options.incoming), "utf8")].map(async (promise) => JSON.parse(await promise)));
    for (const [label, dataset] of [["base", base], ["incoming", incoming]]) if (dataset.schema !== "nobodyworld.epoch" || dataset.version !== 1 || !Array.isArray(dataset.nodes) || !Array.isArray(dataset.claims) || !Array.isArray(dataset.timelines)) throw new Error(`${label} must be nobodyworld.epoch version 1`);
    const report = preview(base, incoming);
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`Offline import preview: ${report.incoming.title || "incoming"} -> ${report.base.title || "base"}`);
      console.log(`${report.exactMatches.length} corroborated identity matches · ${report.candidateConnections.length} connection/duplicate candidates · ${report.conflicts.length} conflicts`);
      if (report.exactMatches.length) {
        console.log("\nCorroborated identity matches:");
        report.exactMatches.forEach((match) => console.log(`  - ${match.incomingTitle} -> ${match.existingTitle}: ${match.reason}`));
      }
      if (report.candidateConnections.length) {
        console.log("\nTop candidates:");
        report.candidateConnections.slice(0, 25).forEach((candidate) => console.log(`  - ${candidate.incomingTitle} ~ ${candidate.existingTitle}: ${(candidate.score * 100).toFixed(1)}%${candidate.potentialDuplicateIdentity ? " [possible duplicate identity]" : ""}`));
      }
      if (report.conflicts.length) {
        console.log("\nConflicts:");
        report.conflicts.forEach((conflict) => console.log(`  - ${conflict}`));
      }
      console.log(`\nDesktop commit would be ${report.commitWouldBeBlocked ? "BLOCKED until conflicts are resolved" : "eligible for normal EPOCH preview/commit"}.`);
    }
  } catch (error) {
    console.error(`Offline import preview failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
