// The class view (src/asset-classes.mjs, GET /api/assets/classes): per asset class, alerts by severity, work-order states,
// cycle times, service due and health, through the viewer's clearance-pruned view.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { classSummary, statusByClass, dueSoon, DUE_WITHIN } from "../src/asset-classes.mjs";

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

test("classSummary: severity and state counts, cycle times from requested or planned, service due and overdue", () => {
  const a = (id, c, crit) => ({ id, assetClass: c, positionTag: id, name: id, state: "running", criticality: crit, hero: false });
  const wo = (id, assetId, o) => ({ id, assetId, kind: "PM", state: "closed", ...o });
  const out = classSummary({
    assets: [a("A1", "Zed", "A"), a("A2", "Zed", "B"), a("A3", "Alpha", "C")],
    alerts: [{ id: "AL1", assetId: "A1", severity: "high", state: "active", at: "2026-10-01T00:00:00Z" }, { id: "AL2", assetId: "A1", severity: "high", state: "resolved", at: "2026-10-01T00:00:00Z" }, { id: "AL3", assetId: "A3", severity: "low", state: "active" }],
    workOrders: [
      wo("W1", "A1", { planned: "2026-10-01", closed: "2026-10-04" }), wo("W2", "A1", { planned: "2026-10-01", closed: "2026-10-02" }),
      wo("W3", "A2", { requested: "2026-09-30T00:00:00Z", closed: "2026-10-02" }),
      wo("W4", "A2", { closed: "2025-01-01", planned: "2025-01-01" }), // before the window
      wo("W5", "A1", { state: "open", planned: "2026-10-20", title: "Inspect" }), wo("W6", "A2", { state: "open", planned: "2026-10-10" }), wo("W7", "A2", { state: "requested", kind: "CM", requested: "2026-10-02T00:00:00Z", source: "AL1" })
    ],
    health: { A1: { score: 63, band: "fair", deductions: [] }, A2: null }, today: "2026-10-14", days: 365
  });
  assert.deepEqual(out.map((c) => c.assetClass), ["Zed", "Alpha"]); // Zed has a fair asset and an alert
  const z = out[0];
  assert.equal(z.total, 2); assert.deepEqual(z.criticality, { A: 1, B: 1, C: 0 });
  assert.deepEqual(z.alerts, { critical: 0, high: 1, medium: 0, low: 0 });
  assert.deepEqual(z.workOrders, { requested: 1, open: 2, scheduled: 0, in_progress: 0 });
  assert.deepEqual(z.cycle.workOrderToClosed, { medianDays: 2, n: 3, fromPlanned: 2 }); // 3 and 1 days from planned, 2 from requested; W4 closed before the window
  assert.deepEqual(z.cycle.alertToWorkOrder, { medianHours: 24, n: 1 }); // AL1 at 1 Oct, W7 requested 2 Oct
  assert.deepEqual(z.service, { due: 1, overdue: 1, dueWithinDays: 14 });
  assert.deepEqual(z.rows.find((r) => r.id === "A1"), { id: "A1", tag: "A1", name: "A1", state: "running", criticality: "A", hero: false, health: { score: 63, band: "fair" }, lastService: "2026-10-04", next: { id: "W5", title: "Inspect", planned: "2026-10-20", days: 6, overdue: false } });
  assert.equal(z.rows.find((r) => r.id === "A2").health, null);
  assert.equal(out[1].cycle.workOrderToClosed.medianDays, null);
  // a shorter window drops what closed before it
  assert.equal(classSummary({ assets: [a("A2", "Zed", "B")], alerts: [], workOrders: [wo("W4", "A2", { closed: "2026-06-01", planned: "2026-05-30" })], health: {}, today: "2026-10-14", days: 90 })[0].cycle.workOrderToClosed.n, 0);
});

