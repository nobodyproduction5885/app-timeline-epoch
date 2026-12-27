// Product acceptance for the owned debug WebView and its generated TEMP profile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { projectHistoryEvents } from "./qualification/project-history.mjs";
import { normalizeEpochImport } from "./simple-event-converter.mjs";
import { readEpochNativeSnapshot } from "./epoch-native-snapshot.mjs";

const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const workspace = page => page.evaluate(() => globalThis.__TAURI_INTERNALS__.invoke("get_workspace"));
const reviewDialog = page => page.getByRole("dialog", { name: "Review EPOCH import" });
const invoke = (page, command, args = {}) => page.evaluate(([cmd, data]) =>
  globalThis.__TAURI_INTERNALS__.invoke(cmd, data), [command, args]);

async function dismissCandidate(page) {
  const panel = page.locator(".nw-panel").filter({ hasText: "Connection candidate" });
  await button(panel, "Dismiss").last().click();
}

async function openTools(page) {
  await page.locator('[data-epoch-tab="graph"]').click();
  const show = button(page, "More tools");
  if (await show.isVisible()) await show.click();
}

async function section(page, title) {
  const summary = page.locator("summary").getByText(title, { exact: true });
  const selector = (await summary.count()) ? summary : page.locator("summary").filter({ hasText: title }).first();
  if (!await selector.evaluate(el => el.closest("details").open)) await selector.click();
}

async function watchDiscovery(page) {
  // Capture the real native response, including the exact full-precision reduction.
  // This instruments only the disposable dev WebView's imported client object.
  await page.evaluate(async () => {
    const { backend } = await import("/src/lib/backend.ts");
    const original = backend.discoverConnections;
    globalThis.epochAcceptanceReports = [];
    backend.discoverConnections = async input => {
      const report = await original(input);
      globalThis.epochAcceptanceReports.push(report);
      return report;
    };
  });
}

async function displayedReport(page) {
  const container = page.locator("[data-epoch-discovery-report]");
  await container.waitFor({ timeout: 180000 });
  const report = await page.evaluate(() => globalThis.epochAcceptanceReports.at(-1));
  assert(report, "No corresponding native response");
  const observed = await container.locator("dd").allTextContents();
  const exact = await page.evaluate(r => [r.strategy, r.totalPossiblePairs.toLocaleString(),
    r.candidatePairsGenerated.toLocaleString(), r.pairsScanned.toLocaleString(),
    r.reductionPercent.toFixed(2) + "%", r.skippedExistingConnections.toLocaleString(),
    r.skippedHighFrequencyBuckets.toLocaleString(), r.suggestionsAdded.toLocaleString()], report);
  assert.deepEqual(observed, exact);
  assert.equal(await container.getByText("Last completed discovery run").count(), 1);
  return report;
}

