// The Root Cause module over a stub ctx and a hand-built released model: the industry facts come from a test profile
// (what flows is air, one source sensor, no duty cycle) and the travel window from a stub function.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadExtensions, FUNCTIONS, PROFILES } from "@novatek/core";
import { rootCause, outcomeOf } from "../rca.mjs";

loadExtensions([{ id: "test-air", functions: { travelWindow: () => ({ onsetH: 1, meanH: 2, tailH: 3 }) },
  profiles: { "root-cause": { carrier: "air", carried: /-dust$/,
    source: { sensorId: "SEN-SRC-dust", label: "Intake dust", rise: "Intake dust rise", note: "intake dust", baselineMin: 1440, periodMin: 1440 },
    plume: { kind: "plume", label: (area, status) => `Dust cloud in the ${area} (${status})` } } } }]);

const N = 4000, T0 = Date.parse("2026-01-01T00:00:00Z"), NOW = new Date(T0 + (N - 1) * 60000).toISOString();
const step = (at, lo = 1, hi = 5) => Array.from({ length: N }, (_, i) => (at !== null && i >= at ? hi : lo));

// a stub ctx over a list of objects and one sample per minute ending now
function ctxOf({ model = true, series = {}, siblings = 0 } = {}) {
  const objs = [
    ...(model ? [{ id: "M", type: "PlantModel", status: "released" }] : []),
    { id: "M:STR-IN", type: "Structure", modelId: "M", zoneId: "Z1" },
    { id: "M:STR-B", type: "Structure", modelId: "M", zoneId: "Z1", positionId: "POS-1" },
    { id: "M:L1", type: "Line", modelId: "M", causal: true, fromId: "M:STR-IN", toId: "M:STR-B", splitFraction: 1, mode: "continuous" },
    { id: "PU-1", type: "ProcessUnit", zoneId: "Z1" },
    { id: "SEN-SRC-dust", type: "Sensor", processUnitId: "PU-1" },
    ...[1, 2, 3].slice(0, 1 + siblings).flatMap((k) => [
      { id: `POS-${k}`, type: "Position", stage: "S" },
      { id: `A-${k}`, type: "Asset", positionId: `POS-${k}`, positionTag: `T${k}`, template: "fan", assetClass: "Fan" },
      { id: `SEN-T${k}-dust`, type: "Sensor", assetId: `A-${k}` }, { id: `SEN-T${k}-vib`, type: "Sensor", assetId: `A-${k}` }]),
    { id: "ALR-1", type: "Alert", assetId: "A-1", state: "active", at: NOW, evidence: ["SEN-T1-dust"] }
  ];
  const vals = (id) => series[id] || step(null);
  return {
    now: NOW,
    get: (id) => objs.find((o) => o.id === id) || null,
    list: (type, pred = () => true) => objs.filter((o) => (!type || o.type === type) && pred(o)),
    latest: (id) => (objs.some((o) => o.id === id && o.type === "Sensor") ? { at: NOW, value: vals(id).at(-1) } : null),
    history: (id, n) => vals(id).slice(-n),
    sensorsFor: (assetId) => objs.filter((o) => o.type === "Sensor" && o.assetId === assetId)
  };
}

test("a source rise inside the travel window is a contributing cause, labelled by the profile", () => {
  const r = rootCause(ctxOf({ series: { "SEN-T1-dust": step(3500), "SEN-SRC-dust": step(3380) } }), { targetId: "ALR-1" });
  assert.equal(r.verdict, "explained");
  const c = r.causes.find((x) => x.id === "SEN-SRC-dust");
  assert.deepEqual([c.label, c.kind], ["Intake dust rise", "contributing"]);
  assert.match(c.evidence[0].note, /^intake dust rose 120 min before T1; travel window 1–3 h$/);
  assert.deepEqual(r.window, { onsetH: 1, meanH: 2, tailH: 3 });
  assert.ok(r.causes.some((x) => x.id === "A-1" && x.kind === "local"));
});

test("a source rise after the symptom is rejected as too late", () => {
  const r = rootCause(ctxOf({ series: { "SEN-T1-dust": step(3500), "SEN-SRC-dust": step(3550) } }), { targetId: "ALR-1" });
  assert.deepEqual(r.rejected.find((x) => x.id === "SEN-SRC-dust"), { id: "SEN-SRC-dust", label: "Intake dust", reason: "too late: its onset came 50 min after T1's" });
});

test("two siblings with the same onset reject the local cause and name the peers", () => {
  const r = rootCause(ctxOf({ siblings: 2, series: { "SEN-T1-dust": step(3500), "SEN-T2-dust": step(3510), "SEN-T3-dust": step(3490) } }), { targetId: "ALR-1" });
  const x = r.rejected.find((y) => y.id === "A-1");
  assert.equal(x.reason, "2 siblings (T2, T3) show the same onset: a common cause, not a local one");
  assert.deepEqual(x.peers, ["A-2", "A-3"]);
});

test("a sensor the profile does not carry: upstream air cannot cause it", () => {
  const r = rootCause(ctxOf({ series: { "SEN-T1-vib": step(3500) } }), { targetId: "SEN-T1-vib" });
  assert.deepEqual(r.rejected[0], { id: "upstream", label: "Upstream air", reason: "SEN-T1-vib is not a air-quality measure; upstream air cannot cause it" });
});

test("insufficient evidence without a released model, a travel window or a profile", () => {
  const ctx = ctxOf({ series: { "SEN-T1-dust": step(3500) } });
  assert.deepEqual([rootCause(ctxOf({ model: false }), { targetId: "ALR-1" })].map((r) => [r.verdict, r.why]), [["Insufficient evidence", "no released plant model"]]);
  const tw = FUNCTIONS.travelWindow, prof = PROFILES["root-cause"];
  try {
    delete FUNCTIONS.travelWindow;
    assert.deepEqual(((r) => [r.verdict, r.why])(rootCause(ctx, { targetId: "ALR-1" })), ["Insufficient evidence", "the pack gives no travel window"]);
    FUNCTIONS.travelWindow = tw;
    delete PROFILES["root-cause"];
    assert.deepEqual(((r) => [r.verdict, r.why])(rootCause(ctx, { targetId: "ALR-1" })), ["Insufficient evidence", "the pack gives no root-cause profile"]);
  } finally { FUNCTIONS.travelWindow = tw; PROFILES["root-cause"] = prof; }
});

test("outcomeOf: a series that settles back within 25 % is Effective", () => {
  const values = step(3000).map((v, i) => (i >= 3420 ? 1.1 : v)), ctx = ctxOf({ series: { "SEN-T1-dust": values } });
  ctx.get = ((get) => (id) => (id === "DRF-1" ? { id, data: { symptom: { sensorId: "SEN-T1-dust", onsetAt: new Date(T0 + 3000 * 60000).toISOString() } } } : get(id)))(ctx.get);
  assert.equal(outcomeOf(ctx, { reportId: "DRF-1", actionAt: new Date(T0 + 3400 * 60000).toISOString(), windowH: 1 }), "Effective");
});
