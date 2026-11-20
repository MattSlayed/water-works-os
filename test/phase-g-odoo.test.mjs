// Phase G1b: Odoo is the system of primary record, so its Done and Cancelled win on a work order, even one WaterOS
// changed; a WaterOS close or cancel of any Odoo-linked work order is written back; a stage poll brings Odoo's Done in
// without a restart. Against the Riverbend emulator on port 0 and createSystem({ seed: 7 }).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { syncFromOdoo, odooWriteBack, pollOdooStages } from "../src/odoo-sync.mjs";
import { createSystem } from "../src/system.mjs";
import { odooFor } from "../src/server.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const servers = [];
after(() => servers.forEach((s) => s.close()));
async function emulator() {
  const data = generateOdoo(), srv = createOdooServer(data);
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  servers.push(srv);
  const odoo = connectOdoo({ url: `http://127.0.0.1:${srv.address().port}`, db: "riverbend", login: "admin", key: apiKey("admin") });
  const rec = (model, pred) => data.models[model].records.find(pred);
  const stage = (name) => rec("maintenance.stage", (s) => s.name === name).id;
  return { odoo, rec, stage, port: srv.address().port, req: (id) => rec("maintenance.request", (r) => r.id === id) };
}
const as = (s, id) => ({ kind: "person", id, clearance: s.ont.get(id).clearance });
const act = (s, who, action, params) => { const r = s.actions.invoke({ action, params, actor: as(s, who) }); assert.equal(r.status, "done", `${action}: ${r.reason}`); return r.decision; };
const WO = "WO-MR-2026-0268", REQ = 311, RWPA = "AST-30819"; // an open Odoo-made job on RWP-A, Odoo's request 311
const leftOpen = (s, woId) => s.ont.list("Alert", (a) => a.targetId === woId && /still open/.test(a.title));
const toldEnded = (s, personId) => s.ont.list("Notification", (n) => n.aboutId === WO && n.to?.includes(personId) && /Odoo/.test(n.message));
const byOdoo = (s) => s.audit.all().filter((e) => e.actor === "ODOO" && e.action === "update_work_order");

// a synced system with a job running on the Odoo-made work order (so WaterOS has changed it) under an isolated permit
async function running() {
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
  const pt = act(s, "P-009", "open_permit", { assetId: RWPA, kind: "general", holderId: "P-028" }).objects[0];
  act(s, "P-009", "record_isolation", { permitId: pt, point: "MCC" });
  const ex = act(s, "P-028", "start_execution", { workOrderId: WO, personId: "P-028" }).objects[0];
  assert.equal(s.ont.get(WO).state, "in_progress");
  await wb.pending();
  return { emu, s, wb, ex, pt };
}

test("G1b: Odoo's Done reaches a started job through the poll: closed with Odoo's date, job cancelled, permit alert, audited as ODOO, saved", async () => {
  const { emu, s, wb, ex, pt } = await running();
  await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("Done"), close_date: "2026-11-19" }]);
  const before = JSON.stringify(emu.req(REQ));
  assert.equal(await pollOdooStages(s, emu.odoo), 1);
  const wo = s.ont.get(WO);
  assert.deepEqual([wo.state, wo.closed], ["closed", "2026-11-19"]);
  assert.equal(s.ont.get(ex).state, "cancelled");
  assert.equal(leftOpen(s, WO).length, 1);
  assert.match(leftOpen(s, WO)[0].title, new RegExp(pt));
  // decided and audited under Odoo's name, as the system it is
  const [entry] = byOdoo(s), dec = s.ont.get(entry.ref);
  assert.deepEqual([entry.actorKind, entry.outcome, dec.actorId, dec.actorKind], ["system", "done", "ODOO", "system"]);
  assert.deepEqual(dec.params.patch, { state: "closed", closed: "2026-11-19" });
  // saved state carries the close, so a restart keeps it
  assert.equal(s.changes().objects.find((o) => o.id === WO).state, "closed");
  // a close that came from Odoo is not written back to it
  await wb.pending();
  assert.equal(JSON.stringify(emu.req(REQ)), before);
  // idempotent: a second poll and a sync change nothing more
  assert.equal(await pollOdooStages(s, emu.odoo), 0);
  await syncFromOdoo(s, emu.odoo);
  assert.equal(byOdoo(s).length, 1);
  assert.equal(leftOpen(s, WO).length, 1);
  // the job's person is told their job ended (review I/M2)
  assert.equal(toldEnded(s, "P-028").length, 1);
  // Odoo's word is final: not reversible, not even by a supervisor (review I1)
  assert.equal(dec.reversible, false);
  assert.equal(s.actions.reverse(dec.id, as(s, "P-009")).status, "refused");
  assert.equal(s.ont.get(WO).state, "closed");
  assert.equal(s.ont.get(ex).state, "cancelled");
});

