// Boards (Industrial Canvas phase 2): the pure model, pre-fill, and the board actions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { snapshotOf } from "../src/state.mjs";
import { applyOp, neededLevel, aboutIds, sheetFor, prefill } from "../src/boards.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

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
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "answer", ref: { ids: [] } } }), { message: "an answer card is made by asking the agent" });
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

const mgr = ont.view({ id: "P-001", clearance: "manager" }), kinds = (p) => p.cards.map((c) => c.kind);
test("sheetFor finds the host structure's sheet for machines", () => {
  assert.equal(sheetFor(ont, "PM-RB-A:STR-14UGE04"), "RB-PID-04");
  for (const id of ["AST-85704", "POS-HLP-B", "PM-RB-A:MCH-HLP-B"]) assert.equal(sheetFor(ont, id), "RB-PID-08", id);
  assert.equal(sheetFor(ont, "WO-26043"), null);
});
test("an asset pre-fills sheet, 3D, three trends, its open work order and a History card, on a grid", () => {
  const p = prefill(mgr, ont, sys.tel, "AST-85704");
  assert.deepEqual(kinds(p), ["sheet", "model3d", "trend", "trend", "trend", "record", "record"]);
  assert.deepEqual(p.cards[6].ref.ids, ["WO-26005", "WO-26008", "WO-26042"]);   // Phase B4: the last three closed, newest first
  assert.deepEqual([p.cards[0].ref.sheet, p.cards[0].ref.ids, p.cards[5].ref.ids, p.title], ["RB-PID-08", ["POS-HLP-B"], ["WO-26043"], "HLP-B"]);
  assert.ok(p.cards[2].ref.ids[0].startsWith("SEN-HLP-B-"));
  assert.deepEqual([p.cards[0].x, p.cards[0].y, p.cards[3].x, p.cards[3].y, p.cards[5].id], [40, 40, 40, 520, "c6"]);
});
test("a 3D machine selection and a structure pre-fill as their plant item", () => {
  assert.deepEqual(prefill(mgr, ont, sys.tel, "PM-RB-A:MCH-HLP-B").cards[1].ref.ids, ["POS-HLP-B"]);
  assert.deepEqual(kinds(prefill(mgr, ont, sys.tel, "PM-RB-A:STR-14UGE04")), ["sheet", "model3d"]);
});
test("a work order and an alert come first, then their asset's cards", () => {
  assert.deepEqual(kinds(prefill(mgr, ont, sys.tel, "WO-26043")), ["record", "sheet", "model3d", "trend", "trend", "trend", "record"]);
  const alt = sys.actions.invoke({ action: "raise_alert", params: { targetId: "AST-85704", title: "HLP-B vibration high" }, actor: { kind: "person", id: "P-001", clearance: "manager" } }).decision.objects[0];
  const p = prefill(mgr, ont, sys.tel, alt);
  assert.deepEqual([p.cards[0].ref.ids, kinds(p).slice(1, 3)], [[alt], ["sheet", "model3d"]]);
});
test("any other object is one record card; a hidden origin is refused", () => {
  assert.deepEqual(kinds(prefill(mgr, ont, sys.tel, "SEN-HLP-B-vib_de")), ["record"]);
  assert.throws(() => prefill(ont.view({ id: "P-028", clearance: "technician" }), ont, sys.tel, "AST-50676"), /originId AST-50676 not found/);
});