export async function exerciseWorkflows(page, context) {
  const { profile, root, evidence } = context;
  const database = join(profile, "epoch.sqlite3");
  const notes = [];
  function record(name, details) {
    notes.push(name);
    writeFileSync(join(evidence, "workflow-" + name + ".json"), JSON.stringify(details, null, 2), { flag: "wx" });
  }
  const data = JSON.parse(readFileSync(join(root, "examples", "zero-origins-competing-trails.epoch.json")));
  const before = readEpochNativeSnapshot(database);
  const neg = {};
  for (const [name, edit] of Object.entries({
    schema: d => { d.schema = "foreign"; }, version: d => { d.version = 99; },
    type: d => { d.nodes[0].tags = 7; }, required: d => { delete d.nodes[0].title; },
    reference: d => { d.claims[0].subjectId = "missing"; },
    cycle: d => { d.timelines[0].timelineIds.push(d.timelines[0].id); },
    duplicate: d => { d.nodes.push(d.nodes[0]); },
  })) {
    const doc = structuredClone(data);
    edit(doc);
    try {
      const review = await invoke(page, "preview_import", { dataset: doc });
      assert(review.conflicts.length, "Invalid dataset was accepted: " + name);
      await assert.rejects(invoke(page, "commit_import", { reviewId: review.reviewId }));
      neg[name] = review.conflicts;
    } catch (error) {
      if (error instanceof assert.AssertionError) throw error;
      neg[name] = String(error);
    }
    assert.deepEqual(readEpochNativeSnapshot(database), before);
  }
  record("rejected-inputs", neg);
  await page.evaluate(async () => {
    const { getPlatform } = await import("/src/lib/platform.ts");
    const files = (await getPlatform()).files;
    const original = files.pickTextFile;
    files.pickTextFile = async (...args) => {
      files.pickTextFile = original;
      if (args.length) throw new Error("Synthetic picker exception");
    };
  });
  await button(page, "Import JSON").click();
  await page.getByText(/Import preview failed: Synthetic picker exception/).first().waitFor();
  assert.deepEqual(readEpochNativeSnapshot(database), before);
  await watchDiscovery(page);
  const example = page.locator(".epoch-sample-card").filter({ hasText: "The many histories of zero" }).getByRole("button");
  await example.click();
  const review = reviewDialog(page);
  await review.waitFor();
  assert(await review.evaluate(el => el.contains(document.activeElement)));
  await page.keyboard.press("Escape");
  await review.waitFor({ state: "hidden" });
  await page.waitForFunction(el => el === document.activeElement, await example.elementHandle(), { timeout: 2000 });
  assert.deepEqual(readEpochNativeSnapshot(database), before);
  await example.click();
  await review.waitFor();
  await page.evaluate(async () => {
    const { backend } = await import("/src/lib/backend.ts");
    const original = backend.commitImport;
    const gate = new Promise(resolve => { globalThis.epochAcceptanceRelease = resolve; });
    globalThis.epochAcceptanceSubmissions = 0;
    backend.commitImport = async id => {
      globalThis.epochAcceptanceSubmissions++;
      await gate;
      return original(id);
    };
  });
  await review.locator("summary").filter({ hasText: "Optional" }).click();
  await review.getByRole("checkbox").focus();
  await review.getByRole("checkbox").press("Space");
  assert(await review.getByRole("checkbox").isChecked());
  await button(review, "Import into EPOCH").evaluate(el => { el.click(); el.click(); });
  await review.getByRole("status").filter({ hasText: "Import is in progress" }).waitFor();
  assert(await button(review, "Cancel").isDisabled());
  await page.keyboard.press("Escape");
  assert(await review.isVisible());
  assert.deepEqual(readEpochNativeSnapshot(database), before);
  assert.equal(await page.evaluate(() => globalThis.epochAcceptanceSubmissions), 1);
  await page.evaluate(() => globalThis.epochAcceptanceRelease());
  await review.waitFor({ state: "hidden" });
  await page.waitForFunction(() => globalThis.epochAcceptanceReports.length === 1);
  await page.locator(".epoch-event-card").first().waitFor();
  await page.locator(".epoch-event-card").first().click();
  await openTools(page);
  await section(page, "Find possible connections to review");
  const exhaustive = await displayedReport(page);
  assert.equal(exhaustive.strategy, "exhaustive");
  assert.equal(exhaustive.totalPossiblePairs, 28);
  const snap = await workspace(page);
  assert.equal(snap.claims.length, 9);
  assert(snap.claims.some(c => c.status === "hypothesis"));
  assert(snap.claims.some(c => c.evidence.length && c.provenance === "source_asserted"));
  assert(snap.suggestions.every(s => s.relation === "associated_with" && s.state === "pending"));
  record("review-and-discovery", { exhaustive, claims: snap.claims.length, evidence: snap.stats.evidenceCount, importSubmissions: 1 });
  const preExport = readEpochNativeSnapshot(database);
  await page.evaluate(async () => {
    const { getPlatform } = await import("/src/lib/platform.ts");
    const files = (await getPlatform()).files;
    const original = files.saveTextFile;
    files.saveTextFile = async () => {
      files.saveTextFile = original;
      return { ok: false, error: { message: "Synthetic destination write failure" } };
    };
  });
  await page.locator(".epoch-toolbar-more > summary").click();
  await button(page, "Export JSON").click();
  await page.getByText("Synthetic destination write failure", { exact: true }).first().waitFor();
  assert.deepEqual(readEpochNativeSnapshot(database), preExport);
  // Exercise both candidate decisions using the actual Inspector.
  const choices = page.locator("button.epoch-suggestion");
  await page.evaluate(async () => {
    const { backend } = await import("/src/lib/backend.ts");
    const original = backend.discoverConnections;
    let first = true;
    backend.discoverConnections = async input => {
      if (first) {
        first = false;
        return globalThis.__TAURI_INTERNALS__.invoke("discover_connections", { input: { ...input, maxSuggestions: 0 } });
      }
      return original(input);
    };
  });
  const beforeFailure = readEpochNativeSnapshot(database);
  await button(page, "Discover suggestions").click();
  await page.getByText(/candidate limit must be between/).first().waitFor();
  assert.deepEqual(readEpochNativeSnapshot(database), beforeFailure);
  await page.getByLabel("Minimum similarity").fill("0.05");
  await button(page, "Discover suggestions").evaluate(el => { el.click(); el.click(); });
  await page.waitForFunction(() => globalThis.epochAcceptanceReports.length === 2);
  await choices.nth(1).waitFor();
  assert.equal(await page.evaluate(() => globalThis.epochAcceptanceReports.length), 2);
  await displayedReport(page);
  await choices.first().click();
  await page.getByLabel("Accept as relationship").selectOption("references");
  await page.getByText(/^Similarity [0-9]+\.[0-9]{2} \/ 1$/).waitFor();
  const confidence = page.getByRole("spinbutton", { name: "Claim confidence", exact: true });
  assert.equal(await confidence.inputValue(), "");
  assert(await button(page, "Accept as hypothesis").isDisabled());
  await confidence.fill("2");
  assert(await button(page, "Accept as hypothesis").isDisabled());
  await page.getByRole("alert").filter({hasText:"Enter a confidence"}).waitFor();
  await confidence.fill("0");
  await button(page, "Accept as hypothesis").click();
  await page.waitForFunction(async () => (await globalThis.__TAURI_INTERNALS__.invoke("get_workspace")).suggestions.some(s => s.state === "accepted"));
  await choices.first().click();
  await dismissCandidate(page);
  await page.waitForFunction(async () => (await globalThis.__TAURI_INTERNALS__.invoke("get_workspace")).suggestions.some(s => s.state === "dismissed"));
  const decisions = await workspace(page);
  assert(decisions.claims.some(c => c.metadata.acceptedFromSuggestion && c.confidence === 0 && c.relation === "references" && c.status === "hypothesis" && c.provenance === "user_asserted"));
  const decided = decisions.suggestions.filter(s => s.state !== "pending");
  const post = await invoke(page, "discover_connections", { input: { minScore: 0.35, maxSuggestions: 500 } });
  const after = await workspace(page);
  for (const remembered of decided) assert(!after.suggestions.some(s => s.state === "pending" &&
    [s.subjectId, s.objectId].sort().join("|") === [remembered.subjectId, remembered.objectId].sort().join("|")));
  assert.equal((await displayedReport(page)).totalPossiblePairs, 28);
  record("candidate-decisions", { decided, post });
  // Exercise native path/trail filters and persist a trail through the user interface.
  const edge = data.claims.find(c => c.status === "supported" && c.provenance === "source_asserted");
  const filter = { startNodeId: edge.subjectId, maxDepth: 2, minConfidence: edge.confidence,
    statuses: [edge.status], provenance: [edge.provenance], relationTypes: [edge.relation] };
  const portableFile = join(evidence, "reviewed-trail.epoch.json");
  writeFileSync(portableFile, JSON.stringify(await invoke(page, "export_dataset")), { flag: "wx" });
  const queryFile = (kind, start, ...options) => JSON.parse(execFileSync(process.execPath, [
    join(root, "tools", "nw-epoch.mjs"), "query", portableFile, kind, "--start", start, "--max-depth", "2",
    "--min-confidence", String(edge.confidence), "--status", edge.status, "--relation", edge.relation,
    "--provenance", edge.provenance, ...options, "--json",
  ], { encoding: "utf8" }));
  for (const direction of ["forward", "backward", "both"]) {
    const trail = await invoke(page, "get_trail", { query: { ...filter, startNodeId: direction === "backward" ? edge.objectId : edge.subjectId, direction } });
    assert(trail.claims.some(c => c.id === edge.id));
    const offline = queryFile("trail", trail.startNodeId, "--direction", direction);
    assert.deepEqual(trail.nodes.map(n => [n.node.id, n.depth]), offline.nodes.map(n => [n.node.id, n.depth]));
    assert.deepEqual(trail.claims.map(c => c.id).sort(), offline.claims.map(c => c.id).sort());
  }
  for (const strategy of ["shortest", "strongest"]) {
    const path = await invoke(page, "find_path", { query: { ...filter, endNodeId: edge.objectId, direction: "forward", strategy } });
    assert(path.found && path.claims.some(c => c.id === edge.id));
    const offline = queryFile("path", edge.subjectId, "--end", edge.objectId, "--direction", "forward", "--strategy", strategy);
    assert.equal(offline.found, path.found);
    assert.deepEqual(offline.claims.map(c => c.id), path.claims.map(c => c.id));
    assert(Math.abs(offline.pathConfidence - path.pathConfidence) < 1e-9);
  }
  await page.locator('[data-epoch-tab="timeline"]').click();
  const startTitle = data.nodes.find(n => n.id === edge.subjectId).title;
  await page.locator(".epoch-event-card").filter({ hasText: startTitle }).first().click();
  await openTools(page);
  await page.locator(".epoch-inspector").getByRole("button", { name: "Outgoing links", exact: true }).click();
  await button(page, "Save as timeline").click();
  const composer = page.getByRole("dialog", { name: "Create EPOCH content" });
  await composer.getByLabel("Timeline name").fill("Acceptance saved trail");
  await button(composer, "Create timeline").click();
  await composer.waitFor({ state: "hidden" });
  assert((await workspace(page)).timelines.some(t => t.title === "Acceptance saved trail" && t.nodeIds.length >= 2));
  record("saved-trail", { filter, strategies: ["shortest", "strongest"], directions: 3 });
  return { notes };
}