test("G1b review C1: a WaterOS change before the poll never overwrites Odoo's Done or Cancelled; Odoo wins at once", async () => {
  // a job started on a work order Odoo has just marked Done: the work order closes, the job is cancelled, its person told
  {
    const emu = await emulator(), s = createSystem({ seed: 7 });
    await syncFromOdoo(s, emu.odoo);
    const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
    await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("Done"), close_date: "2026-11-19" }]);
    const ex = act(s, "P-028", "start_execution", { workOrderId: WO, personId: "P-028" }).objects[0];
    await wb.pending();
    assert.deepEqual([emu.req(REQ).stage_id, emu.req(REQ).close_date], [emu.stage("Done"), "2026-11-19"]);
    assert.deepEqual([s.ont.get(WO).state, s.ont.get(WO).closed, s.ont.get(ex).state], ["closed", "2026-11-19", "cancelled"]);
    assert.equal(toldEnded(s, "P-028").length, 1);
    assert.equal(await pollOdooStages(s, emu.odoo), 0);
  }
  // a planner's reschedule over Odoo's Cancelled, and a WaterOS cancel over Odoo's Done
  {
    const emu = await emulator(), s = createSystem({ seed: 7 });
    await syncFromOdoo(s, emu.odoo);
    const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
    await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("Cancelled") }]);
    await emu.odoo.call("maintenance.request", "write", [[314], { stage_id: emu.stage("Done"), close_date: "2026-11-18" }]);
    act(s, "P-004", "update_work_order", { workOrderId: WO, patch: { state: "open" } }); // it was scheduled
    act(s, "P-004", "update_work_order", { workOrderId: "WO-MR-2026-0270", patch: { state: "cancelled" } });
    await wb.pending();
    assert.equal(emu.req(REQ).stage_id, emu.stage("Cancelled"));
    assert.equal(s.ont.get(WO).state, "cancelled");
    assert.deepEqual([emu.req(314).stage_id, emu.req(314).close_date], [emu.stage("Done"), "2026-11-18"]);
    assert.deepEqual([s.ont.get("WO-MR-2026-0270").state, s.ont.get("WO-MR-2026-0270").closed], ["closed", "2026-11-18"]);
  }
  // WaterOS's own close is still WaterOS's to undo: the Done it wrote is not Odoo's word
  {
    const emu = await emulator(), s = createSystem({ seed: 7 });
    await syncFromOdoo(s, emu.odoo);
    const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
    const d = act(s, "P-004", "update_work_order", { workOrderId: "WO-MR-2026-0270", patch: { state: "closed" } });
    await wb.pending();
    assert.equal(emu.req(314).stage_id, emu.stage("Done"));
    assert.equal(s.actions.reverse(d.id, as(s, "P-004")).status, "done");
    await wb.pending();
    assert.equal(s.ont.get("WO-MR-2026-0270").state, "open");
    assert.deepEqual([emu.req(314).stage_id, emu.req(314).close_date], [emu.stage("Approved"), false]);
  }
});

test("G1b review I2: a stage write-back lost while Odoo was down is sent again at the next start", async () => {
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  const logs = [], dead = connectOdoo({ url: "http://127.0.0.1:1", db: "riverbend", login: "admin", key: apiKey("admin"), timeoutMs: 500 });
  const wb = odooWriteBack(s, dead, { log: (l) => logs.push(l) });
  act(s, "P-004", "update_work_order", { workOrderId: "WO-MR-2026-0270", patch: { state: "closed" } });
  await wb.pending();
  assert.equal(logs.length, 1);
  assert.notEqual(emu.req(314).stage_id, emu.stage("Done"));
  const wb2 = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
  wb2.catchUp();
  await wb2.pending();
  assert.equal(emu.req(314).stage_id, emu.stage("Done"));
  assert.equal(s.ont.get("WO-MR-2026-0270").state, "closed");
});

test("G1b review I3: a seed work order with a same-name Odoo request is linked: polled, ended and written back", async () => {
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
  const open = s.ont.list("WorkOrder", (w) => /^WO-260\d\d$/.test(w.id) && !["closed", "cancelled"].includes(w.state)).map((w) => w.id);
  assert.ok(open.length >= 2, open.join());
  const [a, b] = open, reqOf = (name) => emu.rec("maintenance.request", (r) => r.name === name);
  act(s, "P-004", "update_work_order", { workOrderId: b, patch: { priority: "P1" } }); // WaterOS changed b only
  await emu.odoo.call("maintenance.request", "write", [[reqOf(a).id, reqOf(b).id], { stage_id: emu.stage("Done"), close_date: "2026-11-19" }]);
  assert.equal(await pollOdooStages(s, emu.odoo), 2);
  assert.deepEqual([s.ont.get(a).state, s.ont.get(b).state], ["closed", "closed"]);
  // at the sync too, on an untouched seed copy
  const s2 = createSystem({ seed: 7 });
  await syncFromOdoo(s2, emu.odoo);
  assert.equal(s2.ont.get(a).state, "closed");
  // a WaterOS close of a seed work order is Odoo's record too
  const c = s.ont.list("WorkOrder", (w) => /^WO-260\d\d$/.test(w.id) && w.state === "closed")[0].id;
  await emu.odoo.call("maintenance.request", "write", [[reqOf(c).id], { stage_id: emu.stage("Planned") }]);
  act(s, "P-004", "update_work_order", { workOrderId: c, patch: { state: "cancelled" } });
  await wb.pending();
  assert.equal(reqOf(c).stage_id, emu.stage("Cancelled"));
});

