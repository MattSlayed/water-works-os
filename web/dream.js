// The plant dream and the rollups on screen (floor story design §4-5): last night's DreamReport (what it wrote, what it
// merged with an undo, the items a person answers) and a place's rollup (topics and counts only). Pure, so node --test can
// load it; app.js fetches and wires the events.
const obj = (id, esc) => `<a href="#/object/${esc(id)}">${esc(id)}</a>`;

function itemHtml(r, it, esc) {
  const key = `${r.id}|${it.id}`;
  const params = Object.entries(it.proposal?.params || {}).filter(([, v]) => ["string", "number"].includes(typeof v));
  const answer = it.state !== "open"
    ? (it.auto ? `<p class="meta">applied by the dream (${esc(it.category)} is promoted) <button class="btn" data-undo-item="${esc(key)}">Undo</button></p>` : `<p class="meta">${esc(it.state)}</p>`)
    : `${it.category === "contradiction" ? `<p class="meta">a person decides: the dream never resolves a contradiction itself</p>` : ""}
      <div class="btns"><button class="btn primary" data-dream="${esc(key)}|accept">Accept</button><button class="btn" data-dream="${esc(key)}|dismiss">Dismiss</button></div>
      <details><summary>Edit</summary><form class="btns" data-dream-edit="${esc(key)}">${params.map(([k, v]) => `<label class="field">${esc(k)}<input data-edit-key="${esc(k)}" value="${esc(v)}"></label>`).join("")}<button class="btn">Accept with edits</button></form></details>`;
  return `<li data-item="${esc(it.id)}"><div class="row"><b>${esc(it.subject)}</b><span class="pill">${esc(it.category)}</span></div><div>${esc(it.why)}</div>
    <div class="meta">cites ${(it.cites || []).map((c) => obj(c, esc)).join(" · ")}</div>${answer}</li>`;
}

export function dreamReportHtml(report, esc) {
  if (!report) return `<p class="empty">No dream report yet. The plant dream runs each night.</p>`;
  const items = report.items || [], merged = report.merged || [], written = report.written || [];
  return `<h2>Plant dream · ${esc(String(report.at || "").slice(0, 10))}</h2>
    <p class="meta">${written.length} written · ${merged.length} merged · ${items.filter((i) => i.state === "open").length} open · ${esc(report.dropped || 0)} dropped ${obj(report.id, esc)}</p>
    ${merged.length ? `<h3>Merged</h3><ul class="list">${merged.map((m) => `<li class="row"><span>${(m.fromIds || []).map((x) => obj(x, esc)).join(", ")} merged into ${obj(m.intoId, esc)}</span><button class="btn" data-unmerge="${esc(m.intoId)}">Undo merge</button></li>`).join("")}</ul>` : ""}
    <h3>For a person</h3><ul class="list">${items.map((it) => itemHtml(report, it, esc)).join("") || `<li class="empty">Nothing to answer.</li>`}</ul>`;
}

// topics and counts by asset; the cites stay off the screen (a rollup is open to every role)
export function rollupHtml(rollup, esc) {
  if (!rollup) return `<p class="empty">No rollup for your level yet.</p>`;
  return `<h3>${esc(rollup.title)}</h3><p class="meta">${esc(rollup.level)} level · ${esc(String(rollup.at || "").slice(0, 10))}</p>
    <ul class="list">${(rollup.items || []).map((i) => `<li><div>${obj(i.assetId, esc)}: ${i.topics?.length ? i.topics.map(esc).join("; ") : `<span class="meta">no topics</span>`}</div>
      <div class="meta">${esc(i.captures)} captures · ${esc(i.verified)} verified · ${esc(i.cases)} cases</div></li>`).join("") || `<li class="empty">Nothing recorded.</li>`}</ul>`;
}
