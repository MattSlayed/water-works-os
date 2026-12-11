// Three proofs for a competence (R2): a knowledge check, real work and a named assessor's signature. A seeded record has none and
// counts until its own expiry; a new one counts only with all three. Qualified is not permission to start.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { proofsOf, competenceCheck, qualifies, competenceCounts } from "../src/functions.mjs";
import { profileOf } from "../src/people.mjs";
import { projectIndicators } from "../src/project-indicators.mjs";
import { syncFromOdoo } from "../src/odoo-sync.mjs";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { createServer } from "@novatek/server/server.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER", "WWOS_GEMINI_API_KEY", "WWOS_GEMINI_PROVIDER"]) delete process.env[k];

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
  const kindAt = (ref) => { const x = proofsOf(ont.get(w(ref).decision.objects[0])).work; return [x.kind, x.at]; };
  assert.deepEqual(kindAt("EXE-H01"), ["Execution", "2026-07-16"]);
  assert.deepEqual(kindAt("FND-001"), ["Finding", "2025-08-06"]);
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

const NO_PROOFS = { knowledge: null, work: null, signature: null };
test("a record missing a proof is not held: the project crew indicator", () => {
  const { ont, tel } = boot();
  const says = () => JSON.stringify(projectIndicators(ont, tel, { id: "P-001", clearance: "manager" }, "PRJ-RES2").areas.people);
  assert.ok(!says().includes("confined-space not held"));
  ont.upsert({ id: "CMP-PRJ-5", type: "Competency", proofs: NO_PROOFS });
  assert.ok(says().includes("confined-space not held"));
});

test("a partial reg3630 record does not make Drop Pack read met (agent and route); the plant-model release button follows the rule", async () => {
  const sys = boot();
  const status = (items) => items.find((i) => i.requirementId === "REQ-BD-PROC").status;
  sys.runtime.run("Drop Pack", { actingUser: { id: "P-001", clearance: "manager" }, chain: false });
  assert.equal(status(sys.ont.list("Draft", (d) => d.kind === "drop-pack")[0].data.items), "met");
  for (const c of sys.ont.list("Competency", (c) => c.competency === "reg3630:process-controller")) sys.ont.upsert({ id: c.id, type: "Competency", proofs: NO_PROOFS });
  const srv = createServer(sys); await new Promise((r) => srv.listen(0, r));
  const get = async (p) => (await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { headers: { "x-acting-user": "P-001" } })).json();
  try {
    assert.equal(status((await get("/api/compliance")).items), "gap");
    const pm = `/api/plant/models/${sys.ont.list("PlantModel")[0].id}`;
    assert.equal((await get(pm)).mayRelease, true);
    for (const c of sys.ont.list("Competency", (c) => c.competency === "c-model" && c.personId === "P-001")) sys.ont.upsert({ id: c.id, type: "Competency", proofs: NO_PROOFS });
    assert.equal((await get(pm)).mayRelease, false);
  } finally { srv.close(); }
});

test("Odoo never extends a record that carries proofs; a legacy record still takes Odoo's expiry", async () => {
  const data = generateOdoo(), srv = createOdooServer(data);
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  try {
    const odoo = connectOdoo({ url: `http://127.0.0.1:${srv.address().port}`, db: "riverbend", login: "admin", key: apiKey("admin") });
    const sys = boot(), recs = (m) => data.models[m].records;
    const emp = new Map(recs("hr.employee").map((e) => [e.id, e.x_wwos_person])), key = new Map(recs("hr.skill").map((s) => [s.id, s.x_key]));
    const [proven, legacy] = recs("hr.employee.skill").filter((s) => s.x_expiry)
      .map((s) => ({ s, c: sys.ont.list("Competency", (c) => c.personId === emp.get(s.employee_id) && c.competency === key.get(s.skill_id))[0] })).filter((x) => x.c);
    const signed = { knowledge: { ref: "K", at: "2025-12-01" }, work: { ref: "W", kind: "WorkOrder", at: "2025-12-01" }, signature: { by: "P-008", role: "shift_supervisor", at: "2025-12-02T00:00:00.000Z" } };
    // untracked: as seed records WaterOS has not changed, the only kind the sync may patch
    sys.changes.untracked(() => {
      sys.ont.upsert({ id: proven.c.id, type: "Competency", validTo: "2026-01-01", proofs: signed });
      sys.ont.upsert({ id: legacy.c.id, type: "Competency", validTo: "2026-01-01" });
    });
    await syncFromOdoo(sys, odoo, { log: () => {} });
    assert.equal(sys.ont.get(proven.c.id).validTo, "2026-01-01");
    assert.equal(sys.ont.get(legacy.c.id).validTo, legacy.s.x_expiry);
  } finally { srv.close(); }
});