// Two independent authored histories use the same reviewed portable exchange as an operator.
// Each case counts native operations explicitly. UI gestures are measured by the UI journeys.
const exchangeJourneys = [
  {title:"Windward pilot handover", tag:"windward-pilot", start:"Recorder specification signed", end:"Pilot sign-off",
    first:"The change board adopted the sampling interval.", last:"Handover minutes cite the change board specification.",
    years:[2008,2010], relation:"references", status:"supported", citation:"Fictional Windward handover minutes, item 4"},
  {title:"Pine Street family collection", tag:"pine-family", start:"Violin repair receipt", end:"Undated recital postcard",
    first:"An instrument maker billed the family for fitting a bridge.", last:"One relative identified the player, another disputed the identification.",
    years:[1956,null], relation:"associated_with",status:"disputed",citation:"Synthetic family interview, two conflicting accounts"}
];
export async function exerciseExchangeHistories(page, {evidence}) {
  const records = [];
  for (const story of exchangeJourneys) {
    const started = performance.now();
    const calls = [];
    const command = async (name, args) => { calls.push(name); return invoke(page, name, args); };
    const data = normalizeEpochImport({title:story.title,events:[
      {title:story.start,year:story.years[0],description:story.first,tags:[story.tag]},
      {title:story.end,year:story.years[1],description:story.last,tags:[story.tag]}
    ]}, story.title);
    const review = await command("preview_import",{dataset:data});
    assert.deepEqual(review.conflicts,[]);
    await command("commit_import",{reviewId:review.reviewId});
    const [start,end]=data.nodes;
    const claim=await command("create_claim",{input:{subjectId:end.id,objectId:start.id,relation:story.relation,
      status:story.status,provenance:"user_asserted",confidence:0.5,summary:story.last,
      evidence:[{kind:"citation",label:story.citation,citation:story.citation,url:null,quote:null,sourceDate:null,confidence:0.5,metadata:{}}]}});
    const collection=await command("create_timeline",{input:{title:story.title+" collection",description:"Synthetic qualification history",
      nodeIds:[],timelineIds:[data.timelines[0].id],queryTags:[story.tag],featured:false}});
    const view=await command("get_timeline_view",{timelineId:collection.id});
    assert.equal(view.nodes.length,2);
    assert(view.memberships.every(m=>m.directTimelineIds.includes(data.timelines[0].id)&&m.matchedQueryTags.includes(story.tag)));
    const exported=await command("export_timeline_dataset",{timelineId:collection.id});
    assert.deepEqual(exported.claims.map(c=>[c.id,c.status,c.evidence[0].citation]),[[claim.id,story.status,story.citation]]);
    assert.equal(exported.nodes.find(n=>n.id===end.id).yearStart,story.years[1]);
    const repeat=await command("preview_import",{dataset:exported});
    assert.deepEqual(repeat.conflicts,[]);
    assert.equal(repeat.exactMatches.length,2);
    records.push({title:story.title,claim:claim.id,steps:calls,elapsedMs:performance.now()-started,scope:"native IPC",completed:true});
  }
  const started = performance.now();
  const producer = projectHistoryEvents();
  const dataset = normalizeEpochImport(producer, producer.title);
  const review = await invoke(page, "preview_import", {dataset});
  assert.deepEqual(review.conflicts, []);
  const received = await invoke(page, "commit_import", {reviewId:review.reviewId});
  assert.equal(received.nodesAdded, 3);
  assert.equal(received.claimsAdded, 0);
  const exported = await invoke(page, "export_timeline_dataset", {timelineId:dataset.timelines[0].id});
  assert.equal(exported.nodes.length, 3);
  for (const event of producer.events) {
    const node = exported.nodes.find(node => node.title === event.title);
    assert.equal(node?.description, event.description);
    assert.equal(node?.yearStart, event.year);
  }
  assert.equal(exported.claims.length, 0);
  writeFileSync(join(evidence,"git-producer.events.json"),JSON.stringify(producer,null,2),{flag:"wx"});
  writeFileSync(join(evidence,"git-consumer.epoch.json"),JSON.stringify(exported,null,2),{flag:"wx"});
  records.push({title:producer.title,scope:"Git log, reviewed Tauri IPC, portable timeline export",
    elapsedMs:performance.now()-started,steps:["git log","preview_import","commit_import","export_timeline_dataset"],completed:true});
  writeFileSync(join(evidence,"exchange-journeys.json"),JSON.stringify(records,null,2),{flag:"wx"});
  return records;
}

