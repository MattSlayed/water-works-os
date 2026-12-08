// Plan Phase B, review round 2: a stale running job never locks its asset for good (I-1); the sampling round keeps the
// one-job rule (M-1); the card says a job is under way (M-2); a cancelled work order is never closed by its job (M-4).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSystem as baseSystem } from "../src/system.mjs";
import { snapshotOf } from "../src/state.mjs";
import { runningJobOf } from "../src/actions.mjs";
import { jobChoice } from "../web/board-agent.js";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const HLPB = "AST-85704";
// the works manager and the planner run these jobs on a pump: they hold its trade, so the tests stay about the jobs
// (start_execution checks the competence, Phase G2 review)
const createSystem = (o) => { const s = baseSystem(o); for (const id of ["P-001", "P-004"]) s.ont.upsert({ id: `CMP-T-${id}`, type: "Competency", personId: id, competency: "trade:millwright", level: 3, validFrom: "2023-01-01", validTo: "2028-12-31" }); return s; };
const as =(s, id) => ({ kind: "person", id, clearance: s.ont.get(id).clearance });
const act = (s, action, params, who) => s.actions.invoke({ action, params, actor: as(s, who) });
const running = (s) => s.ont.list("Execution", (e) => e.assetId === HLPB && e.state === "running");
// the probe q1 scenario: a supervisor starts WO-26043 on HLP-B, then the server restarts from its saved state
function stale() {
  const s = createSystem({ seed: 7 }), mgr = "P-001", sup = s.ont.list("Person", (p) => p.clearance === "supervisor")[0].id;
  const w2 = act(s, "create_work_order", { assetId: HLPB, title: "second" }, mgr).decision.objects[0];
  assert.equal(act(s, "start_execution", { workOrderId: "WO-26043", personId: sup }, sup).status, "done");
  const s2 = createSystem({ seed: 7, state: JSON.parse(JSON.stringify(snapshotOf(s))) });
  return { s2, mgr, sup, w2, ex: s2.ont.list("Execution", (e) => e.workOrderId === "WO-26043")[0] };
}

test("review 2, I-1a: cancelling the work order cancels its running job and frees the asset, after a restart", () => {
  const { s2, mgr, w2, ex } = stale();
  const dec = s2.ont.list("Decision", (d) => d.action === "start_execution").at(-1);
  assert.match(s2.actions.reverse(dec.id, as(s2, mgr)).reason || "", /not reversible/, "the reverse is lost on restart");
  assert.match(act(s2, "start_execution", { workOrderId: w2, personId: mgr }, mgr).reason, /HLP-B already has a running job/);
  assert.equal(act(s2, "update_work_order", { workOrderId: "WO-26043", patch: { state: "cancelled" } }, mgr).status, "done");
  assert.equal(s2.ont.get(ex.id).state, "cancelled");
  assert.deepEqual(s2.ont.get(ex.id).steps, ex.steps, "steps left as they are");
  assert.equal(act(s2, "start_execution", { workOrderId: w2, personId: mgr }, mgr).status, "done");
});

test("review 2, I-1a: a running job whose work order is closed or cancelled some other way does not lock the asset", () => {
  const { s2, mgr, w2 } = stale();
  s2.ont.upsert({ id: "WO-26043", type: "WorkOrder", state: "closed" }); // as a sync from Odoo would
  assert.equal(act(s2, "start_execution", { workOrderId: w2, personId: mgr }, mgr).status, "done");
});

test("review 2, I-1a: undoing the cancel brings the job back", () => {
  const s = createSystem({ seed: 7 }), mgr = "P-001";
  act(s, "start_execution", { workOrderId: "WO-26043", personId: mgr }, mgr);
  const c = act(s, "update_work_order", { workOrderId: "WO-26043", patch: { state: "cancelled" } }, mgr);
  assert.equal(running(s).length, 0);
  assert.equal(s.actions.reverse(c.decision.id, as(s, mgr)).status, "done");
  assert.equal(running(s).length, 1);
});

