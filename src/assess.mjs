// Assessments on a board (Industrial Canvas §6.10, plan 2b ruling 4). Each kind is one existing function over inputs
// read through the caller's view, which the route caps at the board's level. None is new maths; an input that is
// missing is named in `lacking`, never guessed.
// deps: { view, tel, read(id, window) → readHistory's reply, runtime, actor } (runtime and actor for rca only).
import { failureRisk, anomaly as anomalyFn, bandCheck, breakthroughRisk, consequence as consequenceFn, storageHours } from "./functions.mjs";

const FILTER = "Rapid gravity filter";
const OUTFLOW = "SEN-OUT-flow"; // the works' outgoing flow, as Maintenance Triage reads it

const uniq = (e) => ({ tags: [...new Set(e.tags)], sensors: [...new Set(e.sensors)] });
const result = (kind, subjectId, verdict, numbers, inputs, evidence, lacking = []) => ({ kind, subjectId, verdict, numbers, inputs, evidence: uniq(evidence), ...(lacking.length ? { lacking } : {}) });
const notEnough = (kind, subjectId, lacking, extra = {}) => ({ kind, subjectId, verdict: "not enough data", numbers: {}, inputs: [], evidence: { tags: [], sensors: [] }, lacking, ...extra });
const asset = (view, id, kind) => { const a = view.get(id); if (a?.type !== "Asset") throw new Error(`${kind} is run on an asset; ${id} is not one`); return a; };
const tagOf = (view, id) => view.get(id)?.positionTag || null;
const sensorsOf = ({ view, tel }, id) => tel.sensorsFor(id).filter((s) => view.get(s.id));
// a window of one sensor, and the input line that says where it came from
async function series(d, id, window) {
  const h = await d.read(id, window);
  // samples a day over the series' own span: a Historian drops repeated values and a window held at the replay end can
  // outrun the data, so the rate is counted from the samples, never assumed one a minute or taken from the window
  const perDay = (h.values.length - 1) / ((Date.parse(h.last) - Date.parse(h.first)) / 86400000);
  return { values: h.values, perDay: perDay > 0 && Number.isFinite(perDay) ? perDay : undefined, input: { id, window, source: h.source, from: h.from, to: h.to, ...(h.held ? { held: true } : {}), ...(h.fallback ? { fallback: h.fallback } : {}) } };
}
const latest = ({ view, tel }, id) => (view.get(id) ? tel.latest(id) : null);
const latestInput = (id, l) => ({ id, window: "latest", source: "wateros", at: l.at });

async function failure_risk(d, id, window = "7d") {
  const a = asset(d.view, id, "failure_risk"), ss = sensorsOf(d, id), tag = a.positionTag || a.id;
  // the sensors Asset Watch reads: the first vib* and temp* on the asset
  const vibS = ss.find((s) => s.key.startsWith("vib")), tempS = ss.find((s) => s.key.startsWith("temp"));
  if (!vibS) return notEnough("failure_risk", id, [`a vibration sensor on ${tag}`]);
  const vib = await series(d, vibS.id, window), temp = tempS ? await series(d, tempS.id, window) : null;
  // a trend needs two readings: one gives no rate and no slope
  if (vib.values.length < 2) return notEnough("failure_risk", id, [`at least 2 readings of ${vibS.id} over ${window}`]);
  const n = failureRisk({ vib: vib.values, temp: temp ? temp.values : [] }, vib.perDay);
  const verdict = `Failure risk ${Math.round(n.score * 100)}%${n.horizonDays != null ? ` within ${n.horizonDays} days` : ""}: ${n.drivers.join("; ") || "no driver above its threshold"}`;
  return result("failure_risk", id, verdict, n, [vib.input, ...(temp ? [temp.input] : [])], { tags: [tag], sensors: [vibS.id, ...(tempS ? [tempS.id] : [])] },
    tempS && temp.values.length ? [] : [`a bearing temperature on ${tag}`]);
}

