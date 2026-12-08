// The board page (#/board/:id): cards on a pannable, zoomable surface. Every edit is one operation sent with the version
// the client saw; the server merges it (src/boards.mjs). Helpers come in through mountBoard's options, never app.js.
import { DELETE_ASK, mountComments } from "./board-comments.js";
import { createUndo, inverseOp, redoOf } from "./undo.js";
import { withQueued } from "./offline.js";
import { madeText, ideaHtml, triedHtml, mountAsk, chipSubject, chipCard, procedureRows, procedureHtml, lastClosed, jobChoice, safetyHtml } from "./board-agent.js";
export const BADGE = { sheet: "sheet", model3d: "3D", trend: "trend", record: "record", note: "note", spec: "spec", cad: "CAD", assessment: "assessment", figure: "figure", answer: "answer", chat: "chat", procedure: "procedure", safety: "safety", idea: "idea" };
const LEVELS = ["technician", "operator", "supervisor", "engineer", "manager"]; // CLEARANCES in packages/core/ontology.mjs
// The levels a board may be raised to: above its own, up to the viewer's (the server refuses anything else too).
export const raiseLevels = (board, mine) => LEVELS.slice(LEVELS.indexOf(board) + 1, LEVELS.indexOf(mine) + 1);
const clampK = (k) => Math.min(2, Math.max(0.25, k));
const enc = encodeURIComponent;

// Zoom to k about the screen point (px, py): the board point under it stays put.
export function zoomAt(v, k, px, py) {
  const k2 = clampK(k);
  return { k: k2, tx: px - ((px - v.tx) * k2) / v.k, ty: py - ((py - v.ty) * k2) / v.k };
}
// The view that frames every card in a w × h viewport, with a 40 px margin.
export function fitView(cards, w, h) {
  if (!cards.length) return { k: 1, tx: 0, ty: 0 };
  const x0 = Math.min(...cards.map((c) => c.x)), y0 = Math.min(...cards.map((c) => c.y));
  const x1 = Math.max(...cards.map((c) => c.x + c.w)), y1 = Math.max(...cards.map((c) => c.y + c.h));
  const k = clampK(Math.min((w - 80) / (x1 - x0 || 1), (h - 80) / (y1 - y0 || 1)));
  return { k, tx: (w - (x1 - x0) * k) / 2 - x0 * k, ty: (h - (y1 - y0) * k) / 2 - y0 * k };
}
// A view as the board point at the viewport's centre, and the zoom (ruling 16): a presenter's view frames the same board
// area on a follower's screen of any size. fromCentre is its inverse.
export const viewCentre = (v, w, h) => ({ cx: (w / 2 - v.tx) / v.k, cy: (h / 2 - v.ty) / v.k, k: v.k });
export const fromCentre = ({ cx, cy, k }, w, h) => ({ k, tx: w / 2 - cx * k, ty: h / 2 - cy * k });
// Who is on the board: up to max circles of initials (text), the name in title and aria-label, the presenter first and
// marked by the word "presenting" (not colour alone), then "+N" naming the rest.
const initials = (n) => { const w = String(n).trim().split(/\s+/); return ((w[0]?.[0] || "") + (w.length > 1 ? w.at(-1)[0] : "")).toUpperCase(); };
export function avatarsHtml(people, presenter, esc, max = 6) {
  const ps = [...people].sort((a, b) => (b.id === presenter) - (a.id === presenter)), more = ps.slice(max);
  return ps.slice(0, max).map((p) => `<span class="bav${p.id === presenter ? " pres" : ""}" role="img" aria-label="${esc(p.name)}" title="${esc(p.name)}">${esc(initials(p.name))}</span>${p.id === presenter ? `<span class="bav-pres">presenting</span>` : ""}`).join("")
    + (more.length ? `<span class="bav more" role="img" aria-label="${more.length} more: ${esc(more.map((p) => p.name).join(", "))}" title="${esc(more.map((p) => p.name).join(", "))}">+${more.length}</span>` : "");
}
// The tags a sheet card selects: those whose 3D id (the server's tag -> id map) is one of the card's refs.
export const tagsFor = (tags, ids) => Object.keys(tags).filter((t) => ids.includes(tags[t]));
// What the add dialogs offer for each kind; a record private to named people never goes on a board.
const PLANT = ["Asset", "Position", "MachinePlacement", "Structure", "Valve"]; // PLANT in src/boards.mjs
// NOT_CARDS in src/boards.mjs, and PEOPLE in packages/core/ontology.mjs (a person's data)
export const NO_CARD = ["Board", "Decision", "Proposal", "BoardComment", "Person", "Competency", "Presence", "Participant", "Channel", "Message", "Execution", "Feedback"];
// a stored Answer or Snapshot isn't offered either, as Add to board doesn't offer it (its level can rise with a board it quotes)
export const canPick = (kind, o) => !o.audience?.length && (kind === "spec" || kind === "figure" || kind === "procedure" ? o.type === "Asset" : kind === "model3d" ? PLANT.includes(o.type) : ![...NO_CARD, "Answer", "ProjectSnapshot"].includes(o.type));
const VIEW = { physical: "Physical", blueprint: "Blueprint" };
const DRAWN = ["sheet", "cad"]; // drawing cards: their SVG items carry data-tag
const FOOTED = [...DRAWN, "model3d", "figure"]; // a drawing, 3D or figure body has no room for a source line: it sits under the body
const WINDOW = { "4h": "4 h", "24h": "24 h", "7d": "7 d" };
const SRC = { historian: "Timebase Historian · synthetic tags", wateros: "WaterOS store · synthetic", field: "field record · synthetic", spec: "spec band · synthetic" };
const when = (at) => String(at).slice(0, 16).replace("T", " ");
// A window held at the replay's last sample once the plant clock has run past it (src/history.mjs) names its end.
const heldTo = (t) => (t.held ? ` to ${when(t.to)} (replay end)` : "");
// A trend's source and window (src/history.mjs); the seeded tags and store are synthetic, and a Historian failure says why.
export const provenance = (t, win) => `${SRC[t.source === "historian" ? "historian" : "wateros"]} · ${WINDOW[win]}${heldTo(t)}${t.fallback ? ` (Historian unavailable: ${t.fallback})` : ""}`;
// One input of an assessment (src/assess.mjs): what it read, from where, over what window, in the trend card's words.
export const inputLine = (i) => `${i.id} · ${SRC[i.source] || `${i.source} record`}${WINDOW[i.window] ? ` · ${WINDOW[i.window]}${heldTo(i)}` : i.window === "latest" ? " · latest" : ""}${i.at ? ` · ${when(i.at)}` : ""}${i.fallback ? ` (Historian unavailable: ${i.fallback})` : ""}`;
// Whether a clock tick (clock: the plant clock) re-reads a trend card whose last read r was at ms-time r.at: never while
// held at the replay end and the clock is still past it, at most once a minute from the Historian (or after it failed
// over to the store, so a down Historian isn't retried every tick), else every tick.
export const trendDue = (r, clock, ms) => !r || (r.held ? clock < r.to : ms - r.at >= (r.source === "historian" || r.fallback ? 60000 : 0));
// What every card's values come from (spec §6.10: provenance on every card; synthetic data is labelled synthetic).
// model3d uses the server's own disclosure (disclosureFor in apps/server/server.mjs) once the plant reply is in.
export function cardSource(kind, d = {}) {
  if (kind === "record") return "WaterOS record · synthetic";
  if (kind === "model3d") return d.disclosure || "Released plant model · template geometry · synthetic";
  if (kind === "sheet" || kind === "cad") return `${kind === "cad" ? "CAD drawing" : "P&ID sheet"} ${d.number} rev ${d.rev} · released plant model · synthetic`;
  if (kind === "spec") return `Sources: ${d.sources?.length ? d.sources.join(" · ") : "none on record"} · bands seeded, synthetic · readings: WaterOS field records · synthetic`;
  if (kind === "trend") return provenance(d.t, d.win);
  if (kind === "figure") return "Anatomy figure · template drawing, not the OEM's · synthetic";
  if (kind === "answer") return `${agentBy(d.model)} · answered at ${d.level}`;
  return "";
}