export async function verifyWorkflowRestart(page) {
  const snap = await workspace(page);
  assert(snap.timelines.some(t => t.title === "Acceptance saved trail"));
  assert(snap.suggestions.some(s => s.state === "accepted"));
  assert(snap.suggestions.some(s => s.state === "dismissed"));
  for (const story of exchangeJourneys) {
    const claim=snap.claims.find(c=>c.evidence.some(e=>e.citation===story.citation));
    assert(claim && claim.status===story.status && claim.provenance==="user_asserted");
    assert(snap.timelines.some(t=>t.title===story.title+" collection"));
  }
  assert(snap.timelines.some(t => t.title === "Estuary instrument project history"));
  return { stats: snap.stats, retainedTrail: true, retainedDecisions: true, retainedResearchHistories:2, producerHistoryRetained: snap.timelines.some(t => t.title === "Estuary instrument project history") };
}

// The timing fixture deliberately uses generic names and descriptions. Exercise
// paging with explicit shared references only after recording the timed scan.
async function seedScaleReviewPairs(page) {
  const snapshot = await workspace(page);
  const key = (a, b) => JSON.stringify([a, b].sort());
  const excluded = new Set([...snapshot.claims, ...snapshot.suggestions]
    .map(row => key(row.subjectId, row.objectId)));
  const nodes = [...snapshot.nodes].sort((a, b) => a.id.localeCompare(b.id));
  const half = Math.floor(nodes.length / 2);
  let seeded = 0;
  for (let i = 0; i < half && seeded < 32; i++) {
    const a = nodes[i], b = nodes[i + half];
    if (excluded.has(key(a.id, b.id))) continue;
    const reference = "ReviewCard" + String(seeded + 1).padStart(3, "0");
    for (const node of [a, b]) {
      const { kind, title, yearStart, yearEnd, dateStart, dateEnd, temporalPrecision,
        temporalCertainty, aliases, tags } = node;
      await invoke(page, "update_node", { nodeId: node.id, input: {
        kind, title, yearStart, yearEnd, dateStart, dateEnd, temporalPrecision,
        temporalCertainty, aliases, tags, description: node.description + " Cites field record " + reference + ".",
      } });
    }
    seeded++;
  }
  assert.equal(seeded, 32, "Synthetic workspace needs 32 independent review pairs");
  return seeded;
}