test("G1b review M5/M7: a stage is done by Odoo's done flag, not only its name; asSystem runs update_work_order only", async () => {
  const { emu, s, ex } = await running();
  await emu.odoo.call("maintenance.stage", "write", [[emu.stage("Done")], { name: "Finished" }]);
  await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("Finished") }]);
  assert.equal(await pollOdooStages(s, emu.odoo), 1);
  assert.deepEqual([s.ont.get(WO).state, s.ont.get(ex).state], ["closed", "cancelled"]);
  assert.throws(() => s.actions.asSystem("create_work_order", { assetId: RWPA, title: "x" }, "ODOO"), /update_work_order/);
});

test("G1b review M1/M8: odooFor polls every WWOS_ODOO_POLL_S seconds: 60 by default, 0 off, at least 5, a bad value warned and 60", async () => {
  const emu = await emulator(), url = `http://127.0.0.1:${emu.port}`;
  const cases = [[undefined, 60], ["0", 0], ["2", 5], ["30", 30], ["soon", 60]];
  for (const [v, every] of cases) {
    const logs = [], r = await odooFor(createSystem({ seed: 7 }), { WWOS_ODOO_URL: url, ...(v === undefined ? {} : { WWOS_ODOO_POLL_S: v }) }, { log: (l) => logs.push(String(l)) });
    clearInterval(r.poll);
    assert.equal(r.pollEvery, every, String(v));
    assert.equal(!!r.poll, every > 0, String(v));
    assert.equal(logs.some((l) => /WWOS_ODOO_POLL_S/.test(l)), v === "soon", String(v));
  }
});

test("G1b: Odoo's Cancelled wins at the sync too, on a work order WaterOS changed; its job is cancelled", async () => {
  const { emu, s, ex } = await running();
  await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("Cancelled") }]);
  await syncFromOdoo(s, emu.odoo);
  assert.equal(s.ont.get(WO).state, "cancelled");
  assert.equal(s.ont.get(ex).state, "cancelled");
  assert.equal(leftOpen(s, WO).length, 1); // a cancel under an isolated permit flags it too (review M6)
  assert.match(leftOpen(s, WO)[0].title, /cancelled with/);
  assert.equal(byOdoo(s).length, 1);
  assert.equal(await pollOdooStages(s, emu.odoo), 0); // a cancelled one is not polled
  assert.equal(byOdoo(s).length, 1);
});

test("G1b: a stage that is not Done or Cancelled never overrides a work order WaterOS changed", async () => {
  const { emu, s, ex } = await running();
  for (const name of ["Approved", "New Request", "Planned"]) {
    await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage(name) }]);
    assert.equal(await pollOdooStages(s, emu.odoo), 0);
    await syncFromOdoo(s, emu.odoo);
    assert.equal(s.ont.get(WO).state, "in_progress", name);
    assert.equal(s.ont.get(ex).state, "running", name);
  }
  assert.equal(byOdoo(s).length, 0);
});

test("G1b: WaterOS closing an Odoo-made work order sets Done in Odoo, and a restart does not reopen it", async () => {
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
  const id = "WO-MR-2026-0270", req = 314;
  act(s, "P-004", "update_work_order", { workOrderId: id, patch: { state: "closed" } });
  await wb.pending();
  assert.equal(emu.req(req).stage_id, emu.stage("Done"));
  assert.equal(emu.req(req).close_date, s.ont.get(id).closed);
  // a restart: a new system synced from the same Odoo
  const s2 = createSystem({ seed: 7 });
  await syncFromOdoo(s2, emu.odoo);
  assert.equal(s2.ont.get(id).state, "closed");
  assert.equal(await pollOdooStages(s2, emu.odoo), 0);
  // a cancel goes back the same way
  act(s, "P-004", "update_work_order", { workOrderId: "WO-MR-2026-0272", patch: { state: "cancelled" } });
  await wb.pending();
  assert.equal(emu.req(316).stage_id, emu.stage("Cancelled"));
});
