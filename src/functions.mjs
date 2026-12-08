// Function tools: models and logic exposed to people and agents alike (PRD §6.4).
// shortcut: transparent heuristics over the synthetic data; upgrade to trained models with a registry and backtests (FR-ANL-006).
import { toLocal, toLonLat, CAPACITY_MLD } from "./layout.mjs";
import { rank } from "@novatek/core/ontology.mjs";

const clamp01 = (x) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const std = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const tail = (a, f = 0.1) => a.slice(-Math.max(1, Math.floor(a.length * f)));
const head = (a, f = 0.1) => a.slice(0, Math.max(1, Math.floor(a.length * f)));
const slope = (a) => {
  const n = a.length;
  if (n < 2) return 0;
  const mx = (n - 1) / 2, my = mean(a);
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (i - mx) * (a[i] - my); den += (i - mx) ** 2; }
  return num / den;
};

export const VIB_ZONE_D = 7.1; // mm/s, ISO 10816-3 group 1 boundary used as the failure line

export function failureRisk({ vib = [], temp = [] }, samplesPerDay = 1440) {
  if (!vib.length) return { score: 0, horizonDays: null, drivers: [] };
  const vLast = mean(tail(vib)), dv = vLast - mean(head(vib));
  const tLast = temp.length ? mean(tail(temp)) : 0, dt = temp.length ? tLast - mean(head(temp)) : 0;
  const sv = clamp01((vLast - 2.5) / 4), tv = clamp01(dv / 3), st = clamp01((tLast - 62) / 20 + dt / 40);
  const score = Math.round(clamp01(0.45 * sv + 0.35 * tv + 0.2 * st) * 100) / 100;
  const drivers = [];
  if (sv > 0.2) drivers.push(`DE vibration ${vLast.toFixed(1)} mm/s`);
  if (tv > 0.2) drivers.push(`vibration rising ${dv.toFixed(1)} mm/s over the window`);
  if (st > 0.2) drivers.push(`bearing temperature ${tLast.toFixed(0)} °C`);
  const s = slope(vib) * samplesPerDay;
  const horizonDays = s > 0.01 ? Math.max(0.5, Math.round(((VIB_ZONE_D - vLast) / s) * 10) / 10) : null;
  return { score, horizonDays, drivers };
}

export function anomaly(values = [], threshold = 4) {
  if (values.length < 10) return { z: 0, flagged: false };
  const base = values.slice(0, Math.floor(values.length * 0.8));
  const m = mean(base), sd = Math.max(std(base), Math.abs(m) * 1e-3, 1e-9);
  const z = Math.round(((mean(tail(values)) - m) / sd) * 100) / 100;
  return { z, flagged: Math.abs(z) > threshold };
}

export function breakthroughRisk({ turbidity = [], headloss = [] }, limitNtu = 1.0, samplesPerHour = 60) {
  if (!turbidity.length) return { score: 0, hoursToLimit: null };
  const tLast = mean(tail(turbidity)), hLast = headloss.length ? mean(tail(headloss)) : 0;
  const score = Math.round(clamp01(0.6 * clamp01((tLast - 0.2) / 0.4) + 0.4 * clamp01((hLast - 1.8) / 0.8)) * 100) / 100;
  const s = slope(turbidity) * samplesPerHour;
  const hoursToLimit = s > 1e-4 ? Math.max(0, Math.round(((limitNtu - tLast) / s) * 10) / 10) : null;
  return { score, hoursToLimit };
}

export function storageHours({ levelPct, capacityMl, demandMlPerH }) {
  if (!demandMlPerH) return Infinity;
  return Math.round(((levelPct / 100) * capacityMl / demandMlPerH) * 10) / 10;
}

export function consequence({ redundancy = 0, storageHours: h = 24, compliance = false }) {
  const r = redundancy <= 0 ? 1 : redundancy === 1 ? 0.5 : 0.1;
  const s = clamp01((12 - h) / 12);
  const score = Math.round(clamp01(0.5 * r + 0.3 * s + (compliance ? 0.2 : 0)) * 100) / 100;
  const label = score >= 0.6 ? "high" : score >= 0.3 ? "medium" : "low";
  const supply = r >= 1 ? "no standby unit" : r >= 0.5 ? "one standby unit" : "two or more standby units";
  return { score, supply, label };
}