export async function exerciseScale(page, { size, root, fixture, openFixture, evidence, memory }) {
  const name = join(evidence, "fixture-" + size + ".epoch.json");
  execFileSync(process.execPath, [join(root, "tools", "nw-epoch.mjs"), "generate-fixture",
    "--out", name, "--nodes", String(size), "--claims", String(size * 2), "--timelines", "20", "--seed", "42"]);
  writeFileSync(fixture, readFileSync(name));
  const timer = performance.now();
  await openFixture(page);
  const review = reviewDialog(page);
  await review.waitFor({ timeout: 180000 });
  const previewMs = performance.now() - timer;
  const start = performance.now();
  await button(review, "Import into EPOCH").click();
  await review.waitFor({ state: "hidden", timeout: 180000 });
  await page.locator(".epoch-event-card").first().waitFor({ timeout: 180000 });
  const commitAndChronologyMs = performance.now() - start;
  const graphStart = performance.now();
  await openTools(page);
  await section(page, "Find possible connections to review");
  const graphAndToolsMs = performance.now() - graphStart;
  const pages = page.getByRole("group", { name: "Graph pages" });
  assert.equal(await page.locator(".epoch-node").count(), 120);
  await button(pages, "Next entries").click();
  await pages.getByText(/121–240 of/).waitFor();
  await button(pages, "Previous entries").click();
  await pages.getByText(/1–120 of/).waitFor();
  await watchDiscovery(page);
  await page.getByLabel("Maximum suggestions").fill("50");
  await startFrameMeasurement(page);
  const scanStart = performance.now();
  await button(page, "Discover suggestions").click({ timeout: 120000 });
  const report = await displayedReport(page);
  const scanAndRenderMs = performance.now() - scanStart;
  const renderingDuringDiscovery = await page.evaluate(() => globalThis.epochFinishFrames());
  assert.equal(report.strategy, "indexed");
  assert.equal(report.totalPossiblePairs, size * (size - 1) / 2);
  const session = await page.context().newCDPSession(page);
  await session.send("Performance.enable");
  const { metrics } = await session.send("Performance.getMetrics");
  await session.detach();
  const heapBytes = metrics.find(m => m.name === "JSHeapUsedSize")?.value;
  const frameMs = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(t =>
    requestAnimationFrame(u => resolve(u - t)))));
  const processMemory = memory();
  let reviewFixturePairs = 0;
  if (size === 1000) {
    const pager = page.getByRole("group", { name: "Suggestion pages" });
    if (!(await pager.isVisible())) {
      reviewFixturePairs = await seedScaleReviewPairs(page);
      const reports = await page.evaluate(() => globalThis.epochAcceptanceReports.length);
      await page.getByLabel("Minimum similarity").fill("0.35");
      await button(page, "Discover suggestions").click();
      await page.waitForFunction(n => globalThis.epochAcceptanceReports.length > n, reports);
    }
    await pager.waitFor();
    const first=await page.locator("button.epoch-suggestion").first().innerText();
    await button(pager,"Next suggestions").click();
    assert.notEqual(await page.locator("button.epoch-suggestion").first().innerText(),first);
    await button(pager,"Previous suggestions").click();
    assert.equal(await page.locator("button.epoch-suggestion").first().innerText(),first);
    await saveIndexedTrail(page);
  }
  return { renderingDuringDiscovery, processMemory, reviewFixturePairs, size, inputClaims: size * 2, previewMs, commitAndChronologyMs, graphAndToolsMs, scanAndRenderMs, report, heapBytes, frameMs };
}

