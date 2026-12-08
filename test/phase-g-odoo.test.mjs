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
import { odooFor } from "@novatek/server/server.mjs";
import { overlay } from "../src/state.mjs";
import { isolationOf, assetIsolation } from "../src/functions.mjs";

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
  return { data, odoo, rec, stage, port: srv.address().port, req: (id) => rec("maintenance.request", (r) => r.id === id) };
}
const as = (s, id) => ({ kind: "person", id, clearance: s.ont.get(id).clearance });
const act = (s, who, action, params) => { const r = s.actions.invoke({ action, params, actor: as(s, who) }); assert.equal(r.status, "done", `${action}: ${r.reason}`); return r.decision; };
const WO = "WO-MR-2026-0268", REQ = 311, RWPA = "AST-30819"; // an open Odoo-made job on RWP-A, Odoo's request 311
const leftOpen = (s, woId) => s.ont.list("Alert", (a) => a.targetId === woId && /still open/.test(a.title));
const toldEnded = (s, personId) => s.ont.list("Notification", (n) => n.aboutId === WO && n.to?.includes(personId) && /Odoo/.test(n.message));
const byOdoo = (s) => s.audit.all().filter((e) => e.actor === "ODOO" && e.action === "update_work_order");
// a restart: the saved changes laid over a fresh system, then the boot sync
async function restart(s, emu) {
  const s2 = createSystem({ seed: 7 });
  overlay(s2.ont, JSON.parse(JSON.stringify(s.changes())), s2.changes);
  await syncFromOdoo(s2, emu.odoo);
  return s2;
}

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
  const s2 = await restart(s, emu); // the pending mark is saved state
  const wb2 = odooWriteBack(s2, emu.odoo, { log: (l) => assert.fail(l) });
  wb2.catchUp();
  await wb2.pending();
  assert.equal(emu.req(314).stage_id, emu.stage("Done"));
  assert.equal(s2.ont.get("WO-MR-2026-0270").state, "closed");
  // sent once: the next start sends nothing
  let calls = 0;
  const s3 = await restart(s2, emu), wb3 = odooWriteBack(s3, { ...emu.odoo, call: (...a) => { calls++; return emu.odoo.call(...a); } }, { log: (l) => assert.fail(l) });
  wb3.catchUp();
  await wb3.pending();
  assert.equal(calls, 0);
});

test("G1b review 2, I-B/M-a/M-f: WaterOS's own Done is known after a restart; an Odoo user's later stage is Odoo's", async () => {
  const W = "WO-MR-2026-0270", R = 314;
  // an Odoo user reopens the request after WaterOS's close: no restart writes WaterOS's old Done back, and WaterOS follows
  {
    const emu = await emulator(), s = createSystem({ seed: 7 });
    await syncFromOdoo(s, emu.odoo);
    const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
    act(s, "P-004", "update_work_order", { workOrderId: W, patch: { state: "closed" } });
    await wb.pending();
    await emu.odoo.call("maintenance.request", "write", [[R], { stage_id: emu.stage("In Progress"), close_date: false }]);
    for (let i = 0; i < 2; i++) {
      const s2 = await restart(s, emu), wb2 = odooWriteBack(s2, emu.odoo, { log: (l) => assert.fail(l) });
      wb2.catchUp();
      await wb2.pending();
      assert.equal(emu.req(R).stage_id, emu.stage("In Progress"));
      assert.equal(s2.ont.get(W).state, "in_progress");
    }
  }
  // after a restart, a planner's reopen of WaterOS's own close reaches Odoo, and Odoo is not blamed for a re-close
  {
    const emu = await emulator(), s = createSystem({ seed: 7 });
    await syncFromOdoo(s, emu.odoo);
    const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
    act(s, "P-004", "update_work_order", { workOrderId: W, patch: { state: "closed" } });
    await wb.pending();
    const s2 = await restart(s, emu), wb2 = odooWriteBack(s2, emu.odoo, { log: (l) => assert.fail(l) });
    wb2.catchUp();
    act(s2, "P-004", "update_work_order", { workOrderId: W, patch: { state: "in_progress" } });
    await wb2.pending();
    assert.equal(s2.ont.get(W).state, "in_progress");
    assert.equal(emu.req(R).stage_id, emu.stage("In Progress"));
    assert.equal(byOdoo(s2).length, 0);
  }
  // an Odoo user who reopens and, once WaterOS has read that, sets Done again has decided: that Done is Odoo's
  // (review 3: ownership is by stage, dropped once WaterOS reads another stage)
  {
    const emu = await emulator(), s = createSystem({ seed: 7 });
    await syncFromOdoo(s, emu.odoo);
    const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
    act(s, "P-004", "update_work_order", { workOrderId: W, patch: { state: "closed" } });
    await wb.pending();
    await emu.odoo.call("maintenance.request", "write", [[R], { stage_id: emu.stage("In Progress"), close_date: false }]);
    assert.equal(await wb.poll(), 1);
    assert.equal(s.ont.get(W).state, "in_progress");
    await emu.odoo.call("maintenance.request", "write", [[R], { stage_id: emu.stage("Done"), close_date: "2026-11-20" }]);
    assert.equal(await wb.poll(), 1);
    assert.deepEqual([emu.req(R).stage_id, emu.req(R).close_date], [emu.stage("Done"), "2026-11-20"]);
    assert.deepEqual([s.ont.get(W).state, s.ont.get(W).closed, s.ont.get(W).endedBy], ["closed", "2026-11-20", "ODOO"]);
    assert.equal(byOdoo(s).length, 2);
  }
});