export function competenceCheck(person, competencies, required, onDate) {
  const mine = competencies.filter((c) => c.personId === person.id && c.competency === required.type);
  if (!mine.length) return { ok: false, reasons: [`no ${required.type} competence on record`] };
  const valid = mine.filter((c) => c.validTo >= onDate);
  if (!valid.length) {
    const last = mine.map((c) => c.validTo).sort().pop();
    return { ok: false, reasons: [`${required.type} lapsed on ${last}`] };
  }
  const best = valid.reduce((a, b) => (b.level > a.level ? b : a));
  if (best.level < (required.level || 0)) return { ok: false, reasons: [`level ${best.level} below required ${required.level}`] };
  if (required.regClass && (best.regClass || 0) < required.regClass) return { ok: false, reasons: [`process-controller class ${best.regClass} below ${required.regClass}`] };
  return { ok: true, reasons: [] };
}

// OKF v0.2 §5 fields on procedures and notes. `by` holds a role, never a person's id, so a later export names no one (POPIA).
// shortcut: one 24-month review cycle is a starting guess; set it per procedure once procedures have a named owner.
export const staleAfter = (iso) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + 24); return d.toISOString(); };
export const isStale = (o, now) => !!o.stale_after && Date.parse(now) >= Date.parse(o.stale_after);
export const reviewEvent = (person, at) => ({ by: `human:${(person && person.role) || "unknown"}`, at });
export const releasedOkf = (at, sources) => ({ status: "stable", verified: [reviewEvent({ role: "works_manager" }, at)], stale_after: staleAfter(at), sources });

// The released procedure for an asset template.
export const currentProcedure = (procedures, template) => procedures.find((p) => p.template === template && p.state === "released") || null;
// The procedure a work order follows: a survey or inspection round takes only its running checks, the steps that need no
// permit or isolation, so a vibration survey never runs the strip-down (fix wave 1, T4); null when none fits.
const SURVEY = /\b(survey|inspection round|condition monitoring)\b/i;
export function procedureFor(procedures, wo, template) {
  const proc = currentProcedure(procedures, template);
  if (!proc || !SURVEY.test(wo?.title || "")) return proc;
  const steps = proc.steps.filter((s) => !s.requires?.permit && !s.requires?.isolation);
  return steps.length ? { ...proc, steps } : null;
}

// A step that needs a permit or an isolation stays locked until both are on record; with an isolation list, every
// point on it (Phase C ruling 5).
// An expired permit still open is named as expired, so the person renews it (fix wave 3, V1).
export function stepLock(step, { permit, isolated, missing = [], unverified = [], listed = 0, clash = null, expired = [] }) {
  const r = step.requires || {};
  if ((r.permit || r.isolation) && clash) return { locked: true, reason: `Step ${step.step} is locked: ${clash}.` };
  if (r.permit && !permit && expired.length) return { locked: true, reason: `Step ${step.step} is locked: permit ${expired[0].id} expired ${String(expired[0].expires).slice(0, 16).replace("T", " ")} and covers nothing now. Renew it before step ${step.step}.` };
  if (r.permit && !permit) return { locked: true, reason: `Step ${step.step} needs an open permit to work and an applied isolation first.` };
  if (r.isolation && !isolated) return { locked: true, reason: listed && missing.length ? `Step ${step.step} needs every isolation on the list applied first: ${missing.length} of ${listed} not applied.`
    : listed && unverified.length ? `Step ${step.step} needs every isolation verified by a second person first: ${unverified.length} of ${listed} not verified.`
    : unverified.length ? `Step ${step.step} needs the isolation verified by a second person first.` : `Step ${step.step} needs the isolation recorded on the permit first.` };
  return { locked: false, reason: null };
}

