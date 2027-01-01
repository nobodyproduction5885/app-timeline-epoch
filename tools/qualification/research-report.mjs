import { escape } from "./review-report.mjs";

const pct = (n) => n === null ? "\u2014" : (n * 100).toFixed(1) + "%";
const score = (n) => n === null ? "\u2014" : n.toFixed(3);

function comparison({ size, budget, micro: m, targetMet, slots, hitsPerSlot }) {
  return `<tr><th>${size} / ${budget}</th><td>${m.tp} / ${m.positives}</td>
    <td>${m.tp} / ${slots} (${pct(hitsPerSlot)})</td><td>${pct(m.recall)}</td><td>${m.tp} / ${m.tp + m.fp} \u00b7 ${pct(m.precision)}</td>
    <td>${m.unjudged} / ${m.reviews}</td>
    <td>${pct(m.precisionLowerBound)} \u2013 ${pct(m.precisionUpperBound)}</td>
    <td>${targetMet === null ? "Descriptive" : targetMet ? "Met" : "Missed"}</td></tr>`;
}

function panel(run, nodes) {
  const m = run.byBudget[12];
  const titles = (pair) => pair.map((id) => {
    const node = nodes.get(id);
    return node ? escape(node.title) + " (" + (node.yearStart ?? "undated") + ")" : escape(id);
  }).join(" \u2194 ");
  const context = (pair) => pair.map((id) => nodes.get(id)?.description).filter(Boolean).map(escape).join(" / ");
  const rows = run.review.map((row) => `<li>
    <b class="${row.judgment === "hit" ? "hit" : row.judgment === "unjudged" ? "" : "miss"}">${row.judgment}</b>
    \u00b7 ${score(row.score)} \u00b7 ${titles(row.pair)}
    <p>${escape(row.reason)}</p><small>${context(row.pair)}</small></li>`).join("");
  const leads = run.leads.map((r) => `<li><b class="${r.outcome === "found" ? "hit" : "miss"}">
    ${r.rank ? "#" + r.rank + " " : ""}${r.outcome}</b> \u00b7 ${score(r.score)} \u00b7 ${titles(r.pair)}
    ${r.previous ? `<p>Previously ${escape(r.previous.outcome)} ${r.previous.rank ? "#" + r.previous.rank : ""} · ${score(r.previous.score)}</p>` : ""}
    <p>${escape(r.rationale)}</p><small>${escape(r.reason || (r.score === null ? "No candidate generated" : "No matching signals"))}</small></li>`).join("");
  return `<details><summary>${run.size} records \u00b7 ${run.strategy} \u00b7 ${m.tp}/${m.positives} leads found \u00b7 ${m.fp} false positives \u00b7 ${m.unjudged} unjudged</summary>
    <p><a href="${run.id}-${run.size}.epoch.json">Open dataset</a> \u00b7 ${run.generated} pairs generated \u00b7 ${run.excluded} suppressed \u00b7 ${run.eligible} at or above 0.35</p>
    <h4>Review queue at 12</h4><ol>${rows || "<li>No qualifying suggestions</li>"}</ol>
    <h4>All expected leads</h4><ul>${leads}</ul></details>`;
}

function changes(baseline, totals) {
  if (!baseline) return "";
  const rows = totals.map(({ size, budget, micro }) => {
    const prior = baseline.totals.find((row) => row.size === size && row.budget === budget).micro;
    return `<tr><th>${size} / ${budget}</th><td>${prior.tp} &rarr; ${micro.tp}</td>
      <td>${prior.fp} &rarr; ${micro.fp}</td><td>${prior.unjudged} &rarr; ${micro.unjudged}</td>
      <td>${pct(prior.recall)} &rarr; ${pct(micro.recall)}</td>
      <td>${pct(prior.precision)} &rarr; ${pct(micro.precision)}</td></tr>`;
  });
  const transitions = baseline.transitions.filter((row) => row.size === 513).map(({ from, to, count }) =>
    `<tr><th>${escape(from)}</th><td>${escape(to)}</td><td>${count}</td></tr>`);
  return `<h2>Before and after</h2>
    <p>The input files, seed, labels, score floor and queue limits match the saved baseline. Each row shows the baseline first.</p>
    <div tabindex="0" role="region" aria-label="Baseline comparison"><table><thead><tr>
    <th>Nodes / limit</th><th>Hits</th><th>False positives</th><th>Unjudged</th><th>Recall</th><th>Judged precision</th>
    </tr></thead><tbody>${rows.join("")}</tbody></table></div>
    <h3>Where the indexed leads went at twelve</h3>
    <p>Each known pair appears once. Open an archive below to check its previous score, current rank and reasons.</p>
    <table><thead><tr><th>Before</th><th>After</th><th>Pairs</th></tr></thead><tbody>${transitions.join("")}</tbody></table>`;
}

