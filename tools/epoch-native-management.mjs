import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });
const state = page => page.evaluate(() => globalThis.__TAURI_INTERNALS__.invoke("get_workspace"));
const editorName = "Create EPOCH content";

async function tools(page) {
  await page.locator('[data-epoch-tab="graph"]').click();
  const toggle = button(page, "More tools");
  if (await toggle.isVisible()) await toggle.click();
}

async function item(page, title) {
  await page.locator('[data-epoch-tab="timeline"]').click();
  await button(page, "All entries").click();
  await page.locator(".epoch-event-card").filter({ hasText: title }).first().click();
  await tools(page);
}

async function createEvent(page, title, year) {
  await button(page, "Add event").click();
  const form = dialog(page, editorName);
  assert(await form.evaluate(el => el.contains(document.activeElement)));
  await page.keyboard.press("Tab");
  assert(await form.evaluate(el => el.contains(document.activeElement)));
  await form.getByLabel("What happened?").fill(title);
  await form.getByLabel("Year (optional)").fill(String(year));
  await button(form, "Save event").click();
  await form.waitFor({ state: "hidden" });
  const node = (await state(page)).nodes.find(n => n.title === title);
  assert(node);
  return node;
}

async function confirmAction(page, control, text, accept) {
  await control.click();
  const prompt = dialog(page, "Confirm change");
  await prompt.waitFor();
  assert.match(await prompt.innerText(), text);
  assert(await button(prompt, "Cancel").evaluate(el => el === document.activeElement));
  const decision = accept ? prompt.getByRole("button").last() : button(prompt, "Cancel");
  await decision.click();
  await prompt.waitFor({ state: "hidden" });
}

async function checkbox(form, name) {
  const element = form.getByRole("checkbox", { name, exact: true });
  await element.focus();
  await element.press("Space");
  assert(await element.isChecked());
}

async function makeTimeline(page, name, entries) {
  await page.locator('[data-epoch-tab="timeline"]').click();
  await button(page, "+ New timeline").click();
  const form = dialog(page, editorName);
  await form.getByLabel("Timeline name").fill(name);
  const direct = form.locator(".epoch-check-list").first();
  for (const selected of await direct.getByRole("checkbox", { checked: true }).all()) {
    await selected.press("Space");
  }
  for (const entry of entries) await checkbox(direct, entry);
  await button(form, "Create timeline").click();
  await form.waitFor({ state: "hidden" });
  return (await state(page)).timelines.find(t => t.title === name);
}

async function compare(page, left, right, action, name) {
  await tools(page);
  const heading = page.locator("summary").filter({ hasText: /^Compare or combine timelines$/ });
  const group = heading.locator("..");
  if (!await group.evaluate(el => el.open)) await heading.click();
  await group.getByLabel("First timeline").selectOption(left);
  await group.getByLabel("Second timeline").selectOption(right);
  await button(group, "Compare / combine").click();
  const comparison = dialog(page, "Timeline comparison");
  await button(comparison, action).click();
  const form = dialog(page, editorName);
  await form.getByLabel("Timeline name").fill(name);
  await button(form, "Create timeline").click();
  await form.waitFor({ state: "hidden" });
  return (await state(page)).timelines.find(t => t.title === name);
}

