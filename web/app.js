// Water Works OS web console. Plain ES modules, no build step. Every request carries the acting person;
// the server prunes what that person may not see before it leaves.
import { noteHref, notificationsHtml, unreadCount } from "/board-comments.js";
import { createOfflineApi } from "/offline.js";
import { PACK_PERSONAS, packSummary, packGroups } from "/context-pack.js";
import { outsideHtml } from "/mcp-connect.js";
import { chipsHtml, chipFill, resolveBody, acceptCall, adaptHtml, agentChangesHtml, scopePickerHtml, decisionToast, REASONS } from "/adapt.js";
import { notWrittenHtml, proofsHtml, confirmCompetenceHtml, NOT_PERMISSION, propsHtml, navOf, runCallsHtml, citeHtml, answerHtml, askMemo, controlPill, controlLegendHtml } from "/render.js";
import { runTree, runTreeHtml } from "/runs.js";
import { fileToUpload, capturedHtml, withdrawConsentHtml, beyondText, ATTACH_NOTICE, CONSENT_LABEL, teachHtml, teachStepsHtml, taughtHtml, readMode, procSuffix, procFrom, versionLabel, NOT_OPEN } from "/capture.js";
import { dreamReportHtml, rollupHtml } from "/dream.js";
import { kpiHtml, chainHtml, recsHtml } from "/overview.js";
import { sourceWord, tileHtml, limitSpark, dueText, workHtml, pinsHtml, healthHtml, classHtml, statusHtml, dueHtml, alertLine, profileHtml, placeHtml, HEALTH_TINT, lensSaid, tintWhy, figureBoxes, figureListHtml, assessmentHtml } from "/asset-views.js";
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// a citation reads by its label, its id kept for tracing (Phase C review 1)
const citeText = (c) => (c.label && c.label !== c.id ? `${esc(c.label)} (${esc(c.id)})` : esc(c.id));
const view = $("#view");
const store = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const state = { user: store.get("wwos.user", "P-001"), me: null, twin: null, copilot: null, layers: { assets: true, alerts: true, people: true, permits: true } };
const proposed = {}; // suggestion id -> the procedure version it proposed, so a retry after a failed accept only accepts
// the Site Agent's answers this tab has had: back or reload on #/ask/<question> shows one, never a new Claude call (U3)
const asks = askMemo((() => { try { return sessionStorage; } catch { return null; } })());

// Every request goes through the offline api (Phase D rulings 14-16): offline, reads come from the acting person's own
// pack, and step ticks and field notes queue; it is the only code that reads or writes a pack.
const lsStore = { getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v), removeItem: (k) => localStorage.removeItem(k) };
const off = createOfflineApi({ fetch: (...a) => fetch(...a), caches: globalThis.caches, store: lsStore,
  who: () => ({ id: state.user, signedIn: (state.me ? state.me.signedIn : store.get("wwos.signedIn", "")) || null }), onState: () => drawNet(), onSync: synced });
const api = off.api;
// a KG tool call through /mcp, the door the agents use; the server runs it as the acting person and prunes the result
async function kg(name, args) {
  const res = await fetch("/mcp", { method: "POST", headers: { "x-acting-user": state.user, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const j = await res.json().catch(() => ({}));
  if (j.error || !j.result) throw new Error(j.error?.message || res.statusText);
  if (j.result.isError) throw new Error(j.result.content[0].text);
  return JSON.parse(j.result.content[0].text);
}
// href: the toast is a link to it (a notification, Phase D ruling 5)
function toast(msg, href) {
  const t = $("#toast");
  if (href) t.innerHTML = `<a href="${esc(href)}">${esc(msg)}</a>`; else t.textContent = msg;
  t.classList.toggle("link", !!href);
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), 3500);
}
const pill = (text, cls = text) => `<span class="pill ${esc(String(cls).toLowerCase().replace(/[^a-z0-9]+/g, "-"))}">${esc(text)}</span>`;
// Plant data link: null (not configured) is still a panel, so nobody wonders whether a link exists. State is a word, never only a colour.
const opcuaPanelHtml = (o) => {
  const warn = (t) => `<li style="color:var(--amber)">${esc(t)}</li>`;
  const body = !o ? `<p class="empty">No OPC UA server configured.</p>` : `<ul class="list">
    <li>Link: <b>${esc(o.state)}</b>${o.lab || o.unencrypted ? ` <b style="color:var(--amber)">${o.unencrypted ? "lab: unencrypted" : "lab mode"}</b> <span class="meta">not for production</span>` : ""} <span class="meta">${esc(o.endpoint)}</span></li>
    <li>Last read: ${esc(o.lastReadAt || "never")}</li>
    <li>Sensors mapped: ${esc(o.mapped)} · not mapped: ${esc(o.unmapped)}</li>
    ${o.state === "backing off" ? `<li>Next try: ${esc(o.nextTryAt || "soon")}</li>` : ""}
    ${o.stale > 0 ? warn("Stale: " + o.stale) : `<li>Stale: ${esc(o.stale)}</li>`}
    ${o.bad > 0 ? warn("Bad quality: " + o.bad) : ""}</ul>`;
  return `<section class="panel" aria-label="Plant data link"><h2>Plant data link · OPC UA, read only</h2>${body}</section>`;
};
const srcTag = (s) => (s.source ? ` <span class="meta">${sourceWord(s)}</span>` : ""); // nothing without OPC UA
const time = (iso) => (iso ? new Date(iso).toISOString().slice(5, 16).replace("T", " ") : "");
const link = (id, label) => `<a href="#/object/${encodeURIComponent(id)}">${esc(label || id)}</a>`;
function spark(values, alarm) {
  if (!values || values.length < 2) return "";
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const d = values.map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1)) * 100).toFixed(1)},${(30 - ((v - min) / span) * 28).toFixed(1)}`).join("");
  return `<svg class="spark ${alarm ? "alarm" : ""}" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
}
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2)) : esc(v); };
const isAlarm = (s) => (s.alarmHi != null && s.value > s.alarmHi) || (s.alarmLo != null && s.value < s.alarmLo);

// ---------- site map (SVG), shared by Console and Map ----------
function mapSvg(m, { compact } = {}) {
  const L = state.layers;
  const zones = m.zones.map((z) => {
    const [x, y, w, h] = z.rect;
    const assets = L.assets ? z.assets.map((a) => `<g class="asset ${esc(a.state)}" tabindex="0" role="link" aria-label="${esc(a.tag)} ${esc(a.state)}" data-href="#/asset/${encodeURIComponent(a.id)}">
        <circle cx="${Number(a.xy[0])}" cy="${Number(a.xy[1])}" r="3.6"/>${L.alerts && a.alert ? `<circle class="ring" cx="${Number(a.xy[0])}" cy="${Number(a.xy[1])}" r="7.5"/>` : ""}
        ${compact ? "" : `<text x="${Number(a.xy[0]) + 5}" y="${Number(a.xy[1]) + 2}">${esc(a.tag)}</text>`}</g>`).join("") : "";
    const ppl = L.people && z.people ? `<text class="ppl" x="${Number(x) + Number(w) - 6}" y="${Number(y) + Number(h) - 4}" text-anchor="end">${Number(z.people)}</text>` : "";
    return `<g class="zone" data-hazard="${esc(z.hazard)}"><rect x="${Number(x)}" y="${Number(y)}" width="${Number(w)}" height="${Number(h)}"/><title>${esc(z.id)} ${esc(z.name)}</title><text x="${x + 4}" y="${y + 9}">${esc(z.id)}${!compact && w >= 100 ? " " + esc(z.name.split(" ")[0]) : ""}</text>${assets}${ppl}</g>`;
  }).join("");
  const permits = L.permits ? m.permits.map((p) => { const z = m.zones.find((zz) => zz.assets.some((a) => a.id === p.assetId)); if (!z) return ""; const [x, y, w, h] = z.rect; return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="var(--amber)" stroke-width="1.2" stroke-dasharray="4 2"/>`; }).join("") : "";
  const [bx, by, bX, bY] = m.bounds || [0, 0, 750, 190];
  return `<svg viewBox="${bx - 10} ${by - 10} ${bX - bx + 20} ${bY - by + 20}" role="img" aria-label="Site map of ${esc(m.site.name)}">${zones}${permits}</svg>`;
}
function bindMap(root) {
  root.querySelectorAll("[data-href]").forEach((g) => {
    g.addEventListener("click", () => (location.hash = g.dataset.href));
    g.addEventListener("keydown", (e) => { if (e.key === "Enter") location.hash = g.dataset.href; });
  });
}

// ---------- plant (Phase 3): SVG fallback when WebGL is missing or lost ----------
function plantSvg(d, m) {
  const lines = d.lines.flatMap((l) => l.parts.map((p) => `<polyline class="pline ${esc(l.conveyance)}${l.causal ? "" : " util"}" points="${p.map(([x, y]) => `${Number(x)},${Number(y)}`).join(" ")}"><title>${esc(l.lineNumber)} ${esc(l.service)}</title></polyline>`)).join("");
  const sts = d.structures.map((s) => {
    const [x, y] = s.centre, shape = s.diameter ? `<circle cx="${Number(x)}" cy="${Number(y)}" r="${Number(s.diameter) / 2}"/>` : `<rect x="${x - s.w / 2}" y="${y - s.l / 2}" width="${Number(s.w)}" height="${Number(s.l)}"/>`;
    return `<a class="pstruct" href="#/object/${encodeURIComponent(s.id)}" aria-label="${esc(s.tag)} ${esc(s.kind.replace(/_/g, " "))}">${shape}<title>${esc(s.tag)} ${esc(s.kind)}</title></a>`;
  }).join("");
  return mapSvg(m, { compact: true }).replace("</svg>", `<g class="plantlayer">${lines}${sts}</g></svg>`);
}
function plantSide(it) {
  if (!it) return `<p class="meta">Select a structure, machine or valve. Pump, blower and chlorine houses open to show their machines.</p>`;
  const rows = it.kind3d === "machine" ? [["Position", it.positionId], ["In", it.structureId], ["State", it.state], ["Class", it.assetClass], ["Active alerts", it.alerts]]
    : it.kind3d === "valve" ? [["Kind", it.kind], ["Filter", it.filter], ["Line", it.lineId], ["Normal state", it.normalState], ["Actuated", it.actuated ? "yes" : "no"]]
    : [["Kind", String(it.kind || "").replace(/_/g, " ")], ["Zone", it.zoneId], ["Floor level", it.baseLevel], ["Top water level", it.twl], ["Volume m³", it.volumeM3], it.diameter ? ["Diameter m", it.diameter] : ["Plan m", it.w ? `${it.w} × ${it.l}` : null]];
  return `<h2>${esc(it.kind3d)}</h2><h3 style="margin:0 0 8px">${esc(it.tag)}</h3><div class="tscroll"><table>${rows.filter(([, v]) => v != null && v !== "").map(([k, v]) => `<tr><td class="meta">${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table></div>
    <div class="btns" style="margin-top:10px"><button class="btn" id="flyto">Fly to</button>${it.kind3d !== "valve" ? `<button class="btn" id="upstream">Show upstream</button>` : ""}<a class="btn" href="#/object/${encodeURIComponent(it.id)}">Record</a><button class="btn" data-canvas="${esc(it.id)}">Open on canvas</button>${it.assetId || it.positionId ? `<button class="btn" data-rca="${esc(it.assetId || it.positionId)}">Find root cause</button>` : ""}${it.assetId ? `<a class="btn primary" href="#/asset/${encodeURIComponent(it.assetId)}">Open twin</a>` : ""}</div>`;
}
const SHARE = { 0.25: "¼", 0.5: "½", 0.0833: "1/12", 0.3333: "⅓" };
const plantStates = (d) => Object.fromEntries([...d.machines.filter((m) => m.positionId).map((m) => [m.positionId, { state: m.state, alerts: m.alerts, topAlert: m.topAlert, worst: m.worst, health: m.health }]), ...d.samplePoints.map((sp) => [sp.id, { reading: sp.reading }])]);

// ---------- views ----------
// ---------- job briefs and specs (job brief design §8) ----------
const BRIEF_SECTIONS = { target: "Target", corrections: "Corrections that apply", lastTime: "Last time", open: "Open now", watchOuts: "Watch-outs", changed: "Changed since the last job here" };
const pendingText = (t) => /waits for the site manager|^Waiting:/.test(t);
function briefHtml(full) {
  const parts = Object.entries(BRIEF_SECTIONS).filter(([k]) => full && full[k] && full[k].length)
    .map(([k, label]) => `<h3 class="meta" style="margin:10px 0 4px">${label}</h3><ul class="list">${full[k].map((x) => `<li${pendingText(x.text) ? ' style="color:var(--amber)"' : ""}>${esc(x.text)} <span class="meta">${x.refs.map((r) => link(r)).join(" ")}</span></li>`).join("")}</ul>`);
  return parts.join("") || `<p class="empty">Nothing to brief on this job.</p>`;
}
const correctionsHtml = (cs) => (cs && cs.length ? `<ul class="list">${cs.map((c) => `<li>${esc(c.line)} <span class="meta">${link(c.id)}${c.inheritedFrom ? ` · from ${esc(c.inheritedFrom)}` : ""}</span></li>`).join("")}</ul>` : `<p class="empty">No corrections.</p>`);
function specsHtml(d) {
  if (!d) return `<p class="empty">No specs for this asset.</p>`;
  const rows = d.specs.map((s) => `<section style="margin-bottom:12px"><div class="row"><b>${esc(s.measure)}</b><span class="meta">v${esc(s.version)} · confirmed by ${link(s.confirmedBy)}</span></div>
    <p style="margin:4px 0">${esc(s.lo)}–${esc(s.hi)} ${esc(s.unit)}${s.condition ? ` · until ${esc(s.condition)}` : ""} · ${esc((s.sourceRefs[0] || {}).title || "no source")}</p>
    ${s.pending ? `<p style="color:var(--amber);margin:4px 0">Waiting for the site manager: ${esc(s.pending.lo)}–${esc(s.pending.hi)} ${esc(s.unit)} from ${esc(s.pending.sourceTitle || "a source")}${s.pending.at ? `, ${esc(String(s.pending.at).slice(0, 10))}` : ""}${s.pending.text ? ` · “${esc(s.pending.text)}”` : ""}${s.pending.flag ? ` · ${esc(s.pending.flag)}` : ""}</p>` : ""}
    ${s.sources.length ? `<p class="meta">Agreeing sources: ${s.sources.map((x) => `${esc(x.title)} (${esc(x.grade.toLowerCase())})`).join(" · ")}</p>` : ""}
    ${s.history.length ? `<details><summary class="meta">History · ${s.history.length}</summary><ul class="list">${s.history.slice().reverse().map((h) => `<li>v${esc(h.version)} ${esc(h.lo)}–${esc(h.hi)} · ${esc(h.reason)}</li>`).join("")}</ul></details>` : ""}</section>`).join("");
  return `${rows || `<p class="empty">No specs for this asset.</p>`}<button class="btn" id="recheck">Re-check sources</button>
    <h3 class="meta" style="margin:12px 0 4px">Corrections · ${d.corrections.length}</h3>${correctionsHtml(d.corrections)}`;
}

const AREAS = [["people", "People"], ["plant", "Plant & Process"], ["procedures", "Procedures"], ["compliance", "Compliance"]];
const STATUS_WORD = { green: "Green", amber: "Amber", red: "Red", none: "No data" };
const dot = (st) => `<span class="dot ${esc(st)}" aria-hidden="true"></span><span class="sw ${esc(st)}">${esc(STATUS_WORD[st] || st)}</span>`;
const zar = (n) => (n == null ? "—" : `R${Number(n).toLocaleString("en-ZA")}`);
// The four project indicator cards; the server rates them, this only renders. Status is always a word beside the dot.
const indicatorCards = (p, changed = []) => {
  const h = p.header, m = h.milestones;
  const diff = changed.length ? `<p class="meta pchanged">Changed since last snapshot: ${changed.map((c) => `${esc((AREAS.find(([k]) => k === c.area) || [0, c.area])[1])} ${esc(c.from)} → ${esc(c.to)}`).join(", ")}</p>` : "";
  return `<div class="pind"><p class="meta">${esc(p.title)} · ${esc(m.claimed)} of ${esc(m.total)} milestones claimed, ${esc(m.confirmed)} confirmed${m.overdue.length ? `, ${esc(m.overdue.length)} overdue` : ""} · ${zar(h.spendZar)} of ${zar(h.budgetZar)} spent · last report ${h.lastReportAt ? `${esc(h.daysSinceReport)} days ago` : "never"}</p>${diff}
    <div class="icards">${AREAS.map(([k, name]) => {
      const a = p.areas[k] || { status: "none", summary: "", items: [] };
      return `<section class="icard ${esc(a.status)}" aria-label="${esc(name)}"><h3>${dot(a.status)} ${esc(name)}</h3>
        ${a.status === "none" ? `<p class="meta">No data in the KG for this area</p>` : `<p>${esc(a.summary)}</p>${a.items.length ? `<details><summary>${esc(a.items.length)} items</summary><ul class="list">${a.items.map((i) => `<li><span class="sw ${esc(i.status)}">${esc(STATUS_WORD[i.status] || i.status)}</span> ${esc(i.text)} <span class="cite">${esc(i.cite)}</span></li>`).join("")}</ul></details>` : ""}`}</section>`;
    }).join("")}</div></div>`;
};

// ---------- Attach and capture (floor story design §3): the files go up first, then the ask names them ----------
const readDataUrl = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(f); });
async function uploadFiles(input) {
  const ids = [];
  for (const f of input.files) ids.push((await api("/api/media", { method: "POST", body: fileToUpload(f.name, f.type, await readDataUrl(f)) })).id);
  return ids;
}
// a capture's Withdraw: Archive (the default) keeps the note withdrawn with its transcript; Delete leaves nothing
async function takeBackConsent(b, noteId) {
  b.disabled = true;
  try { await api("/api/actions/withdraw_capture", { method: "POST", body: { params: { noteId, mode: "consent" } } }); toast("Permission withdrawn. The note stays on this site only."); return true; }
  catch (err) { toast(err.message); b.disabled = false; return false; }
}
function bindWithdraw(el, done = () => {}, consentOff = () => {}) {
  el.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-consent-off]");
    if (b && await takeBackConsent(b, b.dataset.consentOff)) consentOff(b.dataset.consentOff);
  });
  el.addEventListener("submit", async (e) => {
    const f = e.target.closest("form[data-withdraw]");
    if (!f) return;
    e.preventDefault();
    const noteId = f.dataset.withdraw, mode = f.querySelector("[data-mode]").value, b = f.querySelector("button");
    if (mode === "delete" && !confirm(`Delete ${noteId} and its files? This cannot be undone.`)) return;
    b.disabled = true;
    try { await api("/api/actions/withdraw_capture", { method: "POST", body: { params: { noteId, mode } } }); f.outerHTML = `<p class="meta">Withdrawn${mode === "delete" ? " and deleted" : "; the note is archived"}.</p>`; done(noteId); }
    catch (err) { toast(err.message); b.disabled = false; }
  });
}
// Teach It Once (asset page, Procedure tab): Read fills the steps from the voice note (no reader: the person types them), Submit sends a candidate
function bindTeach(host, assetId) {
  const steps = $("#tsteps", host), msg = $("#tmsg", host), id = encodeURIComponent(assetId);
  let voiceId = null, transcript = null, next = 0;
  const addSteps = (list) => { steps.insertAdjacentHTML("beforeend", teachStepsHtml(list, esc, next)); next += list.length; };
  addSteps([""]);
  $("#tadd", host).addEventListener("click", () => addSteps([""]));
  $("#tiread", host).addEventListener("click", async (e) => {
    const b = e.currentTarget, v = $("#tvoice", host);
    if (!v.files.length) { msg.textContent = "Choose or record a voice note first, or type the steps below."; return; }
    b.disabled = true;
    try {
      const [mediaId] = await uploadFiles(v), r = await api(`/api/assets/${id}/teach/read`, { method: "POST", body: { mediaId } });
      voiceId = r.mediaId; transcript = r.transcript;
      // typed steps and chosen photos are kept: the rows are replaced only when every row is empty, else the read steps are added
      if (readMode([...steps.querySelectorAll("li")].map((li) => ({ text: $("[data-tstep]", li).value, photo: $("[data-tphoto]", li).files.length > 0 }))) === "replace") { steps.innerHTML = ""; next = 0; }
      addSteps(r.steps.length ? r.steps : [""]);
      msg.textContent = r.steps.length ? "Check each step, fix it, and add a photo where it helps." : "Could not read the voice note: type the steps.";
    } catch (err) { msg.textContent = "Could not read the voice note: type the steps."; toast(err.message); }
    b.disabled = false;
  });
  $("#tsend", host).addEventListener("click", async (e) => {
    const b = e.currentTarget, rows = [...steps.querySelectorAll("li")].map((li) => ({ text: $("[data-tstep]", li).value.trim(), photo: $("[data-tphoto]", li) })).filter((r) => r.text || r.photo.files.length);
    if (!rows.length || rows.some((r) => !r.text)) return toast("Give every step its words, and at least one step.");
    b.disabled = true;
    try {
      const out = [];
      for (const r of rows) out.push({ text: r.text, ...(r.photo.files.length ? { photoId: (await uploadFiles(r.photo))[0] } : {}) });
      const r = await api("/api/actions/teach_procedure", { method: "POST", body: { params: { assetId, steps: out, ...(voiceId ? { voiceId } : {}), ...(transcript ? { transcript } : {}) } } });
      $("details.teach", host).innerHTML = `<p role="status">Sent as a candidate procedure. An engineer verifies it; it is never released before that. <a href="#/procedure/${encodeURIComponent(r.decision.objects[0])}">Open it</a></p>`;
    } catch (err) { toast(err.message); b.disabled = false; }
  });
}
// the start-of-shift block: last night's dream (engineer and up see it) and the site rollup at the viewer's level
async function shiftHtml() {
  // the rollup tool's own lookup (the strictest level this viewer sees, then the newest), over REST: /mcp audits each call
  const [reports, roll] = await Promise.all([api("/api/objects?type=DreamReport").catch(() => []), api("/api/rollup?level=site&id=SITE-RB").catch(() => null)]);
  const d = reports.sort((a, b) => String(b.at).localeCompare(String(a.at)))[0], site = roll?.found ? roll : null;
  const dream = d ? `<p>Last night's dream: ${(d.written || []).length} written · ${(d.merged || []).length} merged · ${(d.items || []).filter((i) => i.state === "open").length} for a person · ${esc(d.dropped || 0)} dropped <a href="#/agents">Review</a></p>` : "";
  return `${dream}${rollupHtml(site, esc)}`;
}

// ---------- Ask: the answer, the records it rests on, and when they fall due (ask-evidence design) ----------
const ASK_SUGGEST = ["What needs me today?", "Why is RES-2 red?", "What lapses in the next two weeks?"];
const ASK_LANES = [["Programme", ["Project"]], ["Permits", ["Permit"]], ["Requirements", ["Requirement"]], ["Plant", ["Alert", "Asset", "Sensor"]], ["Documents", ["Document", "Chunk"]]];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayMon = (d) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const srcWord = (st) => (st === "none" ? `<span class="sw">Not rated</span>` : dot(st));
const srcBtn = (n, picked, key) => `<button type="button" class="srcn${n === picked ? " on" : ""}" data-src="${n}" data-key="${key}" aria-pressed="${n === picked}" aria-label="Source ${n}">${n}</button>`;

// The answer as bullets: one per line, or per sentence when it is one paragraph. Each [cite] becomes its numbered source
// button; a cite that did not resolve for the viewer is dropped.
function askBullets(text, sources, picked) {
  const nOf = new Map(sources.map((s) => [s.id, s.n]));
  const lines = String(text).replace(/\*\*/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").split(/\n+/).map((l) => l.replace(/^\s*[-*•]\s+/, "").trim()).filter(Boolean);
  const parts = lines.length > 1 ? lines : lines.flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-Z])/));
  return parts.map((p, i) => {
    const refs = [];
    const html = p.split(/\[([^\]\s]+)\]/).map((x, k) => {
      if (k % 2 === 0) return esc(x);
      const n = nOf.get(x);
      if (!n) return "";
      refs.push(n);
      return srcBtn(n, picked, `b${i}-${k}`);
    }).join("");
    return `<li class="${refs.includes(picked) ? "hit" : ""}">${html}</li>`;
  }).join("");
}

// Lanes by record type over whole months, today marked; labels on nearby dates are packed into rows so none overlap.
function askTimeline(sources, picked, today, width) {
  const evs = sources.flatMap((s) => s.dates.map((d, j) => ({ ...d, s, j })));
  if (!evs.length) return `<p class="meta">None of the sources has a date.</p>`;
  const ds = [...evs.map((e) => e.at), today].filter(Boolean).sort(), a = ds[0], z = ds.at(-1);
  const t0 = Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, 1), t1 = Date.UTC(+z.slice(0, 4), +z.slice(5, 7), 1);
  const pct = (d) => ((Date.parse(`${d}T00:00:00Z`) - t0) / (t1 - t0)) * 100;
  const ticks = [];
  for (let t = t0; t < t1; t = Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth() + 1, 1)) ticks.push(new Date(t).toISOString().slice(0, 10));
  const grid = ticks.slice(1).map((d) => `<i class="tgrid" style="left:${pct(d).toFixed(2)}%"></i>`).join("") + (today ? `<i class="ttoday" style="left:${pct(today).toFixed(2)}%"></i>` : "");
  const lanes = [...ASK_LANES, ["Other", []]].map(([name, types]) => {
    const mine = evs.filter((e) => (types.length ? types.includes(e.s.type) : !ASK_LANES.some(([, ts]) => ts.includes(e.s.type)))).sort((x, y) => x.at.localeCompare(y.at));
    if (!mine.length) return "";
    const rows = [];
    const html = mine.map((e) => {
      const label = e.label.length > 30 ? `${e.label.slice(0, 29)}…` : e.label;
      const x = pct(e.at), w = ((58 + (dayMon(e.at).length + label.length) * 6.6) / width) * 100, flip = x + w > 100 && x - w >= 0;
      const lo = flip ? x - w : x, hi = flip ? x : x + w;
      let k = rows.findIndex((r) => r.every(([p, q]) => hi <= p || lo >= q));
      if (k < 0) { k = rows.length; rows.push([]); }
      rows[k].push([lo, hi]);
      return `<button type="button" class="tev${flip ? " flip" : ""}${e.s.n === picked ? " on" : ""}" style="left:${x.toFixed(2)}%;top:${6 + k * 32}px" data-src="${e.s.n}" data-key="t${e.s.n}-${e.j}" aria-pressed="${e.s.n === picked}" title="${esc(`${e.at} · ${e.s.title} · ${e.label} · ${STATUS_WORD[e.status || e.s.status] || "Not rated"}`)}"><i class="mk ${esc(e.status || e.s.status)}${e.done ? " done" : ""}" aria-hidden="true"></i><span class="sr">${esc(STATUS_WORD[e.status || e.s.status] || "Not rated")}</span><span class="srcn">${e.s.n}</span><span><span class="mono">${dayMon(e.at)}</span> ${esc(label)}</span></button>`;
    }).join("");
    return `<div class="tlane"><span>${name}</span><div class="ttrack" style="height:${12 + rows.length * 32}px">${grid}${html}</div></div>`;
  }).join("");
  const undated = sources.filter((s) => !s.dates.length).map((s) => s.n);
  return `<div class="tlane thead"><span></span><div class="ttrack">${ticks.map((d) => `<span style="left:${pct(d).toFixed(2)}%">${dayMon(d)}</span>`).join("")}</div></div>${lanes}
    <div class="tlane tfoot"><span class="meta">${undated.length ? `No date: source ${undated.join(", ")}` : "Every source is dated"}</span><div class="ttrack">${today ? `<span style="left:${pct(today).toFixed(2)}%">Today · ${dayMon(today)}</span>` : ""}</div></div>`;
}

