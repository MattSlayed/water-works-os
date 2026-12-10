// The initial assessment of one asset: plain sentences built only from facts the viewer can already see (health, readings,
// alerts, findings, the next job, the time to a limit). Deterministic; Claude may only reword it (the route decides when).
// Pure and industry-free (packages/core/test/industry-free.test.mjs).
import { worstReading, pastLimit, alertOrder, NOT_RATED } from "./asset-health.mjs";

export const ASSESS_NOTICE = "Written from the records you can see when this page opened. It may be wrong, and it does nothing on its own.";
export const ASSESS_SYSTEM = "You rewrite an initial assessment of one asset for the person looking after it. Keep every heading, number, date and record id as given; add nothing that is not in the context; recommend nothing beyond what the records say. Plain words, short sentences.";

// same rule as fmt in web/asset-views.js (web is served alone and cannot be imported here)
const fmt = (v) => { const n = Number(v); return Number.isFinite(n) ? (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2)) : String(v); };
const sentence = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const withUnit = (v, u) => `${fmt(v)}${u ? ` ${u}` : ""}`;

// last minus first, 3 dp; steady below 1% of the sensor's own limit, else of the last value; null under 2 points
export function trendOf(points, sensor) {
  if (!points || points.length < 2) return null;
  const last = points.at(-1).v, delta = Math.round((last - points[0].v) * 1000) / 1000, ref = sensor?.alarmHi ?? sensor?.alarmLo ?? last;
  return { delta, word: Math.abs(delta) < Math.abs(ref) / 100 ? "steady" : delta > 0 ? "up" : "down" };
}

export function assessmentOf({ asset, sensors = [], health, alerts = [], findings = [], partsById = {}, next, trend, limit, workOrders = [], today }) {
  const labels = new Map(), cite = (id, label) => { if (!labels.has(id)) labels.set(id, label); return id; };

  // health: the score and what took points off, or why there is none
  const overdue = workOrders.filter((w) => !["closed", "cancelled"].includes(w.state) && w.planned && today && String(w.planned).slice(0, 10) < today);
  const hl = [], hc = [];
  if (health) {
    hl.push(`Health ${health.score}, ${health.band} (derived from the records you can see).`);
    for (const d of health.deductions) hl.push(`${d.why}: ${plural(d.points, "point")}.`);
    if (health.weight !== 1) hl.push(`Deductions count ${health.weight} times on a criticality ${asset?.criticality} asset.`);
    for (const s of sensors.filter(pastLimit)) hc.push(cite(s.id, s.name));
    for (const a of alerts) hc.push(cite(a.id, a.title || a.id));
    for (const w of overdue) hc.push(cite(w.id, w.title || w.id));
  } else hl.push(NOT_RATED.includes(asset?.state) ? `Health: not rated (${asset.state}).` : "Health: no data.");
  if (!health) for (const w of overdue) hc.push(cite(w.id, w.title || w.id));

  // readings: the worst against its limit, and which way it has moved
  const worst = worstReading(sensors), rl = [], rc = [];
  if (!worst) rl.push("No reading with an alarm limit to compare.");
  else {
    const lim = `${worst.side === "low" ? "low " : ""}alarm limit`;
    rl.push(`Worst reading: ${worst.name} ${withUnit(worst.value, worst.unit)}, ${worst.past ? "past" : "within"} its ${lim} of ${withUnit(worst.limit, worst.unit)}.`);
    rl.push(!trend ? "No readings in the last 24 h to show a trend." : trend.word === "steady" ? "Steady over the last 24 h." : `${trend.word === "up" ? "Up" : "Down"} ${withUnit(Math.abs(trend.delta), worst.unit)} over the last 24 h.`);
    rc.push(cite(worst.sensorId, worst.name));
  }

  // alerts and findings: what is open now
  const al = [], ac = [];
  for (const a of [...alerts].sort(alertOrder)) { al.push(sentence(`Alert (${a.severity}): ${a.title}`)); ac.push(cite(a.id, a.title || a.id)); }
  for (const f of findings.filter((x) => x.verified === false && x.state !== "withdrawn")) {
    al.push(sentence(`Open finding on ${partsById[f.partId]?.name || "this asset"}: ${f.text}`)); ac.push(cite(f.id, f.text || f.id));
  }
  if (!al.length) al.push("No open alert or finding.");

  // planned work and time to limit
  const due = !next ? null : next.overdue ? `overdue by ${plural(Math.abs(next.days), "day")} (planned ${next.planned})` : next.days === 0 ? `due today (${next.planned})` : `due in ${plural(next.days, "day")} (${next.planned})`;
  const pl = next ? [`Next: ${next.id}, ${next.title}, ${due}.`] : ["No planned job booked."], pc = next ? [cite(next.id, next.title || next.id)] : [];
  const tl = limit
    ? [`${limit.name}: ${limit.hours < 1 ? "under 1 h" : `about ${limit.hours} h`} to its ${withUnit(limit.limit, limit.unit)} ${limit.side === "low" ? "low " : ""}limit. An estimate from a straight line over the last ${limit.windowH} h.`]
    : ["No reading is trending toward its limit within a week."], tc = limit ? [cite(limit.sensorId, limit.name)] : [];

  const sections = [["Health", hl, hc], ["Readings", rl, rc], ["Alerts and findings", al, ac], ["Planned work", pl, pc], ["Time to limit", tl, tc]]
    .map(([heading, lines, cites]) => ({ heading, lines, cites: [...new Set(cites)] }));
  return { sections, citations: [...new Set(sections.flatMap((s) => s.cites))].map((id) => ({ id, label: labels.get(id) })) };
}

// Claude rewords the report; null on no answer, an empty one or a throw, so the caller keeps the deterministic text
export async function phraseAssessment(report, { ask, context = report, onUsage = null }) {
  try {
    const text = await ask({ system: ASSESS_SYSTEM, context, question: "Rewrite this assessment.", onUsage });
    return typeof text === "string" && text.trim() ? text.trim() : null;
  } catch { return null; }
}