test("G1b review 3: WaterOS's own Done stays its own through an unrelated Odoo edit; a planner's reopen reaches Odoo", async () => {
  const W = "WO-MR-2026-0270", R = 314;
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
  act(s, "P-004", "update_work_order", { workOrderId: W, patch: { state: "closed" } });
  await wb.pending();
  await emu.odoo.call("maintenance.request", "write", [[R], { description: "note added by an Odoo user" }]);
  assert.equal(await wb.poll(), 0);
  act(s, "P-004", "update_work_order", { workOrderId: W, patch: { state: "in_progress" } });
  await wb.pending();
  assert.deepEqual([s.ont.get(W).state, emu.req(R).stage_id], ["in_progress", emu.stage("In Progress")]);
  assert.equal(byOdoo(s).length, 0);
});

test("G1b review 3: a work order WaterOS ended before the stage write-back keeps its end at the first start, and Odoo gets it", async () => {
  const W = "WO-MR-2026-0270", R = 314;
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  act(s, "P-004", "update_work_order", { workOrderId: W, patch: { state: "closed" } }); // no write-back running: an old build
  act(s, "P-004", "update_work_order", { workOrderId: "WO-MR-2026-0272", patch: { state: "cancelled" } });
  s.ont.remove("MIG-ODOO-STAGE-1"); // an old build's saved state has no migration flag (review 4)
  const s2 = await restart(s, emu);
  assert.deepEqual([s2.ont.get(W).state, s2.ont.get("WO-MR-2026-0272").state], ["closed", "cancelled"]);
  assert.equal(byOdoo(s2).length, 0);
  const wb = odooWriteBack(s2, emu.odoo, { log: (l) => assert.fail(l) });
  wb.catchUp();
  await wb.pending();
  assert.deepEqual([emu.req(R).stage_id, emu.req(316).stage_id], [emu.stage("Done"), emu.stage("Cancelled")]);
});

test("G1b review 3: the poll resends a stage write that failed while WaterOS runs", async () => {
  const W = "WO-MR-2026-0270", R = 314;
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  let down = true;
  const logs = [], flaky = { searchRead: (...a) => emu.odoo.searchRead(...a), call: (...a) => (down ? Promise.reject(new Error("Odoo is down")) : emu.odoo.call(...a)) };
  const wb = odooWriteBack(s, flaky, { log: (l) => logs.push(l) });
  act(s, "P-004", "update_work_order", { workOrderId: W, patch: { state: "closed" } });
  await wb.pending();
  assert.equal(logs.length, 1);
  down = false;
  assert.equal(await wb.poll(), 0);
  assert.equal(emu.req(R).stage_id, emu.stage("Done"));
  assert.equal(s.ont.get(W).odooStagePending ?? null, null);
});

test("G1b review 3: a flapping Odoo stage raises the open-permit alert once; a reopen or the permit's close resolves it", async () => {
  const { emu, s, wb, pt } = await running();
  const all = () => s.ont.list("Alert", (a) => a.targetId === WO && /still open/.test(a.title));
  const active = () => all().filter((a) => a.state === "active");
  const told = () => s.ont.list("Notification", (n) => n.aboutId === WO && /still open/.test(n.message));
  let first = null;
  for (let i = 0; i < 3; i++) {
    await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("Done"), close_date: "2026-11-19" }]);
    assert.equal(await wb.poll(), 1);
    assert.equal(active().length, 1, `close ${i}`);
    first ??= told().length;
    await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("In Progress"), close_date: false }]);
    assert.equal(await wb.poll(), 1);
    assert.equal(active().length, 0, `reopen ${i}`);
  }
  assert.equal(all().length, 1);
  assert.equal(told().length, first);
  // closed again, then the permit is handed back: the alert is resolved
  await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("Done"), close_date: "2026-11-19" }]);
  await wb.poll();
  assert.equal(active().length, 1);
  act(s, "P-009", "close_permit", { permitId: pt });
  assert.equal(active().length, 0);
});

test("G1b review 3: Odoo closing a permit a job is working under tells the job's person, the holder and the supervisors", async () => {
  // through the poll: PTW-1180 on DP-2, P-032 working WO-26044 under it
  {
    const emu = await emulator(), s = createSystem({ seed: 7 });
    await syncFromOdoo(s, emu.odoo);
    const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
    const ex = act(s, "P-032", "start_execution", { workOrderId: "WO-26044", personId: "P-032" }).objects[0];
    const holder = s.ont.get("PTW-1180").holderId;
    await emu.odoo.call("x_permit", "write", [[emu.rec("x_permit", (p) => p.name === "PTW-1180").id], { state: "closed", closed_at: "2026-10-15 10:00:00" }]);
    assert.equal(await wb.poll(), 1);
    assert.equal(s.ont.get(ex).state, "running"); // locked, not cancelled
    const told = s.ont.list("Notification", (n) => n.aboutId === "PTW-1180" && /Odoo closed|closed in Odoo/.test(n.message));
    const to = told.flatMap((n) => n.to);
    assert.ok(to.includes("P-032"), to.join());
    if (holder) assert.ok(to.includes(holder), to.join());
    const [al] = s.ont.list("Alert", (a) => a.targetId === "PTW-1180" && a.state === "active");
    assert.match(al.title, /closed in Odoo with isolations still applied/);
    assert.ok(to.some((id) => s.ont.get(id).role === "shift_supervisor"), to.join());
    for (const n of told) { const p = s.ont.get(n.to[0]); assert.ok(s.ont.view({ id: p.id, clearance: p.clearance }).get(n.id), n.to[0]); }
  }
  // the handler itself: a WaterOS permit under a running job
  {
    const { s, pt } = await running();
    s.actions.asSystem("close_permit", { permitId: pt }, "ODOO");
    assert.ok(s.ont.list("Notification", (n) => n.aboutId === pt && n.to.includes("P-028")).length);
    assert.equal(s.ont.list("Alert", (a) => a.targetId === pt && a.state === "active").length, 1);
  }
});