export async function exerciseManagement(page, { evidence, resize }) {
  const steps = [];
  const checkpoint = (name, details) => {
    steps.push(name);
    writeFileSync(join(evidence, "management-" + name + ".json"), JSON.stringify(details, null, 2), { flag: "wx" });
  };
  const primary = await createEvent(page, "Register entry", 1911);
  const duplicate = await createEvent(page, "Transcribed record", 1912);
  const other = await createEvent(page, "Publication", 1913);
  await item(page, duplicate.title);
  await button(page.locator(".epoch-inspector"), "Edit").click();
  const edit = dialog(page, "Edit node");
  await edit.getByLabel("Description").fill("A competing reading of the register.");
  await button(edit, "Save node").click();
  await edit.waitFor({ state: "hidden" });
  assert.equal((await state(page)).nodes.find(n => n.id === duplicate.id).description, "A competing reading of the register.");
  const sizes = [];
  for (const width of [980, 1440, 1540]) {
    resize(width, 900);
    await page.waitForFunction(w => Math.abs(window.innerWidth - w) < 32, width);
    const measured = await page.evaluate(() => {
      const panel = document.querySelector(".epoch-inspector").getBoundingClientRect();
      return { width: innerWidth, overflow: document.documentElement.scrollWidth - innerWidth, inspectorLeft: panel.left, inspectorRight: panel.right, theme: document.documentElement.dataset.theme };
    });
    assert(measured.overflow <= 2 && measured.inspectorLeft >= 0 && measured.inspectorRight <= measured.width + 2);
    sizes.push(measured);
  }
  const zoom = page.getByRole("group", { name: "Graph zoom" });
  await button(zoom,"150%").click();
  assert.equal(await button(zoom,"150%").getAttribute("aria-pressed"),"true");
  await button(zoom,"Fit").click();
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reducedMotion = await page.locator(".epoch-node circle").first().evaluate(el => getComputedStyle(el).transitionDuration);
  // Shared UI tokens may retain a sub-millisecond duration for transition events.
  assert(reducedMotion.endsWith("s") && Number.parseFloat(reducedMotion) * 1000 <= 0.1,
    "Reduced-motion graph transition exceeded a tenth of a millisecond: " + reducedMotion);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const cdp = await page.context().newCDPSession(page);
  const accessibility = await cdp.send("Accessibility.getFullAXTree");
  await cdp.detach();
  const buttons = accessibility.nodes.filter(n => !n.ignored && n.role?.value === "button");
  assert(buttons.length > 3 && buttons.every(n => String(n.name?.value ?? "").trim()));
  checkpoint("entries-and-layout", { primary: primary.id, duplicate: duplicate.id, other: other.id, sizes, reducedMotion, namedButtons: buttons.length });
  await button(page,"Add event").click();
  let form = dialog(page, editorName);
  await form.getByRole("button",{ name: /More ways to create/ }).click();
  await button(form,"Relationship").click();
  await form.getByLabel("From",{exact:true}).selectOption(duplicate.id);
  await form.getByLabel("To",{exact:true}).selectOption(other.id);
  await form.getByLabel("Relationship",{exact:true}).selectOption("references");
  await form.getByLabel("Claim summary").fill("A tentative documentary link.");
  await button(form,"Save relationship").click();
  await form.waitFor({ state:"hidden" });
  await item(page,duplicate.title);
  let card=page.locator(".epoch-claim-card").filter({hasText:"A tentative documentary link."});
  await button(card,"Edit claim").click();
  form=dialog(page,"Edit claim");
  await form.getByLabel("Claim summary").fill("A disputed documentary link.");
  await form.getByLabel("Status").selectOption("disputed");
  await button(form,"Save claim").click(); await form.waitFor({state:"hidden"});
  card=page.locator(".epoch-claim-card").filter({hasText:"A disputed documentary link."});
  await button(card,"Add evidence").click();
  form=dialog(page,"Add evidence");
  await form.getByRole("textbox",{name:/^Label/}).fill("Register folio");
  await button(form,"Add evidence").click(); await form.waitFor({state:"hidden"});
  await card.locator("summary").filter({hasText:"Supporting evidence"}).click();
  await button(card,"Edit evidence").click();
  form=dialog(page,"Edit evidence"); await form.getByLabel("Citation").fill("Synthetic folio 17.");
  await button(form,"Save evidence").click(); await form.waitFor({state:"hidden"});
  const claim=(await state(page)).claims.find(c=>c.summary==="A disputed documentary link.");
  assert(claim.status==="disputed" && claim.evidence[0].citation==="Synthetic folio 17.");
  if (!await button(card,"Remove").isVisible()) await card.locator("summary").filter({hasText:"Supporting evidence"}).click();
  await confirmAction(page,button(card,"Remove"),/Remove this evidence/,false);
  assert.equal((await state(page)).claims.find(c=>c.id===claim.id).evidence.length,1);
  await confirmAction(page,button(card,"Remove"),/Remove this evidence/,true);
  await card.getByText(/0 evidence items/).waitFor();
  checkpoint("claims-and-evidence",{ claimId:claim.id, evidenceId:claim.evidence[0].id, cancelledRemovalPreserved:true });
  const left=await makeTimeline(page,"Source register",[duplicate.title,other.title]);
  const right=await makeTimeline(page,"Printed account",[primary.title,other.title]);
  const live=await compare(page,left.id,right.id,"Create live composite","Combined editions");
  assert.deepEqual(new Set(live.timelineIds),new Set([left.id,right.id]));
  const cross=await compare(page,left.id,right.id,"Save intersection","Shared entry");
  assert.deepEqual(cross.nodeIds,[other.id]);
  const diff=await compare(page,left.id,right.id,"Save left difference","Manuscript only");
  assert.deepEqual(diff.nodeIds,[duplicate.id]);
  await button(page,"Edit timeline").first().click();
  form=dialog(page,"Edit timeline");await form.getByRole("textbox",{name:/^Title/}).fill("Revised manuscript selection");
  await button(form,"Save timeline").click(); await form.waitFor({state:"hidden"});
  await tools(page);
  const summary=page.locator("summary").filter({hasText:"Compare or combine timelines"});
  if (!await summary.evaluate(el=>el.closest("details").open)) await summary.click();
  await button(page,"Timeline Atlas").click();
  const atlas=dialog(page,"Timeline Atlas");
  await atlas.getByRole("button").filter({hasText:"Combined editions"}).first().click();
  await button(atlas,"Open timeline").click();
  await atlas.waitFor({state:"hidden"});
  checkpoint("compositions",{live:live.id,intersection:cross.id,difference:diff.id});
  await item(page,primary.title);
  await button(page.locator(".epoch-inspector"),"Merge identities…").click();
  form=dialog(page,"Merge duplicate nodes");
  await form.getByLabel("Merge duplicate into primary").selectOption(duplicate.id);
  await button(form,"Confirm identity merge").click();
  await form.waitFor({state:"hidden"});
  const merged=await state(page);
  assert(!merged.nodes.some(n=>n.id===duplicate.id));
  assert(merged.nodes.find(n=>n.id===primary.id).metadata.mergeHistory.some(h=>h.nodeId===duplicate.id));
  assert.equal(merged.claims.find(c=>c.id===claim.id).subjectId,primary.id);
  assert(merged.timelines.find(t=>t.id===left.id).nodeIds.includes(primary.id));
  checkpoint("explicit-merge",{primary:primary.id,merged:duplicate.id,remappedClaim:claim.id});
  await item(page,primary.title);
  card=page.locator(".epoch-claim-card").filter({hasText:"A disputed documentary link."});
  await confirmAction(page,button(card,"Delete claim"),/Delete this claim/,true);
  await card.waitFor({state:"hidden"});
  await button(page,"All entries").click();
  await page.locator(".epoch-rail-item").filter({hasText:"Revised manuscript selection"}).first().click();
  await confirmAction(page,button(page.locator(".epoch-timeline-entry__actions"),"Delete").first(),/Delete this timeline/,true);
  await page.getByText("Timeline deleted.",{exact:true}).waitFor();
  await item(page,primary.title);
  await page.locator(".epoch-entry-danger summary").click();
  await confirmAction(page,button(page,"Delete entry"),/Delete this node/,true);
  await page.getByText("Node deleted.",{exact:true}).waitFor();
  const after=await state(page);
  assert(!after.nodes.some(n=>n.id===primary.id) && after.nodes.some(n=>n.id===other.id));
  assert(!after.claims.some(c=>c.id===claim.id));
  assert(!after.timelines.some(t=>t.id===diff.id || t.nodeIds.includes(primary.id)));
  assert.deepEqual(after.timelines.find(t=>t.id===cross.id).nodeIds,[other.id]);
  checkpoint("dependent-removal",{remaining:after.stats, survivingTimeline:cross.id});
  return {steps};
}

export async function verifyManagementRestart(page) {
  const after=await state(page);
  assert.deepEqual(after.nodes.map(n=>n.title),["Publication"]);
  assert.equal(after.claims.length,0);
  assert(after.timelines.some(t=>t.title==="Combined editions" && t.timelineIds.length===2));
  return {stats:after.stats, survivedRestart:true};
}
