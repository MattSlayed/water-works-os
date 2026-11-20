// Phase F re-run findings (report 2026-11-20-rerun): a work order closed under an open permit says so, schedule_work
// tells the assignee, and the Procedure Steward's step text never gets a double full stop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const as = (s, id, clearance = s.ont.get(id).clearance) => ({ kind: "person", id, clearance });
const act = (s, who, action, params) => { const r = s.actions.invoke({ action, params, actor: as(s, who) }); assert.equal(r.status, "done", `${action}: ${r.reason}`); return r.decision; };
const HLPB = "AST-85704";
const sups = (s) => s.ont.list("Person", (p) => p.role === "shift_supervisor").map((p) => p.id);
const told = (s, woId) => s.ont.list("Notification", (n) => n.aboutId === woId && /still open/.test(n.message));
const leftOpen = (s, woId) => s.ont.list("Alert", (a) => a.targetId === woId && /still open/.test(a.title));

const permitWith = (s, isolate = true) => {
  const pt = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  if (isolate) act(s, "P-009", "record_isolation", { permitId: pt, point: "MCC" });
  if (isolate) act(s, "P-008", "verify_isolation", { permitId: pt, point: "MCC" }); // a second supervisor (Phase G2)
  return pt;
};

test("F re-run 1: the last complete_step closing a work order under an open, isolated permit raises an alert and tells the supervisors; its undo takes both", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const wo = act(s, "P-009", "create_work_order", { assetId: HLPB, title: "rings" }).objects[0];
  const pt = permitWith(s);
  const ex = act(s, "P-028", "start_execution", { workOrderId: wo, personId: "P-028" }).objects[0];
  let last;
  for (const st of o.get(ex).steps) {
    let r = s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: st.step }, actor: as(s, "P-028") });
    if (/needs a reading/.test(r.reason || "")) r = s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: st.step, value: 1 }, actor: as(s, "P-028") });
    assert.equal(r.status, "done", r.reason);
    last = r.decision;
  }
  assert.equal(o.get(wo).state, "closed");
  const [al] = leftOpen(s, wo);
  assert.ok(al, "an alert on the work order");
  assert.equal(al.state, "active");
  assert.match(al.title, new RegExp(`${wo} closed with ${pt} still open: hand back the permit and remove the isolations`));
  assert.match(al.title, /close_permit/);
  const to = told(s, wo).flatMap((n) => n.to);
  assert.ok(to.length >= 1 && to.every((id) => sups(s).includes(id)), "only shift supervisors are told");
  for (const n of told(s, wo)) { const p = o.get(n.to[0]); assert.ok(o.view({ id: p.id, clearance: p.clearance }).get(wo)); }
  // undo: the close, the alert and the notifications go
  assert.equal(s.actions.reverse(last.id, as(s, "P-028")).status, "done");
  assert.notEqual(o.get(wo).state, "closed");
  assert.equal(leftOpen(s, wo).length, 0);
  assert.equal(told(s, wo).length, 0);
});

test("F re-run 1: update_work_order to closed under an open, isolated permit alerts once; its undo takes it; no isolation, no alert", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const wo = act(s, "P-009", "create_work_order", { assetId: HLPB, title: "rings" }).objects[0];
  const pt = permitWith(s);
  const d = act(s, "P-009", "update_work_order", { workOrderId: wo, patch: { state: "closed" } });
  assert.equal(leftOpen(s, wo).length, 1);
  assert.match(leftOpen(s, wo)[0].title, new RegExp(pt));
  assert.ok(told(s, wo).length >= 1);
  assert.equal(s.actions.reverse(d.id, as(s, "P-009")).status, "done");
  assert.equal(leftOpen(s, wo).length, 0);
  assert.equal(told(s, wo).length, 0);
  // a permit with no isolation applied, or a closed one, raises nothing
  act(s, "P-009", "close_permit", { permitId: pt });
  permitWith(s, false);
  act(s, "P-009", "update_work_order", { workOrderId: wo, patch: { state: "closed" } });
  assert.equal(leftOpen(s, wo).length, 0);
  assert.equal(told(s, wo).length, 0);
});

test("F re-run 2: schedule_work tells the assignee if their own view holds the work order, and its undo takes the notification", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const wo = act(s, "P-009", "create_work_order", { assetId: HLPB, title: "Strip HLP-B" }).objects[0];
  const mine = () => o.list("Notification", (n) => n.aboutId === wo && n.to?.includes("P-029"));
  // P-029's lapsed trade test renewed: schedule_work checks it (Phase G2); this test is about the notification
  for (const c of o.list("Competency", (c) => c.personId === "P-029" && c.competency === "trade:millwright")) o.upsert({ ...c, validTo: "2028-12-31" });
  const d =act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-029", window: "2026-11-21 day shift" });
  const [n] = mine();
  assert.ok(n, "the assignee is told");
  assert.equal(n.message, `${o.get("P-009").name} scheduled you on ${wo}: Strip HLP-B (HLP-B), 2026-11-21 day shift`);
  assert.deepEqual(n.audience, ["P-029"]);
  assert.equal(s.actions.reverse(d.id, as(s, "P-009")).status, "done");
  assert.equal(mine().length, 0);
  // a work order above the assignee's view is not theirs to do: refused (G2 review round 2), and they are told nothing
  o.upsert({ id: wo, type: "WorkOrder", minClearance: "manager" });
  const r = s.actions.invoke({ action: "schedule_work", params: { workOrderId: wo, assigneeId: "P-029" }, actor: as(s, "P-001") });
  assert.equal(r.status, "refused");
  assert.match(r.reason, new RegExp(`the assignee can't see ${wo}`));
  assert.equal(mine().length, 0);
});

test("F re-run 3: the Procedure Steward joins a verified note to a step that already ends in a full stop with one full stop", async () => {
  const { stepWithNote } = await import("../src/agents.mjs");
  assert.equal(stepWithNote("Measure the ring; reject if any point is out of band.", "sleeve oval, not undersize."), "Measure the ring; reject if any point is out of band. Sleeve oval, not undersize.");
  assert.equal(stepWithNote("Measure the ring", "sleeve oval"), "Measure the ring. Sleeve oval.");
});
