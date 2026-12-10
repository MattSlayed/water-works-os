// What the viewer can see about one asset, as a few plain facts: health, worst reading, top alert, next due job and
// faulted parts. Pure functions over records the caller has already pruned to the viewer's clearance. No imports, and
// no word that belongs to one industry, so it can move into a module later (packages/core/test/industry-free.test.mjs).

export const HEALTH_FORMULA = "Derived from the records you can see: starts at 100; minus 25 for each sensor past its alarm limit, 40 for each open critical alert, 25 high, 10 medium, 5 low, and 10 for each planned job past its date; deductions count 1.5 times on a criticality A asset; never below 0. Good is 80 and up, fair 50 to 79, poor under 50.";

const ALERT_POINTS = { critical: 40, high: 25, medium: 10, low: 5 };
const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
const isOpen = (w) => !["closed", "cancelled"].includes(w.state);
const hasReading = (s) => s.value != null && (s.alarmHi != null || s.alarmLo != null);

export const pastLimit = (s) => s.value != null && ((s.alarmHi != null && s.value > s.alarmHi) || (s.alarmLo != null && s.value < s.alarmLo));

// states in which an asset is not running: a score would say good about a thing that is not in use (web/asset-views.js says the same)
export const NOT_RATED = ["out of service", "isolated"];

export function healthOf({ asset, sensors, alerts, workOrders, today }) {
  if (NOT_RATED.includes(asset?.state)) return null;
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

// a straight-line fit of the readings against hours; the hours until it reaches the limit it is heading for, or null: too
// few readings, already past a limit, flat or moving away, or further off than maxHours. Always an estimate.
export function timeToLimit(points, sensor, { windowH = 24, maxHours = 168, minPoints = 60 } = {}) {
  if (!points || points.length < minPoints) return null;
  const t0 = Date.parse(points[0].t), xs = points.map((p) => (Date.parse(p.t) - t0) / 36e5), n = points.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = points.reduce((a, p) => a + p.v, 0) / n;
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  if (!sxx) return null;
  const slope = xs.reduce((a, x, i) => a + (x - mx) * (points[i].v - my), 0) / sxx, last = points[n - 1].v;
  if (!slope || pastLimit({ ...sensor, value: last })) return null;
  const side = slope > 0 ? "high" : "low", limit = side === "high" ? sensor.alarmHi : sensor.alarmLo;
  if (limit == null) return null;
  const hours = Math.round((limit - last) / slope);
  return hours > maxHours ? null : { sensorId: sensor.id, name: sensor.name, unit: sensor.unit, limit, side, hours, windowH, estimate: true };
}

// R4: the latest alert resolved within withinH hours, and the latest closed job raised from it; inputs are already pruned to the viewer
export function lastResolved(alerts, workOrders, at, withinH = 168) {
  const from = Date.parse(at) - withinH * 36e5;
  const a = alerts.filter((x) => x.state === "resolved" && Date.parse(x.resolvedAt) >= from).sort((x, y) => String(y.resolvedAt).localeCompare(String(x.resolvedAt)))[0];
  if (!a) return null;
  const w = workOrders.filter((x) => x.source === a.id && x.state === "closed").sort((x, y) => String(y.closed).localeCompare(String(x.closed)))[0];
  return { id: a.id, title: a.title, severity: a.severity, resolvedAt: a.resolvedAt, workOrder: w ? { id: w.id, title: w.title, closed: w.closed } : null };
}

// R5: there is no state history, so what a motor-current series says: one slot a minute for windowH hours ending at `at`, running
// above a tenth of the alarm limit, stopped at or below it, "no reading" where there is no point. Idle and down look the same.
export function runProfile(points, sensor, { at, windowH = 24 } = {}) {
  if (!sensor || sensor.alarmHi == null) return null;
  const n = windowH * 60, end = Math.floor(Date.parse(at) / 6e4) * 6e4, threshold = sensor.alarmHi / 10;
  const seen = new Map((points || []).map((p) => [Date.parse(p.t), p.v]));
  const minutes = { running: 0, stopped: 0, noReading: 0 }, key = { running: "running", stopped: "stopped", "no reading": "noReading" }, segments = [];
  for (let i = 0; i < n; i++) {
    const ms = end - (n - 1 - i) * 6e4, v = seen.get(ms), state = v == null ? "no reading" : v > threshold ? "running" : "stopped", iso = new Date(ms).toISOString();
    minutes[key[state]]++;
    if (segments.at(-1)?.state === state) segments.at(-1).to = iso; else segments.push({ state, from: iso, to: iso });
  }
  return { sensorId: sensor.id, name: sensor.name, unit: sensor.unit, threshold, windowH, minutes, segments };
}