test("G1b review 2, I-A/M-g: a poll waits for the write-back and skips WaterOS's own Done; concurrent polls are one", async () => {
  const W = "WO-MR-2026-0270", R = 314;
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  let reads = 0;
  const counting = { ...emu.odoo, searchRead: (model, ...a) => { if (model === "maintenance.request") reads++; return emu.odoo.searchRead(model, ...a); } };
  const wb = odooWriteBack(s, counting, { log: (l) => assert.fail(l) });
  const d = act(s, "P-004", "update_work_order", { workOrderId: W, patch: { state: "closed" } });
  await wb.pending();
  assert.equal(s.actions.reverse(d.id, as(s, "P-004")).status, "done");
  // the tick fires before the reopen reaches Odoo: neither path ends it
  assert.equal(await pollOdooStages(s, emu.odoo), 0);
  const polls = [wb.poll(), wb.poll(), wb.poll()];
  assert.deepEqual(await Promise.all(polls), [0, 0, 0]);
  assert.equal(reads, 1);
  await wb.pending();
  assert.equal(s.ont.get(W).state, "open");
  assert.equal(emu.req(R).stage_id, emu.stage("Approved"));
  assert.equal(byOdoo(s).length, 0);
  // single flight still ends what Odoo ended
  await emu.odoo.call("maintenance.request", "write", [[R], { stage_id: emu.stage("Done"), close_date: "2026-11-19" }]);
  assert.deepEqual(await Promise.all([wb.poll(), wb.poll()]), [1, 1]);
  assert.equal(reads, 2);
  assert.equal(byOdoo(s).length, 1);
});

test("G1b review 2, I-C/M-d: a permit left open is flagged only for its own work order, never under another's running job, once", async () => {
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  const pt = act(s, "P-009", "open_permit", { assetId: RWPA, kind: "general", holderId: "P-028", workOrderId: WO }).objects[0];
  act(s, "P-009", "record_isolation", { permitId: pt, point: "MCC" });
  const dup = act(s, "P-004", "create_work_order", { assetId: RWPA, title: "RWP-A noisy (dup)" }).objects[0];
  act(s, "P-004", "update_work_order", { workOrderId: dup, patch: { state: "cancelled" } }); // the permit is WO's, not dup's
  const ex = act(s, "P-028", "start_execution", { workOrderId: WO, personId: "P-028" }).objects[0];
  const dup2 = act(s, "P-004", "create_work_order", { assetId: RWPA, title: "RWP-A again" }).objects[0];
  act(s, "P-004", "update_work_order", { workOrderId: dup2, patch: { state: "closed" } });
  assert.equal(s.ont.get(ex).state, "running");
  assert.deepEqual([leftOpen(s, dup).length, leftOpen(s, dup2).length], [0, 0]);
  assert.equal(s.ont.list("Notification", (n) => [dup, dup2].includes(n.aboutId)).length, 0);
  // its own work order's cancel flags it, and a close after the cancel does not flag it twice
  act(s, "P-004", "update_work_order", { workOrderId: WO, patch: { state: "cancelled" } });
  assert.equal(leftOpen(s, WO).length, 1);
  act(s, "P-004", "update_work_order", { workOrderId: WO, patch: { state: "closed" } });
  assert.equal(leftOpen(s, WO).length, 1);
});

test("G1b review 2, M-b/M-c/M-e: Odoo's end can't be reopened in WaterOS; an untouched one is decided too; a done Cancelled is a cancel", async () => {
  {
    const { emu, s } = await running();
    await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("Done"), close_date: "2026-11-19" }]);
    assert.equal(await pollOdooStages(s, emu.odoo), 1);
    const r = s.actions.invoke({ action: "update_work_order", params: { workOrderId: WO, patch: { state: "in_progress" } }, actor: as(s, "P-004") });
    assert.equal(r.status, "refused");
    assert.match(r.reason, /Odoo/);
    assert.equal(s.ont.get(WO).state, "closed");
    assert.equal(s.actions.invoke({ action: "update_work_order", params: { workOrderId: WO, patch: { title: "Renamed" } }, actor: as(s, "P-004") }).status, "done");
  }
  {
    const emu = await emulator(), s = createSystem({ seed: 7 }), W = "WO-MR-2026-0270";
    await syncFromOdoo(s, emu.odoo);
    const pt = act(s, "P-009", "open_permit", { assetId: s.ont.get(W).assetId, kind: "general", holderId: "P-028" }).objects[0];
    act(s, "P-009", "record_isolation", { permitId: pt, point: "MCC" });
    assert.equal(s.changes.has(W), false);
    await emu.odoo.call("maintenance.request", "write", [[314], { stage_id: emu.stage("Done"), close_date: "2026-11-19" }]);
    await syncFromOdoo(s, emu.odoo);
    assert.deepEqual([s.ont.get(W).state, s.ont.get(W).closed], ["closed", "2026-11-19"]);
    assert.equal(byOdoo(s).length, 1);
    assert.equal(leftOpen(s, W).length, 1);
  }
  {
    const { emu, s } = await running();
    await emu.odoo.call("maintenance.stage", "write", [[emu.stage("Cancelled")], { done: true }]);
    await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("Cancelled") }]);
    assert.equal(await pollOdooStages(s, emu.odoo), 1);
    assert.equal(s.ont.get(WO).state, "cancelled");
  }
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
  assert.equal(await pollOdooStages(s, emu.odoo), 0); // polled, and already as Odoo says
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

