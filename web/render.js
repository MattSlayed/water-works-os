// Pure render helpers for object pages, the run log and the Site Agent's answer on the Plant page (fix wave 2, U3).
// Pure, so node --test can load them; app.js wires the events.
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// shortcut: a copy of packages/core/harness.mjs ID_LIKE, as the page cannot import src/; keep the two in step.
const ID_LIKE = /^[A-Z][A-Z0-9]*(-[A-Za-z0-9_.]+)+$/;
const href = (id) => (/^RUN-/.test(id) ? `#/run/${encodeURIComponent(id)}` : `#/object/${encodeURIComponent(id)}`);
const idLink = (id) => `<a href="${href(id)}">${esc(id)}</a>`;

// Who decides, in three plain words (the mode as set; the server works it out from the dial, the action's ceiling and the agent's mode).
export const CONTROL = {
  decides: { label: "a person decides", why: "A person decides and acts; the agent may only point it out." },
  approves: { label: "a person approves", why: "The agent proposes; nothing happens until a person approves it." },
  policy: { label: "policy decides", why: "The agent acts on its own within its set limits, and every act is recorded." }
};
export const controlPill = (id, esc) => (Object.hasOwn(CONTROL, id) ? `<span class="cw cw-${id}" title="${esc(CONTROL[id].why)}">${esc(CONTROL[id].label)}</span>` : "");
export const controlLegendHtml = (esc) => `<details class="ctlkey"><summary>What the control words mean</summary><ul class="list">${Object.values(CONTROL).map((c) => `<li><b>${esc(c.label)}</b> <span class="meta">${esc(c.why)}</span></li>`).join("")}</ul>
  <p class="meta">The word shown is the mode as set. A hard limit can still turn an act into a proposal; nothing turns a proposal into an act.</p></details>`;

