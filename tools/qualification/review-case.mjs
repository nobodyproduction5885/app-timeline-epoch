// A fictional archive with competing routes, overlapping memberships and namesakes.
export function reviewCase(seed) {
  const stamp = "2000-01-01T00:00:00.000Z";
  const year = 1850 + seed % 120;
  const metadata = { syntheticFixture: true };
  const node = (id, title, kind, yearStart, tags) => ({
    id, title, kind, yearStart, tags, yearEnd: null, dateStart: null, dateEnd: null,
    temporalPrecision: yearStart === null ? "unknown" : "year",
    temporalCertainty: yearStart === null ? 0 : 1,
    description: "Fictional archive record", aliases: [], metadata, createdAt: stamp, updatedAt: stamp,
  });
  const claim = (id, subjectId, relation, objectId, status, confidence, summary, label) => ({
    id, subjectId, relation, objectId, status, confidence, summary, metadata, createdAt: stamp,
    provenance: label ? "source_asserted" : "user_asserted",
    evidence: label ? [{
      id: id + "-source", claimId: id, kind: "document", label, confidence, metadata,
      citation: "Fictional harbour archive", quote: null, sourceDate: null, url: null,
    }] : [],
  });
  const timeline = (id, title, nodeIds, timelineIds, queryTags) => ({
    id, title, nodeIds, timelineIds, queryTags, description: "Fictional research collection",
    featured: id === "harbour", createdAt: stamp, updatedAt: stamp,
  });
  const dataset = {
    schema: "nobodyworld.epoch", version: 1, exportedAt: stamp, title: "The harbour signal",
    description: "Synthetic review case, seed " + seed,
    nodes: [
      node("plan", "Signal tower proposed", "event", year, ["design"]),
      node("trial", "Lantern trial", "event", year + 1, ["signal"]),
      node("opening", "Beacon enters service", "milestone", year + 2, ["signal"]),
      node("keeper", "A. Reed", "person", null, ["harbour"]),
      node("printer", "A. Reed", "person", year - 20, ["press"]),
    ],
    claims: [
      claim("sequence", "plan", "precedes", "trial", "supported", 0.95, "The plan predates the trial.", "Works ledger"),
      claim("service", "trial", "precedes", "opening", "supported", 0.9, "The trial predates service.", "Station log"),
      claim("shortcut", "plan", "influenced", "opening", "disputed", 0.4, "The original design may have influenced the installed beacon."),
      claim("credit", "keeper", "associated_with", "trial", "hypothesis", 0.5, "The log initials may refer to the keeper."),
      claim("mistake", "printer", "associated_with", "trial", "rejected", 0.98, "The printer was mistakenly credited."),
    ],
    timelines: [
      timeline("harbour", "Harbour records", ["plan", "trial"], ["log"], []),
      timeline("log", "Station log", ["keeper", "trial"], [], ["signal"]),
      timeline("press", "Press records", ["printer"], [], []),
    ],
  };
  // Vary storage order without changing identity or the expected routes.
  if (seed % 2) dataset.nodes.reverse();
  if (seed % 3) dataset.claims.reverse();
  const incoming = { ...dataset, title: "Unattributed signature",
    nodes: [node("signature", "A. Reed", "person", null, ["unassigned"])], claims: [], timelines: [] };
  return { dataset, incoming };
}