test("G1b follow Odoo both ways: Odoo's reopen of the end it decided reopens the work order, on the poll and at the sync", async () => {
  const reopened = (s) => s.ont.list("Decision", (d) => d.actorId === "ODOO" && d.params.patch.state === "in_progress");
  // the poll: ended by Odoo (final), then reopened by Odoo for rework
  {
    const { emu, s, wb, ex } = await running();
    await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("Done"), close_date: "2026-11-19" }]);
    assert.equal(await wb.poll(), 1);
    assert.equal(s.ont.get(WO).endedBy, "ODOO");
    await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("In Progress"), close_date: false }]);
    const before = JSON.stringify(emu.req(REQ));
    assert.equal(await wb.poll(), 1);
    const wo = s.ont.get(WO), [dec] = reopened(s);
    assert.deepEqual([wo.state, wo.closed ?? null, wo.endedBy ?? null], ["in_progress", null, null]);
    assert.deepEqual([dec.actorKind, dec.reversible], ["system", false]);
    assert.equal(s.actions.reverse(dec.id, as(s, "P-009")).status, "refused");
    // the cancelled job stays cancelled; its person is told and starts a new one
    assert.equal(s.ont.get(ex).state, "cancelled");
    assert.ok(s.ont.list("Notification", (n) => n.aboutId === WO && n.to?.includes("P-028") && /Odoo reopened/.test(n.message)).length);
    const ex2 = act(s, "P-028", "start_execution", { workOrderId: WO, personId: "P-028" }).objects[0];
    assert.equal(s.ont.get(ex2).state, "running");
    await wb.pending();
    assert.equal(JSON.stringify(emu.req(REQ)), before); // following Odoo writes nothing back
    assert.equal(await wb.poll(), 0);
  }
  // the restart sync: Odoo reopens while WaterOS is down
  {
    const { emu, s, wb } = await running();
    await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("Done"), close_date: "2026-11-19" }]);
    assert.equal(await wb.poll(), 1);
    await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("In Progress"), close_date: false }]);
    const s2 = await restart(s, emu);
    assert.equal(s2.ont.get(WO).state, "in_progress");
    assert.equal(reopened(s2).length, 1);
    assert.equal(reopened(s2)[0].reversible, false);
  }
});

test("G1b follow Odoo both ways: an Odoo reopen of WaterOS's close is followed; WaterOS's own or unsent write is not a reopen", async () => {
  const W = "WO-MR-2026-0270", R = 314;
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
  act(s, "P-004", "update_work_order", { workOrderId: W, patch: { state: "closed" } });
  await wb.pending();
  assert.equal(await wb.poll(), 0); // Odoo holds WaterOS's own Done
  assert.equal(s.ont.get(W).state, "closed");
  await emu.odoo.call("maintenance.request", "write", [[R], { stage_id: emu.stage("In Progress"), close_date: false }]);
  assert.equal(await wb.poll(), 1);
  assert.equal(s.ont.get(W).state, "in_progress");
  assert.equal(byOdoo(s).length, 1);
  // a close Odoo has not received yet is not reopened by Odoo's older stage
  const s2 = createSystem({ seed: 7 });
  await syncFromOdoo(s2, emu.odoo);
  const logs = [], dead = connectOdoo({ url: "http://127.0.0.1:1", db: "riverbend", login: "admin", key: apiKey("admin"), timeoutMs: 500 });
  const wbDead = odooWriteBack(s2, dead, { log: (l) => logs.push(l) });
  act(s2, "P-004", "update_work_order", { workOrderId: "WO-MR-2026-0272", patch: { state: "closed" } });
  await wbDead.pending();
  assert.equal(logs.length, 1);
  assert.equal(await pollOdooStages(s2, emu.odoo), 0);
  const s3 = await restart(s2, emu);
  assert.equal(s3.ont.get("WO-MR-2026-0272").state, "closed");
});

test("G1b permits: Odoo's close wins on a permit WaterOS changed, at the sync and on the poll, as ODOO, final; never reopened", async () => {
  const lockOn = (s, assetId) => isolationOf(s.ont.list("Permit", (x) => x.assetId === assetId && x.state === "open")[0], s.ont.list("IsolationPoint", (x) => x.assetId === assetId));
  const closedBy = (s) => s.ont.list("Decision", (d) => d.action === "close_permit" && d.actorId === "ODOO");
  for (const path of ["sync", "poll"]) {
    // the G2 round-2 repro: an isolation Odoo added is verified in WaterOS, then Odoo closes the permit
    const emu = await emulator(), s = createSystem({ seed: 7 });
    const pRec = emu.rec("x_permit", (p) => p.name === "PTW-1180");
    pRec.isolations = [...pRec.isolations, { point: "Extra valve", type: "mechanical", lock_no: "L-998", applied_by_id: 46, verified: false }];
    await syncFromOdoo(s, emu.odoo);
    const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
    const a = s.ont.get("PTW-1180").assetId;
    act(s, "P-008", "verify_isolation", { permitId: "PTW-1180", isoId: "PTW-1180/6" });
    assert.equal(s.changes.has("PTW-1180"), true);
    await emu.odoo.call("x_permit", "write", [[pRec.id], { state: "closed", closed_at: "2026-10-15 10:00:00" }]);
    if (path === "sync") await syncFromOdoo(s, emu.odoo);
    else assert.equal(await wb.poll(), 1);
    const pt = s.ont.get("PTW-1180");
    assert.deepEqual([pt.state, pt.closed], ["closed", "2026-10-15T10:00:00Z"], path);
    assert.equal(lockOn(s, a)?.isolated ?? false, false, path); // no stale permit keeps intrusive steps unlocked
    const [dec] = closedBy(s);
    assert.deepEqual([dec?.actorKind, dec?.reversible], ["system", false], path);
    assert.equal(s.actions.reverse(dec.id, as(s, "P-008")).status, "refused");
    assert.ok(s.audit.all().some((e) => e.actor === "ODOO" && e.action === "close_permit" && e.ref === dec.id));
    assert.equal(s.changes().objects.find((o) => o.id === "PTW-1180").state, "closed"); // saved
    // a new permit on DP-2 can be opened
    assert.equal(s.actions.invoke({ action: "open_permit", params: { assetId: a, kind: "general", holderId: "P-032" }, actor: as(s, "P-009") }).status, "done", path);
    // Odoo's reopen is not followed: a reopen is a fresh permit
    await emu.odoo.call("x_permit", "write", [[pRec.id], { state: "issued", closed_at: false }]);
    assert.equal(await wb.poll(), 0);
    await syncFromOdoo(s, emu.odoo);
    assert.equal(s.ont.get("PTW-1180").state, "closed");
    assert.equal(closedBy(s).length, 1);
  }
});