async function anomaly(d, id, window = "24h") {
  const s = d.view.get(id);
  if (s?.type !== "Sensor") throw new Error(`anomaly is run on a sensor; ${id} is not one`);
  const h = await series(d, id, window);
  if (h.values.length < 10) return notEnough("anomaly", id, [`at least 10 readings of ${id} over ${window}`]);
  const n = anomalyFn(h.values);
  const verdict = n.flagged ? `Anomalous: the latest readings sit ${n.z} standard deviations from the window's baseline` : `Within normal variation (z ${n.z})`;
  return result("anomaly", id, verdict, n, [h.input], { tags: [tagOf(d.view, s.assetId)].filter(Boolean), sensors: [id] });
}

// each confirmed spec band on the asset against the latest field reading of the same measure
async function band_check(d, id) {
  const a = asset(d.view, id, "band_check"), tag = a.positionTag || a.id;
  const specs = d.view.list("Spec", (x) => x.assetId === id && Number.isFinite(x.lo) && Number.isFinite(x.hi));
  if (!specs.length) return notEnough("band_check", id, [`a spec band for ${tag}`]);
  const readings = d.view.list("Reading", (r) => r.assetId === id && Number.isFinite(Number(r.value)));
  const checks = [], inputs = [], lacking = [];
  for (const sp of specs) {
    const r = readings.filter((x) => String(x.measure).toLowerCase() === sp.measure.toLowerCase()).sort((x, y) => String(x.at).localeCompare(String(y.at))).at(-1);
    if (!r) { lacking.push(`a reading of ${sp.measure}`); continue; }
    checks.push({ specId: sp.id, measure: sp.measure, value: Number(r.value), unit: sp.unit, lo: sp.lo, hi: sp.hi, ...bandCheck({ band: { lo: sp.lo, hi: sp.hi, measure: sp.measure, unit: sp.unit } }, r.value) });
    inputs.push({ id: r.id, window: "latest", source: r.source || "field", at: r.at }, { id: sp.id, window: null, source: "spec" });
  }
  if (!checks.length) return notEnough("band_check", id, lacking);
  const out = checks.filter((c) => !c.inBand);
  const verdict = out.length ? `${out.length} of ${checks.length} outside band: ${out.map((c) => c.finding).join("; ")}` : `All ${checks.length} measured within band`;
  return result("band_check", id, verdict, { checks, outside: out.length }, inputs, { tags: [tag], sensors: [] }, lacking);
}

async function breakthrough_risk(d, id, window = "4h") {
  const a = d.view.get(id);
  if (a?.type !== "Asset" || a.assetClass !== FILTER) throw new Error(`breakthrough_risk is run on a filter; ${id} is not a filter`);
  // the sensors Process Watch reads: the filter's turbidity and head loss
  const ss = sensorsOf(d, id), turbS = ss.find((s) => s.key === "turb"), hlS = ss.find((s) => s.key === "headloss");
  if (!turbS) return notEnough("breakthrough_risk", id, [`a filtered-turbidity sensor on ${a.positionTag}`]);
  const turb = await series(d, turbS.id, window), hl = hlS ? await series(d, hlS.id, window) : null;
  if (turb.values.length < 2) return notEnough("breakthrough_risk", id, [`at least 2 readings of ${turbS.id} over ${window}`]);
  const n = breakthroughRisk({ turbidity: turb.values, headloss: hl ? hl.values : [] }, undefined, turb.perDay && turb.perDay / 24);
  const verdict = `Breakthrough risk ${Math.round(n.score * 100)}%${n.hoursToLimit != null ? `; ${n.hoursToLimit} h to 1 NTU` : "; turbidity not rising"}`;
  return result("breakthrough_risk", id, verdict, n, [turb.input, ...(hl ? [hl.input] : [])], { tags: [a.positionTag], sensors: [turbS.id, ...(hlS ? [hlS.id] : [])] },
    hlS && hl.values.length ? [] : [`a head-loss reading on ${a.positionTag}`]);
}

