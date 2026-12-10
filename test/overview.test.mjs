// The executive overview (src/overview.mjs, GET /api/overview): KPIs, bands, periods, value chain, recommendations, pruning.
import { test, before, after } from "node:test";
import fs from "node:fs";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { PROFILES } from "@novatek/core";
import { overview, bandFor, throughputOf } from "../src/overview.mjs";

const sys = createSystem({ seed: 7 });
const asViewer = (id) => { const p = sys.ont.get(id); return { id, kind: "person", clearance: p.clearance }; };
let srv, base;
before(async () => { srv = createServer(sys); await new Promise((r) => srv.listen(0, r)); base = `http://127.0.0.1:${srv.address().port}`; });
after(() => srv.close());
const get = async (path, as = "P-001") => {
  const res = await fetch(base + path, { headers: as ? { "x-acting-user": as } : {} });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const kpi = (o, id) => o.kpis.find((k) => k.id === id);

test("the band rule: lower is better, a null value and a zero target", () => {
  assert.equal(bandFor(100, 100), "on");
  assert.equal(bandFor(95, 100), "slight");
  assert.equal(bandFor(90, 100), "out");
  assert.equal(bandFor(346, 340, "lower"), "on"); // 0.983 with the default bands
  assert.equal(bandFor(346, 340, "lower", { on: 0.99, slight: 0.95 }), "slight");
  assert.equal(bandFor(400, 340, "lower"), "out");
  assert.equal(bandFor(0, 340, "lower"), "on");
  assert.equal(bandFor(null, 100), null);
  assert.equal(bandFor(50, 0), null);
});

test("seed 7, the works manager, last 7 days: the expected figures", async () => {
  const { status, json: o } = await get("/api/overview");
  assert.equal(status, 200);
  assert.equal(o.period, "7d");
  assert.deepEqual(o.periods.map((p) => p.id), ["today", "7d", "mtd", "ytd"]);
  assert.equal(o.window.to, sys.tel.now());
  assert.match(o.disclosure, /synthetic/i);
  const out = kpi(o, "output"), en = kpi(o, "energy"), q = kpi(o, "quality"), av = kpi(o, "availability"), sf = kpi(o, "safety");
  assert.ok(Math.abs(out.value - 756) <= 1, out.value); assert.equal(out.target, 735); assert.equal(out.band, "on");
  assert.ok(Math.abs(en.value - 346) <= 1, en.value); assert.equal(en.target, 340); assert.equal(en.better, "lower"); assert.equal(en.band, "slight");
  assert.match(q.note, /27 of 28/); assert.equal(q.band, "slight");
  assert.match(av.note, /11 of 12/); assert.equal(av.band, "slight");
  assert.equal(sf.value, 103); assert.equal(sf.target, 100); assert.equal(sf.band, "on"); assert.match(sf.note, /2 recordable/);
  for (const k of [out, en, sf]) assert.equal(k.synthetic, true, k.id);
  for (const k of [q, av]) assert.equal(k.synthetic, false, k.id);
  assert.ok(out.delta && typeof out.delta.pct === "number" && /previous 7 days/.test(out.delta.vs));
  assert.equal(o.chain.length, 10);
  for (const s of o.chain) assert.ok(["on", "slight", "out"].includes(s.band) && s.why, s.id);
  assert.ok(o.recommendations.items.length <= 6 && o.recommendations.items.length > 0);
  const kinds = o.recommendations.items.map((i) => i.kind);
  assert.deepEqual(kinds, [...kinds].sort((a, b) => (a === b ? 0 : a === "proposal" ? -1 : 1)), "proposals come first");
  assert.ok(Object.keys(o.tint).length, "an open proposal on an asset tints its position");
  for (const [id, t] of Object.entries(o.tint)) { assert.ok(["fault", "watch"].includes(t)); assert.equal(sys.ont.get(id).type, "Position"); }
  assert.equal(o.tintWhy["POS-DP-2"], "proposal", "the card can say why a machine is tinted");
});

test("year to date adds the historian to the pack's January to September", () => {
  const P = PROFILES["command-centre"], c = { train: [], alerts: [], proposals: [] };
  const o = overview({ c, view: sys.ont.view(asViewer("P-001")), tel: sys.tel, profile: P, period: "ytd", sensors: sys.ont.list("Sensor") });
  const janSep = Object.values(P.output.actualMl).reduce((a, b) => a + b, 0);
  assert.ok(kpi(o, "output").value > janSep, `${kpi(o, "output").value} > ${janSep}`);
  assert.equal(kpi(o, "output").delta, null, "no figures for last year");
});

test("today has no lab samples yet, so quality is null and says so", async () => {
  const o = (await get("/api/overview?period=today")).json;
  const q = kpi(o, "quality");
  assert.equal(q.value, null); assert.equal(q.band, null); assert.ok(q.note);
});

test("pruned to the lowest clearance: every recommendation and tint is visible to them, and they see fewer critical assets", async () => {
  const tech = sys.ont.list("Person", (p) => p.clearance === "technician").sort((a, b) => a.id.localeCompare(b.id))[0];
  const o = (await get("/api/overview", tech.id)).json, view = sys.ont.view(asViewer(tech.id));
  for (const i of o.recommendations.items) assert.ok(view.get(i.id), i.id);
  for (const id of Object.keys(o.tint)) assert.ok(view.get(id), id);
  assert.deepEqual(Object.keys(o.tintWhy).sort(), Object.keys(o.tint).sort());
  const n = (x) => +kpi(x, "availability").note.match(/of (\d+)/)[1];
  assert.ok(n(o) < n((await get("/api/overview")).json));
});

test("energy is null when a motor current is hidden from the viewer", () => {
  const P = PROFILES["command-centre"], c = { train: [], alerts: [], proposals: [] }, view = sys.ont.view(asViewer("P-001"));
  const meter = sys.ont.list("Sensor", (s) => s.key === P.energy.key)[0].id;
  const o = overview({ c, view: { ...view, get: (id) => (id === meter ? null : view.get(id)) }, tel: sys.tel, profile: P, period: "7d", sensors: sys.ont.list("Sensor") });
  assert.equal(kpi(o, "energy").value, null); assert.ok(kpi(o, "energy").note);
});

test("past the historian's end, output and energy read no data, not zero", () => {
  const s = createSystem({ seed: 7 }), P = PROFILES["command-centre"], c = { train: [], alerts: [], proposals: [] };
  s.tel.tick((Date.parse(s.tel.end) - Date.parse(s.tel.now())) / 60000 + 8 * 24 * 60);
  assert.ok(Date.parse(s.tel.now()) - Date.parse(s.tel.end) >= 8 * 864e5, s.tel.now());
  const view = s.ont.view({ id: "P-001", kind: "person", clearance: s.ont.get("P-001").clearance });
  for (const period of ["today", "7d"]) {
    const o = overview({ c, view, tel: s.tel, profile: P, period, sensors: s.ont.list("Sensor") }), out = kpi(o, "output"), en = kpi(o, "energy");
    assert.equal(out.value, null, period); assert.equal(out.band, null, period); assert.equal(out.delta, null, period);
    assert.match(out.note, /No readings/, period);
    assert.equal(en.value, null, period); assert.match(en.note, /No readings/, period);
  }
});

test("the route: 400 for an unknown period, 401 with no acting person", async () => {
  assert.equal((await get("/api/overview?period=decade")).status, 400);
  assert.equal((await get("/api/overview", null)).status, 401);
});

test("each recommendation carries its consequence and, when trending, an estimated time to limit", async () => {
  const s2 = createSystem({ seed: 7 }), srv2 = createServer(s2);
  await new Promise((r) => srv2.listen(0, r));
  const b2 = `http://127.0.0.1:${srv2.address().port}`, h = { "x-acting-user": "P-001", "content-type": "application/json" };
  try {
    const r = await fetch(`${b2}/api/actions/raise_alert`, { method: "POST", headers: h, body: JSON.stringify({ params: { targetId: "AST-85704", title: "HLP-B vibration high", severity: "high" } }) });
    assert.equal(r.status, 200, await r.clone().text());
    const o = await (await fetch(`${b2}/api/overview`, { headers: h })).json(), items = o.recommendations.items;
    // found by tag, not id: ids count up across every system a test run has built
    const dp2 = items.find((i) => i.kind === "proposal" && i.tag === "DP-2"), alert = items.find((i) => i.kind === "alert" && i.tag === "HLP-B"), nobody = items.find((i) => i.kind === "proposal" && !i.tag);
    const three = ({ label, supply, storageHours }) => ({ label, supply, storageHours });
    assert.deepEqual(three(dp2.consequence), { label: "high", supply: "no standby unit", storageHours: 5.3 });
    assert.equal(dp2.timeToLimit, null);
    assert.equal(alert.consequence.label, "high"); assert.equal(alert.consequence.supply, "one standby unit");
    assert.deepEqual(alert.timeToLimit, { sensorId: "SEN-HLP-B-temp_de", name: "DE bearing temperature", unit: "°C", limit: 85, side: "high", hours: 142, windowH: 24, estimate: true });
    assert.equal(nobody.consequence, null); assert.equal(nobody.timeToLimit, null);
  } finally { srv2.close(); }
});

test("past the historian's end, no recommendation shows a time to limit", () => {
  const s = createSystem({ seed: 7 }), P = PROFILES["command-centre"], view = s.ont.view({ id: "P-001", kind: "person", clearance: s.ont.get("P-001").clearance });
  const c = { train: [], alerts: [{ id: "ALT-X", assetId: "AST-85704", severity: "high", title: "x", at: s.tel.now() }], proposals: [] };
  const before = overview({ c, view, tel: s.tel, profile: P, sensors: s.ont.list("Sensor") }).recommendations.items;
  assert.ok(before[0].timeToLimit, "inside the history there is an estimate");
  s.tel.tick((Date.parse(s.tel.end) - Date.parse(s.tel.now())) / 60000 + 8 * 24 * 60);
  const items = overview({ c, view, tel: s.tel, profile: P, sensors: s.ont.list("Sensor") }).recommendations.items;
  assert.ok(items.length);
  for (const i of items) assert.equal(i.timeToLimit, null, i.id);
});

test("22 plant hours past the historian's end, readings that stopped long ago give no time to limit", () => {
  const s = createSystem({ seed: 7 }), P = PROFILES["command-centre"], view = s.ont.view({ id: "P-001", kind: "person", clearance: s.ont.get("P-001").clearance });
  const c = { train: [], alerts: [{ id: "ALT-X", assetId: "AST-85704", severity: "high", title: "x", at: s.tel.now() }], proposals: [] };
  assert.equal(overview({ c, view, tel: s.tel, profile: P, sensors: s.ont.list("Sensor") }).recommendations.items[0].timeToLimit.hours, 142);
  s.tel.tick((Date.parse(s.tel.end) - Date.parse(s.tel.now())) / 60000 + 22 * 60);
  const items = overview({ c, view, tel: s.tel, profile: P, sensors: s.ont.list("Sensor") }).recommendations.items;
  assert.ok(items.length);
  for (const i of items) assert.equal(i.timeToLimit, null, i.id);
});

test("a recommendation whose consequence inputs the viewer cannot see reads null, never a number built from hidden data", async () => {
  const s2 = createSystem({ seed: 7 }), srv2 = createServer(s2);
  await new Promise((r) => srv2.listen(0, r));
  const b2 = `http://127.0.0.1:${srv2.address().port}`, items = async (as) => (await (await fetch(`${b2}/api/overview`, { headers: { "x-acting-user": as } })).json()).recommendations.items;
  try {
    const tech = s2.ont.list("Person", (p) => p.clearance === "technician").sort((a, b) => a.id.localeCompare(b.id))[0].id;
    const seen = (await items(tech)).filter((i) => i.tag), before = await items("P-001");
    assert.ok(seen.length && seen.every((i) => i.consequence), "while the outgoing flow is visible the technician gets a consequence too");
    s2.ont.get("SEN-OUT-flow").minClearance = "manager"; // the works' outgoing flow is an input of every consequence
    const low = (await items(tech)).filter((i) => i.tag), mgr = await items("P-001");
    assert.deepEqual(low.map((i) => i.id), seen.map((i) => i.id), "the same items are still visible to the technician");
    for (const i of low) assert.equal(i.consequence, null, `${i.id}: no number from a hidden input`);
    for (const i of low) assert.ok(mgr.find((m) => m.id === i.id)?.consequence, `${i.id}: the manager still gets one`);
    assert.deepEqual(mgr.map((i) => i.consequence), before.map((i) => i.consequence), "hiding it from the technician changes nothing for the manager");
  } finally { srv2.close(); }
});

test("throughputOf: generated, assigned, resolved, the median and open by priority", () => {
  const from = Date.parse("2026-10-07T06:00:00.000Z"), to = Date.parse("2026-10-14T06:00:00.000Z");
  assert.deepEqual(throughputOf({ from, to,
    proposals: [{ id: "P1", created: "2026-10-10T00:00:00Z", state: "approved", resolvedAt: "2026-10-10T02:00:00Z", approver: "P-002" }, { id: "P2", created: "2026-10-13T00:00:00Z", state: "open" },
      { id: "P3", created: "2026-10-12T00:00:00Z", state: "rejected", resolvedAt: "2026-10-12T01:00:00Z", seeded: true }],
    alerts: [{ id: "A1", at: "2026-10-14T01:00:00Z", state: "resolved", resolvedAt: "2026-10-14T04:00:00Z", severity: "high" }, { id: "A2", at: "2026-10-13T00:00:00Z", state: "acknowledged", severity: "low" },
      { id: "A3", at: "2026-10-01T00:00:00Z", state: "active", severity: "critical" }, { id: "A4", at: "2026-10-12T00:00:00Z", state: "active", severity: "medium" }],
    workOrders: [{ id: "W1", source: "A4" }] }),
    { generated: 5, assigned: 3, resolved: 2, medianHours: 2.5, open: { critical: 1, high: 0, medium: 1, low: 0, proposals: 1 } });
  // a record with no created/at time has no duration: it must not turn the median into NaN
  assert.equal(throughputOf({ from, to, proposals: [{ id: "P1", state: "approved", resolvedAt: "2026-10-10T02:00:00Z", approver: "P-002" }], alerts: [], workOrders: [] }).medianHours, null);
});
test("the strip in the overview, as each viewer sees it", async () => {
  const t = async (p, as) => (await get(`/api/overview?period=${p}`, as)).json.recommendations.throughput;
  assert.deepEqual(await t("7d"), { period: "7d", label: "Last 7 days", generated: 7, assigned: 1, resolved: 3, medianHours: 0.7, open: { critical: 0, high: 0, medium: 1, low: 0, proposals: 3 } });
  assert.deepEqual(await t("today"), { period: "today", label: "Today", generated: 4, assigned: 1, resolved: 0, medianHours: null, open: { critical: 0, high: 0, medium: 1, low: 0, proposals: 3 } });
  assert.equal((await t("ytd")).medianHours, 2.5); assert.equal((await t("mtd")).resolved, 9);
  const tech = await t("7d", "P-028"); assert.equal(tech.generated, 6); assert.equal(tech.open.proposals, 2); // PRP-00007 is above a technician
  // The seed figures include the open update_spec proposal (approver P-001) that Spec Triage raises when the server starts.
  // a fresh system: the active alert acknowledged and one resolved alert
  const s2 = createSystem({ seed: 7 }), srv2 = createServer(s2);
  await new Promise((r) => srv2.listen(0, r));
  try {
    s2.ont.upsert({ ...s2.ont.list("Alert").find((a) => a.state === "active"), state: "acknowledged" });
    s2.ont.upsert({ id: "ALT-T2", type: "Alert", assetId: "AST-85704", targetId: "AST-85704", zoneId: "Z07", title: "T2", severity: "high", evidence: [], score: null, state: "resolved", at: "2026-10-14T01:00:00.000Z", resolvedAt: "2026-10-14T04:00:00.000Z" });
    const th = (await (await fetch(`http://127.0.0.1:${srv2.address().port}/api/overview?period=7d`, { headers: { "x-acting-user": "P-001" } })).json()).recommendations.throughput;
    assert.deepEqual([th.generated, th.assigned, th.resolved, th.medianHours, th.open.medium], [8, 2, 4, 1.8, 0]);
  } finally { srv2.close(); }
});
test("recsHtml: the strip in words, with how it is counted", async () => {
  const { recsHtml } = await import("../web/overview.js");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const th = { period: "7d", label: "Last 7 days", generated: 6, assigned: 0, resolved: 3, medianHours: 0.7, open: { critical: 0, high: 0, medium: 1, low: 0, proposals: 2 } };
  const h = recsHtml({ items: [], counts: { proposals: 2, alerts: 1, mine: 0 }, throughput: th }, esc);
  for (const x of ["Last 7 days: 6 generated · 0 assigned · 3 resolved · median 0.7 h to resolve", "Open now: 0 critical · 0 high · 1 medium · 0 low alerts · 2 proposals (no priority set)", "How these are counted", "Seeded demo history is left out."]) assert.ok(h.includes(x), x);
  assert.ok(recsHtml({ items: [], counts: { proposals: 0, alerts: 0, mine: 0 }, throughput: { ...th, resolved: 0, medianHours: null } }, esc).includes("no resolution time yet"));
});

test("the 2 s refresh rewrites the recommendations but keeps each disclosure as the reader left it", () => {
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), at = app.indexOf("recs.innerHTML = recsHtml(");
  assert.ok(at > 0, "draw writes #ovrecs through one helper that restores details");
  const line = app.slice(app.lastIndexOf("\n", at), app.indexOf("\n", at));
  assert.ok(line.includes("querySelectorAll(\"details\")") && line.includes(".open"), "open state saved before the write and restored after");
});