test("G1b permits: an Odoo permit's isolations always come from Odoo; a WaterOS verify carries over only on the same isolation", async () => {
  const run = async (verify) => {
    const emu = await emulator(), s = createSystem({ seed: 7 });
    const pRec = emu.rec("x_permit", (p) => p.name === "PTW-1180");
    pRec.isolations = [...pRec.isolations, { point: "Extra valve", type: "mechanical", lock_no: "L-998", applied_by_id: pRec.isolations[0].applied_by_id, verified: false }];
    await syncFromOdoo(s, emu.odoo);
    const asset = s.ont.get("PTW-1180").assetId;
    if (verify) {
      act(s, "P-010", "verify_isolation", { permitId: "PTW-1180", isoId: "PTW-1180/6" });
      assert.equal(assetIsolation(s.ont, asset).isolated, true);
      assert.equal(s.changes.has("PTW-1180"), true);
    }
    return { emu, s, pRec, asset };
  };
  // the G2 round-3 repro: Odoo un-verifies isolation 1 and lifts isolation 2 after WaterOS verified #6 -> not isolated
  for (const verify of [true, false]) {
    const { emu, s, pRec, asset } = await run(verify);
    pRec.isolations = pRec.isolations.slice(0, 1).map((i) => ({ ...i, verified: false })).concat(pRec.isolations.slice(2));
    await syncFromOdoo(s, emu.odoo);
    const isos = s.ont.get("PTW-1180").isolations;
    assert.equal(isos.length, 5, String(verify));
    assert.equal(isos[0].verified, false, String(verify));
    assert.equal(assetIsolation(s.ont, asset).isolated, false, String(verify));
    // "Extra valve" moved to /5: a verify is never carried to another isolation (fail safe)
    assert.ok(!isos.some((i) => i.verifiedBy === "P-010"), String(verify));
  }
  // nothing changed in Odoo: WaterOS's verify of #6 stays, and a WaterOS-recorded isolation is kept
  {
    const { emu, s, asset } = await run(true);
    act(s, "P-009", "record_isolation", { permitId: "PTW-1180", point: "Local isolator" });
    const mine = s.ont.get("PTW-1180").isolations.find((i) => !i.isoId.startsWith("PTW-1180/"));
    await syncFromOdoo(s, emu.odoo);
    const isos = s.ont.get("PTW-1180").isolations;
    assert.equal(isos.find((i) => i.isoId === "PTW-1180/6").verifiedBy, "P-010");
    assert.ok(isos.some((i) => i.isoId === mine.isoId));
    assert.equal(assetIsolation(s.ont, asset).isolated, true); // the carried verify still counts
  }
});

test("G1b review 4, I-1: a WaterOS verify is never carried onto a new lock Odoo applied in the old one's place", async () => {
  const emu = await emulator(), s = createSystem({ seed: 7 });
  const pRec = emu.rec("x_permit", (p) => p.name === "PTW-1180");
  pRec.isolations = pRec.isolations.map((i, k) => (k === 4 ? { ...i, verified: false } : i));
  await syncFromOdoo(s, emu.odoo);
  const asset = s.ont.get("PTW-1180").assetId;
  act(s, "P-010", "verify_isolation", { permitId: "PTW-1180", isoId: "PTW-1180/5" });
  assert.equal(assetIsolation(s.ont, asset).isolated, true);
  const old5 = pRec.isolations[4];
  pRec.isolations = [...pRec.isolations.slice(0, 4), { ...old5, lock_no: "L-NEW-777", verified: false }];
  await syncFromOdoo(s, emu.odoo);
  const i5 = s.ont.get("PTW-1180").isolations[4];
  assert.deepEqual([i5.lockNo, i5.verifiedBy ?? null, i5.verified], ["L-NEW-777", null, false]);
  assert.equal(assetIsolation(s.ont, asset).isolated, false);
});

