import type { Claim, EpochNode } from "../domain";

export interface ClaimDiagnostic {
  code: string;
  severity: "info" | "warning" | "error";
  message: string;
}

const sourceToOutcomeRelations = new Set([
  "precedes",
  "influenced",
  "enabled",
  "contributed_to",
  "derived_from",
  "transmitted_to",
  "caused",
  "resulted_in",
  "responds_to",
]);
const causalRelations = new Set(["caused", "resulted_in"]);

interface TemporalRange { start: number; end: number; }

function temporalRange(node: EpochNode | undefined): TemporalRange | null {
  if (!node) return null;
  const start = node.yearStart ?? node.yearEnd;
  const end = node.yearEnd ?? node.yearStart;
  if (start === null || end === null) return null;
  return { start: Math.min(start, end), end: Math.max(start, end) };
}

export function diagnoseClaim(claim: Claim, nodeById: ReadonlyMap<string, EpochNode>): ClaimDiagnostic[] {
  const diagnostics: ClaimDiagnostic[] = [];
  const subject = nodeById.get(claim.subjectId);
  const object = nodeById.get(claim.objectId);
  const subjectRange = temporalRange(subject);
  const objectRange = temporalRange(object);

  if (sourceToOutcomeRelations.has(claim.relation) && subjectRange && objectRange && subjectRange.start > objectRange.end) {
    diagnostics.push({
      code: "TEMPORAL_DIRECTION",
      severity: "warning",
      message: `${subject?.title ?? "The subject"} is dated entirely after ${object?.title ?? "the object"}, which conflicts with the stated ${claim.relation.replaceAll("_", " ")} direction. The dates, temporal ranges, or claim direction may be uncertain or wrong.`,
    });
  }

  if (claim.relation === "contemporaneous_with" && subjectRange && objectRange && (subjectRange.end < objectRange.start || objectRange.end < subjectRange.start)) {
    diagnostics.push({
      code: "NON_OVERLAPPING_CONTEMPORARIES",
      severity: "warning",
      message: "The available temporal ranges do not overlap, which conflicts with the stated contemporaneous-with relationship.",
    });
  }

  if (claim.relation === "precedes" && subject?.dateStart && object?.dateStart) {
    const subjectEndDate = subject.dateEnd ?? subject.dateStart;
    if (subjectEndDate >= object.dateStart) {
      diagnostics.push({
        code: "PRECEDENCE_DATE",
        severity: "warning",
        message: "The available exact dates do not support the stated precedes relationship.",
      });
    }
  }

  if (causalRelations.has(claim.relation) && claim.confidence >= 0.7 && claim.evidence.length === 0) {
    diagnostics.push({ code: "UNEVIDENCED_CAUSAL", severity: "warning", message: "This is a high-confidence causal claim with no attached evidence. EPOCH will preserve it, but it should not be presented as established causation without support." });
  }
  if ((claim.status === "established" || claim.status === "supported") && claim.evidence.length === 0) {
    diagnostics.push({ code: "STATUS_WITHOUT_EVIDENCE", severity: "warning", message: `Claim status is ${claim.status}, but no evidence is attached.` });
  }
  if ((claim.provenance === "algorithm_inferred" || claim.provenance === "ai_suggested") && claim.status === "established") {
    diagnostics.push({ code: "INFERENCE_AS_FACT", severity: "error", message: "An algorithmic or AI suggestion is marked established. It should normally be confirmed through source or user evidence before receiving that status." });
  }
  if (claim.evidence.length) {
    const averageEvidenceConfidence = claim.evidence.reduce((sum, item) => sum + item.confidence, 0) / claim.evidence.length;
    if (claim.confidence - averageEvidenceConfidence >= 0.3) diagnostics.push({ code: "CONFIDENCE_GAP", severity: "info", message: `Claim confidence (${Math.round(claim.confidence * 100)}%) materially exceeds average evidence confidence (${Math.round(averageEvidenceConfidence * 100)}%).` });
  }
  if (!subject || !object) diagnostics.push({ code: "MISSING_ENDPOINT", severity: "error", message: "One or both claim endpoints are missing from the current graph." });
  return diagnostics;
}