// Whether a permit's isolation is in place (Phase C ruling 5): with the asset's isolation list (its IsolationPoints),
// every point applied, by its id or its text; without one, any applied isolation. Each must also be verified by a second
// person (Phase G2). missing: the points not applied; unverified: the points (or, with no list, isolations) applied, not verified.
// Only a point's latest application counts: a re-applied point needs verifying again (G2 review round 2).
export const verifiedIso = (i) => !!(i.verified || i.verifiedBy);
export const pointIso = (permit, pt) => (permit?.isolations || []).filter((i) => i.state === "applied" && ((pt.id != null && i.pointId === pt.id) || i.point === pt.point)).at(-1) || null;
export function isolationOf(permit, points = []) {
  const on = (permit?.isolations || []).filter((i) => i.state === "applied");
  const missing = points.filter((pt) => !pointIso(permit, pt)).map((pt) => pt.id);
  const unverified = points.length ? points.filter((pt) => pointIso(permit, pt) && !verifiedIso(pointIso(permit, pt))).map((pt) => pt.id) : on.filter((i) => !verifiedIso(i)).map((i) => i.isoId ?? i.point);
  return { permit: permit || null, isolated: !!permit && on.length > 0 && !missing.length && !unverified.length, missing, unverified, listed: points.length };
}
// An asset's isolation, from its open permit. Two or more open permits are never read as the first one: nothing unlocks
// and clash says why (G2 review round 2). src is the ontology or a view.
// A permit past its expiry covers nothing, though still open (fix wave 2, U0). No now given: expiry is not judged.
export const permitExpired = (p, now) => !!now && !!p.expires && Date.parse(p.expires) < Date.parse(now);
// now: the plant time; an open permit past its expiry is not the asset's permit but one of its expired (fix wave 2, U0)
export function assetIsolation(src, assetId, now = null) {
  const all = src.list("Permit", (x) => x.assetId === assetId && x.state === "open").sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const open = all.filter((p) => !permitExpired(p, now)), expired = all.filter((p) => permitExpired(p, now));
  const iso = { ...isolationOf(open[0], src.list("IsolationPoint", (x) => x.assetId === assetId)), expired };
  // the clash counts every open permit, expired or not: an expired one still open is unfinished paperwork (U0 fix round 1)
  if (all.length < 2) return { ...iso, clash: null };
  return { ...iso, isolated: false, clash: `${all.length} open permits on ${src.get(assetId)?.positionTag || assetId} (${all.map((p) => p.id).join(", ")}): close one` };
}
// A project job's isolation (it has no asset): from its project's open zone-bound permits, read as assetIsolation reads
// an asset's, expiry and clash included (fix wave 3, V1). jobIsolation picks the one a job's steps are locked by.
export function projectIsolation(src, projectId, now = null) {
  const all = src.list("Permit", (x) => x.projectId === projectId && !x.assetId && x.state === "open").sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const iso = { ...isolationOf(all.filter((p) => !permitExpired(p, now))[0]), expired: all.filter((p) => permitExpired(p, now)) };
  return all.length < 2 ? { ...iso, clash: null } : { ...iso, isolated: false, clash: `${all.length} open permits on ${projectId} (${all.map((p) => p.id).join(", ")}): close one` };
}
export const jobIsolation = (src, ex, now = null) => (!ex.assetId && ex.projectId ? projectIsolation(src, ex.projectId, now) : assetIsolation(src, ex.assetId, now));
// The open permits with no asset that still cover an asset (fix wave 1, T3): a project's permit, zone-bound, on the asset
// its project targets (covers "project"), or any such permit in the asset's zone (covers "zone"). assetIsolation keeps
// reading the asset's own permit only, so step locks and write caps keep their meaning.
// now: the plant time; a permit past its expiry is never cover (fix wave 2, U0). expired: true lists those instead.
export function coveringPermits(src, asset, now = null, { expired = false } = {}) {
  const targets = (pid) => [...(src.get(pid)?.assetIds || []), ...(src.links?.(pid, { rel: "TARGETS", dir: "out" }) || []).map((l) => l.to)];
  return src.list("Permit", (p) => !p.assetId && p.state === "open" && permitExpired(p, now) === expired).map((p) => ({ p, covers: p.projectId && targets(p.projectId).includes(asset.id) ? "project" : asset.zoneId && p.zoneId === asset.zoneId ? "zone" : null }))
    .filter((x) => x.covers).sort((a, b) => String(a.p.id).localeCompare(String(b.p.id)));
}
// The open permits past expiry on an asset or covering it, as { p, covers: "asset" | "project" | "zone" }
export const expiredPermits = (src, asset, now) => [...assetIsolation(src, asset.id, now).expired.map((p) => ({ p, covers: "asset" })), ...coveringPermits(src, asset, now, { expired: true })];

