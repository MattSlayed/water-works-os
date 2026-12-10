// The executive overview: five KPIs over a period, a value-chain strip, recommendations and tints for the twin.
// Pure and industry-free (it moves to packages/modules/command-centre later): it reads only the console payload c (already
// pruned to the viewer), the viewer's view, the historian, every Sensor (to tell whether some are hidden) and the pack's
// profiles["command-centre"], which gives the labels, targets and demo figures.
import { timeToLimit, pastLimit } from "./asset-health.mjs";
const DAY = 864e5, HOUR = 36e5;
export const PERIODS = { today: "Today", "7d": "Last 7 days", mtd: "Month to date", ytd: "Year to date" };
const BANDS = { on: 0.98, slight: 0.92 };
const iso = (t) => new Date(t).toISOString();
const r1 = (x) => Math.round(x * 10) / 10;

// r = value/target (target/value when lower is better); a null value or no target has no band
export function bandFor(value, target, better = "higher", bands = BANDS) {
  if (value == null || !target) return null;
  const r = better === "lower" ? (value ? target / value : Infinity) : value / target;
  return r >= bands.on ? "on" : r >= bands.slight ? "slight" : "out";
}

export function windowOf(period, now) {
  const to = Date.parse(now), d = new Date(to), y = d.getUTCFullYear(), m = d.getUTCMonth();
  const from = period === "today" ? Date.UTC(y, m, d.getUTCDate()) : period === "7d" ? to - 7 * DAY : period === "mtd" ? Date.UTC(y, m, 1) : Date.UTC(y, 0, 1);
  return { from, to };
}

// each calendar month overlapping [from, to): its key (YYYY-MM), month index, the overlap and the month's length in ms
function eachMonth(from, to, fn) {
  for (let t = from; t < to;) {
    const d = new Date(t), start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1), end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    fn(iso(start).slice(0, 7), d.getUTCMonth(), Math.min(end, to) - t, end - start);
    t = Math.min(end, to);
  }
}

// shortcut: before the historian starts, totals come from the pack's monthly figures, prorated by time; a site with its own
// long history would read the historian for the whole window. A month the pack does not give makes the total null.
function sumOver(from, to, histStart, monthly, inHistory) {
  let sum = 0, missing = false;
  eachMonth(from, Math.min(to, histStart), (key, m, part, whole) => { if (monthly?.[key] == null) missing = true; else sum += (monthly[key] * part) / whole; });
  if (missing) return null;
  if (to <= histStart) return sum;
  const h = inHistory(Math.max(from, histStart), to);
  return h == null ? null : sum + h;
}

// null when the historian has no reading in the window (e.g. the plant clock has run past its end): no data is not zero
const meanOf = (tel, id, a, b) => { const s = tel.series(id, iso(a), iso(b)); return s.length ? s.reduce((x, p) => x + p.v, 0) / s.length : null; };
const deltaOf = (cur, prev, vs) => (cur == null || !prev ? null : { pct: r1(((cur - prev) / prev) * 100), vs });
const lengthText = (ms) => (ms >= DAY ? `${Math.round(ms / DAY)} days` : `${Math.round(ms / HOUR)} h`);
const words = (s) => { const t = String(s).replace(/_/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); };

// The recommendation strip over [from, to] ms (end inclusive). Seeded demo proposals are left out, as a track record leaves them out.
// Assigned: a proposal with a named approver, an alert acknowledged or with a work order raised from it. Median hours run from
// when each was made to when it was resolved. Open: active alerts by severity, and open proposals (they carry no priority).
export function throughputOf({ proposals, alerts, workOrders, from, to }) {
  const inWin = (t) => { const x = Date.parse(t); return x >= from && x <= to; };
  const ps = proposals.filter((p) => !p.seeded), raised = new Set(workOrders.map((w) => w.source));
  const made = ps.filter((p) => inWin(p.created)), raisedA = alerts.filter((a) => inWin(a.at));
  const done = [...ps.filter((p) => p.state !== "open" && p.resolvedAt && inWin(p.resolvedAt)).map((p) => [p.created, p.resolvedAt]),
    ...alerts.filter((a) => a.state === "resolved" && a.resolvedAt && inWin(a.resolvedAt)).map((a) => [a.at, a.resolvedAt])];
  const hrs = done.map(([a, b]) => (Date.parse(b) - Date.parse(a)) / HOUR).filter(Number.isFinite).sort((x, y) => x - y), m = hrs.length >> 1;
  const open = { critical: 0, high: 0, medium: 0, low: 0, proposals: ps.filter((p) => p.state === "open").length };
  for (const a of alerts) if (a.state === "active" && a.severity in open) open[a.severity]++;
  return { generated: made.length + raisedA.length,
    assigned: made.filter((p) => typeof p.approver === "string").length + raisedA.filter((a) => a.state === "acknowledged" || raised.has(a.id)).length,
    resolved: done.length, medianHours: hrs.length ? r1(hrs.length % 2 ? hrs[m] : (hrs[m - 1] + hrs[m]) / 2) : null, open };
}