export function researchPage({ totals, runs, seed, baseline, protocol }, archives) {
  const indexed = totals.find((r) => r.size === 513 && r.budget === 12);
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>EPOCH \u00b7 Research review</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f7f5ef;color:#18333b;font:16px/1.55 system-ui}
main{max-width:1100px;margin:auto;padding:4vw}header{border-bottom:2px solid;padding-bottom:1em;letter-spacing:.09em}
h1,h2{font:2rem/1.12 Georgia,serif}h1{font-size:clamp(2.2rem,5vw,4rem);margin:.65em 0 .2em}
h2{margin:1.5em 0 .45em}h3{font-size:1.12rem}a,.hit{color:#006457}.miss{color:#97350a}
div{overflow:auto}table{width:100%;background:white;border-collapse:collapse;white-space:nowrap;font-variant-numeric:tabular-nums}
td,th{padding:.75em;text-align:left;border-bottom:1px solid #c5d1cc}thead{background:#173c44;color:white}
section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:1em}
blockquote{border-top:3px solid #147063;margin:0;background:white;padding:1.2em;font:1.2rem/1.4 Georgia,serif}
cite{display:block;margin-top:1em;font:600 .9rem system-ui}details{margin:.8em 0;border-bottom:1px solid #c5d1cc}
summary{cursor:pointer;font-weight:650;padding:.8em 0}li{margin-bottom:1em;overflow-wrap:anywhere}li p{margin:.3em 0}
</style><main>
<header>EPOCH / FICTIONAL ARCHIVES \u00b7 EDITION ${protocol?.edition ?? 1} \u00b7 SEED ${seed}</header>
<h1>Which leads survive the noise?</h1>
<p>${archives.length} research questions. A lead is worth comparing even when the sources disagree. Relevance does not establish identity, influence or causation. A high score means a strong match under the scoring rules, even when records refer to different people or places.</p>
${changes(baseline, totals)}
<h2>Discovery results</h2>
<p>Each case starts with 12 records. The second run adds 501 municipal records and switches to indexed discovery. Both the collection and the strategy change. The same ${indexed.micro.positives} leads are measured twice.</p>
<div tabindex="0" role="region" aria-label="Results by size and review budget"><table><thead><tr>
<th>Nodes / limit</th><th>Hits</th><th>Hits / slots</th><th>Recall</th><th>Judged precision</th><th>Unjudged</th><th>Precision bounds</th><th>Targets</th>
</tr></thead><tbody>${totals.map(comparison).join("")}</tbody></table></div>
<p>At twelve the targets are 70% recall and 75% judged precision. At five use hits per available slot. Empty slots earn no credit. The score floor is 0.35. Each limit applies per question. Judged precision counts hits among labeled returns. Explicit negative judgments count as false positives. Background records and other unlabeled matches remain unjudged. Bounds treat all unjudged returns as wrong or right. A dash means the denominator is zero.</p>
<p><b>Indexed misses at 12</b> \u00b7 ${indexed.misses["not generated"]} never generated \u00b7 ${indexed.misses["below floor"]} below the floor \u00b7 ${indexed.misses["outside budget"]} outside the review budget.</p>
<p>${escape(protocol?.purpose ?? "Development diagnostic")}. Repeated runs reuse the same labels. The Rust generator and scorer run in memory. The probe reproduces review ordering without opening a database. <a href="research.json">Metrics, ranks and source hashes</a></p>
${archives.map(({ id, dataset, question }) => {
    const nodes = new Map(dataset.nodes.map((n) => [n.id, n]));
    return `<h2>${escape(dataset.title)}</h2><h3>${escape(question)}</h3>
    <section>${dataset.claims.filter((c) => c.status === "disputed").map((c) =>
      `<blockquote>\u201c${escape(c.evidence[0].quote)}\u201d<cite>${escape(c.evidence[0].label)} \u00b7 disputed</cite></blockquote>`).join("")}</section>
    <p><a href="${id}-labels.json">Review labels and prior dismissal</a></p>
    ${runs.filter((run) => run.id === id).map((run) => panel(run, nodes)).join("")}`;
  }).join("")}
</main></html>\n`;
}
