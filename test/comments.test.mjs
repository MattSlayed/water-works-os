// Board comments and mention notifications (Industrial Canvas plan, phase 3, Task 3.3; spec §6.4, §6.6, §6.9).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { snapshotOf } from "../src/state.mjs";

const sys = createSystem({ seed: 7 }), { ont } = sys;
const as = (id) => ({ kind: "person", id, clearance: ont.get(id).clearance });
const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(who) });
const board = (who, originId) => ont.get(act("create_board", originId ? { originId } : {}, who).decision.objects[0]);
const say = (b, who, text, x = {}) => act("comment_on_board", { boardId: b.id, text, ...x }, who);

test("a comment is a BoardComment at the board's level, ON the board, with a redacted levelled decision", () => {
  const b = board("P-028", "AST-85704"), r = say(b, "P-029", "DE bearing hot", { cardId: "c1" }), c = ont.get(r.decision.objects[0]);
  assert.match(c.id, /^BCM-\d{5}$/);
  assert.deepEqual([c.boardId, c.cardId, c.authorId, c.text, c.minClearance, c.archived], [b.id, "c1", "P-029", "DE bearing hot", "technician", null]);
  assert.deepEqual(ont.links(c.id, { rel: "ON", dir: "out" }).map((l) => l.to), [b.id]);
  assert.deepEqual([r.decision.params, r.decision.minClearance], [{ boardId: b.id, commentId: c.id, cardId: "c1" }, "technician"]);
});
test("comment refusals: empty, too long, unknown card, hidden board, an agent, a closed board", () => {
  const b = board("P-028", "AST-85704");
  assert.match(say(b, "P-028", "").reason, /missing params: text/);
  assert.match(say(b, "P-028", "x".repeat(2001)).reason, /a comment is 1 to 2000 characters/);
  assert.match(say(b, "P-028", "x", { cardId: "c99" }).reason, /no card c99/);
  assert.match(say(board("P-008", "AST-50676"), "P-028", "x").reason, /boardId BRD-\d+ not found/);
  assert.match(sys.actions.invoke({ action: "comment_on_board", params: { boardId: b.id, text: "x" }, actor: { kind: "agent", id: "Asset Watch", clearance: "technician", onBehalfOf: "P-028" } }).reason, /human-only/);
  act("close_board", { boardId: b.id, conclusion: "done" }, "P-028");
  assert.match(say(b, "P-028", "x").reason, /is closed; reopen it to edit/);
});
test("a mention is told at the board's level, without the text; below the level nothing is written", () => {
  const b = board("P-008", "AST-85704");                     // a technician board
  const r = say(b, "P-008", "ZEBRA-MENTION-1 have a look", { mentions: ["P-028", "P-028", "P-008"] });
  const n = ont.list("Notification", (x) => x.commentId === r.decision.objects[0]);
  assert.equal(n.length, 1);                                  // duplicates and the author dropped
  assert.deepEqual([n[0].to, n[0].audience, n[0].minClearance, n[0].aboutId, n[0].message], [["P-028"], ["P-028"], "technician", b.id, 'Werner Jacobs mentioned you on the board "HLP-B"']);
  assert.ok(!JSON.stringify(n[0]).includes("ZEBRA-MENTION-1") && ont.view(as("P-028")).get(n[0].id));
  const s = board("P-008", "AST-50676"), c0 = ont.list("BoardComment").length, n0 = ont.list("Notification").length;
  assert.match(say(s, "P-008", "x", { mentions: ["P-028"] }).reason, /Nomsa Dlamini can't see this board; it is supervisor/);
  assert.deepEqual([ont.list("BoardComment").length, ont.list("Notification").length], [c0, n0]);
  assert.match(say(b, "P-008", "x", { mentions: ["AST-85704"] }).reason, /AST-85704 is not a person/);
  assert.match(say(b, "P-008", "x", { mentions: Array(11).fill("P-028") }).reason, /at most 10 mentions/);
});
test("a raise hides the board's comments, their decisions and its notifications from the old level", () => {
  const b = board("P-008", "AST-85704"), r = say(b, "P-008", "ZEBRA-RAISE", { mentions: ["P-028"] });
  act("update_board", { boardId: b.id, version: 1, op: { op: "set_level", level: "supervisor" } }, "P-008");
  const t = ont.view(as("P-028"));
  assert.deepEqual([t.get(r.decision.objects[0]), t.get(r.decision.id), t.list("Notification", (x) => x.aboutId === b.id).length], [null, null, 0]);
});
test("archive keeps a comment; delete is the author's or a supervisor's and leaves only ids", () => {
  const b = board("P-028", "AST-85704"), cid = say(b, "P-028", "ZEBRA-DEL-2", { mentions: ["P-029"] }).decision.objects[0];
  act("archive_comment", { boardId: b.id, commentId: cid }, "P-029");
  assert.deepEqual([ont.get(cid).archived.by, ont.get(cid).text], ["P-029", "ZEBRA-DEL-2"]);
  assert.match(act("delete_comment", { boardId: b.id, commentId: cid }, "P-029").reason, /only the comment's author or a supervisor deletes a comment/);
  assert.equal(act("delete_comment", { boardId: b.id, commentId: cid }, "P-028").status, "done");
  assert.ok(!ont.get(cid) && !JSON.stringify(snapshotOf(sys)).includes("ZEBRA-DEL-2"));
  assert.ok(!ont.list("Notification").some((n) => n.commentId === cid));
  assert.ok(sys.audit.all().some((e) => e.action === "delete_comment" && e.objects.includes(cid)));
  const other = board("P-028"), c2 = say(b, "P-028", "y").decision.objects[0];
  assert.match(act("archive_comment", { boardId: other.id, commentId: c2 }, "P-028").reason, new RegExp(`commentId ${c2} not found`));
  act("close_board", { boardId: b.id, conclusion: "done" }, "P-028");
  assert.match(act("archive_comment", { boardId: b.id, commentId: c2 }, "P-028").reason, /is closed/);
  assert.equal(act("delete_comment", { boardId: b.id, commentId: c2 }, "P-028").status, "done");   // ruling 5
});
test("deleting a board deletes its comments and notifications", () => {
  const b = board("P-028", "AST-85704"); say(b, "P-028", "ZEBRA-BOARD-3", { mentions: ["P-029"] });
  act("delete_board", { boardId: b.id }, "P-008");
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes("ZEBRA-BOARD-3"));
  assert.deepEqual([ont.list("BoardComment", (c) => c.boardId === b.id).length, ont.list("Notification", (n) => n.aboutId === b.id).length], [0, 0]);
});
test("notify about a board is levelled and refuses recipients below it; arrow decisions keep the arrow id only", () => {
  const s = board("P-008", "AST-50676");
  assert.match(act("notify", { to: ["P-028"], message: "see", aboutId: s.id }, "P-008").reason, /Nomsa Dlamini can't see this board; it is supervisor/);
  assert.equal(sys.audit.all().at(-1).level, "supervisor");     // the refusal names the board's level, so it is levelled too
  const r = act("notify", { to: ["P-004"], message: "see", aboutId: s.id }, "P-008");
  assert.deepEqual([ont.get(r.decision.objects[0]).minClearance, r.decision.minClearance], ["supervisor", "supervisor"]);
  assert.match(act("notify", { to: ["P-004"], message: "see", aboutId: s.id }, "P-028").reason, /aboutId BRD-\d+ not found/);
  const b = board("P-028", "AST-85704");
  const a = act("update_board", { boardId: b.id, version: 1, op: { op: "add_arrow", from: "c1", to: "c2", label: "ZEBRA-ARROW" } }, "P-028");
  assert.equal(a.decision.params.id, "a1");
  assert.ok(!JSON.stringify(a.decision).includes("ZEBRA-ARROW"));
});
test("a notify about a board, or a comment on it, goes with the board and its message stays out of the decision", () => {
  const b = board("P-028", "AST-85704"), cid = say(b, "P-028", "y").decision.objects[0];
  const r1 = act("notify", { to: ["P-029"], message: "ZEBRA-NOTIFY-4", aboutId: b.id }, "P-028");
  const r2 = act("notify", { to: ["P-029"], message: "ZEBRA-NOTIFY-5", aboutId: cid }, "P-028");
  assert.deepEqual([r1.decision.params, r2.decision.minClearance], [{ aboutId: b.id }, "technician"]);
  act("delete_comment", { boardId: b.id, commentId: cid }, "P-028");
  assert.ok(!ont.get(r2.decision.objects[0]) && ont.get(r1.decision.objects[0]));
  act("delete_board", { boardId: b.id }, "P-028");
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes("ZEBRA-NOTIFY"));
});
