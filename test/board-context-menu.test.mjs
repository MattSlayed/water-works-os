// The board's right-click menu (plan 2026-11-20 Phase D, "Board context menu"): what it offers, where a card lands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { menuItems, toBoard, spotFor, SIZE, zoomAt, menuTarget, clampMenu, chooseItem, cancelGesture, newFocus } from "../web/board.js";
import { SIZE as SERVER_SIZE } from "../src/boards.mjs";
import { inverseOp, redoOf } from "../web/undo.js";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

test("the surface menu is the toolbar's adds, in order; a picker kind ends in an ellipsis", () => {
  const m = menuItems(null, true);
  // Phase B3 added the procedure card, with its toolbar button
  assert.deepEqual(m.map((i) => i.label), ["Add note", "Add chat", "Add record…", "Add sheet…", "Add CAD…", "Add spec…", "Add 3D…", "Add figure…", "Add procedure…"]);
  assert.deepEqual(m.map((i) => i.id), ["add:note", "add:chat", "add:record", "add:sheet", "add:cad", "add:spec", "add:model3d", "add:figure", "add:procedure"]);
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

// a fake event target: closest(sel) answers from the selectors it sits inside
const node = (inside = {}) => ({ closest: (sel) => sel.split(",").map((p) => p.trim()).reduce((hit, p) => hit || inside[p] || null, null) });
const press = (target, o = {}) => ({ target, inVp: true, bg: false, selBefore: false, selHolds: false, ...o });

test("a right-click on a card opens its menu; on the bare surface, the add menu", () => {
  const card = { id: "c3" };
  assert.deepEqual(menuTarget(press(node({ ".bcard": card }))), { card });
  assert.equal(menuTarget(press(node(), { bg: true })), "surface");
  assert.deepEqual(menuTarget({ target: node({ ".bcard": card }) }), { card }); // a key open: no pointer facts
});

test("the browser's own menu stays outside the surface, on fields, links, the live 3D view and the figure frame", () => {
  assert.equal(menuTarget(press(node(), { inVp: false })), "native");
  for (const s of ["input", "textarea", "select", "a", ".live3d", "iframe"]) {
    assert.equal(menuTarget(press(node({ [s]: {}, ".bcard": {} }))), "native", s);
    assert.equal(menuTarget({ target: node({ [s]: {} }) }), "native", `${s}, by key`);
  }
});

test("text selected before the right-click keeps the browser's menu; a word the right-click itself selected (macOS) does not", () => {
  const t = node({ ".bcard": { id: "c1" } });
  assert.equal(menuTarget(press(t, { selBefore: true, selHolds: true })), "native");
  assert.deepEqual(menuTarget(press(t, { selBefore: false, selHolds: true })), { card: { id: "c1" } }); // macOS selects the word on the press
  assert.deepEqual(menuTarget(press(t, { selBefore: true, selHolds: false })), { card: { id: "c1" } }); // the selection is elsewhere
  assert.equal(menuTarget(press(node(), { bg: true, selBefore: true, selHolds: true })), "surface"); // the paper itself is never "selected text"
});

test("the menu is kept inside the window", () => {
  assert.deepEqual(clampMenu(100, 80, 180, 300, 1280, 800), { left: 100, top: 80 });
  assert.deepEqual(clampMenu(1200, 700, 180, 300, 1280, 800), { left: 1100, top: 500 });
  assert.deepEqual(clampMenu(-5, -9, 180, 300, 1280, 800), { left: 0, top: 0 });
  assert.deepEqual(clampMenu(10, 10, 400, 900, 300, 600), { left: 0, top: 0 }); // bigger than the window: its top-left shows
});

test("a choice runs the toolbar's add at the menu's point, or the card's own action; a disabled item does nothing", () => {
  const calls = [], run = new Proxy({}, { get: (_, k) => (...a) => calls.push([k, ...a]) });
  chooseItem({ id: "add:note" }, { pt: { x: 120, y: 80 } }, run)();
  chooseItem({ id: "add:record" }, { pt: null }, run)(); // a keyboard open: the centre of the view
  for (const a of ["comment", "ask", "act", "remove"]) chooseItem({ id: a }, { id: "c4" }, run)();
  assert.deepEqual(calls, [["add", "note", { x: 120, y: 80 }], ["add", "record", null], ["comment", "c4"], ["ask", "c4"], ["act", "c4"], ["remove", "c4"]]);
  assert.equal(chooseItem({ id: "add:note", disabled: true }, { pt: { x: 1, y: 1 } }, run), null);
  assert.equal(chooseItem({ id: "remove", disabled: true }, { id: "c4" }, run), null);
  assert.equal(calls.length, 6);
});

test("Assess is offered only when the card shows its Assess button", () => {
  assert.ok(menuItems("record", true, true).some((i) => i.id === "ask"));
  assert.ok(!menuItems("record", true, false).some((i) => i.id === "ask"));
  assert.ok(!menuItems("trend", true, false).some((i) => i.id === "ask"));
  assert.ok(menuItems("trend", true).some((i) => i.id === "ask")); // shown unless told otherwise
});

test("opening the menu ends the gesture under it: a pan stops, a card move or resize goes back, the pointer is let go", () => {
  const c0 = { id: "c2", x: 10, y: 20, w: 260, h: 180 }, x = { card: { ...c0, x: 14 } };
  assert.deepEqual(cancelGesture({ mode: "move", x, c0, pid: 7 }), { drag: null, revert: c0, release: 7 });
  assert.deepEqual(cancelGesture({ mode: "size", x, c0, pid: 2 }), { drag: null, revert: c0, release: 2 });
  assert.deepEqual(cancelGesture({ mode: "pan", sx: 0, sy: 0, v0: {}, pid: 1 }), { drag: null, revert: null, release: 1 });
  assert.deepEqual(cancelGesture(null), { drag: null, revert: null, release: null });
});

test("a new card takes focus: a note's text, so typing can start; a chat's question; else the card", () => {
  const ta = {}, ask = {}, el = {}, y = (kind) => ({ el, ask, body: { querySelector: (s) => (s === "textarea" && kind === "note" ? ta : null) } });
  assert.equal(newFocus(y("note"), "note"), ta);
  assert.equal(newFocus(y("chat"), "chat"), ask);
  assert.equal(newFocus(y("record"), "record"), el);
  assert.equal(newFocus(undefined, "note"), undefined);
});

// what can't be pulled out of the DOM events: that each handler hands the facts above to the decisions above
test("the menu is wired: right-click, ContextMenu key and Shift+F10, long-press, keyboard and closing", () => {
  const src = readFileSync(new URL("../web/board.js", import.meta.url), "utf8");
  assert.match(src, /addEventListener\("contextmenu"/);
  assert.match(src, /e\.key === "ContextMenu" \|\| \(e\.shiftKey && e\.key === "F10"\)\) && menuTarget\(\{ target: e\.target \}\) !== "native"/);
  assert.match(src, /pointerType === "mouse"[\s\S]{0,600}\}, 500\)/); // a touch or pen long-press
  assert.match(src, /hypot\([^)]*\) >= 10\) clearTimeout\(pressT\)/); // moving pans instead
  assert.match(src, /role="menu"/); assert.match(src, /role", "menuitem"|role="menuitem"/);
  // the right-click asks menuTarget with the selection as it was before the press (macOS selects a word on the press)
  assert.match(src, /selBefore = !getSelection\(\)\.isCollapsed/);
  assert.match(src, /menuTarget\(\{ target: e\.target, inVp: vp\.contains\(e\.target\), bg: e\.target === vp \|\| e\.target === layer, selBefore, selHolds: !s\.isCollapsed && s\.containsNode\(e\.target, true\) \}\)/);
  // every open ends the gesture under it (Android fires contextmenu mid-press; a macOS Ctrl+click starts a pan first)
  assert.match(src, /function openMenu\([^)]*\) \{\n\s+clearTimeout\(pressT\);\n\s+const d = drag, g = cancelGesture\(d\); drag = g\.drag;\n\s+if \(g\.revert\) \{ d\.x\.card = g\.revert; place\(d\.x\); \}\n\s+if \(g\.release !== null && vp\.hasPointerCapture\(g\.release\)\) vp\.releasePointerCapture\(g\.release\);/);
  assert.match(src, /vp\.setPointerCapture\(e\.pointerId\); drag\.pid = e\.pointerId;/);
  assert.match(src, /menuItems\(x\?\.card\.kind, open\(\), !x\?\.el\.querySelector\("\[data-ask\]"\)\?\.hidden\)/);
  assert.match(src, /const \{ left, top \} = clampMenu\(cx, cy, ctx\.offsetWidth, ctx\.offsetHeight, innerWidth, innerHeight\)/);
  assert.match(src, /const go = btn && chooseItem\(\{ id: btn\.dataset\.ctx, disabled: btn\.getAttribute\("aria-disabled"\) === "true" \}, menuFor, \{ add: addKind,/);
  assert.match(src, /if \(go\) \{ closeMenu\(true\); go\(\); \}/);
  // the long-press's lift is no click; a stray swallow ends at the next press or key
  assert.match(src, /pressT = setTimeout\(\(\) => \{\n\s+swallow = true;/);
  assert.match(src, /bb\.addEventListener\("click", \(e\) => \{ if \(swallow\) \{ swallow = false; e\.stopPropagation\(\); e\.preventDefault\(\); \} \}, true\)/);
  assert.match(src, /for \(const k of \["pointerdown", "keydown"\]\) bb\.addEventListener\(k, \(\) => \{ swallow = false; \}, true\)/);
  // the menu's own keys: arrows, Home and End move; Escape and Tab close it, focus going back to the board
  assert.match(src, /ctx\.addEventListener\("keydown"[\s\S]{0,200}ArrowDown: [\s\S]{0,30}ArrowUp: [\s\S]{0,30}Home: 0, End: [\s\S]{0,200}e\.key === "Escape" \|\| e\.key === "Tab"\) \{ e\.preventDefault\(\); closeMenu\(true\)/);
  assert.match(src, /if \(back\) \(cards\.get\(menuFor\.id\)\?\.el \|\| vp\)\.focus\(\{ preventScroll: true \}\)/);
  // a click elsewhere, the wheel, a pan, a window resize and a page scroll close it
  assert.match(src, /ctx\.addEventListener\("focusout"[^\n]*closeMenu\(\)/);
  assert.match(src, /bb\.addEventListener\("wheel", \(\) => closeMenu\(\)/);
  assert.match(src, /vp\.addEventListener\("pointerdown", \(e\) => \{\n\s+closeMenu\(\);/);
  assert.match(src, /const onResize = \(\) => closeMenu\(\), onScroll = \(e\) => \{ if \(e\.target\.contains\?\.\(el\)\) closeMenu\(\); \}/);
  assert.match(src, /addEventListener\("resize", onResize\); addEventListener\("scroll", onScroll, true\);/);
  assert.match(src, /removeEventListener\("resize", onResize\); removeEventListener\("scroll", onScroll, true\);/);
  // the surface never scrolls (focus would shift it), so toBoard and the wheel anchor stay true
  assert.match(src, /vp\.addEventListener\("scroll", \(\) => \{ vp\.scrollLeft = vp\.scrollTop = 0; \}\)/);
  assert.match(src, /class="board-vp" tabindex="0"/); // the surface takes focus, for the keyboard
  // the toolbar and the menu share one add path, and the new card takes focus
  assert.match(src, /function addKind\(kind, pt\)/);
  assert.match(src, /addKind\(k\)/);
  assert.match(src, /newFocus\(next && cards\.get\(`c\$\{next\.cardSeq\}`\), card\.kind\)\?\.focus\(\)/);
});