function askHtml(question, r, picked, today, width) {
  const src = r.sources, sel = src.find((s) => s.n === picked);
  const half = Math.ceil(src.length / 2), area = (s) => (AREAS.find(([k]) => k === s.area) || [0, s.area])[1];
  const card = (s) => `<button type="button" class="acard${s.n === picked ? " on" : ""}" data-src="${s.n}" data-key="g${s.n}" aria-pressed="${s.n === picked}"><span class="srcn">${s.n}</span><span class="acbody"><span class="meta">${esc(s.type)}</span><b>${esc(s.title)}</b><span>${srcWord(s.status)}${s.area ? ` <span class="meta">${esc(area(s))}</span>` : ""}</span></span></button>`;
  const edge = (s) => `<span class="aedge${s.n === picked ? " on" : ""}" aria-hidden="true"></span>`;
  const objLink = (s) => (s.type === "Record" ? `<span class="mono">${esc(s.id)}</span>` : link(s.id.split(/[@#]/)[0], s.id));
  const inspect = sel
    ? `<div class="row"><span class="meta"><span class="srcn">${sel.n}</span> ${esc(sel.type)}</span>${objLink(sel)}</div><h3>${esc(sel.title)}</h3>
      <dl class="adl"><dt>Status</dt><dd>${srcWord(sel.status)}${sel.area ? ` <span class="meta">${esc(area(sel))}</span>` : ""}</dd>${sel.dates.map((d) => `<dt class="mono">${esc(d.at)}</dt><dd>${esc(d.label)}${d.done ? " · done" : ""}</dd>`).join("")}</dl>
      ${sel.note ? `<p class="anote">${esc(sel.note)}</p>` : ""}`
    : `<div class="row"><span class="meta">Answer snapshot</span>${link(r.answerId)}</div><h3>${esc(question)}</h3>
      <p class="anote">Saved to the knowledge graph with a link to each of its ${src.length} sources. It keeps your clearance, not your name or the question.</p>`;
  return `<div class="askgrid">
    <div class="askcol">
      <article class="panel" aria-label="Answer"><div class="row"><span class="meta">Site Agent · ${r.model ? "written by Claude from the knowledge graph" : "from the indicators and live readings"}</span><span class="meta">${src.length} sources</span></div>
        <h3 class="askq">${esc(question)}</h3><ul class="abullets">${askBullets(r.answer, src, picked) || `<li>${esc(r.answer)}</li>`}</ul>
        <div class="btns">${r.focus.length ? `<a class="btn" href="#/plant/${encodeURIComponent(r.focus[0])}">Show on plant</a>` : ""}${r.project ? `<a class="btn" href="#/project/${encodeURIComponent(r.project.id)}">Open project</a>` : ""}</div></article>
      <section class="panel ainspect" aria-label="Selected source">${inspect}</section>
    </div>
    <section class="panel agraph" aria-label="Where the answer comes from"><div class="row"><h2>Where the answer comes from</h2><span class="meta">Pick a record to inspect it</span></div>
      ${src.length ? `<div class="agwrap"><div class="agcol left">${src.slice(0, half).map((s) => `<div class="agrow">${card(s)}${edge(s)}</div>`).join("")}</div>
        <div class="agmid"><button type="button" class="ahub${picked === 0 ? " on" : ""}" data-src="0" data-key="g0" aria-pressed="${picked === 0}"><span class="meta">Answer · ${esc(r.answerId)}</span><b>${esc(question)}</b><span class="meta">${src.length} sources · saved</span></button></div>
        <div class="agcol right">${src.slice(half).map((s) => `<div class="agrow">${edge(s)}${card(s)}</div>`).join("")}</div></div>` : `<p class="empty">The answer cites no record you can see.</p>`}
    </section>
  </div>
  <section class="panel atime" aria-label="When it happens"><h2>When it happens</h2>${askTimeline(src, picked, today, width)}</section>`;
}

// ---------- Connect an assistant (Phase H2): the released ICM context pack, rendered for you, and its release ----------
// draft: show the latest draft's own files (as it would be released) instead of the released pack; Release sits only there.
async function drawPack(host, persona = "", draft = false) {
  let p, shown;
  const q = persona ? `persona=${encodeURIComponent(persona)}` : "";
  try {
    p = await api(`/api/context-pack${q ? `?${q}` : ""}`);
    shown = draft && p.draft ? await api(`/api/context-pack?draft=1${q ? `&${q}` : ""}`) : p;
  } catch (e) { host.innerHTML = `<h2>Connect an assistant</h2><p class="meta">${esc(e.message)}</p>`; return; }
  const d = p.draft, isDraft = shown !== p, list = (xs) => (xs.length ? xs.map(esc).join(", ") : "none");
  host.innerHTML = `<div class="row"><h2>Connect an assistant</h2>${p.behind ? pill("behind", "watch") : pill(p.state)}</div>
    <p class="meta">Context pack ${esc(packSummary(p))}. Rules and routing for an AI assistant, rendered for you: it never widens what you can see. Served over MCP (wateros://context/… resources and the get_context tool) once the MCP connection is configured. A code change to the pack's wording also marks it behind and needs a new release.</p>
    <div class="btns"><label class="field">Persona <select id="ctxpersona"><option value="">All personas</option>${PACK_PERSONAS.map((x) => `<option${x === persona ? " selected" : ""}>${x}</option>`).join("")}</select></label>
      ${d ? `<button class="btn" id="ctxmode">${isDraft ? `Show released v${esc(p.version)}` : `Show draft v${esc(d.version)}`}</button>` : ""}</div>
    ${d ? `<h3>New version</h3><p class="meta">Draft v${esc(d.version)} waits for release: ${esc(d.reason)}. ${d.changed.length + d.added.length + d.removed.length ? `Against the released pack: changed ${list(d.changed)}; added ${list(d.added)}; removed ${list(d.removed)}.` : "Its files are the same as the released pack's."}</p>` : ""}
    ${isDraft ? `<p class="meta"><b>You are reading the draft</b>, as it would be released.</p>${p.mayRelease ? `<div class="btns"><button class="btn primary" id="ctxrelease">Release v${esc(shown.version)}</button><span class="meta">Human-only: you release it yourself; no agent can.</span></div>` : ""}`
      : p.mayRelease ? `<p class="meta">Read the draft before you release it.</p>` : ""}
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-top:10px">
      <nav aria-label="Pack files"><ul class="list">${packGroups(shown.files).map((g) => `<li><div class="meta">${esc(g.group)}</div><div class="btns">${g.paths.map((f) => `<button class="btn" data-ctxfile="${esc(f)}">${esc(g.group === "Layer 0" ? f : f.slice(g.group.length + 1))}</button>`).join("")}</div></li>`).join("")}</ul></nav>
      <div><div class="row"><b class="mono" id="ctxname"></b><button class="btn" id="ctxcopy">Copy</button></div><pre id="ctxtext" tabindex="0"></pre></div>
    </div>
    ${p.mayPropose ? `<form id="ctxpropose" class="btns"><label class="field">Reason<input id="ctxreason" required placeholder="What changed?"></label><button class="btn">Propose new version</button></form>` : ""}
    <h3>Outside assistants</h3>${outsideHtml(p.mcp)}`;
  const show = (f) => { $("#ctxname", host).textContent = f; $("#ctxtext", host).textContent = shown.files[f]; host.querySelectorAll("[data-ctxfile]").forEach((b) => b.classList.toggle("primary", b.dataset.ctxfile === f)); };
  show(shown.files["CLAUDE.md"] != null ? "CLAUDE.md" : Object.keys(shown.files)[0]);
  $("#ctxpersona", host).addEventListener("change", (e) => drawPack(host, e.target.value, isDraft));
  $("#ctxmode", host)?.addEventListener("click", () => drawPack(host, persona, !isDraft));
  // on a phone the viewer sits below the file list: bring it into view (U4)
  host.querySelectorAll("[data-ctxfile]").forEach((b) => b.addEventListener("click", () => { show(b.dataset.ctxfile); $("#ctxtext", host).parentElement.scrollIntoView({ block: "nearest" }); }));
  // the clipboard needs a secure context; elsewhere the text is selected for Ctrl+C
  $("#ctxcopy", host).addEventListener("click", () => {
    const pre = $("#ctxtext", host), name = $("#ctxname", host).textContent;
    const select = () => { const r = document.createRange(); r.selectNodeContents(pre); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast(`${name} is selected: press Ctrl+C to copy it.`); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(pre.textContent).then(() => toast(`${name} copied.`), select); else select();
  });
  const act = async (action, params, done) => { try { await api(`/api/actions/${action}`, { method: "POST", body: { params } }); toast(done); } catch (e) { toast(e.message); } drawPack(host, persona); };
  // the release names the draft on screen, by its id and hash: if it changed since, the server refuses
  $("#ctxrelease", host)?.addEventListener("click", (e) => { e.target.disabled = true; act("release_context_pack", { packId: shown.id, hash: shown.hash }, `Context pack v${shown.version} released.`); });
  $("#ctxpropose", host)?.addEventListener("submit", (e) => {
    e.preventDefault();
    const reason = $("#ctxreason", host).value.trim();
    if (!reason) { toast("Say why: a reason is required."); return; }
    act("propose_context_pack", { reason }, "New context pack version proposed; the works manager is told.");
  });
  // Outside assistants (web/mcp-connect.js): bind, revoke, and a manager's per-client switches
  $("#mcpbind", host)?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#mcpsubject", host), subject = input?.value.trim();
    if (input && !subject) { toast("Type the outside identity: the email or sub you sign in to the assistant with."); return; }
    act("bind_mcp_persona", input ? { subject } : {}, "Persona bound: your outside assistants act as you.");
  });
  host.querySelectorAll("[data-mcprevoke]").forEach((b) => b.addEventListener("click", () => { b.disabled = true; act("revoke_mcp_binding", { bindingId: b.dataset.mcprevoke }, "Binding revoked: those assistants are cut off."); }));
  host.querySelectorAll("[data-mcpclient]").forEach((c) => c.addEventListener("change", () => act("set_mcp_client_policy", { clientId: c.dataset.mcpclient, privateRecords: c.checked }, `Private records ${c.checked ? "on" : "off"} for that client.`)));
  $("#mcpaddclient", host)?.addEventListener("submit", (e) => {
    e.preventDefault();
    const clientId = $("#mcpclient", host).value.trim();
    if (!clientId) { toast("Type the client id: the token's azp or client_id."); return; }
    act("set_mcp_client_policy", { clientId, privateRecords: false }, "Client added, private records off.");
  });
}

const views = {
  async ask(q) {
    // your own chat and the group chats; a manager can read every person's chat, which stays one link away
    const chans = await api("/api/channels").catch(() => []), mine = chans.filter((c) => c.groupName || c.personId === state.user || (c.members || []).includes(state.user));
    view.innerHTML = `<div id="askv"><div class="row"><div><h1>Ask</h1></div></div>
      <nav class="convos" aria-label="Conversations"><a href="#/ask" aria-current="page">Site Agent</a>${mine.map((c) => `<a href="#/chat/${encodeURIComponent(c.id)}">${esc(c.label)}</a>`).join("")}${chans.length > mine.length ? `<a href="#/chat">All chats · ${chans.length}</a>` : ""}</nav>
      <form id="askf" class="askbar" role="search"><label for="askq" class="sr">Ask about any project, permit or procedure</label><textarea id="askq" rows="1" placeholder="Ask about any project, permit or procedure" autocomplete="off"></textarea><label class="btn" title="Attach a voice note, photo or PDF">Attach<input type="file" id="askfile" accept="audio/*,image/*,application/pdf" multiple class="sr"></label><span class="meta" id="askfiles"></span><button class="btn primary">Ask</button></form>
      <p class="meta">${esc(ATTACH_NOTICE)}</p><label class="meta"><input type="checkbox" id="askbeyond"> ${esc(CONSENT_LABEL)}</label>
      <div class="row askchips"><div class="btns" role="group" aria-label="Suggested questions">${ASK_SUGGEST.map((s) => `<button type="button" class="btn" data-suggest="${esc(s)}">${esc(s)}</button>`).join("")}</div>
        <span class="meta">Answers only use records your role can read. People show as roles and counts.</span></div>
      <p id="askannounce" class="sr" aria-live="polite"></p><div id="askout"></div></div>`;
    const out = $("#askout");
    let res = null, question = "", picked = 1;
    const draw = () => {
      const key = document.activeElement?.dataset?.key;
      out.innerHTML = capturedHtml(res.captured, res.notice, esc) + askHtml(question || "Field capture", res, picked, $("#clock").textContent.slice(0, 10), Math.max(400, out.clientWidth - 200));
      if (key) out.querySelector(`[data-key="${key}"]`)?.focus();
    };
    out.addEventListener("click", (e) => {
      const b = e.target.closest("[data-src]");
      if (!b || !res) return;
      picked = Number(b.dataset.src);
      draw();
      const s = res.sources.find((x) => x.n === picked);
      $("#askannounce").textContent = s ? `Source ${s.n}: ${s.title}` : "The answer snapshot";
    });
    const files = $("#askfile");
    files.addEventListener("change", () => { $("#askfiles").textContent = files.files.length ? `${files.files.length} attached` : ""; });
    bindWithdraw(out, (id) => { res.captured = res.captured.filter((c) => c.noteId !== id); }, (id) => { res.captured.forEach((c) => { if (c.noteId === id) c.consent = "site"; }); draw(); });
    const run = async (text) => {
      question = text.trim();
      const attached = files.files.length;
      if (!question && !attached) return;
      $("#askq").value = question;
      if (question) history.replaceState(null, "", `#/ask/${encodeURIComponent(question)}`);
      const btns = view.querySelectorAll("#askf button, [data-suggest]");
      btns.forEach((b) => { b.disabled = true; });
      out.innerHTML = `<p class="meta" role="status">Reading the knowledge graph…</p>`;
      try {
        // with attachments, each file is uploaded, then the ask names them; the words are optional
        const mediaIds = attached ? await uploadFiles(files) : [];
        res = await api("/api/plant/ask", { method: "POST", body: { ...(question ? { question } : {}), ...(mediaIds.length ? { mediaIds } : {}), ...(mediaIds.length && $("#askbeyond").checked ? { consentBeyond: true } : {}) } });
        if (question) asks.set(state.user, question, res); files.value = ""; $("#askbeyond").checked = false; $("#askfiles").textContent = ""; picked = res.sources.length ? 1 : 0; draw();
      }
      catch (err) { out.innerHTML = ""; $("#askbeyond").checked = false; toast(err.message); }
      btns.forEach((b) => { b.disabled = false; });
    };
    $("#askf").addEventListener("submit", (e) => { e.preventDefault(); run($("#askq").value); });
    $("#askq").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#askf").requestSubmit(); } });
    view.querySelectorAll("[data-suggest]").forEach((b) => b.addEventListener("click", () => run(b.dataset.suggest)));
    // a route visit (back, reload, a link) shows the answer this tab already has; only the top bar's fresh question asks
    if (q) {
      const kept = asks.get(state.user, q) || (state.askNow === q ? null : await api(`/api/plant/ask?q=${encodeURIComponent(q)}`).catch(() => null)); // a new tab or device gets the asker's last answer (D-5)
      if (kept) { question = q; res = kept; $("#askq").value = q; picked = res.sources.length ? 1 : 0; draw(); }
      else if (state.askNow === q) run(q);
      else { $("#askq").value = q; out.innerHTML = `<p class="meta">Not asked in this tab yet. Press Ask to ask the Site Agent.</p>`; }
      state.askNow = null;
    }
  },
  async console() {
    const [c, m, shift] = await Promise.all([api("/api/console"), api("/api/map"), shiftHtml()]);
    const train = c.train.map((s) => `<div class="stage"><h3>${esc(s.name)}</h3>
      ${s.alerts ? `<span class="badge">${pill(s.alerts + " alert" + (s.alerts > 1 ? "s" : ""), "high")}</span>` : ""}
      ${s.values.slice(0, 2).map((v) => `<span class="v ${isAlarm(v) ? "alarm" : ""}">${num(v.value)} ${esc(v.unit)}</span><span class="meta">${esc(v.name)}${srcTag(v)}</span>`).join("") || `<span class="meta">${s.assets.map((a) => esc(a.tag) + " " + esc(a.state)).join(" · ") || "—"}</span>`}</div>`).join("");
    const people = Object.entries(c.people).sort((a, b) => b[1].count - a[1].count).map(([z, p]) => `<li class="row"><span>${esc(z)} ${esc(m.zones.find((x) => x.id === z)?.name || "")}</span><span class="val">${p.count}</span></li>`).join("");
    const handover = c.drafts.find((d) => d.kind === "handover");
    view.innerHTML = `
      <div class="row"><div><h2>the works now</h2><h1>Riverbend works console</h1></div><span class="meta">${c.specChanges != null ? `<a href="#/proposals">Spec changes waiting: ${esc(c.specChanges)}</a> · ` : ""}demonstrable · synthetic data</span></div>
      <section class="panel" aria-label="Process train" style="margin:12px 0"><div class="train">${train}</div></section>
      <div class="grid console">
        <div class="grid">
          <section class="panel map" aria-label="Site"><div class="row"><h2>Site</h2><a href="#/map">Open map</a></div>${mapSvg(m, { compact: true })}</section>
          <section class="panel" aria-label="Shift handover"><h2>Handover draft · Shift Handover agent</h2>${handover ? `<pre>${esc(handover.body)}</pre>` : `<p class="empty">No handover drafted yet.</p>`}
            <div class="btns"><button class="btn" data-run="Shift Handover">Draft a new handover</button></div></section>
        </div>
        <div class="grid">
          <section class="panel" aria-label="Start of shift"><h2>Start of shift</h2>${shift}</section>
          <section class="panel" aria-label="Alerts"><h2>Alerts · ${c.alerts.length} active</h2><ul class="list">${c.alerts.map((a) => `<li><div class="row"><b>${esc(a.title)}</b>${pill(a.priority || a.severity, a.severity)}</div>
            <div class="meta">${a.consequence ? `consequence ${esc(a.consequence.label)} · ${esc(a.consequence.supply)} · ${esc(a.consequence.storageHours)} h storage · ` : ""}${link(a.id)}</div></li>`).join("") || `<li class="empty">No active alerts.</li>`}</ul></section>
          <section class="panel" aria-label="Proposals"><div class="row"><h2>Awaiting a person · ${c.proposals.length}</h2><a href="#/proposals">Review</a></div><ul class="list">${c.proposals.slice(0, 5).map((p) => `<li><b>${esc(p.action)}</b> <span class="meta">${esc(p.actorId)} · ${esc(p.id)}</span></li>`).join("") || `<li class="empty">Nothing waiting.</li>`}</ul></section>
          <section class="panel" aria-label="Agent activity"><div class="row"><h2>Agent activity</h2><a href="#/agents">Agent Hub</a></div><ul class="list">${runTreeHtml(runTree(c.runs), esc)}</ul></section>
          ${opcuaPanelHtml(c.opcua)}
          <section class="panel" aria-label="People on site"><h2>People on site by zone</h2><ul class="list">${people || `<li class="empty">Nobody recorded on site.</li>`}</ul></section>
          <section class="panel" aria-label="Chemicals"><h2>Chemicals</h2><ul class="list">${c.chemicals.map((ch) => `<li class="row"><span>${esc(ch.name)}</span><span class="val">${esc(ch.levelPct)}% ${ch.levelPct < ch.reorderPct ? pill("reorder", "medium") : ""}</span></li>`).join("")}</ul></section>
        </div>
      </div>`;
    bindMap(view);
  },
  // ---------- Executive overview: the first screen after sign-in (the twin, the metrics under it, the assistant beside) ----------
  async overview() {
    state.ov?.dispose(); state.ov = null; state.ovDraw = null;
    const kept = store.get("wwos.ovPeriod", "7d"), period = ["today", "7d", "mtd", "ytd"].includes(kept) ? kept : "7d";
    let [o, d, m] = await Promise.all([api(`/api/overview?period=${period}`), api("/api/plant"), api("/api/map")]);
    view.innerHTML = `<div class="row"><div><h2>the works at a glance</h2><h1>Riverbend works · Executive overview</h1></div>
        <span class="btns ovlinks"><a href="#/agents">View agents</a><a href="#/console">Works console</a><a href="#/plant">Plant</a></span></div>
      ${o.disclosure ? `<p class="meta">${esc(o.disclosure)}</p>` : ""}
      <div class="ov"><div class="grid">
          <section class="panel stage3d ovtwin" id="ovtwin" aria-label="Plant twin"><p class="meta ovlens" id="ovlens" aria-live="polite"></p><div class="ovbar"><span role="group" aria-label="Lens" class="btns"><button class="btn" data-lens="operations" aria-pressed="false" type="button"></button><button class="btn" data-lens="asset" aria-pressed="false" type="button"></button></span><span role="group" aria-label="Camera" class="btns"><button class="btn" id="ovhome" aria-label="Default view">Default view</button><button class="btn zin" id="ovin" aria-label="Zoom in">+</button><button class="btn" id="ovout" aria-label="Zoom out">−</button></span></div></section>
          <section class="panel" id="ovstatus" aria-label="Assets by class"></section>
          <section class="panel" aria-labelledby="ovpm"><div class="row"><h2 id="ovpm">Performance metrics</h2><span><label class="meta" for="ovperiod">Period </label><select id="ovperiod">${o.periods.map((p) => `<option value="${esc(p.id)}"${p.id === o.period ? " selected" : ""}>${esc(p.label)}</option>`).join("")}</select></span></div><div class="kpis" id="ovkpis"></div></section>
          <section class="panel" aria-label="Value chain"><h2>Value chain</h2><div id="ovchain"></div></section></div>
        <aside class="side"><section class="panel" id="ovrecs" aria-label="Recommendations"></section>
          <section class="panel" id="ovdue" aria-label="Maintenance due"></section>
          <section class="panel" aria-label="AI assistant"><h2>AI Assistant</h2>
            <form id="ovask" class="btns" style="flex-wrap:nowrap"><label class="sr" for="ovq">Ask the Site Agent</label><input id="ovq" maxlength="500" placeholder="What needs my attention today?" style="flex:1;min-width:0;background:var(--bg2);border:1px solid var(--line);padding:8px"><button class="btn primary">Ask</button></form>
            <div id="ovans" aria-live="polite"></div></section></aside></div>`;
    const twin = $("#ovtwin");
    state.ovLens = ["asset", "operations"].includes(store.get("wwos.ovLens", "operations")) ? store.get("wwos.ovLens", "operations") : "operations";
    // the twin's tints ride on the machine states, so a refresh repaints in place and never remounts the 3D view
    const draw = (no, nd) => {
      if (!view.contains(twin) || no.period !== $("#ovperiod").value) return; // a late reply for another period
      o = no; d = nd || d;
      if (twin.classList.contains("flat")) { twin.querySelector(".plantsvg").innerHTML = plantSvg(d, m); bindMap(twin); }
      $("#ovkpis").innerHTML = o.kpis.map((k) => kpiHtml(k, esc)).join("");
      $("#ovchain").innerHTML = chainHtml(o.chain, esc);
      { const recs = $("#ovrecs"), was = [...recs.querySelectorAll("details")].map((x) => x.open); recs.innerHTML = recsHtml(o.recommendations, esc); recs.querySelectorAll("details").forEach((x, i) => { x.open = !!was[i]; }); } // a refresh must not close what a person is reading
      $("#ovstatus").innerHTML = statusHtml(o.assets.byClass, esc);
      $("#ovdue").innerHTML = dueHtml(o.assets.due, o.assets.dueWithinDays, esc);
      const s = plantStates(d);
      for (const mc of d.machines) if (mc.positionId) s[mc.positionId].tint = state.ovLens === "asset" ? HEALTH_TINT[mc.health?.band] ?? null : o.tint[mc.positionId] ?? null;
      for (const mc of d.machines) if (mc.positionId) s[mc.positionId].why = tintWhy(state.ovLens, mc, o);
      state.ov?.setStates(s);
      const c = o.recommendations.counts, lb = (l) => twin.querySelector(`[data-lens="${l}"]`);
      if (!lb("asset")) return; // the flat plan has no lens
      lb("operations").textContent = `Operations view (${c.proposals + c.alerts})`;
      lb("asset").textContent = `Asset view (${d.machines.filter((x) => ["fair", "poor"].includes(x.health?.band)).length})`;
      for (const l of ["operations", "asset"]) lb(l).setAttribute("aria-pressed", String(state.ovLens === l));
      { const s = lensSaid(state.ovLens, d.machines, o), el = $("#ovlens"); if (el.textContent !== s) el.textContent = s; } // a live region: the same text rewritten can be announced again
    };
    state.ovDraw = draw;
    draw(o);
    $("#ovperiod").addEventListener("change", async (e) => {
      store.set("wwos.ovPeriod", e.target.value);
      try { draw(await api(`/api/overview?period=${encodeURIComponent(e.target.value)}`)); } catch (err) { toast(err.message); }
    });
    bindWithdraw($("#ovans"));
    $("#ovask").addEventListener("submit", async (e) => {
      e.preventDefault();
      const q = $("#ovq").value.trim(), btn = $("#ovask button"), out = $("#ovans");
      if (!q) return;
      btn.disabled = true;
      out.innerHTML = `<div class="msg me">${esc(q)}</div><div class="msg meta">Reading live data and documents…</div>`;
      try {
        const r = await api("/api/plant/ask", { method: "POST", body: { question: q } });
        asks.set(state.user, q, r);
        out.lastElementChild.outerHTML = `<div class="msg">${answerHtml(r.answer, r.citations)}${r.citations.length ? `<br><span class="cite">${citeHtml(r.citations.map((c) => `[${c.id}]`).join(" · "), r.citations)}</span>` : ""}</div>`;
        out.insertAdjacentHTML("beforeend", capturedHtml(r.captured, r.notice, esc) + `<div class="btns"><a class="btn" href="#/ask/${encodeURIComponent(q)}">Open in Ask with its evidence</a></div>`);
        if (r.focus.length && state.ov) { state.ov.highlight(r.focus); state.ov.frame(r.focus, { min: 60, tilt: 0.9 }); }
      } catch (err) { out.lastElementChild.remove(); toast(err.message); }
      btn.disabled = false;
    });
    // phones and browsers without WebGL get the SVG plan; the camera buttons go with the 3D view
    const flat = (why) => {
      state.ov?.dispose(); state.ov = null;
      twin.classList.add("flat");
      twin.innerHTML = `<div class="plantsvg">${plantSvg(d, m)}</div>${why ? `<p class="meta" style="padding:0 10px">${esc(why)} Showing the site plan.</p>` : ""}`;
      bindMap(twin);
    };
    if (innerWidth < 720) return flat("");
    const { mountPlant, webglAvailable } = await import("/plant.js");
    if (!view.contains(twin)) return; // left the page while three.js loaded
    if (!webglAvailable()) return flat("3D is not available in this browser.");
    const weak = navigator.deviceMemory && navigator.deviceMemory <= 4;
    try {
      state.ov = mountPlant(twin, { ...d, zones: m.zones }, { mode: weak ? "blueprint" : "physical", home: { position: [-75, 185, 235], target: [0, 0, 10] }, onSelect: (it) => { if (it?.assetId) location.hash = `#/asset/${encodeURIComponent(it.assetId)}`; }, onLost: () => flat("The 3D view lost its graphics context."), onSlow: () => state.ov?.setMode("blueprint") });
    } catch (e) { return flat(`3D could not start (${e.message}).`); }
    draw(o);
    for (const b of twin.querySelectorAll("[data-lens]")) b.addEventListener("click", () => { state.ovLens = b.dataset.lens; store.set("wwos.ovLens", state.ovLens); draw(o); });
    $("#ovhome").addEventListener("click", () => state.ov?.home());
    $("#ovin").addEventListener("click", () => state.ov?.zoom(0.8));
    $("#ovout").addEventListener("click", () => state.ov?.zoom(1.25));
  },
  async refreshOverview() {
    const period = $("#ovperiod")?.value || "7d";
    const [o, d] = await Promise.all([api(`/api/overview?period=${encodeURIComponent(period)}`), api("/api/plant")]);
    state.ovDraw?.(o, d);
  },

  async map() {
    const m = await api("/api/map");
    const L = state.layers;
    const roll = m.muster.on ? `<section class="panel"><h2>Muster roll · started ${time(m.muster.since)}</h2><p><b>${m.muster.people.filter((p) => p.checkedIn).length} of ${m.muster.people.length}</b> accounted for</p>
      <ul class="list">${m.muster.people.map((p) => `<li class="row"><span>${esc(p.id)} · ${esc(p.role)}<br><span class="meta">last zone ${esc(p.zoneId)}</span></span>${p.checkedIn ? pill("checked in", "done") : `<button class="btn" data-checkin="${esc(p.id)}">Mark found</button>`}</li>`).join("")}</ul></section>` : "";
    view.innerHTML = `<div class="row"><div><h2>where everything is</h2><h1>Site map</h1></div>
      <div class="btns"><button class="btn ${m.muster.on ? "" : "primary"}" id="muster">${m.muster.on ? "End muster" : "Start muster"}</button></div></div>
      <div class="layers" role="group" aria-label="Layers">${Object.keys(L).map((k) => `<label><input type="checkbox" data-layer="${k}" ${L[k] ? "checked" : ""}> ${k}</label>`).join("")}</div>
      <div class="grid console"><section class="panel map">${mapSvg(m)}<p class="meta">Dots: green running, blue standby, grey isolated. Red rings: active alert. Amber numbers: people by zone. Dashed amber: open permit.</p></section><div class="grid">${roll}
      <section class="panel"><h2>Zones</h2><div class="tscroll"><table><thead><tr><th>Zone</th><th>Hazard</th><th>Assets</th><th>People</th></tr></thead><tbody>${m.zones.map((z) => `<tr><td>${esc(z.id)} ${esc(z.name)}</td><td>${esc(z.hazard)}</td><td class="val">${z.assets.length}</td><td class="val">${z.people}</td></tr>`).join("")}</tbody></table></div></section></div></div>`;
    bindMap(view);
    view.querySelectorAll("[data-layer]").forEach((c) => c.addEventListener("change", () => { L[c.dataset.layer] = c.checked; views.map(); }));
    $("#muster").addEventListener("click", async () => { try { await api("/api/muster", { method: "POST", body: { on: !m.muster.on } }); views.map(); } catch (e) { toast(e.message); } });
    view.querySelectorAll("[data-checkin]").forEach((b) => b.addEventListener("click", async () => { await api("/api/muster/checkin", { method: "POST", body: { personId: b.dataset.checkin } }); views.map(); }));
  },

  // ---------- Region (Region design §6): the site manager's 07:00 screen, and where analysis starts outside the fence ----------
  async region(arg) {
    const q = new URLSearchParams(arg || ""), enc = encodeURIComponent;
    const [d, since, risks] = await Promise.all([api("/api/region"), api("/api/region/since"), api("/api/region/risks")]);
    state.region?.dispose();
    state.region = null;
    let cur = d, trails = [], curScene = null, lastRefresh = Date.now(); // cur: the latest payload; panels and focus read it, never the page-load copy
    const phone = matchMedia("(max-width: 720px)").matches;
    const band = (b) => `<span class="band ${esc(b)}">${esc(b)}</span>`;
    const STAGE = { intake: "the intake", main: "the raw-water main", clar: "clarification", filt: "filtration" };
    const cap = risks.capacity;
    const res = risks.storage.sites.map((s) => `<li>${esc(s.name)}: ${s.storageHours ?? "—"} h ${s.flagged ? pill("under 12 h", "red") : ""}</li>`).join("");
    const cards = `<section class="panel rcard" aria-label="Since you left"><div class="row"><h3>Since you left <small class="meta">${time(since.since)}</small></h3><button class="btn" id="seen">Mark seen</button></div>
        <ul class="rlist">${since.items.map((i) => `<li><button class="linkish" data-si="${esc(i.kind)}|${esc(i.trackerId || i.projectId || i.id)}">${esc(i.text)}</button>${i.stillOpen ? ` ${pill("still open", "amber")}` : ""}</li>`).join("") || "<li>Nothing new.</li>"}</ul>${since.more ? `<p class="meta">${since.more} more</p>` : ""}</section>
      <section class="panel rcard" aria-label="Today's supply risks"><h3>Today's supply risks</h3><ul class="rlist">
        <li>Raw water: ${band(risks.rawWater.band)} <small class="meta">satellite NDTI is an index, not calibrated; intake ${num(risks.rawWater.inputs[2].value)} NTU</small></li>
        <li>Treatment: <b>${cap.capacityMlD} ML/d</b> against demand ${cap.demandMlD != null ? `${num(cap.demandMlD)} ML/d` : "unknown"} ${cap.shortfallMlD > 0 ? pill(`short by ${num(cap.shortfallMlD)} ML/d`, "red") : ""}<small class="meta"> ${cap.outOfServiceMlD} ML/d out of service, limited by ${esc(STAGE[cap.limiting] || cap.limiting)}</small></li>${res}</ul></section>`;
    const timeline = `<div class="rtimeline" role="group" aria-label="Scene timeline">${d.scenes.filter((s) => s.inWindow || s.mission === "S2").slice(-14).map((s) => {
      const ok = Object.values(s.usable).some(Boolean);
      return `<button class="scene ${ok ? "" : "cloudy"} ${s.processed ? "" : "pending"}" data-scene="${esc(s.id)}" ${!s.inWindow || !s.processed ? "disabled" : ""} title="${esc(s.id)} · ${s.mission === "S2" ? `${s.cloudPct}% cloud${ok ? "" : ", unusable"}` : "radar"}">${esc(s.acquiredAt.slice(5, 10))}<small>${s.mission}${s.mission === "S2" ? ` ${s.cloudPct}%` : ""}</small></button>`;
    }).join("")}<label class="sr" for="gidx">Index</label><select id="gidx"><option value="ndti">NDTI turbidity</option><option value="ndci">NDCI chlorophyll</option><option value="ndwi">NDWI water</option><option value="mndwi">MNDWI water</option></select><small class="meta">index, not calibrated</small></div>`;
    const LAYERS = [["region", "Catchment and river", true], ["projects", "Project footprints", true], ["grid", "Satellite index grid", false], ["detections", "Detections", true], ["plant", "Fixed plant and remote sites", true], ["trackers", "Tagged things", true], ["alerts", "Alerts", true]];
    const layerState = Object.fromEntries(LAYERS.map(([k, , def]) => [k, def]));
    // l=grid,-region: a layer turned on, or off with a leading "-" ("+" would read back as a space)
    for (const k of (q.get("l") || "").split(",").map((x) => x.trim()).filter(Boolean)) { const off = k.startsWith("-"), key = k.replace(/^-/, ""); if (key in layerState) layerState[key] = !off; }
    const FILTERS = [["pump_station", "Pump stations"], ["reservoir", "Reservoirs"], ["valve_chamber", "Valve chambers"], ["vehicle", "Works vehicles"], ["portable", "Portable plant"], ["contractor", "Contractors"]];
    const rail = `<section class="panel rrail" aria-label="Layers and filters"><h3>Layers</h3>${LAYERS.map(([k, label]) => `<label><input type="checkbox" data-rlayer="${k}" ${layerState[k] ? "checked" : ""}> ${label}</label>`).join("")}
      <h3>Filter</h3>${FILTERS.map(([k, label]) => `<label><input type="checkbox" data-rfilter="${k}" checked> ${label}</label>`).join("")}
      <label><input type="checkbox" data-rfilter="alarmOnly"> In alarm only</label><label><input type="checkbox" data-rfilter="staleOnly"> Stale or lost tags only</label>${d.live ? `<p class="meta">Live: ${esc(d.live.ok ? `${d.live.name}, ${d.live.scene.acquiredAt.slice(0, 10)}, NDTI mean ${num(d.live.stats.ndti.mean)} (index, not calibrated)` : d.live.reason)}</p>` : ""}</section>`;
    const ops = d.operations || [];
    const tabs = `<section class="panel rtabs"><div id="rpanel" aria-live="polite"></div><div class="btns" role="tablist"><button class="btn" role="tab" data-rtab="projects" aria-selected="true">Projects (${d.projects.length})</button><button class="btn" role="tab" data-rtab="ops" aria-selected="false">Operations (${ops.length})</button></div>
      <ul class="rlist" id="rtab-projects">${d.projects.map((p) => `<li><button class="linkish" data-proj="${esc(p.id)}">${esc(p.title)}</button> ${p.status.overdue.length ? pill("overdue", "amber") : ""}<small class="meta">${esc(p.start)} to ${esc(p.end)}</small></li>`).join("")}</ul>
      <ul class="rlist" id="rtab-ops" hidden>${ops.map((o) => `<li><button class="linkish" data-op="${esc(o.kind)}|${esc(o.id)}">${esc(o.label)}</button> <small class="meta">${esc(o.kind)}</small></li>`).join("") || "<li>No operations running.</li>"}</ul></section>`;
    view.innerHTML = `<div id="regionv"><div class="row"><div><h2>the region · ${esc(d.clock.slice(0, 16).replace("T", " "))} plant · synthetic works</h2><h1>Region</h1></div><div class="btns"><a class="btn" href="#/map">Site map</a><a class="btn" href="#/plant">Plant</a><button class="btn" id="clearfocus" hidden>Clear focus</button></div></div>
      <div class="rcards">${cards}</div>${phone ? "" : timeline}
      <div class="rgrid ${phone ? "phone" : ""}">${phone ? "" : rail}<section class="panel rmap" aria-label="Region map">${phone ? `<button class="btn primary" id="showmap">Show on map</button>` : ""}</section>${tabs}</div></div>`;

    const panel = $("#rpanel");
    let lastView = { center: (q.get("c") || "").split(",").map(Number).filter(Number.isFinite), zoom: Number(q.get("z")) || null };
    // the view lives in the hash (centre, zoom, layers that differ from the defaults, focus), so Back from the plant restores it
    const keepHash = (v = lastView) => {
      lastView = v;
      const l = LAYERS.filter(([k, , def]) => layerState[k] !== def).map(([k]) => `${layerState[k] ? "" : "-"}${k}`).join(",");
      history.replaceState(null, "", `#/region/c=${v.center.map((x) => x.toFixed(5)).join(",")}&z=${v.zoom}${l ? `&l=${l}` : ""}${q.get("focus") ? `&focus=${q.get("focus")}` : ""}`);
    };
    const restored = lastView.center.length === 2;
    const mount = async () => {
      try {
        const { mountRegion } = await import("/region.js");
        state.region = mountRegion($(".rmap"), d, {
          start: { center: restored ? lastView.center : null, zoom: lastView.zoom, layers: layerState },
          onSelect: (s) => select(s), onView: keepHash,
          onEnterPlant: () => { location.hash = `#/plant/${enc(d.works.plantModelId ? `${d.works.plantModelId}:STR-10UPA01` : "")}`; }
        });
        if (q.get("focus")) {
          const [k, id] = q.get("focus").split(":"), det = k === "detection" && d.detections.find((x) => x.id === id);
          focus(k, id, { fit: !restored });
          if (det && layerState.grid) loadGrid(det.sceneId); // the grid that was showing comes back with its detection
        }
      } catch (e) {
        $(".rmap").innerHTML = `<p class="sub">The map could not load (${esc(e.message)}). The cards and lists above still work.</p>`;
      }
    };
    const focus = async (kind, id, { fit = true } = {}) => {
      try {
        const f = await api(`/api/region/focus/${kind}/${enc(id)}`);
        trails = f.trackerIds;
        if (trails.length) { cur = await api(`/api/region?trails=${trails.map(enc).join(",")}`); state.region?.setData(cur); }
        state.region?.focus(f, { fit });
        $("#clearfocus").hidden = false;
        q.set("focus", `${kind}:${id}`);
        keepHash();
      } catch (e) { toast(e.message); }
    };
    const clearFocus = () => {
      trails = [];
      cur = { ...cur, trackers: cur.trackers.map(({ trail, ...t }) => t) };
      state.region?.setData(cur);
      state.region?.clearFocus();
      $("#clearfocus").hidden = true;
      q.delete("focus");
      keepHash();
    };
    // live updates: at most every 15 s, keeping trails and focus, so hover labels and reading are not interrupted
    state.regionRefresh = async () => {
      if (!state.region || Date.now() - lastRefresh < 15000) return;
      lastRefresh = Date.now();
      cur = await api(`/api/region${trails.length ? `?trails=${trails.map(enc).join(",")}` : ""}`);
      state.region?.setData(cur);
    };
    const ago = (iso) => { const m = Math.max(0, Math.round((Date.parse(cur.clock) - Date.parse(iso)) / 60000)); return m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`; };
    const showProject = async (id) => {
      const p = await api(`/api/projects/${enc(id)}/panel`);
      const pct = p.progress.budgetZar ? Math.round((p.progress.spendZar / p.progress.budgetZar) * 100) : 0;
      panel.innerHTML = `<h3>${esc(p.title)}</h3><p class="meta">${esc(p.start)} to ${esc(p.end)} · owner ${esc(p.ownerId)}</p>
        <h4>Footprint and who is on it</h4><ul class="rlist">${p.footprint.trackers.map((t) => `<li>${esc(t.name)} ${t.signal !== "live" ? pill(t.signal, "amber") : ""}</li>`).join("") || "<li>Nobody tagged on site now.</li>"}${p.footprint.permits.map((x) => `<li>Permit ${link(x.id)} open</li>`).join("")}</ul>
        <h4>Progress and money</h4><p>${p.progress.status.milestones.claimed} of ${p.progress.status.milestones.total} milestones claimed, ${p.progress.status.milestones.confirmed} confirmed. R ${(p.progress.spendZar / 1e6).toFixed(2)} m committed of R ${(p.progress.budgetZar / 1e6).toFixed(2)} m (${pct}%).</p><p class="meta">${p.progress.lastReport ? `Last report ${time(p.progress.lastReport.at)}: ${esc(p.progress.lastReport.text)}` : "No report yet."}</p>
        <h4>Impact on operations</h4><p>${esc(p.impact.text || "None recorded.")}</p>${p.impact.outOfService.length ? `<ul class="rlist">${p.impact.outOfService.map((x) => `<li>${esc(x.name)}${x.part ? ` (${esc(x.part)})` : ""} out of service ${esc(x.from)} to ${esc(x.to)}</li>`).join("")}</ul>` : ""}<p class="meta">${esc(p.impact.supplyRisk)}</p>
        <h4>Issues and risks</h4><ul class="rlist">${p.issues.map((i) => `<li>${esc(i.text)}${i.auditId ? ` <a href="#/audit" class="meta">log #${i.auditId}</a>` : ""}</li>`).join("") || "<li>None open.</li>"}</ul>`;
      focus("project", id);
    };
    const select = (s) => {
      if (s.kind === "detection") {
        const x = cur.detections.find((y) => y.id === s.id);
        if (!x) return;
        const sampled = (x.sampleIds || []).length;
        panel.innerHTML = `<h3>${esc(x.kind)} · ${esc(x.status)}</h3><p>${esc(String(x.index || "").toUpperCase())} z ${esc(x.z)} against the 90-day baseline in ${esc(x.aoiId)}, scene ${esc(x.sceneId)} (${x.cloudPct ?? "—"}% cloud). Confidence ${esc(x.confidence)}.</p><p class="meta">Index, not calibrated: a person confirms or rejects it with a raw-water sample.</p><p>${link(x.id, "Open the record")} · ${sampled} raw-water sample(s) attached</p><div class="btns"><button class="btn" data-op="detection|${esc(x.id)}">Focus the response</button>${x.status === "suggested" ? `<button class="btn primary" data-review="confirmed|${esc(x.id)}" ${sampled ? "" : 'disabled title="Needs a raw-water sample"'}>Confirm</button><button class="btn" data-review="rejected|${esc(x.id)}" ${sampled ? "" : 'disabled title="Needs a raw-water sample"'}>Reject</button>` : ""}</div>`;
        loadGrid(x.sceneId);
      } else if (s.kind === "tracker") {
        const t = cur.trackers.find((y) => y.id === s.id);
        if (!t) return;
        panel.innerHTML = `<h3>${esc(t.name)}</h3><p>${t.signal === "live" ? `Live, ping ${ago(t.pingAt)}` : `${esc(t.signal)}: last seen ${ago(t.pingAt)}`} · ${num(t.speedKmh)} km/h${t.eta ? ` · ETA ${esc(t.eta.slice(11, 16))}` : ""}${t.state ? ` · ${esc(t.state)}` : ""}${t.fuelPct != null && t.kind === "portable" ? ` · fuel ${t.fuelPct}% · ${t.runHours} h` : ""}</p>${t.projectId ? `<p><button class="linkish" data-proj="${esc(t.projectId)}">${esc(t.projectId)}</button></p>` : ""}`;
        state.region?.select(t.id);
      } else if (s.kind === "site") {
        const x = cur.sites.find((y) => y.id === s.id);
        if (!x) return;
        panel.innerHTML = `<h3>${esc(x.name)}</h3><ul class="rlist">${x.readings.map((r) => `<li>${esc(r.name)}: ${num(r.value)} ${esc(r.unit)}${srcTag(r)}${isAlarm(r) ? ` ${pill("alarm", "red")}` : ""}</li>`).join("")}</ul>`;
        state.region?.select(x.id);
      } else if (s.kind === "project") showProject(s.id);
      else panel.innerHTML = `<p>${link(s.id)}</p>`;
    };
    // a scene's grid in the chosen index (radar scenes have only backscatter); the map says which scene and index it shows
    const loadGrid = async (sceneId) => {
      curScene = sceneId;
      const radar = sceneId.startsWith("S1-"), index = radar ? "vv" : $("#gidx") ? $("#gidx").value : "ndti";
      try {
        state.region?.setGrid(await api(`/api/region/scenes/${enc(sceneId)}/grid?index=${index}`));
        layerState.grid = true;
        const c = view.querySelector('[data-rlayer="grid"]');
        if (c) c.checked = true;
        keepHash();
      } catch (e) { toast(e.message); }
    };

    $("#regionv").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.proj) showProject(b.dataset.proj);
      if (b.dataset.op) { const [k, id] = b.dataset.op.split("|"); focus(k, id); if (k === "detection") select({ kind: "detection", id }); }
      if (b.dataset.si) {
        const [k, id] = b.dataset.si.split("|");
        if (k === "detection") { focus("detection", id); select({ kind: "detection", id }); }
        else if (k === "project" || k === "issue") showProject(id);
        else if (k === "site") select({ kind: "site", id });
        else if (k === "geofence" || k === "tracker") select({ kind: "tracker", id });
      }
      if (b.dataset.scene) loadGrid(b.dataset.scene);
      if (b.dataset.review) { const [verdict, id] = b.dataset.review.split("|"); api("/api/actions/review_detection", { method: "POST", body: { params: { detectionId: id, verdict } } }).then(() => { toast(`Detection ${verdict}.`); views.region(location.hash.replace(/^#\/region\/?/, "")); }, (err) => toast(err.message)); }
      if (b.dataset.rtab) { for (const t of view.querySelectorAll("[data-rtab]")) t.setAttribute("aria-selected", String(t === b)); $("#rtab-projects").hidden = b.dataset.rtab !== "projects"; $("#rtab-ops").hidden = b.dataset.rtab !== "ops"; }
    });
    view.querySelectorAll("[data-rlayer]").forEach((c) => c.addEventListener("change", () => { layerState[c.dataset.rlayer] = c.checked; state.region?.setLayer(c.dataset.rlayer, c.checked); keepHash(); }));
    view.querySelectorAll("[data-rfilter]").forEach((c) => c.addEventListener("change", () => state.region?.setFilter(c.dataset.rfilter, c.checked)));
    $("#gidx")?.addEventListener("change", () => { if (curScene && !curScene.startsWith("S1-")) loadGrid(curScene); });
    $("#seen").addEventListener("click", async () => { await api("/api/region/since", { method: "POST" }); views.region(location.hash.replace(/^#\/region\/?/, "")); });
    $("#clearfocus").addEventListener("click", clearFocus);
    document.onkeydown = (e) => { if (e.key === "Escape" && state.region && location.hash.startsWith("#/region")) clearFocus(); };
    if (phone) $("#showmap").addEventListener("click", () => { $("#showmap").remove(); mount(); });
    else await mount();
  },
  async refreshRegion() {
    await state.regionRefresh?.();
  },
  async assets() {
    const { classes } = await api("/api/assets/classes");
    view.innerHTML = `<h2>every machine, ontologised</h2><h1>Assets and twin</h1><p class="sub">Hero assets open in the Asset Workbench with a 3D breakdown and the Technician Copilot.</p>
      ${classes.map((c) => classHtml(c, esc)).join("") || `<p class="empty">No assets you can see.</p>`}`;
  },

  async plant(id) {
    const [d, m] = await Promise.all([api("/api/plant"), api("/api/map")]);
    state.plant?.dispose();
    state.plant = null;
    state.bloom?.dispose();
    state.bloom = null;
    state.plantRev = d.model.id;
    const enc = encodeURIComponent;
    const contact = d.structures.find((s) => s.kind === "contact_tank") || d.structures[d.structures.length - 1];
    const chips = ["chlorine", contact && `upstream of ${contact.tag}`, "neighbours of SITE-RB", "turbidity", "people on HLP-B", "people on site"].filter(Boolean);
    view.innerHTML = `<div class="row"><div><h2>the works as drawn · plant model rev ${esc(d.model.rev)} · released ${time(d.model.release && d.model.release.at)}${d.model.release?.byRole ? ` by the ${esc(d.model.release.byRole)}` : ""}</h2><h1>Plant</h1></div>
        <div class="btns"><span class="btns ptabs" role="tablist" aria-label="Plant view"><button class="btn" role="tab" data-ptab="3d" aria-controls="p3d">3D</button><button class="btn" role="tab" data-ptab="graph" aria-controls="pgraph">Graph</button></span><a class="btn" href="#/plantmodels">Revisions and review</a><a class="btn" href="#/board/new">New board</a><a class="btn" href="#/map">Site map</a></div></div>
      <div class="plantwrap"><section class="panel bloom" id="pgraph" role="tabpanel" aria-label="Plant knowledge graph">
          <form id="bq" class="bloombar"><label for="bqi">Query the graph</label><input id="bqi" maxlength="200" autocomplete="off" placeholder="chlorine · upstream of 16UGH01 · neighbours of SITE-RB"><button class="btn primary">Run</button><button type="button" class="btn" id="breset">Reset</button></form>
          <div class="bloomchips">${chips.map((c) => `<button type="button" class="chip" data-bchip="${esc(c)}">${esc(c)}</button>`).join("")}</div>
          <p class="bstat" id="bstat" aria-live="polite"></p><div class="bloomlegend" id="blegend" aria-label="Node types"></div></section>
        <section class="panel stage3d plant" id="p3d" role="tabpanel" aria-label="3D plant" hidden><div class="disclose badge">${esc(d.model.disclosure)}</div>
        <div class="plantbar" role="group" aria-label="View"><button class="btn" data-pmode="physical">Physical</button><button class="btn" data-pmode="blueprint">Blueprint</button><button class="btn" data-popt="xray">X-ray</button><button class="btn" data-popt="skeletal">Skeletal map</button><button class="btn" id="pclear">Clear</button></div></section>
        <aside class="side"><section class="panel" id="pagent"><h2>Site Agent</h2>
          <form id="pask" class="btns" style="flex-wrap:nowrap"><label class="sr" for="pq">Ask the Site Agent</label><input id="pq" maxlength="500" placeholder="What is happening with the turbidity alert?" style="flex:1;background:var(--bg2);border:1px solid var(--line);padding:8px"><label class="btn" title="Attach a voice note, photo or PDF">Attach<input type="file" id="pfile" accept="audio/*,image/*,application/pdf" multiple class="sr"></label><button class="btn primary">Ask</button></form>
          <p class="meta">${esc(ATTACH_NOTICE)}</p><div id="pans" aria-live="polite"></div></section>
        <section class="panel" id="psel" aria-live="polite"></section></aside></div>
      <button class="drawtab" id="drawtab" aria-expanded="false" aria-controls="pdraw">Drawings</button>
      <aside class="drawer" id="pdraw" aria-label="P&amp;ID drawings" hidden><div class="row"><h2>P&amp;ID drawings</h2><button class="btn" id="drawclose">Close</button></div>
        <label class="field">Sheet <select id="drawsel"></select></label><p class="meta" id="drawmeta"></p>
        <section class="drawsel-panel" id="drawpanel" aria-live="polite"></section><div class="sheet" id="drawsvg"></div></aside>`;
    const stage = $(".stage3d.plant"), graphEl = $("#pgraph"), side = $("#psel"), stageHtml = stage.innerHTML;
    // ---- P&ID drawer: the released model's sheets, drawn and pruned server-side (src/drawings/sheet.mjs) ----
    const drawtab = $("#drawtab"), drawer = $("#pdraw"), drawsel = $("#drawsel"), sheetEl = $("#drawsvg"), panel = $("#drawpanel");
    let sheetTags = {}; // tag -> 3D id, for what this viewer may see (server-built)
    const loadSheet = async (n) => {
      const s = await api(`/api/plant/sheets/${enc(n)}`);
      sheetEl.innerHTML = s.svg; // our own SVG, every value escaped by the renderer
      sheetTags = s.tags || {};
      panel.innerHTML = ""; delete panel.dataset.tag; // a new sheet starts with nothing selected
      $("#drawmeta").textContent = `${s.title} · rev ${s.rev} · laid out from the sheet's connections · showing only what you may see`;
      store.set("wwos.sheet", n);
    };
    const drawOpen = async (open) => {
      drawer.hidden = !open; drawtab.setAttribute("aria-expanded", String(open));
      if (!open) return drawtab.focus();
      if (!drawsel.options.length) {
        const list = await api("/api/plant/sheets");
        drawsel.innerHTML = list.map((s) => `<option value="${esc(s.number)}">${esc(s.number)} rev ${esc(s.rev)}</option>`).join("");
        const last = store.get("wwos.sheet", null);
        if (list.some((s) => s.number === last)) drawsel.value = last;
        await loadSheet(drawsel.value);
      }
      drawsel.focus();
    };
    drawtab.addEventListener("click", () => drawOpen(drawer.hidden).catch((e) => toast(e.message)));
    $("#drawclose").addEventListener("click", () => drawOpen(false));
    drawsel.addEventListener("change", () => loadSheet(drawsel.value).catch((e) => toast(e.message)));
    drawer.addEventListener("keydown", (e) => { if (e.key === "Escape") drawOpen(false); });
    // select a tag: it turns white, the panel says what it is and offers 3D, upstream and downstream
    const mark = (cls, tags = []) => {
      sheetEl.querySelectorAll(`.${cls}`).forEach((el) => el.classList.remove(cls));
      for (const t of tags) sheetEl.querySelectorAll(`[data-tag="${CSS.escape(t)}"]`).forEach((el) => el.classList.add(cls));
    };
    const selectTag = async (el) => {
      const tag = el.dataset.tag, id = sheetTags[tag];
      mark("up"); mark("dn"); mark("sel", [tag]);
      panel.dataset.tag = tag;
      panel.innerHTML = `<h3>${esc(tag)}</h3><p class="meta" id="dpwhat"></p>${id ? `<div class="btns"><button class="btn" data-dp="3d">Show in 3D</button>
        <button class="btn" data-dp="upstream">Upstream</button><button class="btn" data-dp="downstream">Downstream</button><button class="btn" data-canvas="${esc(id)}">Open on canvas</button></div><p class="meta" id="dpwalk"></p>` : ""}`;
      const what = $("#dpwhat");
      if (!id) { what.textContent = "Drawn here only: no single plant object to show in 3D."; return; }
      const o = await api(`/api/objects/${enc(id)}`).catch(() => null);
      if (panel.dataset.tag === tag && o) what.textContent = `${o.object.type} · ${o.object.name || o.object.title || id}`;
    };
    sheetEl.addEventListener("click", (e) => { const el = e.target.closest("[data-tag]"); if (el) selectTag(el).catch((err) => toast(err.message)); });
    sheetEl.addEventListener("keydown", (e) => {
      // from the keyboard, focus moves to the panel's first button (the panel sits above the sheet)
      if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("[data-tag]")) { e.preventDefault(); selectTag(e.target).then(() => panel.querySelector("button")?.focus(), (err) => toast(err.message)); }
    });
    panel.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-dp]"), tag = panel.dataset.tag, id = tag && sheetTags[tag];
      if (!b || !id) return;
      try {
        if (b.dataset.dp === "3d") {
          drawOpen(false); await setTab("3d");
          if (!state.plant) return toast("The 3D view isn't available on this device.");
          state.plant.flyTo(id); state.plant.highlight([id]); return;
        }
        const dir = b.dataset.dp, w = await api(`/api/plant/graph/${dir}/${enc(id)}`);
        if (panel.dataset.tag !== tag) return; // the selection moved on while the walk was loading
        // the tag an item is drawn under here: itself, or the typical (15HFA##) that stands for it
        const drawnAs = (t) => t && (sheetEl.querySelector(`[data-tag="${CSS.escape(t)}"]`) ? t : [...sheetEl.querySelectorAll('[data-tag$="##"]')].map((el) => el.dataset.tag).find((d) => t.startsWith(d.slice(0, -2))));
        const own = (i) => i.id === id || i.host === id || (w.host && (i.id === w.host || i.host === w.host)); // itself, its building, its siblings
        const items = w.items.filter((i) => !own(i)), here = items.filter((i) => drawnAs(i.tag)); // a structure's own machines are not its upstream
        mark("up"); mark("dn"); mark(dir === "upstream" ? "up" : "dn", here.map((i) => drawnAs(i.tag)));
        const away = {};
        for (const i of items.filter((x) => !here.includes(x))) (away[i.sheet || "not on a sheet"] ||= []).push(i.tag || i.id);
        $("#dpwalk").textContent = !items.length ? `Nothing ${dir} of ${tag} in the released model.`
          : `${here.length} ${dir} on this sheet${Object.keys(away).length ? `. Also ${dir}: ${Object.entries(away).map(([s, t]) => `${s}: ${[...new Set(t)].join(", ")}`).join(" · ")}` : ""}.`;
      } catch (err) { toast(err.message); }
    });
    let tab = null;

    // ---- graph (Bloom): the KG the agents query, through the same MCP door, as the acting person ----
    const { mountBloom, plantGraph, atlasGraph, parseQuery, colourOf } = await import("/bloom.js");
    // with the Atlas backend the graph starts from what Atlas holds; otherwise from the released model
    const kgg = await api("/api/plant/kg").catch(() => ({ source: "memory" }));
    const pg = kgg.source === "atlas" ? atlasGraph(d, kgg) : plantGraph(d), plantIds = new Set([...pg.nodes.map((n) => n.id), ...pg.alias.keys()]);
    const stat = (html) => { $("#bstat").innerHTML = html; };
    const legend = () => { $("#blegend").innerHTML = [...state.bloom.types].sort().map((t) => `<span><i style="background:${colourOf(t)}">${esc(t[0])}</i>${esc(t)}</span>`).join(""); };
    const edgeOf = (c, x) => (x.dir === "out" ? { from: c, to: x.id, rel: x.rel } : { from: x.id, to: c, rel: x.rel });
    const kindOf = (x) => (x.includes(":STR-") ? "Structure" : x.startsWith("POS-") ? "Position" : x.includes(":VLV-") ? "Valve" : x.includes(":SPT-") ? "SamplePoint" : null);
    const via = (tool, args) => `<span class="mono">${esc(tool)} ${esc(JSON.stringify(args))}</span>`;
    // ---- people: profiles and the people on each node and edge, from WaterOS only (never Atlas), as the viewer may see them ----
    const shiftWord = (s) => (s === true ? "on shift now" : s === false ? "off shift" : "shift not known");
    const profileSide = async (n) => {
      side.innerHTML = `<h2>Person</h2><p class="meta" role="status">Reading the profile…</p>`;
      try {
        const p = await api(`/api/people/${enc(n.id)}`);
        const li = (xs, f) => (xs.length ? `<ul class="list">${xs.map(f).join("")}</ul>` : `<p class="meta">None.</p>`);
        side.innerHTML = `<h2>Person</h2><h1 style="font-size:20px;margin:2px 0">${esc(p.name)}</h1>
          <p class="meta">${esc(p.role.replace(/_/g, " "))}${p.trade && p.trade !== p.role ? ` · ${esc(p.trade)}` : ""}${p.employer ? ` · ${esc(p.employer)}` : ""}</p>
          <p>${esc(shiftWord(p.onShift))}${p.shift ? ` · shift ${esc(p.shift)}` : ""}</p>
          <p>${p.onSite ? `Checked in at <strong>${esc(p.onSite.zone)}</strong> since ${esc(p.onSite.since.slice(0, 16).replace("T", " "))} <span class="meta mono">${esc(p.onSite.cite)}</span>` : "Not checked in on site."}</p>
          ${p.full ? `<p class="meta">Clearance ${esc(p.clearance)}${p.supervisor ? ` · reports to <button class="linkbtn" data-bperson="${esc(p.supervisor.id)}">${esc(p.supervisor.name)}</button>` : ""}</p>
            <h3>Competencies</h3>${li(p.competencies, (c) => `<li>${esc(c.competency)}${c.level != null ? ` · level ${esc(c.level)}` : ""} ${pill(c.status)}${c.validTo ? ` <span class="meta">to ${esc(c.validTo)}</span>` : ""}${proofsHtml(c, esc)}</li>`)}
            <p class="meta">${esc(NOT_PERMISSION)}</p>${p.mayConfirm ? confirmCompetenceHtml(p.id, esc) : ""}
            <h3>Open work</h3>${li(p.workOrders, (w) => `<li><a href="#/object/${enc(w.id)}">${esc(w.id)}</a> ${esc(w.title)} <span class="meta">${esc(w.state)} · ${esc(w.priority || "")}</span></li>`)}
            <h3>Projects</h3>${li(p.projects, (x) => `<li><a href="#/project/${enc(x.id)}">${esc(x.name)}</a>${x.role ? ` <span class="meta">as ${esc(x.role)}</span>` : ""}</li>`)}`
          : `<p class="meta">Competencies, open work and reporting line show to the person themselves and to supervisors and above.</p>`}
          <p class="meta">People data stays in WaterOS and is never sent to Atlas.</p>`;
        side.querySelectorAll("[data-bperson]").forEach((b) => b.addEventListener("click", () => profileSide({ id: b.dataset.bperson })));
        side.querySelector("form[data-confirm]")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const f = e.target, v = (id) => f.querySelector(`#${id}`).value.trim(), b = f.querySelector("button");
          b.disabled = true;
          try {
            await api("/api/actions/confirm_competence", { method: "POST", body: { params: { personId: f.dataset.confirm, competency: v("cc-comp"), level: Number(v("cc-level")), validTo: v("cc-to"), knowledge: { ref: v("cc-kref"), at: v("cc-kat") }, work: { ref: v("cc-work") } } } });
            toast("Competence confirmed and signed by you.");
            profileSide(n);
          } catch (err) { toast(err.message); b.disabled = false; }
        });
      } catch (e) { side.innerHTML = `<h2>Person</h2><p class="meta">${esc(e.message)}</p>`; }
    };
    const peopleSide = (title, people, sub) => {
      side.innerHTML = `<h2>${esc(title)}</h2><p class="meta">${esc(sub)}</p><ul class="list">${people.map((p) => `<li><button class="linkbtn" data-bperson="${esc(p.id)}"><i class="dot" style="background:${colourOf("Person")}"></i>${esc(p.name)}</button> <span class="meta">${esc(p.role.replace(/_/g, " "))} · ${esc(shiftWord(p.onShift))}</span>
        ${p.reasons ? `<ul class="reasons">${p.reasons.map((r) => `<li>${pill(r.kind)} ${esc(r.text)} <span class="meta mono">${esc(r.cite)}</span></li>`).join("")}</ul>` : p.onSite ? `<div class="meta">${esc(p.onSite.zone)} since ${esc(p.onSite.since.slice(0, 16).replace("T", " "))}</div>` : ""}</li>`).join("")}</ul>`;
      side.querySelectorAll("[data-bperson]").forEach((b) => b.addEventListener("click", () => { if (state.bloom.has(b.dataset.bperson)) { state.bloom.select(b.dataset.bperson); state.bloom.frame([b.dataset.bperson]); } else profileSide({ id: b.dataset.bperson }); }));
    };
    const bloomSide = (n) => {
      if (!n) { side.innerHTML = `<h2>Graph</h2><p class="meta">The plant as the knowledge graph holds it: structures and their machines, joined by process lines. Click a node to inspect it; double-click it, or press E, to expand its links. Click a link, or a node's People button, for the people on it. Every query runs through the same KG tools the agents use, as you, so it shows only what your clearance allows.</p>`; return; }
      if (n.type === "Person") return profileSide(n);
      const plant = plantIds.has(n.id);
      side.innerHTML = `<h2>${esc(n.type)}</h2><h1 style="font-size:20px;margin:2px 0">${esc(n.label)}</h1><p class="meta mono">${esc(n.id)}${n.sub ? ` · ${esc(n.sub)}` : ""}</p>
        <div class="btns"><button class="btn primary" data-bx="neighbors">Expand</button><button class="btn" data-bx="people:on">People</button>${plant ? `<button class="btn" data-bx="upstream">Upstream</button><button class="btn" data-bx="downstream">Downstream</button><button class="btn" id="b3d">Show in 3D</button>` : ""}<a class="btn" href="#/object/${enc(n.id)}">Open record</a></div>`;
      side.querySelectorAll("[data-bx]").forEach((b) => b.addEventListener("click", () => run(b.dataset.bx, { id: n.id })));
      $("#b3d")?.addEventListener("click", async () => { await setTab("3d"); state.plant?.flyTo(n.id); });
    };
    const results = (title, items) => {
      side.innerHTML = `<h2>${esc(title)}</h2><ul class="list">${items.slice(0, 60).map((i) => `<li><button class="linkbtn" data-bsel="${esc(i.id)}"><i class="dot" style="background:${colourOf(i.type || "")}"></i>${esc(i.label || i.id)}</button> <span class="meta">${esc(i.type || "")}${i.rel ? ` · ${esc(i.rel)}` : ""}</span></li>`).join("")}</ul>`;
      side.querySelectorAll("[data-bsel]").forEach((b) => b.addEventListener("click", () => { state.bloom.select(b.dataset.bsel); state.bloom.frame([b.dataset.bsel]); }));
    };
    async function run(tool, args) {
      stat(`Running ${via(tool, args)}…`);
      try {
        if (tool === "people:site") {
          const r = await api("/api/people/profiles"), here = r.people.filter((p) => p.onSite);
          // each person checked in joins the graph at their zone (when the zone is drawn)
          const placed = here.filter((p) => state.bloom.has(p.onSite.zoneId));
          for (const p of placed) state.bloom.add([{ id: p.id, type: "Person", label: p.name }], [{ from: p.id, to: p.onSite.zoneId, rel: "here" }], p.onSite.zoneId);
          state.bloom.highlight(placed.map((p) => p.id)); if (placed.length) state.bloom.frame(placed.map((p) => p.id));
          peopleSide("People on site", r.people, `${here.length} of ${r.people.length} people checked in · ${r.people.filter((p) => p.onShift).length} on shift · plant time ${r.at.slice(0, 16).replace("T", " ")}`);
          legend();
          return stat(`people on site → ${here.length} checked in, ${r.people.length} profiled`);
        }
        if (tool === "people:on") {
          const qs = args.id ? `id=${enc(args.id)}` : args.ids ? args.ids.map((x) => `id=${enc(x)}`).join("&") : `q=${enc(args.q)}`;
          const r = await api(`/api/plant/people?${qs}`);
          // a person joins the graph beside each drawn object (a line: beside its two ends), linked by their strongest reason
          const anchors = r.ids.flatMap((x) => r.ends[x] || [x]).filter((x) => state.bloom.has(x)).map((x) => state.bloom.resolve(x));
          const top = r.people.slice(0, 12);
          if (anchors.length) for (const p of top) state.bloom.add([{ id: p.id, type: "Person", label: p.name }], anchors.map((a) => ({ from: p.id, to: a, rel: p.reasons[0].kind })), anchors[0]);
          const ids = [...anchors, ...top.map((p) => p.id)];
          state.bloom.highlight(ids); if (ids.length) state.bloom.frame(ids);
          const name = r.ids.map((x) => r.labels[x]).join(" – ");
          peopleSide(`People on ${name}`, r.people, `${r.people.length} people, most relevant first${r.people.length > top.length ? `; the top ${top.length} are drawn` : ""}. Assigned work, then project roles, then who is checked in there, then who holds a valid competency for it.`);
          legend();
          return stat(`people on ${esc(name)} → ${r.people.length} people`);
        }
        if (tool === "search") {
          const items = (await kg("search", args)).items || [];
          if (!items.length) { state.bloom.highlight(null); return stat(`${via(tool, args)} → nothing you can see matches.`); }
          const ids = state.bloom.add(items.map(({ id, type, label }) => ({ id, type, label })));
          // join each hit to what is already drawn, so a result lands in context rather than floating
          const nb = await Promise.all(items.slice(0, 8).map((i) => kg("neighbors", { id: i.id }).catch(() => ({ items: [] }))));
          state.bloom.add([], nb.flatMap((r, k) => (r.items || []).filter((x) => state.bloom.has(x.id)).map((x) => edgeOf(items[k].id, x))));
          state.bloom.highlight(ids); state.bloom.frame(ids); results(`Search: ${args.q}`, items);
          stat(`${via(tool, args)} → ${items.length} item(s)`);
        } else if (tool === "neighbors") {
          let c = state.bloom.has(args.id) ? state.bloom.resolve(args.id) : null;
          if (!c) {
            const g = await kg("get", { id: args.id });
            if (!g.found) { state.bloom.highlight(null); return stat(`${via(tool, args)} → not found, or not visible to you.`); }
            c = g.item.id;
            state.bloom.add([{ id: c, type: g.item.type, label: g.item.tag || g.item.name || g.item.title || c }]);
          }
          const all = (await kg("neighbors", { id: c })).items || [], items = all.slice(0, 40);
          state.bloom.add(items.map(({ id, type, label }) => ({ id, type, label })), items.map((x) => edgeOf(c, x)), c);
          const ids = [c, ...items.map((x) => x.id)];
          state.bloom.highlight(ids); state.bloom.frame(ids); state.bloom.select(c);
          stat(`${via(tool, { id: c })} → ${all.length} link(s)${all.length > items.length ? `, showing ${items.length}` : ""}`);
        } else {
          const r = await kg(tool, args);
          if (r.found === false) { state.bloom.highlight(null); return stat(`${via(tool, args)} → not a plant item you can see.`); }
          const items = (r.items || []).filter((x) => state.bloom.has(x.id) || kindOf(x.id));
          state.bloom.add(items.filter((x) => !state.bloom.has(x.id)).map((x) => ({ id: x.id, type: kindOf(x.id), label: x.id.replace(/^PM-RB-[A-Z]:[A-Z]+-/, "") })), [], r.id);
          const ids = [r.id, ...items.map((x) => x.id)];
          state.bloom.highlight(ids); state.bloom.frame(ids); state.bloom.select(r.id);
          stat(`${via(tool, args)} → ${items.length} item(s) along the process lines`);
        }
        legend();
      } catch (e) { stat(`${via(tool, args)} failed: ${esc(e.message)}`); }
    }
    state.bloom = mountBloom(graphEl, pg, { onSelect: bloomSide, onExpand: (n) => (n.type === "Person" ? profileSide(n) : run("neighbors", { id: n.id })), onEdge: (e) => (/^P-\d+$/.test(e.from) ? profileSide({ id: e.from }) : run("people:on", e.lineId ? { id: e.lineId } : { ids: [e.from, e.to] })) });
    legend();
    const synced = kgg.sync ? (kgg.sync.state === "behind" ? ` <strong>Atlas is behind WaterOS:</strong> ${esc(kgg.sync.error || "")}` : kgg.sync.at ? ` In step with WaterOS as of ${esc(kgg.sync.at.slice(11, 16))} UTC.` : "") : "";
    const intro = `${pg.nodes.length} nodes and ${pg.edges.length} links ${kgg.source === "atlas" ? "from Timebase Atlas" : "from the released plant model"}, as you see it.${synced} Query with a word, <span class="mono">upstream of …</span>, <span class="mono">downstream of …</span> or <span class="mono">neighbours of …</span>.`;
    stat(intro);
    $("#bq").addEventListener("submit", (e) => { e.preventDefault(); const p = parseQuery($("#bqi").value); if (p) run(p.tool, p.args); });
    graphEl.querySelectorAll("[data-bchip]").forEach((b) => b.addEventListener("click", () => { $("#bqi").value = b.dataset.bchip; const p = parseQuery(b.dataset.bchip); run(p.tool, p.args); }));
    $("#breset").addEventListener("click", () => { state.bloom.reset(); legend(); bloomSide(null); $("#bqi").value = ""; stat(intro); });

    // ---- 3D: mounted only while its tab is open, so the graph view costs no GPU memory ----
    const weak = innerWidth < 720 || (navigator.deviceMemory && navigator.deviceMemory <= 4); // weak devices and phones open in blueprint (design §5.4)
    const bar = () => {
      stage.querySelectorAll("[data-pmode]").forEach((b) => b.setAttribute("aria-pressed", String(state.plant?.mode === b.dataset.pmode)));
      stage.querySelectorAll("[data-popt]").forEach((b) => { b.hidden = state.plant?.mode !== "blueprint"; });
    };
    const fallback = (why) => {
      state.plant?.dispose();
      state.plant = null;
      stage.innerHTML = `<div class="disclose badge">${esc(d.model.disclosure)}</div><div class="plantsvg">${plantSvg(d, m)}</div><p class="meta" style="padding:0 10px">${esc(why)} Showing the site plan with structure outlines and line paths; each structure links to its record.</p>`;
      bindMap(stage);
    };
    const upstream = async (it) => {
      const u = await api(`/api/plant/graph/upstream/${enc(it.id)}`);
      state.plant.caption(null);
      state.plant.highlight([it.id, ...u.items.map((x) => x.id)], { dim: true });
      state.plant.frame([it.id, ...u.items.map((x) => x.id)]);
      bar();
      for (const x of u.items) if (x.id.includes(":STR-") && x.share > 0 && x.share < 1) state.plant.caption(x.id, `share ${SHARE[x.share] || x.share}`);
      let cap = "";
      if (u.sources[0]) {
        const w = await api(`/api/plant/graph/window?from=${enc(u.sources[0])}&to=${enc(it.id)}`);
        cap = `onset ≈ ${w.window.onsetH} h, mean ≈ ${w.window.meanH} h (design values at ${w.flowMlD} ML/d ${w.measured ? "measured" : "assumed"})`;
        state.plant.caption(it.id, cap);
      }
      $("#upinfo")?.remove();
      side.insertAdjacentHTML("beforeend", `<div id="upinfo" style="margin-top:10px"><h2>Upstream of ${esc(it.tag)}</h2><p class="meta">${u.items.length} items on causal lines; recycle edges marked, not crossed.${cap ? ` From the intake: ${esc(cap)}.` : ""}</p>
        <ul class="list">${u.items.filter((x) => x.id.includes(":STR-") || x.id.startsWith("POS-")).map((x) => `<li class="row"><span>${esc(x.id.replace(/^PM-RB-[A-Z]:STR-/, ""))}${x.recycle ? " " + pill("recycle", "noted") : ""}</span><span class="val">${SHARE[x.share] || x.share}</span></li>`).join("")}</ul></div>`);
    };
    const show = (it) => {
      side.innerHTML = plantSide(it);
      if (!it) return;
      $("#flyto")?.addEventListener("click", () => state.plant?.flyTo(it.id));
      $("#upstream")?.addEventListener("click", () => upstream(it).catch((e) => toast(e.message)));
    };
    async function mount3d() {
      stage.innerHTML = stageHtml;
      const { mountPlant, webglAvailable } = await import("/plant.js");
      if (tab !== "3d") return;
      if (!webglAvailable()) return fallback("3D is not available in this browser.");
      try {
        state.plant = mountPlant(stage, { ...d, zones: m.zones }, { mode: weak ? "blueprint" : "physical", onSelect: show, onLost: () => fallback("The 3D view lost its graphics context."), onSlow: () => { state.plant?.setMode("blueprint"); bar(); } });
      } catch (e) { return fallback(`3D could not start (${e.message}).`); }
      const opts = { xray: false, skeletal: false };
      stage.querySelectorAll("[data-pmode]").forEach((b) => b.addEventListener("click", () => { state.plant.setMode(b.dataset.pmode); bar(); }));
      stage.querySelectorAll("[data-popt]").forEach((b) => b.addEventListener("click", () => { opts[b.dataset.popt] = !opts[b.dataset.popt]; state.plant.setOption(b.dataset.popt, opts[b.dataset.popt]); b.setAttribute("aria-pressed", String(opts[b.dataset.popt])); }));
      $("#pclear").addEventListener("click", () => { state.plant.highlight([]); state.plant.caption(null); $("#upinfo")?.remove(); });
      bar();
    }
    async function setTab(t) {
      if (t === tab) return;
      tab = t;
      view.querySelectorAll("[data-ptab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.ptab === t)));
      graphEl.hidden = t !== "graph";
      stage.hidden = t !== "3d";
      if (t === "3d") { show(null); await mount3d(); } else { state.plant?.dispose(); state.plant = null; bloomSide(null); }
    }
    view.querySelectorAll("[data-ptab]").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.ptab)));

    // the Site Agent reads live data and documents, briefs, and points at the place: the camera in 3D, the nodes in the graph
    bindWithdraw($("#pans"));
    $("#pask").addEventListener("submit", async (e) => {
      e.preventDefault();
      const q = $("#pq").value.trim(), btn = $("#pask button"), out = $("#pans"), files = $("#pfile");
      if (!q && !files.files.length) return;
      btn.disabled = true;
      out.innerHTML = `<div class="msg me">${esc(q || `${files.files.length} attached`)}</div><div class="msg meta">Reading live data and documents…</div>`;
      try {
        const mediaIds = files.files.length ? await uploadFiles(files) : [];
        const r = await api("/api/plant/ask", { method: "POST", body: { ...(q ? { question: q } : {}), ...(mediaIds.length ? { mediaIds } : {}) } });
        files.value = "";
        out.lastElementChild.outerHTML = `<div class="msg">${answerHtml(r.answer, r.citations)}${r.citations.length ? `<br><span class="cite">${citeHtml(r.citations.map((c) => `[${c.id}]`).join(" · "), r.citations)}</span>` : ""}<br><span class="cite">${r.model ? "written by Claude from live data and documents" : "from the active alert and its live readings"}${r.focus.length ? "" : "; nothing to show on the map"}</span></div>`;
        if (r.project) out.insertAdjacentHTML("beforeend", indicatorCards(r.project, r.changed));
        out.insertAdjacentHTML("beforeend", capturedHtml(r.captured, r.notice, esc));
        if (q) asks.set(state.user, q, r);
        if (q) out.insertAdjacentHTML("beforeend", `<div class="btns"><a class="btn" href="#/ask/${encodeURIComponent(q)}">Open in Ask with its evidence</a></div>`);
        if (r.focus.length && state.plant) { state.plant.caption(null); state.plant.highlight(r.focus); state.plant.frame(r.focus, { min: 60, tilt: 0.9 }); }
        if (r.focus.length && tab === "graph") { state.bloom.highlight(r.focus); state.bloom.frame(r.focus); state.bloom.select(r.focus[0]); }
      } catch (err) { out.lastElementChild.remove(); toast(err.message); }
      btn.disabled = false;
    });

    await setTab("3d");
    const hitOf = (x) => x.id === id || x.positionId === id;
    if (id && state.plant?.flyTo(id)) {
      const mc = d.machines.find(hitOf);
      show(mc ? { ...mc, kind3d: "machine" } : { ...(d.structures.find(hitOf) || d.valves.find(hitOf)), kind3d: d.structures.some(hitOf) ? "structure" : "valve" });
    }
  },
  // a board (#/board/:id): the surface and its cards live in web/board.js
  async board(arg) {
    let [id, commentId] = arg.split("/"); // #/board/<board>/<comment>: a mention opens on its comment (Phase D ruling 2)
    state.board?.dispose();
    state.board = null;
    const gone = () => { state.board?.dispose(); state.board = null; view.innerHTML = `<h1>Not found, or not visible to you</h1><p class="sub">This board was deleted, or you can no longer see it.</p>`; };
    if (id === "new") { const nb = await api("/api/boards", { method: "POST", body: {} }); id = nb.id; history.replaceState(null, "", `#/board/${encodeURIComponent(id)}`); }
    let b;
    try { b = await api(`/api/boards/${encodeURIComponent(id)}`); } catch (e) { if (e.status === 404) return gone(); throw e; }
    const { mountBoard } = await import("/board.js");
    // Take offline (ruling 14): pack it as me, then draw it again so every read the board makes is kept too
    const offline = { queued: () => off.queued(), take: async (bd, subject) => {
      const n = await off.take(bd, subject);
      toast(`Offline pack ready: ${n} reads kept for you. Reads you make while it is on are kept too.`);
      route();
    } };
    state.board = mountBoard(view, b, { me: state.me, api, esc, toast, spark, onGone: gone, offline });
    if (commentId) state.board.focusComment(commentId);
  },
  async refreshPlant() {
    const d = await api("/api/plant");
    if (d.model.id !== state.plantRev) return views.plant();
    state.plant?.setStates(plantStates(d));
  },

  async plantmodels(id) {
    const enc = encodeURIComponent, eng = ["engineer", "manager"].includes(state.me.clearance);
    if (!id) {
      const [ms, dws] = await Promise.all([api("/api/plant/models"), api("/api/objects?type=Drawing")]);
      const received = dws.filter((d) => d.status === "received");
      view.innerHTML = `<div class="row"><div><h2>drawing set → plant model</h2><h1>Plant model revisions</h1></div>
          <div class="btns"><a class="btn" href="#/plant">Plant</a>${eng && received.length ? `<button class="btn primary" id="ingest">Ingest received drawings (${received.length})</button>` : ""}</div></div>
        <section class="panel"><div class="tscroll"><table><thead><tr><th>Model</th><th>Status</th><th>Cells</th><th>Unreviewed</th><th>Released</th><th>Drawings</th></tr></thead><tbody>${ms.map((m) => `<tr><td><a href="#/plantmodels/${enc(m.id)}"><b>${esc(m.id)}</b></a></td><td>${pill(m.status, m.status === "released" ? "done" : m.status === "superseded" ? "noted" : "proposed")}</td><td class="val">${m.cells}</td><td>${Object.entries(m.unreviewed).map(([g, n]) => `${esc(g)} ${n}`).join(" · ") || "none"}</td><td class="meta">${m.release ? `${time(m.release.at)} by ${esc(m.release.by)}` : ""}</td><td class="meta">${m.sources.map((x) => `${esc(x.number)} ${esc(x.rev)}`).join(", ")}</td></tr>`).join("")}</tbody></table></div></section>
        <section class="panel" style="margin-top:12px"><h2>Received, not yet ingested</h2><ul class="list">${received.map((d) => `<li>${link(d.id, d.name)}</li>`).join("") || `<li class="empty">None.</li>`}</ul></section>`;
      $("#ingest")?.addEventListener("click", async (e) => {
        e.target.disabled = true;
        try { const m = await api("/api/plant/ingest", { method: "POST", body: { drawingIds: received.map((d) => d.id) } }); location.hash = `#/plantmodels/${enc(m.id)}`; } catch (err) { toast(err.message); e.target.disabled = false; }
      });
      return;
    }
    const m = await api(`/api/plant/models/${enc(id)}`);
    const canRelease = m.mayRelease; // the server reads the one competence rule
    const open = ["draft", "in_review"].includes(m.status);
    const order = { AMBIGUOUS: 0, INFERRED: 1, EXTRACTED: 2 };
    const cells = [...m.cells].sort((a, b) => (!!a.reviewed - !!b.reviewed) || order[a.grade] - order[b.grade] || a.key.localeCompare(b.key));
    const todo = cells.filter((c) => !c.reviewed);
    const sheets = Object.entries(todo.filter((c) => c.grade === "EXTRACTED").reduce((acc, c) => ((acc[c.sheet] = (acc[c.sheet] || 0) + 1), acc), {}));
    const val = (v) => (typeof v === "string" ? v : JSON.stringify(v));
    const row = (c) => `<tr class="${c.grade === "AMBIGUOUS" ? "amb" : c.grade === "INFERRED" ? "inf" : ""}" data-key="${esc(c.key)}"><td class="mono">${esc(c.key)}</td><td class="meta">${esc(c.sheet)}</td><td>${pill(c.grade, c.grade === "AMBIGUOUS" ? "medium" : c.grade === "INFERRED" ? "agent" : "low")}</td><td class="mono cv">${esc(val(c.value)).slice(0, 80)}</td><td class="why">${esc(c.reasoning)}</td>
      <td>${c.reviewed ? `<span class="meta">${esc(c.reviewed.by)} ${time(c.reviewed.at)}</span>` : open && eng ? `<div class="btns"><button class="btn" data-accept="${esc(c.key)}">Accept</button><button class="btn" data-correct="${esc(c.key)}">Correct</button>${c.field === "presence" ? `<button class="btn" data-exclude="${esc(c.key)}" title="Not on site: left out of the released model">Exclude</button>` : ""}</div>` : ""}</td></tr>`;
    view.innerHTML = `<div id="review"><div class="row"><div><h2>review · ${esc(m.status)} · ${m.cells} cells · hash ${esc(m.packageHash.slice(0, 12))}</h2><h1>${esc(m.id)}</h1></div>
        <div class="btns"><a class="btn" href="#/plantmodels">All revisions</a><a class="btn" href="#/plant">Plant</a>${open && eng ? `<button class="btn primary" id="release" title="${canRelease ? "Four eyes: someone other than the last reviewer releases" : "You do not hold c-model; the server will refuse"}">Release</button>` : ""}</div></div>
      <p class="sub">${esc(m.disclosure)} · ${todo.length} cells to review (${todo.filter((c) => c.grade === "AMBIGUOUS").length} ambiguous, ${todo.filter((c) => c.grade === "INFERRED").length} inferred). Extracted cells may be accepted per sheet; inferred and ambiguous cells one by one. Release needs a second person who holds c-model.</p>
      <div id="relmsg" role="status"></div>
      ${open && eng && sheets.length ? `<div class="btns" style="margin:8px 0">${sheets.map(([sh, n]) => `<button class="btn" data-sheet="${esc(sh)}">Accept extracted · ${esc(sh)} (${n})</button>`).join("")}</div>` : ""}
      <section class="panel"><div class="row"><h2>To review · ${todo.length}</h2><label class="field" style="min-width:260px">Filter cells<input id="cf" type="search" placeholder="tag, field or sheet"></label></div>
        <div class="tscroll"><table class="cells"><thead><tr><th>Cell</th><th>Sheet</th><th>Grade</th><th>Value</th><th>Reasoning</th><th></th></tr></thead><tbody id="todo">${todo.slice(0, 400).map(row).join("") || `<tr><td colspan="6" class="empty">Nothing left to review.</td></tr>`}</tbody></table></div></section>
      <section class="panel" style="margin-top:12px"><h2>Reviewed · ${cells.length - todo.length}</h2><div class="tscroll"><table class="cells"><tbody id="done">${cells.filter((c) => c.reviewed).slice(0, 150).map(row).join("")}</tbody></table></div>${cells.length - todo.length > 150 ? `<p class="meta">Showing 150; filter to find others.</p>` : ""}</section></div>`;
    const act = async (params) => { try { await api("/api/actions/review_cells", { method: "POST", body: { params: { modelId: id, ...params } } }); views.plantmodels(id); } catch (err) { toast(err.message); } };
    view.querySelectorAll("[data-sheet]").forEach((b) => b.addEventListener("click", () => act({ accept: "EXTRACTED", sheet: b.dataset.sheet })));
    const onGrid = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.accept) return act({ marks: [{ key: b.dataset.accept }] });
      if (b.dataset.exclude) return act({ marks: [{ key: b.dataset.exclude, value: "excluded" }] });
      if (b.dataset.save) { const raw = b.closest("td").querySelector("input").value; let v = raw; try { v = JSON.parse(raw); } catch {} return act({ marks: [{ key: b.dataset.save, value: v }] }); }
      if (b.dataset.correct) {
        const c = m.cells.find((x) => x.key === b.dataset.correct), td = b.closest("tr").querySelector(".cv");
        td.innerHTML = `<input aria-label="Corrected value for ${esc(c.key)}" value="${esc(val(c.value))}"><button class="btn primary" style="margin-top:4px" data-save="${esc(c.key)}">Save</button>`;
        td.querySelector("input").focus();
      }
    };
    $("#review").addEventListener("click", onGrid);
    $("#cf").addEventListener("input", (e) => {
      const q = e.target.value.toLowerCase();
      $("#todo").innerHTML = todo.filter((c) => !q || `${c.key} ${c.sheet}`.toLowerCase().includes(q)).slice(0, 400).map(row).join("");
      $("#done").innerHTML = cells.filter((c) => c.reviewed && (!q || `${c.key} ${c.sheet}`.toLowerCase().includes(q))).slice(0, 150).map(row).join("");
    });
    $("#release")?.addEventListener("click", async (e) => {
      e.target.disabled = true;
      try {
        await api("/api/actions/release_plant_model", { method: "POST", body: { params: { modelId: id, hash: m.packageHash } } });
        toast(`${id} released.`);
        location.hash = "#/plant";
      } catch (err) { $("#relmsg").innerHTML = `<p class="sub" style="color:var(--amber)">Release refused: ${esc(err.message)}</p>`; e.target.disabled = false; }
    });
  },

  async asset(arg) {
    state.copilot = null; // a session belongs to one asset: going straight to another must not answer about the last
    const [id, part] = arg.split("/"); // #/asset/<asset>/<part>: that part selected and isolated (Phase D ruling 7)
    const m = await api(`/api/assets/${encodeURIComponent(id)}/model`);
    const specsD = await api(`/api/assets/${encodeURIComponent(id)}/specs`).catch(() => null);
    const briefD = specsD && specsD.workOrderId ? await api(`/api/workorders/${encodeURIComponent(specsD.workOrderId)}/brief`).catch(() => null) : null;
    const a = m.asset;
    const groups = {};
    for (const p of m.parts) (groups[p.group] ||= []).push(p);
    const tree = Object.entries(groups).map(([g, ps]) => `<div class="grp">${esc(g)}</div>${ps.map((p) => `<button data-part="${esc(p.id)}">${esc(p.name)} <span class="meta">${esc(p.din)}</span></button>`).join("")}`).join("");
    const alarmed = m.sensors.some(isAlarm);
    const healthLine = () => `${healthHtml(m.health, esc, a.state)} <span class="meta" id="nextdue">${esc(dueText(m.nextDue))}</span> <span class="meta" id="alertline">${esc(alertLine(m.alerts, m.lastResolved))}</span>`;
    const partById = Object.fromEntries(m.parts.map((p) => [p.id, p]));
    view.innerHTML = `<div class="row"><div><h2>${esc(a.zoneId)} · ${esc(a.serial || "")} · ${esc(a.make)} ${esc(a.model)}</h2><h1>${esc(a.name)} (${esc(a.positionTag)})</h1><div class="healthline">${healthLine()}</div></div>
        <div class="btns">${pill(a.state)}<span id="alarmpill">${alarmed ? pill("sensor above alarm", "high") : ""}</span><a class="btn" href="#/object/${encodeURIComponent(a.id)}">Object view</a><button class="btn" data-canvas="${esc(a.id)}">Open on canvas</button>${["supervisor", "engineer", "manager"].includes(state.me.clearance) ? `<button class="btn" id="permit">Open permit and isolate</button><button class="btn" id="verifyiso" aria-controls="verifylist">Verify isolation</button>` : ""}</div></div>
      <section class="panel" id="verifylist" aria-live="polite" hidden></section>
      ${m.sensors.length ? `<section class="panel tiles" id="sensortiles" aria-label="Sensors">${m.sensors.map((x) => tileHtml(x, [], esc)).join("")}</section>` : ""}
      <div class="work">
        <nav class="panel tree" aria-label="Components"><label class="field">Filter components<input id="pf" type="search"></label><div id="tree">${tree || `<p class="empty">No part breakdown for this asset yet.</p>`}</div></nav>
        <section class="panel stage3d${m.figure ? " fig" : ""}" aria-label="Asset model">${m.figure ? `<iframe class="figure" title="${esc(a.positionTag)} figure. Click a part to open it here." sandbox="allow-scripts" src="${esc(m.figure.page)}"></iframe><button class="btn modesw" id="modesw">3D model</button>` : ""}<div class="disclose">TEMPLATE 3D · built from the released asset model · not the OEM's geometry</div>${pinsHtml(m.alerts, m.faultParts, partById, esc)}${m.figure ? `<div class="figreads" id="figreads">${figureListHtml(m.sensors, new Set(), esc)}</div>` : ""}
          <div class="ctl"><label style="flex:1;display:flex;gap:8px;align-items:center">Explode <input id="ex" type="range" min="0" max="100" value="0" style="flex:1"></label>
          <button class="btn" id="iso">Isolate</button><button class="btn" id="loc">Locate</button><button class="btn" id="reset">Reset</button></div></section>
        <aside class="side">
          <section class="panel"><div class="tabs" role="tablist"><button class="on" data-tab="part" role="tab">Part</button><button data-tab="tel" role="tab">Telemetry</button><button data-tab="proc" role="tab">Procedure</button><button data-tab="brief" role="tab">Brief</button><button data-tab="specs" role="tab">Specs</button></div><div id="tab"></div></section>
          <section class="panel" aria-label="Technician Copilot"><h2 style="color:var(--violet)">Technician Copilot</h2><div id="chips"></div><div id="chipout" aria-live="polite"></div><div id="assess" aria-live="polite"><p class="meta">Writing an initial assessment…</p></div><div class="chat" id="chat"><div class="msg">Select a part or ask what to check next.</div></div>
            <form id="ask" class="btns" style="flex-wrap:nowrap"><label class="sr" for="q">Ask the Copilot</label><input id="q" placeholder="What should I check next?" style="flex:1;background:var(--bg2);border:1px solid var(--line);padding:8px"><button class="btn primary">Ask</button></form></section>
        </aside>
      </div>`;
    // taken before any await below, so a person who moves on meanwhile cannot have this assessment land on the next asset's page
    const box = $("#assess"), put = (html) => { if (box.isConnected) box.innerHTML = html; }, aUrl = `/api/assets/${encodeURIComponent(id)}/assessment`;
    let healthSaid = healthLine();
    let selected = null;
    const tabs = {
      part: () => {
        const p = partById[selected];
        if (!p) return `<p class="empty">Select a part in the tree or on the model.</p>`;
        const finds = m.findings.filter((f) => f.partId === p.id);
        return `<h3 style="margin:0 0 8px;font:700 20px var(--cond);color:var(--ink)">${esc(p.name)}</h3><dl class="kv"><dt>DIN · stores</dt><dd>${esc(p.din)} · ${esc(p.erpNo)} · ${esc(p.stock ?? 0)} in stores${p.reserved ? `, ${esc(p.reserved)} reserved` : ""}</dd><dt>Material</dt><dd>${esc(p.material)}</dd>${p.band ? `<dt>Band</dt><dd>${esc(p.band.measure)} ${esc(p.band.lo)}–${esc(p.band.hi)} ${esc(p.band.unit)}</dd>` : ""}<dt>Steps</dt><dd>${m.procedure.filter((s) => s.partNames.includes(p.name)).map((s) => "PS " + s.step).join(", ") || "—"}</dd></dl>
          ${finds.map((f) => `<p class="meta">Finding ${esc(f.id)}: ${esc(f.text)}</p>`).join("")}
          <form id="tagf" style="margin-top:10px"><label class="field">Tag this part<textarea id="tnote" rows="2" required></textarea></label><label class="field">Reading${p.band ? ` (${esc(p.band.unit)})` : ""}<input id="tread" inputmode="decimal"></label><button class="btn primary">Save tag</button></form>`;
      },
      tel: () => profileHtml(m.runProfile, a.state, esc) + (m.sensors.map((s) => `<div style="margin-bottom:10px"><div class="row"><span>${esc(s.name)}</span><span class="val" data-val="${esc(s.id)}" style="color:${isAlarm(s) ? "var(--red)" : "inherit"}">${num(s.value)} ${esc(s.unit)}</span></div>${s.source ? `<div class="meta">${sourceWord(s)}</div>` : ""}<div data-spark="${esc(s.id)}"></div></div>`).join("") || `<p class="empty">No sensors.</p>`),
      brief: () => workHtml(m.workOrders, m.nextDue, esc) + (briefD ? `<p class="meta">Before ${link(specsD.workOrderId)}</p>${briefHtml(briefD.full)}` : `<p class="empty">No open job on this asset to brief on.</p>`),
      specs: () => placeHtml(m.place, esc) + specsHtml(specsD),
      proc: () => `<ol style="padding-left:18px;margin:0">${m.procedure.map((s) => `<li style="margin-bottom:6px">${esc(s.text)} ${s.intrusive ? pill("permit + isolation", "medium") : ""}</li>`).join("")}</ol>${teachHtml(a.positionTag, esc)}`
    };
    // fill each tile's spark from its last 24 h; a failed read leaves the tile without one
    // the values are kept so a live tile redraws its spark with the tile's own state, never the old drawing
    const sparkVals = {};
    for (const x of m.sensors) api(`/api/telemetry/${encodeURIComponent(x.id)}?window=24h`).then((t) => { sparkVals[x.id] = t.values.filter((_, i) => i % 10 === 0); const el = view.querySelector(`[data-tspark="${CSS.escape(x.id)}"]`); if (el) el.innerHTML = limitSpark(sparkVals[x.id], x, esc); }).catch(() => {});
    let tab = "part";
    const drawTab = async () => {
      $("#tab").innerHTML = tabs[tab]();
      if (tab === "tel") for (const el of view.querySelectorAll("[data-spark]")) { const t = await api(`/api/telemetry/${encodeURIComponent(el.dataset.spark)}?n=1440`); el.innerHTML = spark(t.values.filter((_, i) => i % 10 === 0), isAlarm(m.sensors.find((s) => s.id === el.dataset.spark))); }
      const rc = $("#recheck");
      if (rc) rc.addEventListener("click", async () => {
        try { const r = await api(`/api/assets/${encodeURIComponent(id)}/recheck-specs`, { method: "POST" }); toast(r.proposals.length ? `${r.proposals.length} spec change(s) waiting for the site manager.` : "Sources checked: nothing new."); views.asset(id); } catch (e) { toast(e.message); }
      });
      if (tab === "proc") bindTeach($("#tab"), id);
      const f = $("#tagf");
      if (f) f.addEventListener("submit", async (e) => {
        e.preventDefault();
        const note = $("#tnote").value.trim(), reading = $("#tread").value.trim();
        if (!note) return;
        await ensureCopilot();
        await api(`/api/copilot/${state.copilot}/tag`, { method: "POST", body: { partId: selected, note, reading: reading ? Number(reading) : null } });
        toast("Tag saved as a finding on this part.");
        if (reading) await ask(`Reading ${reading}. Is it within the band?`);
        else await ask("What should I check next?");
      });
    };
    view.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { view.querySelectorAll("[data-tab]").forEach((x) => x.classList.toggle("on", x === b)); tab = b.dataset.tab; drawTab(); }));
    const lightFigure = (pid) => { if (m.figure?.lights[pid]) $(".figure")?.contentWindow.postMessage({ type: "anatomy:select", part: m.figure.lights[pid] }, "*"); };
    // keepSession: the Copilot itself moved to this part, so its conversation carries on
    const select = (pid, keepSession = false) => {
      selected = pid;
      view.querySelectorAll("[data-part]").forEach((b) => b.classList.toggle("sel", b.dataset.part === pid));
      state.twin?.select(pid);
      lightFigure(pid);
      if (!keepSession) state.copilot = null; // a new part scopes a new Copilot session
      tab = "part";
      view.querySelectorAll("[data-tab]").forEach((x) => x.classList.toggle("on", x.dataset.tab === "part"));
      drawTab();
    };
    view.querySelectorAll("[data-part]").forEach((b) => b.addEventListener("click", () => select(b.dataset.part)));
    $(".stage3d").addEventListener("click", (e) => { const pid = e.target.closest("[data-pin]")?.dataset.pin; if (pid) select(pid); });
    $("#pf").addEventListener("input", (e) => { const q = e.target.value.toLowerCase(); view.querySelectorAll("[data-part]").forEach((b) => (b.style.display = b.textContent.toLowerCase().includes(q) ? "" : "none")); });

    state.twin?.dispose();
    state.twin = null;
    const mountModel = async () => {
      if (!m.parts.length) return;
      try {
        const { mountTwin } = await import("/twin.js");
        state.twin = mountTwin($(".stage3d"), m.parts, { onSelect: (pid) => pid && select(pid) });
        if (selected) state.twin.select(selected);
        state.twin.highlight(m.faultParts.map((f) => f.partId), { fault: true });
      } catch (e) {
        $(".stage3d").insertAdjacentHTML("afterbegin", `<p class="empty" style="padding:40px">3D view unavailable (${esc(e.message)}). The part tree and Copilot still work.</p>`);
      }
    };
    // a re-render must not leave the last asset's handler listening
    window.removeEventListener("message", state.figureMsg);
    state.figureMsg = (e) => {
      const mine = e.source === $(".figure")?.contentWindow;
      if (mine && e.data?.type === "anatomy:pick" && partById[m.figure.parts[e.data.part]]) select(m.figure.parts[e.data.part]);
      if (mine && e.data?.type === "anatomy:placed" && Array.isArray(e.data.parts)) drawReads(e.data.parts);
    };
    window.addEventListener("message", state.figureMsg);
    // the tiles and the alarm pill follow the same sensors as the boxes, so two numbers never both read as live; each tile keeps its drawn spark
    const drawTiles = () => {
      const el = $("#sensortiles");
      if (el) el.innerHTML = m.sensors.map((x) => tileHtml(x, sparkVals[x.id] || [], esc)).join("");
      $("#alarmpill").innerHTML = m.sensors.some(isAlarm) ? pill("sensor above alarm", "high") : "";
    };
    // live readings: a box on each drawn transmitter, the rest in a list; the figure says which it placed
    const figFrame = $(".figure");
    const postReadings = () => figFrame?.contentWindow.postMessage({ type: "anatomy:readings", boxes: figureBoxes(m.sensors, m.figure.sensors) }, "*");
    const drawReads = (placed) => { const el = $("#figreads"); if (el) el.innerHTML = figureListHtml(m.sensors, new Set(figureBoxes(m.sensors, m.figure.sensors).filter((b) => placed.includes(b.part)).map((b) => b.sensorId)), esc); };
    figFrame?.addEventListener("load", postReadings);
    state.assetLive = !figFrame ? null : async () => {
      const n = await api(`/api/assets/${encodeURIComponent(id)}/model`);
      if (!figFrame.isConnected || $(".figure") !== figFrame) return; // the page moved on while this was in flight
      m.sensors = n.sensors; m.health = n.health; m.alerts = n.alerts; m.lastResolved = n.lastResolved; m.nextDue = n.nextDue; postReadings(); drawTiles();
      // the header and the Telemetry values follow the same readings; the header is written only when it changed, so its "how this is worked out" stays open
      const hl = healthLine(); if (hl !== healthSaid) { healthSaid = hl; $(".healthline").innerHTML = hl; }
      if (tab === "tel") for (const s of m.sensors) { const el = view.querySelector(`[data-val="${CSS.escape(s.id)}"]`); if (el) { el.textContent = `${num(s.value)} ${s.unit}`; el.style.color = isAlarm(s) ? "var(--red)" : "inherit"; } }
    };
    // from the figure to the 3D model; the model mounts on first use: a canvas sizes itself when it mounts, and a hidden
    // one would size to nothing
    const show3d = async () => {
      if (!$(".stage3d").classList.contains("fig")) return;
      $(".stage3d").classList.remove("fig"); $("#modesw").textContent = "Figure";
      if (!state.twin) await mountModel();
    };
    if (m.figure) {
      $("#modesw").addEventListener("click", async (e) => {
        if (!$(".stage3d").classList.contains("fig")) { $(".stage3d").classList.add("fig"); e.currentTarget.textContent = "3D model"; postReadings(); return; }
        await show3d();
      });
    } else await mountModel();
    if (part && partById[part]) { select(part); await show3d(); state.twin?.isolate(part); }
    $("#ex").addEventListener("input", (e) => state.twin?.setExplode(e.target.value / 100));
    $("#iso").addEventListener("click", async () => { await show3d(); state.twin?.isolate(selected); }); // on the figure too (Phase D ruling 7)
    $("#loc").addEventListener("click", () => selected && state.twin?.locate(selected));
    $("#reset").addEventListener("click", () => { state.twin?.isolate(null); state.twin?.highlight([]); $("#ex").value = 0; state.twin?.setExplode(0); });

    const chat = $("#chat");
    const ensureCopilot = async () => {
      if (state.copilot) return;
      const s = await api("/api/copilot/open", { method: "POST", body: { assetId: a.id, partId: selected } });
      state.copilot = s.id;
      const ins = s.insight;
      chat.innerHTML = `<div class="msg"><b>Situation.</b> ${ins.alerts.map((x) => esc(x.title)).join("; ") || "No active alert"}. Permit: ${ins.permit ? esc(ins.permit.id) : "none open"}; isolation ${esc(ins.isolation || (ins.isolated ? "applied" : "not recorded"))}. Hazard: ${esc(ins.hazards || "none")}. ${ins.findings.length} verified finding(s) on this asset family.</div>`;
    };
    const ask = async (q) => {
      await ensureCopilot();
      chat.querySelectorAll("[data-confirm]").forEach((b) => { b.disabled = true; });
      chat.insertAdjacentHTML("beforeend", `<div class="msg me">${esc(q)}</div>`);
      const r = await api(`/api/copilot/${state.copilot}/ask`, { method: "POST", body: { question: q } });
      chat.insertAdjacentHTML("beforeend", `<div class="msg">${esc(r.answer)}${r.withheld && !r.answer.includes(r.withheld) ? `<br><span style="color:var(--amber)">${esc(r.withheld)}</span>` : ""}${r.citations?.length ? `<br><span class="cite">${r.citations.map((c) => citeText(c)).join(" · ")}</span>` : ""}${r.model ? `<br><span class="cite">written by Claude from the records above</span>` : ""}${r.confirm ? `<br><button class="btn" data-confirm>Record ${esc(r.confirm.value)} ${esc(r.confirm.unit)}</button>` : ""}</div>`);
      chat.scrollTop = chat.scrollHeight;
      state.twin?.highlight(r.lookHere);
      // shortcut: a figure lights one part at a time, so several look-heres show the first; light them all when figures can
      if (r.focus) select(r.focus, true);
      else lightFigure((r.lookHere || []).find((pid) => m.figure?.lights[pid]));
    };
    chat.addEventListener("click", async (e) => { if (e.target.matches("[data-confirm]:not(:disabled)")) { try { await ask("Yes"); } catch (err) { toast(err.message); } } });
    $("#ask").addEventListener("submit", async (e) => { e.preventDefault(); const q = $("#q").value.trim(); if (!q) return; $("#q").value = ""; try { await ask(q); } catch (err) { toast(err.message); } });
    // the chips (Phase B ruling 8): the asset's context at my own view, shown here; none calls Claude
    const chips = await import("/board-agent.js");
    $("#chips").innerHTML = chips.chipsHtml(esc);
    $("#chips").addEventListener("click", async (e) => {
      const c = chips.CHIPS.find((x) => x.id === e.target.closest("[data-chip]")?.dataset.chip);
      if (!c || c.disabled) return;
      try { $("#chipout").innerHTML = `<div class="msg"><b>${esc(c.label)}</b>${chips.chipAnswer(c.id, await api(`/api/assets/${encodeURIComponent(id)}/context`), c.id === "past" ? (await api(`/api/objects/${encodeURIComponent(id)}`)).related.workOrders : [], esc)}<span class="cite">from the records, not Claude</span></div>`; }
      catch (err) { toast(err.message); }
    });
    drawTab();
    // the initial assessment fills in when it is ready; the page does not wait for it. Each answer lands only if the box it was asked
    // for is still on the page (going to another asset replaces it). Reworded text is the person's click, never sent on open.
    api(aUrl).then((r) => put(assessmentHtml(r, esc))).catch(() => put(`<p class="meta">The initial assessment could not be loaded.</p>`));
    box.addEventListener("click", async (e) => {
      const b = e.target.closest("#reword"); if (!b) return;
      b.disabled = true; b.textContent = "Rewording…";
      try { const r = await api(aUrl, { method: "POST", body: {} }); put(assessmentHtml(r, esc)); if (!r.model && box.isConnected) box.insertAdjacentHTML("beforeend", `<p class="meta">Claude did not answer; the records' own wording stays.</p>`); }
      catch (err) { if (box.isConnected) { b.disabled = false; b.textContent = "Reword with Claude"; } toast(err.message); }
    });
    $("#permit")?.addEventListener("click", async () => {
      try {
        const p = await api("/api/actions/open_permit", { method: "POST", body: { params: { assetId: a.id, kind: "general", holderId: state.user } } });
        // every point on the asset's isolation list when it has one (Phase C ruling 5), else the local isolator
        const points = (await api(`/api/assets/${encodeURIComponent(a.id)}/context`)).safety.isolationPoints;
        for (const x of points.length ? points : [null]) await api("/api/actions/record_isolation", { method: "POST", body: { params: { permitId: p.decision.objects[0], point: x ? x.point : `Local isolator at ${a.positionTag}`, ...(x ? { isolationPointId: x.id } : {}) } } });
        toast(`${p.decision.objects[0]} open on ${a.positionTag}, ${points.length ? `all ${points.length} isolations` : "isolation"} recorded; a second supervisor verifies before intrusive steps.`);
      } catch (e) { toast(e.message); }
    });
    // the second pair of eyes (Phase G2): the unverified points on the open permit, each verified on its own after checking it
    // in the field (review round 2: never all in one click); the server refuses the applier and a non-verifier
    const vl = $("#verifylist");
    const showVerify = async () => {
      const pm = (await api(`/api/assets/${encodeURIComponent(a.id)}/context`)).safety.permit;
      // only a point's latest application counts, so only it is offered (review round 3, M-1)
      const todo = (pm?.isolations || []).filter((x, i, all) => x.state === "applied" && !x.verified && !all.slice(i + 1).some((y) => y.state === "applied" && y.point === x.point));
      vl.hidden = false;
      vl.innerHTML = `<h2>Verify isolation${pm ? ` · ${esc(pm.id)}` : ""}</h2>${!pm ? `<p class="empty">No open permit on ${esc(a.positionTag)}.</p>` : !todo.length ? `<p class="meta">Every isolation on ${esc(pm.id)} is verified.</p>`
        : `<p class="meta">Check each point in the field, then verify it. Only a person who did not apply it can.</p><ul class="list">${todo.map((x) => `<li>${esc(x.point)} <button class="btn" data-verify="${esc(x.isoId ?? "")}" data-point="${esc(x.point)}" data-permit="${esc(pm.id)}">Verify this point</button></li>`).join("")}</ul>`}`;
    };
    $("#verifyiso")?.addEventListener("click", async () => { try { await showVerify(); } catch (e) { toast(e.message); } });
    vl?.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-verify]");
      if (!b) return;
      b.disabled = true;
      try {
        await api("/api/actions/verify_isolation", { method: "POST", body: { params: { permitId: b.dataset.permit, ...(b.dataset.verify ? { isoId: b.dataset.verify } : { point: b.dataset.point }) } } });
        toast(`Verified: ${b.dataset.point}.`);
        await showVerify();
      } catch (err) { toast(err.message); b.disabled = false; }
    });
  },

  async work() {
    const [wos, drafts] = await Promise.all([api("/api/objects?type=WorkOrder"), api("/api/objects?type=Draft")]);
    const open = wos.filter((w) => !["closed", "cancelled"].includes(w.state));
    view.innerHTML = `<h1>Work orders and issues</h1>
      <div class="grid console"><section class="panel"><h2>Open work · ${open.length}</h2><div class="tscroll"><table><thead><tr><th>Order</th><th>Title</th><th>State</th><th>Priority</th><th>Assignee</th></tr></thead><tbody>${open.map((w) => `<tr><td>${link(w.id)}</td><td>${esc(w.title)}</td><td>${pill(w.state)}</td><td>${esc(w.priority)}</td><td>${w.assigneeId ? link(w.assigneeId) : "—"}</td></tr>`).join("")}</tbody></table></div></section>
      <section class="panel"><h2>Agent drafts</h2><ul class="list">${drafts.slice().reverse().map((d) => `<li><details><summary><b>${esc(d.title)}</b> <span class="meta">${esc(d.kind)}</span></summary><pre>${esc(d.body)}</pre>${notWrittenHtml(d, esc)}</details></li>`).join("") || `<li class="empty">No drafts.</li>`}</ul></section></div>
      <div id="workissues"></div>`;
    await views.issues(null, $("#workissues"));
  },

  async agents() {
    const [agents, runs] = await Promise.all([api("/api/agents"), api("/api/runs")]);
    // what an agent run from here can be pointed at: the alerts and open work orders this person sees (fix wave 2, U2)
    const needs = new Set(agents.map((a) => a.scope).filter(Boolean)), pick = { alertId: [], workOrderId: [] };
    if (needs.has("alertId")) pick.alertId = (await api("/api/objects?type=Alert").catch(() => [])).filter((x) => x.state === "active");
    if (needs.has("workOrderId")) pick.workOrderId = (await api("/api/objects?type=WorkOrder").catch(() => [])).filter((x) => !["closed", "cancelled"].includes(x.state));
    const canDial = ["engineer", "manager"].includes(state.me?.clearance);
    const lv = ["read", "draft", "notify", "propose", "act"];
    view.innerHTML = `<h2>agents on the same ontology as people</h2><h1>Agent Hub</h1><p class="meta"><button type="button" class="btn" data-goto="ctxpack">Connect an assistant</button></p><p class="sub">${canDial ? "You can change each agent's autonomy dial." : "Engineer clearance is needed to change the autonomy dial."} The effective level is the lower of the dial and the action's ceiling.</p>${controlLegendHtml(esc)}
      <section class="panel"><div class="tscroll"><table><thead><tr><th>Agent</th><th>Trigger</th><th>Autonomy per action</th><th>Runs</th><th>Accepted</th><th></th></tr></thead><tbody>
      ${agents.map((a) => `<tr><td><b>${esc(a.name)}</b><div class="meta">${esc(a.purpose)}</div></td><td class="meta">${esc(a.trigger.kind)}${a.trigger.every ? " · " + esc(a.trigger.every) : ""}${a.trigger.on ? " · " + esc(a.trigger.on) : ""}</td>
        <td class="dial">${a.tools.map((t) => `<label style="display:flex;gap:6px;align-items:center;margin-bottom:4px"><span class="mono" style="font-size:12px;min-width:170px">${esc(t)}</span><select data-agent="${esc(a.name)}" data-action="${esc(t)}" ${canDial ? "" : "disabled"}>${lv.map((l) => `<option ${a.autonomy[t] === l ? "selected" : ""}>${l}</option>`).join("")}</select><span data-ctl="${esc(a.name + "|" + t)}">${controlPill(a.control[t], esc)}</span></label>`).join("") || `<span class="meta">read-only</span>`}</td>
        <td class="val">${a.runs}</td><td class="val">${a.acceptance == null ? "—" : a.acceptance + "%"}</td>
        <td>${scopePickerHtml(a, pick[a.scope] || [], scopeKept[a.name])}<div class="btns"><button class="btn primary" data-run="${esc(a.name)}">Run</button><button class="btn" data-evals="${esc(a.name)}">Evals</button></div>${(() => { const last = runs.find((r) => r.agent === a.name); return last ? `<div class="meta">Last run <a href="#/run/${esc(last.id)}">${esc(last.id)}</a></div>` : ""; })()}<div data-evalout="${esc(a.name)}"></div></td></tr>`).join("")}
      </tbody></table></div></section>
      <section class="panel" id="stmts" style="margin-top:14px"><h2>Decision statements</h2><p class="meta">What each agent may do, who answers it, and its off switches. Open one to read it back.</p>
        ${agents.map((a) => `<details class="stmt" data-spec="${esc(a.name)}"><summary><b>${esc(a.name)}</b></summary><div data-specout="${esc(a.name)}"><span class="meta">loading…</span></div></details>`).join("")}</section>
      <section class="panel" id="adapt" style="margin-top:14px" hidden></section>
      <section class="panel" id="dream" style="margin-top:14px" aria-label="Plant dream" hidden></section>
      <section class="panel" style="margin-top:14px"><h2>Recent runs</h2><div class="tscroll"><table><thead><tr><th>Run</th><th>Agent</th><th>Trigger</th><th>Status</th><th>Read</th><th>Calls</th><th>Outputs</th></tr></thead><tbody>${runTree(runs.slice(0, 40)).map(({ run: r, depth }) => `<tr><td><a href="#/run/${r.id}">${r.id}</a></td><td style="padding-left:${8 + depth * 18}px">${depth ? "↳ " : ""}${esc(r.agent)}</td><td class="meta">${esc(r.trigger.kind)}</td><td>${pill(r.status)}</td><td class="val">${r.read.length}</td><td class="val">${r.calls.length}</td><td class="val">${r.outputs.length}</td></tr>`).join("")}</tbody></table></div></section>
      <section class="panel" id="ctxpack" style="margin-top:14px" aria-label="Connect an assistant"><h2>Connect an assistant</h2><span class="meta">loading…</span></section>`;
    drawPack($("#ctxpack"));
    // the hash is the router, so an in-page jump scrolls instead of setting #ctxpack (D-6)
    $("[data-goto=ctxpack]")?.addEventListener("click", () => $("#ctxpack").scrollIntoView({ behavior: "smooth", block: "start" }));
    // what the floor is telling an agent's adapters: engineer clearance and up, for an agent with an adjustable setting
    const adaptBox = $("#adapt"), adaptData = {};
    const drawAdapt = async () => {
      if (!canDial) return;
      for (const a of agents.filter((x) => x.adjustable)) adaptData[a.name] = await api(`/api/agents/${encodeURIComponent(a.name)}/adapt`).catch(() => null);
      const got = Object.entries(adaptData).filter(([, d]) => d);
      adaptBox.hidden = !got.length;
      adaptBox.innerHTML = got.map(([n, d]) => adaptHtml(n, d)).join("");
    };
    drawAdapt();
    // last night's plant dream: engineer clearance and up answer its items, undo its merges and its own accepts
    const dreamBox = $("#dream");
    let report = null;
    const drawDream = async () => {
      if (!canDial) return;
      report = (await api("/api/objects?type=DreamReport").catch(() => [])).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
      dreamBox.hidden = false;
      dreamBox.innerHTML = dreamReportHtml(report, esc);
    };
    drawDream();
    const dreamAct = async (b, action, params, done) => { b.disabled = true; try { await api(`/api/actions/${action}`, { method: "POST", body: { params } }); toast(done); await drawDream(); } catch (err) { toast(err.message); b.disabled = false; } };
    dreamBox.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-dream], button[data-unmerge], button[data-undo-item]");
      if (!b) return;
      if (b.dataset.dream) { const [reportId, itemId, verdict] = b.dataset.dream.split("|"); dreamAct(b, "resolve_dream_item", { reportId, itemId, verdict }, `Item ${verdict === "accept" ? "accepted" : "dismissed"}.`); }
      else if (b.dataset.unmerge) dreamAct(b, "unmerge", { intoId: b.dataset.unmerge }, "Merge undone: the candidates are separate again.");
      else { const [reportId, itemId] = b.dataset.undoItem.split("|"); dreamAct(b, "undo_dream_item", { reportId, itemId }, "Undone: the item is open again."); }
    });
    dreamBox.addEventListener("submit", (e) => {
      const f = e.target.closest("form[data-dream-edit]");
      if (!f) return;
      e.preventDefault();
      const [reportId, itemId] = f.dataset.dreamEdit.split("|"), was = report.items.find((i) => i.id === itemId).proposal.params;
      // an edit keeps each value's type (a number stays a number)
      const edit = Object.fromEntries([...f.querySelectorAll("[data-edit-key]")].map((i) => [i.dataset.editKey, typeof was[i.dataset.editKey] === "number" ? Number(i.value) : i.value]));
      dreamAct(f.querySelector("button"), "resolve_dream_item", { reportId, itemId, verdict: "edit", edit }, "Item accepted with your edits.");
    });
    adaptBox.addEventListener("submit", async (e) => {
      const f = e.target.closest("form[data-propose-release]");
      if (!f) return;
      e.preventDefault();
      const agent = f.dataset.proposeRelease, sug = adaptData[agent].suggestion, sp = sug?.proposal?.params;
      const params = Object.fromEntries([...f.querySelectorAll("[data-setting]")].map((i) => [i.dataset.setting, Number(i.value)]));
      const same = sp && !sug.stale && Object.entries(params).every(([k, v]) => sp.params?.[k] === v); // the steward's own numbers: its skill text and id ride along
      const rb = f.dataset.rollback && adaptData[agent].rollback, back = rb && Object.entries(params).every(([k, v]) => rb.params[k] === v); // a rollback carries the old skill text too
      const b = f.querySelector("button[type=submit]"); b.disabled = true;
      try {
        // adopting the steward's own numbers accepts its suggestion in the same action (and closes the colleagues' copies)
        const overrideReason = f.querySelector("[data-override-reason]").value.trim();
        await api("/api/actions/propose_agent_release", { method: "POST", body: { params: { agent, params, reason: f.querySelector("[data-release-reason]").value.trim(), ...(overrideReason ? { overrideReason } : {}), ...(same ? { skill: sp.skill, fromSuggestion: sug.id } : back ? { skill: rb.skill } : {}) } } });
        toast("Draft proposed. The works manager releases it.");
        await drawAdapt();
      } catch (err) { toast(/overrideReason/.test(err.message) && !/no longer passes/.test(err.message) ? `${err.message.split(";")[0]}. Fill in the override reason to propose it anyway.` : err.message); b.disabled = false; }
    });
    // "Roll back to v<n-1>": the form prefilled with that release's values; the manager releases it as usual (fix wave 2, U2)
    adaptBox.addEventListener("click", (e) => {
      const b = e.target.closest("[data-rollback]"), rb = b && adaptData[b.dataset.rollback]?.rollback;
      if (!rb) return;
      const f = b.closest("form");
      for (const i of f.querySelectorAll("[data-setting]")) if (rb.params[i.dataset.setting] != null) i.value = rb.params[i.dataset.setting];
      f.querySelector("[data-release-reason]").value = `Roll back to v${rb.version}`;
      f.dataset.rollback = "1";
      const ov = f.querySelector("[data-override-reason]"); ov.required = !!rb.tests?.failed.length; // asked before submit, never after a 400 (D-3)
      (ov.required ? ov : f.querySelector("[data-release-reason]")).focus();
    });
    view.querySelectorAll("select[data-agent]").forEach((s) => s.addEventListener("change", async () => {
      try {
        const r = await api(`/api/agents/${encodeURIComponent(s.dataset.agent)}/autonomy`, { method: "PUT", body: { action: s.dataset.action, level: s.value } });
        const word = [...view.querySelectorAll("[data-ctl]")].find((x) => x.dataset.ctl === `${s.dataset.agent}|${s.dataset.action}`);
        if (word) word.innerHTML = controlPill(r.control[s.dataset.action], esc);
        toast(`${s.dataset.agent}: ${s.dataset.action} set to ${s.value}.`); } catch (e) { toast(e.message); }
    }));
    const card = (r) => {
      const s = r.spec, sh = r.shadow, c = r.promotion.criteria;
      const who = s.approver && s.approver.clearanceOf ? "the role each action is for, else anyone with its clearance" : `${esc(s.approver)}${s.backup ? `, or ${esc(s.backup)} after ${esc(s.escalateAfterMin)} min` : ""}`;
      return `<div class="row">${pill(s.mode, s.mode === "bounded" ? "running" : "watch")} ${pill(s.state)}<span class="meta">owner ${esc(s.owner)} · v${esc(s.version)}</span></div>
        <ul class="list">${r.sentences.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        <p class="meta">Approver: ${who}. If nobody answers: ${esc(s.onTimeout)}, never applied.</p>
        <p class="meta">Shadow record: ${sh.cases} cases, ${sh.agreePct}% agreed. Promotion needs ${c.minCases} cases, ${c.minAgreePct}% agreement, no breaches and stale evidence under ${c.maxStalePct}%.${r.promotion.gap ? ` Not yet: ${esc(r.promotion.gap)}.` : ""}</p>
        ${canDial ? `<div class="btns">${s.tools.map((t) => `<label class="meta"><input type="checkbox" data-tool-toggle data-agent="${esc(s.name)}" data-action="${esc(t.action)}" ${t.enabled ? "checked" : ""}> ${esc(t.action)}</label>`).join("")}</div>
        <div class="btns"><label class="meta">Agent <select data-agent-state="${esc(s.name)}">${["live", "paused", "retired"].map((x) => `<option ${s.state === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
          ${r.promotion.next ? `<button class="btn" data-promote="${esc(s.name)}" data-to="${esc(r.promotion.next)}">Promote to ${esc(r.promotion.next)}</button>` : ""}
          ${r.promotion.previous ? `<button class="btn" data-demote="${esc(s.name)}" data-to="${esc(r.promotion.previous)}">Demote to ${esc(r.promotion.previous)}</button>` : ""}</div>`
          : s.approver === state.me.id && r.promotion.next ? `<div class="btns"><button class="btn" data-promote="${esc(s.name)}" data-to="${esc(r.promotion.next)}">Promote to ${esc(r.promotion.next)}</button></div><p class="meta">You are this agent's approver.</p>`
          : `<p class="meta">Engineer clearance is needed for the switches.</p>`}`;
    };
    const stmts = $("#stmts");
    const load = async (name) => { stmts.querySelector(`[data-specout="${CSS.escape(name)}"]`).innerHTML = card(await api(`/api/agents/${encodeURIComponent(name)}/spec`)); };
    const harness = async (action, params, done) => { try { await api(`/api/actions/${action}`, { method: "POST", body: { params } }); toast(done); } catch (e) { toast(e.message); } load(params.agent); };
    stmts.querySelectorAll("details[data-spec]").forEach((d) => d.addEventListener("toggle", () => d.open && load(d.dataset.spec)));
    stmts.addEventListener("change", (e) => {
      const t = e.target;
      if (t.matches("[data-tool-toggle]")) harness("set_tool_enabled", { agent: t.dataset.agent, action: t.dataset.action, enabled: t.checked }, `${t.dataset.agent}: ${t.dataset.action} turned ${t.checked ? "on" : "off"}.`);
      if (t.matches("[data-agent-state]")) harness("set_agent_state", { agent: t.dataset.agentState, state: t.value }, `${t.dataset.agentState} is ${t.value}.`);
    });
    stmts.addEventListener("click", (e) => {
      const b = e.target.closest("[data-promote],[data-demote]");
      if (b) harness(b.dataset.promote ? "promote_agent" : "demote_agent", { agent: b.dataset.promote || b.dataset.demote, to: b.dataset.to }, `${b.dataset.promote || b.dataset.demote} is now ${b.dataset.to}.`);
    });
    view.querySelectorAll("[data-evals]").forEach((b) => b.addEventListener("click", async () => {
      const out = view.querySelector(`[data-evalout="${CSS.escape(b.dataset.evals)}"]`);
      out.innerHTML = `<span class="meta">running…</span>`;
      const r = await api(`/api/evals/${encodeURIComponent(b.dataset.evals)}`);
      out.innerHTML = `<div class="meta">${r.passed}/${r.total} passed</div>${r.cases.map((c) => `<div class="meta">${c.pass ? "✓" : "✗"} ${esc(c.name)}</div>`).join("")}`;
    }));
  },

  async run(id) {
    const [r, all] = await Promise.all([api(`/api/runs/${encodeURIComponent(id)}`), api("/api/runs").catch(() => [])]);
    const kids = all.filter((x) => x.trigger?.from === r.id);
    view.innerHTML = `<h2>Run log · ${esc(r.id)}</h2><h1>${esc(r.agent)} <span class="meta">v${esc(r.releaseVersion ?? r.version)}</span></h1>
      <p class="sub">Trigger ${esc(r.trigger.kind)}${r.trigger.from ? ` from <a href="#/run/${esc(r.trigger.from)}">${esc(r.trigger.from)}</a>` : ""} · acting for ${esc(r.actingUserId)} · plant time ${time(r.plantTime)} · ${pill(r.status)}</p>
      <div class="grid console"><section class="panel"><h2>Reasoning</h2><ol>${r.reasoning.map((x) => `<li>${esc(x)}</li>`).join("") || `<li class="empty">No reasoning notes.</li>`}</ol>
        ${runCallsHtml(r)}</section>
      <section class="panel"><h2>Outputs</h2><ul class="list">${r.outputs.map((o) => `<li>${o.ref ? `${esc(o.action)} → ${link(o.ref)} ${pill(o.status)}${(r.calls.find((c) => c.result?.ref === o.ref)?.result?.objects || []).filter((id) => id !== o.ref).map((id) => ` ${link(id)}`).join("")}` : `<pre>${esc(o.text || JSON.stringify(o))}</pre>`}</li>`).join("") || `<li class="empty">None.</li>`}</ul>
        <h2>Objects read (${r.read.length})</h2><p class="meta">${r.read.slice(0, 120).map((x) => link(x)).join(" · ")}</p>
        ${kids.length ? `<h2>Delegated runs</h2><ul class="list">${runTreeHtml(runTree(kids), esc)}</ul>` : ""}</section></div>`;
  },

  async rca(id) {
    const d = await api(`/api/rca/${encodeURIComponent(id)}`), r = d.data;
    const ev = (e) => `<li>${link(e.id)} <span class="meta">${e.ageMin == null ? "" : `${e.ageMin} min old · `}${esc(e.note)}</span></li>`;
    view.innerHTML = `<h2>Root cause · ${esc(d.id)}</h2><h1>${esc(d.title.replace(/^Root cause: /, ""))}</h1>
      <p class="sub">${pill(r.verdict, r.verdict === "explained" ? "done" : "medium")} ${r.symptom && r.symptom.sensorId ? `Symptom ${link(r.symptom.sensorId)}${r.symptom.onsetAt ? `, onset ${time(r.symptom.onsetAt)}` : ""}.` : ""} ${r.window ? `Travel window from the intake ${r.window.onsetH}–${r.window.tailH} h (mean ${r.window.meanH} h).` : ""} ${r.why ? esc(r.why) + "." : ""}</p>
      <p><button class="btn" data-canvas="${esc(d.id)}">Open on canvas</button></p>
      <div class="grid console"><section class="panel"><h2>Causes, ranked</h2><ol>${r.causes.map((c) => `<li><div class="row"><b>${esc(c.label)}</b>${pill(c.kind, c.kind === "local" ? "high" : "watch")}<span class="meta">weight ${esc(c.weight)}</span><a class="btn" href="${esc(c.showMe)}">Show me</a></div><ul class="list">${c.evidence.map(ev).join("")}</ul></li>`).join("") || `<li class="empty">None: ${esc(r.verdict)}.</li>`}</ol></section>
      <section class="panel"><h2>Rejected</h2><ul class="list">${r.rejected.map((x) => `<li><b>${esc(x.label)}</b><div class="meta">${esc(x.reason)}</div></li>`).join("") || `<li class="empty">None.</li>`}</ul>
        <p class="meta">Deterministic: change onsets, the released plant model's process graph and its travel windows. Nothing here is guessed.</p></section></div>`;
  },

  async proposals() {
    // the reason chip in bold, then the person's own words with the chip's label taken off their front (D-2)
    const own = (w, l = REASONS[w.reasonCode], t = String(w.reason ?? "")) => (l && t.toLowerCase().startsWith(l.toLowerCase()) ? t.slice(l.length).replace(/^[:.\s]+/, "") : t);
    const whyHtml = (w) => (w ? `${REASONS[w.reasonCode] ? `<b>${esc(REASONS[w.reasonCode])}</b> ` : ""}${esc(own(w))}` : "");
    const ps = await api("/api/proposals");
    const open = ps.filter((p) => p.state === "open" && p.action !== "update_spec"), done = ps.filter((p) => p.state !== "open");
    // spec changes (job brief design §8): the winner beside every passed-over source; only the site manager acts
    const specP = ps.filter((p) => p.state === "open" && p.action === "update_spec"), specData = {};
    for (const p of specP) if (p.params.assetId && !specData[p.params.assetId]) specData[p.params.assetId] = await api(`/api/assets/${encodeURIComponent(p.params.assetId)}/specs`).catch(() => null);
    const orgs = specP.length ? await api("/api/objects?type=Organisation").catch(() => []) : [];
    // drafts of an agent's settings, for a manager to release: the hash shown is the one read here
    const changes = state.me?.clearance === "manager" ? await Promise.all((await api("/api/agents").catch(() => [])).filter((a) => a.adjustable).map(async (a) => ({ agent: a.name, ...(await api(`/api/agents/${encodeURIComponent(a.name)}/adapt`).catch(() => ({ drafts: [] }))) }))) : [];
    $("#prop-count").textContent = ps.filter((p) => p.state === "open" && p.canResolve).length + changes.reduce((n, c) => n + (c.mayRelease ? c.drafts.length : 0), 0) || ""; // a resolve shows at once (D-2), agent drafts too (D-3)
    const specCard = (p) => {
      const d = specData[p.params.assetId], byId = Object.fromEntries((d ? d.candidates : []).map((c) => [c.id, c]));
      const sp = d && d.specs.find((s) => s.id === p.params.specId), win = byId[p.params.candidateId], mine = state.me.id === p.approver;
      return `<section class="panel" style="margin-bottom:12px"><div class="row"><b>${esc(d ? d.asset.positionTag : "")} ${esc(sp ? sp.measure.toLowerCase() : p.params.specId)}: ${sp ? `${esc(sp.lo)}–${esc(sp.hi)} → ` : ""}${esc(p.params.lo)}–${esc(p.params.hi)} ${esc(p.params.unit || "")}</b><span class="meta">${link(p.id)} · ${link(p.params.assetId)} · ${controlPill("approves", esc)}</span></div>
        <p>${esc(p.params.why || "")}${p.params.flag ? ` <span style="color:var(--amber)">${esc(p.params.flag)}</span>` : ""}</p>${win && win.text ? `<blockquote class="meta">“${esc(win.text)}”</blockquote>` : ""}
        <div class="tscroll"><table><thead><tr><th>Passed over</th><th>Value</th><th>Why</th>${mine ? "<th>Wrong, not just older?</th>" : ""}</tr></thead><tbody>${p.params.passedOver.map((x) => { const c = byId[x.candidateId] || {}; return `<tr><td>${esc(x.title)}${c.text ? `<div class="meta">${esc(c.text)}</div>` : ""}</td><td>${esc(x.value ?? "unread")}</td><td>${esc(x.reason)}</td>${mine ? `<td>
          <label><input type="checkbox" data-wrong="${esc(x.candidateId)}"> this source is wrong</label>
          <select data-scope="${esc(x.candidateId)}" aria-label="Correction scope"><option value="asset">this asset</option><option value="template">this make and model</option>${orgs.map((o) => `<option value="org:${esc(o.id)}">this organisation: ${esc(o.name)}</option>`).join("")}</select>
          <input data-note="${esc(x.candidateId)}" maxlength="100" placeholder="One-line note" aria-label="Correction note"></td>` : ""}</tr>`; }).join("")}</tbody></table></div>
        ${mine ? `<label class="field">Reason (needed to edit or reject)<textarea rows="2" data-sreason="${esc(p.id)}"></textarea></label>
          <div class="btns"><label>Low <input data-lo="${esc(p.id)}" value="${esc(p.params.lo)}" size="8"></label><label>High <input data-hi="${esc(p.id)}" value="${esc(p.params.hi)}" size="8"></label></div>
          <div class="btns"><button class="btn primary" data-spec="approve" data-id="${esc(p.id)}">Confirm</button><button class="btn" data-spec="edit" data-id="${esc(p.id)}">Edit value</button><button class="btn" data-spec="reject" data-id="${esc(p.id)}">Reject</button></div>`
          : `<p class="meta">Only the site manager confirms a spec change.</p>`}</section>`;
    };
    // unsure sources stay listed until someone deals with them, whether or not a change is open
    const unsure = (await api("/api/objects?type=SpecCandidate").catch(() => [])).filter((c) => c.grade === "AMBIGUOUS" && c.status === "suggested");
    view.innerHTML = `<h2>agents propose, people decide</h2><h1>Approvals</h1>${controlLegendHtml(esc)}
      ${agentChangesHtml(changes)}${specP.length ? `<h2>Spec changes · ${specP.length}</h2>${specP.map(specCard).join("")}` : ""}${unsure.length ? `<section class="panel" style="margin-bottom:12px"><h2>Read these yourself</h2><p class="meta">Triage could not read these, so it proposes nothing from them.</p><ul class="list">${unsure.map((c) => `<li>${esc(c.source.title)} <span class="meta">${link(c.subject)} · ${esc(String(c.source.at || "").slice(0, 10))}</span></li>`).join("")}</ul></section>` : ""}
      ${open.map((p) => `<section class="panel" style="margin-bottom:12px"><div class="row"><b>${esc(p.action)}</b><span class="meta">${link(p.id)} · ${esc(p.actorId)}${p.runId ? ` · <a href="#/run/${esc(p.runId)}">${esc(p.runId)}</a>` : ""} · ${controlPill("approves", esc)}</span></div>
        <pre>${esc(JSON.stringify(p.params, null, 2))}</pre>${p.evidence?.length ? `<p class="meta">Evidence: ${p.evidence.map((e) => esc(typeof e === "string" ? e : JSON.stringify(e))).join(" · ")}</p>` : ""}
        ${p.card ? `<dl class="kv"><dt>Expected effect</dt><dd>${esc(p.card.expectedEffect)}</dd><dt>Evidence age</dt><dd>${p.card.evidence.map((e) => `${link(e.id)} (${e.ageMin == null ? "time unknown" : `${esc(e.ageMin)} min old`})`).join(" · ") || "none cited"}</dd>
          <dt>Constraints checked</dt><dd>${esc(p.card.constraintsChecked.join(", "))}</dd><dt>Alternatives</dt><dd>${p.card.alternatives.length ? esc(p.card.alternatives.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("; ")) : "none given"}</dd>
          <dt>Approver</dt><dd>${esc(p.approverRole)}${p.escalateAt ? ` · ${esc(p.backup)} may answer from ${time(p.escalateAt)}` : ""}${p.timedOut ? " · timed out, held" : ""}</dd></dl>` : ""}
        ${p.canResolve ? `<label class="field">Reason (needed to edit or reject)<textarea rows="2" data-reason="${esc(p.id)}"></textarea></label>${chipsHtml(p)}
        <label class="field">Edited parameters (JSON, for Edit and approve)<textarea rows="2" data-params="${esc(p.id)}">${esc(JSON.stringify(p.params))}</textarea></label>
        <div class="btns"><button class="btn decide" data-verdict="approve" data-id="${esc(p.id)}">Approve</button><button class="btn decide" data-verdict="edit" data-id="${esc(p.id)}">Edit and approve</button><button class="btn decide" data-verdict="reject" data-id="${esc(p.id)}">Reject</button></div>` : `<p class="meta">Answered by: ${esc(p.approverRole)}. You cannot answer this one.</p>`}</section>`).join("") || `<p class="empty">Nothing is waiting for you.</p>`}
      <section class="panel"><h2>Resolved</h2><div class="tscroll"><table><thead><tr><th>Proposal</th><th>Action</th><th>By agent</th><th>State</th><th>Resolved by</th><th>Why</th></tr></thead><tbody>${done.map((p) => `<tr><td>${link(p.id)}</td><td>${esc(p.action)}</td><td>${esc(p.actorId)}</td><td>${pill(p.state)}</td><td>${esc(p.resolvedRole || "")}</td><td>${whyHtml(p.why)}</td></tr>`).join("")}</tbody></table></div></section>`;
    view.querySelectorAll("[data-spec]").forEach((b) => b.addEventListener("click", async () => {
      const id = b.dataset.id, p = specP.find((x) => x.id === id), d = specData[p.params.assetId], verdict = b.dataset.spec;
      const reason = view.querySelector(`[data-sreason="${CSS.escape(id)}"]`).value.trim();
      const params = verdict === "edit" ? { lo: Number(view.querySelector(`[data-lo="${CSS.escape(id)}"]`).value), hi: Number(view.querySelector(`[data-hi="${CSS.escape(id)}"]`).value), target: null, candidateId: null } : undefined;
      try {
        await api(`/api/proposals/${encodeURIComponent(id)}/resolve`, { method: "POST", body: { verdict, reason, params } });
        let made = 0;
        if (verdict !== "reject") for (const po of p.params.passedOver) {
          const box = view.querySelector(`[data-wrong="${CSS.escape(po.candidateId)}"]`);
          if (!box || !box.checked) continue;
          const c = d.candidates.find((x) => x.id === po.candidateId) || {}, sc = view.querySelector(`[data-scope="${CSS.escape(po.candidateId)}"]`).value;
          const note = view.querySelector(`[data-note="${CSS.escape(po.candidateId)}"]`).value.trim();
          const scope = sc === "asset" ? { assetId: p.params.assetId } : sc === "template" ? { template: d.asset.template } : { orgId: sc.slice(4) };
          await api("/api/actions/record_correction", { method: "POST", body: { params: { line: (note ? `${po.title}: ${note}` : `${po.title} is wrong for ${d.asset.positionTag}.`).slice(0, 100), scope, wrongSourceRef: { kind: c.kind, id: c.sourceId }, wrongValue: po.value, fromId: id } } });
          made++;
        }
        toast(`${decisionToast({ id, verdict, reason, proposal: p })}${made ? ` ${made} correction(s) recorded.` : ""}`);
        views.proposals();
      } catch (e) { toast(e.message); }
    }));
    view.querySelectorAll("[data-verdict]").forEach((b) => b.addEventListener("click", async () => {
      const id = b.dataset.id, reason = view.querySelector(`[data-reason="${CSS.escape(id)}"]`).value.trim(), code = view.querySelector(`[data-reasoncode="${CSS.escape(id)}"]`)?.value || "";
      let params;
      if (b.dataset.verdict === "edit") { try { params = JSON.parse(view.querySelector(`[data-params="${CSS.escape(id)}"]`).value); } catch { return toast("Edited parameters are not valid JSON."); } }
      const r = resolveBody({ verdict: b.dataset.verdict, reason, reasonCode: code, params });
      if (!r.ok) return toast(r.error);
      try { await api(`/api/proposals/${encodeURIComponent(id)}/resolve`, { method: "POST", body: r.body }); toast(decisionToast({ id, verdict: b.dataset.verdict, reason, reasonCode: code, proposal: open.find((x) => x.id === id) })); views.proposals(); } catch (e) { toast(e.message); }
    }));
    view.querySelectorAll("[data-chip]").forEach((c) => c.addEventListener("click", () => {
      const id = c.dataset.id, box = view.querySelector(`[data-reason="${CSS.escape(id)}"]`), f = chipFill(c.dataset.chip, box.value);
      view.querySelector(`[data-reasoncode="${CSS.escape(id)}"]`).value = f.reasonCode; box.value = f.reason;
      c.parentElement.querySelectorAll("[data-chip]").forEach((x) => x.setAttribute("aria-pressed", String(x === c)));
    }));
    view.querySelectorAll("[data-release-id]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      try { await api("/api/actions/release_agent_release", { method: "POST", body: { params: { releaseId: b.dataset.releaseId, hash: b.dataset.releaseHash } } }); toast(`${b.dataset.releaseId} released.`); views.proposals(); } catch (e) { toast(e.message); b.disabled = false; }
    }));
  },

  async knowledge() {
    const k = await api("/api/knowledge");
    // notes to verify, due again and verified (Phase E ruling 12); an engineer verifies with a scope
    // a capture's provenance: its transcript and its files, each playable only for whom the raw route serves (the server says)
    const play = (md) => (md.raw ? `<a href="/api/media/${encodeURIComponent(md.id)}/raw?as=${encodeURIComponent(state.user)}" target="_blank" rel="noopener">${esc(md.name || md.id)}</a>` : esc(md.name || md.contentType));
    const provenance = (n) => (n.media ? `<div class="meta">Field capture: ${n.transcript ? `transcript "${esc(n.transcript)}"` : "needs a transcript"} · ${n.media.map(play).join(" · ") || "files withdrawn"}</div>` : "");
    const noteLi = (n) => `<li><div>${esc(n.text)}</div>${provenance(n)}<div class="meta">${esc(beyondText(n))}</div>${n.mine && n.consent === "beyond" ? withdrawConsentHtml(n.id, esc) : ""}<div class="meta">${link(n.id)} · ${esc(n.sourceTag || "no asset")}${n.step != null ? `, step ${esc(n.step)}` : ""} · ${pill(n.status === "candidate" ? "candidate" : n.group === "verify" ? "unverified" : n.group === "due" ? "review due" : "verified", n.group === "verified" ? "done" : "medium")}${n.author ? ` · ${esc(n.author)}` : ""}${n.scope ? ` · for ${esc(n.scope)}, ${esc(n.reach)} asset(s)` : ""}</div>
      ${n.mayReviewBeyond ? `<div class="btns"><button class="btn" data-beyond="${esc(n.id)}">Review for use beyond this site</button></div>` : ""}
      ${k.canVerify && n.group !== "verified" ? `<div class="btns"><label class="sr" for="sc-${esc(n.id)}">Scope for ${esc(n.id)}</label><select id="sc-${esc(n.id)}" data-scope="${esc(n.id)}">${n.scopes.map(([s, label]) => `<option value="${esc(s)}"${s === (n.scopes.some(([x]) => x === "family") ? "family" : n.scopes[0][0]) ? " selected" : ""}>${esc(label)}</option>`).join("")}</select><button class="btn primary" data-verify="${esc(n.id)}">Verify</button></div>` : ""}</li>`;
    const group = (g, title, empty) => { const ns = k.notes.filter((n) => n.group === g); return `<section class="panel" aria-label="${esc(title)}"><h2>${esc(title)} · ${ns.length}</h2><ul class="list">${ns.map(noteLi).join("") || `<li class="empty">${esc(empty)}</li>`}</ul></section>`; };
    view.innerHTML = `<h2>tribal knowledge as a governed loop</h2><h1>Knowledge Hub</h1>
      <div class="grid console">${group("verify", "Notes to verify", "None waiting.")}${group("due", "Due for re-verification", "None due.")}</div>
      <div class="grid console" style="margin-top:14px">${group("verified", "Verified notes", "None verified yet.").replace("</h2>", `</h2>${k.canExport ? `<a class="btn" href="/api/knowledge/beyond-site?as=${encodeURIComponent(state.user)}" target="_blank" rel="noopener">Export notes cleared to leave the site</a>` : ""}`)}<section class="panel" aria-label="Corrections"><h2>Corrections · ${k.corrections.length}</h2>${correctionsHtml(k.corrections)}</section></div>
      <div class="grid console" style="margin-top:14px"><section class="panel" aria-label="Open issues"><h2>Open issues · ${k.issues.length}</h2><ul class="list">${k.issues.map((i) => `<li><div class="row"><b>${esc(i.title)}</b>${pill(i.state)}</div><div class="meta">${link(i.id)}${i.step != null ? ` · step ${esc(i.step)}` : ""}</div></li>`).join("") || `<li class="empty">None open.</li>`}</ul></section></div>
      <div class="grid console" style="margin-top:14px"><section class="panel"><h2>Findings · ${k.findings.length}</h2><ul class="list">${k.findings.slice().reverse().map((f) => `<li><div class="row"><b>${link(f.id)}</b>${f.verified ? pill("verified", "done") : pill("unverified", "medium")}</div><div>${esc(f.text)}</div><div class="meta">${f.partId ? link(f.partId) : ""} · ${esc(f.authorRole || f.authorId || "")} · ${esc(f.at)}</div></li>`).join("")}</ul></section>
      <section class="panel"><h2>Feedback on agents · ${k.feedback.length}</h2><ul class="list">${k.feedback.slice().reverse().map((f) => `<li><div class="row"><b>${esc(f.verdict)}</b><span class="meta">${link(f.targetId)}</span></div><div>${esc(f.comment || "")}</div><div class="meta">${esc(f.authorId)} · ${time(f.at)}</div></li>`).join("") || `<li class="empty">No feedback yet. Reject or edit a proposal with a reason to add some.</li>`}</ul></section></div>`;
    view.querySelectorAll("[data-consent-off]").forEach((b) => b.addEventListener("click", async () => { if (await takeBackConsent(b, b.dataset.consentOff)) views.knowledge(); }));
    view.querySelectorAll("[data-beyond]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      try { await api("/api/actions/review_beyond_site", { method: "POST", body: { params: { noteId: b.dataset.beyond } } }); toast("Reviewed. It may now leave the site when the works manager exports it."); views.knowledge(); } catch (e) { toast(e.message); b.disabled = false; }
    }));
    view.querySelectorAll("[data-verify]").forEach((b) => b.addEventListener("click", async () => {
      const noteId = b.dataset.verify, scope = view.querySelector(`[data-scope="${CSS.escape(noteId)}"]`).value;
      b.disabled = true;
      try { await api("/api/actions/verify_knowledge_note", { method: "POST", body: { params: { noteId, scope } } }); toast(`${noteId} verified. Everyone with open work in scope is told.`); views.knowledge(); } catch (e) { toast(e.message); b.disabled = false; }
    }));
  },

  async compliance() {
    const c = await api("/api/compliance");
    view.innerHTML = `<h2>compliance as a workflow</h2><h1>Blue Drop evidence</h1>
      <section class="panel"><div class="tscroll"><table><thead><tr><th>Requirement</th><th>Status</th><th>Evidence</th></tr></thead><tbody>${c.items.map((i) => `<tr><td>${link(i.requirementId)}</td><td>${pill(i.status)}</td><td>${esc(i.detail)}${i.refs.length ? `<div class="meta">${i.refs.slice(0, 8).map((r) => link(r)).join(" · ")}</div>` : ""}</td></tr>`).join("")}</tbody></table></div>
      <div class="btns"><button class="btn" data-run="Drop Pack">Refresh with the Drop Pack agent</button><button class="btn primary" id="submit">Submit pack (named person)</button></div></section>`;
    $("#submit").addEventListener("click", async () => { try { await api("/api/actions/submit_compliance_pack", { method: "POST", body: { params: { framework: "Blue Drop" } } }); toast("Submitted and recorded."); } catch (e) { toast(e.message); } });
  },

  async ontology() {
    const s = await api("/api/schema");
    view.innerHTML = `<h2>the connective tissue</h2><h1>Ontology</h1><p class="sub">Object types and counts visible to you. Search any object.</p>
      <form id="os" class="btns"><label class="sr" for="oq">Search objects</label><input id="oq" placeholder="HLP-B, F07, P-023, WO-…" style="flex:1;max-width:420px;background:var(--bg2);border:1px solid var(--line);padding:8px"><button class="btn primary">Search</button></form>
      <div id="ores"></div><section class="panel" style="margin-top:12px"><div class="tscroll"><table><thead><tr><th>Type</th><th>Objects</th></tr></thead><tbody>${Object.entries(s.types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `<tr><td><a href="#/search/type:${encodeURIComponent(t)}">${esc(t)}</a></td><td class="val">${n}</td></tr>`).join("")}</tbody></table></div></section>`;
    $("#os").addEventListener("submit", (e) => { e.preventDefault(); location.hash = `#/search/${encodeURIComponent($("#oq").value)}`; });
  },

  async search(q) {
    q = decodeURIComponent(q || "");
    const list = q.startsWith("type:") ? await api(`/api/objects?type=${encodeURIComponent(q.slice(5))}`) : await api(`/api/objects?q=${encodeURIComponent(q)}`);
    view.innerHTML = `<h2>Search</h2><h1>${esc(q)}</h1><section class="panel"><div class="tscroll"><table><thead><tr><th>Object</th><th>Type</th><th>Name</th></tr></thead><tbody>${list.slice(0, 300).map((o) => `<tr><td>${o.type === "Asset" ? `<a href="#/asset/${encodeURIComponent(o.id)}">${esc(o.id)}</a>` : link(o.id)}</td><td>${esc(o.type)}</td><td>${esc(o.name || o.title || o.text || o.tag || "")}</td></tr>`).join("") || `<tr><td colspan="3" class="empty">Nothing visible matches.</td></tr>`}</tbody></table></div></section>`;
  },

  async object(id) {
    const o = await api(`/api/objects/${encodeURIComponent(id)}`);
    const ob = o.object;
    const boards = ob.type === "Board" ? [] : await api(`/api/boards?about=${encodeURIComponent(ob.id)}`).catch(() => []);
    const wb = ob.type === "WorkOrder" ? await api(`/api/workorders/${encodeURIComponent(ob.id)}/brief`).catch(() => null) : null;
    lightNav(navOf(ob.type), "object"); // the menu item for its type, now it is known (fix wave 2, U3)
    view.innerHTML = `<h2>${esc(ob.type)}</h2><h1>${esc(ob.name || ob.title || ob.id)}</h1>${ob.type === "Asset" && ob.template ? `<p><a class="btn primary" href="#/asset/${encodeURIComponent(ob.id)}">Open in the Asset Workbench</a></p>` : ""}${ob.type === "Alert" && ob.assetId ? `<p><button class="btn primary" data-rca="${esc(ob.id)}">Find root cause</button></p>` : ""}${!NO_CANVAS.includes(ob.type) && !ob.audience?.length ? `<p><button class="btn" data-canvas="${esc(ob.id)}">Open on canvas</button></p>` : ""}
      <div class="grid console"><section class="panel"><h2>Properties</h2>${propsHtml(ob)}<h2 style="margin-top:12px">Provenance</h2><dl class="kv">${Object.entries(ob.prov || {}).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl></section>
      <div class="grid">${boards.length ? `<section class="panel" aria-label="Boards about this"><h2>Boards about this</h2><ul class="list bpanel-boards">${boards.map((x) => `<li><a href="#/board/${encodeURIComponent(x.id)}">${esc(x.title)}</a> ${pill(x.minClearance, "noted")}${x.status === "archived" ? ` ${pill("archived", "dropped")}` : ""}</li>`).join("")}</ul></section>` : ""}${wb ? `<section class="panel" aria-label="Brief"><h2>Brief before you start</h2>${briefHtml(wb.full)}</section>` : ""}<section class="panel"><h2>Links · ${o.links.length}</h2><ul class="list">${o.links.map((l) => `<li>${l.dir === "out" ? "→" : "←"} <span class="mono">${esc(l.rel)}</span> ${l.other ? link(l.other.id, `${l.other.type} ${l.other.name}`) : ""}</li>`).join("") || `<li class="empty">None visible.</li>`}</ul></section>
      ${o.step ? `<section class="panel"><h2>Cited step ${esc(o.step.step)}</h2><p>${esc(o.step.text)}</p>${o.step.hazard ? `<p class="meta">Hazard: ${esc(o.step.hazard)}</p>` : ""}</section>` : ""}
      ${o.window ? `<section class="panel"><h2>Cited window</h2><p class="meta">${time(o.window.from)} to ${time(o.window.to)} · ${o.window.values.length} readings${o.window.values.length ? `, ${num(Math.min(...o.window.values.map((x) => x.v)))} to ${num(Math.max(...o.window.values.map((x) => x.v)))} ${esc(ob.unit || "")}` : ""}</p></section>` : ""}
      ${o.sensors.length ? `<section class="panel"><h2>${o.sensors.some((s) => s.source) ? "Values" : "Live values"}</h2><ul class="list">${o.sensors.map((s) => `<li class="row"><span>${esc(s.name)}${srcTag(s)}</span><span class="val" style="color:${isAlarm(s) ? "var(--red)" : "inherit"}">${num(s.value)} ${esc(s.unit)}</span></li>`).join("")}</ul></section>` : ""}
      ${o.runs.length ? `<section class="panel"><h2>Agents that read this</h2><ul class="list">${o.runs.map((r) => `<li><a href="#/run/${r.id}">${esc(r.agent)}</a> <span class="meta">${time(r.plantTime)}</span></li>`).join("")}</ul></section>` : ""}
      ${o.related.decisions.length ? `<section class="panel"><h2>Decisions</h2><ul class="list">${o.related.decisions.map((d) => `<li class="row"><span>${esc(d.action)} by ${esc(d.actorId)}${d.approvedBy ? ` · approved by ${esc(d.approvedBy)}` : ""}</span>${d.reversed ? pill("reversed", "rejected") : d.canReverse ? `<button class="btn" data-reverse="${esc(d.id)}">Reverse</button>` : ""}</li>`).join("")}</ul></section>` : ""}
      </div></div>`;
    view.querySelectorAll("[data-reverse]").forEach((b) => b.addEventListener("click", async () => { try { const r = await api(`/api/decisions/${encodeURIComponent(b.dataset.reverse)}/reverse`, { method: "POST" }); toast(r.kept && r.kept.length ? `Reversed; kept later changes to ${r.kept.join(", ")}.` : "Reversed."); views.object(id); } catch (e) { toast(e.message); } }));
  },

  // ---------- workforce intelligence (Phase 2) ----------
  async chat(id) {
    const chans = await api("/api/channels");
    const ch = chans.find((c) => c.id === id) || chans.find((c) => c.personId === state.user) || chans[0];
    if (!ch) { view.innerHTML = `<h1>Chat</h1><p class="empty">No chats are visible to you.</p>`; return; }
    const [msgs, exs] = await Promise.all([api(`/api/channels/${encodeURIComponent(ch.id)}/messages`), api(`/api/executions?personId=${encodeURIComponent(state.user)}`)]);
    const member = (ch.members || []).includes(state.user);
    const ex = !ch.groupName && member ? exs.find((e) => e.state === "running") : null;
    let job = "";
    if (ex) {
      const pr = (await api(`/api/procedures/${encodeURIComponent(ex.procedureId)}?assetId=${encodeURIComponent(ex.assetId)}`)).procedure;
      const st = pr.steps.find((s) => s.step === ex.steps.find((x) => x.state === "todo").step);
      const r = st.requires.reading;
      job = `<section class="panel" aria-label="Running job"><div class="row"><h2>Job · ${esc(ex.workOrderId)} · ${esc(pr.title)} v${esc(ex.procedureVersion)}</h2>${pill(`${ex.steps.filter((s) => s.state === "done").length}/${ex.steps.length} done`, "running")}</div>
        <p><b>Step ${esc(st.step)}.</b> ${esc(st.text)}${st.requires.permit ? ` ${pill("permit and isolation", "medium")}` : ""}</p>
        ${(st.lessons || []).map((l) => `<p class="meta">Lesson for this step: ${esc(l.text)} · shared by ${esc(l.credit)} ${link(l.id)}</p>`).join("")}
        <form id="step" class="btns" data-step="${esc(st.step)}">${r ? `<label class="field" style="margin:0">${esc(r.measure)} (${esc(r.unit)})<input id="stepval" inputmode="decimal" required></label>` : ""}<button class="btn primary">Done</button></form>
        <ol class="steps">${ex.steps.map((s) => `<li class="${esc(s.state)}">${esc((pr.steps.find((x) => x.step === s.step) || {}).text)}${s.minutes != null ? ` <span class="meta">${esc(s.minutes)} min${s.value != null ? ` · ${esc(s.value)}` : ""}</span>` : ""}</li>`).join("")}</ol></section>`;
    }
    const who = (m) => (m.direction === "out" ? m.sentBy || "Works number" : m.fromName);
    const bubble = (m) => `<div class="msg ${m.direction === "in" && m.from === state.user ? "me" : ""} ${esc(m.direction)}"><div class="meta">${esc(who(m))} · ${time(m.at)}${m.direction === "in" && m.outcome ? ` ${pill(m.outcome)}` : ""}</div>${esc(m.text)}${m.media && m.media.length ? `<div class="cite">${m.media.map(esc).join(" · ")}</div>` : ""}</div>`;
    view.innerHTML = `<h2>the works number</h2><h1>Chat</h1><p class="sub">A stand-in for WhatsApp: a message here does what a message to the works number does.${ch.groupName ? " The works number reads this group and only posts the Friday status." : ""}</p>
      <div class="grid chatgrid">
        <section class="panel" aria-label="Conversations"><h2>Conversations</h2><ul class="list"><li><a href="#/ask"><b>Site Agent</b></a><div class="meta">ask about any project, permit or procedure</div></li>${chans.map((c) => `<li><a href="#/chat/${encodeURIComponent(c.id)}"${c.id === ch.id ? ' aria-current="page"' : ""}><b>${esc(c.label)}</b></a><div class="meta">${c.last ? esc(c.last.text.slice(0, 60)) : "no messages"}</div></li>`).join("")}</ul></section>
        <div class="grid">${job}
          <section class="panel" aria-label="Messages"><h2>${esc(ch.label)}${ch.groupName ? ` ${pill("listening", "medium")}` : ""}</h2><div class="chat phone" id="thread">${msgs.map(bubble).join("") || `<p class="empty">No messages yet. Try "start".</p>`}</div>
            ${member ? `<form id="compose" class="btns"><label class="sr" for="say">Message</label><input id="say" autocomplete="off" style="flex:1" placeholder="${ch.groupName ? "Post to the group" : "Try start, done, or ask a question"}"><button class="btn primary">Send</button></form>` : `<p class="meta">Read only: you are not in this chat.</p>`}</section>
        </div>
      </div>`;
    const send = async (text) => {
      const res = await fetch(`/api/channels/${encodeURIComponent(ch.id)}/inbound`, { method: "POST", headers: { "content-type": "application/json", "x-channel-sender": state.user }, body: JSON.stringify({ text }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || res.statusText);
      if (j.outcome === "dropped") toast("Off-topic: not stored.");
      await views.chat(ch.id);
      $("#say")?.focus();
    };
    const busy = (form, fn) => async (e) => {
      e.preventDefault();
      const btn = form.querySelector("button");
      if (btn.disabled) return;
      btn.disabled = true;
      try { await fn(); } catch (err) { toast(err.message); btn.disabled = false; }
    };
    const compose = $("#compose"), stepForm = $("#step");
    compose?.addEventListener("submit", busy(compose, async () => { const t = $("#say").value.trim(); if (t) await send(t); else compose.querySelector("button").disabled = false; }));
    // the card names its step, so a second tap is refused by the server instead of completing the next step
    stepForm?.addEventListener("submit", busy(stepForm, async () => { const v = $("#stepval")?.value.trim(); await send(`step ${stepForm.dataset.step} done${v ? ` ${v}` : ""}`); }));
    const th = $("#thread");
    th.scrollTop = th.scrollHeight;
  },

  // Issues have no page of their own: the board sits under the work orders, and #/issues lands there.
  async issues(_, el) {
    if (!el) { location.replace("#/work"); return; }
    const iss = await api("/api/issues");
    const next = { open: "triaged", triaged: "in_work", in_work: "done" };
    const card = (i) => `<li><b>${esc(i.title)}</b><div class="meta">${link(i.id)}${i.assetId ? ` · ${link(i.assetId)}` : ""}${i.projectId ? ` · <a href="#/project/${encodeURIComponent(i.projectId)}">${esc(i.projectId)}</a>` : ""}${i.procedureId ? ` · <a href="#/procedure/${encodeURIComponent(i.procedureId)}">step ${esc(i.step)}</a>` : ""} · ${esc(i.raisedBy)} · ${time(i.at)}</div>${next[i.state] ? `<div class="btns"><button class="btn" data-move="${esc(i.id)}" data-to="${next[i.state]}">Move to ${esc(next[i.state].replace("_", " "))}</button></div>` : ""}</li>`;
    el.innerHTML = `<h2 class="sect">Issues · what stopped the work</h2>
      <div class="grid board">${[["open", "Open"], ["triaged", "Triaged"], ["in_work", "In work"], ["done", "Done"]].map(([k, label]) => { const xs = iss.filter((i) => i.state === k); return `<section class="panel" aria-label="${label}"><h2>${label} · ${xs.length}</h2><ul class="list">${xs.map(card).join("") || `<li class="empty">None.</li>`}</ul></section>`; }).join("")}</div>`;
    el.querySelectorAll("[data-move]").forEach((b) => b.addEventListener("click", async () => {
      try { await api("/api/actions/update_issue", { method: "POST", body: { params: { issueId: b.dataset.move, patch: { state: b.dataset.to } } } }); toast(`${b.dataset.move} moved to ${b.dataset.to.replace("_", " ")}.`); views.issues(null, el); } catch (e) { toast(e.message); }
    }));
  },

  async projects() {
    const ps = await api("/api/projects");
    view.innerHTML = `<h2>projects and contracts</h2><h1>Projects</h1>${ps.map((p) => `<section class="panel"><div class="row"><a href="#/project/${encodeURIComponent(p.id)}"><b>${esc(p.title)}</b></a>${p.status.quiet ? pill(`quiet ${p.status.daysSinceReport} days`, "medium") : pill("reporting", "low")}</div>
      <p class="meta">${esc(p.id)} · ${esc(p.kind)} · ends ${esc(p.end)} · ${esc(p.status.milestones.claimed)} of ${esc(p.status.milestones.total)} milestones claimed, ${esc(p.status.milestones.confirmed)} confirmed · ${esc(p.status.openIssues)} open issue(s)</p></section>`).join("") || `<p class="empty">No projects are visible to you.</p>`}`;
  },

  async project(id) {
    const enc = encodeURIComponent;
    const [d, ind, snaps] = await Promise.all([api(`/api/projects/${enc(id)}`), api(`/api/projects/${enc(id)}/indicators`).catch(() => null), api(`/api/projects/${enc(id)}/snapshots`).catch(() => [])]);
    const p = d.project, st = d.status;
    const canConfirm = ["supervisor", "engineer", "manager"].includes(state.me.clearance);
    view.innerHTML = `<h2>project</h2><h1>${esc(p.title)}</h1><p><button class="btn" data-canvas="${esc(p.id)}">Open on canvas</button></p><p class="sub">${esc(p.contractorEmployer || "")} · ${esc(p.start)} to ${esc(p.end)} · last contractor report ${st.lastReportAt ? `${esc(st.daysSinceReport)} days ago` : "never"}${st.quiet ? ` ${pill("quiet", "medium")}` : ""}</p>
      ${ind ? indicatorCards(ind) : ""}
      <div class="grid console">
        <section class="panel" aria-label="Milestones"><h2>Milestones</h2><div class="tscroll"><table><thead><tr><th>Milestone</th><th>Due</th><th>State</th><th></th></tr></thead><tbody>${p.milestones.map((m) => `<tr><td>${esc(m.id)} ${esc(m.title)}</td><td>${esc(m.due)}${st.overdue.includes(m.id) ? ` ${pill("overdue", "high")}` : ""}</td><td>${m.confirmedAt ? pill("confirmed", "done") : m.claimedAt ? pill("claimed", "proposed") : pill("open")}</td><td>${m.claimedAt && !m.confirmedAt && canConfirm ? `<button class="btn decide" data-confirm="${esc(m.id)}">Confirm</button>` : ""}</td></tr>`).join("")}</tbody></table></div>
          <p class="meta">A claim is what the contractor said in the group. A milestone is done when a supervisor confirms it.</p></section>
        <div class="grid">
          <section class="panel" aria-label="Claims"><h2>Claims from the group · ${d.claims.length}</h2><ul class="list">${d.claims.slice().reverse().map((c) => `<li><div class="row"><b>${esc(c.milestoneId || "general")}</b>${c.confirmed ? pill("confirmed", "done") : pill("claim")}</div><div>${esc(c.text)}</div><div class="meta">${esc(c.by)} · ${time(c.at)}${c.evidence.length ? ` · ${c.evidence.map(esc).join(", ")}` : ""}</div></li>`).join("") || `<li class="empty">No claims yet.</li>`}</ul></section>
          <section class="panel" aria-label="Issues"><h2>Issues · ${d.issues.length}</h2><ul class="list">${d.issues.map((i) => `<li><div class="row"><b>${esc(i.title)}</b>${pill(i.state)}</div><div class="meta">${link(i.id)}</div></li>`).join("") || `<li class="empty">None.</li>`}</ul>${d.channel ? `<div class="btns"><a class="btn" href="#/chat/${encodeURIComponent(d.channel.id)}">Open the group chat</a></div>` : ""}</section>
          <section class="panel" aria-label="Corrections"><h2>Corrections · ${(d.corrections || []).length}</h2>${correctionsHtml(d.corrections || [])}</section>
          <section class="panel" aria-label="Snapshots"><h2>Snapshots · ${snaps.length}</h2><ul class="list">${snaps.map((s) => `<li><div class="row"><b>${time(s.at)}</b><span class="meta">${esc(s.model || "no model")} · ${esc(s.minClearance)}</span></div><div class="snap">${AREAS.map(([k, name]) => `${esc(name)} <span class="sw ${esc(s.areas[k]?.status || "none")}">${esc(STATUS_WORD[s.areas[k]?.status] || "No data")}</span>`).join(" · ")}</div><div class="meta">${s.changed.length ? `Changed: ${s.changed.map((c) => `${esc((AREAS.find(([k]) => k === c.area) || [0, c.area])[1])} ${esc(c.from)} → ${esc(c.to)}`).join(", ")}` : "No change"}</div></li>`).join("") || `<li class="empty">None yet. Ask the Site Agent about this project.</li>`}</ul></section>
        </div>
      </div>`;
    view.querySelectorAll("[data-confirm]").forEach((b) => b.addEventListener("click", async () => {
      try { await api("/api/actions/confirm_milestone", { method: "POST", body: { params: { projectId: p.id, milestoneId: b.dataset.confirm } } }); toast(`${b.dataset.confirm} confirmed.`); views.project(id); } catch (e) { toast(e.message); }
    }));
  },

  async procedures() {
    const ps = await api("/api/procedures");
    view.innerHTML = `<h2>digitised SOPs</h2><h1>Procedures</h1><section class="panel"><div class="tscroll"><table><thead><tr><th>Procedure</th><th>Version</th><th>State</th><th>Steps</th><th>Source</th><th>Review by</th></tr></thead><tbody>${ps.map((p) => `<tr><td><a href="#/procedure/${encodeURIComponent(p.id)}">${esc(p.title)}</a></td><td>${p.version == null ? "candidate" : `v${esc(p.version)}`}</td><td>${pill(p.state, p.state === "released" ? "done" : p.state === "draft" ? "proposed" : "noted")}</td><td>${esc(p.steps)}</td><td>${p.source === "teach-it-once" ? "taught on site" : ""}${p.sourceRef ? `${esc(p.sourceRef.system)} rev ${esc(p.sourceRef.revision)}` : ""}${p.sourceBehind ? ` ${pill("source copy behind", "medium")}` : ""}</td><td>${p.stale_after && p.state === "released" ? `${esc(p.stale_after.slice(0, 10))}${p.stale ? ` ${pill("review due", "high")}` : ""}` : "—"}</td></tr>`).join("")}</tbody></table></div></section>`;
  },

  async procedure(id) {
    let d;
    try { d = await api(`/api/procedures/${encodeURIComponent(id)}`); } catch { view.innerHTML = `<h2>procedure</h2><p class="meta" role="status">${esc(NOT_OPEN)}</p>`; return; } // hidden or missing read the same
    const p = d.procedure, perf = d.perf;
    const canEdit = state.me.clearance === "engineer" && p.state === "released";
    const canRelease = state.me.clearance === "manager" && p.state === "draft";
    const row = (s) => {
      const f = perf && perf.steps.find((x) => x.step === s.step);
      const notes = d.notes.filter((x) => x.step === s.step), issues = d.issues.filter((x) => x.step === s.step);
      return `<tr><td>${esc(s.step)}</td><td>${canEdit ? `<div class="meta">Now: ${esc(s.text)}</div><textarea rows="2" data-step="${esc(s.step)}" aria-label="Step ${esc(s.step)}, new text">${esc(s.text)}</textarea>` : esc(s.text)}${s.requires.permit ? ` ${pill("permit", "medium")}` : ""}${s.classStep != null ? ` ${pill("class safety step", "low")}` : ""}${s.requires.reading ? ` ${pill(s.requires.reading.measure, "low")}` : ""}
        ${notes.length ? `<details><summary class="meta">${notes.length} field note(s)</summary><ul class="list">${notes.map((x) => `<li>${esc(x.text)} <span class="meta">${link(x.id)}</span>${x.stale ? ` ${pill("review due", "medium")}` : ""}</li>`).join("")}</ul></details>` : ""}</td>
        <td>${esc(s.expectedMinutes)} min</td>${perf ? `<td>${f && f.median != null ? `${num(f.median)} min${f.ratio >= 1.5 ? ` ${pill(`${f.ratio}x`, "high")}` : ""}` : "—"}</td>` : ""}<td>${notes.length} / ${issues.length}</td></tr>`;
    };
    view.innerHTML = `<h2>procedure</h2><h1>${esc(p.title)} ${esc(procSuffix(p))}</h1>
      <p class="sub">${pill(p.state, p.state === "released" ? "done" : "proposed")} · from ${d.document ? link(d.document.id, d.document.title) : esc(procFrom(p, null))}${d.document && d.document.sourceBehind ? ` ${pill("SharePoint copy behind", "medium")}` : ""} · versions: ${d.versions.map((v) => `<a href="#/procedure/${encodeURIComponent(v.id)}">${esc(versionLabel(v))}</a> ${esc(v.state)}`).join(" · ")}${p.stale_after && p.state === "released" ? ` · review by ${esc(p.stale_after.slice(0, 10))}${p.stale ? ` ${pill("review due", "high")}` : ""}` : ""}</p>
      ${taughtHtml(p, (mid) => `/api/media/${encodeURIComponent(mid)}/raw?as=${encodeURIComponent(state.user)}`, esc)}
      <section class="panel"><div class="tscroll"><table><thead><tr><th>#</th><th>Step</th><th>Expected</th>${perf ? "<th>Median</th>" : ""}<th>Notes / issues</th></tr></thead><tbody>${p.steps.map(row).join("")}</tbody></table></div>
        ${canEdit ? `<label class="field">Reason for the new version<textarea id="reason" rows="2"></textarea></label><div class="btns"><button class="btn primary" id="propose">Propose the next version</button></div>` : ""}
        ${canRelease ? `<p class="meta">Proposed by ${esc(p.proposedBy)}: ${esc(p.reason)}</p><div class="btns"><button class="btn primary" id="release">Release v${esc(p.version)}</button></div>` : ""}</section>`;
    $("#propose")?.addEventListener("click", async () => {
      const reason = $("#reason").value.trim();
      if (!reason) return toast("Give a reason for the new version.");
      const steps = p.steps.map((s) => ({ text: view.querySelector(`[data-step="${s.step}"]`).value }));
      try { const r = await api("/api/actions/propose_procedure_version", { method: "POST", body: { params: { procedureId: p.id, steps, reason } } }); toast("Draft proposed. The works manager releases it."); location.hash = `#/procedure/${encodeURIComponent(r.decision.objects[0])}`; } catch (e) { toast(e.message); }
    });
    $("#tverify")?.addEventListener("click", async (e) => { e.currentTarget.disabled = true; try { await api("/api/actions/verify_taught_procedure", { method: "POST", body: { params: { procedureId: p.id } } }); toast("Verified. It now serves this asset only; the class procedure is unchanged."); views.procedure(id); } catch (err) { toast(err.message); e.currentTarget.disabled = false; } });
    $("#release")?.addEventListener("click", async () => { try { await api("/api/actions/release_procedure", { method: "POST", body: { params: { procedureId: p.id } } }); toast("Released. The SharePoint copy is flagged as behind."); views.procedure(id); } catch (e) { toast(e.message); } });
  },

  async mywork() {
    const me = state.me;
    const [perf, notes, tells, drafts, wos] = await Promise.all([api(`/api/performance/person/${encodeURIComponent(me.id)}`), api("/api/objects?type=KnowledgeNote"), api("/api/me/notifications").catch(() => []), api("/api/objects?type=Draft").catch(() => []), api("/api/objects?type=WorkOrder").catch(() => [])]);
    // the Debriefs on my closed jobs, to answer (Phase E ruling 8)
    const myWos = new Set(wos.filter((w) => w.assigneeId === me.id).map((w) => w.id)), debriefs = drafts.filter((d) => d.kind === "debrief" && d.state === "draft" && myWos.has(d.aboutId));
    const crew = ["supervisor", "engineer", "manager"].includes(me.clearance) ? await api("/api/performance/crew").catch(() => null) : null;
    const mine = notes.filter((n) => n.authorId === me.id);
    const pct = (x) => (x == null ? "—" : `${Math.round(x * 100)}%`);
    const bar = (s) => `<div class="bar" role="img" aria-label="Median ${esc(s.median)} minutes against ${esc(s.expected)} expected"><span class="${s.ratio >= 1.5 ? "long" : ""}" style="width:${Math.min(100, Math.round((Number(s.ratio) || 0) * 50))}%"></span></div>`;
    const done = perf.steps.filter((s) => s.median != null);
    view.innerHTML = `<h2>my work</h2><h1>My work</h1><p class="sub">Your own numbers, for you first. Your supervisor and the engineers see them too. Nobody sees a ranking.</p>
      <div class="grid console">
        <section class="panel" aria-label="Time per step"><h2>Time per step against the procedure · ${esc(perf.executions)} job(s)</h2>
          ${done.length ? `<div class="tscroll"><table><thead><tr><th>Step</th><th>Median</th><th>Expected</th><th><span class="sr">Against expected</span></th></tr></thead><tbody>${done.map((s) => `<tr><td><a href="#/procedure/${encodeURIComponent(s.procedureId)}">${esc(s.step)}. ${esc(s.text)}</a></td><td>${num(s.median)} min</td><td>${esc(s.expected)} min</td><td style="min-width:90px">${bar(s)}</td></tr>`).join("")}</tbody></table></div><p class="meta">The line marks the expected time.</p>` : `<p class="empty">No finished jobs on record yet.</p>`}</section>
        <div class="grid">
          <section class="panel" aria-label="Summary"><h2>Summary</h2><dl class="kv"><dt>Jobs</dt><dd>${esc(perf.executions)}</dd><dt>First time right</dt><dd>${pct(perf.firstTimeRight)}</dd><dt>Issues raised</dt><dd>${esc(perf.issuesRaised)}</dd><dt>Field notes</dt><dd>${esc(perf.notesContributed)}</dd></dl>
            <label class="consent"><input type="checkbox" id="consent" ${me.autoSubmit ? "checked" : ""}> Let the Scribe submit my job cards without asking</label></section>
          <section class="panel" aria-label="Notifications"><h2>Notifications · ${tells.length}</h2>${notificationsHtml(tells, esc)}</section>
          ${debriefs.length ? `<section class="panel" aria-label="Debriefs to answer"><h2>Debriefs to answer · ${debriefs.length}</h2>${debriefs.map((d) => `<form data-debrief="${esc(d.id)}"><p><b>${esc(d.title)}</b> <span class="meta">${link(d.aboutId)}</span></p>${String(d.body).split("\n").map((q) => `<label class="field">${esc(q)}<textarea rows="2" maxlength="2000"></textarea></label>`).join("")}<div class="btns"><button class="btn primary" type="submit">Send answers</button></div></form>`).join("")}<p class="meta">Each answer becomes a note for an engineer to verify before anyone else sees it.</p></section>` : ""}
          <section class="panel" aria-label="My field notes"><h2>My field notes · ${mine.length}</h2><ul class="list">${mine.map((n) => `<li>${esc(n.text)}<div class="meta">${link(n.id)} ${n.verified ? pill("verified", "done") : pill("unverified", "medium")}</div></li>`).join("") || `<li class="empty">None yet. Finish a job by chat and answer the last question.</li>`}</ul></section>
          ${crew ? `<section class="panel" aria-label="Crew rollup"><h2>Crew, by procedure</h2><div class="tscroll"><table><thead><tr><th>Procedure</th><th>Jobs</th><th>First time right</th><th>Long steps</th></tr></thead><tbody>${crew.procedures.map((c) => `<tr><td>${esc(c.title)} v${esc(c.version)}</td><td>${esc(c.executions)}</td><td>${pct(c.firstTimeRight)}</td><td>${c.longSteps.map((s) => `step ${esc(s.step)} (${esc(s.ratio)}x)`).join(", ") || "—"}</td></tr>`).join("")}</tbody></table></div></section>` : ""}
        </div>
      </div>`;
    view.querySelectorAll("[data-debrief]").forEach((f) => f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const answers = [...f.querySelectorAll("textarea")].map((t) => t.value.trim());
      try { const r = await api("/api/actions/answer_debrief", { method: "POST", body: { params: { documentId: f.dataset.debrief, answers } } }); toast(`Sent: ${r.decision.objects.length - 1} note(s) for an engineer to verify.`); views.mywork(); } catch (err) { toast(err.message); }
    }));
    $("#consent").addEventListener("change", async (e) => {
      try { await api("/api/me/consent", { method: "PUT", body: { autoSubmit: e.target.checked } }); state.me.autoSubmit = e.target.checked; toast(e.target.checked ? "The Scribe will submit your job cards." : "The Scribe will ask before submitting."); } catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
    });
  },

  // ---------- Agent Studio (agents design §6): describe, screen, read back, replay, start in shadow ----------
  async studio() {
    const [sugs, docs] = await Promise.all([api("/api/suggestions"), api("/api/intakes").catch(() => [])]);
    const ev = (id) => (/^DRV-/.test(id) ? `<span class="mono">${esc(id)}</span>` : link(id));
    view.innerHTML = `<h2>agents people build</h2><h1>Agent Studio</h1>
      <p class="sub">Describe something you do by hand. The studio says whether it is a rule, an agent or a person's job, builds a statement only from what IT lets your role use, replays it on your last 14 days, and starts it in shadow, where it changes nothing until someone else promotes it.</p>
      ${state.llm ? "" : `<p class="meta" id="claude-off">Claude is off: the keyword planner builds a document digester, a watch, a weekly report, a chaser or a supplier tidy-up.</p>`}
      <section class="panel" id="suggested"><h2>Suggested for you</h2><p class="meta">Only you see these. Each comes from your own work in the last 30 days; nothing you view or search is recorded.</p>
        <ul class="list">${sugs.map((s) => `<li data-sug="${esc(s.id)}"><b>${esc(s.title)}</b><div class="meta">${esc(s.basis)}${s.savedMinPerWeek ? ` About ${esc(s.savedMinPerWeek)} min a week.` : ""}</div>
          <details><summary class="meta">Evidence (${s.evidence.length})</summary><p class="meta">${s.evidence.slice(0, 40).map(ev).join(" · ")}</p></details>
          ${s.proposal?.steps ? `<details><summary class="meta">The ${s.proposal.steps.length} steps you would propose</summary><ol class="steps">${s.proposal.steps.map((st) => `<li>${esc(st.text)}${st.requires?.permit ? ` ${pill(st.requires.isolation ? "permit and isolation" : "permit", "medium")}` : ""}${st.requires?.reading ? ` ${pill(st.requires.reading.measure, "low")}` : ""}${st.hazard ? ` <span class="meta">Hazard: ${esc(st.hazard)}</span>` : ""}</li>`).join("")}</ol></details>` : ""}
          <div class="btns"><button class="btn primary" data-accept-sug="${esc(s.id)}">${s.proposal?.action === "propose_agent_release" ? "Propose this change to the agent" : s.proposal ? "Propose it as the next version" : s.statement ? "Accept: open in the studio" : "Accept"}</button><input aria-label="Reason (optional)" placeholder="Reason (optional)" data-dismiss-reason="${esc(s.id)}"><button class="btn" data-dismiss-sug="${esc(s.id)}">Dismiss</button></div></li>`).join("") || `<li class="empty">Nothing to suggest yet.</li>`}</ul></section>
      <section class="panel" id="studio" style="margin-top:14px">
        <h2>1 · Describe it</h2>
        <label class="field">What do you do by hand?<textarea id="st-text" rows="3" maxlength="2000" placeholder="When a supplier invoice comes into the accounts inbox, read it, check it against the PO and file it in the right supplier folder."></textarea></label>
        <div class="btns"><label class="meta">Example document <select id="st-doc"><option value="">none</option>${docs.map((d) => `<option value="${esc(d.id)}">${esc(d.name)} · ${esc(d.verdict)}</option>`).join("")}</select></label><button class="btn primary" id="st-plan">Plan it</button></div>
        <div id="st-screen"></div><div id="st-read"></div><div id="st-replay"></div><div id="st-start"></div>
      </section>`;
    let cur = null, replayed = null;
    const studio = $("#studio");
    const locked = (s) => /once IT signs it off/.test(s);
    const showRead = () => {
      if (!cur || !cur.spec) return ($("#st-read").innerHTML = "");
      $("#st-read").innerHTML = `<h2>3 · Read back</h2><p class="meta">Edit a sentence in place and apply it: a schedule, a level, the approver, the escalation or what happens on silence. The checks decide.</p>
        <ol class="list">${cur.sentences.map((s, i) => `<li><input class="mono" style="width:100%" data-sentence="${i}" value="${esc(s)}" aria-label="Sentence ${i + 1}">${locked(s) ? ` ${pill("needs IT approval", "medium")}` : ""}</li>`).join("")}</ol>
        ${cur.problems.length ? `<ul class="list">${cur.problems.map((p) => `<li style="color:var(--amber)">${esc(p)}</li>`).join("")}</ul>` : ""}
        <div class="btns"><button class="btn" id="st-apply">Apply edits</button></div>`;
      const ex = $("#st-doc").value && docs.find((d) => d.id === $("#st-doc").value);
      $("#st-replay").innerHTML = `<h2>4 · Replay</h2>${ex ? `<p class="meta">Your example ${esc(ex.name)}: ${esc(ex.verdict)}${ex.issues.length ? ` (${esc(ex.issues.join(", "))})` : ""}.</p>` : ""}
        ${cur.spec.template === "digester" ? `<div class="btns"><button class="btn" id="st-replay-go" ${cur.problems.length ? "disabled" : ""}>Replay my last 14 days</button></div><div id="st-replay-out"></div>` : `<p class="meta">This kind of agent builds its record in shadow.</p>`}`;
      $("#st-start").innerHTML = `<h2>5 · Start in shadow</h2><p class="meta">In shadow it records what it would do and changes nothing. ${cur.spec.approver ? "Its approver promotes it once its record and IT's sign-off allow." : ""}</p>
        <div class="btns"><button class="btn primary" id="st-go" ${cur.problems.length ? "disabled" : ""}>Start in shadow</button></div>`;
    };
    const showPlan = (r) => {
      const v = r.screen.verdict;
      $("#st-screen").innerHTML = `<h2>2 · Rule, agent or person</h2><p>${pill(v, v === "person" ? "high" : v === "agent" ? "agent" : "low")} ${esc(r.screen.reason)}</p>
        ${r.screen.questions.length ? `<p class="meta">${esc(r.screen.questions[0].text)}</p><div class="btns"><button class="btn" data-judgement="yes">It takes judgement</button><button class="btn" data-judgement="no">Same check every time</button></div>` : ""}
        ${r.plan.template ? `<p class="meta">Template: ${esc(r.plan.template)} · ${esc(r.plan.spec.name)}</p>` : `<p class="meta">${esc(r.plan.reason)}</p>`}`;
      cur = r.plan.spec ? { spec: r.plan.spec, sentences: r.sentences, problems: r.problems } : null;
      replayed = null;
      showRead();
    };
    const plan = async (answers) => {
      const text = $("#st-text").value.trim();
      if (!text) return toast("Describe what you do first.");
      try { showPlan(await api("/api/studio/plan", { method: "POST", body: { text, answers } })); } catch (e) { toast(e.message); }
    };
    $("#st-plan").addEventListener("click", () => plan());
    studio.addEventListener("click", async (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.judgement) return plan({ judgement: b.dataset.judgement });
      if (b.id === "st-apply") {
        try {
          const r = await api("/api/studio/sentences", { method: "POST", body: { spec: cur.spec, sentences: [...studio.querySelectorAll("[data-sentence]")].map((i) => i.value) } });
          // a refused edit leaves the statement as it was, and says why
          cur = { spec: r.spec, sentences: r.sentences, problems: r.problems.length ? cur.problems : [] };
          showRead();
          if (r.problems.length) $("#st-read").insertAdjacentHTML("beforeend", `<ul class="list">${r.problems.map((p) => `<li style="color:var(--amber)">Not changed: ${esc(p)}</li>`).join("")}</ul>`);
          toast(r.problems.length ? `Not changed: ${r.problems[0]}` : "Statement updated.");
        } catch (err) { toast(err.message); }
      }
      if (b.id === "st-replay-go") {
        b.disabled = true;
        try {
          replayed = await api("/api/studio/replay", { method: "POST", body: { spec: cur.spec } });
          $("#st-replay-out").innerHTML = `<p><b>${replayed.agreed} of ${replayed.cases}</b> agree with what you did · ${replayed.unsure} unsure · ${replayed.caught} caught (duplicates and bank changes) · ${replayed.differed} differ</p>
            <div class="tscroll"><table class="cells"><thead><tr><th>Document</th><th>Outcome</th><th>It would</th><th>You did</th><th>Why</th></tr></thead><tbody>${replayed.examples.map((x) => `<tr class="${x.outcome === "unsure" ? "amb" : ""}"><td class="mono">${esc(x.name)}</td><td>${pill(x.outcome, x.outcome === "agreed" ? "done" : x.outcome === "caught" ? "agent" : "medium")}</td><td class="meta">${esc(x.path || x.verdict)}</td><td class="meta">${esc(x.personPath || "not filed")}</td><td class="meta">${esc(x.reason || "")}</td></tr>`).join("")}</tbody></table></div>`;
        } catch (err) { toast(err.message); } finally { b.disabled = false; }
      }
      if (b.id === "st-go") {
        b.disabled = true;
        try { await api("/api/actions/create_studio_agent", { method: "POST", body: { params: { spec: cur.spec } } }); toast(`${cur.spec.name} started in shadow.`); location.hash = "#/agents"; } catch (err) { toast(err.message); b.disabled = false; }
      }
    });
    $("#suggested").addEventListener("click", async (e) => {
      const b = e.target.closest("[data-accept-sug],[data-dismiss-sug]");
      if (!b) return;
      const id = b.dataset.acceptSug || b.dataset.dismissSug, s = sugs.find((x) => x.id === id);
      b.disabled = true; // a double click proposes once
      try {
        if (b.dataset.dismissSug) {
          const reason = $("#suggested").querySelector(`[data-dismiss-reason="${CSS.escape(id)}"]`).value.trim();
          await api("/api/actions/dismiss_suggestion", { method: "POST", body: { params: { suggestionId: id, ...(reason ? { reason } : {}) } } });
          toast("Dismissed. It will not come back for 30 days.");
          return views.studio();
        }
        // a CMMS SOP to review (plan A2, ruling 13): accepting it is the person's own proposal of the next version; a retry
        // after a failed accept only accepts
        const call = acceptCall(s);
        if (call?.error) return toast(call.error);
        const made = call && (proposed[id] ||= await api(`/api/actions/${call.action}`, { method: "POST", body: { params: call.params } }));
        await api("/api/actions/accept_suggestion", { method: "POST", body: { params: { suggestionId: id } } });
        if (made && call.action === "propose_agent_release") { toast("Draft proposed. The works manager releases it."); location.hash = "#/agents"; return; }
        if (made) { toast("Draft proposed. The works manager releases it."); location.hash = `#/procedure/${encodeURIComponent(made.decision.objects[0])}`; return; }
        $("#suggested").querySelector(`[data-sug="${CSS.escape(id)}"]`).remove();
        if (!s.statement) return toast("Noted.");
        const r = await api("/api/studio/sentences", { method: "POST", body: { spec: s.statement, sentences: [] } });
        $("#st-text").value = s.title;
        showPlan({ screen: { verdict: "agent", reason: "From your suggestion.", questions: [] }, plan: { template: r.spec.template, spec: r.spec }, sentences: r.sentences, problems: r.problems });
        studio.scrollIntoView({ behavior: "smooth" });
      } catch (err) { toast(err.message); } finally { b.disabled = false; }
    });
  },

  // ---------- IT's connector catalogue (agents design §7) ----------
  async catalogue() {
    const cat = await api("/api/catalogue"), lvls = ["read", "draft", "notify", "propose", "act"];
    view.innerHTML = `<h2>what agents may touch</h2><h1>IT catalogue</h1>
      <p class="sub">${cat.canEdit ? "You are an IT administrator: you set which roles may use each connector, the most an agent may do with it, and sign lines off for a role." : "Read only: IT administrators change the catalogue."} A studio agent never does more than its builder's role allows here.</p>
      ${cat.connectors.map((c) => `<section class="panel" style="margin-bottom:12px"><h2>${esc(c.kind)}</h2><div class="tscroll"><table><thead><tr><th>Operation</th><th>Action</th><th>Roles</th><th>Most an agent may do</th><th>IT sign-off</th></tr></thead><tbody>
        ${c.lines.map((l) => `<tr><td class="mono">${esc(l.op)}</td><td class="mono">${esc(l.action || "—")}</td>
          <td>${cat.canEdit ? `<input class="mono" data-roles="${esc(c.kind)}|${esc(l.op)}" value="${esc(l.roles.join(", "))}" aria-label="Roles for ${esc(c.kind)} ${esc(l.op)}">` : esc(l.roles.join(", "))}</td>
          <td>${cat.canEdit ? `<select data-max="${esc(c.kind)}|${esc(l.op)}">${lvls.map((x) => `<option ${x === l.maxLevel ? "selected" : ""}>${x}</option>`).join("")}</select>` : esc(l.maxLevel)}</td>
          <td>${l.itSignOff ? l.roles.filter((r) => r !== "*").map((r) => (l.signedOff || {})[r] ? `<div class="meta">${esc(r)}: signed off by ${esc(l.signedOff[r].by)} ${time(l.signedOff[r].at)}</div>` : cat.canEdit ? `<button class="btn" data-signoff="${esc(c.kind)}|${esc(l.op)}|${esc(r)}">Sign off for ${esc(r)}</button>` : `<div class="meta">${esc(r)}: ${pill("needs IT approval", "medium")}</div>`).join("") : `<span class="meta">not needed</span>`}</td></tr>`).join("")}
      </tbody></table></div>${cat.canEdit ? `<div class="btns"><button class="btn" data-save-con="${esc(c.kind)}">Save ${esc(c.kind)}</button></div>` : ""}</section>`).join("")}`;
    view.querySelectorAll("[data-signoff]").forEach((b) => b.addEventListener("click", async () => {
      const [kind, op, role] = b.dataset.signoff.split("|");
      try { await api("/api/actions/sign_off_catalogue_line", { method: "POST", body: { params: { kind, op, role } } }); toast(`${kind} ${op} signed off for ${role}.`); views.catalogue(); } catch (e) { toast(e.message); }
    }));
    view.querySelectorAll("[data-save-con]").forEach((b) => b.addEventListener("click", async () => {
      const kind = b.dataset.saveCon, con = cat.connectors.find((c) => c.kind === kind);
      try {
        for (const l of con.lines) {
          const roles = view.querySelector(`[data-roles="${CSS.escape(`${kind}|${l.op}`)}"]`).value.split(",").map((x) => x.trim()).filter(Boolean);
          const maxLevel = view.querySelector(`[data-max="${CSS.escape(`${kind}|${l.op}`)}"]`).value;
          if (roles.join() !== l.roles.join() || maxLevel !== l.maxLevel) await api("/api/actions/set_catalogue_line", { method: "POST", body: { params: { kind, op: l.op, patch: { roles, maxLevel } } } });
        }
        toast(`${kind} saved.`);
        views.catalogue();
      } catch (e) { toast(e.message); }
    }));
  },

  // ---------- Documents: the page beside its graded cells (agents design §8) ----------
  async intakes(id) {
    if (!id) {
      const ds = await api("/api/intakes");
      view.innerHTML = `<h2>documents the digester read</h2><h1>Documents</h1><p class="sub">Only the agent's builder and its approver see these. Unsure fields are reviewed beside the document.</p>
        <section class="panel"><div class="tscroll"><table><thead><tr><th>Document</th><th>Supplier</th><th>Total</th><th>Verdict</th><th>Issues</th><th>Received</th></tr></thead><tbody>${ds.map((d) => `<tr><td><a href="#/intakes/${encodeURIComponent(d.id)}"><b>${esc(d.name)}</b></a></td><td>${esc(d.supplier || "unreadable")}</td><td class="val">${d.total == null ? "?" : num(d.total)}</td><td>${pill(d.verdict, d.verdict === "file" ? "done" : d.verdict === "person" ? "high" : "medium")} <span class="meta">${esc(d.state)}</span></td><td class="meta">${esc(d.issues.join(", "))}</td><td class="meta">${time(d.receivedAt)}</td></tr>`).join("") || `<tr><td colspan="6" class="empty">No documents yet.</td></tr>`}</tbody></table></div></section>`;
      return;
    }
    const d = await api(`/api/intakes/${encodeURIComponent(id)}`), open = d.state === "digested";
    const order = { AMBIGUOUS: 0, INFERRED: 1, EXTRACTED: 2 };
    // lines and bank details read as they do on the document, not as JSON
    const val = (v) => (v == null ? "" : typeof v === "string" ? v : Array.isArray(v) ? v.map((l) => `${l.qty} × ${l.desc} @ ${l.price}`).join("; ") : v.account ? `${v.account} / ${v.branch}` : JSON.stringify(v));
    const page = d.preview.textLayer ? esc(d.preview.textLayer).replace(/\?+(\.\?+)?/g, (m) => `<mark>${m}</mark>`) : `<span class="meta">No text layer: this image could not be read${state.llm ? "" : " while Claude is off"}.</span>`;
    view.innerHTML = `<div id="intake"><div class="row"><div><h2>${esc(d.id)} · ${esc(d.state)}</h2><h1>${esc(d.preview.name)}</h1></div><div class="btns"><a class="btn" href="#/intakes">All documents</a></div></div>
      <p class="sub">${pill(d.verdict, d.verdict === "file" ? "done" : d.verdict === "person" ? "high" : "medium")} ${d.match.issues.map((i) => esc(i.detail)).join(" · ") || "Matches its PO and goods receipt."} ${d.verdict === "file" ? `Files to <span class="mono">${esc(d.destination.path)}</span>.` : ""}</p>
      <div class="grid console intake-grid"><section class="panel"><h2>The document · ${esc(d.preview.quality || "")}</h2><pre class="docpage">${page}</pre></section>
      <section class="panel"><h2>Fields</h2><div class="tscroll"><table class="cells"><thead><tr><th>Field</th><th>Grade</th><th>Value</th><th>Reasoning</th><th></th></tr></thead><tbody>
        ${[...d.cells].sort((a, b) => order[a.grade] - order[b.grade]).map((c) => `<tr class="${c.grade === "AMBIGUOUS" ? "amb" : c.grade === "INFERRED" ? "inf" : ""}"><td class="mono">${esc(c.key)}</td><td>${pill(c.grade, c.grade === "AMBIGUOUS" ? "medium" : c.grade === "INFERRED" ? "agent" : "low")}</td><td class="mono cv">${esc(val(c.value)).slice(0, 120)}</td><td class="why meta">${esc(c.reasoning)}</td>
          <td>${c.reviewed ? `<span class="meta">${esc(c.reviewed.by)} ${time(c.reviewed.at)}</span>` : open && c.grade !== "EXTRACTED" ? `<div class="btns"><button class="btn" data-ok="${esc(c.key)}">Accept</button><button class="btn" data-fix="${esc(c.key)}">Correct</button></div>` : ""}</td></tr>`).join("")}
      </tbody></table></div></section></div></div>`;
    const review = async (mark) => { try { await api("/api/actions/review_intake_cells", { method: "POST", body: { params: { intakeId: id, marks: [mark] } } }); views.intakes(id); } catch (e) { toast(e.message); } };
    $("#intake").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.ok) return review({ key: b.dataset.ok, verdict: "accept" });
      if (b.dataset.save) { const raw = b.closest("td").querySelector("input").value; let v = raw; try { v = JSON.parse(raw); } catch {} return review({ key: b.dataset.save, verdict: "correct", value: v }); }
      if (b.dataset.fix) {
        const c = d.cells.find((x) => x.key === b.dataset.fix), td = b.closest("tr").querySelector(".cv");
        td.innerHTML = `<input aria-label="Corrected value for ${esc(c.key)}" value="${esc(val(c.value))}"><button class="btn primary" style="margin-top:4px" data-save="${esc(c.key)}">Save</button>`;
        td.querySelector("input").focus();
      }
    });
  },

  async audit() {
    const a = await api("/api/audit");
    view.innerHTML = `<h2>every action, chained</h2><h1>Audit log</h1><p class="sub">Hash chain ${a.verified ? pill("verified", "done") : pill("broken", "gap")}</p>
      <section class="panel"><div class="tscroll"><table><thead><tr><th>#</th><th>Actor</th><th>Action</th><th>Outcome</th><th>Ref</th><th>Hash</th></tr></thead><tbody>${a.entries.map((e) => `<tr><td class="val">${e.seq}</td><td>${esc(e.actor)} <span class="meta">${esc(e.actorKind || "")}</span></td><td class="mono">${esc(e.action)}</td><td>${pill(e.outcome || "done")}${e.reason ? `<div class="meta">${esc(e.reason)}</div>` : ""}</td><td>${e.ref ? link(e.ref) : ""}</td><td class="meta">${esc(e.hash)}</td></tr>`).join("")}</tbody></table></div></section>`;
  }
};

