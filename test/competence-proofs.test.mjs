// Three proofs for a competence (R2): a knowledge check, real work and a named assessor's signature. A seeded record has none and
// counts until its own expiry; a new one counts only with all three. Qualified is not permission to start.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { proofsOf, competenceCheck, qualifies, competenceCounts } from "../src/functions.mjs";
import { profileOf } from "../src/people.mjs";

const boot = () => {
  const sys = createSystem({ seed: 7 });
  return { ...sys, as: (id) => ({ kind: "person", id, clearance: sys.ont.get(id).clearance, role: sys.ont.get(id).role }) };
};
const PARAMS = { personId: "P-029", competency: "trade:millwright", level: 3, validTo: "2028-10-14", knowledge: { ref: "DOC-OEM-CENTRIFUGAL_PUMP", at: "2026-10-13" }, work: { ref: "WO-26036" } };

test("proofsOf: a legacy record is the HR record's signature only; a record with proofs needs all three", () => {
  const { ont } = boot();
  assert.deepEqual(proofsOf(ont.get("CMP-043")), { knowledge: null, work: null, signature: { by: null, role: null, at: "2023-01-01", source: "SYNTH-HR" }, legacy: true, missing: ["knowledge check", "real work"] });
  assert.equal(ont.list("Competency").filter((c) => proofsOf(c).legacy).length, 78);
  const partial = { id: "X", personId: "U-1", competency: "trade:x", level: 1, validTo: "2030-01-01", proofs: { knowledge: { ref: "K", at: "2026-01-01" }, work: null, signature: { by: "P-008", role: "shift_supervisor", at: "2026-01-02" } } };
  assert.deepEqual(competenceCheck({ id: "U-1" }, [partial], { type: "trade:x", level: 1 }, "2026-10-14"), { ok: false, reasons: ["trade:x lacks its real work"] });
  assert.equal(competenceCounts(partial, "2026-10-14"), false);
  assert.deepEqual(qualifies(ont.get("P-028"), ont.list("Competency"), { asset: ont.get("AST-85704"), zone: ont.get("Z07"), wo: ont.get("WO-26043") }, "2026-10-14"), { ok: true, need: null, reasons: [] });
});

test("a named assessor confirms a competence with three proofs and an expiry", () => {
  const { ont, actions, tel, as } = boot();
  const r = actions.invoke({ action: "confirm_competence", params: PARAMS, actor: as("P-008") });
  assert.equal(r.status, "done");
  const c = ont.get(r.decision.objects[0]);
  assert.deepEqual([c.personId, c.competency, c.level, c.validFrom, c.validTo], ["P-029", "trade:millwright", 3, "2026-10-14", "2028-10-14"]);
  assert.deepEqual(proofsOf(c), { knowledge: { ref: "DOC-OEM-CENTRIFUGAL_PUMP", at: "2026-10-13" }, work: { ref: "WO-26036", kind: "WorkOrder", at: "2026-08-11" },
    signature: { by: "P-008", role: "shift_supervisor", at: "2026-10-14T06:00:00.000Z" }, legacy: false, missing: [] });
  assert.ok(ont.links("P-029", { rel: "HOLDS", dir: "out" }).some((l) => l.to === c.id));
  const p = profileOf(ont, { id: "P-001", clearance: "manager" }, "P-029", tel.now()).competencies.find((x) => x.id === c.id);
  assert.equal(p.status, "valid"); assert.equal(p.signedBy, "Werner Jacobs"); assert.equal(p.proofs.missing.length, 0);
  // the other two kinds of real work, for P-028
  const w = (ref) => actions.invoke({ action: "confirm_competence", params: { ...PARAMS, personId: "P-028", work: { ref } }, actor: as("P-008") });
  assert.deepEqual([proofsOf(ont.get(w("EXE-H01").decision.objects[0])).work.kind, proofsOf(ont.get(w("EXE-H01").decision.objects[0])).work.at], ["Execution", "2026-07-16"]);
  assert.deepEqual([proofsOf(ont.get(w("FND-001").decision.objects[0])).work.kind, proofsOf(ont.get(w("FND-001").decision.objects[0])).work.at], ["Finding", "2025-08-06"]);
  // the undo takes it back
  assert.equal(actions.reverse(r.decision.id, as("P-008")).status, "done");
  assert.ok(!ont.get(c.id));
  assert.ok(!ont.links("P-029", { rel: "HOLDS", dir: "out" }).some((l) => l.to === c.id));
});