test("seed 7, the works manager, a year: the pump class", async () => {
  const r = (await get("/api/assets/classes")).json, c = r.classes.find((x) => x.assetClass === "Horizontal split-case pump");
  assert.equal(r.days, 365); assert.equal(c.total, 11); assert.deepEqual(c.criticality, { A: 8, B: 3, C: 0 });
  assert.deepEqual(c.alerts, { critical: 0, high: 0, medium: 0, low: 0 });
  assert.deepEqual(c.cycle, { alertToWorkOrder: { medianHours: null, n: 0 }, workOrderToClosed: { medianDays: 3, n: 24, fromPlanned: 24 } });
  assert.deepEqual(c.service, { due: 1, overdue: 0, dueWithinDays: 14 });
  const hlpB = c.rows.find((x) => x.tag === "HLP-B");
  assert.deepEqual(hlpB.health, { score: 63, band: "fair" }); assert.equal(hlpB.lastService, null); assert.equal(hlpB.next.days, 6);
  const dosing = r.classes.find((x) => x.assetClass === "Diaphragm dosing pump");
  assert.equal(dosing.workOrders.in_progress, 1); assert.equal(dosing.cycle.workOrderToClosed.medianDays, 6);
  assert.equal(r.classes.find((x) => x.assetClass === "Clarifier scraper drive").rows.find((x) => x.tag === "CL-3").lastService, "2026-08-10");
});

test("a raised alert counts in its class; hidden classes never appear", async () => {
  const t = await boot();
  try {
    const raised = await t.post("/api/actions/raise_alert", { params: { targetId: "AST-85704", title: "HLP-B vibration high", severity: "high" } });
    assert.equal(raised.status, 200, JSON.stringify(raised.json));
    const pumps = (await t.get("/api/assets/classes")).json.classes.find((x) => x.assetClass === "Horizontal split-case pump");
    assert.equal(pumps.alerts.high, 1);
    const hidden = (await t.get("/api/assets/classes", "P-028")).json, names = hidden.classes.map((x) => x.assetClass);
    assert.ok(!names.includes("Chlorinator") && !names.includes("Diesel generator"), names.join());
    const visible = (await t.get("/api/objects?type=Asset", "P-028")).json.map((x) => x.id);
    for (const c of hidden.classes) for (const row of c.rows) assert.ok(visible.includes(row.id), row.id);
  } finally { t.close(); }
});

test("the route: 400 for a bad window, 401 with no acting person", async () => {
  for (const d of ["7", "abc", "-1", ""]) assert.equal((await get(`/api/assets/classes?days=${d}`)).status, 400, d);
  for (const d of [30, 90, 365]) assert.equal((await get(`/api/assets/classes?days=${d}`)).json.days, d);
  assert.equal((await get("/api/assets/classes", null)).status, 401);
});

test("lensSaid: the counts in words, health said to be derived", async () => {
  const { lensSaid, HEALTH_TINT } = await import("../web/asset-views.js");
  assert.deepEqual(HEALTH_TINT, { poor: "fault", fair: "watch" });
  const d = (await get("/api/plant")).json, o = (await get("/api/overview")).json; // seed 7, P-001
  assert.ok(lensSaid("asset", d.machines, o).startsWith("Asset view: 0 poor, 1 fair, 18 good, 3 not rated or no data."));
  assert.ok(lensSaid("asset", d.machines, o).includes("Health is derived"));
  assert.equal(lensSaid("operations", d.machines, o), "Operations view: 1 machine tinted for an alert or a proposal; 3 proposals and 1 alert open.");
});

test("classSummary sorts worst first: poor assets, then alerts by severity, then fair assets, then name", () => {
  const a = (id, c) => ({ id, assetClass: c, positionTag: id, name: id, state: "running" });
  const al = (id, assetId, severity) => ({ id, assetId, severity, state: "active" });
  const out = classSummary({
    assets: [a("A1", "Alpha"), a("B1", "Bravo"), a("C1", "Charlie"), a("D1", "Delta"), a("E1", "Echo"), a("F1", "Foxtrot")],
    alerts: [al("L1", "B1", "medium"), al("L2", "C1", "high"), al("L3", "D1", "high"), al("L4", "D1", "low")],
    workOrders: [], today: "2026-10-14", days: 90,
    health: { A1: { score: 90, band: "good" }, B1: { score: 90, band: "good" }, C1: { score: 90, band: "good" }, D1: { score: 90, band: "good" }, E1: { score: 20, band: "poor" }, F1: { score: 60, band: "fair" } }
  });
  assert.deepEqual(out.map((c) => c.assetClass), ["Echo", "Delta", "Charlie", "Bravo", "Foxtrot", "Alpha"]);
});

