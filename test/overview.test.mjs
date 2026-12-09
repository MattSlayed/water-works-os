// The executive overview (src/overview.mjs, GET /api/overview): KPIs, bands, periods, value chain, recommendations, pruning.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { PROFILES } from "@novatek/core";
import { overview, bandFor } from "../src/overview.mjs";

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
