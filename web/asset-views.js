// Asset views that both the Overview twin and the asset page share (plan 2026-12-10, twin views). Pure: no DOM, no fetch.

// Same rule as app.js `num`: 0 dp at 100 and up, 1 dp at 10 and up, else 2 dp.
export const fmt = (v) => { const n = Number(v); return Number.isFinite(n) ? (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2)) : String(v); };

// The hover card of a machine: tag and state, its top alert, its worst reading against the limit, its derived health.
const NOT_RATED = ["out of service", "isolated"]; // same list as src/asset-health.mjs; web is served alone and cannot import src/
// what the health slot says when there is no score: an asset out of service or isolated is not rated, any other has no data
export const healthText = (h, state) => h ? `Health ${h.score} · ${h.band}` : NOT_RATED.includes(state) ? `Health: not rated (${state})` : "Health: no data";

export function cardLines(item) {
  const lines = [`${item.tag}${item.state ? ` · ${item.state}` : ""}`], { topAlert: a, worst: w, health: h } = item;
  if (a) lines.push(`Alert (${a.severity}): ${a.title}`);
  if (w) { const u = w.unit ? ` ${w.unit}` : ""; lines.push(`${w.name} ${fmt(w.value)}${u}, alarm ${w.side === "low" ? "below" : "above"} ${fmt(w.limit)}${u}: ${w.past ? "past the limit" : "within it"}`); }
  if (h) lines.push(`${healthText(h)} (derived)`);
  else if (NOT_RATED.includes(item.state)) lines.push(healthText(null, item.state));
  return lines;
}

export const TILE_WORD = { normal: "NORMAL", issue: "ISSUE", nolimit: "NO LIMIT SET", nodata: "NO DATA" };
const tileState = (s) => s.value == null ? "nodata" : s.alarmHi == null && s.alarmLo == null ? "nolimit"
  : (s.alarmHi != null && s.value > s.alarmHi) || (s.alarmLo != null && s.value < s.alarmLo) ? "issue" : "normal";