test("review 2, I-1b: a supervisor abandons a stale job after a restart; a technician may not; the asset is free", () => {
  const { s2, mgr, sup, w2, ex } = stale();
  const tech = s2.ont.list("Person", (p) => p.clearance === "technician")[0].id;
  assert.equal(act(s2, "abandon_execution", { executionId: ex.id, reason: "left over" }, tech).status, "refused");
  assert.equal(s2.ont.get(ex.id).state, "running");
  assert.match(s2.actions.invoke({ action: "abandon_execution", params: { executionId: ex.id, reason: "x" }, actor: { kind: "agent", id: "Chat Intake", clearance: "manager" } }).status, /refused|proposed/, "human only");
  assert.equal(s2.ont.get(ex.id).state, "running");
  const r = act(s2, "abandon_execution", { executionId: ex.id, reason: "left over from before the restart" }, sup);
  assert.equal(r.status, "done", r.reason);
  assert.equal(s2.ont.get(ex.id).state, "cancelled");
  assert.equal(s2.ont.get("WO-26043").state, "in_progress", "the work order stays; only the job is abandoned");
  assert.equal(r.decision.params.reason, "left over from before the restart");
  assert.match(act(s2, "abandon_execution", { executionId: ex.id, reason: "again" }, sup).reason, /is cancelled/);
  assert.equal(act(s2, "start_execution", { workOrderId: w2, personId: mgr }, mgr).status, "done");
  // reversible while in memory, like others: abandon the new one and undo it
  const ex2 = running(s2)[0], a = act(s2, "abandon_execution", { executionId: ex2.id, reason: "wrong pump" }, mgr);
  assert.equal(s2.actions.reverse(a.decision.id, as(s2, mgr)).status, "done");
  assert.equal(s2.ont.get(ex2.id).state, "running");
  assert.match(act(s2, "abandon_execution", { executionId: ex2.id }, mgr).reason, /reason/);
});

test("review 2, M-4: a step on a job whose work order was cancelled is refused and never closes it", () => {
  const s = createSystem({ seed: 7 }), mgr = "P-001";
  const ex = s.ont.get(act(s, "start_execution", { workOrderId: "WO-26043", personId: mgr }, mgr).decision.objects[0]);
  s.ont.upsert({ id: "WO-26043", type: "WorkOrder", state: "cancelled" }); // a cancel that left the job running
  const r = act(s, "complete_step", { executionId: ex.id, step: 1 }, mgr);
  assert.match(r.reason, /WO-26043 was cancelled/);
  assert.equal(s.ont.get("WO-26043").state, "cancelled");
});

test("review 2, M-1: a second sampling round on the raw-water point is refused while one runs", () => {
  const s = createSystem({ seed: 7 }), mgr = "P-001";
  for (const id of ["GEO-T1", "GEO-T2"]) s.ont.upsert({ id, type: "GeoDetection", sceneId: "S2-X", aoiId: "AOI-X", kind: "plume", status: "suggested", sampleIds: [] });
  const busy = s.ont.list("Execution", (e) => e.assetId === "AST-SMP-RAW" && e.state === "running").length;
  const r1 = act(s, "start_sampling_round", { detectionId: "GEO-T1" }, mgr), r2 = act(s, "start_sampling_round", { detectionId: "GEO-T2" }, mgr);
  assert.equal([r1, r2].filter((r) => r.status === "done").length, busy ? 0 : 1);
  assert.match((busy ? r1 : r2).reason, /already has a running job; one job runs on an asset at a time/);
  assert.equal(s.ont.list("Execution", (e) => e.assetId === "AST-SMP-RAW" && e.state === "running").length, 1);
});

test("review 2, M-1: chat intake takes the person's latest running job, whatever the list order", () => {
  const src = readFileSync(new URL("../src/channels.mjs", import.meta.url), "utf8") + readFileSync(new URL("../src/agents-legacy.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /e\.personId === (sender\.id|me) && e\.state === "running"\)\[0\]/, "no first-in-list pick");
  const s = createSystem({ seed: 7 });
  s.ont.upsert({ id: "EXE-T-NEW", type: "Execution", personId: "P-028", assetId: "AST-X", workOrderId: "WO-X", state: "running", startedAt: "2026-11-20T09:00:00Z", steps: [] });
  s.ont.upsert({ id: "EXE-T-OLD", type: "Execution", personId: "P-028", assetId: "AST-Y", workOrderId: "WO-Y", state: "running", startedAt: "2026-11-19T09:00:00Z", steps: [] });
  assert.equal(runningJobOf(s.ont, "P-028").id, "EXE-T-NEW");
  assert.equal(runningJobOf(s.ont, "P-NOBODY"), null);
});

test("review 2, M-2: someone else's job under way on the asset is a line, not Start buttons; a supervisor may abandon it", () => {
  const work = [{ id: "WO-26043", state: "in_progress" }, { id: "WO-N-1", state: "requested" }];
  assert.deepEqual(jobChoice(work, [], "AST-85704", "WO-26043"), { ex: null, wo: null, start: [], busy: "WO-26043" });
  const mine = { id: "EXE-1", workOrderId: "WO-26043", assetId: "AST-85704", state: "running", steps: [] };
  assert.deepEqual(jobChoice(work, [mine], "AST-85704", "WO-26043"), { ex: mine, wo: "WO-26043", start: [] }, "my own job still comes first");
  const src = readFileSync(new URL("../web/board.js", import.meta.url), "utf8"), fn = src.slice(src.indexOf("async function renderProcedure"), src.indexOf("// a chip on a chat card"));
  assert.match(fn, /A job is under way on/);
  assert.match(fn, /Abandon job/);
  assert.match(fn, /abandon_execution/);
});
