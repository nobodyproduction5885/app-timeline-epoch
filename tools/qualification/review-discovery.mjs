import assert from "node:assert/strict";

// Only for the two generated workloads. Unique titles, common boilerplate and
// strictly increasing years leave two active signals: tags and nearby records.
export function auditFixture(graph, index) {
  const { nodes, claims } = graph;
  const size = nodes.length;
  assert.ok(size === 512 || size === 513, "Exhaustive review requires a 512 or 513 node fixture");
  assert.equal(index.nodes, size);
  assert.equal(index.bucketCap, 200);
  assert.equal(index.chronologicalNeighbors, 8);
  const ordered = [...nodes].sort((a, b) => a.yearStart - b.yearStart);
  const byId = new Map(ordered.map((n, i) => [n.id, i]));
  assert.equal(byId.size, size);
  const key = (a, b) => {
    const i = byId.get(a);
    const j = byId.get(b);
    assert.ok(i !== undefined && j !== undefined && i !== j, "Invalid endpoints " + a + " / " + b);
    return Math.min(i, j) * size + Math.max(i, j);
  };
  const existing = new Set(claims.map((c) => key(c.subjectId, c.objectId)));
  assert.equal(existing.size, index.existingConnectedPairs);
  const actual = new Map();
  for (const c of index.sampleCandidates) {
    const id = key(c.leftId, c.rightId);
    assert.ok(!actual.has(id), "Duplicate candidate " + c.leftId + " / " + c.rightId);
    actual.set(id, c);
  }
  assert.equal(actual.size, index.candidatePairsAfterExistingClaims);

  const counts = { possible: 0, tagOnly: 0, chronologyOnly: 0, both: 0, suppressed: 0 };
  let tagReasons = 0;
  for (let i = 0; i < size; i++) {
    const left = ordered[i];
    for (let j = i + 1; j < size; j++) {
      counts.possible++;
      const right = ordered[j];
      const shared = left.tags.filter((tag) => right.tags.includes(tag));
      const near = j - i <= 8;
      const id = i * size + j;
      const candidate = actual.get(id);
      if (!near && !shared.length) {
        if (candidate) assert.fail("Unexpected candidate " + left.id + " / " + right.id);
        continue;
      }
      if (existing.has(id)) {
        counts.suppressed++;
        if (candidate) assert.fail("Existing connection returned " + left.id + " / " + right.id);
        continue;
      }
      const label = left.id + " / " + right.id;
      assert.ok(candidate, "Missing candidate " + label);
      const expected = shared.map((tag) => "tag:" + tag);
      tagReasons += shared.length;
      if (near) expected.push("chronology:" + (right.yearStart - left.yearStart) + "y");
      assert.deepEqual([...candidate.reasons].sort(), expected.sort(), "Incorrect reasons for " + label);
      if (!near) counts.tagOnly++;
      else if (shared.length) counts.both++;
      else counts.chronologyOnly++;
    }
  }
  assert.equal(index.totalPossiblePairs, counts.possible);
  assert.equal(index.generatedUniquePairs, actual.size + counts.suppressed);
  assert.equal(actual.size, counts.tagOnly + counts.chronologyOnly + counts.both);
  assert.deepEqual(index.reasonCounts, { tag: tagReasons, chronology: counts.chronologyOnly + counts.both });
  return counts;
}
