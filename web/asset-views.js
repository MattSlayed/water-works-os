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

export function tileHtml(s, values, esc) {
  const st = tileState(s), u = s.unit ? ` ${s.unit}` : "";
  return `<div class="tile ${st}"><div class="meta">${esc(s.name)}</div><div class="val">${s.value == null ? "—" : `${esc(fmt(s.value))}<small>${esc(u)}</small>`}</div><b class="tword">${TILE_WORD[st]}</b><div class="tsp" data-tspark="${esc(s.id)}">${limitSpark(values, s, esc)}</div></div>`;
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