test("G1b review 4, I-2: a move to another stage meaning the same state keeps WaterOS's mark; an Odoo reopen after it is followed", async () => {
  const W = "WO-MR-2026-0270", R = 314;
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
  act(s, "P-004", "update_work_order", { workOrderId: W, patch: { state: "closed" } });
  await wb.pending();
  const sid = await emu.odoo.call("maintenance.stage", "create", [{ name: "Closed - archived", done: true, sequence: 99 }]);
  const archived = Array.isArray(sid) ? sid[0] : sid;
  await emu.odoo.call("maintenance.request", "write", [[R], { stage_id: archived }]);
  assert.equal(await wb.poll(), 0);
  assert.deepEqual([s.ont.get(W).state, s.ont.get(W).odooStage?.id], ["closed", archived]);
  await emu.odoo.call("maintenance.request", "write", [[R], { stage_id: emu.stage("In Progress") }]); // while WaterOS is down
  const s2 = await restart(s, emu), wb2 = odooWriteBack(s2, emu.odoo, { log: (l) => assert.fail(l) });
  wb2.catchUp();
  await wb2.pending();
  assert.equal(s2.ont.get(W).state, "in_progress");
  assert.equal(emu.req(R).stage_id, emu.stage("In Progress"));
});

test("G1b review 4, I-2: the old-ends migration runs once, and skips an end the system decided last", async () => {
  const W = "WO-MR-2026-0270", R = 314;
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  assert.ok(s.ont.get("MIG-ODOO-STAGE-1"), "the first start leaves its flag");
  // an a0a1b6f-like history: a person's close (no write-back running), then Odoo's cancel followed with no endedBy kept
  act(s, "P-004", "update_work_order", { workOrderId: W, patch: { state: "closed" } });
  await emu.odoo.call("maintenance.request", "write", [[R], { stage_id: emu.stage("Cancelled") }]);
  assert.equal(await pollOdooStages(s, emu.odoo), 1);
  s.ont.upsert({ id: W, type: "WorkOrder", endedBy: null, odooStage: null });
  s.ont.remove("MIG-ODOO-STAGE-1");
  await emu.odoo.call("maintenance.request", "write", [[R], { stage_id: emu.stage("In Progress") }]);
  const s2 = await restart(s, emu), wb2 = odooWriteBack(s2, emu.odoo, { log: (l) => assert.fail(l) });
  wb2.catchUp();
  await wb2.pending();
  assert.equal(s2.ont.get(W).state, "in_progress");
  assert.equal(emu.req(R).stage_id, emu.stage("In Progress"));
  // the r2 history: an old build's close reached Odoo (no mark kept), and Odoo has since moved the request on: followed
  {
    const emu3 = await emulator(), u = createSystem({ seed: 7 });
    await syncFromOdoo(u, emu3.odoo);
    const wbu = odooWriteBack(u, emu3.odoo, { log: (l) => assert.fail(l) });
    act(u, "P-004", "update_work_order", { workOrderId: W, patch: { state: "closed" } });
    await wbu.pending();
    u.ont.upsert({ id: W, type: "WorkOrder", odooStage: null });
    u.ont.remove("MIG-ODOO-STAGE-1");
    await emu3.odoo.call("maintenance.request", "write", [[R], { stage_id: emu3.stage("In Progress") }]);
    const u2 = await restart(u, emu3), wbu2 = odooWriteBack(u2, emu3.odoo, { log: (l) => assert.fail(l) });
    wbu2.catchUp();
    await wbu2.pending();
    assert.deepEqual([u2.ont.get(W).state, emu3.req(R).stage_id], ["in_progress", emu3.stage("In Progress")]);
  }
  // once flagged, a later start never marks a markless end again
  const emu2 = await emulator(), t = createSystem({ seed: 7 });
  await syncFromOdoo(t, emu2.odoo);
  act(t, "P-004", "update_work_order", { workOrderId: W, patch: { state: "closed" } }); // no write-back: no mark, no pending
  await emu2.odoo.call("maintenance.request", "write", [[R], { stage_id: emu2.stage("In Progress") }]);
  const t2 = await restart(t, emu2);
  assert.equal(t2.ont.get(W).state, "in_progress");
});

test("G1b review 4, I-3: the poll takes an Odoo permit's isolations, so a lift locks the steps without a restart", async () => {
  for (const verify of [false, true]) {
    const emu = await emulator(), s = createSystem({ seed: 7 });
    const pRec = emu.rec("x_permit", (p) => p.name === "PTW-1180");
    if (verify) pRec.isolations = pRec.isolations.map((i, k) => (k === 4 ? { ...i, verified: false } : i));
    await syncFromOdoo(s, emu.odoo);
    const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
    const asset = s.ont.get("PTW-1180").assetId;
    if (verify) act(s, "P-010", "verify_isolation", { permitId: "PTW-1180", isoId: "PTW-1180/5" });
    assert.equal(assetIsolation(s.ont, asset).isolated, true);
    assert.equal(await wb.poll(), 0, "nothing moved yet");
    await emu.odoo.call("x_permit", "write", [[pRec.id], { isolations: [] }]);
    assert.equal(await wb.poll(), 1);
    assert.equal(assetIsolation(s.ont, asset).isolated, false, String(verify));
    assert.equal(s.ont.get("PTW-1180").isolations.filter((i) => i.isoId.startsWith("PTW-1180/")).length, 0);
  }
});

test("G1b review 4, M-1: undoing a permit close does not re-raise the open-permit alert on a work order Odoo reopened", async () => {
  const { emu, s, wb, pt } = await running();
  const active = () => s.ont.list("Alert", (a) => a.targetId === WO && /still open/.test(a.title) && a.state === "active");
  act(s, "P-004", "update_work_order", { workOrderId: WO, patch: { state: "closed" } });
  await wb.pending();
  assert.equal(active().length, 1);
  const dc = act(s, "P-009", "close_permit", { permitId: pt });
  assert.equal(active().length, 0);
  await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("In Progress") }]);
  assert.equal(await wb.poll(), 1);
  assert.equal(s.ont.get(WO).state, "in_progress");
  assert.equal(s.actions.reverse(dc.id, as(s, "P-009")).status, "done");
  assert.equal(s.ont.get(pt).state, "open");
  assert.equal(active().length, 0);
});

