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
  return { odoo, rec, stage, req: (id) => rec("maintenance.request", (r) => r.id === id) };
}
const as = (s, id) => ({ kind: "person", id, clearance: s.ont.get(id).clearance });
const act = (s, who, action, params) => { const r = s.actions.invoke({ action, params, actor: as(s, who) }); assert.equal(r.status, "done", `${action}: ${r.reason}`); return r.decision; };
const WO = "WO-MR-2026-0268", REQ = 311, RWPA = "AST-30819"; // an open Odoo-made job on RWP-A, Odoo's request 311
const leftOpen = (s, woId) => s.ont.list("Alert", (a) => a.targetId === woId && /still open/.test(a.title));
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
});

test("G1b: Odoo's Cancelled wins at the sync too, on a work order WaterOS changed; its job is cancelled", async () => {
  const { emu, s, ex } = await running();
  await emu.odoo.call("maintenance.request", "write", [[REQ], { stage_id: emu.stage("Cancelled") }]);
  await syncFromOdoo(s, emu.odoo);
  assert.equal(s.ont.get(WO).state, "cancelled");
  assert.equal(s.ont.get(ex).state, "cancelled");
  assert.equal(leftOpen(s, WO).length, 0); // only a close flags a permit left open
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