const as = (id) => ({ kind: "person", id, clearance: ont.get(id).clearance });
const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(who) });
const made = (r) => ont.get(r.decision.objects[0]);
test("create_board pre-fills, defaults the level from the origin, and links ABOUT the origin and every card ref", () => {
  const b = made(act("create_board", { originId: "AST-85704" }, "P-028"));
  assert.match(b.id, /^BRD-\d{5}$/);
  assert.deepEqual([b.minClearance, b.cards.length, b.createdBy, b.version, b.status], ["technician", 7, "P-028", 1, "open"]);
  assert.deepEqual(ont.links(b.id, { rel: "ABOUT", dir: "out" }).map((l) => l.to)[0], "AST-85704");   // then its cards (Task 4.2)
  assert.equal(made(act("create_board", { originId: "AST-50676" }, "P-008")).minClearance, "supervisor");
});
test("a hidden origin creates nothing; smuggled cards and level are ignored", () => {
  const n = ont.list("Board").length, d = ont.list("Decision").length;
  assert.match(act("create_board", { originId: "AST-50676" }, "P-028").reason, /originId AST-50676 not found/);
  assert.deepEqual([ont.list("Board").length, ont.list("Decision").length], [n, d]);
  const b = made(act("create_board", { cards: [{ kind: "record", ref: { ids: ["AST-50676"] } }], minClearance: "technician" }, "P-028"));
  assert.deepEqual([b.cards, b.minClearance, b.title], [[], "technician", "Untitled board"]);
});
test("a board above the actor is not found; a CHL-A card on a technician board is refused", () => {
  const sup = made(act("create_board", { originId: "AST-50676" }, "P-008"));
  assert.match(act("update_board", { boardId: sup.id, version: 1, op: { op: "set_title", title: "x" } }, "P-028").reason, /boardId BRD-\d+ not found/);
  const t = made(act("create_board", {}, "P-001"));
  assert.match(act("update_board", { boardId: t.id, version: 1, op: { op: "add_card", card: { kind: "record", ref: { ids: ["POS-CHL-A"] } } } }, "P-001").reason, /CHL-A needs supervisor; this board is technician/);
  assert.deepEqual(ont.get(t.id).cards, []);
});
test("board decisions carry the board's level and no content", () => {
  const sup = made(act("create_board", { originId: "AST-50676" }, "P-008"));
  const r = act("update_board", { boardId: sup.id, version: 1, op: { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "chlorinator ZEBRA" } } } }, "P-008");
  assert.equal(r.decision.minClearance, "supervisor");
  assert.equal(ont.view(as("P-028")).get(r.decision.id), null);
  assert.deepEqual(r.decision.params, { boardId: sup.id, originId: null, op: "add_card", id: `c${sup.cards.length + 1}` });
});
test("close makes a board read-only until reopened", () => {
  const b = made(act("create_board", { originId: "AST-85704" }, "P-028"));
  assert.match(act("close_board", { boardId: b.id }, "P-028").reason, /missing params: conclusion/);
  act("close_board", { boardId: b.id, conclusion: "DE bearing replaced; vibration back to 2 mm/s" }, "P-029");
  assert.deepEqual([ont.get(b.id).status, ont.get(b.id).conclusion.by], ["archived", "P-029"]);
  assert.match(act("update_board", { boardId: b.id, version: 1, op: { op: "set_title", title: "x" } }, "P-028").reason, /is closed; reopen it to edit/);
  act("reopen_board", { boardId: b.id }, "P-028");
  assert.equal(ont.get(b.id).status, "open");
});
test("delete is for the creator or a supervisor, and leaves only the id behind", () => {
  const b = made(act("create_board", { originId: "AST-85704", title: "ZEBRA-TITLE-17" }, "P-028"));
  act("update_board", { boardId: b.id, version: 1, op: { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-NOTE-17" } } } }, "P-028");
  act("update_board", { boardId: b.id, version: 2, op: { op: "archive_card", id: "c7" } }, "P-028");
  assert.ok(JSON.stringify(snapshotOf(sys)).includes("ZEBRA-NOTE-17"));                 // archived is kept
  assert.match(act("delete_board", { boardId: b.id }, "P-029").reason, /only the board's creator or a supervisor deletes a board/);
  assert.equal(act("delete_board", { boardId: b.id }, "P-008").status, "done");
  const snap = snapshotOf(sys), text = JSON.stringify(snap);
  assert.ok(!ont.get(b.id));
  assert.ok(!text.includes("ZEBRA-NOTE-17") && !text.includes("ZEBRA-TITLE-17"));
  assert.ok(snap.ont.removed.includes(b.id) && !snap.ont.links.some((l) => l.from === b.id || l.to === b.id));
  assert.ok(sys.audit.all().some((e) => e.action === "delete_board" && (e.objects || []).includes(b.id)));
});
test("bad input is refused or bounded: no card, long reasons, far positions, reopening an open board", () => {
  const sys = createSystem({ seed: 7 }), me = { id: "P-001", kind: "person", clearance: "manager" };
  const b = sys.actions.invoke({ action: "create_board", params: {}, actor: me }).decision.objects[0];
  const op = (o, v) => sys.actions.invoke({ action: "update_board", params: { boardId: b, version: v, op: o }, actor: me });
  assert.match(op({ op: "add_card" }, 1).reason, /add_card needs a card/);
  assert.equal(op({ op: "add_card", card: { kind: "note", x: 1e308, y: -1e308, opts: { text: "" } } }, 1).status, "done");
  const c = sys.ont.get(b).cards[0];
  assert.deepEqual([c.x, c.y], [1e6, -1e6]);
  // a long reason is refused, not stored cut (a cut can leave part of a hidden term; Phase E review 10)
  assert.match(op({ op: "archive_card", id: c.id, reason: "r".repeat(100000) }, 2).reason, /a reason is at most 500 characters/);
  assert.equal(op({ op: "archive_card", id: c.id, reason: "r".repeat(500) }, 2).status, "done");
  assert.equal(sys.ont.get(b).archived[0].reason.length, 500);
  assert.equal(sys.actions.invoke({ action: "reopen_board", params: { boardId: b }, actor: me }).status, "refused");
});
test("a board decision keeps a card id only, and a blank conclusion is refused", () => {
  const sys = createSystem({ seed: 7 }), me = { id: "P-001", kind: "person", clearance: "manager" };
  const b = sys.actions.invoke({ action: "create_board", params: {}, actor: me }).decision.objects[0];
  const d = sys.actions.invoke({ action: "update_board", params: { boardId: b, version: 1, op: { op: "set_title", title: "t", id: "HIDDEN TEXT IN ID" } }, actor: me }).decision;
  assert.equal(d.params.id, null);
  assert.equal(sys.actions.invoke({ action: "close_board", params: { boardId: b, conclusion: "   " }, actor: me }).status, "refused");
});
test("a card operation's decision keeps which card it was", () => {
  const sys = createSystem({ seed: 7 }), me = { id: "P-001", kind: "person", clearance: "manager" };
  const b = sys.actions.invoke({ action: "create_board", params: {}, actor: me }).decision.objects[0];
  sys.actions.invoke({ action: "update_board", params: { boardId: b, version: 1, op: { op: "add_card", card: { kind: "note", opts: { text: "x" } } } }, actor: me });
  const d = sys.actions.invoke({ action: "update_board", params: { boardId: b, version: 2, op: { op: "archive_card", id: "c1" } }, actor: me }).decision;
  assert.deepEqual(d.params, { boardId: b, originId: null, op: "archive_card", id: "c1" });
});
test("a card keeps a sheet only when it is a sheet card, and holds at most 20 refs", () => {
  const sys = createSystem({ seed: 7 }), me = { id: "P-001", kind: "person", clearance: "manager" };
  const b = sys.actions.invoke({ action: "create_board", params: {}, actor: me }).decision.objects[0];
  const add = (card, v) => sys.actions.invoke({ action: "update_board", params: { boardId: b, version: v, op: { op: "add_card", card } }, actor: me });
  assert.equal(add({ kind: "record", ref: { ids: ["AST-85704"], sheet: "x".repeat(90) } }, 1).status, "done");
  assert.equal(sys.ont.get(b).cards[0].ref.sheet, undefined);
  assert.match(add({ kind: "record", ref: { ids: Array(21).fill("AST-85704") } }, 2).reason, /at most 20/);
});
test("restore respects the 200-card limit, and a board's cards plus archive stop at 400", () => {
  const sys = createSystem({ seed: 7 }), me = { id: "P-001", kind: "person", clearance: "manager" };
  const b = sys.actions.invoke({ action: "create_board", params: {}, actor: me }).decision.objects[0];
  const brd = sys.ont.get(b), note = (i) => ({ id: `c${i}`, kind: "note", ref: { ids: [] }, x: 0, y: 0, w: 260, h: 180, opts: { text: "" } });
  sys.ont.upsert({ ...brd, cards: Array.from({ length: 200 }, (_, i) => note(i + 1)), archived: [{ item: note(201), by: "P-001", at: "t", reason: null }], cardSeq: 201 });
  assert.match(sys.actions.invoke({ action: "update_board", params: { boardId: b, version: 1, op: { op: "restore_card", id: "c201" } }, actor: me }).reason, /at most 200/);
  sys.ont.upsert({ ...sys.ont.get(b), cards: [], archived: Array.from({ length: 400 }, (_, i) => ({ item: note(i + 1), by: "P-001", at: "t", reason: null })) });
  assert.match(sys.actions.invoke({ action: "update_board", params: { boardId: b, version: 1, op: { op: "add_card", card: { kind: "note", opts: { text: "" } } } }, actor: me }).reason, /archive/);
});

// phase 2b: spec, cad and assessment cards, set_card_view, model3d on plant items only
const add = (card, o = {}) => applyOp(ont, B(), { op: "add_card", card }, { actor: sup, at, version: 3, ...o });
test("a spec card takes exactly one asset", () => {
  assert.deepEqual(add({ kind: "spec", ref: { ids: ["AST-85704"] } }).cards[0].ref.ids, ["AST-85704"]);
  assert.throws(() => add({ kind: "spec", ref: { ids: [] } }), /a spec card is one asset/);
  assert.throws(() => add({ kind: "spec", ref: { ids: ["AST-85704", "AST-85704"] } }), /a spec card is one asset/);
  assert.throws(() => add({ kind: "spec", ref: { ids: ["WO-26043"] } }), /WO-26043 is not an asset/);
  assert.throws(() => add({ kind: "spec", ref: { ids: ["AST-50676"] } }), /CHL-A needs supervisor/);
});
test("a cad card takes a DXF drawing in the released model, nothing else", () => {
  assert.equal(add({ kind: "cad", ref: { ids: [], sheet: "RB-GA-001" } }).cards[0].ref.sheet, "RB-GA-001");
  assert.equal(add({ kind: "cad", ref: { ids: [], sheet: "RB-HP-001" } }).cards[0].ref.sheet, "RB-HP-001");
  for (const s of ["RB-PID-08", "RB-EL-001", "RB-GA-009", undefined]) assert.throws(() => add({ kind: "cad", ref: { ids: [], sheet: s } }), /no drawing/, String(s));
});
test("a 3D card holds plant items only, and keeps a valid view", () => {
  for (const id of ["SEN-HLP-B-vib_de", "WO-26043"]) assert.throws(() => add({ kind: "model3d", ref: { ids: [id] } }), new RegExp(`${id} is not a plant item`));
  const c = add({ kind: "model3d", ref: { ids: ["POS-HLP-B"] }, opts: { view: "blueprint" } }).cards[0];
  assert.deepEqual(c.opts, { view: "blueprint" });
  assert.deepEqual(add({ kind: "model3d", ref: { ids: ["POS-HLP-B"] }, opts: { view: "xray", text: "x" } }).cards[0].opts, {});
  assert.deepEqual(add({ kind: "record", ref: { ids: ["AST-85704"] }, opts: { view: "blueprint" } }).cards[0].opts, {});
});
test("an assessment card is made by the server only", () => {
  const card = { kind: "assessment", ref: { ids: ["AST-85704"] }, opts: { result: { kind: "failure_risk", verdict: "low" } } };
  assert.throws(() => add(card), /an assessment card is made by running an assessment/);
  const b = add(card, { serverMade: true });
  assert.deepEqual([b.cards[0].kind, b.cards[0].opts.result.verdict], ["assessment", "low"]);
  assert.throws(() => add({ ...card, ref: { ids: ["AST-50676"] } }, { serverMade: true }), /CHL-A needs supervisor/);
  // archived and restored like any card
  const r = op(op(b, { op: "archive_card", id: "c1" }), { op: "restore_card", id: "c1" });
  assert.equal(r.cards[0].kind, "assessment");
});
test("set_card_view switches a 3D card between physical and blueprint; stale on an archived card", () => {
  const m = { id: "c1", kind: "model3d", ref: { ids: ["POS-HLP-B"] }, x: 0, y: 0, w: 660, h: 440, opts: {} };
  const b = op(B([m, rec("AST-85704", "c2")]), { op: "set_card_view", id: "c1", view: "blueprint" });
  assert.deepEqual([b.cards[0].opts.view, b.version], ["blueprint", 4]);
  assert.equal(op(b, { op: "set_card_view", id: "c1", view: "physical" }).cards[0].opts.view, "physical");
  assert.throws(() => op(b, { op: "set_card_view", id: "c1", view: "xray" }), /a view is physical or blueprint/);
  assert.throws(() => op(b, { op: "set_card_view", id: "c2", view: "physical" }), /c2 is not a 3D card/);
  const gone = op(b, { op: "archive_card", id: "c1" });
  assert.throws(() => op(gone, { op: "set_card_view", id: "c1", view: "physical" }, tech, 4), /card c1 is no longer on the board/);
});
test("a trend card's window is part of its ref, set by set_card_window", () => {
  let b = op(B(), { op: "add_card", card: { kind: "trend", ref: { ids: ["SEN-HLP-B-vib_de"], window: "7d" } } });
  assert.equal(b.cards[0].ref.window, "7d");
  assert.equal(op(B(), { op: "add_card", card: { kind: "trend", ref: { ids: ["SEN-HLP-B-vib_de"], window: "1y" } } }).cards[0].ref.window, undefined);
  b = op(b, { op: "set_card_window", id: "c1", window: "4h" });
  assert.equal(b.cards[0].ref.window, "4h");
  assert.throws(() => op(b, { op: "set_card_window", id: "c1", window: "2h" }), /a window is 4h, 24h or 7d/);
  const n = op(B(), { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "" } } });
  assert.throws(() => op(n, { op: "set_card_window", id: "c1", window: "4h" }), /c1 is not a trend card/);
  const a = op(b, { op: "archive_card", id: "c1" });
  assert.throws(() => op(a, { op: "set_card_window", id: "c1", window: "7d" }, tech, b.version), /card c1 is no longer on the board/);
});
test("set_card_view and add_card decisions keep only the card id", () => {
  const sys = createSystem({ seed: 7 }), me = { id: "P-001", kind: "person", clearance: "manager" };
  const b = sys.actions.invoke({ action: "create_board", params: {}, actor: me }).decision.objects[0];
  const run = (o, v) => sys.actions.invoke({ action: "update_board", params: { boardId: b, version: v, op: o }, actor: me }).decision;
  const a = run({ op: "add_card", id: "ZEBRA", card: { kind: "model3d", ref: { ids: ["POS-HLP-B"] }, opts: { view: "physical" } } }, 1);
  assert.deepEqual(a.params, { boardId: b, originId: null, op: "add_card", id: "c1" });
  const d = run({ op: "set_card_view", id: "c1", view: "blueprint" }, 2);
  assert.deepEqual(d.params, { boardId: b, originId: null, op: "set_card_view", id: "c1" });
  assert.equal(sys.actions.invoke({ action: "update_board", params: { boardId: b, version: 3, op: { op: "add_card", card: { kind: "assessment", ref: { ids: ["AST-85704"] }, opts: { result: {} } } } }, actor: me }).status, "refused");
});

// phase 3: the figure card and arrows
test("a figure card is one asset that has a figure", () => {
  const b = op(B(), { op: "add_card", card: { kind: "figure", ref: { ids: ["AST-85704"] } } });
  assert.deepEqual([b.cards[0].kind, b.cards[0].w, b.cards[0].h], ["figure", 480, 380]);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "figure", ref: { ids: ["AST-FLT-F01"] } } }), /F01 has no figure/);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "figure", ref: { ids: ["WO-26043"] } } }), /WO-26043 is not an asset/);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "figure", ref: { ids: ["AST-85704", "AST-94421"] } } }), /a figure card is one asset/);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "answer", ref: { ids: [] } } }), { message: "an answer card is made by asking the agent" });
});
test("arrows join two live cards, once per pair, and go with their cards", () => {
  let b = B([rec("AST-85704", "c1"), rec("WO-26043", "c2")]);
  b = op(b, { op: "add_arrow", from: "c1", to: "c2", label: "ZEBRA-ARROW feeds" });
  assert.deepEqual([b.arrows[0], b.arrowSeq], [{ id: "a1", from: "c1", to: "c2", label: "ZEBRA-ARROW feeds" }, 1]);
  assert.throws(() => op(b, { op: "add_arrow", from: "c1", to: "c1" }), /an arrow joins two different cards/);
  assert.throws(() => op(b, { op: "add_arrow", from: "c1", to: "c9" }), /no card c9/);
  assert.throws(() => op(b, { op: "add_arrow", from: "c1", to: "c2" }), /c1 → c2 already has an arrow/);
  assert.throws(() => op(b, { op: "add_arrow", from: "c2", to: "c1", label: "x".repeat(81) }), /80/);
  const a = op(b, { op: "archive_card", id: "c1" });
  assert.deepEqual([a.arrows.length, a.archived.find((x) => x.item.id === "a1").reason], [0, "with c1"]);
  assert.throws(() => op(a, { op: "restore_arrow", id: "a1" }), /card c1 is not on the board/);
  assert.equal(op(op(a, { op: "restore_card", id: "c1" }), { op: "restore_arrow", id: "a1" }).arrows[0].id, "a1");
  const gone = op(b, { op: "archive_arrow", id: "a1" });
  assert.throws(() => op(gone, { op: "archive_arrow", id: "a1" }, tech, b.version), /arrow a1 is no longer on the board/);
  assert.ok(!JSON.stringify(op(gone, { op: "delete_card", id: "c2" })).includes("ZEBRA-ARROW"));
  assert.equal(op(op(b, { op: "delete_arrow", id: "a1" }), { op: "add_arrow", from: "c2", to: "c1" }).arrows[0].id, "a2");
});
test("card ops never act on an archived arrow, arrows don't count as cards, and a board stops at 400 arrows", () => {
  const b = op(op(B([rec("AST-85704", "c1"), rec("WO-26043", "c2")]), { op: "add_arrow", from: "c1", to: "c2" }), { op: "archive_arrow", id: "a1" });
  assert.throws(() => op(b, { op: "restore_card", id: "a1" }), /no card a1/);
  assert.throws(() => op(b, { op: "delete_card", id: "a1" }), /no card a1/);
  assert.throws(() => op(b, { op: "delete_arrow", id: "c1" }), /no arrow c1/);
  assert.equal(op(b, { op: "delete_arrow", id: "a1" }).archived.length, 0);
  const note = (i) => ({ id: `c${i}`, kind: "note", ref: { ids: [] }, x: 0, y: 0, w: 260, h: 180, opts: { text: "" } });
  const arrow = (i) => ({ id: `a${i}`, from: "c1", to: "c2", label: null });
  const full = B([note(1), note(2)], { archived: Array.from({ length: 399 }, (_, i) => ({ item: arrow(i + 1), by: "P-008", at, reason: null })), arrowSeq: 399 });
  assert.equal(op(full, { op: "add_card", card: { kind: "note", opts: { text: "" } } }).cards.length, 3);
  const last = op(full, { op: "add_arrow", from: "c1", to: "c2" });
  assert.throws(() => op(last, { op: "add_arrow", from: "c2", to: "c1" }), /a board holds at most 400 arrows/);
});

