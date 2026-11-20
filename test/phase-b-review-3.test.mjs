// Plan Phase B, review round 3: an undone cancel or abandon never puts a second job on an asset (I-1); a job on a
// closed work order is over (M-1); an abandon's reason is text (M-2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem as baseSystem } from "../src/system.mjs";
import { runningJobOf } from "../src/actions.mjs";

// the works manager runs these jobs on a pump: he holds its trade, so the tests stay about the jobs (start_execution
// checks the competence, Phase G2 review)
const createSystem = (o) => { const s = baseSystem(o); s.ont.upsert({ id: "CMP-T-P-001", type: "Competency", personId: "P-001", competency: "trade:millwright", level: 3, validFrom: "2023-01-01", validTo: "2028-12-31" }); return s; };

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const HLPB = "AST-85704", mgr = "P-001";
const as = (s, id) => ({ kind: "person", id, clearance: s.ont.get(id).clearance });
const act = (s, action, params, who = mgr) => s.actions.invoke({ action, params, actor: as(s, who) });
const running = (s) => s.ont.list("Execution", (e) => e.assetId === HLPB && e.state === "running");
function second() {
  const s = createSystem({ seed: 7 });
  const w2 = act(s, "create_work_order", { assetId: HLPB, title: "second" }).decision.objects[0];
  const a = act(s, "start_execution", { workOrderId: "WO-26043", personId: mgr }).decision.objects[0];
  return { s, w2, a };
}

test("review 3, I-1: undoing a cancel is refused while another job holds the asset", () => {
  const { s, w2, a } = second();
  const c = act(s, "update_work_order", { workOrderId: "WO-26043", patch: { state: "cancelled" } });
  assert.equal(act(s, "start_execution", { workOrderId: w2, personId: mgr }).status, "done");
  const r = s.actions.reverse(c.decision.id, as(s, mgr));
  assert.equal(r.status, "refused");
  assert.match(r.reason, /HLP-B already has a running job/);
  assert.equal(running(s).length, 1);
  assert.equal(s.ont.get(a).state, "cancelled");
  assert.equal(s.ont.get("WO-26043").state, "cancelled", "nothing half-undone");
});

test("review 3, I-1: undoing an abandon is refused while another job holds the asset", () => {
  const { s, w2, a } = second();
  const ab = act(s, "abandon_execution", { executionId: a, reason: "stale" });
  assert.equal(act(s, "start_execution", { workOrderId: w2, personId: mgr }).status, "done");
  assert.equal(s.actions.reverse(ab.decision.id, as(s, mgr)).status, "refused");
  assert.equal(running(s).length, 1);
});

test("review 3, M-1: closing a work order ends its running job; steps on a closed work order are refused", () => {
  const { s, a } = second();
  assert.equal(act(s, "update_work_order", { workOrderId: "WO-26043", patch: { state: "closed" } }).status, "done");
  assert.equal(s.ont.get(a).state, "cancelled");
  assert.equal(runningJobOf(s.ont, mgr), null);
});

test("review 3, M-1: a job on a work order closed some other way is not routed to and takes no steps", () => {
  const { s, a } = second();
  s.ont.upsert({ id: "WO-26043", type: "WorkOrder", state: "closed" });
  assert.equal(runningJobOf(s.ont, mgr), null, "chat intake does not route to it");
  const r = act(s, "complete_step", { executionId: a, step: 1, value: 1 });
  assert.equal(r.status, "refused");
  assert.match(r.reason, /WO-26043 was closed/);
});

test("review 3, M-2: an abandon's reason must be text", () => {
  const { s, a } = second();
  assert.equal(act(s, "abandon_execution", { executionId: a, reason: { a: 1 } }).status, "refused");
  assert.equal(s.ont.get(a).state, "running");
});

test("review 4, I-1: undoing a job's last step is refused while another job holds the asset, with nothing half-undone", () => {
  const { s, w2, a } = second();
  const pt = act(s, "open_permit", { assetId: HLPB, kind: "general", holderId: mgr }).decision.objects[0];
  act(s, "record_isolation", { permitId: pt, point: "MCC" });
  act(s, "verify_isolation", { permitId: pt, point: "MCC" }, "P-008"); // a second person (Phase G2)
  let lastStep;
  for (const st of s.ont.get(a).steps) lastStep = act(s, "complete_step", { executionId: a, step: st.step, value: 1 });
  assert.equal(s.ont.get(a).state, "done");
  assert.equal(act(s, "start_execution", { workOrderId: w2, personId: mgr }).status, "done");
  const r = s.actions.reverse(lastStep.decision.id, as(s, mgr));
  assert.equal(r.status, "refused");
  assert.match(r.reason, /HLP-B already has a running job/);
  assert.equal(running(s).length, 1);
  assert.equal(s.ont.get(a).state, "done");
  assert.ok(s.ont.get(a).steps.every((x) => x.state === "done"), "steps untouched");
  assert.equal(s.ont.get("WO-26043").state, "closed");
});

test("review 6, I-1: undoing a plain edit to a work order with a job on it is not refused", () => {
  const { s } = second();
  for (const patch of [{ title: "renamed" }, { priority: "P1" }]) {
    const r = act(s, "update_work_order", { workOrderId: "WO-26043", patch });
    assert.equal(s.actions.reverse(r.decision.id, as(s, mgr)).status, "done", JSON.stringify(patch));
  }
  assert.equal(running(s).length, 1);
});

test("review 6, M-1: a redone work order's past-job summary is the newest job's", async () => {
  const { pastJobs } = await import("../src/brief.mjs");
  const s = createSystem({ seed: 7 });
  const pt = act(s, "open_permit", { assetId: HLPB, kind: "general", holderId: mgr }).decision.objects[0];
  act(s, "record_isolation", { permitId: pt, point: "MCC" });
  act(s, "verify_isolation", { permitId: pt, point: "MCC" }, "P-008"); // a second person (Phase G2)
  const w =act(s, "create_work_order", { assetId: HLPB, title: "redo" }).decision.objects[0];
  const run = (val) => { const id = act(s, "start_execution", { workOrderId: w, personId: mgr }).decision.objects[0]; for (const st of s.ont.get(id).steps) act(s, "complete_step", { executionId: id, step: st.step, value: val }); return id; };
  run(9999);
  act(s, "update_work_order", { workOrderId: w, patch: { state: "open" } });
  run(7);
  const pj = pastJobs(s.ont, s.ont.view({ id: mgr, clearance: "manager" }), HLPB).filter((j) => j.workOrderId === w);
  assert.equal(pj.length, 1);
  assert.ok(pj[0].readings.length && pj[0].readings.every((r) => r.value === 7), JSON.stringify(pj[0].readings));
});

test("review 7, M-b: undoing a rename of a then-closed work order is not refused by a job started after a reopen", () => {
  const s = createSystem({ seed: 7 });
  const w = act(s, "create_work_order", { assetId: HLPB, title: "x" }).decision.objects[0];
  act(s, "update_work_order", { workOrderId: w, patch: { state: "closed" } });
  const rn = act(s, "update_work_order", { workOrderId: w, patch: { title: "renamed" } });
  act(s, "update_work_order", { workOrderId: w, patch: { state: "open" } });
  assert.equal(act(s, "start_execution", { workOrderId: w, personId: mgr }).status, "done");
  assert.equal(s.actions.reverse(rn.decision.id, as(s, mgr)).status, "done");
});