// A sensor's last day as a line with its alarm limits dashed across it; the y-range always takes in the limits.
export function limitSpark(values, s, esc) {
  if (!values || values.length < 2) return "";
  const lims = [s.alarmHi, s.alarmLo].filter((x) => x != null), all = [...values, ...lims];
  const min = Math.min(...all), max = Math.max(...all), span = max - min || 1, y = (v) => (30 - ((v - min) / span) * 28).toFixed(1);
  const d = values.map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1)) * 100).toFixed(1)},${y(v)}`).join("");
  const u = s.unit ? ` ${s.unit}` : "", vmin = Math.min(...values), vmax = Math.max(...values);
  const say = `${s.name} over the last 24 h: ${fmt(vmin)} to ${fmt(vmax)}${u}${s.alarmHi != null ? `, alarm above ${fmt(s.alarmHi)}${u}` : ""}${s.alarmLo != null ? `${s.alarmHi != null ? " and" : ", alarm"} below ${fmt(s.alarmLo)}${u}` : ""}, ${TILE_WORD[tileState(s)].toLowerCase()}`;
  return `<svg class="spark${tileState(s) === "issue" ? " alarm" : ""}" viewBox="0 0 100 32" preserveAspectRatio="none" role="img" aria-label="${esc(say)}">${lims.map((l) => `<line class="lim" x1="0" x2="100" y1="${y(l)}" y2="${y(l)}"/>`).join("")}<path d="${d}"/></svg>`;
}

// Where a reading came from, in words. "" when the server sends no source (no OPC UA attached), so the page looks as it always did.
export const sourceWord = (s) => (!s.source ? "" : s.source !== "opcua" ? "synthetic" : s.value == null ? "live OPC UA (no current reading)" : "live OPC UA");

export function tileHtml(s, values, esc) {
  const st = tileState(s), u = s.unit ? ` ${s.unit}` : "";
  return `<div class="tile ${st}"><div class="meta">${esc(s.name)}</div><div class="val">${s.value == null ? "—" : `${esc(fmt(s.value))}<small>${esc(u)}</small>`}</div><b class="tword">${TILE_WORD[st]}</b>${s.source ? `<div class="meta">${sourceWord(s)}</div>` : ""}<div class="tsp" data-tspark="${esc(s.id)}">${limitSpark(values, s, esc)}</div></div>`;
}

export function dueText(next) {
  if (!next) return "No planned job booked";
  const n = Math.abs(next.days), days = `${n} day${n === 1 ? "" : "s"}`;
  return next.overdue ? `Overdue by ${days}` : next.days === 0 ? "Due today" : `Due in ${days}`;
}

export function workHtml(workOrders, next, esc) {
  const rows = (workOrders || []).map((w) => `<li><a href="#/object/${encodeURIComponent(w.id)}">${esc(w.id)}</a> ${esc(w.title)} <span class="meta">${esc(w.state)}${w.closed || w.planned || w.requested ? ` · ${esc(String(w.closed || w.planned || w.requested).slice(0, 10))}` : ""}${next && next.id === w.id ? ` · ${esc(dueText(next))}` : ""}</span></li>`);
  return `<h3 class="meta">Work orders · ${esc(dueText(next))}</h3>${rows.length ? `<ul class="list">${rows.join("")}</ul>` : `<p class="empty">No work orders on record.</p>`}`;
}

// Alerts and open findings over the model: an alert on a part selects it, the rest are a list only.
export function pinsHtml(alerts, faults, partsById, esc) {
  const name = (pid) => partsById[pid]?.name || pid, ids = new Set((alerts || []).map((a) => a.id));
  const rows = [
    ...(alerts || []).map((a) => { const body = `<span class="pill ${esc(a.severity)}">${esc(a.severity)}</span> ${esc(a.title)}${a.partId ? ` · ${esc(name(a.partId))}` : ""}`; return `<li>${a.partId ? `<button data-pin="${esc(a.partId)}">${body}</button>` : body}</li>`; }),
    ...(faults || []).filter((f) => !ids.has(f.id)).map((f) => `<li><button data-pin="${esc(f.partId)}">${esc(name(f.partId))} · open finding</button> ${esc(f.text)}</li>`)
  ];
  return rows.length ? `<ul class="pins" aria-label="Alerts and open findings on this asset">${rows.join("")}</ul>` : "";
}

// The asset header's alert line: open alerts, or "No alert", then the alert resolved in the last 7 days and what closed it (R4)
export function alertLine(alerts, last) {
  const n = (alerts || []).length, open = n ? `${n} open alert${n === 1 ? "" : "s"}` : "No alert";
  return last ? `${open} · Resolved ${last.resolvedAt.slice(0, 10)} ${last.resolvedAt.slice(11, 16)}: ${last.title}, ${last.workOrder ? `work order ${last.workOrder.id} raised from it, closed` : "no work order recorded against it"}` : open;
}

export const hm = (m) => m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;

// The running and stopped ribbon (R5): derived from motor current, never a record of states; the asset's recorded state is said beside it
export function profileHtml(p, state, esc) {
  if (!p) return `<div class="profile"><p class="empty">No state history: there is no motor current reading you can see, and the platform keeps no record of when this asset started or stopped.</p><p class="meta">The record says: ${esc(state)}.</p></div>`;
  const m = p.minutes, u = p.unit ? ` ${p.unit}` : "", win = `${p.windowH} h`, cls = { running: "r-running", stopped: "r-stopped", "no reading": "r-none" };
  const said = `running ${hm(m.running)}, stopped ${hm(m.stopped)}, no reading ${hm(m.noReading)}`;
  let x = 0;
  const rects = p.segments.map((g) => { const w = (Date.parse(g.to) - Date.parse(g.from)) / 6e4 + 1 || 1440, r = `<rect class="${cls[g.state]}" x="${x}" y="0" width="${w}" height="12"/>`; x += w; return r; }).join("");
  const off = ["standby", "isolated", "out of service"].includes(state);
  const clash = off && m.running > 0 ? `The record says ${esc(state)}, but ${esc(p.name)} shows it running for ${hm(m.running)} in the last ${win}: one of the two is wrong.`
    : state === "running" && !m.running && m.stopped ? `The record says running, but ${esc(p.name)} shows no running in the last ${win}: one of the two is wrong.` : "";
  return `<div class="profile"><svg class="ribbon" viewBox="0 0 1440 12" preserveAspectRatio="none" role="img" aria-label="${esc(`Last ${win}, derived from ${p.name}: ${said}`)}">${rects}</svg>`
    + `<p>Last ${win}: ${said.replace(/, /g, " · ")}</p><p class="meta">Derived from ${esc(p.name)}: running when above ${fmt(p.threshold)}${esc(u)}, a tenth of its ${fmt(p.threshold * 10)}${esc(u)} alarm limit. Idle and down cannot be told apart from current alone, so both show as stopped.</p>`
    + (clash ? `<p><b>${clash}</b></p>` : `<p class="meta">The record says: ${esc(state)}.</p>`) + `</div>`;
}

export function healthHtml(h, esc, state) {
  if (!h) return `<span class="meta">${healthText(null, state)}</span>`;
  const pts = (n) => `${n} point${n === 1 ? "" : "s"}`;
  return `<span class="pill ${esc(h.band)}">Health ${esc(h.score)} · <b>${esc(h.band)}</b></span> <span class="meta">derived</span><details class="how"><summary>How this is worked out</summary><p class="meta">${esc(h.formula)}</p><ul class="list">${(h.deductions || []).map((d) => `<li>${esc(d.why)} (${pts(d.points)})</li>`).join("")}</ul>${h.weight === 1.5 ? `<p class="meta">Deductions count 1.5 times on a criticality A asset.</p>` : ""}</details>`;
}

// Overview panels (Task 3): the recorded state of every visible asset by class, and the planned jobs coming due. Counts and dates in words.
export function statusHtml(rows, esc) {
  const say = (states) => Object.entries(states).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${n} ${k}`).join(" · ");
  const body = (rows || []).map((c) => `<tr><td>${esc(c.assetClass)}</td><td>${esc(c.total)}</td><td>${esc(say(c.states))}</td></tr>`).join("");
  return `<h2>Assets by class</h2><p class="meta">The state each asset's record gives it now.</p>${body ? `<div class="tscroll"><table><thead><tr><th>Class</th><th>Assets</th><th>State</th></tr></thead><tbody>${body}</tbody></table></div>` : `<p class="empty">No assets on record.</p>`}<p><a href="#/assets">Open the class view</a></p>`;
}