// The hazard competence a zone asks of anyone working in it (level 1), as the Zone Guard checks presence.
// shortcut: chemical (Z03, Z09) and electrical (Z10) are not gated: the seed holds no competence for them beyond the
// electrician's trade; add one here when HR records it.
export const HAZARD_COMPETENCE = { chlorine: "gas-safety:chlorine", "confined-space": "confined-space" };

// Whether a person qualifies for a job (G2 review round 3): the job's trade and the zone's hazard competence (level 1).
// The Scheduler and the action gate both ask this. need: the first competence not held.
export function qualifies(person, competencies, { asset, zone, wo }, onDate) {
  const hazard = HAZARD_COMPETENCE[zone?.hazard];
  for (const need of [jobCompetence(asset, wo), hazard && { type: hazard, level: 1 }].filter(Boolean)) {
    const chk = competenceCheck(person, competencies, need, onDate);
    if (!chk.ok) return { ok: false, need, reasons: chk.reasons };
  }
  return { ok: true, need: null, reasons: [] };
}
// Whether an assignment may grant a person sight of a work order they can't see (G2 review round 3): only the zone is
// lifted, so the work order's own level and audience must already admit them.
export const grantable = (person, wo) => rank(wo.minClearance) <= rank(person.clearance) && (!wo.audience || wo.audience.includes(person.id));

// The competence a job asks of its assignee: the asset's trade, level 3 for a P1 (the Scheduler's rule, Phase G2); null
// for the lab's raw-water sampling round, which is no trade's. Project jobs are seeded, not started from a work order.
// shortcut: one trade per template; a job of another trade on the same asset needs a field on the work order.
export const TRADE_FOR = { centrifugal_pump: "millwright", blower: "millwright", clarifier_drive: "millwright", dosing_pump: "fitter" };
export const jobCompetence = (asset, wo) => (asset?.template === "raw_sampling" ? null : { type: `trade:${TRADE_FOR[asset?.template] || "fitter"}`, level: wo.priority === "P1" ? 3 : 2 });

// An analyser whose calibration certificate the Blue Drop pack checks (REQ-BD-CAL); the job brief uses the same test.
export const isAnalyser = (s) => !!s.processUnitId && /turb|cl|ph/.test(s.key) && !s.id.startsWith("SEN-RAW");

// Where a field reading sits against a part's band; the finding text is what a deviation records.
export function bandCheck(part, value) {
  const { lo, hi, measure, unit } = part.band;
  const v = Number(value);
  const inBand = v >= lo && v <= hi;
  const side = inBand ? null : v > hi ? "over" : "under";
  const by = inBand ? 0 : Math.round(Math.abs(v - (v > hi ? hi : lo)) * 1000) / 1000;
  return { inBand, side, by, finding: inBand ? `${measure} ${v} ${unit}, within the band ${lo}–${hi}` : `${measure} ${v} ${unit}, ${by} ${unit} ${side} the band ${lo}–${hi}` };
}

const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// How work goes per step, for one person or one procedure (design §6.1 Performance). Never ranks people.
export function performanceFor(scope, executions, procedures, issues, notes) {
  const byPerson = !!scope.personId;
  const mine = (e) => (byPerson ? e.personId === scope.personId : e.procedureId === scope.procedureId);
  const done = executions.filter((e) => e.state === "done" && mine(e));
  const procIds = byPerson ? [...new Set(done.map((e) => e.procedureId))] : [scope.procedureId];
  const steps = [];
  for (const pid of procIds) {
    const proc = procedures.find((p) => p.id === pid);
    if (!proc) continue;
    const runs = done.filter((e) => e.procedureId === pid);
    for (const st of proc.steps) {
      const med = median(runs.map((e) => (e.steps.find((x) => x.step === st.step) || {}).minutes).filter(Number.isFinite));
      steps.push({
        procedureId: pid, step: st.step, text: st.text, expected: st.expectedMinutes, median: med, ratio: med == null ? null : Math.round((med / st.expectedMinutes) * 100) / 100,
        notes: notes.filter((n) => n.procedureId === pid && n.step === st.step && (!byPerson || n.authorId === scope.personId)).length,
        issues: issues.filter((i) => i.procedureId === pid && i.step === st.step && (!byPerson || i.raisedBy === scope.personId)).length
      });
    }
  }
  // first time right: no reading out of band and no issue raised against the job's work order
  const right = done.filter((e) => !e.steps.some((s) => s.inBand === false) && !issues.some((i) => i.workOrderId && i.workOrderId === e.workOrderId));
  return {
    executions: done.length, steps, firstTimeRight: done.length ? Math.round((right.length / done.length) * 100) / 100 : null,
    issuesRaised: issues.filter((i) => (byPerson ? i.raisedBy === scope.personId : i.procedureId === scope.procedureId)).length,
    notesContributed: notes.filter((n) => (byPerson ? n.authorId === scope.personId : n.procedureId === scope.procedureId)).length
  };
}

