// What the viewer can see about one asset, as a few plain facts: health, worst reading, top alert, next due job and
// faulted parts. Pure functions over records the caller has already pruned to the viewer's clearance. No imports, and
// no word that belongs to one industry, so it can move into a module later (packages/core/test/industry-free.test.mjs).

export const HEALTH_FORMULA = "Derived from the records you can see: starts at 100; minus 25 for each sensor past its alarm limit, 40 for each open critical alert, 25 high, 10 medium, 5 low, and 10 for each planned job past its date; deductions count 1.5 times on a criticality A asset; never below 0. Good is 80 and up, fair 50 to 79, poor under 50.";

const ALERT_POINTS = { critical: 40, high: 25, medium: 10, low: 5 };
const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
const isOpen = (w) => !["closed", "cancelled"].includes(w.state);
const hasReading = (s) => s.value != null && (s.alarmHi != null || s.alarmLo != null);

export const pastLimit = (s) => s.value != null && ((s.alarmHi != null && s.value > s.alarmHi) || (s.alarmLo != null && s.value < s.alarmLo));

export function healthOf({ asset, sensors, alerts, workOrders, today }) {
  if (!sensors.some(hasReading) && !workOrders.length && !alerts.length) return null;
  const deductions = [
    ...sensors.filter(pastLimit).map((s) => ({ why: `${s.name} is past its alarm limit`, points: 25 })),
    ...alerts.map((a) => ({ why: `An open ${a.severity} alert${a.title ? `: ${a.title}` : ""}`, points: ALERT_POINTS[a.severity] ?? 0 })),
    ...workOrders.filter((w) => isOpen(w) && w.planned && String(w.planned).slice(0, 10) < today).map((w) => ({ why: `${w.title || w.id || "A planned job"} is past its planned date`, points: 10 }))
  ];
  const weight = asset?.criticality === "A" ? 1.5 : 1;
  const score = Math.max(0, Math.round(100 - weight * deductions.reduce((n, d) => n + d.points, 0)));
  return { score, band: score >= 80 ? "good" : score >= 50 ? "fair" : "poor", deductions, weight, formula: HEALTH_FORMULA };
}

// the reading closest to (or furthest past) a limit; a sensor with no limit or no value is never "worst"
export function worstReading(sensors) {
  let best = null;
  for (const s of sensors) {
    if (s.value == null) continue;
    // a ratio needs a positive divisor; where it can't be formed, a reading past that limit still outranks every ratio
    const hi = s.alarmHi == null ? -Infinity : s.alarmHi > 0 ? s.value / s.alarmHi : s.value > s.alarmHi ? Infinity : -Infinity;
    const lo = s.alarmLo == null ? -Infinity : s.value > 0 ? s.alarmLo / s.value : s.value < s.alarmLo ? Infinity : -Infinity;
    const ratio = Math.max(hi, lo);
    if (ratio === -Infinity || (best && ratio <= best.ratio)) continue;
    const side = hi >= lo ? "high" : "low";
    best = { ratio, out: { sensorId: s.id, name: s.name, value: s.value, unit: s.unit, limit: side === "high" ? s.alarmHi : s.alarmLo, side, past: pastLimit(s) } };
  }
  return best && best.out;
}

// severity first, then newest: the order a list of alerts is shown in
export const alertOrder = (x, y) => (SEVERITY_RANK[x.severity] ?? 9) - (SEVERITY_RANK[y.severity] ?? 9) || String(y.at).localeCompare(String(x.at));

export function topAlert(alerts) {
  const a = [...alerts].sort(alertOrder)[0];
  return a ? { id: a.id, title: a.title, severity: a.severity } : null;
}

// R3: the earliest open planned-maintenance job with a date; nothing is extrapolated
export function nextDue(workOrders, today) {
  const w = workOrders.filter((x) => x.kind === "PM" && isOpen(x) && x.planned).sort((x, y) => String(x.planned).localeCompare(String(y.planned)))[0];
  if (!w) return null;
  const planned = String(w.planned).slice(0, 10), days = Math.round((Date.parse(planned) - Date.parse(today)) / 864e5);
  return { id: w.id, title: w.title, planned, days, overdue: days < 0 };
}

// R1: a part is faulted by an alert aimed at it or an open finding on it; one entry per part, the alert first
export function faultParts({ alerts, findings }) {
  const out = new Map();
  for (const a of alerts) if (a.partId && !out.has(a.partId)) out.set(a.partId, { partId: a.partId, why: "alert", id: a.id, text: a.title });
  for (const f of findings) if (f.partId && f.verified === false && f.state !== "withdrawn" && !out.has(f.partId)) out.set(f.partId, { partId: f.partId, why: "finding", id: f.id, text: f.text });
  return [...out.values()];
}
