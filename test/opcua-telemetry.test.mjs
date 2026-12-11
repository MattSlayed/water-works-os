// OPC UA readings land in telemetry (attachOpcua), the server starts the gateway (startOpcua), and the status rides on /api/console.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createServer, startOpcua } from "@novatek/server/server.mjs";
import { readHistory } from "../src/history.mjs";
import { createOpcuaGateway } from "@novatek/core/opcua/gateway.mjs";
import { createFakeSession } from "@novatek/core/opcua/fake-session.mjs";
import { parseNodeMap } from "@novatek/core/opcua/config.mjs";
import { attachOpcua } from "@novatek/core/opcua/attach.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const MAP = new URL("../packages/packs/water/data/riverbend/opcua-map.csv", import.meta.url);
const POLL = 60000;
const VIB = "SEN-HLP-B-vib_de", CUR = "SEN-HLP-B-current", TURB = "SEN-F03-turb";
const closers = [];
after(() => Promise.all(closers.map((c) => c())));

// A system on the plant clock, the Riverbend map and a fake PLC; opcua: false leaves the system as the app runs without it.
async function boot({ opcua = true } = {}) {
  const sys = createSystem({ seed: 7 });
  const { rows, rejected } = parseNodeMap(fs.readFileSync(MAP, "utf8"), sys.ont);
  assert.deepEqual(rejected, []);
  let failing = false;
  const vals = new Map(); // sensorId -> what the fake PLC reports (7 unless set)
  const fake = createFakeSession({ nodes: new Map(rows.map((r) => [r.nodeId, () => ({ value: vals.get(r.sensorId) ?? 7 })])), fail: () => failing, clock: sys.tel.now });
  const gw = createOpcuaGateway({ connect: async () => fake, rows, audit: sys.audit, endpoint: "opc.tcp://plc.local:4840", now: sys.tel.now, pollMs: POLL });
  if (opcua) { attachOpcua(sys.tel, gw); sys.opcua = gw; }
  const srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  closers.push(() => new Promise((r) => srv.close(r)));
  const get = async (path, as = "P-001") => {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { headers: { "x-acting-user": as } });
    return { status: res.status, json: await res.json() };
  };
  return { sys, gw, rows, get, vals, fail: (f) => { failing = f; } };
}

test("mapped sensors read from OPC UA with source and sync time", async () => {
  const { sys, gw } = await boot();
  assert.equal(sys.tel.latest(VIB), null, "no reading before the first poll");
  await gw.poll();
  const r = sys.tel.latest(VIB);
  assert.equal(r.source, "opcua");
  assert.equal(r.value, 7);
  assert.equal(r.syncedAt, sys.tel.now());
  assert.equal(sys.tel.sourceOf(VIB), "opcua");
  assert.deepEqual(sys.tel.history(VIB, 5), [7]);
  assert.deepEqual(sys.tel.series(VIB, "2000-01-01T00:00:00Z", "2100-01-01T00:00:00Z"), [{ t: sys.tel.now(), v: 7 }]);
});

test("unmapped sensors keep their old source", async () => {
  const { sys, gw } = await boot();
  const plain = createSystem({ seed: 7 });
  await gw.poll();
  const id = "SEN-RAW-flow";
  assert.equal(sys.tel.sourceOf(id), null);
  assert.deepEqual(sys.tel.latest(id), plain.tel.latest(id));
  assert.equal("source" in sys.tel.latest(id), false);
  assert.deepEqual(sys.tel.history(id, 10), plain.tel.history(id, 10));
});

test("the overview, health and time to limit run unchanged", async () => {
  const off = await boot({ opcua: false }), on = await boot();
  await on.gw.poll();
  const a = await off.get("/api/overview"), b = await on.get("/api/overview");
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.deepEqual(Object.keys(b.json), Object.keys(a.json));
  const asset = on.sys.ont.list("Asset").find((x) => x.positionTag === "HLP-B").id;
  const m = await on.get(`/api/assets/${asset}/model`), m0 = await off.get(`/api/assets/${asset}/model`);
  assert.equal(m.status, 200);
  assert.deepEqual(Object.keys(m.json), Object.keys(m0.json));
  assert.deepEqual(Object.keys(b.json.assets), Object.keys(a.json.assets));
  assert.equal(m.json.sensors.find((s) => s.id === VIB).source, "opcua");
  assert.deepEqual(Object.keys(m.json.health), Object.keys(m0.json.health));
});

test("a mapped sensor with no reading gives the overview null, not 0", async () => {
  const { get } = await boot();
  const energy = (await get("/api/overview")).json.kpis.find((k) => k.id === "energy");
  assert.equal(energy.value, null, "motor current not read yet: no figure rather than 0");
});