test("only a named person confirms: refusals", () => {
  const { actions, as } = boot();
  const no = (params, who, reason) => { const r = actions.invoke({ action: "confirm_competence", params: { ...PARAMS, ...params }, actor: as(who) }); assert.equal(r.status, "refused"); assert.equal(r.reason, reason); };
  no({ personId: "P-008" }, "P-008", "an assessor does not sign their own competence");
  no({}, "P-004", "confirming a competence needs a shift supervisor, the safety officer, an engineer or the works manager"); // a planner at supervisor clearance
  no({}, "P-028", "confirm_competence needs supervisor clearance");
  no({ work: { ref: "WO-26018" } }, "P-008", "real work is a closed work order, a finished job or a verified finding of this person's"); // P-028's job
  no({ validTo: "2026-10-14" }, "P-008", "the expiry date must be after today");
  no({ knowledge: { ref: "" } }, "P-008", "the knowledge check needs what was checked and its date, on or before today");
  const agent = actions.invoke({ action: "confirm_competence", params: PARAMS, actor: { kind: "agent", id: "Shift Cover", clearance: "manager" }, autonomy: "act" });
  assert.equal(agent.reason, "confirm_competence is human-only");
});

test("qualified is not permission to start: the permit and isolation still lock the step", () => {
  const { actions, as } = boot();
  assert.equal(actions.invoke({ action: "start_execution", params: { workOrderId: "WO-26043", personId: "P-029" }, actor: as("P-008") }).reason, "the person needs trade:millwright: trade:millwright lapsed on 2026-09-30");
  actions.invoke({ action: "confirm_competence", params: PARAMS, actor: as("P-008") });
  const s = actions.invoke({ action: "start_execution", params: { workOrderId: "WO-26043", personId: "P-029" }, actor: as("P-008") });
  assert.equal(s.status, "done");
  const ex = s.decision.objects[0];
  assert.equal(actions.invoke({ action: "complete_step", params: { executionId: ex, step: 1, value: 2 }, actor: as("P-029") }).status, "done");
  assert.equal(actions.invoke({ action: "complete_step", params: { executionId: ex, step: 2 }, actor: as("P-029") }).reason, "Step 2 needs an open permit to work and an applied isolation first.");
});

test("mayConfirm: an assessor role on someone else's full profile", () => {
  const { ont, tel } = boot();
  const mc = (viewer, pid) => profileOf(ont, { id: viewer, clearance: ont.get(viewer).clearance }, pid, tel.now()).mayConfirm;
  assert.equal(mc("P-008", "P-029"), true); assert.equal(mc("P-002", "P-029"), true);
  assert.equal(mc("P-004", "P-029"), false); assert.equal(mc("P-008", "P-008"), false); assert.equal(mc("P-028", "P-028"), false);
});

test("a seeded record shows its missing proofs but still counts; the status says so", () => {
  const { ont, tel } = boot();
  const p = profileOf(ont, { id: "P-001", clearance: "manager" }, "P-028", tel.now()).competencies.find((x) => x.competency === "trade:millwright");
  assert.equal(p.status, "valid"); assert.deepEqual(p.proofs.missing, ["knowledge check", "real work"]); assert.equal(p.signedBy, null);
});

test("one rule: the c-author and c-model gates and Shift Cover read competenceCheck", () => {
  const { ont, actions, as } = boot();
  const today = "2026-10-14";
  // P-002 holds c-author (CMP-068); a record with proofs but one missing replaces it: the gate shuts
  const unproven = (id, comp, personId) => ont.upsert({ id, type: "Competency", personId, competency: comp, level: 1, validFrom: "2026-01-01", validTo: "2028-12-31", proofs: { knowledge: null, work: null, signature: { by: "P-008", role: "shift_supervisor", at: "2026-01-01T00:00:00.000Z" } } });
  const propose = () => actions.invoke({ action: "propose_procedure_version", params: { procedureId: "PRC-CENTRIFUGAL_PUMP-v3", steps: [{ step: 1, text: "Isolate." }], reason: "test" }, actor: as("P-002") });
  assert.notEqual(propose().reason, "needs the c-author competence");
  ont.upsert({ id: "CMP-068", type: "Competency", validTo: "2025-01-01" });
  unproven("CMP-T1", "c-author", "P-002");
  assert.equal(propose().reason, "needs the c-author competence");
  assert.equal(competenceCounts(ont.get("CMP-T1"), today), false);
  // Shift Cover: a Reg. 3630 competence with its proofs missing is no cover; a seeded one still is
  const gap = (unprove) => { const s = boot(); if (unprove) for (const c of s.ont.list("Competency", (x) => x.competency === "reg3630:process-controller")) s.ont.upsert({ id: c.id, type: "Competency", proofs: { knowledge: null, work: null, signature: null } });
    s.runtime.run("Shift Cover", { actingUser: { id: "P-001", clearance: "manager" }, chain: false }); return s.ont.list("Draft", (d) => d.kind === "cover")[0].data; };
  assert.deepEqual([gap(false).gap, gap(true).gap, gap(true).best], [false, true, 0]);
});
