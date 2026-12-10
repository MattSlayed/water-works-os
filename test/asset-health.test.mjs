// Asset facts on the server (src/asset-health.mjs): health, worst reading, top alert, next due, faulted parts,
// and the way /api/plant and /api/assets/:id/model carry them, as the viewer sees them.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { HEALTH_FORMULA, timeToLimit, pastLimit, healthOf, worstReading, topAlert, nextDue, faultParts, runProfile, lastResolved } from "../src/asset-health.mjs";

// a fresh system and server per mutating test; the read-only tests share one
const boot = async () => {
  const sys = createSystem({ seed: 7 });
  const srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, path, as, body) => {
    const res = await fetch(base + path, { method, headers: { ...(as ? { "x-acting-user": as } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  return { sys, get: (path, as = "P-001") => call("GET", path, as), post: (path, body, as = "P-001") => call("POST", path, as, body), close: () => srv.close() };
};
let shared;
before(async () => { shared = await boot(); });
after(() => shared.close());
const get = (path, as) => shared.get(path, as);

test("healthOf: the formula, the band and no data", () => {
  const s = (id, value, alarmHi = null, alarmLo = null) => ({ id, name: id, unit: "u", value, alarmHi, alarmLo });
  const a = { criticality: "A" }, today = "2026-10-14";
  const h = healthOf({ asset: a, sensors: [s("S1", 5.891, 4.5), s("S2", 74, 85), s("S3", 30)], alerts: [], workOrders: [{ kind: "PM", state: "open", planned: "2026-10-20" }], today });
  assert.equal(h.score, 63); assert.equal(h.band, "fair"); assert.equal(h.weight, 1.5); assert.equal(h.formula, HEALTH_FORMULA);
  assert.deepEqual(h.deductions, [{ why: "S1 is past its alarm limit", points: 25 }]);
  assert.equal(healthOf({ asset: a, sensors: [s("S1", 5.891, 4.5)], alerts: [{ severity: "critical", state: "active" }], workOrders: [], today }).score, 3);
  assert.equal(healthOf({ asset: { criticality: "B" }, sensors: [s("S1", 5, 4.5)], alerts: [], workOrders: [{ kind: "PM", state: "open", planned: "2026-10-01" }], today }).score, 65);
  assert.equal(healthOf({ asset: a, sensors: [s("S3", 30), s("S4", null, 4)], alerts: [], workOrders: [], today }), null);
  // an asset out of service is not rated, whatever its readings and alerts say
  assert.equal(healthOf({ asset: { criticality: "A", state: "out of service" }, sensors: [s("S1", 5, 4.5)], alerts: [{ severity: "high" }], workOrders: [{ state: "open", planned: "2026-10-01" }], today }), null);
  // an isolated asset is not rated either
  assert.equal(healthOf({ asset: { criticality: "B", state: "isolated" }, sensors: [s("S2", 74, 85)], alerts: [], workOrders: [], today }), null);
  // bands and the floor
  assert.equal(healthOf({ asset: { criticality: "C" }, sensors: [s("S2", 74, 85)], alerts: [], workOrders: [], today }).band, "good");
  assert.equal(healthOf({ asset: { criticality: "A" }, sensors: [s("S1", 5, 4.5)], alerts: [{ severity: "critical" }, { severity: "high" }], workOrders: [], today }).score, 0);
  // a closed job is data, not a deduction; a late open one is
  const late = healthOf({ asset: { criticality: "C" }, sensors: [], alerts: [], workOrders: [{ state: "closed", planned: "2026-01-01" }, { state: "open", planned: "2026-10-13" }], today });
  assert.equal(late.score, 90); assert.deepEqual(late.deductions.map((d) => d.points), [10]);
  assert.equal(healthOf({ asset: { criticality: "C" }, sensors: [], alerts: [], workOrders: [{ state: "closed", planned: "2026-01-01" }], today }).score, 100);
});

test("worstReading, topAlert, nextDue and faultParts", () => {
  const s = (id, value, alarmHi = null, alarmLo = null) => ({ id, name: `n${id}`, unit: "u", value, alarmHi, alarmLo });
  assert.equal(pastLimit(s("a", 5, 4)), true); assert.equal(pastLimit(s("a", 3, 4)), false);
  assert.equal(pastLimit(s("a", 1, null, 2)), true); assert.equal(pastLimit(s("a", null, 4)), false); assert.equal(pastLimit(s("a", 5)), false);
  // worst picks the highest ratio; a null value or no limit is skipped
  assert.deepEqual(worstReading([s("a", 3, 4), s("b", 9, 10), s("c", 5), s("d", null, 4)]), { sensorId: "b", name: "nb", value: 9, unit: "u", limit: 10, side: "high", past: false });
  assert.deepEqual(worstReading([s("a", 3, 4), s("b", 2, null, 1.8)]), { sensorId: "b", name: "nb", value: 2, unit: "u", limit: 1.8, side: "low", past: false });
  // a past reading whose ratio cannot be formed (zero under a low limit, a non-positive high limit) still outranks the rest
  assert.deepEqual(worstReading([s("a", 9, 10), s("z", 0, null, 2)]), { sensorId: "z", name: "nz", value: 0, unit: "u", limit: 2, side: "low", past: true });
  assert.deepEqual(worstReading([s("a", 9, 10), s("n", -1, null, 2)]).sensorId, "n");
  assert.deepEqual(worstReading([s("a", 9, 10), s("h", 1, 0)]), { sensorId: "h", name: "nh", value: 1, unit: "u", limit: 0, side: "high", past: true });
  assert.equal(worstReading([s("z", 3, null, 2), s("y", 0, null, -1)]).sensorId, "z"); // 0 is not past a limit of -1
  assert.equal(worstReading([s("c", 5), s("d", null, 4)]), null); assert.equal(worstReading([]), null);
  // topAlert: severity, then newest
  assert.deepEqual(topAlert([{ id: "1", title: "a", severity: "medium", at: "2026-10-14" }, { id: "2", title: "b", severity: "high", at: "2026-10-01" }, { id: "3", title: "c", severity: "high", at: "2026-10-05" }]), { id: "3", title: "c", severity: "high" });
  assert.equal(topAlert([]), null);
  // nextDue
  const wo = (id, kind, state, planned) => ({ id, title: `t${id}`, kind, state, planned });
  assert.deepEqual(nextDue([wo("1", "PM", "open", "2026-10-20")], "2026-10-14"), { id: "1", title: "t1", planned: "2026-10-20", days: 6, overdue: false });
  assert.deepEqual(nextDue([wo("1", "PM", "open", "2026-10-11")], "2026-10-14"), { id: "1", title: "t1", planned: "2026-10-11", days: -3, overdue: true });
  assert.equal(nextDue([wo("1", "PM", "closed", "2026-10-20"), wo("2", "CM", "open", "2026-10-20"), wo("3", "PM", "cancelled", "2026-10-20"), wo("4", "PM", "open", null)], "2026-10-14"), null);
  assert.equal(nextDue([], "2026-10-14"), null);
  assert.equal(nextDue([wo("1", "PM", "open", "2026-11-20"), wo("2", "PM", "open", "2026-10-20")], "2026-10-14").id, "2");
  // faultParts: one entry per part, the alert before the finding; a verified finding marks nothing
  const alerts = [{ id: "A1", partId: "P1", title: "Seal leak" }, { id: "A2", partId: null, title: "x" }];
  assert.deepEqual(faultParts({ alerts, findings: [{ id: "F1", partId: "P1", verified: false, text: "wet" }] }), [{ partId: "P1", why: "alert", id: "A1", text: "Seal leak" }]);
  assert.deepEqual(faultParts({ alerts: [], findings: [{ id: "F1", partId: "P2", verified: false, text: "wet" }, { id: "F2", partId: "P3", verified: true, text: "ok" }, { id: "F3", partId: "P4", verified: false, state: "withdrawn", text: "no" }] }),
    [{ partId: "P2", why: "finding", id: "F1", text: "wet" }]);
});

test("/api/plant: each machine's top alert, worst reading and health, as the viewer sees them", async () => {
  const m = (d, tag) => d.machines.find((x) => x.tag === tag);
  const mgr = (await get("/api/plant")).json;
  assert.deepEqual(m(mgr, "HLP-B").worst, { sensorId: "SEN-HLP-B-vib_de", name: "DE vibration", value: 5.891, unit: "mm/s", limit: 4.5, side: "high", past: true });
  assert.equal(m(mgr, "HLP-B").topAlert, null); assert.equal(m(mgr, "HLP-B").health.score, 63); assert.equal(m(mgr, "HLP-B").health.band, "fair");
  assert.equal(m(mgr, "HLP-A").worst.sensorId, "SEN-HLP-A-current"); assert.equal(m(mgr, "HLP-A").worst.past, false);
  assert.equal(m(mgr, "GEN-1").health, null);
  const tech = (await get("/api/plant", "P-028")).json;
  // the placements themselves are pruned for P-028, so nothing of them, asset facts included, is sent (the brief expected the placement to stay, bare)
  for (const t of ["CHL-A", "CHL-B", "GEN-1"]) assert.equal(m(tech, t), undefined, t);
});

test("a manager-only alert reaches the manager's card and health, and no one else's", async () => {
  const t = await boot();
  try {
    t.sys.ont.upsert({ id: "ALT-T1", type: "Alert", assetId: "AST-85704", targetId: "AST-85704", zoneId: "Z07", minClearance: "manager",
      audience: null, title: "Manager-only alert", severity: "critical", evidence: [], score: null, state: "active", at: t.sys.tel.now() });
    const m = (d, tag) => d.machines.find((x) => x.tag === tag);
    const mgr = m((await t.get("/api/plant", "P-001")).json, "HLP-B"), tech = m((await t.get("/api/plant", "P-028")).json, "HLP-B");
    assert.equal(mgr.topAlert.title, "Manager-only alert"); assert.equal(mgr.health.score, 3); assert.equal(mgr.health.band, "poor");
    assert.equal(tech.topAlert, null); assert.equal(tech.health.score, 63);
    assert.equal(tech.alerts, 0);
    const model = (await t.get("/api/assets/AST-85704/model", "P-028")).json;
    assert.deepEqual(model.alerts, []); assert.equal(model.health.score, 63);
  } finally { t.close(); }
});

test("a work order and a sensor hidden from a low-clearance viewer do not touch that viewer's score", async () => {
  const t = await boot();
  try {
    const score = async (as) => (await t.get("/api/assets/AST-85704/model", as)).json.health.score;
    assert.deepEqual([await score("P-001"), await score("P-028")], [63, 63]);
    t.sys.ont.upsert({ id: "WO-T-HID", type: "WorkOrder", kind: "PM", assetId: "AST-85704", title: "late, manager only", state: "open", planned: "2026-09-01", minClearance: "manager" });
    assert.deepEqual([await score("P-001"), await score("P-028")], [48, 63], "the manager loses 15 (10 x 1.5); the technician does not see the job");
    t.sys.ont.get("SEN-HLP-B-vib_de").minClearance = "manager"; // the one sensor past its limit
    assert.deepEqual([await score("P-001"), await score("P-028")], [48, 100], "the manager keeps the vibration deduction; the technician cannot see the sensor, so none");
  } finally { t.close(); }
});

test("/api/assets/:id/model: work orders, next due, health and pinned alerts", async () => {
  const m = (await get("/api/assets/AST-85704/model")).json;
  assert.deepEqual(m.workOrders.map((w) => w.id), ["WO-26043", "WO-26005", "WO-26008", "WO-26042"]);
  assert.deepEqual(m.nextDue, { id: "WO-26043", title: "HLP-B: 6-monthly inspection and overhaul", planned: "2026-10-20", days: 6, overdue: false });
  assert.equal(m.health.score, 63); assert.deepEqual(m.alerts, []); assert.deepEqual(m.faultParts, []);
  // an asset with no sensors, work or alerts still answers: "no data", no planned job
  const g = (await get("/api/assets/AST-94429/model")).json;
  assert.equal(g.health, null); assert.equal(g.nextDue, null); assert.deepEqual([g.alerts, g.workOrders, g.faultParts], [[], [], []]);
  const t = await boot();
  try {
    const r = await t.post("/api/actions/raise_alert", { params: { targetId: "PRT-HLP-B-10", title: "Seal leak", severity: "medium" } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const p = (await t.get("/api/assets/AST-85704/model")).json;
    assert.equal(p.alerts[0].partId, "PRT-HLP-B-10");
    assert.deepEqual(p.faultParts, [{ partId: "PRT-HLP-B-10", why: "alert", id: p.alerts[0].id, text: "Seal leak" }]);
    assert.equal(p.health.score, 48); assert.equal(p.health.band, "poor");
  } finally { t.close(); }
  assert.equal((await get("/api/assets/NOPE/model")).status, 404);
  assert.equal((await get("/api/assets/AST-85704/model", null)).status, 401);
});

test("timeToLimit: a straight line to the limit, or nothing", () => {
  const at = Date.UTC(2026, 9, 14, 6), pts = (n, f) => Array.from({ length: n }, (_, i) => ({ t: new Date(at - (n - 1 - i) * 60000).toISOString(), v: f(i) }));
  const s = { id: "S", name: "Temp", unit: "u", alarmHi: 85, alarmLo: null };
  assert.deepEqual(timeToLimit(pts(241, (i) => 70 + i / 60), s), { sensorId: "S", name: "Temp", unit: "u", limit: 85, side: "high", hours: 11, windowH: 24, estimate: true });
  assert.equal(timeToLimit(pts(241, (i) => 40 - i / 60), { ...s, alarmHi: null, alarmLo: 30 }).hours, 6);
  assert.equal(timeToLimit(pts(241, (i) => 74 - i / 60), s), null, "moving away");
  assert.equal(timeToLimit(pts(241, (i) => 86 + i / 60), s), null, "already past");
  assert.equal(timeToLimit(pts(59, (i) => 70 + i / 60), s), null, "too few readings");
  assert.equal(timeToLimit(pts(241, (i) => 70 + i / 6000), s), null, "beyond a week");
  assert.equal(timeToLimit(pts(241, () => 70), s), null, "flat");
  assert.equal(timeToLimit([], s), null, "no readings");
});

test("runProfile: running and stopped against a tenth of the alarm limit, and no reading where the store has none", () => {
  const at = "2026-10-14T06:00:00.000Z", t = (i) => new Date(Date.parse(at) - (1439 - i) * 60000).toISOString();
  const s = { id: "S", name: "Motor current", unit: "A", alarmHi: 330 }, pts = Array.from({ length: 1440 }, (_, i) => ({ t: t(i), v: i < 600 ? 290 : 0 }));
  assert.deepEqual(runProfile(pts, s, { at }), { sensorId: "S", name: "Motor current", unit: "A", threshold: 33, windowH: 24, minutes: { running: 600, stopped: 840, noReading: 0 },
    segments: [{ state: "running", from: t(0), to: t(599) }, { state: "stopped", from: t(600), to: t(1439) }] });
  const gap = runProfile(pts.slice(0, 1320), s, { at });
  assert.deepEqual(gap.minutes, { running: 600, stopped: 720, noReading: 120 }); assert.deepEqual(gap.segments.at(-1), { state: "no reading", from: t(1320), to: t(1439) });
  assert.equal(runProfile(pts, { ...s, alarmHi: null }, { at }), null); assert.equal(runProfile([], null, { at }), null);
});
test("lastResolved: the latest alert resolved in the last 7 days and the work order raised from it", () => {
  const at = "2026-10-14T06:00:00.000Z", a1 = { id: "A1", title: "Vibration high", severity: "high", state: "resolved", at: "2026-10-12T00:00:00Z", resolvedAt: "2026-10-13T14:30:00.000Z" };
  const old = { id: "A0", title: "old", severity: "low", state: "resolved", resolvedAt: "2026-10-01T00:00:00Z" }, wo = { id: "WO-N0001", title: "Fix", source: "A1", state: "closed", closed: "2026-10-13" };
  assert.deepEqual(lastResolved([a1, old, { id: "A2", state: "active" }], [wo], at), { id: "A1", title: "Vibration high", severity: "high", resolvedAt: "2026-10-13T14:30:00.000Z", workOrder: { id: "WO-N0001", title: "Fix", closed: "2026-10-13" } });
  assert.equal(lastResolved([a1], [{ ...wo, state: "in_progress" }], at).workOrder, null);
  assert.equal(lastResolved([old], [], at), null);
});
test("/api/assets/:id/model: the run profile and the last resolved alert, as the viewer sees them", async () => {
  const m = (await get("/api/assets/AST-85704/model")).json;
  assert.deepEqual(m.runProfile, { sensorId: "SEN-HLP-B-current", name: "Motor current", unit: "A", threshold: 33, windowH: 24, minutes: { running: 1440, stopped: 0, noReading: 0 },
    segments: [{ state: "running", from: "2026-10-13T06:01:00.000Z", to: "2026-10-14T06:00:00.000Z" }] });
  assert.equal(m.lastResolved, null);
  assert.deepEqual((await get("/api/assets/AST-92504/model")).json.runProfile.minutes, { running: 0, stopped: 1440, noReading: 0 }); // HLP-D, standby
  assert.deepEqual((await get("/api/assets/AST-76091/model")).json.runProfile.minutes, { running: 1440, stopped: 0, noReading: 0 }); // CL-4, recorded out of service
  const gen = shared.sys.ont.list("Asset", (x) => x.positionTag === "GEN-1")[0];
  assert.equal((await get(`/api/assets/${gen.id}/model`)).json.runProfile, null);
  const t = await boot();
  try {
    t.sys.ont.upsert({ id: "ALT-R1", type: "Alert", assetId: "AST-85704", targetId: "AST-85704", zoneId: "Z07", title: "HLP-B vibration high", severity: "high", evidence: [], score: null,
      state: "resolved", at: "2026-10-13T00:00:00.000Z", resolvedAt: "2026-10-14T03:00:00.000Z" });
    t.sys.ont.upsert({ id: "WO-R1", type: "WorkOrder", assetId: "AST-85704", zoneId: "Z07", title: "Realign HLP-B", kind: "CM", state: "closed", closed: "2026-10-14", source: "ALT-R1" });
    assert.deepEqual((await t.get("/api/assets/AST-85704/model", "P-001")).json.lastResolved, { id: "ALT-R1", title: "HLP-B vibration high", severity: "high", resolvedAt: "2026-10-14T03:00:00.000Z", workOrder: { id: "WO-R1", title: "Realign HLP-B", closed: "2026-10-14" } });
    t.sys.ont.upsert({ id: "ALT-R1", type: "Alert", minClearance: "manager" });
    assert.equal((await t.get("/api/assets/AST-85704/model", "P-028")).json.lastResolved, null);
  } finally { t.close(); }
  const u = await boot();
  try {
    u.sys.tel.tick(20 * 60);
    assert.deepEqual((await u.get("/api/assets/AST-85704/model", "P-001")).json.runProfile.minutes, { running: 1320, stopped: 0, noReading: 120 });
  } finally { u.close(); }
});
test("/api/assets/:id/model: the figure's sensors map to the parts it draws, only for sensors the viewer sees", async () => {
  const m = (await get("/api/assets/AST-85704/model")).json;
  assert.deepEqual(m.figure.sensors, { "SEN-HLP-B-vib_de": "vt602", "SEN-HLP-B-temp_de": "tt612", "SEN-HLP-B-current": "it602", "SEN-HLP-B-flow": "fit602" });
  assert.equal((await get("/api/assets/AST-92504/model")).json.figure.page.includes("hlp-d"), true); // a sister keeps the source's keys
  const gen = shared.sys.ont.list("Asset", (x) => x.positionTag === "GEN-1")[0];
  assert.equal((await get(`/api/assets/${gen.id}/model`)).json.figure, null);
});