// as Maintenance Triage counts it: standby peers of the same template and stage, treated storage at today's outflow
async function consequence(d, id) {
  const a = asset(d.view, id, "consequence"), tag = a.positionTag || a.id, stage = d.view.get(a.positionId)?.stage;
  if (!stage) return notEnough("consequence", id, [`the process stage of ${tag}`]);
  const standby = d.view.list("Asset", (x) => x.template === a.template && x.id !== id && x.positionId && d.view.get(x.positionId)?.stage === stage && x.state === "standby");
  const levels = d.view.list("Asset", (x) => x.assetClass === "Reservoir").map((r) => ({ r, l: latest(d, r.levelSensor) })).filter((x) => x.l);
  const out = latest(d, OUTFLOW);
  const lacking = [...(levels.length ? [] : ["a reservoir level"]), ...(out ? [] : ["the works' outgoing flow"])];
  if (lacking.length) return notEnough("consequence", id, lacking);
  const stored = levels.reduce((s, { r, l }) => s + (l.value / 100) * r.capacityMl, 0);
  const hours = storageHours({ levelPct: 100, capacityMl: stored, demandMlPerH: out.value / 24 });
  const n = { ...consequenceFn({ redundancy: standby.length, storageHours: hours, compliance: a.criticality === "A" }), storageHours: hours, redundancy: standby.length };
  const verdict = `Consequence ${n.label}: ${n.supply}; ${hours} h of treated storage${a.criticality === "A" ? "; compliance-critical" : ""}`;
  return result("consequence", id, verdict, n, [...levels.map(({ r, l }) => latestInput(r.levelSensor, l)), latestInput(OUTFLOW, out)],
    { tags: [tag, ...standby.map((x) => x.positionTag).filter(Boolean)], sensors: [...levels.map(({ r }) => r.levelSensor), OUTFLOW] });
}

// the Root Cause agent as POST /api/rca runs it, as the (capped) actor: it leaves its usual Draft at that level
async function rca(d, id) {
  if (!d.runtime.spec("Root Cause")) return notEnough("rca", id, ["the root-cause module is not loaded"]);
  const run = d.runtime.run("Root Cause", { actingUser: d.actor, scope: { targetId: id }, chain: false, trigger: { kind: "board", by: d.actor.id } });
  const out = run.outputs.find((o) => o.action === "draft_document" && o.status === "done");
  const draft = out && d.view.get(d.view.get(out.ref)?.objects?.[0]);
  if (!draft) return notEnough("rca", id, [(run.refusals[0] || {}).reason || run.error || "a Root Cause report"]);
  const r = draft.data, ids = [r.symptom?.id, r.symptom?.sensorId, ...r.causes.flatMap((c) => [c.id, ...(c.evidence || []).map((e) => e.id)])].filter(Boolean);
  const evidence = uniq({ tags: ids.map((x) => tagOf(d.view, x)).filter(Boolean), sensors: ids.filter((x) => d.view.get(x)?.type === "Sensor") });
  const numbers = { causes: r.causes.length, rejected: r.rejected.length, topWeight: r.causes[0]?.weight ?? null };
  // the agent reads the store's history, never the Historian
  const inputs = evidence.sensors.map((s) => ({ id: s, window: null, source: "wateros" }));
  if (!r.causes.length) return { ...notEnough("rca", id, [r.why || "a cause the evidence supports"], { draftId: draft.id }), numbers, inputs, evidence };
  const top = r.causes[0];
  return { ...result("rca", id, `${top.label}: ${top.kind} cause, weight ${top.weight}${r.causes.length > 1 ? `; ${r.causes.length - 1} more` : ""}`, numbers, inputs, evidence), draftId: draft.id };
}

const KIND_FNS = { rca, failure_risk, anomaly, band_check, breakthrough_risk, consequence };
export const ASSESS_KINDS = Object.keys(KIND_FNS);
export async function assess(kind, deps, subjectId, window) {
  if (!Object.hasOwn(KIND_FNS, kind)) throw new Error(`unknown assessment ${kind}`);
  return KIND_FNS[kind](deps, subjectId, window ?? undefined);
}