test("the seed's class view lists the class holding HLP-B first", async () => {
  const j = (await get("/api/assets/classes")).json;
  assert.equal(j.classes[0].assetClass, "Horizontal split-case pump");
  assert.ok(j.classes[0].rows.some((r) => r.tag === "HLP-B"));
});

test("an out-of-service asset is not rated: CL-4 has no health and the lens counts it with no data", async () => {
  const cl4 = (await get("/api/assets/classes")).json.classes.flatMap((c) => c.rows).find((r) => r.tag === "CL-4");
  assert.equal(cl4.state, "out of service"); assert.equal(cl4.health, null);
  const m = (await get(`/api/assets/${cl4.id}/model`)).json;
  assert.equal(m.health, null);
});

test("statusByClass and dueSoon", () => {
  assert.deepEqual(statusByClass([{ assetClass: "B", state: "running" }, { assetClass: "A", state: "standby" }, { assetClass: "B", state: "running" }, { state: "running" }]),
    [{ assetClass: "A", total: 1, states: { standby: 1 } }, { assetClass: "B", total: 2, states: { running: 2 } }, { assetClass: "Unclassified", total: 1, states: { running: 1 } }]);
  const assets = [{ id: "A1", positionTag: "T1" }, { id: "A2", name: "Two" }, { id: "A3", positionTag: "T3" }];
  const wos = [{ id: "W1", assetId: "A1", kind: "PM", state: "open", planned: "2026-10-20", title: "a" }, { id: "W2", assetId: "A2", kind: "PM", state: "open", planned: "2026-10-11", title: "b" }, { id: "W3", assetId: "A3", kind: "PM", state: "open", planned: "2026-11-30", title: "c" }, { id: "W4", assetId: "A1", kind: "PM", state: "open", planned: "2026-10-30", title: "d" }];
  assert.deepEqual(dueSoon(assets, wos, "2026-10-14").map((x) => [x.tag, x.id, x.days, x.overdue]), [["Two", "W2", -3, true], ["T1", "W1", 6, false]]);
  assert.deepEqual(statusByClass([{ assetClass: "A" }]), [{ assetClass: "A", total: 1, states: { "no state recorded": 1 } }]);
});
test("the Overview carries status by class and the due list, as each viewer sees them", async () => {
  const o = (await get("/api/overview?period=7d")).json;
  assert.deepEqual(o.assets.byClass.map((c) => c.assetClass), ["Chlorinator", "Clarifier scraper drive", "Diaphragm dosing pump", "Diesel generator", "Horizontal split-case pump", "Rapid gravity filter", "Reservoir", "Rotary lobe air-scour blower", "Sample point"]);
  assert.deepEqual(o.assets.byClass.find((c) => c.assetClass === "Horizontal split-case pump"), { assetClass: "Horizontal split-case pump", total: 11, states: { running: 9, isolated: 1, standby: 1 } });
  assert.deepEqual(o.assets.byClass.find((c) => c.assetClass === "Clarifier scraper drive").states, { running: 3, "out of service": 1 });
  assert.deepEqual(o.assets.due, [{ assetId: "AST-85704", tag: "HLP-B", id: "WO-26043", title: "HLP-B: 6-monthly inspection and overhaul", planned: "2026-10-20", days: 6, overdue: false }]);
  assert.equal(o.assets.dueWithinDays, DUE_WITHIN);
  const t = (await get("/api/overview?period=7d", "P-028")).json.assets;
  assert.equal(t.byClass.length, 7); assert.ok(!t.byClass.some((c) => ["Chlorinator", "Diesel generator"].includes(c.assetClass)));
  // fresh system: upsert { id: "WO-T9", type: "WorkOrder", assetId: "AST-85704", zoneId: "Z07", kind: "PM", state: "open", planned: "2026-10-17", title: "Manager-only check", minClearance: "manager" }
  //   -> P-001 due ids ["WO-T9"] (days 3: the earliest open PM job on HLP-B); P-028 due ids ["WO-26043"]
});