export async function exerciseFileIntegrity(page, { fixture, openFixture, profile, root, evidence }) {
  const db = join(profile, "epoch.sqlite3");
  const snapshot = () => readEpochNativeSnapshot(db);
  const template = JSON.parse(readFileSync(join(root, "examples", "zero-origins-competing-trails.epoch.json"), "utf8"));
  const outcomes = [];
  const prepare = async data => {
    const dismiss = page.locator(".epoch-notice").getByRole("button", { name: "Dismiss" });
    if (await dismiss.isVisible()) await dismiss.click();
    writeFileSync(fixture, typeof data === "string" ? data : JSON.stringify(data));
    await openFixture(page);
  };
  const importDocument = async data => {
    await prepare(data);
    const review = reviewDialog(page);
    await review.waitFor();
    await button(review, "Import into EPOCH").click();
    await review.waitFor({ state: "hidden" });
    await page.locator(".epoch-notice").getByText(/Import complete/).waitFor();
  };
  for (const [name, mutate] of Object.entries({
    malformed: () => "{", schema: d => ({ ...d, schema: "foreign" }),
    version: d => ({ ...d, version: 99 }),
    type: d => {d.nodes[0].tags = 7; return d;},
    required: d => {delete d.nodes[0].title; return d;},
    reference: d => {d.claims[0].objectId = "absent"; return d;},
    cycle: d => {d.timelines[0].timelineIds.push(d.timelines[0].id); return d;},
    duplicate: d => {d.nodes.push(d.nodes[0]); return d;},
  })) {
    const before = snapshot();
    await prepare(mutate(structuredClone(template)));
    const review = reviewDialog(page);
    await review.or(page.locator(".epoch-notice")).first().waitFor();
    let message;
    if (await review.isVisible()) {
      assert(await button(review,"Import unavailable").isDisabled());
      message = await review.locator(".epoch-import-conflicts").innerText();
      await button(review,"Cancel").click();
      await review.waitFor({ state: "hidden" });
    } else {
      message = await page.locator(".epoch-notice").innerText();
      assert.match(message, /Import preview failed/i);
    }
    assert.deepEqual(snapshot(),before);
    outcomes.push({ name, message });
  }
  const original = { ...template.nodes[0], id: "old", title: "Record", kind: "person", aliases: [], tags: [], description: "", metadata: { wikidata: "synthetic-17" } };
  const doc = nodes => ({ ...template, title: "Archive inventory", nodes, claims: [], timelines: [] });
  await importDocument(doc([original]));
  const before = snapshot();
  await prepare(doc([{ ...original, id: "wrong", kind: "organization" }]));
  const review = reviewDialog(page);
  await review.getByText(/canonical identifier.*different kind/).first().waitFor();
  assert(await button(review,"Import unavailable").isDisabled());
  await button(review,"Cancel").click(); await review.waitFor({state:"hidden"});
  assert.deepEqual(snapshot(),before);
  await prepare(doc([{...original,id:"name-only",metadata:{}}]));
  await review.getByText(/Potential duplicate identity/).first().waitFor();
  await button(review,"Import into EPOCH").click(); await review.waitFor({state:"hidden"});
  const ambiguous = await workspace(page);
  assert.equal(ambiguous.nodes.length,2); assert.equal(ambiguous.claims.length,0);
  assert(ambiguous.suggestions.some(s=>s.state==="pending" && s.relation==="associated_with"));
  await prepare(doc([{...original,id:"corroborated",title:"Provenanced alternate name"}]));
  await review.getByText(/Shared canonical identifier/).first().waitFor();
  // Introduce a real concurrent native mutation while the displayed review is open.
  await invoke(page,"create_node",{input:{kind:"event",title:"Concurrent edit",description:"",yearStart:1912,yearEnd:null,aliases:[],tags:[]}});
  const afterEdit=snapshot();
  await button(review,"Import into EPOCH").click();
  await review.getByRole("alert").filter({hasText:/workspace changed/}).waitFor();
  assert.deepEqual(snapshot(),afterEdit);
  await button(review,"Cancel").click(); await review.waitFor({state:"hidden"});
  await importDocument(doc([{...original,id:"corroborated",title:"Provenanced alternate name"}]));
  const final=await workspace(page);
  assert.equal(final.nodes.length,3);assert(!final.nodes.some(n=>n.id==="corroborated"));
  assert(final.nodes.some(n=>n.id==="old"));assert.equal(final.claims.length,0);
  const result={outcomes,kindConflictBlocked:true,nameOnlyPending:true,corroboratedMerged:true,changedReviewRenewed:true};
  writeFileSync(join(evidence,"file-integrity.json"),JSON.stringify(result,null,2),{flag:"wx"});
  return result;
}

