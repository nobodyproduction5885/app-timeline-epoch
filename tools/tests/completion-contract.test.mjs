import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("advanced discovery displays the last native report without inventing metrics", () => {
  const app = read("../../src/App.tsx");
  const controls = read("../../src/components/TrailControls.tsx");
  assert.match(app, /setLastDiscoveryReport\(report\)/);
  assert.match(app, /await runDiscoveryRequest\(0\.35, 500\)/);
  assert.match(app, /if \(discoveryInFlight\.current\) throw/);
  assert.match(controls, /disabled=\{!canDiscover \|\| isDiscovering \|\| snapshot\.nodes\.length < 2\}/);
  assert.match(controls, /data-epoch-discovery-report/);
  for (const field of ["strategy", "totalPossiblePairs", "candidatePairsGenerated", "pairsScanned",
    "reductionPercent", "skippedExistingConnections", "skippedHighFrequencyBuckets", "suggestionsAdded"]) {
    assert.ok(controls.includes("lastDiscoveryReport." + field), field);
  }
});

test("import review cannot claim cancellation while a commit is in flight", () => {
  const review = read("../../src/components/ImportReview.tsx");
  const app = read("../../src/App.tsx");
  assert.match(review, /if \(blocked \|\| importInFlight\.current\) return/);
  assert.match(review, /importInFlight\.current = true;\s*setIsImporting\(true\);\s*try \{ await onCommit/);
  assert.match(review, /if \(!importInFlight\.current\) onCancel\(\)/);
  assert.equal((review.match(/disabled=\{isImporting\} onClick=\{handleCancel\}/g) ?? []).length, 2);
  assert.match(review, /disabled=\{blocked \|\| isImporting\}/);
  const picker = app.slice(app.indexOf("const importDataset = async"), app.indexOf("const previewExample = async"));
  assert.ok(picker.indexOf("try {") < picker.indexOf("await getPlatform()"));
  assert.ok(picker.indexOf("await platform.files.pickTextFile") < picker.indexOf("} catch"));
});
