// The base operations layer (platform design §6.3a): with the core alone, every sellable module finds its shared objects.
import { test } from "node:test";
import assert from "node:assert/strict";
import base from "../base-ops/index.mjs";
import { loadExtensions } from "../host.mjs";
import { ACTIONS, AGENT_SPECS } from "../registry.mjs";
import { qualifies } from "../base-ops/functions.mjs";
import { actionIds, nextId } from "../base-ops/write.mjs";

test("base operations exist with only the core loaded", () => {
  loadExtensions([base]);
  for (const id of ["raise_alert","rank_alert","acknowledge_alert","notify","create_work_order","update_work_order","schedule_work","request_permit","open_permit","close_permit","record_isolation","verify_isolation","reserve_parts","raise_purchase_requisition","draft_document","submit_document"]) assert.ok(ACTIONS[id], id);
  assert.ok(AGENT_SPECS.some((s) => s.name === "Permit Guard"));
});
test("a hazard with no competence mapped needs none", () =>
  assert.deepEqual(qualifies({ id: "U-1" }, [], { asset: { id: "A-1", template: "x" }, zone: { hazard: "noise" }, wo: { priority: "P3" } }, "2026-10-01"), { ok: true, need: null, reasons: [] }));
test("confined space needs its competence in the core alone", () => {
  const q = qualifies({ id: "U-1" }, [], { asset: { id: "A-1" }, zone: { hazard: "confined-space" }, wo: { priority: "P3" } }, "2026-10-01");
  assert.equal(q.ok, false); assert.deepEqual(q.need, { type: "confined-space", level: 1 });
});
test("one id counter", () => { actionIds.reserve(100); assert.equal(nextId("T"), "T-00101"); assert.equal(actionIds.get(), 101); });