export async function exerciseResearch(page, {root, profile, evidence, fixture, openFixture, saveResearchFiles}) {
  const started = performance.now();
  const inputsBefore = await page.evaluate(() => ({ ...globalThis.epochAcceptanceInputs }));
  const research = JSON.parse(readFileSync(join(root, "examples/north-quay-recorder.epoch.json"), "utf8"));
  writeFileSync(fixture, JSON.stringify(research));
  await openFixture(page);
  const review = reviewDialog(page);
  await review.waitFor();
  await button(review, "Import into EPOCH").click();
  await review.waitFor({state:"hidden"});
  await page.locator('[data-epoch-tab="timeline"]').click();
  const collection = page.getByRole("button", {name: /^Quay research collection/});
  assert.match(await collection.innerText(), /0 direct entries/);
  await collection.click();
  await page.waitForFunction(() => document.querySelectorAll(".epoch-event-card").length === 7);
  const chronology = page.locator(".epoch-event-card");
  assert.equal(await chronology.count(), 7);
  await chronology.filter({hasText: "Slit aperture trial"}).click();
  await openTools(page);
  const card = page.locator(".epoch-claim-card").filter({hasText: "identifies the slit mechanism"});
  await card.locator("summary").filter({hasText: "Supporting evidence"}).click();
  await button(card, "Edit evidence").click();
  const editor = page.getByRole("dialog", {name: "Edit evidence"});
  await editor.getByLabel("Citation").fill("Acceptance sheet C, item 3, signed workshop copy");
  await button(editor, "Save evidence").click();
  await editor.waitFor({state: "hidden"});
  await section(page, "Compare or combine timelines");
  await page.getByLabel("First timeline").selectOption("gauge-mechanics");
  await page.getByLabel("Second timeline").selectOption("gauge-optics");
  await button(page, "Compare / combine").click();
  const comparison = page.getByRole("dialog", {name: "Timeline comparison"});
  await comparison.waitFor();
  const comparisonText = await comparison.innerText();
  assert(comparisonText.includes("Float and clockwork") && comparisonText.includes("Optical interpretations"));
  await button(comparison, "Close comparison").click();
  await section(page, "Find a path between entries");
  await page.getByLabel("Destination").selectOption("gauge-film");
  await page.getByLabel("Prefer").selectOption("strongest");
  await button(page, "Find path").click();
  await page.getByText(/Strongest path to Photographic tide recorder/).first().waitFor();
  const answer = await invoke(page, "find_path", {query:{startNodeId:"gauge-slit",endNodeId:"gauge-film",
    direction:"forward",relationTypes:["enabled"],statuses:["supported"],provenance:["source_asserted"],minConfidence:0.8,maxDepth:3,strategy:"strongest"}});
  assert.equal(answer.claims[0].id, "gauge-c2");
  assert(answer.claims[0].evidence[0].citation.endsWith("signed workshop copy"));
  await section(page, "Find possible connections to review");
  await button(page, "Discover suggestions").click();
  const suggestion = page.locator(".epoch-suggestion").first();
  await suggestion.waitFor();
  const beforeReview = await workspace(page);
  assert.equal(beforeReview.claims.length, 5);
  assert(beforeReview.suggestions.every(s => s.state === "pending" && s.relation === "associated_with"));
  await suggestion.click();
  await dismissCandidate(page);
  await page.waitForFunction(async () => (await globalThis.__TAURI_INTERNALS__.invoke("get_workspace")).suggestions.some(s => s.state === "dismissed"));
  const snapshot = readEpochNativeSnapshot(join(profile, "epoch.sqlite3"));
  const {exportedPath, backupPath} = await saveResearchFiles(page);
  assert.deepEqual(readEpochNativeSnapshot(backupPath), snapshot);
  const exported = JSON.parse(readFileSync(exportedPath, "utf8"));
  assert.equal(exported.claims.length, 5);
  assert(exported.claims.some(c => c.id === "gauge-c4" && c.status === "hypothesis"));
  const inputsAfter = await page.evaluate(() => globalThis.epochAcceptanceInputs);
  const metrics = Object.fromEntries(Object.keys(inputsAfter).map(k => [k, inputsAfter[k] - inputsBefore[k]]));
  writeFileSync(join(evidence,"research-export.epoch.json"),JSON.stringify(exported,null,2),{flag:"wx"});
  const result = { question: research.description, backupPath, exportedPath, dismissed: true, elapsedMs: Math.round(performance.now()-started),
    interactions:metrics, chronologicalEntries:7, comparison:comparisonText, supportedClaim:answer.claims[0],
    disputedInterpretation:"gauge-c4 retained as hypothesis", exportIncludesLocalReviewDecisions:false };
  writeFileSync(join(evidence,"research-journey.json"),JSON.stringify(result,null,2),{flag:"wx"});
  return result;
}