// phase 4: the answer card; pre-fill from an RCA draft and a project
test("an answer card is server-made, and keeps only the answer's fields", () => {
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "answer", ref: { ids: [] } } }), { message: "an answer card is made by asking the agent" });
  const card = { kind: "answer", ref: { ids: ["SEN-HLP-B-vib_de"] }, opts: { question: "Why?", text: "DE bearing [SEN-HLP-B-vib_de]", citations: [{ id: "SEN-HLP-B-vib_de", label: "DE vibration", x: 1 }], model: null, level: "technician", by: "P-028", at, commentId: "nope", html: "<b>" } };
  const made = (c, actor = tech) => applyOp(ont, B(), { op: "add_card", card: c }, { actor, at, version: 3, serverMade: true });
  const b = made(card);
  assert.deepEqual([b.cards[0].w, b.cards[0].h], [380, 300]);
  assert.deepEqual(b.cards[0].opts, { question: "Why?", text: "DE bearing [SEN-HLP-B-vib_de]", citations: [{ id: "SEN-HLP-B-vib_de", label: "DE vibration" }], model: null, level: "technician", by: "P-028", at, commentId: null });
  assert.throws(() => made({ ...card, ref: { ids: ["AST-50676"] } }, sup), { message: "CHL-A needs supervisor; this board is technician" });
  const archived = op(b, { op: "archive_card", id: "c1" });
  assert.equal(op(archived, { op: "restore_card", id: "c1" }).cards[0].kind, "answer");   // restore is an ordinary op
});
test("an answer card's fields are bounded and typed; a board comment can't be cited as a card", () => {
  const made = (opts, ids = []) => applyOp(ont, B(), { op: "add_card", card: { kind: "answer", ref: { ids }, opts } }, { actor: sup, at, version: 3, serverMade: true }).cards[0].opts;
  assert.deepEqual(made(undefined), { question: null, text: null, citations: [], model: null, level: null, by: null, at: null, commentId: null });
  const o = made({ question: "q".repeat(600), text: "t".repeat(9000), citations: [...Array(50)].map((_, i) => ({ id: `X-${i}`.padEnd(100, "x"), label: 7 })), model: 3, level: "root", by: 1, at: {}, commentId: "BCM-00012" });
  assert.deepEqual([o.question.length, o.text.length, o.citations.length, o.citations[0].id.length, o.citations[0].label, o.model, o.level, o.by, o.at, o.commentId], [500, 8000, 40, 80, null, null, null, null, null, "BCM-00012"]);
  assert.deepEqual(made({ citations: "nope" }).citations, []);
  const sysC = createSystem({ seed: 7 }), me = { id: "P-001", kind: "person", clearance: "manager" };
  const bid = sysC.actions.invoke({ action: "create_board", params: {}, actor: me }).decision.objects[0];
  const cm = sysC.actions.invoke({ action: "comment_on_board", params: { boardId: bid, text: "hello" }, actor: me }).decision.objects[0];
  assert.throws(() => applyOp(sysC.ont, B(), { op: "add_card", card: { kind: "record", ref: { ids: [cm] } } }, { actor: me, at, version: 3 }), /a BoardComment can't sit on a board/);
});
// phase 4 (4.6a): the chat card and the server-made agent turn
test("a chat card: a client adds an empty one; only an agent turn writes a turn, and adds its cards as a client's add would", () => {
  const made = (b, o, actor = tech) => applyOp(ont, b, o, { actor, at, version: b.version, serverMade: true });
  const b0 = op(B(), { op: "add_card", card: { kind: "chat", ref: { ids: ["AST-85704"] }, opts: { turns: [{ question: "forged" }] } } });
  assert.deepEqual([b0.cards[0].kind, b0.cards[0].ref.ids, b0.cards[0].opts, b0.cards[0].w, b0.cards[0].h], ["chat", [], { turns: [] }, 380, 420]);
  assert.throws(() => op(b0, { op: "agent_turn", chatId: "c1", turn: {}, cards: [] }), { message: "an agent turn is made by asking the agent" });
  assert.deepEqual(op(B(), { op: "add_card", card: { kind: "trend", ref: { ids: ["SEN-RAW-turb"] }, opts: { agent: { model: "forged" } } } }).cards[0].opts, {});
  const turn = { question: "Chart it", text: "Turbidity [SEN-RAW-turb]", citations: [{ id: "SEN-RAW-turb", label: "Raw-water turbidity" }], model: null, by: "P-999", level: "manager" };
  const doc = { kind: "answer", ref: { ids: ["SEN-RAW-turb"] }, opts: { question: "Chart it", text: "Turbidity [SEN-RAW-turb]", citations: turn.citations, model: null, level: "technician", by: "P-028", at } };
  const b1 = made(b0, { op: "agent_turn", chatId: "c1", turn, cards: [
    { kind: "trend", ref: { ids: ["SEN-RAW-turb"], window: "7d" } },
    doc,
    { kind: "record", ref: { ids: ["AST-50676"] } },                  // above the board: dropped
    { kind: "trend", ref: { ids: ["SEN-RAW-turb"], window: "7d" } },  // the same card again: dropped
    { kind: "note", ref: { ids: [] }, opts: { text: "x" } }] });      // past 4, and not an artifact
  const [chat, trend, answer] = b1.cards;
  assert.deepEqual(b1.cards.map((c) => [c.id, c.kind, c.x, c.y]), [["c1", "chat", 40, 40], ["c2", "trend", 460, 40], ["c3", "answer", 840, 40]]);
  assert.deepEqual(trend.ref, { ids: ["SEN-RAW-turb"], window: "7d" });
  assert.deepEqual(trend.opts, { agent: { model: null, from: ["SEN-RAW-turb"], chatId: "c1", by: "P-028", at } });
  assert.equal(answer.opts.agent.chatId, "c1");
  assert.deepEqual(chat.opts.turns, [{ question: "Chart it", text: "Turbidity [SEN-RAW-turb]", citations: turn.citations, model: null, level: "technician", by: "P-028", at, commentId: null, made: ["c2", "c3"],
    refused: [{ kind: "record", why: "not on record at this board's level" }] }]); // said, naming nothing (Phase D ruling 8)
  assert.deepEqual([b1.cardSeq, b1.version], [3, 5]);
});
test("an agent turn with no chat starts one in a free spot; a missing or full chat is refused", () => {
  const made = (b, o) => applyOp(ont, b, o, { actor: tech, at, version: b.version, serverMade: true }), t = { question: "q", text: "a", citations: [], model: null };
  const b = made(B([rec("AST-85704", "c1")]), { op: "agent_turn", chatId: null, turn: t, cards: [] });
  assert.deepEqual([b.cards[1].id, b.cards[1].kind, b.cards[1].x, b.cards[1].y, b.cards[1].opts.turns.length, b.cards[1].opts.turns[0].made], ["c2", "chat", 380, 40, 1, []]);
  assert.throws(() => made(b, { op: "agent_turn", chatId: "c1", turn: t, cards: [] }), { message: "no chat c1 on this board" });
  const full = B([{ id: "c1", kind: "chat", ref: { ids: [] }, x: 0, y: 0, w: 380, h: 420, opts: { turns: Array.from({ length: 40 }, () => ({ ...t, made: [] })) } }]);
  assert.throws(() => made(full, { op: "agent_turn", chatId: "c1", turn: t, cards: [] }), { message: "this chat holds 40 turns; archive it and start a new one" });
});
test("an agent turn is one decision with no text; a client can't send one; deleting the chat leaves no question or reply", () => {
  const b = made(act("create_board", { originId: "AST-85704" }, "P-028"));
  const turnOp = { op: "agent_turn", chatId: null, turn: { question: "ZEBRA-Q-46A", text: "ZEBRA-A-46A [SEN-RAW-turb]", citations: [{ id: "SEN-RAW-turb", label: "ZEBRA-L-46A" }], model: null }, cards: [] };
  assert.match(act("update_board", { boardId: b.id, version: b.version, op: turnOp }, "P-028").reason, /an agent turn is made by asking the agent/);
  const r = sys.actions.invoke({ action: "update_board", params: { boardId: b.id, version: b.version, op: turnOp }, actor: as("P-028"), serverMade: true });
  assert.deepEqual(r.decision.params, { boardId: b.id, originId: null, op: "agent_turn", id: null });
  const chat = ont.get(b.id).cards.find((c) => c.kind === "chat");
  assert.ok(JSON.stringify(snapshotOf(sys)).includes("ZEBRA-Q-46A"));
  act("update_board", { boardId: b.id, version: ont.get(b.id).version, op: { op: "archive_card", id: chat.id } }, "P-028");
  act("update_board", { boardId: b.id, version: ont.get(b.id).version, op: { op: "delete_card", id: chat.id } }, "P-028");
  assert.ok(!/ZEBRA-[QAL]-46A/.test(JSON.stringify(snapshotOf(sys))));
});
test("an RCA draft opens with itself, its asset's cards, then up to four of its cited items", () => {
  const run = sys.runtime.run("Root Cause", { actingUser: { kind: "person", ...tech }, scope: { targetId: "POS-F07" }, chain: false });
  const d = ont.get(ont.get(run.outputs.find((o) => o.action === "draft_document").ref).objects[0]);
  const p = prefill(ont.view(tech), ont, sys.tel, d.id), ids = (k) => p.cards.filter((c) => c.kind === k).flatMap((c) => c.ref.ids);
  assert.deepEqual([p.cards[0].kind, p.cards[0].ref.ids], ["record", [d.id]]);
  assert.ok(ids("model3d").includes("POS-F07") && ids("trend").includes("SEN-F07-headloss"));
  const cited = ids("record").slice(1).filter((id) => ont.get(id).type !== "WorkOrder");
  assert.ok(cited.includes("SEN-RAW-turb") && cited.includes("AST-88656"), cited);   // a cause's evidence; DP-2, rejected
  assert.ok(cited.length <= 4 && !cited.includes("AST-FLT-F07") && !cited.includes("SEN-F07-headloss"), cited);
});
test("a project opens with itself, its latest snapshot at its own level, and its assets as one 3D card", () => {
  ont.upsert({ id: "PSN-T-1", type: "ProjectSnapshot", projectId: "PRJ-CL4", minClearance: "technician", at: "2026-10-13T06:00:00.000Z", brief: "t" });
  ont.upsert({ id: "PSN-T-2", type: "ProjectSnapshot", projectId: "PRJ-CL4", minClearance: "manager", at: "2026-10-14T06:00:00.000Z", brief: "m" });
  const p = prefill(ont.view({ id: "P-001", clearance: "manager" }), ont, sys.tel, "PRJ-CL4");
  assert.equal(p.title, "Clarifier 4 scraper drive refurbishment");
  assert.deepEqual(p.cards.map((c) => [c.kind, c.ref.ids]), [["record", ["PRJ-CL4"]], ["record", ["PSN-T-1"]], ["model3d", ["AST-76091"]]]);
  assert.deepEqual(prefill(ont.view(tech), ont, sys.tel, "PRJ-PS2").cards.map((c) => c.kind), ["record"]);   // PS-2 lists no assets
  ont.remove("PSN-T-1"); ont.remove("PSN-T-2");
});
// review round 4: a person's data never sits on a board, and a stored Answer or Snapshot is no board's origin
test("a Person, Competency, Presence, Participant or Feedback can't sit on a board or be opened on canvas; nor can an Answer or Snapshot be an origin", () => {
  const mgr = ont.view({ id: "P-001", clearance: "manager" });
  for (const id of ["P-028", "CMP-001", "PRS-001", "PAR-001", "FBK-H01"]) {
    const t = ont.get(id).type;
    assert.throws(() => op(B(), { op: "add_card", card: { kind: "record", ref: { ids: [id] } } }), { message: `a ${t} can't sit on a board` }, id);
    assert.throws(() => prefill(mgr, ont, sys.tel, id), { message: `a ${t} can't be opened on canvas` }, id);
  }
  ont.upsert({ id: "ANS-4040", type: "Answer", minClearance: "technician", answer: "x", citations: [] });
  assert.throws(() => prefill(mgr, ont, sys.tel, "ANS-4040"), { message: "a Answer can't be opened on canvas" });
  assert.equal(op(B(), { op: "add_card", card: { kind: "record", ref: { ids: ["ANS-4040"] } } }).cards.length, 1, "still a card");
});