// Where a project stands, from its claims (a claim is the contractor's word, not a confirmation).
export function projectStatus(project, claims, issues, now) {
  const lastReportAt = claims.filter((c) => c.projectId === project.id && c.state !== "withdrawn").map((c) => c.at).sort().pop() || null;
  const days = lastReportAt ? Math.floor((Date.parse(now) - Date.parse(lastReportAt)) / 86400000) : null;
  const ms = project.milestones || [];
  const today = String(now).slice(0, 10);
  return {
    lastReportAt, daysSinceReport: days, quiet: days != null && days >= 3, end: project.end,
    milestones: { total: ms.length, claimed: ms.filter((m) => m.claimedAt).length, confirmed: ms.filter((m) => m.confirmedAt).length },
    overdue: ms.filter((m) => m.due < today && !m.confirmedAt).map((m) => m.id),
    openIssues: issues.filter((i) => i.projectId === project.id && !["done", "dropped"].includes(i.state)).length
  };
}

// The parts a step's text names: by full name, or by the last word of the name ("sleeve" -> Shaft sleeve).
export function partNamesIn(text, names) {
  const t = String(text).toLowerCase();
  return names.filter((n) => { const w = n.toLowerCase().split(/[\s-]+/).pop(); return t.includes(n.toLowerCase()) || (w.length >= 4 && new RegExp(`\\b${w}`).test(t)); });
}
// The step free text is about (Phase E rulings 7-8): "step 8" when it says so, else the procedure step naming most of the
// parts it names, by whole name or by a last word of six letters or more ("sleeve", not "guard" or "motor"). parts are
// the asset's; the part is one of them. { partId, step }, both null when nothing is named.
export function stepNamed(proc, parts, text) {
  const t = String(text).toLowerCase(), hit = (w) => new RegExp(`\\b${w.toLowerCase()}s?\\b`).test(t), last = (n) => n.split(" ").at(-1);
  const names = [...new Set((proc?.steps || []).flatMap((s) => s.partNames))].filter((n) => ((n.includes(" ") || n.length >= 6) && hit(n)) || (last(n).length >= 6 && hit(last(n))));
  const said = (proc?.steps || []).find((s) => s.step === Number(/\bstep (\d+)\b/.exec(t)?.[1]));
  const st = said || (names.length ? [...proc.steps].sort((a, b) => b.partNames.filter((n) => names.includes(n)).length - a.partNames.filter((n) => names.includes(n)).length || a.step - b.step)[0] : null);
  const name = st && (st.partNames.find((n) => names.includes(n)) || (said && said.partNames[0]));
  return { partId: (name && parts.find((p) => p.name === name)?.id) || null, step: st ? st.step : null };
}
// What a step needs before it can be signed off, from its text: a permit and isolation, and a reading for a measured part.
export function stepRequires(text, intrusive, partNames, bandOf) {
  const gated = !!intrusive || /permit to work/i.test(text);
  const banded = /measure/i.test(text) && partNames.find((n) => bandOf(n));
  const b = banded && bandOf(banded);
  return { permit: gated, isolation: gated, reading: b ? { partName: banded, measure: b.measure, unit: b.unit } : null };
}

