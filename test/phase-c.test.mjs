// Plan 2026-11-20 Phase C (G1, G6, G7, G8, G9), test-first. Synced systems run the Odoo emulator in-process.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { syncFromOdoo } from "../src/odoo-sync.mjs";
import { createSystem } from "../src/system.mjs";
import { prefill, checkCard } from "../src/boards.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const srv = createOdooServer(generateOdoo());
const up = new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
after(() => srv.close());
const synced = async () => {
  await up;
  const sys = createSystem({ seed: 7 });
  await syncFromOdoo(sys, connectOdoo({ url: `http://127.0.0.1:${srv.address().port}`, db: "riverbend", login: "admin", key: apiKey("admin") }));
  return sys;
};
const as = (s, id, clearance = s.ont.get(id).clearance) => ({ kind: "person", id, clearance });
const act = (s, who, action, params) => { const r = s.actions.invoke({ action, params, actor: as(s, who) }); assert.equal(r.status, "done", `${action}: ${r.reason}`); return r.decision; };

const VALVE = "AST-VLV-15AA01-inlet";

test("C1 (G9): a synced valve's board pre-fills its filter's sheet, its 3D view, the chamber's trends and its history", async () => {
  const s = await synced(), o = s.ont, view = o.view({ id: "P-028", clearance: "technician" });
  const pre = prefill(view, o, s.tel, VALVE), valve = o.get(VALVE).positionId;
  const of = (kind) => pre.cards.filter((c) => c.kind === kind);
  assert.deepEqual(of("sheet").map((c) => [c.ref.ids, c.ref.sheet]), [[[valve], "RB-PID-05"]]);
  assert.deepEqual(of("model3d").map((c) => c.ref.ids), [[valve]]);
  assert.deepEqual(of("trend").map((c) => c.ref.ids[0]).sort(), ["SEN-F01-headloss", "SEN-F01-turb"]);
  assert.ok(of("record").some((c) => c.ref.ids.length === 3 && c.ref.ids.every((id) => o.get(id).state === "closed")));
  for (const c of pre.cards) assert.equal(checkCard(o, { minClearance: "technician" }, c), null, `${c.kind} ${c.ref.ids}`);
  const b = o.get(act(s, "P-028", "create_board", { originId: VALVE }).objects[0]);
  assert.equal(b.cards.length, pre.cards.length);
  // a pump keeps its own sensors, not a filter's
  assert.ok(prefill(view, o, s.tel, "AST-85704").cards.filter((c) => c.kind === "trend").every((c) => c.ref.ids[0].startsWith("SEN-HLP-B")));
});

test("C1 (G9 carry-over): closing a work order sets its closed date, and the undo restores it", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const wo = o.list("WorkOrder", (w) => !["closed", "cancelled"].includes(w.state) && !w.closed)[0];
  const d = act(s, "P-009", "update_work_order", { workOrderId: wo.id, patch: { state: "closed" } });
  assert.equal(o.get(wo.id).closed, s.tel.now().slice(0, 10));
  assert.equal(s.actions.reverse(d.id, as(s, "P-009")).status, "done");
  assert.equal(o.get(wo.id).closed ?? null, null);
  assert.equal(o.get(wo.id).state, wo.state);
  // a close date given is kept
  act(s, "P-009", "update_work_order", { workOrderId: wo.id, patch: { state: "closed", closed: "2026-10-01" } });
  assert.equal(o.get(wo.id).closed, "2026-10-01");
});