// ---- the agent on the board (plan phase 4, Task 4.9): chat and answer cards, and the source line on every card it made ----
const agentBy = (model) => `Site Agent · ${model ? `Claude ${model}` : "deterministic brief (Claude off)"}`;
export const agentSource = (a) => (a ? `${agentBy(a.model)} · from ${a.from?.length ? a.from.join(", ") : "the board"}` : "");
// The id a cite would add as a record card: the cite cut at @ or #; none for a board or comment cite, nor a stored
// answer or snapshot (its level rises with a board it quotes), or when a card other than an answer card already holds it.
export function citeAdd(cite, cards) {
  const id = String(cite).split(/[@#]/)[0];
  return /^(BRD|BCM|ANS|PSN)-/.test(id) || cards.some((c) => c.kind !== "answer" && c.ref?.ids?.includes(id)) ? null : id;
}
// Mirrors canonCite in src/site-agent.mjs (src/ isn't served).
const canonCite = (c) => c.replace(/^(brd|bcm)-/i, (m) => m.toUpperCase()).replace(/^(psn|ans)-.*$/i, (m) => m.toUpperCase()).replace(/^(BRD-\d+)[@#](c\d+|conclusion)$/i, (m, b, p) => `${b}#${/^c\d/i.test(p) ? `c${Number(p.slice(1))}` : "conclusion"}`);
// A reply's text, escaped, each [cite] of its citations marked (underlined, not colour alone); then the citations: an
// object links to its page, a board to the board, and anything not yet a card offers Add to board.
// Escaped text with each [cite] bracket marked and shown short: a cite's label from the citations, else its id without
// its time range ("[SEN-HLP-B-temp_de@2026-10-07..]" reads "[DE bearing temperature · 7 d]"); the full id stays as its title.
// A bracket of no citation ("[withheld]") is left as it is.
export function citeText(text, citations, esc) {
  const label = new Map((citations || []).map((c) => [c.id, c.label]));
  return text.replace(/\[([^\]]{1,400})\]/g, (m, s) => {
    const parts = s.split(/[;,]\s*/).map((x) => x.trim());
    if (!parts.some((id) => label.has(canonCite(id)))) return m;
    return `<span class="bcite" title="${s}">[${parts.map((id) => (label.get(canonCite(id)) ? esc(label.get(canonCite(id))) : id.replace(/@\d{4}-.*$/, ""))).join("; ")}]</span>`;
  });
}
function replyHtml(t, { esc, cards }) {
  // a bracket may hold several cites in any case or form, read as the server reads them; "[withheld]" is no cite
  const text = citeText(esc(t.text), t.citations, esc);
  const cites = (t.citations || []).map((c) => {
    const base = String(c.id).split(/[@#]/)[0], add = citeAdd(c.id, cards);
    // an object links to its page, a board to the board; a comment links nowhere (its board isn't in its id)
    const idH = !/^(BRD|BCM)-/.test(base) ? `<a href="#/object/${esc(enc(base))}">${esc(c.id)}</a>`
      : /^BRD-/.test(base) ? `${esc(c.id)} <a href="#/board/${esc(enc(base))}">Open board</a>` : esc(c.id);
    return `<li>${c.label ? `${esc(c.label)} · ` : ""}${idH}${add ? ` <button class="btn" type="button" data-addcite="${esc(add)}">Add to board</button>` : ""}</li>`;
  }).join("");
  return `<p class="banswer-t">${text}</p>${cites ? `<p class="bh">Citations</p><ul class="bli bcites">${cites}</ul>` : ""}`;
}
export const answerHtml = (card, { esc, nameOf, cards }) => {
  const o = card.opts || {};
  return `<div class="banswer"><p class="bq">Asked by ${esc(nameOf(o.by))}${o.question != null ? `: ${esc(o.question)}` : ""}</p>${replyHtml(o, { esc, cards })}<p class="bprov">${esc(cardSource("answer", o))}</p></div>`;
};
// A search row (Phase D ruling 11): the name to read first, then the id and type, muted.
// a Decision has no title: its action and what it was about name it, so the id is not said twice (D-4)
export const searchRowHtml = (o, esc) => `<span class="srow-name">${esc(o.name || o.title || o.tag || (o.action && [o.action, o.params?.title || o.assetId].filter(Boolean).join(" · ")) || o.id)}</span> <span class="srow-id">${esc(o.id)} · ${esc(o.type)}</span>`;
// The debounced search (the board's record picker and the top bar, Phase D ruling 12): find(q) once typing pauses for ms,
// and draw(list, q) only for the newest query, so a slow answer to an older one never overwrites it.
export function typeAhead(inp, find, draw, ms = 250) {
  let t = 0, seq = 0;
  inp.addEventListener("input", () => { clearTimeout(t); t = setTimeout(async () => {
    const q = inp.value.trim(), n = ++seq, list = await find(q);
    if (n === seq) draw(list, q);
  }, ms); });
}
// How the board's 3D shows its items (Phase D ruling 6): fitted with their surroundings, from above at the current bearing.
export const FRAME = { min: 20, tilt: 0.6 };
// A part picked on a figure (the page's own key): the part, and the Workbench link that opens it isolated (Phase D ruling 7).
export function figurePick(m, key) {
  const id = m.figure?.parts?.[key], p = id && m.parts.find((x) => x.id === id);
  return p ? { id, name: p.name, href: `#/asset/${encodeURIComponent(m.asset.id)}/${encodeURIComponent(id)}` } : null;
}
// The figure picker's first choice (Phase D ruling 9): the board's asset when it has a figure, else the first.
export const figureDefault = (opts, subject) => (opts.find(([id]) => id === subject) || opts[0] || [])[0];
// One chat card's thread, oldest first; archived: the board's archived card ids (what a turn made may since have gone).
export function chatHtml(card, { esc, nameOf, cards, archived }) {
  const turns = card.opts?.turns || [];
  const made = (id) => {
    const c = cards.find((x) => x.id === id);
    return c ? `<li><button class="btn" type="button" data-goto="${esc(id)}">${esc(BADGE[c.kind] || c.kind)} · ${esc(labelOf(c))}</button></li>`
      : `<li>${esc(id)} (${archived.includes(id) ? "archived" : "removed"})</li>`;
  };
  return `<div class="bchat" role="log" aria-label="Agent chat">${turns.map((t) => `<div class="bturn"><p class="bq"><b>${esc(nameOf(t.by))} asked:</b> ${esc(t.question)}</p>${replyHtml(t, { esc, cards })}
    <p class="bprov">${esc(String(t.at).slice(11, 16))} · ${esc(cardSource("answer", t))}</p>${t.made?.length ? `<p class="bh">Put on the board:</p><ul class="bli bmade">${t.made.map(made).join("")}</ul>` : ""}${(t.refused || []).map((r) => `<p class="bprov brefused">Not put on the board: ${esc(BADGE[r.kind] || r.kind)} (${esc(r.why)})</p>`).join("")}${triedHtml(t.tried, esc)}</div>`).join("")
    || `<p class="meta">Ask the Site Agent about this board below.</p>`}</div>`;
}
// A record card's body: one record in full, or several as a list (a History or Spares card); one not visible says so.
// A stock item or part shows its stores, so a Spares card reads on hand, bin and lead time. who: the assignee's name,
// given only when the viewer's own view holds that person (Phase B ruling 11); the board agent reads the card's ids only.
const recordFacts = (o, who) => o.type === "StockItem" ? [`${o.onHand ?? 0} on hand${o.reserved ? `, ${o.reserved} reserved` : ""}`, o.bin && `bin ${o.bin}`, o.leadDays != null && `lead ${o.leadDays} d`]
  : o.type === "Part" ? [`${o.stock ?? 0} in stores${o.reserved ? `, ${o.reserved} reserved` : ""}`, o.erpNo]
  : [o.state || o.status, o.type === "WorkOrder" && o.closed && `closed ${o.closed}`, who && `assigned to ${who}`];
export function recordHtml(items, esc) {
  const gone = (id) => `${esc(id)} is gone, or not visible to you.`, src = `<p class="bprov">${esc(cardSource("record"))}</p>`;
  if (items.length === 1) {
    const { id, object: o, who } = items[0];
    return o ? `<p class="meta">${esc(o.type)}</p><p class="brec-name">${esc(o.name || o.title || o.id)}</p>${recordFacts(o, who).filter(Boolean).map((f) => `<p>${esc(f)}</p>`).join("")}<a href="#/object/${enc(id)}">Open ${esc(id)}</a>${src}` : `<p class="meta">${gone(id)}</p>`;
  }
  return `<ul class="bli">${items.map(({ id, object: o, who }) => (o ? `<li><a href="#/object/${enc(id)}">${esc(o.name || o.title || id)}</a> <span class="meta">${esc([o.type, ...recordFacts(o, who)].filter(Boolean).join(" · "))}</span></li>` : `<li class="meta">${gone(id)}</li>`)).join("")}</ul>${src}`;
}
// Whether a scroller n can move by (dx, dy): if so the wheel scrolls the card, else it zooms the board.
export const canScroll = (n, dx, dy) => (dy < 0 && n.scrollTop > 0) || (dy > 0 && n.scrollTop + n.clientHeight < n.scrollHeight - 1)
  || (dx < 0 && n.scrollLeft > 0) || (dx > 0 && n.scrollLeft + n.clientWidth < n.scrollWidth - 1);
// Whether an ontology event changes a spec card (a Spec or Reading of its asset) or a safety card (a Permit or IsolationPoint
// of its asset); an event with no asset may be any.
export const specHit = (e, c) => ((c.kind === "spec" && ["Spec", "Reading"].includes(e.type)) || (c.kind === "safety" && ["Permit", "IsolationPoint", "LiftingEquipment"].includes(e.type))) && (!e.assetId || c.ref.ids.includes(e.assetId));

// ---- assessments (plan 2b.6): what fits a card, the card's body, and the evidence Show on board offers ----
export const KIND_LABEL = { rca: "Root cause (RCA)", failure_risk: "Failure risk", anomaly: "Anomaly", band_check: "Band check", breakthrough_risk: "Filter breakthrough risk", consequence: "Consequence" };
const FILTER = "Rapid gravity filter"; // as src/assess.mjs: breakthrough_risk is for filters; a filter has no vibration for failure_risk
export const assessKinds = (o) => o?.type === "Sensor" ? ["anomaly"]
  : o?.type !== "Asset" ? []
  : o.assetClass === FILTER ? ["rca", "band_check", "breakthrough_risk", "consequence"] : ["rca", "failure_risk", "band_check", "consequence"];
// The asset or sensor an object reply (/api/objects/:id) is about: itself, or the asset installed at a position.
export const subjectId = (p) => ["Asset", "Sensor"].includes(p.object.type) ? p.object.id
  : p.object.type === "Position" ? p.links.find((l) => l.rel === "INSTALLED_AT" && l.dir === "in" && l.other?.type === "Asset")?.other.id ?? null : null;
// Whether a record card offers Assess: an assessable object, a position with an installed asset, or a placement (via its position).
export const canAssess = (p) => assessKinds(p.object).length > 0 || (p.object.type === "Position" && subjectId(p) != null) || (p.object.type === "MachinePlacement" && !!p.object.positionId);
// Whether a record card offers Assign… (Phase C ruling 9): it holds one open work order.
export const canAssign = (ps) => ps.length === 1 && ps[0]?.object?.type === "WorkOrder" && !["closed", "cancelled"].includes(ps[0].object.state);
// What Raise issue / Draft work order fill in from an object reply (plan phase 5, ruling 6): its asset, a title, a label.
export function actDraft(p) {
  const o = p.object, label = o.positionTag || o.tag || o.name || o.id;
  return { assetId: o.type === "Asset" ? o.id : o.type === "Position" ? subjectId(p) : o.assetId ?? null, title: o.title ? String(o.title) : `${label}: `, label };
}
const human = (k) => k.replace(/([A-Z])/g, " $1").toLowerCase().replace(/_/g, " ");
const fmtV = (v) => v == null ? "—" : typeof v === "number" ? String(Math.round(v * 1000) / 1000) : typeof v === "boolean" ? (v ? "yes" : "no")
  : Array.isArray(v) ? v.map(fmtV).join("; ") || "none"
  : typeof v === "object" ? v.finding || Object.entries(v).filter(([, x]) => x == null || typeof x !== "object").map(([k, x]) => `${human(k)} ${fmtV(x)}`).join(", ") : String(v);
export function assessHtml(r, esc) {
  const nums = Object.entries(r.numbers || {}), list = (h, xs) => xs?.length ? `<p class="bh">${h}</p><ul class="bli">${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "";
  return `<p class="meta">${esc(KIND_LABEL[r.kind] || r.kind)} · ${esc(r.subjectId)}</p><p class="bverdict">${esc(r.verdict)}</p>` +
    (nums.length ? `<dl class="bnums">${nums.map(([k, v]) => `<dt>${esc(human(k))}</dt><dd>${esc(fmtV(v))}</dd>`).join("")}</dl>` : "") +
    list("Inputs", (r.inputs || []).map(inputLine)) + list("Lacking", r.lacking) +
    (r.draftId ? `<p><a href="#/object/${esc(encodeURIComponent(r.draftId))}">RCA draft ${esc(r.draftId)}</a></p>` : "") +
    `<p class="bprov">by ${esc(r.by)} · ${esc(when(r.at))}</p>`;
}
// The cited evidence not yet on the board: a trend per sensor, and the spec of an asset subject (never added by itself).
export function missingEvidence(r, cards) {
  const has = (kind, id) => cards.some((c) => c.kind === kind && c.ref.ids.includes(id));
  return [...(r.evidence?.sensors || []).filter((s) => !has("trend", s)).map((s) => ({ kind: "trend", ref: { ids: [s], n: 240 }, label: `Trend · ${s}` })),
    ...(r.kind !== "anomaly" && !has("spec", r.subjectId) ? [{ kind: "spec", ref: { ids: [r.subjectId] }, label: `Spec · ${r.subjectId}` }] : [])];
}
// A reading against a spec's band: bandCheck in src/functions.mjs, mirrored because src/ isn't served to the browser.
export function bandState(s, value) {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return { state: "none", text: "no reading yet" };
  const v = Number(value);
  if (v >= s.lo && v <= s.hi) return { state: "in", text: "within band" };
  const by = Math.round(Math.abs(v - (v > s.hi ? s.hi : s.lo)) * 1000) / 1000;
  return { state: "out", text: `outside band: ${by} ${s.unit} ${v > s.hi ? "over" : "under"}` };
}
const labelOf = (c) => (c.kind === "note" ? "Note" : c.kind === "answer" ? "Answer" : c.kind === "idea" ? c.opts?.title || "Idea" : c.kind === "chat" ? "Agent chat" : c.kind === "sheet" || c.kind === "cad" ? c.ref.sheet
  : c.kind === "assessment" ? `${KIND_LABEL[c.opts?.result?.kind] || "Assessment"} · ${c.ref.ids.join(", ")}` : c.ref.ids.join(", "));
// The first spot at or right of the wanted one that overlaps no card: a new card never hides another. Mirrored by freeSpot in src/boards.mjs.
export function freeSpot(cards, { x, y, w, h }) {
  const hit = (px) => cards.find((c) => px < c.x + c.w && c.x < px + w && y < c.y + c.h && c.y < y + h);
  for (let i = 0, c; i <= cards.length && (c = hit(x)); i++) x = c.x + c.w + 40;
  return { x, y };
}
// An arrow's segment: centre of card a to centre of card b, clipped to each card's edge, and its midpoint for the label.
export function arrowLine(a, b) {
  const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2, dx = bx - ax, dy = by - ay;
  const t = (r) => (dx || dy ? Math.min(dx ? r.w / 2 / Math.abs(dx) : Infinity, dy ? r.h / 2 / Math.abs(dy) : Infinity) : 0); // fraction of the centre line inside r
  const ta = t(a), tb = t(b), x1 = ax + dx * ta, y1 = ay + dy * ta, x2 = bx - dx * tb, y2 = by - dy * tb;
  return { x1, y1, x2, y2, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 };
}
// History's line under an archived card or arrow: who (by name), when, and why.
export const archivedMeta = (a, nameOf) => `archived by ${nameOf(a.by)} · ${when(a.at)}${a.reason ? ` · ${a.reason}` : ""}`;
export const arrowName = (a, from, to) => `Arrow from ${from} to ${to}${a.label ? `: ${a.label}` : ""}`;
const ASSESSABLE = ["record", "spec", "model3d", "trend"]; // cards that can carry an Assess menu
const ACTABLE = [...ASSESSABLE, "sheet", "cad", "figure", "assessment"]; // cards that can carry Raise… (plan phase 5)
// ---- the right-click menu (2026-11-20 plan, Phase D): the toolbar's adds on the surface, a card's own actions on a card ----
const ADDS = { note: "note", chat: "chat", record: "record", sheet: "sheet", cad: "CAD", spec: "spec", model3d: "3D", figure: "figure", procedure: "procedure" }; // the toolbar's add buttons
const PICKED = ["record", "sheet", "cad", "spec", "model3d", "figure", "procedure"]; // adds that open a picker first
// What the menu offers on the surface (kind null) or on a card of kind; disabled as the matching buttons are on a closed board.
// ask: whether the card shows its Assess button (a record's shows only once its object can be assessed).
export function menuItems(kind, open, ask = true) {
  if (!kind) return Object.entries(ADDS).map(([k, l]) => ({ id: `add:${k}`, label: `Add ${l}${PICKED.includes(k) ? "…" : ""}`, disabled: !open }));
  return [{ id: "comment", label: "Comment" }, ...(ASSESSABLE.includes(kind) && ask ? [{ id: "ask", label: "Assess" }] : []),
    ...(ACTABLE.includes(kind) ? [{ id: "act", label: "Raise…" }] : []), { id: "remove", label: "Remove…" }]
    .map((i) => ({ ...i, disabled: i.id !== "comment" && !open })); // comments can still be read on a closed board
}
export const SIZE = { note: [260, 180], chat: [380, 420], record: [340, 220], sheet: [660, 440], cad: [660, 440], spec: [340, 320], model3d: [660, 440], trend: [340, 200], figure: [480, 380], procedure: [440, 480], safety: [440, 480] }; // SIZE in src/boards.mjs
// The board point under the viewport point (px, py), and the spot a new card of kind takes with its top-left there.
export const toBoard = (v, px, py) => ({ x: (px - v.tx) / v.k, y: (py - v.ty) / v.k });
export const spotFor = (cards, kind, x, y) => freeSpot(cards, { x: Math.round(x), y: Math.round(y), w: SIZE[kind][0], h: SIZE[kind][1] });
// where the browser's own menu matters: fields, links, the live 3D view (right-drag pans it), the figure's own document
const NATIVE = "input, textarea, select, a, .live3d, iframe";
// Which menu a press on target opens: the browser's ("native"), a card's ({ card: its element }) or the surface's.
// inVp: target is on the surface; bg: target is the bare paper; selBefore: text was selected before this press (macOS
// selects the word under a right-click itself); selHolds: the selection holds target. A key or long-press open passes target only.
export function menuTarget({ target, inVp = true, bg = false, selBefore = false, selHolds = false }) {
  if (!inVp || target.closest(NATIVE) || (selBefore && selHolds && !bg)) return "native";
  const card = target.closest(".bcard");
  return card ? { card } : "surface";
}
// The menu's top-left for a w×h menu asked at (x, y), kept inside a vw×vh window.
export const clampMenu = (x, y, w, h, vw, vh) => ({ left: Math.max(0, Math.min(x, vw - w)), top: Math.max(0, Math.min(y, vh - h)) });
// A choice from the menu opened for { id: card, pt: board point }: a thunk running run.add(kind, pt) or run[action](card id); none when disabled.
export const chooseItem = (item, { id, pt }, run) => item.disabled ? null
  : item.id.startsWith("add:") ? () => run.add(item.id.slice(4), pt) : () => run[item.id](id);
// Opening the menu ends the gesture under it: a pan stops, a card move or resize goes back to c0, the pointer pid is let go.
export const cancelGesture = (drag) => ({ drag: null, revert: drag?.x ? drag.c0 : null, release: drag?.pid ?? null });
// What a new card y of kind focuses: a note's text, a chat's question, else the card; nothing when the add failed (y false).
export const newFocus = (y, kind) => (y ? (kind === "note" ? y.body.querySelector("textarea") : kind === "chat" ? y.ask : y.el) : null);
// A slow add focuses its card only while focus is still where the add left it (quiet: those elements) or nowhere.
export const focusFree = (now, quiet) => !now || quiet.includes(now);
// The board point under a pointer event e (or a press { clientX, clientY }), rect being the surface's box on the page.
export const menuPoint = (e, rect, v) => toBoard(v, e.clientX - rect.left, e.clientY - rect.top);
// The view that centres card c on a w×h surface (goTo), and the one focus landing on c pans to: none while c shows whole.
export const centreOn = (v, c, w, h) => ({ k: v.k, tx: w / 2 - (c.x + c.w / 2) * v.k, ty: h / 2 - (c.y + c.h / 2) * v.k });
export function revealPan(v, c, w, h) {
  const l = c.x * v.k + v.tx, t = c.y * v.k + v.ty;
  return l >= 0 && t >= 0 && l + c.w * v.k <= w && t + c.h * v.k <= h ? null : centreOn(v, c, w, h);
}
// The menu's arrow, Home and End keys: the index of the n items to focus from i, wrapping round; undefined for other keys.
export const menuMove = (key, i, n) => { const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: n - 1 }[key]; return to === undefined ? undefined : (to + n) % n; };
// Where focus goes when the menu closes: the element a key open started from while it is there, else the card, else the surface.
export const backTo = (from, card, vp) => (from?.isConnected ? from : card || vp);
// When a card's DOM is rebuilt: its kind or ref changes, or (data cards) the board's level. A trend's window is not in it;
// update re-reads that card in place.
const sigOf = (c, level) => c.kind + JSON.stringify({ ...c.ref, window: undefined }) + (c.kind === "note" ? "" : level);

// offline (Phase D ruling 14): { take(board, subject), queued() }, the app's offline pack and my queue
export function mountBoard(el, board, { me, api, esc, toast, spark, onGone, offline = null }) {
  let b = board, v = { k: 1, tx: 0, ty: 0 }, tool = "select", space = false, gone = false, disposed = false, refetchT = 0, lastClock = 0, specT = 0;
  let arrowFrom = null, arrowRaf = 0; // the card an arrow being drawn starts from; the pending redraw
  let cmT = 0, cmCounts = new Map(); // the debounced comments refetch; live comments per card
  // presence and the boardroom: who is here and who presents; whether I follow; the presenter's last view; what I'd send
  let room = { people: [], presenter: null }, following = true, lastView = null, lastSel = [], lastCard = null, viewT = 0;
  const arrowEls = new Map(); // arrow id -> its <g>
  const specDue = new Set(); // spec cards waiting for their debounced refresh
  const cards = new Map(); // card id -> { card, el, body, sig }
  el.innerHTML = `<div class="bboard">
    <div class="board-top"><button class="btn" data-b="back">Back</button><h1 class="board-title"></h1><span class="pill board-level"></span><span class="bppl" role="group" aria-label="On this board"></span>
      <span class="btns"><button class="btn" data-b="share">Share</button><button class="btn" data-b="offline">Take offline</button><button class="btn" data-b="boardroom" aria-pressed="false">Boardroom</button><button class="btn" data-b="present" aria-pressed="false">Present</button><button class="btn" data-b="undo" aria-disabled="true" aria-keyshortcuts="Control+Z">Undo</button><button class="btn" data-b="redo" aria-disabled="true" aria-keyshortcuts="Control+Shift+Z Control+Y">Redo</button><button class="btn" data-b="note">+ Note</button><button class="btn" data-b="chat">+ Chat</button><button class="btn" data-b="record">+ Record</button><button class="btn" data-b="sheet">+ Sheet</button><button class="btn" data-b="cad">+ CAD</button><button class="btn" data-b="spec">+ Spec</button><button class="btn" data-b="model3d">+ 3D</button><button class="btn" data-b="figure">+ Figure</button><button class="btn" data-b="procedure">+ Procedure</button>
      <button class="btn" data-b="comments" aria-expanded="false" aria-controls="bcmt">Comments</button><button class="btn" data-b="history" aria-expanded="false" aria-controls="bhist">History</button><button class="btn" data-b="fit">Fit</button>
      <button class="btn" data-b="in" aria-label="Zoom in">+</button><button class="btn" data-b="out" aria-label="Zoom out">−</button></span>
      <details class="bmenu"><summary class="btn">Board menu</summary><div class="bmenu-pop">
        <form data-m="rename"><label class="field">Rename<input name="t" maxlength="120" required></label><button class="btn">Rename</button></form>
        <form data-m="level"><label class="field">Raise level<select name="l"></select></label><button class="btn">Raise</button></form>
        <form data-m="close"><label class="field">Close with conclusion<textarea name="c" maxlength="4000" rows="3" required></textarea></label><div class="btns"><button class="btn" type="button" data-m="draft">Draft with the agent</button><button class="btn">Close board</button></div></form>
        <button class="btn" type="button" data-m="reopen">Reopen</button><button class="btn" type="button" data-m="delete">Remove board</button></div></details></div>
    <p class="board-closed" role="status" hidden></p><p class="board-pick" role="status"></p><div class="board-follow" hidden><span role="status"></span><button class="btn" data-follow></button></div>
    <div class="board-main"><div class="board-rail" role="toolbar" aria-label="Tools"><button class="btn" data-tool="select" aria-pressed="true">Select</button><button class="btn" data-tool="pan" aria-pressed="false">Pan</button><button class="btn" data-tool="arrow" aria-pressed="false">Arrow</button><button class="btn" data-tool="comment" aria-pressed="false">Comment</button></div>
      <div class="board-vp" tabindex="0" role="region" aria-label="Board surface" aria-keyshortcuts="Shift+F10 ContextMenu"><div class="board-layer"><svg class="board-arrows"><defs><marker id="barrowhd" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L10,5 L0,10 z"/></marker></defs></svg></div></div>
      <aside class="board-hist" id="bhist" aria-label="History" hidden></aside><aside class="board-cmt" id="bcmt" aria-label="Comments" hidden></aside><div class="bctx" role="menu" hidden></div></div>
    <dialog class="board-dlg" id="barr" aria-labelledby="barrh"><form method="dialog"><h3 id="barrh">Add an arrow</h3><p class="sub barr-ends"></p><label class="field">Label (optional)<input name="label" maxlength="80" autocomplete="off" autofocus></label>
      <div class="btns"><button class="btn primary" value="add">Add arrow</button><button class="btn" value="cancel">Cancel</button></div></form></dialog>
    <dialog class="board-dlg" id="brm" aria-labelledby="brmh"><form method="dialog"><h3 id="brmh">Remove card</h3><label class="field">Reason (optional)<textarea name="reason" maxlength="500" rows="2"></textarea></label>
      <div class="btns"><button class="btn primary" value="archive" autofocus>Archive</button><button class="btn" value="delete">Delete for good</button><button class="btn" value="cancel">Cancel</button></div></form></dialog>
    <dialog class="board-dlg" id="bdel" aria-labelledby="bdelh"><form method="dialog"><h3 id="bdelh">Remove board</h3><p class="sub">Archiving closes the board with a conclusion. It stays readable, and the agent can learn from it.</p>
      <div class="btns"><button class="btn primary" value="archive" autofocus>Archive</button><button class="btn" value="delete">Delete for good</button><button class="btn" value="cancel">Cancel</button></div></form></dialog>
    <dialog class="board-dlg" id="bact" aria-labelledby="bacth"><form method="dialog"><h3 id="bacth">Raise issue, draft work order or request a permit</h3>
      <label class="field">What<select name="what"><option value="raise_issue">Raise issue</option><option value="create_work_order">Draft work order</option><option value="request_permit">Request permit</option></select></label>
      <label class="field">About<select name="about"></select></label>
      <label class="field" data-part>Part (optional)<select name="part"></select></label><label class="field" data-wo>Work order (optional)<select name="wo"></select></label>
      <label class="field">Title<input name="ttl" maxlength="200" autocomplete="off" required></label>
      <label class="field" data-pri>Priority<select name="priority"><option>P1</option><option>P2</option><option selected>P3</option><option>P4</option></select></label>
      <p class="sub">Made as you, with your clearance. It goes on this board only if everyone on the board may see it. Undo or removing its card never cancels it.</p>
      <div class="btns"><button class="btn primary" value="ok">Submit</button><button class="btn" value="cancel" formnovalidate>Cancel</button></div></form></dialog>
    <dialog class="board-dlg" id="bassign" aria-labelledby="bassignh"><form method="dialog"><h3 id="bassignh">Assign work order</h3><p class="sub bassign-wo"></p>
      <label class="field">Search people who may open this board<input name="q" autocomplete="off" maxlength="60"></label><label class="field">Assignee<select name="who" required></select></label>
      <label class="field">Window (optional)<input name="win" maxlength="120" autocomplete="off"></label><p class="sub">Assigned as you, through schedule_work; the server's rules decide.</p>
      <div class="btns"><button class="btn primary" value="ok">Assign</button><button class="btn" value="cancel" formnovalidate>Cancel</button></div></form></dialog>
    <dialog class="board-dlg" id="badd" aria-labelledby="baddh"><form method="dialog"><h3 id="baddh"></h3><div class="badd-body"></div><div class="btns"><button class="btn" value="cancel">Cancel</button></div></form></dialog></div>`;
  const $ = (s) => el.querySelector(s), vp = $(".board-vp"), layer = $(".board-layer"), hist = $(".board-hist"), svg = $(".board-arrows"), pick = $(".board-pick");
  const open = () => b.status === "open";

  // glide: a followed view eases in (none with reduced motion, by the global rule); a presenter's view goes to followers
  const apply = (glide = false) => {
    layer.classList.toggle("glide", glide === true);
    layer.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.k})`;
    vp.style.backgroundPosition = `${v.tx}px ${v.ty}px`;
    vp.style.backgroundSize = `${24 * v.k}px ${24 * v.k}px`;
    sendView();
  };
  const place = (x) => { Object.assign(x.el.style, { left: `${x.card.x}px`, top: `${x.card.y}px`, width: `${x.card.w}px`, height: `${x.card.h}px` }); drawSoon(); };
  const fit = () => { v = fitView(b.cards, vp.clientWidth, vp.clientHeight); apply(); };

  // One operation, sent with the version the client saw; the reply, or false. record: a success with an inverse becomes an
  // undo step (ruling 17). An undo or redo sends the version its step was last applied at, so a card someone else has
  // removed since gets the server's 409 "no longer on the board" rather than "no card".
  async function send(op, { record = true, version = b.version, verb = "" } = {}) {
    const before = b;
    try {
      const next = await api(`/api/boards/${enc(b.id)}/ops`, { method: "POST", body: { ...op, version } });
      if (disposed) return next;
      update(next);
      const inv = record && inverseOp(before, op, next);
      if (inv) { undo.push({ undo: inv, redo: redoOf(op, next), version: next.version }); undoSay(); }
      return next;
    } catch (e) {
      if (disposed) return false;
      // 404: the board was deleted or raised above me while open, so it leaves the screen
      if (e.status === 404) { if (!gone) { gone = true; onGone(); } return false; }
      toast(verb ? `Can't ${verb}: ${e.message}` : e.message); if (e.status === 409) refetch(); return false;
    }
  }
  // ---- undo and redo of my own edits: 50 steps, this tab only, each sent as an ordinary operation ----
  const undo = createUndo(50);
  function undoSay() {
    for (const [k, can] of [["undo", undo.canUndo()], ["redo", undo.canRedo()]]) $(`[data-b="${k}"]`).setAttribute("aria-disabled", String(!can || !open()));
  }
  async function step(redo) {
    if (!open()) return;
    const s = redo ? undo.redo() : undo.undo();
    if (!s) return;
    undoSay();
    const next = await send(redo ? s.redo : s.undo, { record: false, version: s.version, verb: redo ? "redo" : "undo" });
    if (next) s.version = next.version; else undo.drop(s); // refused: toasted (and refetched on a 409), and gone
    undoSay();
  }
  async function refetch() {
    try { const next = await api(`/api/boards/${enc(b.id)}`); if (!disposed) update(next); }
    catch (e) { if (e.status === 404 && !gone && !disposed) { gone = true; onGone(); } }
  }

  // ---- card bodies ----
  async function renderRecord(x) {
    const ids = x.card.ref.ids, ps = await Promise.all(ids.map((id) => api(`/api/objects/${enc(id)}?level=${enc(b.minClearance)}`).catch(() => null)));
    // an assignee is named from my own view (no ?level=), so only someone whose view holds that person sees the name
    const pids = [...new Set(ps.map((p) => p?.object.assigneeId).filter(Boolean))];
    const names = new Map(await Promise.all(pids.map(async (pid) => [pid, (await api(`/api/objects/${enc(pid)}`).catch(() => null))?.object.name ?? null])));
    x.el.querySelector("[data-ask]").hidden = !ps.some((p) => p && canAssess(p));
    x.body.innerHTML = recordHtml(ids.map((id, i) => ({ id, object: ps[i]?.object || null, who: names.get(ps[i]?.object.assigneeId) ?? null })), esc)
      + (canAssign(ps) && open() ? `<div class="btns"><button class="btn" type="button" data-assign aria-haspopup="dialog">Assign…</button></div>` : "");
  }
  // assign a work order from its card (Phase C ruling 9): the mention search's people, then schedule_work as me
  function openAssign(x) {
    if (!open()) return;
    const dlg = $("#bassign"), f = dlg.querySelector("form"), wo = x.card.ref.ids[0];
    dlg.querySelector(".bassign-wo").textContent = wo;
    let t = 0;
    const find = async () => {
      const ps = await api(`/api/boards/${enc(b.id)}/people?q=${enc(f.q.value.trim())}`).catch(() => []);
      f.who.innerHTML = ps.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(String(p.role).replace(/_/g, " "))}</option>`).join("");
    };
    f.q.value = ""; f.win.value = ""; find();
    f.q.oninput = () => { clearTimeout(t); t = setTimeout(find, 250); };
    dlg.returnValue = "";
    dlg.onclose = async () => {
      if (dlg.open) return;
      dlg.onclose = null; clearTimeout(t);
      if (dlg.returnValue !== "ok" || !f.who.value) { x.el.focus(); return; }
      try {
        await api("/api/actions/schedule_work", { method: "POST", body: { params: { workOrderId: wo, assigneeId: f.who.value, ...(f.win.value.trim() ? { window: f.win.value.trim() } : {}) } } });
        if (!disposed) toast(`${wo} assigned`);
      } catch (e) { if (!disposed) toast(e.message); }
      if (!disposed) x.el.focus();
    };
    dlg.showModal();
  }
  function renderNote(x) {
    const ta = document.createElement("textarea");
    ta.setAttribute("aria-label", "Note text"); ta.maxLength = 4000; ta.value = x.card.opts?.text || ""; ta.readOnly = !open();
    let t = 0;
    const flush = () => { clearTimeout(t); if (ta.value !== (x.card.opts?.text || "")) send({ op: "note_text", id: x.card.id, text: ta.value }); };
    ta.addEventListener("input", () => { clearTimeout(t); t = setTimeout(flush, 800); });
    ta.addEventListener("blur", flush);
    x.flush = flush;
    x.body.replaceChildren(ta);
  }
  // sheet and cad: drawn at the board's level (?level=), so a lower board never shows what is above it
  const mark = (x, tags) => {
    x.body.querySelectorAll(".sel").forEach((n) => n.classList.remove("sel"));
    for (const t of tags) x.body.querySelectorAll(`[data-tag="${CSS.escape(t)}"]`).forEach((n) => n.classList.add("sel"));
  };
  async function renderSheet(x) {
    x.body.classList.add("bsheet");
    try {
      const sh = await api(`/api/plant/${x.card.kind === "cad" ? "cad" : "sheets"}/${enc(x.card.ref.sheet)}?level=${enc(b.minClearance)}`);
      x.body.innerHTML = sh.svg; // our own SVG, every value escaped by the renderer
      x.tags = sh.tags || {};
      mark(x, tagsFor(x.tags, x.card.ref.ids));
      x.src.textContent = cardSource(x.card.kind, sh);
    } catch (e) { x.body.textContent = e.message; }
  }
  // a tag picked on one sheet or CAD card is selected on every drawing card that draws it, and shown in the live 3D card
  function selectTag(a, tag) {
    const id = cards.get(a.dataset.id)?.tags?.[tag];
    for (const x of cards.values()) if (DRAWN.includes(x.card.kind) && x.body.querySelector(`[data-tag="${CSS.escape(tag)}"]`)) mark(x, [tag]);
    if (live && id) { live.view.highlight([id]); live.view.select(id); live.view.frame([id], FRAME); }
    lastSel = id ? [id] : []; sendView(); // a presenter's followers see the selection too
  }
  // model3d: one live at a time; the others show a labelled placeholder, and under it a still of what the card showed when
  // it was last live, while its view is unchanged (ruling 18: in this tab's memory only, never sent or saved)
  let live = null, plant = null;
  const stills = new Map(); // card id -> { url, view }
  const viewOf = (c) => c.opts?.view || "physical";
  // the plant reply at the board's level, shared by the live view and every 3D card's source line
  const plantData = () => {
    if (plant?.level === b.minClearance) return plant.p;
    const p = Promise.all([api(`/api/plant?level=${enc(b.minClearance)}`), api(`/api/map?level=${enc(b.minClearance)}`)]);
    p.catch(() => { if (plant?.p === p) plant = null; }); // a failed read is tried again, not cached
    plant = { level: b.minClearance, p };
    return p;
  };
  function renderModel(x) {
    x.body.classList.remove("live3d");
    x.body.innerHTML = `<button class="btn b3d-show"></button>`;
    const s = stills.get(x.card.id);
    if (s) x.body.append(Object.assign(document.createElement("img"), { className: "b3d-still", alt: `3D still of ${x.card.ref.ids.join(", ")}, ${s.view} view`, src: s.url }),
      Object.assign(document.createElement("p"), { className: "bprov b3d-cap", textContent: "Still from this session" }));
    x.src.textContent = cardSource("model3d");
    plantData().then(([d]) => { x.src.textContent = cardSource("model3d", d.model); }, () => {});
    x.body.querySelector("button").addEventListener("click", () => showLive(x).catch((e) => toast(e.message)));
    x.open = () => showLive(x).catch((e) => toast(e.message));
    applyView(x);
  }
  // The card's view on its header switch, its placeholder label, and the live view (setMode, never a remount).
  function applyView(x) {
    const view = viewOf(x.card);
    // a still shows the view it was taken in: once the card's view changes, the placeholder stands alone
    if (stills.get(x.card.id)?.view !== view && stills.delete(x.card.id)) x.body.querySelectorAll(".b3d-still, .b3d-cap").forEach((n) => n.remove());
    x.el.querySelectorAll("[data-view]").forEach((n) => { n.setAttribute("aria-pressed", String(n.dataset.view === view)); n.disabled = !open(); });
    const show = x.body.querySelector(".b3d-show");
    if (show) show.textContent = `3D · ${x.card.ref.ids.join(", ")} · ${VIEW[view]} view · Show live`;
    if (live?.x === x) live.view.setMode(view);
  }
  function setView(x, view) {
    if (!open() || view === viewOf(x.card)) return;
    x.card = { ...x.card, opts: { ...x.card.opts, view } };
    applyView(x);
    send({ op: "set_card_view", id: x.card.id, view }).then((ok) => ok || refetch()); // a refusal puts the board's view back
  }
  async function showLive(x) {
    if (live?.x === x) return;
    if (live) {
      const y = live.x, url = live.view.still();
      if (url) stills.set(y.card.id, { url, view: live.view.mode });
      y.dispose(); if (cards.get(y.card.id) === y) renderModel(y);
    }
    const { mountPlant, webglAvailable } = await import("/plant.js");
    if (!webglAvailable()) { x.body.textContent = "3D isn't available on this device"; return; }
    x.body.textContent = "Loading 3D…";
    const [d, m] = await plantData();
    if (cards.get(x.card.id) !== x || live) return; // removed, or another went live, meanwhile
    x.body.innerHTML = ""; x.body.classList.add("live3d");
    const view = mountPlant(x.body, { ...d, zones: m.zones }, { mode: viewOf(x.card) });
    live = { x, view };
    x.dispose = () => { view.dispose(); if (live?.x === x) live = null; x.dispose = null; };
    view.highlight(x.card.ref.ids); view.select(x.card.ref.ids[0]); view.frame(x.card.ref.ids, FRAME);
  }
  // trend: a spark per sensor with its latest value and source, over the card's window (ref.window, shared by everyone
  // on an open board; local to the viewer on a closed one); refreshed on clock events (throttled in onEvent)
  const setWin = (x, w) => { x.win = w; x.body.querySelectorAll("[data-win]").forEach((n) => n.setAttribute("aria-pressed", String(n.dataset.win === w))); renderTrend(x); };
  async function renderTrend(x, tick = false) {
    x.meta ||= {};
    if (!x.rows) {
      x.win = x.card.ref.window || "24h";
      x.body.innerHTML = `<div class="bwin" role="group" aria-label="Window">${Object.entries(WINDOW).map(([k, l]) => `<button class="btn" data-win="${k}" aria-pressed="${k === x.win}">${l}</button>`).join("")}</div><div class="btrend-rows"></div>`;
      x.rows = x.body.lastChild;
      x.body.addEventListener("click", (e) => {
        const w = e.target.closest("[data-win]")?.dataset.win;
        if (!w || w === x.win) return;
        setWin(x, w);
        if (open()) send({ op: "set_card_window", id: x.card.id, window: w }).then((ok) => ok || refetch()); // a refusal puts the board's window back
      });
    }
    // shortcut: a 7 d Historian read is ~100 MCP calls, so the clock doesn't repeat it; pick the window again to refresh
    if (tick && (x.busy || x.win === "7d")) return;
    const win = x.win, seq = (x.seq = (x.seq || 0) + 1);
    x.busy = true;
    if (!tick) x.rows.innerHTML = `<p class="meta" role="status">Loading ${WINDOW[win]}${win === "7d" ? " (a Historian week can take a minute)" : ""}…</p>`;
    const replies = [];
    const rows = await Promise.all(x.card.ref.ids.map(async (id) => {
      try {
        const o = (x.meta[id] ||= (await api(`/api/objects/${enc(id)}?level=${enc(b.minClearance)}`)).object);
        const t = await api(`/api/telemetry/${enc(id)}?window=${win}&source=auto&level=${enc(b.minClearance)}`), last = t.values.at(-1);
        replies.push(t);
        const alarm = last != null && ((o.alarmHi != null && last > o.alarmHi) || (o.alarmLo != null && last < o.alarmLo));
        const step = Math.ceil(t.values.length / 360) || 1; // a week is 10 080 points; the spark needs a few hundred
        return `<div class="btrend"><div class="row"><span>${esc(o.name || id)}</span><b>${esc(last ?? "—")} ${esc(o.unit || "")}${alarm ? " · alarm" : ""}</b></div>${spark(t.values.filter((_, i) => i % step === 0), alarm)}<p class="bprov">${esc(cardSource("trend", { t, win }))}</p></div>`;
      } catch { return `<p class="meta">${esc(id)} is not visible to you.</p>`; }
    }));
    if (seq !== x.seq) return; // a newer window was picked meanwhile
    x.busy = false;
    x.rows.innerHTML = rows.join("");
    // what the clock's next tick checks (trendDue): held only if every sensor's window was
    x.reply = { at: Date.now(), source: replies.some((t) => t.source === "historian") ? "historian" : "wateros", fallback: replies.find((t) => t.fallback)?.fallback, held: replies.length > 0 && replies.every((t) => t.held), to: replies[0]?.to };
  }
  // spec: the asset's datasheet at the board's level, each measure's latest field reading against its band
  async function renderSpec(x) {
    const id = x.card.ref.ids[0], lv = enc(b.minClearance);
    try {
      const d = await api(`/api/assets/${enc(id)}/specs?level=${lv}`);
      const rows = d.specs.map((s) => {
        const r = s.latest, st = bandState(s, r?.value);
        return `<tr><td><b>${esc(s.partName)}</b><div>${esc(s.measure)}</div>${s.step != null ? `<div class="meta">Step ${esc(s.step)}: ${esc(s.stepText || "")}</div>` : ""}</td>
          <td>${esc(s.lo)} / ${esc(s.target ?? "–")} / ${esc(s.hi)} ${esc(s.unit)}</td>
          <td>${r ? `${esc(r.value)} ${esc(r.unit || s.unit)}<div class="bst ${st.state}">${esc(st.text)}</div><div class="meta">${esc(String(r.at).slice(0, 10))}</div>` : `<span class="meta">${st.text}</span>`}</td></tr>`;
      }).join("");
      const srcs = [...new Set(d.specs.flatMap((s) => [...(s.sourceRefs || []).map((r) => `${r.title}${r.at ? ` (${String(r.at).slice(0, 10)})` : ""}`), ...(s.sources || []).map((c) => c.title)]))];
      x.body.innerHTML = `<p class="meta">${esc(d.asset.positionTag || id)}${d.asset.template ? ` · ${esc(d.asset.template.replace(/_/g, " "))}` : ""}</p>${rows ? `<table class="bspec"><thead><tr><th scope="col">Part · measure · step</th><th scope="col">Band lo / target / hi</th><th scope="col">Latest</th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="empty">No specs for this asset.</p>`}
        <p class="bprov">${esc(cardSource("spec", { sources: srcs }))}</p>`;
    } catch { x.body.innerHTML = `<p class="meta">${esc(id)} is gone, or not visible to you.</p>`; }
  }
  // ---- assessments: the Assess menu on a card, the assessment card, and Show on board ----
  async function openAssess(x) {
    const btn = x.el.querySelector("[data-ask]"), pane = x.el.querySelector(".bask"), opening = pane.hidden;
    pane.hidden = !opening; btn.setAttribute("aria-expanded", String(opening));
    if (!opening) return;
    pane.innerHTML = `<p class="meta" role="status">Finding what fits…</p>`;
    const lv = enc(b.minClearance), many = x.card.ref.ids.length > 1, opts = [];
    for (const id of x.card.ref.ids) {
      try {
        let p = await api(`/api/objects/${enc(id)}?level=${lv}`);
        if (p.object.type === "MachinePlacement" && p.object.positionId) p = await api(`/api/objects/${enc(p.object.positionId)}?level=${lv}`);
        if (!canAssess(p)) continue;
        const sid = subjectId(p);
        const o = sid === p.object.id ? p.object : (await api(`/api/objects/${enc(sid)}?level=${lv}`)).object;
        for (const k of assessKinds(o)) opts.push(`<button class="btn" data-assess="${esc(k)}" data-subject="${esc(sid)}">${esc(KIND_LABEL[k])}${many ? ` · ${esc(sid)}` : ""}</button>`);
      } catch { /* not visible at the board's level: nothing to offer for it */ }
    }
    if (pane.hidden) return;
    pane.innerHTML = opts.join("") || `<p class="meta">Nothing on this card to assess.</p>`;
    pane.querySelector("button")?.focus();
  }
  async function runAssess(x, kind, subject) {
    const pane = x.el.querySelector(".bask"), st = document.createElement("p");
    if (!open() || pane.querySelector("[aria-busy]")) return;
    st.className = "meta"; st.setAttribute("role", "status"); st.setAttribute("aria-busy", "true");
    st.textContent = `Running ${KIND_LABEL[kind]}…${kind === "rca" ? " An RCA can take a few seconds." : ""}`;
    pane.querySelectorAll("button").forEach((n) => { n.disabled = true; });
    pane.append(st);
    try {
      // a trend card's anomaly runs over the window the card shows
      const next = await api(`/api/boards/${enc(b.id)}/assess`, { method: "POST", body: { kind, subjectId: subject, ...(x.card.kind === "trend" && x.win ? { window: x.win } : {}) } });
      if (disposed) return;
      update(next);
      pane.hidden = true; x.el.querySelector("[data-ask]").setAttribute("aria-expanded", "false");
      // the server lands the card at the board's corner; it goes beside the card it was run from
      const made = next.cards.find((c) => c.id === next.cardId);
      if (made) { const at = freeSpot([...cards.values()].map((c) => c.card).filter((c) => c.id !== made.id), { x: x.card.x + x.card.w + 20, y: x.card.y, w: made.w, h: made.h }); await send({ op: "move_card", id: made.id, ...at, w: made.w, h: made.h }, { record: false }); cards.get(made.id)?.el.focus(); } // part of the assessment, which isn't undoable
    } catch (e) {
      if (disposed) return;
      // 404: the board may be gone (refetch leaves the screen, as send does), or only the subject is
      if (e.status === 404) await refetch();
      if (!gone && !disposed) toast(e.message);
    } finally { st.remove(); pane.querySelectorAll("button").forEach((n) => { n.disabled = false; }); }
  }
  // ---- raise an issue or draft a work order (plan phase 5): the card's objects, the selected tag first on a drawing ----
  async function openAct(x) {
    if (!open()) return;
    const lv = enc(b.minClearance), sel = DRAWN.includes(x.card.kind) && lastSel[0] && Object.values(x.tags || {}).includes(lastSel[0]) ? [lastSel[0]] : [];
    const subs = [];
    for (const id of [...new Set([...sel, ...x.card.ref.ids])].slice(0, 6)) {
      try {
        let p = await api(`/api/objects/${enc(id)}?level=${lv}`);
        if (p.object.type === "MachinePlacement" && p.object.positionId) p = await api(`/api/objects/${enc(p.object.positionId)}?level=${lv}`);
        subs.push(actDraft(p));
      } catch { /* not visible at the board's level: nothing to offer for it */ }
    }
    if (disposed) return;
    if (!subs.length) { toast("Nothing on this card to raise an issue about."); return; }
    const dlg = $("#bact"), f = dlg.querySelector("form");
    f.about.innerHTML = subs.map((s, i) => `<option value="${i}">${esc(s.label)}${s.assetId ? (s.assetId === s.label ? "" : ` · ${esc(s.assetId)}`) : " · no asset"}</option>`).join("");
    f.what.value = "raise_issue"; f.priority.value = "P3"; f.ttl.value = subs[0].title;
    const pri = dlg.querySelector("[data-pri]"), partF = dlg.querySelector("[data-part]"), woF = dlg.querySelector("[data-wo]");
    const sync = () => { pri.hidden = f.what.value !== "create_work_order"; partF.hidden = f.what.value !== "raise_issue"; woF.hidden = f.what.value === "create_work_order"; };
    sync(); f.what.onchange = sync;
    // the part and the work order to link (Phase C ruling 8): the card's parts, else the asset's, and its open work orders,
    // from asset_context at the board's level
    const links = async () => {
      const s = subs[Number(f.about.value)], opt = (v, l) => `<option value="${esc(v)}">${esc(l)}</option>`;
      const ctx = s.assetId ? await api(`/api/assets/${enc(s.assetId)}/context?level=${lv}`).catch(() => null) : null;
      const onCard = (ctx?.parts || []).filter((p) => x.card.ref.ids.includes(p.id));
      f.part.innerHTML = opt("", "None") + (onCard.length ? onCard : ctx?.parts || []).map((p) => opt(p.id, p.name)).join("");
      f.wo.innerHTML = opt("", "None") + (ctx?.openWork || []).map((w) => opt(w.id, `${w.id}${w.title ? ` · ${w.title}` : ""}`)).join("");
    };
    await links();
    if (disposed) return;
    // a title the person hasn't touched follows the object they pick
    f.about.onchange = () => { if (subs.some((s) => s.title === f.ttl.value)) f.ttl.value = subs[Number(f.about.value)].title; links(); };
    dlg.returnValue = ""; // Escape keeps the last returnValue
    dlg.onclose = async () => {
      if (dlg.open) return; // a close still queued from a quick cancel is not this choice
      dlg.onclose = null;
      if (dlg.returnValue !== "ok") { x.el.focus(); return; }
      const action = f.what.value, s = subs[Number(f.about.value)];
      try {
        const next = await api(`/api/boards/${enc(b.id)}/act`, { method: "POST", body: { action, title: f.ttl.value, assetId: s.assetId, from: x.card.id, ...(action === "create_work_order" ? { priority: f.priority.value } : {}), partId: f.part.value || null, workOrderId: f.wo.value || null } });
        if (disposed) return;
        update(next);
        toast(next.note || `${next.made} ${{ raise_issue: "raised", create_work_order: "drafted", request_permit: "requested" }[action]} and added to the board`);
        (cards.get(next.cardId) || x).el.focus();
      } catch (e) {
        if (disposed) return;
        if (e.status === 404) await refetch();
        if (!gone && !disposed) toast(e.message);
      }
    };
    dlg.showModal();
  }
  function renderAssessment(x) {
    const r = x.card.opts?.result;
    if (!r) { x.body.innerHTML = `<p class="meta">No result on this card.</p>`; return; }
    x.body.innerHTML = `${assessHtml(r, esc)}<div class="btns"><button class="btn" data-show>Show on board</button></div><div class="bmiss" aria-live="polite"></div>`;
  }
  // marks the evidence tags on every drawing card and in 3D, then lists what is cited but not on the board
  function showOnBoard(x) {
    const r = x.card.opts.result, tags = r.evidence?.tags || [], ids = new Map();
    for (const y of cards.values()) if (DRAWN.includes(y.card.kind)) { mark(y, tags); for (const t of tags) if (y.tags?.[t]) ids.set(t, y.tags[t]); }
    // a drawing's own tag -> 3D id map, else the position's id (an evidence tag is a position tag, src/assess.mjs)
    const list = tags.map((t) => ids.get(t) || `POS-${t}`);
    for (const y of cards.values()) {
      if (y.card.kind !== "model3d") continue;
      if (live?.x === y) { live.view.highlight(list); live.view.caption(null); list.forEach((id, i) => live.view.caption(id, `Evidence: ${tags[i]}`)); if (list.length) live.view.frame(list); continue; }
      const m = y.body.querySelector(".bmark") || y.body.appendChild(Object.assign(document.createElement("p"), { className: "bmark" }));
      m.textContent = tags.length ? `Evidence: ${tags.join(", ")}` : "";
    }
    drawMissing(x);
  }
  function drawMissing(x) {
    const pane = x.body.querySelector(".bmiss");
    if (!pane) return;
    const miss = missingEvidence(x.card.opts.result, b.cards), sig = JSON.stringify([miss, open()]);
    if (sig === x.missSig) return; // unchanged: keep the list, and the focus in it
    x.miss = miss; x.missSig = sig;
    pane.innerHTML = x.miss.length ? `<p class="bh">Evidence not on the board</p><ul class="bli">${x.miss.map((m, i) => `<li><button class="linkbtn" data-addev="${i}"${open() ? "" : " disabled"}>Add ${esc(m.label)}</button></li>`).join("")}</ul>`
      : `<p class="meta">All cited evidence is on the board.</p>`;
  }
  async function addEvidence(x, i) {
    const m = x.miss?.[i];
    if (!m || !open()) return;
    const [w, h] = { trend: [340, 200], spec: [340, 320] }[m.kind] || [340, 220];
    if (await send({ op: "add_card", card: { kind: m.kind, ref: m.ref, ...freeSpot([...cards.values()].map((c) => c.card), { x: x.card.x + x.card.w + 20, y: x.card.y, w, h }) } })) {
      drawMissing(x);
      (x.body.querySelector("[data-addev]") || x.body.querySelector("[data-show]"))?.focus();
    }
  }
  // figure: the asset's anatomy page read at the board's level, sandboxed as in the Asset Workbench (allow-scripts without
  // allow-same-origin: an opaque origin, so the page can't reach the app's DOM, cookies or API). It lights the card's first
  // part; a part picked on it is named under it with the Workbench link (Phase D ruling 7).
  async function renderFigure(x) {
    const id = x.card.ref.ids[0];
    x.body.classList.add("bfigb");
    x.src.textContent = cardSource("figure");
    try {
      const m = await api(`/api/assets/${enc(id)}/model?level=${enc(b.minClearance)}`);
      if (!m.figure?.page?.startsWith("/figures/")) throw new Error("no figure");
      const f = Object.assign(document.createElement("iframe"), { className: "bfig", title: `${m.asset.positionTag || id} figure` });
      f.setAttribute("sandbox", "allow-scripts"); f.setAttribute("loading", "lazy");
      f.src = m.figure.page;
      const pick = Object.assign(document.createElement("p"), { className: "bprov bfig-pick" });
      pick.setAttribute("role", "status");
      x.body.replaceChildren(f, pick);
      if (x.card.opts?.parts?.length) f.addEventListener("load", () => f.contentWindow?.postMessage({ type: "anatomy:select", part: m.figure.lights[x.card.opts.parts[0]] }, "*"));
      x.dispose?.();
      const onMsg = (e) => {
        if (e.source !== f.contentWindow || e.data?.type !== "anatomy:pick") return;
        const p = figurePick(m, e.data.part);
        pick.innerHTML = p ? `${esc(p.name)} · <a href="${esc(p.href)}">Open isolated in the Workbench</a>` : "";
      };
      addEventListener("message", onMsg);
      x.dispose = () => { removeEventListener("message", onMsg); x.dispose = null; };
    } catch { x.body.innerHTML = `<p class="meta">${esc(id)} is gone, has no figure, or is not visible to you.</p>`; }
  }
  // procedure (2026-11-20 plan, Phase B rulings 9–10): the asset's released steps at the board's level. Start job and the
  // ticks run as me through the actions: no board operation, nothing about the job on the board, so the agent never reads it.
  async function renderProcedure(x) {
    const [pid, aid] = x.card.ref.ids;
    try {
      const ctx = await api(`/api/assets/${enc(aid)}/context?level=${enc(b.minClearance)}`), pr = ctx.procedure;
      if (!pr) throw new Error("no released procedure");
      // my running job on this asset, read at my own view, whichever work order it is on; else the open ones to start
      // someone else's job under way is a line, never a Start; a supervisor may abandon it if their view holds it (review 2, M-2)
      const exs = await api("/api/executions"), { ex: ex0, wo, start, busy } = jobChoice(ctx.openWork, exs.filter((e) => e.personId === me.id), ctx.asset.id, ctx.underWay);
      const ex = ex0 && withQueued(ex0, offline?.queued() || []); // my ticks waiting to sync show as queued (Phase D ruling 16)
      const next = ex?.steps.find((s) => s.state === "todo")?.step ?? null;
      const stale = busy && LEVELS.indexOf(me.clearance) >= LEVELS.indexOf("supervisor") ? exs.find((e) => e.workOrderId === busy && e.state === "running") : null;
      Object.assign(x, { wo, ex, stale, note: ex && { assetId: ctx.asset.id, procedureId: pr.id, step: next, executionId: ex.id } });
      const done = ex ? ex.steps.filter((s) => s.state === "done").length : 0;
      x.body.innerHTML = `<p class="meta">${esc(ctx.asset.tag || aid)} · ${esc(pr.title)} v${esc(pr.version)}${pr.id !== pid ? ` · released since this card was added, over ${esc(pid)}` : ""}</p>
        ${ex ? `<p class="meta" role="status">Your job on ${esc(wo)}: ${done} of ${ex.steps.length} steps done</p>` : busy ? `<p class="meta" role="status">A job is under way on ${esc(busy)}. One job runs on an asset at a time.</p>${stale ? `<div class="btns"><button class="btn" type="button" data-abandon>Abandon job</button></div>` : ""}` : !start.length ? `<p class="meta">No open work order on this asset.</p>`
          : `${start.length > 1 ? `<p class="meta">${start.length} open jobs here. Pick the one you are starting:</p>` : ""}<div class="btns">${start.map((id) => `<button class="btn${start.length === 1 ? " primary" : ""}" type="button" data-start="${esc(id)}">Start job · ${esc(id)}</button>`).join("")}</div><p class="meta">One job runs on an asset at a time.</p>`}
        ${procedureHtml(procedureRows(pr, ctx.specs, ex), esc, { next })}
        ${ex ? `<form class="bnote-f" data-note><label class="field">At step <select data-note-step>${pr.steps.map((s) => `<option value="${esc(s.step)}"${s.step === (next ?? pr.steps.at(-1).step) ? " selected" : ""}>${esc(s.step)}. ${esc(String(s.text).slice(0, 60))}</option>`).join("")}</select></label><label class="field">Field note<textarea rows="2" maxlength="2000" required></textarea></label><div class="btns"><button class="btn" type="submit">Add field note</button></div></form>` : ""}<p class="bprov">Released procedure · spec bands seeded, synthetic · readings: WaterOS field records · synthetic</p>`;
      if (x.wired) return;
      x.wired = true;
      // a field note at the step (Phase D ruling 16): add_knowledge_note as me; queued when offline
      x.body.addEventListener("submit", async (e) => {
        if (!e.target.matches("[data-note]")) return;
        e.preventDefault();
        const ta = e.target.querySelector("textarea"), text = ta.value.trim(), step = Number(e.target.querySelector("[data-note-step]").value); // any step of the job (Phase E ruling 13)
        if (!text || !x.note) return;
        try {
          const r = await api("/api/actions/add_knowledge_note", { method: "POST", body: { params: { text, ...x.note, step } } });
          ta.value = "";
          toast(r.status === "queued" ? "Field note queued: it syncs when you're back online." : `Field note saved: ${r.decision?.objects?.[0] ?? ""}`);
        } catch (err) { toast(err.message); }
      });
      x.body.addEventListener("click", async (e) => {
        const btn = e.target.closest("[data-start], [data-tick], [data-abandon]");
        if (!btn) return;
        const why = btn.hasAttribute("data-abandon") ? prompt(`Why is the job on ${x.stale.workOrderId} abandoned?`) : null;
        if (btn.hasAttribute("data-abandon") && !why?.trim()) return;
        btn.disabled = true;
        try {
          if (why) await api("/api/actions/abandon_execution", { method: "POST", body: { params: { executionId: x.stale.id, reason: why.trim() } } });
          else if (btn.hasAttribute("data-start")) await api("/api/actions/start_execution", { method: "POST", body: { params: { workOrderId: btn.dataset.start, personId: me.id } } });
          else if ((await api("/api/actions/complete_step", { method: "POST", body: { params: { executionId: x.ex.id, step: Number(btn.dataset.tick), value: x.body.querySelector("[data-val]")?.value.trim() || null } } })).status === "queued") toast(`Step ${btn.dataset.tick} queued: it syncs when you're back online.`);
        } catch (err) { toast(err.message); } // a lock or a refusal: the action's own sentence
        if (!disposed && cards.get(x.card.id) === x) renderProcedure(x);
      });
    } catch { x.body.innerHTML = `<p class="meta">${esc(aid)} is gone, has no released procedure, or is not visible at this board's level.</p>`; }
  }
  // safety (Phase C rulings 1-4): the asset's safety pack at the board's level, read from asset_context like the procedure card
  async function renderSafety(x) {
    const [aid] = x.card.ref.ids;
    try {
      const ctx = await api(`/api/assets/${enc(aid)}/context?level=${enc(b.minClearance)}`);
      x.body.innerHTML = `<p class="meta">${esc(ctx.asset.tag || aid)}${ctx.safety.pack.workOrderId ? ` · for ${esc(ctx.safety.pack.workOrderId)}` : ""}</p>${safetyHtml(ctx.safety.pack, esc)}<p class="bprov">Isolation list, JSA, manuals and MSDS from the CMMS · released procedure · synthetic</p>`;
    } catch { x.body.innerHTML = `<p class="meta">${esc(aid)} is gone or is not visible at this board's level.</p>`; }
  }
  // a chip on a chat card (Phase B ruling 8): its card beside the chat, an ordinary undoable add; nothing goes to Claude
  async function chipAdd(x, chip) {
    if (!open()) return;
    const sub = chipSubject(b), lv = enc(b.minClearance);
    if (!sub) { toast("This board is about no asset yet: add the asset's spec card first."); return; }
    try {
      const ctx = await api(`/api/assets/${enc(sub)}/context?level=${lv}`);
      const wos = chip === "past" ? (await api(`/api/objects/${enc(ctx.asset.id)}?level=${lv}`)).related.workOrders : [];
      const card = chipCard(chip, ctx, wos);
      if (!card) { toast(`${{ past: "No closed jobs", spares: "No parts" }[chip] || "No released procedure"} for ${ctx.asset.tag || ctx.asset.id} at this board's level.`); return; }
      const have = b.cards.find((c) => c.kind === card.kind && c.ref.ids.join() === card.ref.ids.join());
      if (have) { goTo(have.id); return; }
      const next = await send({ op: "add_card", card: { ...card, ...freeSpot(b.cards, { x: x.card.x + x.card.w + 40, y: x.card.y, w: SIZE[card.kind][0], h: SIZE[card.kind][1] }) } });
      if (next) cards.get(`c${next.cardSeq}`)?.el.focus();
    } catch (e) { toast(e.status === 404 ? `${sub} is no asset visible at this board's level.` : e.message); }
  }
  // ---- the agent's cards (Task 4.9): redrawn in place when the board changes (a new turn, a card made or removed) ----
  const who = (id) => cm.nameOf(id); // names from the comments panel's people (ruling 19)
  const redrawn = (x, h) => {
    if (h !== x.html) { x.html = h; return true; }
    return false;
  };
  const addable = (x) => x.body.querySelectorAll("[data-addcite]").forEach((n) => { n.disabled = !open(); });
  function renderAnswer(x) {
    x.redraw = () => { if (redrawn(x, answerHtml(x.card, { esc, nameOf: who, cards: b.cards }))) x.body.innerHTML = x.html; addable(x); };
    x.redraw();
  }
  function renderIdea(x) {
    x.redraw = () => { if (redrawn(x, ideaHtml(x.card, esc))) x.body.innerHTML = x.html; };
    x.redraw();
  }
  function renderChat(x) {
    x.body.classList.add("bchatb");
    const foot = document.createElement("div");
    foot.className = "bask-foot";
    x.body.append(foot);
    x.redraw = () => {
      if (redrawn(x, chatHtml(x.card, { esc, nameOf: who, cards: b.cards, archived: b.archived.map((a) => a.item.id) }))) {
        // a reader at the newest turn stays there; one scrolled back up keeps their place
        const log = x.body.querySelector(".bchat"), end = !log || log.scrollTop + log.clientHeight >= log.scrollHeight - 4, top = log?.scrollTop;
        if (log) log.outerHTML = x.html; else x.body.insertAdjacentHTML("afterbegin", x.html);
        const n = x.body.querySelector(".bchat");
        n.scrollTop = end ? n.scrollHeight : top;
      }
      addable(x);
      x.ask?.update(b);
    };
    x.redraw();
    // the ask form under the thread (ruling 34); a turn goes to /ask, never through send, so it is not undoable
    x.ask = mountAsk(foot, { board: b, chatId: x.card.id, api, toast, onTurn, onChip: (chip) => chipAdd(x, chip), esc });
    x.dispose = () => x.ask.dispose();
  }
  // A turn landed (from a chat's form, or an @agent comment): the board redraws, that chat shows its newest turn and
  // says what the turn put on the board, and every form re-reads the asks left (one count across chats).
  async function onTurn(r) {
    if (r.cards) { const { chatId, made, asksLeft, ...next } = r; update(next); } else await refetch();
    if (disposed) return;
    const x = cards.get(r.chatId), log = x?.body.querySelector(".bchat");
    if (log) log.scrollTop = log.scrollHeight;
    x?.ask.said(madeText(r.made, b.cards, BADGE, r.tried));
    for (const y of cards.values()) y.ask?.refresh();
  }
  // Add to board: the cited record, beside the answer or chat card it was cited in (an ordinary, undoable add)
  async function addCite(x, id) {
    if (!open()) return;
    const next = await send({ op: "add_card", card: { kind: "record", ref: { ids: [id] }, ...freeSpot(b.cards, { x: x.card.x + x.card.w + 40, y: x.card.y, w: 340, h: 220 }) } });
    if (next) cards.get(`c${next.cardSeq}`)?.el.focus();
  }
  // Put on the board: pan to the card a turn made, and focus it
  function goTo(id) {
    const y = cards.get(id);
    if (!y) return;
    v = centreOn(v, y.card, vp.clientWidth, vp.clientHeight); apply(true);
    y.el.focus({ preventScroll: true });
  }
  const RENDER = { record: renderRecord, note: renderNote, sheet: renderSheet, cad: renderSheet, model3d: renderModel, trend: renderTrend, spec: renderSpec, assessment: renderAssessment, figure: renderFigure, answer: renderAnswer, idea: renderIdea, chat: renderChat, safety: renderSafety, procedure: renderProcedure };
  const render = (x) => (RENDER[x.card.kind] || ((y) => { y.body.textContent = `${BADGE[y.card.kind]} · ${labelOf(y.card)}`; }))(x);
  const disposeCard = (x) => { x.dispose?.(); x.el.remove(); };

  function makeCard(c) {
    const a = document.createElement("article");
    a.className = "bcard"; a.tabIndex = 0; a.dataset.id = c.id;
    a.setAttribute("role", "group"); a.setAttribute("aria-label", `${BADGE[c.kind]} card: ${labelOf(c)}`);
    a.innerHTML = `<header class="bcard-h"><span class="bbadge">${esc(BADGE[c.kind])}</span><span class="blabel">${esc(labelOf(c))}</span>${c.kind === "model3d" ? `<span class="bview" role="group" aria-label="View">${Object.entries(VIEW).map(([k, l]) => `<button class="btn" data-view="${k}" aria-pressed="false">${l}</button>`).join("")}</span>` : ""}${ASSESSABLE.includes(c.kind) ? `<button class="btn bask-b" data-ask aria-expanded="false" aria-controls="bask-${esc(c.id)}"${c.kind === "record" ? " hidden" : ""}>Assess</button>` : ""}${ACTABLE.includes(c.kind) ? `<button class="btn bask-b" data-act aria-haspopup="dialog" aria-label="Raise an issue or draft a work order from ${esc(labelOf(c))}">Raise…</button>` : ""}<button class="btn bcm-b" data-cmts aria-controls="bcmt" hidden></button><button class="bx" aria-label="Remove ${esc(labelOf(c))}">✕</button></header>${ASSESSABLE.includes(c.kind) ? `<div class="bask" id="bask-${esc(c.id)}" role="group" aria-label="Assess" hidden></div>` : ""}${c.opts?.agent ? `<p class="bprov bagent">${esc(agentSource(c.opts.agent))}</p>` : ""}<div class="bcard-b"></div>${FOOTED.includes(c.kind) ? `<p class="bprov bcard-src"></p>` : ""}<span class="bcard-rz" aria-hidden="true"></span>`;
    const x = { card: c, el: a, body: a.querySelector(".bcard-b"), src: a.querySelector(".bcard-src"), sig: sigOf(c, b.minClearance) };
    svg.before(a); place(x); render(x); // cards before the arrows in tab order; the arrows paint under them (z-index)
    return x;
  }

  // Re-render by card id: a card whose kind and ref are unchanged keeps its DOM (a live 3D view is not remounted).
  function update(next) {
    const wasOpen = b.status, first = !cards.size && next === board;
    b = next;
    $(".board-title").textContent = b.title;
    $(".board-level").textContent = b.minClearance;
    const closed = $(".board-closed");
    closed.hidden = open();
    closed.textContent = b.conclusion && !open() ? `Closed by ${who(b.conclusion.by)} on ${String(b.conclusion.at).slice(0, 16).replace("T", " ")}: ${b.conclusion.text}` : "Closed";
    el.querySelector(".bboard").classList.toggle("closed", !open());
    for (const k of Object.keys(ADDS)) $(`[data-b="${k}"]`).disabled = !open();
    $('[data-tool="arrow"]').disabled = !open(); // arrows still show on a closed board
    if (!open() && tool === "arrow") setTool("select");
    const menu = $(".bmenu"), ups = raiseLevels(b.minClearance, me.clearance), title = menu.querySelector("[name=t]");
    if (document.activeElement !== title) title.value = b.title;
    menu.querySelector("[name=l]").innerHTML = ups.map((l) => `<option>${esc(l)}</option>`).join("");
    menu.querySelector('[data-m="rename"]').hidden = !open();
    menu.querySelector('[data-m="level"]').hidden = !open() || !ups.length;
    menu.querySelector('[data-m="close"]').hidden = !open();
    menu.querySelector('[data-m="reopen"]').hidden = open();
    menu.querySelector('[data-m="delete"]').hidden = !(me.id === b.createdBy || LEVELS.indexOf(me.clearance) >= LEVELS.indexOf("supervisor"));
    const ids = new Set(b.cards.map((c) => c.id));
    for (const [id, x] of cards) if (!ids.has(id)) { disposeCard(x); cards.delete(id); stills.delete(id); }
    for (const c of b.cards) {
      // a raise redraws data cards at the new level
      const x = cards.get(c.id), sig = sigOf(c, b.minClearance);
      if (x && x.sig === sig) {
        if (drag?.x !== x) { x.card = c; place(x); }
        if (c.kind === "model3d") applyView(x); // a view switched by anyone lands on the live view without a remount
        if (c.kind === "trend" && x.rows && (c.ref.window || "24h") !== x.win) setWin(x, c.ref.window || "24h"); // so does a window
        const ta = c.kind === "note" && x.body.querySelector("textarea");
        if (ta && document.activeElement !== ta) ta.value = c.opts?.text || "";
        if (ta) ta.readOnly = !open();
      } else { if (x) disposeCard(x); cards.set(c.id, makeCard(c)); }
    }
    if (wasOpen !== b.status) for (const x of cards.values()) { const ta = x.card.kind === "note" && x.body.querySelector("textarea"); if (ta) ta.readOnly = !open(); }
    // assessments run, and evidence is added, on an open board only
    for (const x of cards.values()) {
      const ask = x.el.querySelector("[data-ask]");
      const act = x.el.querySelector("[data-act]");
      if (act) act.disabled = !open();
      if (ask) { ask.disabled = !open(); if (!open()) { x.el.querySelector(".bask").hidden = true; ask.setAttribute("aria-expanded", "false"); } }
      if (x.miss) drawMissing(x);
      x.redraw?.(); // a chat's new turn, and what its cites and made cards now are
    }
    cm.update(b); showCounts(); undoSay();
    if (!hist.hidden) drawHistory();
    drawSoon(); pickSay();
    if (first) requestAnimationFrame(fit);
  }

  // ---- arrows: drawn under the cards, edge to edge, following them as they move ----
  // a card on the board or in History (an archived arrow may point at an archived card)
  const cardName = (id) => { const c = b.cards.find((x) => x.id === id) || b.archived.find((a) => a.item.id === id && a.item.from === undefined)?.item; return c ? labelOf(c) : id; };
  function drawArrows() {
    arrowRaf = 0;
    const shown = new Set();
    for (const a of b.arrows || []) {
      const f = cards.get(a.from), t = cards.get(a.to);
      if (!f || !t) continue;
      shown.add(a.id);
      let g = arrowEls.get(a.id);
      if (!g) {
        g = document.createElementNS("http://www.w3.org/2000/svg", "g");
        g.setAttribute("class", "barrow"); g.setAttribute("tabindex", "0"); g.setAttribute("role", "button"); g.dataset.arrow = a.id;
        g.innerHTML = `<line class="bhit"/><line class="bline" marker-end="url(#barrowhd)"/><text class="blbl"/>`;
        svg.append(g); arrowEls.set(a.id, g);
      }
      const l = arrowLine(f.card, t.card);
      for (const n of g.querySelectorAll("line")) for (const k of ["x1", "y1", "x2", "y2"]) n.setAttribute(k, l[k]);
      const tx = g.querySelector("text");
      tx.textContent = a.label || ""; tx.setAttribute("x", l.mx); tx.setAttribute("y", l.my);
      g.setAttribute("aria-label", arrowName(a, labelOf(f.card), labelOf(t.card)));
    }
    for (const [id, g] of arrowEls) if (!shown.has(id)) { g.remove(); arrowEls.delete(id); }
  }
  function drawSoon() { if (!arrowRaf && !disposed) arrowRaf = requestAnimationFrame(drawArrows); }
  // the Arrow tool: pick the card it starts from, then the one it points to (click, or Enter on a focused card)
  function pickSay() {
    if (arrowFrom && !cards.has(arrowFrom)) arrowFrom = null;
    pick.textContent = tool === "comment" ? "Comment: pick the card to comment on (click it, or Enter on it). Escape leaves the tool."
      : tool !== "arrow" ? "" : arrowFrom ? `Arrow from ${labelOf(cards.get(arrowFrom).card)}: pick the card it points to. Escape cancels.` : "Arrow: pick the card it starts from (click it, or Enter on it). Escape leaves the tool.";
    for (const x of cards.values()) x.el.classList.toggle("bpicked", x.card.id === arrowFrom);
  }
  function setTool(t) {
    tool = t; arrowFrom = null;
    el.querySelectorAll("[data-tool]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.tool === t)));
    vp.classList.toggle("panning", tool === "pan"); vp.classList.toggle("picking", tool === "arrow" || tool === "comment");
    pickSay();
  }
  // ---- comments: the right-hand panel takes turns with History (web/board-comments.js) ----
  function showSide(which) {
    hist.hidden = which !== "history"; cmtEl.hidden = which !== "comments";
    $('[data-b="history"]').setAttribute("aria-expanded", String(!hist.hidden));
    $('[data-b="comments"]').setAttribute("aria-expanded", String(!cmtEl.hidden));
    if (!hist.hidden) drawHistory();
  }
  const openComments = (cardId) => { showSide("comments"); cm.focusCard(cardId); };
  function showCounts() {
    for (const x of cards.values()) {
      const n = cmCounts.get(x.card.id) || 0, btn = x.el.querySelector("[data-cmts]");
      btn.hidden = !n; btn.textContent = `${n} comment${n === 1 ? "" : "s"}`;
    }
  }
  function pickArrow(x) {
    if (!open()) return;
    if (!arrowFrom) { arrowFrom = x.card.id; pickSay(); return; }
    if (arrowFrom === x.card.id) { toast("an arrow joins two different cards"); return; }
    const from = arrowFrom, dlg = $("#barr");
    arrowFrom = null; pickSay();
    dlg.querySelector(".barr-ends").textContent = `From ${cardName(from)} to ${labelOf(x.card)}`;
    dlg.querySelector("input").value = "";
    dlg.returnValue = ""; // Escape keeps the last returnValue
    dlg.onclose = async () => {
      if (dlg.open) return; // a close still queued from a quick cancel (it can land after showModal) is not this choice
      dlg.onclose = null; // and runs it once
      const label = dlg.querySelector("input").value.trim();
      if (dlg.returnValue === "add") await send({ op: "add_arrow", from, to: x.card.id, ...(label ? { label } : {}) });
      cards.get(x.card.id)?.el.focus();
    };
    dlg.showModal();
  }

  // ---- remove: Archive (default) or Delete for good; a card, or an arrow ----
  function remove(id, arrow = false) {
    if (!open()) return;
    const dlg = $("#brm");
    dlg.querySelector("h3").textContent = arrow ? "Remove arrow" : "Remove card";
    dlg.querySelector("textarea").value = "";
    dlg.returnValue = ""; // Escape keeps the last returnValue, so a cancel would repeat the previous choice
    dlg.onclose = async () => {
      if (dlg.open) return; // a close still queued from a quick cancel (it can land after showModal) is not this choice
      dlg.onclose = null; // and sends it once
      const how = dlg.returnValue, reason = dlg.querySelector("textarea").value.trim();
      if (how === "archive" && arrow) send({ op: "archive_arrow", id, ...(reason ? { reason } : {}) });
      else if (how === "archive") { const x = cards.get(id); if (live?.x === x) { x.dispose(); render(x); } send({ op: "archive_card", id, ...(reason ? { reason } : {}) }); }
      else if (how === "delete" && confirm(DELETE_ASK)) send({ op: arrow ? "delete_arrow" : "delete_card", id });
      else (arrow ? arrowEls.get(id) : cards.get(id)?.el)?.focus();
    };
    dlg.showModal();
  }
  function drawHistory() {
    const rows = b.archived.slice().reverse();
    // archived holds cards and arrows; an arrow is the one with a from
    const what = (i) => i.from !== undefined ? `<span class="bbadge">arrow</span> <b>${esc(`${cardName(i.from)} → ${cardName(i.to)}`)}</b>${i.label ? ` <span>${esc(i.label)}</span>` : ""}`
      : `<span class="bbadge">${esc(BADGE[i.kind] || i.kind)}</span> <b>${esc(labelOf(i))}</b>`;
    const ar = (i) => (i.from !== undefined ? " data-arrow" : "");
    const cmh = cm.historyHtml(); // archived comments: readable, never restored (ruling 3)
    hist.innerHTML = `<h2>History</h2>${rows.length || cmh ? `<ul class="list">${rows.map((a) => `<li>${what(a.item)}
      <div class="meta">${esc(archivedMeta(a, who))}</div>
      ${open() ? `<div class="btns"><button class="btn" data-restore="${esc(a.item.id)}"${ar(a.item)}>Restore</button><button class="btn" data-del="${esc(a.item.id)}"${ar(a.item)}>Delete for good</button></div>` : ""}</li>`).join("")}${cmh}</ul>` : `<p class="empty">Nothing archived.</p>`}`;
  }
  hist.addEventListener("click", (e) => {
    const r = e.target.closest("[data-restore]"), d = e.target.closest("[data-del]"), arrow = (r || d)?.hasAttribute("data-arrow"), dc = e.target.closest("[data-delcm]");
    if (dc) cm.del(dc.dataset.delcm);
    if (r) send({ op: arrow ? "restore_arrow" : "restore_card", id: r.dataset.restore });
    if (d && confirm(DELETE_ASK)) send({ op: arrow ? "delete_arrow" : "delete_card", id: d.dataset.del });
  });

  // ---- adding: a note, a record from search, a released sheet ----
  // pt: the board point a right-click add was asked at (its top-left), else the view's centre; worked out at add time
  const at = (kind, pt) => { const [w, h] = SIZE[kind], c = toBoard(v, vp.clientWidth / 2, vp.clientHeight / 2); return spotFor([...cards.values()].map((x) => x.card), kind, pt ? pt.x : c.x - w / 2, pt ? pt.y : c.y - h / 2); };
  const addCard = (card, pt) => {
    const was = document.activeElement;
    return send({ op: "add_card", card: { ...card, ...at(card.kind, pt) } })
      .then((next) => { if (!disposed && focusFree(document.activeElement, [was, vp, document.body])) newFocus(next && cards.get(`c${next.cardSeq}`), card.kind)?.focus(); return next; });
  };
  // one add path for the toolbar and the right-click menu
  function addKind(kind, pt) {
    if (kind === "note") addCard({ kind: "note", ref: { ids: [] }, opts: { text: "" } }, pt);
    else if (kind === "chat") addCard({ kind: "chat", ref: { ids: [] } }, pt);
    else addDialog(kind, pt).catch((err) => toast(err.message));
  }
  // a procedure card is the picked asset's released procedure at the board's level, and the asset
  async function addProcedure(id, pt) {
    try {
      const ctx = await api(`/api/assets/${enc(id)}/context?level=${enc(b.minClearance)}`), card = chipCard("sop", ctx);
      if (card) addCard(card, pt); else toast(`No released procedure for ${ctx.asset.tag || id} at this board's level.`);
    } catch (e) { toast(e.message); }
  }
  async function addDialog(kind, pt) {
    const dlg = $("#badd"), body = dlg.querySelector(".badd-body");
    dlg.querySelector("h3").textContent = { record: "Add a record", spec: "Add a spec", model3d: "Add a 3D view", sheet: "Add a sheet", cad: "Add a CAD drawing", figure: "Add a figure", procedure: "Add an asset's procedure" }[kind];
    if (!DRAWN.includes(kind) && kind !== "figure") {
      body.innerHTML = `<label class="field">Search<input type="search" autocomplete="off" maxlength="100"></label>${kind === "record" ? `<div class="btns"><button class="btn" type="button" data-past aria-pressed="false">Past jobs</button></div>` : ""}<ul class="list badd-res" aria-live="polite"></ul>`;
      const inp = body.querySelector("input"), res = body.querySelector(".badd-res");
      typeAhead(inp, (q) => (q ? api(`/api/objects?q=${enc(q)}&level=${enc(b.minClearance)}`).catch(() => []) : []), (list, q) => {
        res.innerHTML = list.filter((o) => canPick(kind, o)).slice(0, 12).map((o) => `<li><button class="srow" value="cancel" data-add="${esc(o.id)}">${searchRowHtml(o, esc)}</button></li>`).join("") || (q ? `<li class="empty">Nothing visible matches.</li>` : "");
      });
      // Past jobs (Phase B ruling 11): the board asset's closed work orders at the board's level, newest first
      body.querySelector("[data-past]")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget, on = btn.getAttribute("aria-pressed") !== "true", sub = chipSubject(b), lv = enc(b.minClearance);
        btn.setAttribute("aria-pressed", String(on)); inp.disabled = on;
        if (!on) { inp.dispatchEvent(new Event("input")); return; }
        let wos = [];
        try { if (sub) wos = lastClosed((await api(`/api/objects/${enc((await api(`/api/assets/${enc(sub)}/context?level=${lv}`)).asset.id)}?level=${lv}`)).related.workOrders); } catch { /* no asset at this level: nothing to list */ }
        res.innerHTML = wos.map((w) => `<li><button class="linkbtn" value="cancel" data-add="${esc(w.id)}">${esc(w.id)} · ${esc(w.title || "")}${w.closed ? ` · closed ${esc(w.closed)}` : ""}</button></li>`).join("") || `<li class="empty">No closed jobs on this board's asset.</li>`;
      });
      res.addEventListener("click", (e) => { const a = e.target.closest("[data-add]"); if (a) (kind === "procedure" ? addProcedure(a.dataset.add, pt) : addCard({ kind, ref: { ids: [a.dataset.add] }, ...(kind === "model3d" ? { opts: { view: "physical" } } : {}) }, pt)); });
    } else {
      // the released model's own lists (P&ID sheets, or its DXF drawings: GA, hydraulic profile), or the anatomy figures
      // (web/figures/index.json, technician-level assets only; the server checks the board's level on add)
      const opts = kind === "figure" ? Object.entries(await api("/figures/index.json")).map(([id, g]) => [id, `${g.positionTag} · ${id}`]).sort((p, q) => p[1].localeCompare(q[1]))
        : (await api(kind === "cad" ? "/api/plant/cad" : "/api/plant/sheets")).map((s) => [s.number, `${s.number} rev ${s.rev}`]);
      const first = kind === "figure" ? figureDefault(opts, chipSubject(b)) : null;
      body.innerHTML = `<label class="field">${{ cad: "Drawing", sheet: "Sheet", figure: "Figure" }[kind]}<select>${opts.map(([val, l]) => `<option value="${esc(val)}"${val === first ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label><div class="btns"><button class="btn primary" value="cancel" data-addsheet>Add</button></div>`;
      body.querySelector("[data-addsheet]").addEventListener("click", () => { const val = body.querySelector("select").value; addCard(kind === "figure" ? { kind, ref: { ids: [val] } } : { kind, ref: { ids: [], sheet: val } }, pt); });
    }
    dlg.showModal();
  }

  // ---- the board menu: rename, raise level, close with conclusion or reopen, delete ----
  const post = (what, body = {}) => api(`/api/boards/${enc(b.id)}/${what}`, { method: "POST", body });
  const menu = $(".bmenu");
  menu.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, m = f.dataset.m;
    if (m === "rename") await send({ op: "set_title", title: f.t.value.trim() });
    if (m === "level" && f.l.value && confirm(`Members below ${f.l.value} will lose this board.`)) await send({ op: "set_level", level: f.l.value });
    if (m === "close") { try { update(await post("close", { conclusion: f.c.value.trim() })); f.c.value = ""; } catch (err) { toast(err.message); } }
    menu.open = false;
  });
  // the agent drafts, the person edits and confirms with Close board (ruling 8): nothing is stored until then
  async function draft(btn) {
    const ta = menu.querySelector('[data-m="close"] textarea');
    btn.disabled = true; btn.textContent = "Drafting…";
    try {
      const d = await post("conclusion-draft");
      if (disposed) return;
      ta.value = d.text; ta.focus();
      toast("Draft from the agent: edit it, then Close board.");
      for (const y of cards.values()) y.ask?.refresh(); // a draft counts one ask
    } finally { btn.disabled = false; btn.textContent = "Draft with the agent"; }
  }
  menu.addEventListener("click", async (e) => {
    const m = e.target.closest("button[data-m]")?.dataset.m;
    try {
      if (m === "reopen") { update(await post("reopen")); menu.open = false; }
      if (m === "draft") await draft(e.target.closest("button"));
      if (m === "delete") {
        // removing a board offers Archive (close with a conclusion) first; Delete for good asks once more (spec §6.9)
        const dlg = $("#bdel"); menu.open = false; dlg.returnValue = "";
        dlg.querySelector('[value="archive"]').hidden = !open(); // a closed board is already archived
        dlg.onclose = async () => {
          if (dlg.open) return; // a close still queued from a quick cancel (it can land after showModal) is not this choice
          dlg.onclose = null; // and runs it once
          if (dlg.returnValue === "archive") { menu.open = true; menu.querySelector('[data-m="close"] textarea')?.focus(); }
          else if (dlg.returnValue === "delete" && confirm(DELETE_ASK)) { try { await post("delete"); gone = true; onGone(); } catch (err) { toast(err.message); } }
        };
        dlg.showModal();
        if (!open()) dlg.querySelector('[value="cancel"]').focus();
      }
    } catch (err) { toast(err.message); }
  });

  // ---- presence, the boardroom and following (rulings 15 and 16): held in the server's memory, never saved ----
  const bb = $(".bboard"), presenting = () => room.presenter === me.id;
  const nameOf = (id) => room.people.find((p) => p.id === id)?.name || id;
  function setRoom(r) {
    const was = room.presenter;
    room = { people: r.people || [], presenter: r.presenter ?? null };
    if (room.presenter !== was) { following = true; lastView = null; showPresented(null); sendView(); } // a new presenter is followed by default
    $(".bppl").innerHTML = avatarsHtml(room.people, room.presenter, esc);
    const pb = $('[data-b="present"]');
    pb.textContent = presenting() ? "Stop presenting" : "Present"; pb.setAttribute("aria-pressed", String(presenting()));
    followSay();
  }
  function followSay() {
    const f = $(".board-follow"), other = !!room.presenter && !presenting(), btn = f.querySelector("button");
    f.hidden = !room.presenter;
    f.querySelector("span").textContent = presenting() ? "You are presenting: people here follow your view." : !other ? "" : following ? `Following ${nameOf(room.presenter)}` : `${nameOf(room.presenter)} is presenting`;
    btn.hidden = !other; btn.textContent = following ? "Stop following" : "Follow";
    bb.classList.toggle("following", other && following);
  }
  // the heartbeat: at mount, every 20 s while the tab is shown, and at once when it is shown again; a 404 leaves the screen
  function beat() {
    if (document.hidden || disposed || gone) return;
    api(`/api/boards/${enc(b.id)}/presence`, { method: "POST", body: {} }).then((r) => { if (!disposed) setRoom(r); },
      (e) => { if (e.status === 404 && !gone && !disposed) { gone = true; onGone(); } });
  }
  const onVis = () => { if (!document.hidden) beat(); };
  const beatT = setInterval(beat, 20000);
  document.addEventListener("visibilitychange", onVis);
  // the presenter sends the view at most every 200 ms: centre and zoom, the last tag picked (ids), the focused card
  function sendView() {
    if (!presenting() || viewT || disposed) return;
    viewT = setTimeout(() => { viewT = 0; if (presenting() && !disposed) post("view", { ...viewCentre(v, vp.clientWidth, vp.clientHeight), sel: lastSel, card: lastCard }).catch(() => {}); }, 200);
  }
  vp.addEventListener("focusin", (e) => {
    const a = e.target.closest?.(".bcard"), x = a && cards.get(a.dataset.id);
    const to = x && !byPointer && revealPan(v, x.card, vp.clientWidth, vp.clientHeight);
    if (to) { v = to; apply(true); } // a key's focus off the surface: the scroll reset undoes the browser's own reveal
    if (x && x.card.id !== lastCard) { lastCard = x.card.id; sendView(); }
  });
  async function present() {
    try { const r = await post("present", { on: !presenting() }); setRoom({ people: room.people, presenter: r.presenter }); }
    catch (err) { toast(err.message); }
  }
  // a follower takes the presenter's view on its own viewport, marks the selection, and outlines the presented card
  function follow(e) {
    lastView = e;
    if (!following || presenting() || e.by !== room.presenter) return;
    v = fromCentre(e, vp.clientWidth, vp.clientHeight); apply(true);
    for (const x of cards.values()) if (DRAWN.includes(x.card.kind) && x.tags) mark(x, tagsFor(x.tags, e.sel || []));
    live?.view.highlight(e.sel || []);
    showPresented(e.card);
  }
  function showPresented(id) {
    for (const x of cards.values()) {
      const on = x.card.id === id, l = x.el.querySelector(".bpres-l");
      x.el.classList.toggle("presented", on);
      if (on && !l) x.el.querySelector(".bbadge").after(Object.assign(document.createElement("span"), { className: "bpres-l", textContent: "Presenter" }));
      if (!on) l?.remove();
    }
  }
  $(".board-follow button").addEventListener("click", () => {
    following = !following; followSay();
    if (following && lastView) follow(lastView); else showPresented(null);
  });
  // a resize (boardroom, a window) keeps the followed area framed, and tells followers the presenter's new centre
  const ro = new ResizeObserver(() => { if (presenting()) sendView(); else if (following && lastView) follow(lastView); });
  ro.observe(vp);
  // Boardroom: the page goes full screen and the board covers the app's header and nav at 125%. The whole page, not
  // .bboard, so toasts outside the board still show; without the Fullscreen API the covering class alone applies.
  function boardroom(on) {
    bb.classList.toggle("boardroom", on);
    const btn = $('[data-b="boardroom"]');
    btn.setAttribute("aria-pressed", String(on)); btn.textContent = on ? "Leave boardroom" : "Boardroom";
    if (on) { showSide(null); if (document.fullscreenEnabled && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); }
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  const onFs = () => { if (!document.fullscreenElement && bb.classList.contains("boardroom")) boardroom(false); }; // Esc leaves both
  document.addEventListener("fullscreenchange", onFs);

  // ---- top bar and rail ----
  el.querySelector(".board-top").addEventListener("click", (e) => {
    const k = e.target.closest("[data-b]")?.dataset.b;
    if (k === "back") history.back();
    else if (Object.hasOwn(ADDS, k)) addKind(k);
    else if (k === "history") showSide(hist.hidden ? "history" : null);
    else if (k === "comments") { if (cmtEl.hidden) openComments(null); else showSide(null); }
    else if (k === "fit") fit();
    else if (k === "offline") offline?.take(b, chipSubject(b));
    else if (k === "share") navigator.clipboard.writeText(location.href).then(() => toast(`Link copied. Only people at ${b.minClearance} or above can open this board.`), () => toast(`Couldn't copy the link: ${location.href}. Only people at ${b.minClearance} or above can open this board.`));
    else if (k === "boardroom") boardroom(!bb.classList.contains("boardroom"));
    else if (k === "present") present();
    else if (k === "undo" || k === "redo") step(k === "redo");
    else if (k === "in" || k === "out") { v = zoomAt(v, v.k * (k === "in" ? 1.25 : 0.8), vp.clientWidth / 2, vp.clientHeight / 2); apply(); }
  });
  $(".board-rail").addEventListener("click", (e) => {
    const t = e.target.closest("[data-tool]");
    if (t) setTool(t.dataset.tool);
  });

  // ---- pointer: pan the surface, drag a card by its header, resize by its corner ----
  let drag = null;
  vp.addEventListener("wheel", (e) => {
    if (e.target.closest(".live3d")) return; // the live 3D view zooms itself
    const sc = e.target.closest(".bcard-b textarea, .bchat, .bcard-b");
    if (sc && !e.ctrlKey && canScroll(sc, e.deltaX, e.deltaY)) return; // a card with more to show scrolls first; a pinch (ctrl) still zooms
    e.preventDefault();
    const r = vp.getBoundingClientRect();
    v = zoomAt(v, v.k * Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); apply();
  }, { passive: false });
  vp.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const a = e.target.closest(".bcard"), x = a && cards.get(a.dataset.id);
    const bg = e.target === vp || e.target === layer;
    if (bg && typing(document.activeElement)) document.activeElement.blur(); // a click on the paper leaves the field, so Ctrl+Z is the board's again
    if (bg || tool === "pan" || space) drag = { mode: "pan", sx: e.clientX, sy: e.clientY, v0: { ...v } };
    else if (tool === "arrow" || tool === "comment") return; // a click picks the card
    else if (x && open() && e.target.closest(".bcard-rz")) drag = { mode: "size", x, sx: e.clientX, sy: e.clientY, c0: { ...x.card } };
    else if (x && open() && e.target.closest(".bcard-h") && !e.target.closest("button")) drag = { mode: "move", x, sx: e.clientX, sy: e.clientY, c0: { ...x.card } };
    else return;
    vp.setPointerCapture(e.pointerId); drag.pid = e.pointerId; e.preventDefault();
  });
  vp.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (drag.mode === "pan") { v = { ...drag.v0, tx: drag.v0.tx + dx, ty: drag.v0.ty + dy }; apply(); return; }
    const c = drag.x.card = { ...drag.x.card };
    if (drag.mode === "move") { c.x = Math.round(drag.c0.x + dx / v.k); c.y = Math.round(drag.c0.y + dy / v.k); }
    else { c.w = Math.max(120, Math.round(drag.c0.w + dx / v.k)); c.h = Math.max(120, Math.round(drag.c0.h + dy / v.k)); }
    place(drag.x);
  });
  const endDrag = () => {
    const d = drag; drag = null;
    if (d && d.mode !== "pan") { const { id, x, y, w, h } = d.x.card; if (x !== d.c0.x || y !== d.c0.y || w !== d.c0.w || h !== d.c0.h) send({ op: "move_card", id, x, y, w, h }); }
  };
  vp.addEventListener("pointerup", endDrag);
  vp.addEventListener("pointercancel", endDrag);
  vp.addEventListener("click", (e) => {
    const bx = e.target.closest(".bx"), tg = e.target.closest(".bcard-b [data-tag]"), vw = e.target.closest("[data-view]");
    const ask = e.target.closest("[data-ask]"), run = e.target.closest("[data-assess]"), shw = e.target.closest("[data-show]"), ev = e.target.closest("[data-addev]");
    const at = cards.get(e.target.closest(".bcard")?.dataset.id), arw = e.target.closest(".barrow");
    const pickable = at && !bx && !e.target.closest("button, a, input, textarea, select");
    if (tool === "arrow" && pickable) pickArrow(at);
    else if (tool === "comment" && pickable) openComments(at.card.id);
    else if (at && e.target.closest("[data-cmts]")) openComments(at.card.id);
    else if (arw) remove(arw.dataset.arrow, true);
    else if (bx) remove(bx.closest(".bcard").dataset.id);
    else if (at && ask) openAssess(at);
    else if (at && e.target.closest("[data-act]")) openAct(at);
    else if (at && e.target.closest("[data-assign]")) openAssign(at);
    else if (at && run) runAssess(at, run.dataset.assess, run.dataset.subject);
    else if (at && shw) showOnBoard(at);
    else if (at && ev) addEvidence(at, Number(ev.dataset.addev));
    else if (at && e.target.closest("[data-addcite]")) addCite(at, e.target.closest("[data-addcite]").dataset.addcite);
    else if (e.target.closest("[data-goto]")) goTo(e.target.closest("[data-goto]").dataset.goto);
    else if (vw) { const x = cards.get(vw.closest(".bcard").dataset.id); if (x) setView(x, vw.dataset.view); }
    else if (tg) selectTag(tg.closest(".bcard"), tg.dataset.tag);
  });

  // ---- keyboard: arrows move (Shift 50), Delete removes, Enter opens ----
  let keyT = 0, keyMove = null;
  vp.addEventListener("keydown", (e) => {
    const m = (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && menuTarget({ target: e.target });
    if (m && m !== "native") {
      e.preventDefault();
      const a = m.card, r = (a || vp).getBoundingClientRect();
      openMenu(a && cards.get(a.dataset.id), null, r.left + (a ? 8 : r.width / 2), r.top + (a ? 32 : r.height / 2), e.target); // no point: an add goes to the centre
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".bcard-b [data-tag]")) { e.preventDefault(); selectTag(e.target.closest(".bcard"), e.target.dataset.tag); return; }
    if (e.key === "Escape" && (tool === "arrow" || tool === "comment")) { e.preventDefault(); if (arrowFrom) { arrowFrom = null; pickSay(); } else setTool("select"); return; }
    const arw = e.target.closest?.(".barrow");
    if (arw && ["Enter", " ", "Delete", "Backspace"].includes(e.key)) { e.preventDefault(); remove(arw.dataset.arrow, true); return; }
    const a = e.target.classList?.contains("bcard") ? e.target : null, x = a && cards.get(a.dataset.id);
    if (!x) return;
    const step = e.shiftKey ? 50 : 10, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d && open()) {
      e.preventDefault();
      x.card = { ...x.card, x: x.card.x + d[0], y: x.card.y + d[1] }; place(x);
      clearTimeout(keyT); keyMove = () => { keyMove = null; const { id, x: cx, y, w, h } = x.card; send({ op: "move_card", id, x: cx, y, w, h }); }; keyT = setTimeout(keyMove, 400);
    } else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(x.card.id); }
    else if (e.key === "Enter" && tool === "arrow") { e.preventDefault(); pickArrow(x); }
    else if (e.key === "Enter" && tool === "comment") { e.preventDefault(); openComments(x.card.id); }
    else if (e.key === "Enter") { e.preventDefault(); x.open?.(); if (x.card.kind === "record") location.hash = `#/object/${enc(x.card.ref.ids[0])}`; }
  });
  // ---- the right-click menu: right-click, ContextMenu or Shift+F10, or a 500 ms long-press on a tablet ----
  const ctx = $(".bctx");
  let menuFor = null, pressT = 0, press = null, swallow = false, selBefore = false, byPointer = false;
  function closeMenu(back = false) {
    if (ctx.hidden) return;
    ctx.hidden = true; ctx.innerHTML = "";
    if (back) backTo(menuFor.from, cards.get(menuFor.id)?.el, vp).focus({ preventScroll: true });
  }
  // x: the card (none: the surface); pt: the board point an add lands at (none: the view's centre); cx, cy: where it shows;
  // from: the element a key open started from, which focus goes back to
  function openMenu(x, pt, cx, cy, from = null) {
    clearTimeout(pressT);
    const d = drag, g = cancelGesture(d); drag = g.drag;
    if (g.revert) { d.x.card = g.revert; place(d.x); }
    if (g.release !== null && vp.hasPointerCapture(g.release)) vp.releasePointerCapture(g.release);
    const items = menuItems(x?.card.kind, open(), !x?.el.querySelector("[data-ask]")?.hidden);
    menuFor = { id: x?.card.id, pt, from };
    ctx.setAttribute("aria-label", x ? `${BADGE[x.card.kind]} card: ${labelOf(x.card)}` : "Add to board");
    ctx.innerHTML = items.map((i) => `<button type="button" role="menuitem" tabindex="-1" data-ctx="${i.id}"${i.disabled ? ' aria-disabled="true"' : ""}>${esc(i.label)}</button>`).join("");
    ctx.hidden = false;
    const { left, top } = clampMenu(cx, cy, ctx.offsetWidth, ctx.offsetHeight, innerWidth, innerHeight);
    ctx.style.left = `${left}px`; ctx.style.top = `${top}px`;
    ctx.querySelector("button").focus();
  }
  ctx.addEventListener("click", (e) => {
    // the toolbar's and the card buttons' own handlers; a card gone meanwhile does nothing
    const btn = e.target.closest("[data-ctx]"), on = (f) => (id) => { const x = cards.get(id); if (x) f(x); };
    const go = btn && chooseItem({ id: btn.dataset.ctx, disabled: btn.getAttribute("aria-disabled") === "true" }, menuFor, { add: addKind,
      comment: on((x) => openComments(x.card.id)), ask: on(openAssess), act: on(openAct), remove: on((x) => remove(x.card.id)) });
    if (go) { closeMenu(true); go(); }
  });
  ctx.addEventListener("keydown", (e) => {
    const bs = [...ctx.querySelectorAll("button")], i = bs.indexOf(document.activeElement);
    const to = menuMove(e.key, i, bs.length);
    if (to !== undefined) { e.preventDefault(); bs[to].focus(); }
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); closeMenu(true); }
  });
  ctx.addEventListener("focusout", (e) => { if (!ctx.contains(e.relatedTarget)) closeMenu(); }); // a click elsewhere
  ctx.addEventListener("mousedown", (e) => e.preventDefault()); // focus stays on the menu, so a click on an item isn't lost to focusout first (Firefox on macOS)
  $(".board-main").addEventListener("contextmenu", (e) => {
    if (!ctx.hidden || e.target.closest(".bctx")) { e.preventDefault(); return; } // the event after a key or long-press open
    const s = getSelection();
    const m = menuTarget({ target: e.target, inVp: vp.contains(e.target), bg: e.target === vp || e.target === layer, selBefore, selHolds: !s.isCollapsed && s.containsNode(e.target, true) });
    if (m === "native") return; // the browser's own menu
    e.preventDefault();
    const x = m.card && cards.get(m.card.dataset.id), r = vp.getBoundingClientRect();
    if (press) swallow = true; // Android's own long-press menu: its lift is no click either
    openMenu(x, x ? null : menuPoint(e, r, v), e.clientX, e.clientY);
  });
  // a long-press that stays within 10 px opens the menu (which ends the pan or card move it began); its lift is no click
  vp.addEventListener("pointerdown", (e) => {
    closeMenu(); clearTimeout(pressT);
    selBefore = !getSelection().isCollapsed; // before the press: macOS selects the word under a right-click on it
    press = e.pointerType === "mouse" || e.target.closest(NATIVE) ? null : { clientX: e.clientX, clientY: e.clientY };
    if (!press) return;
    const t = e.target;
    pressT = setTimeout(() => {
      swallow = true;
      const m = menuTarget({ target: t }), x = m.card && cards.get(m.card.dataset.id), r = vp.getBoundingClientRect();
      openMenu(x, x ? null : menuPoint(press, r, v), press.clientX, press.clientY);
    }, 500);
  });
  vp.addEventListener("pointermove", (e) => { if (press && Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) >= 10) clearTimeout(pressT); });
  for (const k of ["pointerup", "pointercancel"]) vp.addEventListener(k, () => { clearTimeout(pressT); press = null; });
  for (const k of ["pointerdown", "keydown"]) bb.addEventListener(k, () => { byPointer = k === "pointerdown"; }, true); // a press's focus sits under the pointer: only a key's pans
  for (const k of ["pointerdown", "keydown"]) bb.addEventListener(k, () => { swallow = false; }, true); // a lift that made no click
  bb.addEventListener("click", (e) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
  bb.addEventListener("wheel", () => closeMenu(), { passive: true }); // scrolling or zooming leaves it
  // the menu is fixed to the window: a resize, or the page or main scrolling the board under it, closes it
  const onResize = () => closeMenu(), onScroll = (e) => { if (e.target.contains?.(el)) closeMenu(); };
  addEventListener("resize", onResize); addEventListener("scroll", onScroll, true);
  // the surface clips (overflow: hidden) but focusing a card can still scroll it, which would offset toBoard and the wheel anchor
  vp.addEventListener("scroll", () => { vp.scrollLeft = vp.scrollTop = 0; });

  const typing = (t) => t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.tagName === "SELECT");
  const onKey = (e) => {
    if (e.key === " " && !typing(e.target)) { space = e.type === "keydown"; vp.classList.toggle("panning", space || tool === "pan"); if (space && (e.target === document.body || e.target === vp)) e.preventDefault(); }
    // Ctrl+Z undoes, Ctrl+Shift+Z or Ctrl+Y redoes; in a text field (a note) the browser's own undo of the typing runs
    const k = e.key.toLowerCase();
    if (e.type === "keydown" && (e.ctrlKey || e.metaKey) && !e.altKey && (k === "z" || k === "y") && !typing(e.target) && !e.target.closest?.("dialog")) { e.preventDefault(); step(k === "y" || e.shiftKey); }
  };
  document.addEventListener("keydown", onKey); document.addEventListener("keyup", onKey);

  const cmtEl = $(".board-cmt");
  const cm = mountComments(cmtEl, { board: b, me, api, esc, toast, labelOf, onGoTo: goTo, onTurn, onNames: () => { if (!disposed) update(b); }, onCount(counts) { cmCounts = counts; showCounts(); if (!hist.hidden) drawHistory(); } });
  update(b);
  apply();
  beat();
  return {
    get id() { return b.id; },
    update,
    focusComment(id) { showSide("comments"); return cm.focusComment(id); },
    onEvent(e) {
      if (e.id === b.id) { clearTimeout(refetchT); refetchT = setTimeout(refetch, 300); return; }
      if (e.kind === "board.presence" || e.kind === "board.view") { if (e.boardId === b.id) (e.kind === "board.view" ? follow : setRoom)(e); return; }
      if (e.kind === "clock") {
        if (Date.now() - lastClock < 10000) return;
        lastClock = Date.now();
        for (const x of cards.values()) if (x.card.kind === "trend" && trendDue(x.reply, e.clock, Date.now())) renderTrend(x, true);
        return;
      }
      // a comment on this board, or its delete's tombstone (ruling 10): the panel refetches
      if (e.type === "BoardComment" && e.boardId === b.id) { clearTimeout(cmT); cmT = setTimeout(cm.refetch, 300); return; }
      if (!e.id) return;
      for (const x of cards.values()) {
        if (x.card.kind === "record" && x.card.ref.ids.includes(e.id)) render(x);
        else if (specHit(e, x.card)) specDue.add(x.card.id);
      }
      // a burst of readings (a work order's execution) re-fetches each spec card once
      if (specDue.size) { clearTimeout(specT); specT = setTimeout(() => { for (const id of specDue) { const x = cards.get(id); if (x) render(x); } specDue.clear(); }, 1000); }
    },
    dispose() {
      // leaving keeps typed note text and the last keyboard move; their answers are then ignored
      clearTimeout(refetchT); clearTimeout(specT); clearTimeout(keyT); clearTimeout(cmT); clearTimeout(pressT); cancelAnimationFrame(arrowRaf); keyMove?.();
      cm.dispose();
      // leaving the board leaves its room (and its presenter's seat) at once; keepalive lets it go out as the page unloads
      clearInterval(beatT); clearTimeout(viewT); ro.disconnect(); boardroom(false); undo.clear();
      document.removeEventListener("visibilitychange", onVis); document.removeEventListener("fullscreenchange", onFs);
      if (!gone) api(`/api/boards/${enc(b.id)}/presence`, { method: "POST", body: { leave: true }, keepalive: true }).catch(() => {});
      for (const x of cards.values()) x.flush?.();
      disposed = true;
      document.removeEventListener("keydown", onKey); document.removeEventListener("keyup", onKey);
      removeEventListener("resize", onResize); removeEventListener("scroll", onScroll, true);
      for (const x of cards.values()) x.dispose?.();
      cards.clear();
    }
  };
}