// ---------- Process graph over the current released plant model (design §4.6) ----------
// Nodes: plant Structures, and machines keyed by their Position id. Edges: causal Lines (flow), dosing lines
// (injection, acting on all the water at the injection point) and machine-in-structure (contains).
// Intermittent lines (backwash, filter-to-waste) are walked only in mode "backwash"; recycle edges are marked, never crossed.
export function graphFrom(objects) {
  const nodes = new Map(), out = new Map(), inc = new Map(), alias = new Map();
  const add = (e) => { (out.get(e.from) || out.set(e.from, []).get(e.from)).push(e); (inc.get(e.to) || inc.set(e.to, []).get(e.to)).push(e); };
  for (const o of objects) if (o.type === "Structure") { nodes.set(o.id, o); if (o.positionId) alias.set(o.positionId, o.id); }
  for (const o of objects) if (o.type === "MachinePlacement") {
    const id = o.positionId || o.id;
    nodes.set(id, o);
    if (id !== o.id) alias.set(o.id, id);
    if (nodes.has(o.structureId)) add({ from: id, to: o.structureId, kind: "contains", split: null, mode: "continuous", recycle: false });
  }
  for (const l of objects) if (l.type === "Line" && l.causal && nodes.has(l.fromId)) {
    const to = l.injectionAt ? l.fromId.replace(/STR-.*$/, `STR-${l.injectionAt}`) : l.toId;
    if (!nodes.has(to)) continue;
    add({ from: l.fromId, to, kind: l.injectionAt ? "injection" : "flow", lineId: l.id, split: l.splitFraction ?? null, mode: l.mode, recycle: !!l.recycle, length: l.length || 0, pumped: !!l.pumped });
  }
  return { nodes, out, in: inc, alias };
}

const live = (edges, mode) => (edges || []).filter((e) => mode === "backwash" || e.mode !== "intermittent");
const flowTotal = (edges) => edges.filter((e) => e.kind === "flow").reduce((s, e) => s + (e.split || 0), 0);

// Sets with shares: the fraction of the node's water that passed through each item (flow), or 1 for a dose or a
// machine acting on all of it. Every path keeps its own visited set, and recycle edges stop the walk.
function walk(start, g, up, { depth = 20, mode = "normal" } = {}) {
  let id0 = g.alias.get(start) || start;
  const n0 = g.nodes.get(id0);
  if (up && n0 && n0.type === "MachinePlacement" && g.nodes.has(n0.structureId)) id0 = n0.structureId; // what feeds a machine is what feeds its structure
  const res = new Map();
  const step = (id, share, d, seen) => {
    if (d >= depth) return;
    const edges = live((up ? g.in : g.out).get(id), mode), total = flowTotal(edges);
    for (const e of edges) {
      const next = up ? e.from : e.to;
      if (seen.has(next)) continue;
      const s = share * (e.kind === "flow" ? (total ? (e.split || 0) / total : 0) : 1);
      const r = res.get(next) || res.set(next, { id: next, share: 0 }).get(next);
      r.share += s;
      if (e.recycle) { r.recycle = true; continue; }
      step(next, s, d + 1, new Set(seen).add(next));
    }
  };
  step(id0, 1, 0, new Set([id0]));
  // a dose reaching the node by two routes still acts on all of its water: shares cap at 1
  return [...res.values()].map((r) => ({ ...r, share: Math.round(Math.min(1, r.share) * 1e4) / 1e4 }));
}
export const upstreamOf = (id, g, opts) => walk(id, g, true, opts);
export const downstreamOf = (id, g, opts) => walk(id, g, false, opts);

export function processPaths(from, to, g, { limit = 10, depth = 20, mode = "normal" } = {}) {
  const a = g.alias.get(from) || from, b = g.alias.get(to) || to, paths = [];
  const dfs = (id, path) => {
    if (paths.length >= limit) return;
    if (id === b) return void paths.push(path);
    if (path.length > depth) return;
    for (const e of live(g.out.get(id), mode)) if (!e.recycle && !path.includes(e.to)) dfs(e.to, [...path, e.to]);
  };
  dfs(a, [a]);
  return paths;
}

