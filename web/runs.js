// The run tree (floor story design §2): each run indented under the run its trigger came from (a Site Agent ask's
// delegations, a chain). Pure, so node --test can load it; app.js renders it.

// [{run, depth}] in the list's own order, each child right after its parent; a run whose parent is not in the list is a root
export function runTree(runs) {
  const ids = new Set(runs.map((r) => r.id)), kids = new Map(), out = [], seen = new Set();
  for (const r of runs) { const p = r.trigger?.from; if (p && ids.has(p) && p !== r.id) kids.set(p, [...(kids.get(p) || []), r]); }
  const walk = (r, depth) => { if (seen.has(r.id)) return; seen.add(r.id); out.push({ run: r, depth }); for (const k of kids.get(r.id) || []) walk(k, depth + 1); };
  for (const r of runs) if (!(r.trigger?.from && ids.has(r.trigger.from))) walk(r, 0);
  for (const r of runs) walk(r, 0); // a cycle has no root: its runs still show, flat
  return out;
}

// the console's agent activity list: outputs and refusals are counts there, lists on a full run
const count = (x) => (Array.isArray(x) ? x.length : x || 0);
export function runTreeHtml(tree, esc) {
  return tree.map(({ run: r, depth }) => `<li data-depth="${depth}"${depth ? ` style="padding-left:${depth * 18}px;border-left:2px solid var(--line, #ccc)"` : ""}><div class="row">${depth ? "↳ " : ""}<a href="#/run/${esc(r.id)}"><b>${esc(r.agent)}</b></a><span class="pill ${esc(String(r.status).toLowerCase())}">${esc(r.status)}</span></div>`
    + `<div class="meta">${esc(String(r.plantTime || "").slice(5, 16).replace("T", " "))} · ${count(r.outputs)} outputs${count(r.refusals) ? ` · ${count(r.refusals)} refused` : ""}${r.trigger?.kind === "orchestrator" ? " · delegated" : ""}</div>`
    + `${r.reasoning?.[0] ? `<div style="font-size:13px">${esc(r.reasoning[0])}</div>` : ""}</li>`).join("");
}