// review 5: PTW-1180 with isolation /5 unverified in Odoo, verified in WaterOS by P-010
async function verified5({ applier } = {}) {
  const emu = await emulator(), s = createSystem({ seed: 7 });
  const pRec = emu.rec("x_permit", (p) => p.name === "PTW-1180");
  pRec.isolations = pRec.isolations.map((i, k) => (k === 4 ? { ...i, verified: false, ...(applier ? { applied_by_id: applier } : {}) } : i));
  await syncFromOdoo(s, emu.odoo);
  const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
  const asset = s.ont.get("PTW-1180").assetId;
  act(s, "P-010", "verify_isolation", { permitId: "PTW-1180", isoId: "PTW-1180/5" });
  assert.equal(assetIsolation(s.ont, asset).isolated, true);
  const write = (vals) => emu.odoo.call("x_permit", "write", [[pRec.id], vals]);
  return { emu, s, wb, asset, pRec, write, orig: pRec.isolations.map((i) => ({ ...i })) };
}

test("G1b review 5, I-1/I-2: an Odoo edit of the permit since WaterOS's verify drops it; nothing edited, it stays", async () => {
  // the same person's lock lifted and put back between two reads (a run test), and a lock moved between two contractors
  // WaterOS does not hold: the verify does not carry, on the poll or at a restart
  const emps = (emu) => emu.data.models["hr.employee"].records;
  for (const mode of ["relock", "unmapped"]) {
    const probe = await emulator(), outsiders = emps(probe).filter((e) => !e.x_wwos_person).map((e) => e.id);
    const { emu, s, wb, asset, write, orig } = await verified5(mode === "unmapped" ? { applier: outsiders[0] } : {});
    if (mode === "unmapped") assert.equal(s.ont.get("PTW-1180").isolations[4].appliedBy, null);
    await write({ isolations: orig.slice(0, 4) });
    const back = mode === "relock" ? orig : [...orig.slice(0, 4), { ...orig[4], applied_by_id: outsiders[1] ?? outsiders[0] }];
    await write({ isolations: back });
    await wb.poll();
    assert.equal(s.ont.get("PTW-1180").isolations[4].verifiedBy ?? null, null, mode);
    assert.equal(assetIsolation(s.ont, asset).isolated, false, mode);
    await syncFromOdoo(s, emu.odoo);
    assert.equal(assetIsolation(s.ont, asset).isolated, false, mode);
  }
  // any Odoo edit of the permit fails safe (a re-verify is the safe direction)
  {
    const { s, wb, asset, write } = await verified5();
    await write({ x_note: "radio check at 10:00" });
    await wb.poll();
    assert.equal(assetIsolation(s.ont, asset).isolated, false);
  }
  // no Odoo edit: the verify stays through polls and a restart sync
  {
    const { emu, s, wb, asset } = await verified5();
    await wb.poll();
    await syncFromOdoo(s, emu.odoo);
    assert.equal(s.ont.get("PTW-1180").isolations[4].verifiedBy, "P-010");
    assert.equal(assetIsolation(s.ont, asset).isolated, true);
  }
});

test("G1b review 5, I-2a: the emulator gives each isolation a line id and an applied time; a new one gets its own", async () => {
  const a = generateOdoo(), b = generateOdoo();
  assert.deepEqual(a.models.x_permit.records.map((p) => p.isolations), b.models.x_permit.records.map((p) => p.isolations));
  const all = a.models.x_permit.records.flatMap((p) => p.isolations || []);
  assert.ok(all.length && all.every((i) => Number.isInteger(i.id) && i.applied_at));
  assert.equal(new Set(all.map((i) => i.id)).size, all.length);
  const emu = await emulator(), pRec = emu.rec("x_permit", (p) => p.name === "PTW-1180"), before = pRec.isolations.map((i) => i.id);
  await emu.odoo.call("x_permit", "write", [[pRec.id], { isolations: [...pRec.isolations, { point: "Inlet valve V-3", type: "mechanical", lock_no: "L-901", applied_by_id: pRec.isolations[0].applied_by_id, verified: false }] }]);
  const added = pRec.isolations.at(-1);
  assert.deepEqual(pRec.isolations.slice(0, -1).map((i) => i.id), before);
  assert.ok(Number.isInteger(added.id) && !before.includes(added.id) && added.applied_at === pRec.write_date);
  const s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  const mine = s.ont.get("PTW-1180").isolations.at(-1);
  assert.deepEqual([mine.odooLine, mine.appliedAt], [added.id, added.applied_at]);
});