// Residence-time classes [onset, tail] as multiples of t = V/(Q·share): T10 baffling factors after the EPA classes
// (clarifier 0.4, contact tank 0.5), a mixed flash-mix tank, staged flocculation, a filter's supernatant over a plug-flow
// bed, and the reservoir's exponential response (onset 0.1·t, tail 3·t). Unlisted structures are treated as plug flow.
const RTD = { flash_mix: [0.1, 2.3], flocculator: [0.3, 1.7], clarifier_circular: [0.4, 1.8], filter_bed: [0.2, 1.6], contact_tank: [0.5, 1.5], reservoir_covered: [0.1, 3] };
export function travelWindow(path, g, { flowMlD = CAPACITY_MLD, lagMin = 0 } = {}) {
  const Q = (flowMlD * 1000) / 24, speed = flowMlD / CAPACITY_MLD; // line velocity 1.0 m/s gravity, 2.0 m/s pumped, at design flow
  let on = 0, mean = 0, tl = 0;
  path.forEach((id, i) => {
    const e = i > 0 && (g.out.get(path[i - 1]) || []).find((x) => x.to === id);
    if (e && e.length) { const t = e.length / ((e.pumped ? 2 : 1) * speed) / 3600; on += t; mean += t; tl += t; }
    const n = g.nodes.get(id);
    if (n && n.type === "Structure" && n.volumeM3) {
      const thru = flowTotal(live(g.in.get(id), "normal")) || 1, t = n.volumeM3 / (Q * thru), [fo, ft] = RTD[n.kind] || [1, 1];
      on += fo * t; mean += t; tl += ft * t;
    }
  });
  const r = (h) => Math.round((h + lagMin / 60) * 100) / 100;
  return { onsetH: r(on), meanH: r(mean), tailH: r(tl), basis: `design volumes at Q=${flowMlD} ML/d (${Math.round(Q)} m³/h); onset and tail from residence-time classes; lines at 1.0 m/s gravity, 2.0 m/s pumped scaled to flow; sample lag ${lagMin} min` };
}

// The first sample that leaves the baseline by more than rel × the baseline median. With a period (a known duty
// cycle such as a filter run), each sample is compared with the one a period earlier, so the cycle itself is not an onset.
export function onsetMinute(values = [], { baseline = 120, rel = 0.25, period } = {}) {
  if (values.length <= baseline) return null;
  const med = median(values.slice(0, baseline)), tol = rel * (Math.abs(med) || 1);
  for (let i = Math.max(baseline, period || 0); i < values.length; i++) if (Math.abs(values[i] - (period ? values[i - period] : med)) > tol) return i;
  return null;
}

// ---------- Spatial functions (Region design §4.1): WGS84 [lon, lat], a local flat projection on the plant origin ----------
const segDist = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
  return { d: Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)), t };
};
export const distanceM = (a, b) => { const p = toLocal(a), q = toLocal(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); };

// Inside a Polygon (first ring); a point on an edge or vertex counts as inside.
export function within(point, polygon) {
  const ring = (polygon && polygon.coordinates && polygon.coordinates[0] || []).map(toLocal), p = toLocal(point);
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (segDist(p, a, b).d < 0.01) return true;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

// The nearest point on a line: distance off the line, distance along it from the start, and the segment index.
export function nearestAlong(coords, point) {
  const pts = coords.map(toLocal), p = toLocal(point);
  let best = { distanceM: Infinity, alongM: 0, index: 0 }, run = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const { d, t } = segDist(p, pts[i], pts[i + 1]), len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (d < best.distanceM) best = { distanceM: d, alongM: run + t * len, index: i };
    run += len;
  }
  return best;
}

// The objects inside an area: anything with lat/lon, a Point geometry, or a site-metre centre. Unknown areas give [].
export function objectsIn(ont, areaId, types = null) {
  const area = ont.get(areaId);
  if (!area || !area.geometry || area.geometry.type !== "Polygon" || (types && !types.length)) return [];
  const where = (o) => (Number.isFinite(o.lat) && Number.isFinite(o.lon) ? [o.lon, o.lat] : o.geometry && o.geometry.type === "Point" ? o.geometry.coordinates : Array.isArray(o.centre) ? toLonLat(o.centre) : null);
  return ont.list(null, (o) => o.id !== areaId && (!types || types.includes(o.type))).filter((o) => { const p = where(o); return p && within(p, area.geometry); });
}