async function startFrameMeasurement(page) {
  await page.evaluate(() => {
    let last = performance.now();
    const samples = [];
    const tick = now => { samples.push(now - last); last = now; id = requestAnimationFrame(tick); };
    let id = requestAnimationFrame(tick);
    globalThis.epochFinishFrames = () => {
      cancelAnimationFrame(id);
      samples.sort((a,b) => a-b);
      return { frames: samples.length, p95Ms: samples[Math.floor(samples.length * .95)] ?? null,
        longestGapMs: samples.at(-1) ?? null, over50Ms: samples.filter(n => n > 50).length };
    };
  });
}

export async function verifyScaleRestart(page) {
  const restored = await workspace(page);
  assert.equal(restored.nodes.length,1000);
  assert(restored.suggestions.some(s=>s.state==="accepted"));
  assert(restored.timelines.some(t=>t.title==="Indexed research trail" && t.nodeIds.length>=2));
  return { stats: restored.stats, savedTrailAndDecisionRetained: true };
}

async function saveIndexedTrail(page) {
  const first = page.locator("button.epoch-suggestion").first();
  await first.click();
  await page.getByLabel("Accept as relationship").selectOption("references");
  await page.getByRole("spinbutton", {name:"Claim confidence", exact:true}).fill("0.6");
  await button(page,"Accept as hypothesis").click();
  await page.waitForFunction(async () => (await globalThis.__TAURI_INTERNALS__.invoke("get_workspace")).suggestions.some(s=>s.state==="accepted"));
  const snap = await workspace(page);
  const edge = snap.claims.find(c=>c.confidence>=0.6 && c.status!=="rejected");
  const title = snap.nodes.find(n=>n.id===edge.subjectId).title;
  const field = page.getByPlaceholder(/Search entries/);
  await field.fill(title);
  await page.locator("button.epoch-search-result").filter({hasText:title}).first().click();
  await field.fill("");
  await button(page.locator(".epoch-inspector"),"Outgoing links").click();
  await button(page,"Save as timeline").click();
  const form=page.getByRole("dialog",{name:"Create EPOCH content"});
  await form.getByLabel("Timeline name").fill("Indexed research trail");

  const search = form.getByLabel("Find timeline entries");
  const far = snap.nodes.at(-1);
  assert(snap.nodes.indexOf(far) > 300);
  await button(form, "Next entries").click();
  await form.getByRole("status").filter({hasText: "101–200"}).waitFor();
  await search.fill(far.id);
  const entry = form.getByRole("checkbox", { name: far.title, exact: true });
  if (!await entry.isChecked()) {
    await entry.focus();
    await entry.press("Space");
  }
  assert(await entry.isChecked());

  await button(form,"Create timeline").click(); await form.waitFor({state:"hidden"});
  const result=await workspace(page);
  const saved = result.timelines.find(t => t.title === "Indexed research trail");
  assert(saved.nodeIds.length >= 2 && saved.nodeIds.includes(far.id));
  await button(page, "Edit timeline").first().click();
  const edit = page.getByRole("dialog", { name: "Edit timeline" });
  await edit.getByLabel("Find timeline entries").fill(far.id);
  assert(await edit.getByRole("checkbox", { name: far.title, exact: true }).isChecked());
  const next = snap.nodes.slice(301).find(node => !saved.nodeIds.includes(node.id));
  assert(next);
  await edit.getByLabel("Find timeline entries").fill(next.id);
  const editChoice = edit.getByRole("checkbox", { name: next.title, exact: true });
  await edit.getByText(next.title, { exact: true }).click();
  assert(await editChoice.isChecked());
  await button(edit, "Save timeline").click();
  await edit.waitFor({state:"hidden"});
  const updated = (await workspace(page)).timelines.find(t => t.id === saved.id);
  assert.deepEqual(new Set(updated.nodeIds), new Set([...saved.nodeIds, next.id]));
}
