// Lessons at the step (floor story Task 8): a verified step note is offered at that step on every asset it reaches,
// crediting who shared it, and each showing counts on the note, never on the person.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { lessonsAt, creditOf, markShown } from "../src/lessons.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER", "WWOS_LESSON_CREDIT"]) delete process.env[k];

const PROC = "PRC-CENTRIFUGAL_PUMP-v3";
const as = (sys, id) => ({ kind: "person", id, clearance: sys.ont.get(id).clearance, role: sys.ont.get(id).role });
const tagged = (sys, tag) => sys.ont.list("Asset", (a) => a.positionTag === tag)[0];
const setup = ({ verify = true } = {}) => {
  const sys = createSystem({ seed: 7 });
  const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(sys, who) });
  const ok = (r) => { assert.equal(r.status, "done", r.reason); return r.decision.objects; };
  // Nomsa (P-028, millwright) shares a step 8 note on HLP-B's shaft sleeve; Megan (P-002) verifies it for the family
  const sleeve = sys.ont.list("Part", (p) => p.assetId === tagged(sys, "HLP-B").id && p.name === "Shaft sleeve")[0];
  const id = ok(act("add_knowledge_note", { text: "sleeve oval, not undersize: measure the OD at three points", partId: sleeve.id, procedureId: PROC, step: 8 }, "P-028"))[0];
  if (verify) ok(act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002"));
  return { sys, id };
};

test("a verified step note is offered at that step on every asset it reaches", async () => {
  const { sys, id } = setup();
  const hlpc = tagged(sys, "HLP-C");
  const s = sys.copilot.open({ assetId: hlpc.id, step: 8, user: as(sys, "P-029") });
  const r = await s.ask("what next?");
  assert.ok(r.answer.includes(`Lesson: sleeve oval, not undersize: measure the OD at three points [${id}]`), r.answer);
  assert.equal(sys.ont.get(id).shown, 1);
  // the history branch offers it too
  const h = await s.ask("what happened here before?");
  assert.ok(h.answer.includes(`Lesson: `) && h.answer.includes(`[${id}]`), h.answer);
  assert.equal(sys.ont.get(id).shown, 2);
  // another step offers nothing
  const other = await sys.copilot.open({ assetId: hlpc.id, step: 3, user: as(sys, "P-029") }).ask("what next?");
  assert.ok(!other.answer.includes("Lesson:"), other.answer);
  assert.deepEqual(lessonsAt(sys.ont.view(as(sys, "P-029")), { procedureId: PROC, step: 8, assetId: hlpc.id }).map((n) => n.id), [id]);
  // an asset outside the family's reach gets none
  assert.deepEqual(lessonsAt(sys.ont.view(as(sys, "P-029")), { procedureId: PROC, step: 8, assetId: tagged(sys, "DP-1").id }), []);
});

test("a candidate is never a lesson", async () => {
  const { sys, id } = setup({ verify: false });
  const hlpb = tagged(sys, "HLP-B");
  assert.deepEqual(lessonsAt(sys.ont.view(as(sys, "P-029")), { procedureId: PROC, step: 8, assetId: hlpb.id }), []);
  const r = await sys.copilot.open({ assetId: hlpb.id, step: 8, user: as(sys, "P-029") }).ask("what next?");
  assert.ok(!r.answer.includes("Lesson:"), r.answer);
  assert.equal(sys.ont.get(id).shown, undefined);
});

test("credit is a role to the model and a name to a colleague", () => {
  const { sys, id } = setup();
  const view = sys.ont.view(as(sys, "P-029")), note = sys.ont.get(id);
  assert.equal(creditOf(note, view, { forModel: true }), "millwright");
  assert.equal(creditOf(note, view), "Nomsa Dlamini");
  process.env.WWOS_LESSON_CREDIT = "role";
  try { assert.equal(creditOf(note, view), "millwright"); } finally { delete process.env.WWOS_LESSON_CREDIT; }
});

test("shown counts on the note only", async () => {
  const { sys, id } = setup();
  const people = JSON.stringify(sys.ont.list("Person"));
  markShown(sys.ont, id);
  await sys.copilot.open({ assetId: tagged(sys, "HLP-C").id, step: 8, user: as(sys, "P-029") }).ask("what next?");
  assert.equal(sys.ont.get(id).shown, 2);
  assert.equal(JSON.stringify(sys.ont.list("Person")), people);
});

test("GET /api/procedures/:id steps carry lessons for the asset asked about", async () => {
  const { sys, id } = setup();
  const srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  try {
    const get = (q) => fetch(`http://127.0.0.1:${srv.address().port}/api/procedures/${PROC}${q}`, { headers: { "x-acting-user": "P-029" } }).then((r) => r.json());
    const d = await get(`?assetId=${tagged(sys, "HLP-C").id}`);
    assert.deepEqual(d.procedure.steps.find((s) => s.step === 8).lessons, [{ id, text: "sleeve oval, not undersize: measure the OD at three points", credit: "Nomsa Dlamini" }]);
    assert.deepEqual(d.procedure.steps.find((s) => s.step === 3).lessons, []);
    assert.deepEqual((await get(`?assetId=${tagged(sys, "DP-1").id}`)).procedure.steps.find((s) => s.step === 8).lessons, []);
  } finally { srv.close(); }
});