// ---------- router, shell, live events ----------
// The seven menu items. A section's tabs are the pages it groups; every older route still works and lights its section.
const SECTIONS = [
  { nav: "ask", tabs: [], also: ["ask", "chat"] },
  { nav: "console", tabs: [["overview", "Overview"], ["console", "Works console"]], also: [] },
  { nav: "plant", tabs: [["plant", "Plant"], ["map", "Site"], ["region", "Region"], ["assets", "Assets"]], also: ["plantmodels", "asset", "board"] },
  { nav: "work", tabs: [["mywork", "Mine"], ["work", "Work orders and issues"], ["proposals", "Approvals"], ["procedures", "Procedures"]], also: ["issues", "procedure"] },
  { nav: "projects", tabs: [], also: ["projects", "project"] },
  { nav: "records", tabs: [["intakes", "Documents"], ["knowledge", "Knowledge"], ["compliance", "Compliance"], ["ontology", "Ontology"]], also: ["search", "object"] },
  { nav: "agents", tabs: [["agents", "Agents"], ["studio", "Studio"], ["catalogue", "Permissions"], ["audit", "Audit log"]], also: ["run", "rca"] }
];
const sectionOf = (name) => SECTIONS.find((x) => x.tabs.some(([r]) => r === name) || x.also.includes(name));
// light a menu item and show its section's tabs
function lightNav(nav, name) {
  const sec = SECTIONS.find((x) => x.nav === nav), sub = $("#subnav");
  document.querySelectorAll("[data-nav]").forEach((a) => { const on = a.dataset.nav === nav; a.classList.toggle("active", on); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  sub.hidden = !sec?.tabs.length;
  sub.innerHTML = sec?.tabs.map(([r, label]) => `<a href="#/${r}"${r === name ? ' aria-current="page"' : ""}>${esc(label)}</a>`).join("") || "";
}
async function route() {
  const [, name = "overview", arg] = location.hash.match(/^#\/([^/]+)\/?(.*)$/) || [];
  lightNav(sectionOf(name)?.nav, name);
  if (name !== "asset") { state.twin?.dispose(); state.twin = null; state.copilot = null; state.assetLive = null; }
  if (name !== "overview") { state.ov?.dispose(); state.ov = null; state.ovDraw = null; }
  if (name !== "plant") { state.plant?.dispose(); state.plant = null; state.bloom?.dispose(); state.bloom = null; }
  if (name !== "board") { state.board?.dispose(); state.board = null; }
  if (name !== "region") { state.region?.dispose(); state.region = null; state.regionRefresh = null; }
  const fn = views[name];
  if (!fn) { view.innerHTML = `<h1>Not found</h1>`; return; }
  try { await fn(arg ? decodeURIComponent(arg) : undefined); } catch (e) { view.innerHTML = `<h1>${e.offline ? "Offline" : e.status === 404 ? "Not found, or not visible to you" : "Something went wrong"}</h1><p class="sub">${esc(e.message)}</p>`; }
  view.focus({ preventScroll: true });
}
const scopeKept = {}; // agent -> the scope its last Run from this page used
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-run]");
  if (!b) return;
  b.disabled = true;
  // an agent that needs an alert or a work order runs on the one picked beside its button
  const sel = document.querySelector(`[data-scope-for="${CSS.escape(b.dataset.run)}"]`), scope = sel ? { [sel.dataset.scopeKey]: sel.value } : undefined;
  if (sel) scopeKept[b.dataset.run] = sel.value; // the re-render after the run shows the scope it used (D-4)
  try {
    const r = await api(`/api/agents/${encodeURIComponent(b.dataset.run)}/run`, { method: "POST", body: scope ? { scope } : {} });
    const n = Array.isArray(r.outputs) ? r.outputs.length : r.outputs;
    await route();
    // a link to the new run (a studio agent's log is its builder's, so none then)
    toast(`${r.agent}: ${r.status}, ${n} output(s).${r.note ? ` ${r.note}` : ` Open ${r.id}.`}`, r.note ? null : `#/run/${r.id}`);
  } catch (err) { toast(err.message); } finally { b.disabled = false; }
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-rca]");
  if (!b) return;
  b.disabled = true;
  try { const d = await api("/api/rca", { method: "POST", body: { targetId: b.dataset.rca } }); location.hash = `#/rca/${encodeURIComponent(d.id)}`; } catch (err) { toast(err.message); b.disabled = false; }
});
// what prefill in src/boards.mjs refuses as a board's origin
const NO_CANVAS = ["Board", "Decision", "Proposal", "BoardComment", "Answer", "ProjectSnapshot", "Person", "Competency", "Presence", "Participant", "Channel", "Message", "Execution", "Feedback"];
// Open on canvas: a board pre-filled from the object (or blank), then open it
async function openCanvas(originId) {
  try { const b = await api("/api/boards", { method: "POST", body: originId ? { originId } : {} }); location.hash = `#/board/${encodeURIComponent(b.id)}`; } catch (err) { toast(err.message); }
}
document.addEventListener("click", (e) => { const b = e.target.closest("[data-canvas]"); if (b) openCanvas(b.dataset.canvas); });
$("#cmd").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("#cmd-input").value.trim();
  if (!q) return;
  const run = q.match(/^run\s+(.+)$/i);
  if (run) { try { const r = await api(`/api/agents/${encodeURIComponent(run[1])}/run`, { method: "POST", body: {} }); location.hash = `#/run/${r.id}`; } catch (err) { toast(err.message); } return; }
  if (q.includes("?")) { state.askNow = q; location.hash = `#/ask/${encodeURIComponent(q)}`; return; }
  location.hash = `#/search/${encodeURIComponent(q)}`;
});
// type-ahead (Phase D ruling 12): an ARIA combobox over the objects I may see, through the board's debounced search
const cmdIn = $("#cmd-input"), cmdOpts = $("#cmd-opts");
let sugg = [], suggAt = -1;
const closeSugg = () => { sugg = []; suggAt = -1; cmdOpts.hidden = true; cmdOpts.innerHTML = ""; cmdIn.setAttribute("aria-expanded", "false"); cmdIn.removeAttribute("aria-activedescendant"); };
const markSugg = (i) => {
  suggAt = i;
  cmdOpts.querySelectorAll("[role=option]").forEach((o, k) => o.setAttribute("aria-selected", String(k === i)));
  if (i >= 0) cmdIn.setAttribute("aria-activedescendant", `cmd-opt-${i}`); else cmdIn.removeAttribute("aria-activedescendant");
};
const goSugg = (o) => { closeSugg(); location.hash = o.type === "Asset" ? `#/asset/${encodeURIComponent(o.id)}` : `#/object/${encodeURIComponent(o.id)}`; };
import("/board.js").then(({ typeAhead, searchRowHtml }) => typeAhead(cmdIn, (q) => (q.length >= 2 && !q.includes("?") && !/^runs/i.test(q) ? api(`/api/objects?q=${encodeURIComponent(q)}`).then((l) => l.slice(0, 8), () => []) : []), (list) => {
  if (document.activeElement !== cmdIn) return;
  sugg = list; suggAt = -1;
  if (!list.length) return closeSugg();
  cmdOpts.innerHTML = list.map((o, i) => `<li role="option" id="cmd-opt-${i}" aria-selected="false" class="srow">${searchRowHtml(o, esc)}</li>`).join("");
  cmdOpts.hidden = false; cmdIn.setAttribute("aria-expanded", "true");
}));
cmdIn.addEventListener("keydown", (e) => {
  if (cmdOpts.hidden) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); markSugg((suggAt + (e.key === "ArrowDown" ? 1 : sugg.length - 1 + (suggAt < 0 ? 1 : 0))) % sugg.length); }
  else if (e.key === "Enter" && suggAt >= 0) { e.preventDefault(); goSugg(sugg[suggAt]); }
  else if (e.key === "Escape") { e.preventDefault(); closeSugg(); }
});
cmdIn.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== cmdIn) closeSugg(); }, 150));
cmdOpts.addEventListener("pointerdown", (e) => { const o = e.target.closest("[role=option]"); if (o) { e.preventDefault(); goSugg(sugg[Number(o.id.slice(8))]); } });
$("#cmd").addEventListener("submit", closeSugg);
document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("#cmd-input").focus(); } });