test("stale sensor reads as no data in the overview and raises no alert", async () => {
  const { sys, gw, fail, get } = await boot();
  const asset = sys.ont.list("Asset").find((x) => x.positionTag === "HLP-B").id;
  await gw.poll();
  assert.equal(sys.tel.latest(VIB).value, 7);
  fail(true);
  sys.tel.tick(4); // past 3 intervals of 1 minute
  await gw.poll();
  assert.equal(sys.tel.latest(VIB), null);
  sys.runtime.run("Process Watch", { actingUser: { id: "SYSTEM", kind: "person", clearance: "manager", role: "system" }, trigger: { kind: "startup" } });
  assert.ok(!sys.ont.list("Alert").some((a) => JSON.stringify(a).includes(VIB) && a.at >= sys.tel.now()), "no alert from a stale value");
  assert.equal((await get("/api/overview")).status, 200);
  const m = (await get(`/api/assets/${asset}/model`)).json;
  const s = m.sensors.find((x) => x.id === VIB);
  assert.equal(s.value, undefined, "no value rather than 0");
  assert.equal(s.source, "opcua", "still a mapped sensor: labelled OPC UA, not synthetic");
  assert.equal(sys.tel.history(VIB, 5).length, 0);
  assert.equal((await get("/api/console")).json.opcua.stale, 6);
});

test("the trend says where it came from", async () => {
  const { sys, gw } = await boot();
  await gw.poll();
  const h = await readHistory({ tel: sys.tel, ont: sys.ont, historian: null }, VIB, "4h");
  assert.equal(h.source, "opcua");
  assert.deepEqual(h.values, [7]);
  assert.equal((await readHistory({ tel: sys.tel, ont: sys.ont, historian: null }, "SEN-RAW-flow", "4h")).source, "wateros");
});

test("status counts are pruned to the viewer", async () => {
  const { sys, gw, get } = await boot();
  await gw.poll();
  const before = (await get("/api/console", "P-028")).json.opcua;
  sys.ont.upsert({ ...sys.ont.get(CUR), minClearance: "manager" });
  const hidden = (await get("/api/console", "P-028")).json.opcua, manager = (await get("/api/console", "P-001")).json.opcua;
  assert.equal(hidden.mapped, before.mapped - 1);
  assert.equal(hidden.mapped, manager.mapped - 1);
  assert.ok(hidden.unmapped <= manager.unmapped);
  const text = JSON.stringify(manager);
  assert.ok(!/@|password|secret|key/i.test(text));
  assert.equal(manager.endpoint, "opc.tcp://plc.local:4840");
});

test("no connector configured means opcua is null", async () => {
  const { sys, get } = await boot({ opcua: false });
  assert.equal(await startOpcua(sys, {}), null);
  assert.equal(sys.opcua, undefined);
  assert.equal((await get("/api/console")).json.opcua, null);
  assert.equal(sys.tel.sourceOf, undefined);
});

test("the lab fake needs the lab flag", async () => {
  const sys = createSystem({ seed: 7 });
  await assert.rejects(startOpcua(sys, { WWOS_OPCUA_ENDPOINT: "fake:" }), /WWOS_OPCUA_LAB/);
  assert.equal(sys.opcua, undefined);
});

test("the lab fake drives mapped sensors from the synthetic values, and stops cleanly", async () => {
  const sys = createSystem({ seed: 7 });
  const synthetic = sys.tel.latest(VIB).value;
  const opcua = await startOpcua(sys, { WWOS_OPCUA_ENDPOINT: "fake:", WWOS_OPCUA_LAB: "1" });
  try {
    await sys.opcua.poll();
    const r = sys.tel.latest(VIB);
    assert.equal(r.source, "opcua");
    assert.equal(r.value, synthetic);
    assert.equal(sys.opcua.status().state, "reading");
    assert.equal(sys.opcua.status().lab, true);
    assert.equal(sys.opcua.status().unencrypted, true);
  } finally { await opcua.stop(); }
  await opcua.stop(); // twice is fine
});

test("alerts come from the OPC UA value only: a breakthrough run raises one, the same run gone stale raises none", async () => {
  const SYSTEM = { id: "SYSTEM", kind: "person", clearance: "manager", role: "system" };
  const run = async (stale) => {
    const { sys, gw, vals, fail } = await boot();
    const filter = sys.ont.list("Asset").find((a) => a.positionTag === "F03").id;
    for (let i = 0; i < 8; i++) { vals.set("SEN-F03-turb", 0.2 + i * 0.3); vals.set("SEN-F03-headloss", 1.5 + i * 0.2); await gw.poll(); sys.tel.tick(1); }
    if (stale) { fail(true); sys.tel.tick(4); await gw.poll(); }
    const before = sys.ont.list("Alert", (a) => a.assetId === filter).length;
    sys.runtime.run("Process Watch", { actingUser: SYSTEM, trigger: { kind: "schedule" } });
    return sys.ont.list("Alert", (a) => a.assetId === filter).length - before;
  };
  assert.equal(await run(false), 1, "control: the fresh run does raise an alert");
  assert.equal(await run(true), 0, "stale: no alert");
});

test("auto mode reads the store, not the Historian, for a mapped sensor", async () => {
  const { sys, gw } = await boot();
  await gw.poll();
  const historian = { callTool: async () => { throw new Error("the Historian must not be asked"); } };
  const h = await readHistory({ tel: sys.tel, ont: sys.ont, historian }, VIB, "4h");
  assert.equal(h.source, "opcua");
  assert.equal(h.fallback, undefined);
  assert.deepEqual(h.values, [7]);
});