// the soonest time to a limit over an asset's visible sensors, fitted over the last 24 h of the store's readings (null: none)
export function soonestLimit({ view, tel, at }, id) {
  if (!id || !view.get(id)) return null;
  const from = iso(Date.parse(at) - 24 * HOUR);
  let best = null;
  for (const s of tel.sensorsFor(id)) {
    if (!view.get(s.id) || (s.alarmHi == null && s.alarmLo == null)) continue;
    const pts = tel.series(s.id, from, at);
    if (!pts.length || Date.parse(at) - Date.parse(pts.at(-1).t) > HOUR) continue; // readings that stopped over an hour ago say nothing about now
    const t = timeToLimit(pts, s);
    if (t && (!best || t.hours < best.hours)) best = t;
  }
  return best;
}

export function overview({ c, view, tel, profile: P, period = "7d", sensors = [], consequences = {} }) {
  const at = tel.now(), { from, to } = windowOf(period, at), len = to - from, pFrom = from - len, vs = `previous ${lengthText(len)}`;
  const histStart = Date.parse(tel.start), days = len / DAY;
  const kpi = (id, s, value, target, x = {}) => {
    const better = s.better || "higher", bands = s.bands || BANDS;
    return { id, label: s.label, unit: s.unit, value, target, better, bands, band: bandFor(value, target, better, bands), delta: null, updatedAt: at, basis: s.basis, synthetic: false, note: null, ...x };
  };

  // output: the meter reads a daily rate, so a window's total is its mean times its length in days
  const O = P.output, outSeen = !!view.get(O.sensorId);
  const outTotal = (a, b) => sumOver(a, b, histStart, O.actualMl, (x, y) => { const m = meanOf(tel, O.sensorId, x, y); return m == null ? null : m * ((y - x) / DAY); });
  const budget = (a, b) => { let s = 0; eachMonth(a, b, (k, m, part) => { s += (O.budgetPerDay[m] * part) / DAY; }); return s; };
  const out = outSeen && len ? outTotal(from, to) : null, outPrev = outSeen && len ? outTotal(pFrom, from) : null;
  const output = kpi("output", O, out == null ? null : Math.round(out), Math.round(budget(from, to)), {
    delta: deltaOf(out == null ? null : out / days, outPrev == null ? null : outPrev / days, vs), synthetic: true,
    updatedAt: tel.latest(O.sensorId)?.at ?? at, note: !outSeen ? "Not shown: the meter is in an area you cannot see." : out == null ? "No readings in this period." : null });

  // energy: kW = √3 · V · I · pf / 1000 per motor, summed over the currents
  const E = P.energy, meters = sensors.filter((s) => s.key === E.key), hidden = !outSeen || meters.some((s) => !view.get(s.id));
  const kwPerA = (Math.sqrt(3) * E.volts * E.pf) / 1000;
  const kwh = (a, b) => sumOver(a, b, histStart, E.monthlyMwh && Object.fromEntries(Object.entries(E.monthlyMwh).map(([k, v]) => [k, v * 1000])),
    (x, y) => { const amps = meters.map((m) => meanOf(tel, m.id, x, y)); return amps.includes(null) ? null : amps.reduce((s, a) => s + a, 0) * kwPerA * ((y - x) / HOUR); });
  const perMl = (e, o) => (e == null || !o ? null : e / o);
  const en = hidden || !len ? null : perMl(kwh(from, to), out), enPrev = hidden || !len ? null : perMl(kwh(pFrom, from), outPrev);
  const energy = kpi("energy", E, en == null ? null : Math.round(en), E.target, { delta: deltaOf(en, enPrev, vs), synthetic: true,
    note: hidden ? "Not shown: some motors are in areas you cannot see." : en == null ? "No readings in this period." : E.note });

  // quality: the share of lab samples taken in the window that comply
  const Q = P.quality, samples = (a, b) => view.list("Sample", (s) => { const t = Date.parse(s.takenAt); return t >= a && t < b; });
  const pct = (xs) => (xs.length ? (100 * xs.filter((s) => s.compliant).length) / xs.length : null);
  const qs = samples(from, to), q = pct(qs);
  const quality = kpi("quality", Q, q == null ? null : r1(q), Q.target, { delta: deltaOf(q, pct(samples(pFrom, from)), vs),
    updatedAt: qs.map((s) => s.takenAt).sort().pop() ?? at,
    note: qs.length ? `${qs.filter((s) => s.compliant).length} of ${qs.length} samples compliant` : "No samples taken in this period yet." });

  // availability: critical assets up now (a snapshot, whatever the period)
  const A = P.availability, crit = view.list("Asset", (a) => a.criticality === A.criticality), up = crit.filter((a) => A.up.includes(a.state)).length;
  const availability = kpi("availability", A, crit.length ? r1((100 * up) / crit.length) : null, A.target, { note: `${up} of ${crit.length} up` });

  // safety: whole days since the last lost-time injury, and recordables this year
  const S = P.safety, past = S.incidents.filter((i) => Date.parse(i.date) <= to);
  const lost = past.filter((i) => i.kind === "lost time").map((i) => i.date).sort().pop();
  const rec = past.filter((i) => i.kind === "recordable" && i.date.slice(0, 4) === at.slice(0, 4)).length;
  const safety = kpi("safety", S, lost ? Math.floor((to - Date.parse(lost)) / DAY) : null, S.target, { synthetic: true, note: `${rec} recordable this year` });

  // value chain: past an alarm limit is out; an active alert or a reading above 0.7 of its high limit is a slight deviation
  const near = (s) => s.value != null && s.alarmHi != null && s.value > s.alarmHi * 0.7;
  const chain = c.train.map((s) => {
    const o = s.values.find(pastLimit), n = s.values.find(near);
    const why = o ? `${o.name} is past its alarm limit` : s.alerts ? `${s.alerts} active alert${s.alerts > 1 ? "s" : ""}` : n ? `${n.name} is near its alarm limit` : "All readings in range";
    return { id: s.id, stage: s.stage, name: s.name, band: o ? "out" : s.alerts || n ? "slight" : "on", why };
  });

  // recommendations: open proposals, newest first, then alerts by score; at most 6
  const tagOf = (id) => (id && view.get(id)?.positionTag) || null;
  const byName = (p) => (p.actorKind === "agent" ? p.actorId : view.get(p.actorId)?.name || "a person");
  // the consequence is the alert's own when Triage has ranked it, else the caller's (opaque here); the time to limit is the
  // soonest over the asset's visible sensors, fitted over the last 24 h of the store's readings
  const soon = (id) => soonestLimit({ view, tel, at }, id);
  const extra = (x) => ({ consequence: x.consequence ?? (x.assetId && consequences[x.assetId]) ?? null, timeToLimit: soon(x.assetId) });
  const items = [
    ...[...c.proposals].sort((a, b) => String(b.created).localeCompare(String(a.created))).map((p) => ({
      kind: "proposal", id: p.id, href: "#/proposals", severity: "medium", tag: tagOf(p.assetId), title: words(p.action),
      line: `Proposed by ${byName(p)}${p.canResolve ? ". You can decide." : "."}`, at: p.created, ...extra(p) })),
    ...c.alerts.map((a) => ({ kind: "alert", id: a.id, href: `#/object/${encodeURIComponent(a.id)}`, severity: a.severity, tag: tagOf(a.assetId), title: a.title,
      line: a.consequence?.label || "Open alert", at: a.at, ...extra(a) }))
  ].slice(0, 6);
  const recommendations = { items, counts: { proposals: c.proposals.length, alerts: c.alerts.length, mine: c.proposals.filter((p) => p.canResolve).length },
    throughput: { period, label: PERIODS[period], ...throughputOf({ proposals: view.list("Proposal"), alerts: view.list("Alert"), workOrders: view.list("WorkOrder"), from, to }) } };

  // tints for the twin, by position: a high or critical alert is a fault; any other alert, or an open proposal, a watch
  const tint = {}, tintWhy = {}; // tintWhy: the words a hover card gives for the tint
  for (const x of [...c.proposals, ...c.alerts]) {
    const pos = (x.assetId && view.get(x.assetId)?.positionId) || null;
    if (pos && view.get(pos) && tint[pos] !== "fault") { tint[pos] = ["high", "critical"].includes(x.severity) ? "fault" : "watch"; tintWhy[pos] = c.alerts.includes(x) ? `alert (${x.severity})` : "proposal"; }
  }

  return { at, period, periods: Object.entries(PERIODS).map(([id, label]) => ({ id, label })), window: { from: iso(from), to: iso(to) },
    disclosure: P.synthetic ? P.disclosure || P.label : null, kpis: [output, energy, quality, availability, safety], chain, recommendations, tint, tintWhy };
}