async function boot() {
  navigator.serviceWorker?.register("/sw.js").catch(() => {}); // the app's own files, for loading offline (Phase D ruling 13)
  // offline: the people list from my pack, else just me
  const people = await fetch("/api/people", { headers: { "x-acting-user": "P-001" } }).then((r) => r.json()).catch(() => api("/api/people")).catch(() => [{ id: state.user, role: "offline", clearance: "?" }]);
  const sel = $("#role");
  sel.innerHTML = people.map((p) => `<option value="${esc(p.id)}" ${p.id === state.user ? "selected" : ""}>${esc(p.id)} · ${esc(p.role.replace(/_/g, " "))} (${esc(p.clearance)})</option>`).join("");
  sel.addEventListener("change", () => { state.board?.dispose(); state.board = null; state.user = sel.value; state.me = null; store.set("wwos.user", sel.value); closeBell(); drawNet(); connect(); loadMe().then(() => { off.sync(); return route(); }); });
  addEventListener("online", () => off.sync());
  $("#netbadge").addEventListener("click", () => { if ($("#bellpop").hidden) $("#bell").click(); });
  await loadMe();
  connect();
  window.addEventListener("hashchange", route);
  route();
  drawNet(); off.sync();
}
async function loadMe() {
  try { state.me = await api("/api/me"); } catch (e) {
    // offline with no pack: who I was, as far as this browser knows; the server decides everything once back
    if (e.offline) state.me = { id: state.user, name: state.user, role: "", clearance: "technician" };
    else { state.user = "P-001"; state.me = await api("/api/me"); }
  }
  store.set("wwos.signedIn", state.me.signedIn || "");
  const c = await api("/api/console").catch(() => null);
  if (!c) return bell();
  $("#clock").textContent = new Date(c.clock).toISOString().slice(0, 16).replace("T", " ") + " plant";
  const chip = $("#llm-chip");
  chip.textContent = c.llm ? "Claude on" : c.siteAgent ? "Site Agent: Claude · agents deterministic" : "deterministic agents";
  chip.classList.toggle("on", c.llm);
  state.llm = !!c.llm;
  $("#prop-count").textContent = c.proposals.filter((p) => p.canResolve).length + (c.agentDrafts || 0) || ""; // only what this person can answer or release
  bell();
}
// ---- the bell (Phase D ruling 5): my notifications newer than its last opening, per person; no menu item ----
async function bell() {
  const who = state.user, list = await api("/api/me/notifications").catch(() => []);
  if (who !== state.user) return list; // switched meanwhile: the next person's own call draws it
  const n = unreadCount(list, store.get(`wwos.seen.${state.user}`, ""));
  $("#bell-n").textContent = n || "";
  $("#bell").setAttribute("aria-label", n ? `Notifications, ${n} new` : "Notifications");
  if (!$("#bellpop").hidden) $("#bellpop").innerHTML = `<h2>Notifications</h2>${notificationsHtml(list.slice(0, 20), esc)}${offlineHtml()}`;
  return list;
}
// The bell panel's offline part (Phase D rulings 15-16): what didn't sync, my pack, and Work offline
function offlineHtml() {
  const s = off.state();
  return `${s.refused.length ? `<h2>Not synced</h2><ul class="list">${s.refused.map((r, i) => `<li>${esc({ complete_step: `Step ${r.params.step} done`, add_knowledge_note: "Field note" }[r.action] || r.action)} · ${esc(time(r.at))}<div class="meta" style="color:var(--amber)">${esc(r.reason)}</div><button class="linkbtn" type="button" data-dismiss="${i}">Dismiss</button></li>`).join("")}</ul>` : ""}
    <h2>Offline</h2><p class="meta">${s.pack ? `Offline pack: board ${esc(s.pack.boardId)}, taken ${esc(time(s.pack.at))}. Your reads are kept in it while it is on.` : "No offline pack. Open a job's board and press Take offline."}${s.queued ? ` ${s.queued} change(s) waiting to sync.` : ""}</p>
    <label class="consent"><input type="checkbox" id="workoff" ${s.forced ? "checked" : ""}> Work offline</label>${s.pack ? ` <button class="btn" type="button" data-drop>Drop offline pack</button>` : ""}`;
}
$("#bellpop").addEventListener("click", async (e) => {
  const d = e.target.closest("[data-dismiss]");
  if (d) { off.dismiss(Number(d.dataset.dismiss)); bell(); }
  if (e.target.closest("[data-drop]")) { await off.drop(); toast("Offline pack dropped."); bell(); }
});
$("#bellpop").addEventListener("change", (e) => { if (e.target.id === "workoff") off.workOffline(e.target.checked); });
// The badge (ruling 15): offline, changes waiting, or a refusal to read
function drawNet() {
  const s = off.state(), b = $("#netbadge");
  b.hidden = !s.offline && !s.queued && !s.refused.length;
  b.textContent = [s.offline ? "Offline" : null, s.queued ? `${s.queued} queued` : null, s.refused.length ? `${s.refused.length} not synced` : null].filter(Boolean).join(" · ");
  if (!$("#bellpop").hidden) bell();
}
// a replay finished (ruling 16): said, and a refusal stays in the bell panel until dismissed
function synced({ synced: n, refused }) {
  if (refused.length) toast(`${n ? `${n} synced. ` : ""}Not synced: ${refused[0].reason}${refused.length > 1 ? ` (and ${refused.length - 1} more, in the bell)` : ""}`);
  else toast(`${n} offline change(s) synced.`);
  if (location.hash.startsWith("#/board/")) route();
}
function closeBell() { const pop = $("#bellpop"); pop.hidden = true; pop.innerHTML = ""; $("#bell").setAttribute("aria-expanded", "false"); }
$("#bell").addEventListener("click", async () => {
  if (!$("#bellpop").hidden) return closeBell();
  $("#bellpop").hidden = false; $("#bell").setAttribute("aria-expanded", "true");
  const list = await bell();
  if (list[0]) store.set(`wwos.seen.${state.user}`, list[0].at);
  $("#bell-n").textContent = ""; $("#bell").setAttribute("aria-label", "Notifications");
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#bellpop").hidden) { closeBell(); $("#bell").focus(); } });
document.addEventListener("click", (e) => { if (!$("#bellpop").hidden && !e.target.closest("#bellpop, #bell")) closeBell(); });
window.addEventListener("hashchange", closeBell);
let es, pending, propsDirty = false;
const toasted = new Set();
function connect() {
  // notifications already on record when the stream opens are old news
  api("/api/me/notifications").then((l) => l.forEach((n) => toasted.add(n.id)), () => {});
  es?.close();
  es = new EventSource(`/api/events?as=${encodeURIComponent(state.user)}`);
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    state.board?.onEvent(e);
    // a notification addressed to me (the stream carries only those I may see): toast it when it is my newest
    // once per notification: a board raise re-upserts old ones, which must not toast again
    if (e.kind === "ontology.upsert" && e.type === "Notification" && !toasted.has(e.id)) api("/api/me/notifications").then((l) => { if (l[0]?.id === e.id && !toasted.has(e.id)) { toasted.add(e.id); toast(l[0].message, noteHref(l[0])); bell(); } }, () => {});
    if (e.kind === "clock") $("#clock").textContent = e.clock.slice(0, 16).replace("T", " ") + " plant";
    propsDirty ||= ["Proposal", "AgentRelease"].includes(e.type); // the badge re-reads proposals only after one changed, never on a clock tick (U3)
    clearTimeout(pending);
    // refresh live views only; forms on other views are left alone
    pending = setTimeout(async () => {
      const [, name = "overview", arg] = location.hash.match(/^#\/([^/]+)\/?(.*)$/) || [];
      const live = e.kind === "clock" ? ["console", "map"] : ["console", "map", "chat", "work"];
      const typing = document.activeElement.closest?.("form") || $("#say")?.value || $("#stepval")?.value;
      if (live.includes(name) && !typing) views[name](arg ? decodeURIComponent(arg) : undefined);
      if (name === "plant" && state.plant) views.refreshPlant().catch(() => {});
      if (name === "overview" && state.ovDraw) views.refreshOverview().catch(() => {});
      if (name === "asset" && state.assetLive) state.assetLive().catch(() => {});
      if (name === "region" && state.region) views.refreshRegion().catch(() => {});
      if (propsDirty) { propsDirty = false; try { const c = await api("/api/console"); $("#prop-count").textContent = c.proposals.filter((p) => p.canResolve).length + (c.agentDrafts || 0) || ""; } catch {} }
    }, 1500);
  };
}
boot();