// the lines of a permit draft that were not written for want of a source that opens (source or silence)
export const notWrittenHtml = (d, esc) => { const l = d?.data?.notWritten; return Array.isArray(l) && l.length ? `<div class="notwritten"><p class="meta">Not written: no source (${l.length})</p><ul class="list">${l.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""; };

// the menu item an object's page belongs under; Records when nothing else fits
const NAV = { console: ["Alert"], work: ["Proposal", "WorkOrder", "Issue", "Procedure", "Execution", "Decision", "Draft", "Permit"], plant: ["Asset", "Sensor", "Structure", "Position", "Valve", "Line", "Zone", "Part", "MachinePlacement", "SamplePoint", "PlantModel", "Board"],
  projects: ["Project", "ProjectSnapshot"], agents: ["AgentRun", "AgentSpec", "AgentRelease", "LearnedEval", "RootCause"], ask: ["Answer", "Channel", "Message"] };
export const navOf = (type) => Object.keys(NAV).find((k) => NAV[k].includes(type)) || "records";

// a value as people read it: no nulls, no JSON; ids link, lists join, objects nest, text keeps its line breaks
const empty = (v) => v == null || v === "" || (Array.isArray(v) && !v.length);
function valueHtml(v) {
  if (Array.isArray(v)) return v.every((x) => typeof x !== "object" || x === null) ? v.filter((x) => !empty(x)).map(valueHtml).join(", ") : v.map((x) => `<div>${valueHtml(x)}</div>`).join("");
  if (typeof v === "object") return kvHtml(v);
  if (typeof v === "string" && ID_LIKE.test(v)) return idLink(v);
  return esc(v);
}
const kvHtml = (o, skip = []) => `<dl class="kv">${Object.entries(o).filter(([k, v]) => !skip.includes(k) && !empty(v))
  .map(([k, v]) => `<dt>${esc(k)}</dt><dd${typeof v === "string" && v.includes("\n") ? ' class="ml"' : ""}>${k === "id" ? esc(v) : valueHtml(v)}</dd>`).join("")}</dl>`;
export const propsHtml = (ob) => kvHtml(ob, ["prov", "geom", "explode"]);

// cut the raw text, then escape it, so an entity is never split; the ellipsis says it was cut
export const clip = (s, n = 220) => (s.length > n ? `${s.slice(0, n)}…` : s);
export const runCallsHtml = (r) => `<h2>Tool calls</h2><ol class="calls">${r.calls.map((c) => `<li><span class="mono">${esc(c.tool)}</span> <span class="meta">${esc(clip(JSON.stringify(c.args) ?? ""))}</span><br><span class="meta">→ ${esc(clip(JSON.stringify(c.result) ?? ""))}</span></li>`).join("")}</ol>
  <h2>Constraint hits</h2>${(r.constraintHits || []).length ? `<ul>${r.constraintHits.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : `<p class="meta">None.</p>`}
  <h2>Refused</h2>${(r.refusals || []).length ? `<ul>${r.refusals.map((x) => `<li>${esc(x.action)}: ${esc(x.reason)}</li>`).join("")}</ul>` : `<p class="meta">None.</p>`}`;

// The Site Agent's answer with each [cite] as a link to its record (a window's @from..to names its sensor); a cite the
// viewer was not given is dropped, as on the Ask page. Adjacent cites get a separator, so two never read as one (D-5).
const CITESEP = '<span class="citesep">, </span>';
export function citeHtml(text, citations) {
  const known = new Set(citations.map((c) => c.id));
  return String(text).split(/\[([^\]]+)\]/).map((x, k) => (k % 2 === 0 ? esc(x)
    : x.split(/\s*,\s*/).filter((id) => known.has(id)).map((id) => { const to = id.split("@")[0]; return `<a href="#/object/${encodeURIComponent(to)}" class="cite" title="${esc(id)}">${esc(id.includes("@") ? to : id)}</a>`; }).join(CITESEP))).join("").replaceAll("</a><a href", `</a>${CITESEP}<a href`);
}
// The same answer as the Plant panel shows it: a "- " line is a bullet, **bold** is bold, never raw markdown (D-5)
export const answerHtml = (text, citations) => String(text).split(/\n+/).map((l) => l.trim()).filter(Boolean)
  .map((l) => { const h = citeHtml(l.replace(/^[-*•]\s+/, ""), citations).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>"); return /^[-*•]\s+/.test(l) ? `<li>${h}</li>` : `<p>${h}</p>`; })
  .join("").replace(/(?:<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`);

// Answers this tab has had, per person and question, so going back to or reloading #/ask/<question> shows the answer
// instead of asking Claude again. Session storage, wrapped: blocked storage still remembers for this page.
export function askMemo(storage) {
  const mem = new Map(), key = (user, q) => `wwos.ask.${user}.${q}`;
  return {
    get(user, q) { const k = key(user, q); if (mem.has(k)) return mem.get(k); try { const v = storage?.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } },
    set(user, q, res) { const k = key(user, q); mem.set(k, res); try { storage?.setItem(k, JSON.stringify(res)); } catch {} }
  };
}

// Qualified is not permission: a person who holds a competence still needs the job's own permit and isolation
export const NOT_PERMISSION = "Qualified is not permission to start: every job still needs its own permit and isolation.";
const words = (s) => String(s ?? "").replace(/_/g, " ");
// a competence's three proofs, in words (legacy: recorded before the proofs; static sentences are constants, so not escaped)
export function proofsHtml(c, esc) {
  const p = c?.proofs;
  if (!p) return "";
  if (p.legacy) return `<div class="proofs meta"><b>proofs missing: ${esc((p.missing || []).join(", "))}</b> · Recorded before the three proofs: read as the HR record's signature only. Knowledge check and real work are not on record.</div>`;
  const parts = [p.knowledge && `Knowledge check: ${esc(p.knowledge.ref)} (${esc(p.knowledge.at)})`, p.work && `Real work: ${esc(p.work.ref)} (${esc(p.work.at)})`, p.signature && `Signed by ${esc(c.signedBy || "a named assessor")} (${esc(words(p.signature.role))}) on ${esc(String(p.signature.at).slice(0, 10))}`].filter(Boolean);
  return `<div class="proofs meta">${parts.join(" · ")}${p.missing?.length ? ` <b>Missing: ${esc(p.missing.join(", "))}. It does not count until all three proofs are in.</b>` : ""}</div>`;
}
// the assessor's form: three proofs, one signature; the server refuses self-confirmation and a non-assessor
export const confirmCompetenceHtml = (personId, esc) => `<details class="confirmc"><summary>Confirm a competence</summary>
  <form data-confirm="${esc(personId)}"><p class="meta">Three proofs: a knowledge check, real work done, and your signature as the assessor. A competence is only ever confirmed by a named person, never inferred.</p>
    <label for="cc-comp">Competence</label><input id="cc-comp" required maxlength="80">
    <label for="cc-level">Level (1 to 5)</label><input id="cc-level" type="number" min="1" max="5" required>
    <label for="cc-to">Valid to</label><input id="cc-to" type="date" required>
    <label for="cc-kref">Knowledge check (document or assessment reference)</label><input id="cc-kref" required>
    <label for="cc-kat">Knowledge check date</label><input id="cc-kat" type="date" required>
    <label for="cc-work">Real work (a closed work order, finished job or verified finding of this person)</label><input id="cc-work" required>
    <p class="meta">${esc(NOT_PERMISSION)}</p><button class="btn primary">Sign and confirm</button></form></details>`;
