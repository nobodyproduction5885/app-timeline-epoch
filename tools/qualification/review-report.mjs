function escape(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function renderReview(report, dataset) {
  const { seed, passed, total, checks, metrics } = report;
  const titles = new Map(dataset.nodes.map((n) => [n.id, n.title]));
  const chronology = dataset.nodes.filter((n) => n.yearStart !== null && n.kind !== "person")
    .sort((a, b) => a.yearStart - b.yearStart);
  return `<!doctype html>
<html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>EPOCH · Archive review · ${seed}</title>
<style>
*{box-sizing:border-box}body{background:#f7f5ef;color:#172f38;margin:0;font:16px/1.55 system-ui}
main{max-width:980px;margin:auto;padding:4vw 5vw}header,li{display:flex;gap:1em;justify-content:space-between}
header{border-bottom:2px solid;padding-bottom:1em;flex-wrap:wrap}
h1,h2{font-family:Georgia,serif;font-weight:400;line-height:1.1}h1{font-size:clamp(2.4rem,6vw,4.5rem);margin:.6em 0 .2em}
h2{font-size:1.85em;margin:1.4em 0 .5em}small,header{letter-spacing:.07em;font-weight:650}
a,.pass,small{color:#096357}.fail{color:#992e18}a{display:inline-block;margin:0 1em .5em 0}
section{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:1em;margin:2em 0}
article{padding:1em;background:white;border-top:4px solid #197764}
ul{padding:0;list-style:none}li{border-top:1px solid #c6cfc8;padding:.8em 0;overflow-wrap:anywhere}
li div{min-width:0}li span{flex-shrink:0}summary{cursor:pointer;font-weight:bold}details{margin:1em 0}
</style><main>
<header><b>EPOCH &nbsp; / &nbsp; PORTABLE REVIEW</b><span>SEED ${seed}</span>
<strong class="${passed === total ? "pass" : "fail"}">${passed} / ${total} PASSED</strong></header>
<h1>${escape(dataset.title)}</h1>
<p>Fictional archive · Does the record support a claim of influence, or only a sequence of events?</p>
<section>${chronology.map((n) => `<article><small>${n.yearStart}</small><br><b>${escape(n.title)}</b></article>`).join("")}</section>
<h2>Competing interpretations</h2>
<p>Shortest path score <b>${metrics.shortest ?? "unavailable"}</b> &nbsp; · &nbsp; Strongest path score <b>${metrics.strongest ?? "unavailable"}</b>.
Scores multiply the confidence assigned to each link. Chronology alone cannot establish influence.</p>
<ul>${dataset.claims.map((c) => `<li><div><b>${escape(titles.get(c.subjectId))} → ${escape(titles.get(c.objectId))}</b><br>
${escape(c.summary)}<br><small>${escape(c.provenance)} · ${escape(c.evidence[0]?.label ?? "No citation")} · ${c.confidence}</small></div>
<span>${escape(c.status)}</span></li>`).join("")}</ul>
<p>Two people share the name A. Reed. The new signature has no date. What evidence would distinguish the keeper from the printer?</p>
<nav><a href="harbour.epoch.json">Archive</a><a href="preview.json">Identity review</a><a href="selected.epoch.json">Export</a><a href="quality.json">Evidence report</a></nav>
<h2>Automated checks</h2>
<ul>${checks.map((c) => `<li><div><b>${escape(c.name)}</b><br>${escape(c.detail)}</div><strong class="${c.passed ? "pass" : "fail"}">${c.passed ? "PASS" : "FAIL"}</strong></li>`).join("")}</ul>
<nav><a href="summary.json">Run summary</a><a href="512-index.json">512-node sample</a><a href="513-index.json">513-node sample</a></nav>
<p>Portable diagnostics only. Review suggestions manually. Native persistence and discovery accuracy are untested here.</p>
</main></html>\n`;
}
