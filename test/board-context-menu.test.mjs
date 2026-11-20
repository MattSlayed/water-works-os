// The board's right-click menu (plan 2026-11-20 Phase D, "Board context menu"): what it offers, where a card lands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { menuItems, toBoard, spotFor, SIZE, zoomAt } from "../web/board.js";
import { SIZE as SERVER_SIZE } from "../src/boards.mjs";
import { inverseOp, redoOf } from "../web/undo.js";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

test("the surface menu is the toolbar's eight adds, in order; a picker kind ends in an ellipsis", () => {
  const m = menuItems(null, true);
  assert.deepEqual(m.map((i) => i.label), ["Add note", "Add chat", "Add record…", "Add sheet…", "Add CAD…", "Add spec…", "Add 3D…", "Add figure…"]);
  assert.deepEqual(m.map((i) => i.id), ["add:note", "add:chat", "add:record", "add:sheet", "add:cad", "add:spec", "add:model3d", "add:figure"]);
  assert.ok(m.every((i) => !i.disabled));
  const src = readFileSync(new URL("../web/board.js", import.meta.url), "utf8");
  for (const i of m) assert.match(src, new RegExp(`data-b="${i.id.slice(4)}"`)); // each has its toolbar button
});

test("on a closed board every add is disabled, as the toolbar's are", () => {
  assert.ok(menuItems(null, false).every((i) => i.disabled));
});

test("a card's menu holds its own actions; a closed board keeps only Comment", () => {
  const ids = (kind, open = true) => menuItems(kind, open).filter((i) => !i.disabled).map((i) => i.id);
  assert.deepEqual(ids("note"), ["comment", "remove"]);
  assert.deepEqual(ids("chat"), ["comment", "remove"]);
  assert.deepEqual(ids("record"), ["comment", "ask", "act", "remove"]);
  assert.deepEqual(ids("trend"), ["comment", "ask", "act", "remove"]);
  assert.deepEqual(ids("sheet"), ["comment", "act", "remove"]);
  assert.deepEqual(ids("assessment"), ["comment", "act", "remove"]);
  assert.deepEqual(ids("answer"), ["comment", "remove"]);
  assert.deepEqual(ids("record", false), ["comment"]);
  assert.deepEqual(menuItems("record", true).map((i) => i.label), ["Comment", "Assess", "Raise…", "Remove…"]);
});

test("a click maps to the board point under it, with pan and zoom", () => {
  assert.deepEqual(toBoard({ k: 1, tx: 0, ty: 0 }, 120, 80), { x: 120, y: 80 });
  assert.deepEqual(toBoard({ k: 2, tx: 100, ty: -40 }, 300, 160), { x: 100, y: 100 });
  assert.deepEqual(toBoard({ k: 0.5, tx: -50, ty: 25 }, 0, 75), { x: 100, y: 100 });
  // zooming about a point keeps that point's board position (zoomAt's promise)
  const v = { k: 1, tx: 30, ty: 40 }, z = zoomAt(v, 1.6, 200, 150);
  assert.deepEqual(toBoard(z, 200, 150), toBoard(v, 200, 150));
});

test("a right-click add lands at the point if free, else the nearest free spot to its right", () => {
  assert.deepEqual(spotFor([], "note", 100.4, 49.6), { x: 100, y: 50 });
  const cards = [{ x: 80, y: 0, w: 260, h: 180 }];
  assert.deepEqual(spotFor(cards, "note", 100, 50), { x: 380, y: 50 }); // past the card and its 40 px gap
  assert.deepEqual(spotFor(cards, "note", 100, 400), { x: 100, y: 400 }); // below it: free
  assert.deepEqual(spotFor([...cards, { x: 380, y: 0, w: 340, h: 220 }], "record", 100, 50), { x: 760, y: 50 });
});

test("the client's card sizes are the server's, so the spot checked is the card that lands", () => {
  for (const k of Object.keys(SIZE)) assert.deepEqual(SIZE[k], SERVER_SIZE[k], k);
});

test("a right-click add is an ordinary add_card: undo archives it, redo restores it", () => {
  const op = { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "" }, x: 380, y: 50 } };
  assert.deepEqual(inverseOp({ cards: [] }, op, { cardSeq: 7 }), { op: "archive_card", id: "c7" });
  assert.deepEqual(redoOf(op, { cardSeq: 7 }), { op: "restore_card", id: "c7" });
});

test("the menu is wired: right-click, ContextMenu key and Shift+F10, long-press, keyboard and closing", () => {
  const src = readFileSync(new URL("../web/board.js", import.meta.url), "utf8");
  assert.match(src, /addEventListener\("contextmenu"/);
  assert.match(src, /e\.key === "ContextMenu" \|\| \(e\.shiftKey && e\.key === "F10"\)/);
  assert.match(src, /pointerType === "mouse"[\s\S]{0,600}\}, 500\)/); // a touch or pen long-press
  assert.match(src, /hypot\([^)]*\) >= 10\) clearTimeout\(pressT\)/); // moving pans instead
  assert.match(src, /role="menu"/); assert.match(src, /role", "menuitem"|role="menuitem"/);
  // the menu's own keys: arrows, Home and End move; Escape and Tab close it, focus going back to the board
  assert.match(src, /ctx\.addEventListener\("keydown"[\s\S]{0,200}ArrowDown: [\s\S]{0,30}ArrowUp: [\s\S]{0,30}Home: 0, End: [\s\S]{0,200}e\.key === "Escape" \|\| e\.key === "Tab"\) \{ e\.preventDefault\(\); closeMenu\(true\)/);
  // a click elsewhere, the wheel and a pan close it
  assert.match(src, /ctx\.addEventListener\("focusout"[^\n]*closeMenu\(\)/);
  assert.match(src, /bb\.addEventListener\("wheel", \(\) => closeMenu\(\)/);
  assert.match(src, /vp\.addEventListener\("pointerdown", \(e\) => \{\n\s+closeMenu\(\);/);
  assert.match(src, /class="board-vp" tabindex="0"/); // the surface takes focus, for the keyboard
  // the browser's own menu stays on fields, links, the live 3D view and the figure frame
  assert.match(src, /NATIVE = "input, textarea, select, a, \.live3d, iframe"/);
  // the toolbar and the menu share one add path
  assert.match(src, /function addKind\(kind, pt\)/);
  assert.match(src, /addKind\(k\)/);
});
