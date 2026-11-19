// Boards (Industrial Canvas phase 2): the pure model, pre-fill, and the board actions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { applyOp, neededLevel, aboutIds } from "../src/boards.mjs";

const sys = createSystem({ seed: 7 }), { ont } = sys;
const at = "2026-10-14T06:00:00.000Z", sup = { id: "P-008", clearance: "supervisor" }, tech = { id: "P-028", clearance: "technician" };
const B = (cards = [], x = {}) => ({ id: "BRD-T", type: "Board", title: "t", minClearance: "technician", status: "open", version: 3, cardSeq: cards.length, cards, arrows: [], archived: [], origin: null, ...x });
const rec = (id, cid) => ({ id: cid, kind: "record", ref: { ids: [id] }, x: 0, y: 0, w: 340, h: 220, opts: {} });
const op = (b, o, actor = sup, version = b.version) => applyOp(ont, b, o, { actor, at, version });

test("neededLevel is the lowest clearance that sees the object", () => {
  assert.equal(neededLevel(ont, "AST-85704"), "technician");      // HLP-B, Z07
  assert.equal(neededLevel(ont, "AST-50676"), "supervisor");      // CHL-A, Z06
  assert.equal(neededLevel(ont, "NOPE"), null);
});
test("a card above the board's level is refused with a reason; at the level it lands as c1", () => {
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "record", ref: { ids: ["AST-50676"] } } }), { message: "CHL-A needs supervisor; this board is technician" });
  const b = op(B(), { op: "add_card", card: { kind: "record", ref: { ids: ["AST-85704"] } } });
  assert.deepEqual([b.cards[0].id, b.cards[0].w, b.version, b.cardSeq], ["c1", 340, 4, 1]);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "trend", ref: { ids: ["AST-85704"] } } }), /not a sensor/);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "sheet", ref: { ids: [], sheet: "RB-PID-99" } } }), /no sheet RB-PID-99/);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "figure", ref: { ids: [] } } }), /figure cards are not available yet/);
});
test("two people moving different cards both land; the same card is last-write-wins", () => {
  let b = B([rec("AST-85704", "c1"), rec("WO-26043", "c2")]);
  b = op(b, { op: "move_card", id: "c1", x: 100, y: 0, w: 340, h: 220 }, sup, 3);
  b = op(b, { op: "move_card", id: "c2", x: 0, y: 500, w: 340, h: 220 }, tech, 3);
  assert.deepEqual([b.cards[0].x, b.cards[1].y, b.version], [100, 500, 5]);
  b = op(b, { op: "move_card", id: "c1", x: 900, y: 0, w: 99999, h: 220 }, tech, 3);
  assert.deepEqual([b.cards[0].x, b.cards[0].w], [900, 2400]);
});
test("an edit to a card archived since the client's version is stale; an unknown card is not", () => {
  const b = op(B([rec("AST-85704", "c1")]), { op: "archive_card", id: "c1" });
  assert.throws(() => op(b, { op: "move_card", id: "c1", x: 1, y: 1, w: 340, h: 220 }, tech, 3), /card c1 is no longer on the board/);
  assert.throws(() => op(b, { op: "move_card", id: "c9", x: 1, y: 1, w: 340, h: 220 }), /no card c9/);
});
test("archive keeps a card in history, restore puts it back, delete removes it from either", () => {
  let b = op(B([rec("AST-85704", "c1")]), { op: "archive_card", id: "c1", reason: "not the cause" });
  assert.deepEqual([b.cards.length, b.archived[0].item.id, b.archived[0].by, b.archived[0].reason], [0, "c1", "P-008", "not the cause"]);
  b = op(b, { op: "restore_card", id: "c1" });
  assert.deepEqual([b.cards[0].id, b.archived.length], ["c1", 0]);
  b = op(op(b, { op: "archive_card", id: "c1" }), { op: "delete_card", id: "c1" });
  assert.ok(!JSON.stringify(b).includes("AST-85704"));
});
test("the level is raise-only and never above the actor", () => {
  const b = op(B(), { op: "set_level", level: "supervisor" });
  assert.equal(b.minClearance, "supervisor");
  assert.throws(() => op(b, { op: "set_level", level: "technician" }), /a board's level is only raised/);
  assert.throws(() => op(B(), { op: "set_level", level: "manager" }), /you can't raise a board above your own clearance/);
});
test("titles, notes, unknown operations and closed boards", () => {
  assert.throws(() => op(B(), { op: "set_title", title: "" }), /title/);
  assert.throws(() => op(B(), { op: "set_title", title: "x".repeat(121) }), /title/);
  const n = op(B(), { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "check DE bearing" } } });
  assert.equal(op(n, { op: "note_text", id: "c1", text: "DE bearing replaced" }).cards[0].opts.text, "DE bearing replaced");
  assert.throws(() => op(n, { op: "note_text", id: "c1", text: "x".repeat(4001) }), /4000/);
  assert.throws(() => op(B(), { op: "nope" }), /unknown board operation nope/);
  assert.throws(() => op(B([], { status: "archived" }), { op: "set_title", title: "x" }), /BRD-T is closed; reopen it to edit/);
});
test("aboutIds covers the origin, live cards and archived cards", () => {
  const b = op(B([rec("AST-85704", "c1"), rec("WO-26043", "c2")], { origin: { id: "AST-85704", type: "Asset" } }), { op: "archive_card", id: "c2" });
  assert.deepEqual(aboutIds(b).sort(), ["AST-85704", "WO-26043"]);
});