test("G1b review 5, I-3: the poll reads Odoo's people afresh: a new outsider's name is withheld, a corrected link holds", async () => {
  {
    const emu = await emulator(), s = createSystem({ seed: 7 });
    const emps = emu.data.models["hr.employee"].records, pRec = emu.rec("x_permit", (p) => p.name === "PTW-1180");
    await syncFromOdoo(s, emu.odoo);
    const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
    const like = emps.find((e) => !e.x_wwos_person);
    emps.push({ ...like, id: Math.max(...emps.map((e) => e.id)) + 1, name: "Sipho Dlamini", x_wwos_person: false });
    await emu.odoo.call("x_permit", "write", [[pRec.id], { isolations: [...pRec.isolations, { point: "Drain valve DV-2 chained, tagged by Sipho Dlamini", type: "mechanical", lock_no: "L-900", applied_by_id: pRec.isolations[0].applied_by_id, verified: false }] }]);
    await wb.poll();
    const pt = s.ont.get("PTW-1180").isolations.at(-1).point;
    assert.ok(!/Sipho|Dlamini/.test(pt), pt);
    assert.match(pt, /\[withheld\]/);
  }
  {
    const emu = await emulator(), s = createSystem({ seed: 7 });
    const emps = emu.data.models["hr.employee"].records, pRec = emu.rec("x_permit", (p) => p.name === "PTW-1180");
    await syncFromOdoo(s, emu.odoo);
    const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
    const e = emps.find((x) => x.x_wwos_person === "P-008");
    e.x_wwos_person = "P-010"; // Odoo corrects the link: the record was P-010's
    await emu.odoo.call("x_permit", "write", [[pRec.id], { isolations: [...pRec.isolations, { point: "Inlet valve V-3", type: "mechanical", lock_no: "L-901", applied_by_id: e.id, verified: false }] }]);
    await wb.poll();
    const iso = s.ont.get("PTW-1180").isolations.at(-1);
    assert.equal(iso.appliedBy, "P-010");
    assert.equal(s.actions.invoke({ action: "verify_isolation", params: { permitId: "PTW-1180", isoId: iso.isoId }, actor: as(s, "P-010") }).status, "refused");
  }
});

test("G1b review 6, I-1: a poll's isolation read never makes an Odoo permit WaterOS's; Odoo's later edits still reach it", async () => {
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
  const pRec = emu.rec("x_permit", (p) => p.name === "PTW-1180"), receiver = Array.isArray(pRec.receiver_id) ? pRec.receiver_id[0] : pRec.receiver_id;
  const other = emu.data.models["hr.employee"].records.find((e) => e.x_wwos_person && e.id !== receiver);
  await emu.odoo.call("x_permit", "write", [[pRec.id], { x_note: "Radio check at 10:00", receiver_id: other.id }]);
  await wb.poll();
  assert.equal(s.changes.has("PTW-1180"), false);
  const s2 = await restart(s, emu);
  assert.deepEqual([s2.ont.get("PTW-1180").note, s2.ont.get("PTW-1180").holderId], ["Radio check at 10:00", other.x_wwos_person]);
  await emu.odoo.call("x_permit", "write", [[pRec.id], { x_note: "Second note" }]);
  const s3 = await restart(s2, emu);
  assert.equal(s3.ont.get("PTW-1180").note, "Second note");
});

test("G1b review 6, M-1: a name WaterOS does not hold is withheld from an isolation's kind and lock number too", async () => {
  const emu = await emulator(), s = createSystem({ seed: 7 });
  const pRec = emu.rec("x_permit", (p) => p.name === "PTW-1180"), retired = emu.data.models["hr.employee"].records.find((e) => !e.x_wwos_person);
  await syncFromOdoo(s, emu.odoo);
  const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
  await emu.odoo.call("x_permit", "write", [[pRec.id], { isolations: [...pRec.isolations, { point: `Valve by ${retired.name}`, type: `padlock of ${retired.name}`, lock_no: `L-900 ${retired.name}`, applied_by_id: pRec.isolations[0].applied_by_id, verified: false }] }]);
  const named = new RegExp(retired.name.split(" ").join("|"));
  for (const step of ["poll", "sync"]) {
    if (step === "poll") await wb.poll(); else await syncFromOdoo(s, emu.odoo);
    const i = s.ont.get("PTW-1180").isolations.at(-1);
    for (const k of ["point", "kind", "lockNo"]) assert.ok(!named.test(i[k]), `${step} ${k}: ${i[k]}`);
  }
});

test("G1b review 6: when an Odoo edit clears WaterOS verifies, the permit's shift supervisors are told once", async () => {
  for (const path of ["poll", "sync"]) {
    const { emu, s, wb, write } = await verified5();
    const told = () => s.ont.list("Notification", (n) => n.aboutId === "PTW-1180" && /changed in Odoo/.test(n.message));
    await write({ x_note: "radio check at 10:00" });
    if (path === "poll") await wb.poll(); else await syncFromOdoo(s, emu.odoo);
    const ns = told();
    assert.ok(ns.length >= 1, path);
    for (const n of ns) {
      const p = s.ont.get(n.to[0]);
      assert.equal(p.role, "shift_supervisor");
      assert.ok(s.ont.view({ id: p.id, clearance: p.clearance }).get(n.id));
      assert.equal(n.message, "PTW-1180 changed in Odoo: 1 isolation verification(s) cleared; verify again before intrusive steps");
    }
    // once per change: another poll and a sync tell no one again
    await wb.poll();
    await syncFromOdoo(s, emu.odoo);
    assert.equal(told().length, ns.length, path);
  }
  // an Odoo edit with no WaterOS verify on the permit tells no one
  const emu = await emulator(), s = createSystem({ seed: 7 });
  await syncFromOdoo(s, emu.odoo);
  const wb = odooWriteBack(s, emu.odoo, { log: (l) => assert.fail(l) });
  await emu.odoo.call("x_permit", "write", [[emu.rec("x_permit", (p) => p.name === "PTW-1180").id], { x_note: "n" }]);
  await wb.poll();
  assert.equal(s.ont.list("Notification", (n) => /changed in Odoo/.test(n.message)).length, 0);
});

test("G1b review 7: a permit Odoo closed while WaterOS was down is closed at the sync, with no verify-again notice", async () => {
  const { emu, s, write } = await verified5();
  await write({ state: "closed", closed_at: "2026-10-15 10:00:00" });
  const s2 = await restart(s, emu);
  assert.equal(s2.ont.get("PTW-1180").state, "closed");
  assert.equal(s2.ont.list("Notification", (n) => /changed in Odoo/.test(n.message)).length, 0);
});