export function dueHtml(items, within, esc) {
  const rows = (items || []).map((i) => `<li><a href="#/asset/${encodeURIComponent(i.assetId)}">${esc(i.tag)}</a> · ${esc(i.id)} ${esc(i.title)} · ${i.overdue ? `<b>${esc(dueText(i))}</b>` : esc(dueText(i))}</li>`).join("");
  return `<h2>Maintenance due</h2><p class="meta">Planned jobs due within ${within} days or overdue.</p>${rows ? `<ul class="list">${rows}</ul>` : `<p class="empty">Nothing due within ${within} days.</p>`}`;
}
// One panel per asset class on the Assets page: counts in words, the two cycle times with their basis, what is due, and a row per asset.
export function classHtml(c, esc) {
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`, pill = (text, cls) => `<span class="pill ${esc(String(cls).toLowerCase().replace(/[^a-z0-9]+/g, "-"))}">${esc(text)}</span>`;
  const words = (o, say = (k) => k) => Object.entries(o).filter(([, n]) => n).map(([k, n]) => `${n} ${say(k)}`);
  const crit = words(c.criticality, (k) => k).map((x) => x.split(" ").reverse().join(" ")).join(" · "); // "A 8 · B 3"
  const al = words(c.alerts), wo = words(c.workOrders, (k) => k.replace("_", " "));
  const a2w = c.cycle.alertToWorkOrder, w2c = c.cycle.workOrderToClosed, sv = c.service;
  const time = (m, unit, n, fromPlanned = 0) => m == null ? "no data" : `median ${plural(m, unit)}<span class="meta"> · ${fromPlanned ? (fromPlanned === n ? `${n} timed from the planned date` : `${n} timed, ${fromPlanned} from the planned date`) : `${n} timed`}</span>`;
  const rows = c.rows.map((r) => `<tr><td><a href="#/asset/${encodeURIComponent(r.id)}"><b>${esc(r.tag)}</b></a></td><td>${esc(r.name)}</td><td>${pill(r.state, r.state)}</td><td>${esc(r.criticality ?? "")}</td>`
    + `<td>${r.health ? pill(`Health ${r.health.score} · ${r.health.band}`, r.health.band) : `<span class="meta">${healthText(null, r.state)}</span>`}</td><td>${r.lastService ? esc(r.lastService) : `<span class="meta">none on record</span>`}</td>`
    + `<td>${r.next?.overdue ? pill(dueText(r.next), "poor") : esc(dueText(r.next))}</td><td>${r.hero ? pill("3D model", "agent") : ""}</td></tr>`).join("");
  return `<section class="panel classview"><h3>${esc(c.assetClass)} <span class="meta">${plural(c.total, "asset")}</span><span class="meta">criticality ${esc(crit || "not set")}</span></h3>`
    + `<ul class="facts"><li>Alerts: ${al.length ? esc(al.join(" · ")) : "no open alerts"}</li><li>Work orders: ${wo.length ? esc(wo.join(" · ")) : "no open work orders"}</li>`
    + `<li>Alert to work order: ${time(a2w.medianHours, "hour", a2w.n)}</li>`
    + `<li>Work order to closed: ${time(w2c.medianDays, "day", w2c.n, w2c.fromPlanned)}</li>`
    + `<li>Service: ${sv.due} due within ${sv.dueWithinDays} days · ${sv.overdue} overdue</li></ul>`
    + `<div class="tscroll"><table><thead><tr><th>Tag</th><th>Name</th><th>State</th><th>Criticality</th><th>Health</th><th>Last service</th><th>Next due</th><th>Model</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

// The Overview lens (R9): machines only. Asset view tints by derived health band; the spoken line carries the counts so colour is never the only signal.
export const HEALTH_TINT = { poor: "fault", fair: "watch" };
export function lensSaid(lens, machines, o) {
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (lens === "asset") {
    const n = (b) => machines.filter((m) => (m.health?.band ?? null) === b).length;
    return `Asset view: ${n("poor")} poor, ${n("fair")} fair, ${n("good")} good, ${n(null)} not rated or no data. Health is derived from readings, alerts and planned jobs; it is not measured.`;
  }
  const tinted = machines.filter((m) => m.positionId && o.tint?.[m.positionId]).length, c = o.recommendations?.counts ?? {};
  return `Operations view: ${plural(tinted, "machine")} tinted for an alert or a proposal; ${plural(c.proposals ?? 0, "proposal")} and ${plural(c.alerts ?? 0, "alert")} open.`;
}

// Why a machine carries its tint on the twin, in words for the hover card: by health in the Asset view, else the alert or proposal behind it.
export const tintWhy = (lens, m, o) => lens === "asset" ? (HEALTH_TINT[m.health?.band] ? `health ${m.health.band}` : null) : o.tintWhy?.[m.positionId] ?? null;

// A closed building takes the worst tint of the machines inside it and its hover card names them. Machines are the viewer's own
// (the plant payload is pruned to their clearance), so nothing hidden can reach the tint or the card.
const TINT_RANK = { watch: 1, fault: 2 };
export function insideSummary(machines) {
  const flagged = machines.filter((m) => TINT_RANK[m.tint]);
  return { tint: flagged.reduce((w, m) => (TINT_RANK[m.tint] > (TINT_RANK[w] ?? 0) ? m.tint : w), null),
    card: flagged.length ? [`Inside: ${flagged.map((m) => `${m.tag}${m.why ? ` · ${m.why}` : ""}`).join(", ")}`, "Click to open"] : [] };
}

// Where it sits (R6): one hop up, down and sideways in the released plant model, each link with where it came from in words
// and as a border colour. A reviewer is told by role, never by name (procedures keep a role, never a person).
export function sourceText(l) {
  if (l.source === "confirmed") return `confirmed by a person: ${l.by ? l.by.replace(/_/g, " ") : "a person"}, ${l.at}`;
  if (l.source === "system") return `from a source system${l.sheet ? `: drawing ${l.sheet}` : ""}`;
  if (l.source === "found") return `found by the platform${l.sheet ? ` from drawing ${l.sheet}` : ""}: not yet confirmed by a person`;
  return "source not recorded";
}
export function placeHtml(p, esc) {
  if (!p) return `<div class="place"><h3>Where it sits</h3><p class="empty">Not placed in the released plant model.</p></div>`;
  const row = (l, label, via) => `<li class="src-${l.source ?? "none"}">${label}${via ? ` <span class="meta">${esc(via)}</span>` : ""}<br><span class="meta">${esc(sourceText(l))}</span></li>`;
  const link = (l) => l.assetId ? `<a href="#/asset/${encodeURIComponent(l.assetId)}">${esc(l.tag)}</a>` : esc(l.name);
  const via = (l) => l.via ? `via ${l.via}${l.kind === "injection" ? ", injected" : ""}` : "";
  const list = (h, ls, none) => `<h4>${h}</h4>${ls.length ? `<ul class="list">${ls.map((l) => row(l, link(l), via(l))).join("")}</ul>` : `<p class="empty">${none}</p>`}`;
  return `<div class="place"><h3>Where it sits</h3><p class="meta">From the released plant model, rev ${esc(p.rev)}. The border colour and the words both say where each link came from.</p>`
    + list("Upstream", p.upstream, "Nothing upstream in the released plant model.")
    + `<h4>This asset</h4><ul class="list">${row(p.here, `${esc(p.here.tag)}${p.here.structure ? ` · in ${esc(p.here.structure)}` : ""}`)}</ul>`
    + list("Downstream", p.downstream, "Nothing downstream in the released plant model.")
    + list("Coupled equipment", p.coupled, "No other machine in the same structure.") + `</div>`;
}

// Live readings on the 2D figure (R7). A reading is words first: "▲ past limit" is said, never only drawn.
export function readingText(s) {
  if (s.value == null) return `${s.name}: no data`;
  return `${[s.name, fmt(s.value), s.unit].filter(Boolean).join(" ")}${tileState(s) === "issue" ? " ▲ past limit" : ""}`;
}

// What the figure draws: the sensors the server mapped to a drawn part, in sensor order.
export const figureBoxes = (sensors, map) => (sensors || []).filter((s) => map?.[s.id]).map((s) => ({ part: map[s.id], sensorId: s.id, text: readingText(s), past: tileState(s) === "issue" }));

// Every reading the figure did not place, as a plain list; "" when all are placed.
export function figureListHtml(sensors, placedIds, esc) {
  const rest = (sensors || []).filter((s) => !placedIds.has(s.id));
  return rest.length ? `<div class="figlist" role="group" aria-label="Readings not drawn on the figure"><b>Not drawn on the figure</b><ul>${rest.map((s) => `<li${tileState(s) === "issue" ? ' class="past"' : ""}>${esc(readingText(s))}</li>`).join("")}</ul></div>` : "";
}

// The initial assessment (GET /api/assets/:id/assessment): the records' own wording on open, sent nowhere. Claude's wording only
// after a click (a POST to the same path; a GET never asks), with the POPIA s72 notice beside the button and in the footer of the reworded text; every record it rests on is listed.
export const REWORD_NOTICE = "Rewording sends this assessment's text to Claude, outside South Africa (POPIA s72).";
export const assessmentHtml = (r, esc) => {
  const said = r.model && r.text;
  const body = said ? r.text.split("\n").filter((l) => l.trim()).map((l) => `<p>${esc(l)}</p>`).join("")
    : r.sections.map((s) => `<h3>${esc(s.heading)}</h3>${s.lines.map((l) => `<p>${esc(l)}</p>`).join("")}`).join("");
  const cites = r.citations.length ? `<p class="meta">Records: ${r.citations.map((c) => `<a href="#/object/${encodeURIComponent(c.id)}">${esc(c.label)} (${esc(c.id)})</a>`).join(", ")}</p>` : "";
  const reword = !said && r.canReword ? `<p><button class="btn" id="reword">Reword with Claude</button> <span class="meta">${esc(REWORD_NOTICE)}</span></p>` : "";
  return `<div class="assess"><b>Initial assessment</b><p class="meta">${esc(r.notice)}</p>${body}${cites}${reword}<span class="cite">${said ? `written by Claude from the records cited. Sent to Claude, outside South Africa (POPIA s72).` : "from the records, not Claude"}</span></div>`;
};
