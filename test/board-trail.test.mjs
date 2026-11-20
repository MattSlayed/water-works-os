// Board actions are for people; stored answers follow a board (Industrial Canvas plan, phase 4, Task 4.3, rulings 1, 15, 16).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { snapshotOf } from "../src/state.mjs";
import { writeAnswer } from "../src/answer-evidence.mjs";
import { writeSnapshot } from "../src/project-snapshot.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const sys = createSystem({ seed: 7 }), { ont } = sys, at = sys.tel.now();
const tech = { id: "P-028", clearance: "technician" };
const as = (id) => ({ kind: "person", id, clearance: ont.get(id).clearance });
const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(who) });
const board = (who, originId) => ont.get(act("create_board", originId ? { originId } : {}, who).decision.objects[0]);

test("board actions are for people: an agent's create, edit, close or reopen is refused and leaves no proposal or shadow", () => {
  const b = board("P-028", "AST-85704"), ag = { kind: "agent", id: "Asset Watch", clearance: "technician", onBehalfOf: "P-028" };
  const n0 = [ont.list("Proposal").length, ont.list("ShadowAction").length];
  for (const [action, params] of [["create_board", { originId: "AST-85704", title: "ZEBRA-AG" }],
    ["update_board", { boardId: b.id, version: 1, op: { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-AG" } } } }],
    ["close_board", { boardId: b.id, conclusion: "ZEBRA-AG" }], ["reopen_board", { boardId: b.id }]])
    assert.match(sys.actions.invoke({ action, params, actor: ag, autonomy: "propose" }).reason, /is human-only/, action);
  assert.deepEqual([ont.list("Proposal").length, ont.list("ShadowAction").length], n0);
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes("ZEBRA-AG"));
});
test("a raise re-levels stored answers that cite the board; delete removes them", () => {
  const b = board("P-028", "AST-85704");
  act("close_board", { boardId: b.id, conclusion: "ZEBRA-MEM replace the DE bearing" }, "P-028");
  const a = writeAnswer(ont, tech, { answer: "Decided: ZEBRA-MEM", citations: [{ id: `${b.id}#conclusion` }], model: null }, at);
  const s = ont.upsert({ id: "PSN-T-9", type: "ProjectSnapshot", projectId: "PRJ-CL4", minClearance: "technician", brief: "ZEBRA-MEM", citations: [{ id: `${b.id}#conclusion` }], at });
  // a manager-level answer is never lowered by a raise to supervisor
  const m = writeAnswer(ont, { id: "P-001", clearance: "manager" }, { answer: "ZEBRA-MEM too", citations: [{ id: b.id }], model: null }, at);
  act("reopen_board", { boardId: b.id }, "P-028");
  act("update_board", { boardId: b.id, version: ont.get(b.id).version, op: { op: "set_level", level: "supervisor" } }, "P-008");
  assert.deepEqual([ont.view(tech).get(a.id), ont.view(tech).get(s.id)], [null, null]);
  assert.deepEqual([ont.get(a.id).minClearance, ont.get(s.id).minClearance, ont.get(m.id).minClearance], ["supervisor", "supervisor", "manager"]);
  act("delete_board", { boardId: b.id }, "P-008");
  assert.deepEqual([ont.get(a.id), ont.get(s.id), ont.get(m.id)], [null, null, null]);
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes("ZEBRA-MEM"));
});
test("an answer citing one of the board's comments follows the board too; one citing nothing of it stays", () => {
  const b = board("P-028", "AST-85704");
  const c = act("comment_on_board", { boardId: b.id, text: "ZEBRA-CMT bearing noise" }, "P-028").decision.objects[0];
  const a = writeAnswer(ont, tech, { answer: "ZEBRA-CMT", citations: [{ id: c }], model: null }, at);
  const other = writeAnswer(ont, tech, { answer: "unrelated", citations: [{ id: "AST-85704" }], model: null }, at);
  act("delete_board", { boardId: b.id }, "P-028");
  assert.equal(ont.get(a.id), null);
  assert.equal(ont.get(other.id).answer, "unrelated");
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes("ZEBRA-CMT"));
});
test("deleting a comment removes the stored answers and snapshots quoting it; one citing nothing of it stays", () => {
  const b = board("P-028", "AST-85704");
  const c = act("comment_on_board", { boardId: b.id, text: "ZEBRA-DELC bearing noise" }, "P-028").decision.objects[0];
  const a = writeAnswer(ont, tech, { answer: "ZEBRA-DELC", citations: [{ id: c }], model: null }, at);
  const s = ont.upsert({ id: "PSN-T-DELC", type: "ProjectSnapshot", projectId: "PRJ-CL4", minClearance: "technician", brief: "ZEBRA-DELC", citations: [{ id: c }], at });
  const other = writeAnswer(ont, tech, { answer: "unrelated", citations: [{ id: b.id }], model: null }, at);
  assert.equal(act("delete_comment", { boardId: b.id, commentId: c }, "P-028").status, "done");
  assert.deepEqual([ont.get(a.id), ont.get(s.id), ont.get(other.id).answer], [null, null, "unrelated"]);
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes("ZEBRA-DELC"));
});
test("a removed snapshot never lets the next one reuse a live snapshot's id", () => {
  const ind = { id: "PRJ-PS2", areas: {} };
  const w = () => writeSnapshot(ont, tech, ind, { brief: "b", citations: [], model: null, at }).snapshot.id;
  const [one, two] = [w(), w()];
  ont.remove(one);
  const three = w();
  assert.ok(![one, two].includes(three), three);
  assert.equal(ont.get(two).brief, "b");
});
test("a refused create_board is levelled in the audit at its origin's level", () => {
  ont.upsert({ id: "DRF-T-ENG", type: "Draft", kind: "note", title: "x", minClearance: "engineer" });
  act("create_board", { originId: "DRF-T-ENG" }, "P-008");
  const e = sys.audit.all().at(-1);
  assert.deepEqual([e.action, e.outcome, e.reason, e.level], ["create_board", "refused", "refused", "engineer"]);
});
