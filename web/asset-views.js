// Asset views that both the Overview twin and the asset page share (plan 2026-12-10, twin views). Pure: no DOM, no fetch.

// Same rule as app.js `num`: 0 dp at 100 and up, 1 dp at 10 and up, else 2 dp.
export const fmt = (v) => { const n = Number(v); return Number.isFinite(n) ? (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2)) : String(v); };

// The hover card of a machine: tag and state, its top alert, its worst reading against the limit, its derived health.
export function cardLines(item) {
  const lines = [`${item.tag}${item.state ? ` · ${item.state}` : ""}`], { topAlert: a, worst: w, health: h } = item;
  if (a) lines.push(`Alert (${a.severity}): ${a.title}`);
  if (w) { const u = w.unit ? ` ${w.unit}` : ""; lines.push(`${w.name} ${fmt(w.value)}${u}, alarm ${w.side === "low" ? "below" : "above"} ${fmt(w.limit)}${u}: ${w.past ? "past the limit" : "within it"}`); }
  if (h) lines.push(`Health ${h.score} · ${h.band} (derived)`);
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
  return rows.length ? `<ul class="pins" aria-label="Active alerts on this asset">${rows.join("")}</ul>` : "";
}

export function healthHtml(h, esc) {
  if (!h) return `<span class="meta">Health: no data</span>`;
  const pts = (n) => `${n} point${n === 1 ? "" : "s"}`;
  return `<span class="pill ${esc(h.band)}">Health ${esc(h.score)} · <b>${esc(h.band)}</b></span> <span class="meta">derived</span><details class="how"><summary>How this is worked out</summary><p class="meta">${esc(h.formula)}</p><ul class="list">${(h.deductions || []).map((d) => `<li>${esc(d.why)} (${pts(d.points)})</li>`).join("")}</ul>${h.weight === 1.5 ? `<p class="meta">Deductions count 1.5 times on a criticality A asset.</p>` : ""}</details>`;
}
