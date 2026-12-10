// Plan 2026-11-20 Phase D (G13-G16): mentions, 3D, navigation and offline, test-first. Browser-only behaviour is tested
// through the pure helpers it uses, and its wiring by source checks, as in earlier phases.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

let srv, base, sys;
before(async () => {
  sys = createSystem({ seed: 7 });
  srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());
const call = async (path, { as = "P-001", method = "GET", body } = {}) => {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-acting-user": as }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};
const post = (p, body, as = "P-001") => call(p, { method: "POST", body, as });
const as = (s, id) => ({ kind: "person", id, clearance: s.ont.get(id).clearance });
const act = (s, who, action, params) => s.actions.invoke({ action, params, actor: as(s, who) });

// ---- D1 (G13): the mention's words, its comment, and replies ----
test("D1 (G13): a mention carries the comment's text at the board's level, cut to 200, and goes with the comment", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const b = o.get(act(s, "P-008", "create_board", { originId: "AST-85704" }).decision.objects[0]);
  const r = act(s, "P-008", "comment_on_board", { boardId: b.id, text: "Wear ring at 0.62 mm, is that in band?", mentions: ["P-028"] });
  const n = o.list("Notification", (x) => x.commentId === r.decision.objects[0])[0];
  assert.equal(n.message, 'Werner Jacobs mentioned you on the board "HLP-B": "Wear ring at 0.62 mm, is that in band?"');
  assert.deepEqual([n.minClearance, n.audience], ["technician", ["P-028"]]);
  const long = act(s, "P-008", "comment_on_board", { boardId: b.id, text: "x".repeat(300), mentions: ["P-028"] });
  assert.match(o.list("Notification", (x) => x.commentId === long.decision.objects[0])[0].message, /: "x{200}…"$/);
  // the decision still keeps no text
  assert.ok(!JSON.stringify(r.decision).includes("Wear ring"));
  // a raise takes it from the old level; a delete takes it away
  act(s, "P-008", "update_board", { boardId: b.id, version: o.get(b.id).version, op: { op: "set_level", level: "supervisor" } });
  assert.equal(o.get(n.id).minClearance, "supervisor");
  assert.equal(o.view(as(s, "P-028")).get(n.id), null);
  assert.equal(act(s, "P-008", "delete_comment", { boardId: b.id, commentId: r.decision.objects[0] }).status, "done");
  assert.equal(o.get(n.id), null);
});

test("D1 (G13): my notifications carry the comment and card ids; a raise still takes them away", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-008")).json;
  const c = (await post(`/api/boards/${b.id}/comments`, { text: "ZEBRA-D1 look at this", cardId: "c1", mentions: ["P-028"] }, "P-008")).json;
  const n = (await call("/api/me/notifications", { as: "P-028" })).json.find((x) => x.aboutId === b.id);
  assert.deepEqual([n.commentId, n.cardId, n.aboutType], [c.id, "c1", "Board"]);
  assert.match(n.message, /ZEBRA-D1 look at this/);
  await post(`/api/boards/${b.id}/ops`, { op: "set_level", level: "supervisor", version: (await call(`/api/boards/${b.id}`, { as: "P-008" })).json.version }, "P-008");
  assert.ok(!JSON.stringify((await call("/api/me/notifications", { as: "P-028" })).json).includes("ZEBRA-D1"));
});

test("D1 (G13): a reply joins its root's thread and card; refusals for a gone, archived or other board's comment", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const b = o.get(act(s, "P-008", "create_board", { originId: "AST-85704" }).decision.objects[0]);
  const root = act(s, "P-008", "comment_on_board", { boardId: b.id, text: "root", cardId: "c1" }).decision.objects[0];
  const r1 = act(s, "P-028", "comment_on_board", { boardId: b.id, text: "reply", replyTo: root, cardId: "c2" });
  assert.equal(r1.status, "done", r1.reason);
  assert.deepEqual([o.get(r1.decision.objects[0]).replyTo, o.get(r1.decision.objects[0]).cardId], [root, "c1"]);
  const r2 = act(s, "P-008", "comment_on_board", { boardId: b.id, text: "reply to reply", replyTo: r1.decision.objects[0] });
  assert.equal(o.get(r2.decision.objects[0]).replyTo, root);
  assert.equal(o.get(act(s, "P-008", "comment_on_board", { boardId: b.id, text: "plain" }).decision.objects[0]).replyTo, null);
  assert.match(act(s, "P-008", "comment_on_board", { boardId: b.id, text: "x", replyTo: "BCM-99999" }).reason, /no comment BCM-99999 on this board/);
  const other = o.get(act(s, "P-008", "create_board", { originId: "AST-85704" }).decision.objects[0]);
  const there = act(s, "P-008", "comment_on_board", { boardId: other.id, text: "elsewhere" }).decision.objects[0];
  assert.match(act(s, "P-008", "comment_on_board", { boardId: b.id, text: "x", replyTo: there }).reason, /no comment .* on this board/);
  act(s, "P-008", "archive_comment", { boardId: b.id, commentId: root });
  assert.match(act(s, "P-008", "comment_on_board", { boardId: b.id, text: "x", replyTo: root }).reason, /is archived/);
});

// ---- D2 (G13): the comment link, threads, the agent's answer, the bell ----
const escT = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
test("D2 (G13): a mention links to its comment on the board; other notifications link as before", async () => {
  const { notificationsHtml, noteHref } = await import("../web/board-comments.js");
  assert.equal(noteHref({ aboutId: "BRD-1", aboutType: "Board", commentId: "BCM-00002" }), "#/board/BRD-1/BCM-00002");
  assert.equal(noteHref({ aboutId: "BRD-1", aboutType: "Board", commentId: null }), "#/board/BRD-1");
  assert.equal(noteHref({ aboutId: "AST 1", aboutType: "Asset" }), "#/asset/AST%201");
  assert.equal(noteHref({ aboutId: null }), null);
  assert.match(notificationsHtml([{ id: "N", message: "m", aboutId: "BRD-1", aboutType: "Board", commentId: "BCM-1", at: "2026-11-19T09:00:00Z" }], escT), /href="#\/board\/BRD-1\/BCM-1"/);
  // the board route opens the comment
  assert.match(src("web/app.js"), /async board\(arg\) \{[\s\S]*?let \[id, commentId\] = arg\.split\("\/"\)[\s\S]*?focusComment\(commentId\)/);
  assert.match(src("web/board.js"), /focusComment\(id\) \{ showSide\("comments"\); return cm\.focusComment\(id\); \}/);
});

test("D2 (G13): threads put each root's replies under it, a reply without its root at the top level", async () => {
  const { threadOf } = await import("../web/board-comments.js");
  const c = (id, replyTo = null) => ({ id, replyTo });
  const list = [c("A"), c("B"), c("a1", "A"), c("x1", "GONE"), c("b1", "B"), c("a2", "A")];
  assert.deepEqual(threadOf(list).map((t) => `${t.c.id}:${t.depth}`), ["A:0", "a1:1", "a2:1", "B:0", "b1:1", "x1:0"]);
});

test("D2 (G13): a comment the agent answered links to its chat; Reply on an open board", async () => {
  const { answerOf, commentHtml } = await import("../web/board-comments.js");
  const board = { cards: [{ id: "c3", kind: "chat", opts: { turns: [{ commentId: "BCM-2" }] } }, { id: "c4", kind: "note", opts: {} }] };
  assert.equal(answerOf(board, "BCM-2"), "c3");
  assert.equal(answerOf(board, "BCM-9"), null);
  const html = commentHtml({ id: "BCM-2", authorId: "P-1", text: "@agent why", at: "2026-11-19T09:00:00Z", mentions: [] }, { esc: escT, names: new Map(), where: "", removable: false, reply: true, answer: "c3", depth: 1 });
  assert.match(html, /data-goto="c3"[^>]*>Agent answered in the chat/);
  assert.match(html, /data-reply="BCM-2"/);
  assert.match(html, /class="bcm bcm-reply"/);
  assert.doesNotMatch(commentHtml({ id: "BCM-3", authorId: "P-1", text: "t", at: "x", mentions: [] }, { esc: escT, names: new Map(), where: "", removable: false }), /data-reply|data-goto/);
  // the post sends replyTo, and the panel's goTo is the board's
  assert.match(src("web/board-comments.js"), /replyTo: replying/);
  assert.match(src("web/board.js"), /mountComments\(cmtEl, \{[^}]*onGoTo: goTo/);
});

test("D2 (G13): the bell counts what is newer than its last opening; the toast links; no menu item", async () => {
  const { unreadCount } = await import("../web/board-comments.js");
  const l = [{ at: "2026-11-19T10:00:00Z" }, { at: "2026-11-19T09:00:00Z" }, { at: "2026-11-18T09:00:00Z" }];
  assert.equal(unreadCount(l, ""), 3);
  assert.equal(unreadCount(l, "2026-11-19T09:00:00Z"), 1);
  const html = src("web/index.html"), app = src("web/app.js");
  assert.match(html, /<div class="status">[\s\S]*<button[^>]*id="bell"[^>]*aria-expanded="false"[\s\S]*<\/div>/);
  assert.equal((html.match(/data-nav=/g) || []).length, 7);
  assert.match(app, /wwos\.seen\.\$\{state\.user\}/); // per person
  assert.match(app, /toast\(l\[0\]\.message, noteHref\(l\[0\]\)\)/);
});

// ---- D3 (G14): parts light on a figure card; a refused card is said, naming nothing ----
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { createSiteAgent } from "../src/site-agent.mjs";
import { createBoardAgent } from "../src/board-agent.mjs";
import { checkCard } from "../src/boards.mjs";
const scripted = (replies, calls = []) => ({ calls, beta: { messages: { create: async (req) => { calls.push(structuredClone(req)); return replies[calls.length - 1]; } } } });
const put = (cards) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "p1", name: "put_on_board", input: { cards } }] });
const said = (text) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const agentOf = (s, client) => createBoardAgent({ ont: s.ont, tel: s.tel, actions: s.actions, siteAgent: createSiteAgent({ ont: s.ont, tel: s.tel, tools: createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel, crosswalk: {} }), client }), today: () => "2026-10-14" });
const REFUSALS = ["a 3D view shows plant items, and these parts have no figure", "not on record at this board's level", "the board is full", "it can't sit on this board"];

test("D3 (G14): a 3D proposal of one asset's parts lands as its figure card lighting them; one without a figure is refused, said", async () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const b = o.get(act(s, "P-028", "create_board", { originId: "AST-85704" }).decision.objects[0]);
  const smp = o.list("Part", (p) => p.assetId === "AST-SMP-RAW").map((p) => p.id).slice(0, 1);
  const r = await agentOf(s, scripted([put([{ kind: "model3d", ids: ["PRT-HLP-B-13", "PRT-HLP-B-09"] }, { kind: "model3d", ids: smp }, { kind: "record", ids: ["AST-50676"] }]), said("The wear ring [PRT-HLP-B-13] and sleeve [PRT-HLP-B-09].")])).ask(as(s, "P-028"), b.id, "show me the wear ring in 3D");
  const now = o.get(b.id), turn = now.cards.find((c) => c.id === r.chatId).opts.turns.at(-1);
  const fig = now.cards.find((c) => r.made.includes(c.id) && c.kind === "figure");
  assert.deepEqual([fig.ref.ids, fig.opts.parts], [["AST-85704"], ["PRT-HLP-B-13", "PRT-HLP-B-09"]]);
  assert.deepEqual(turn.refused, [{ kind: "model3d", why: REFUSALS[0] }, { kind: "record", why: REFUSALS[1] }]);
  assert.ok(!JSON.stringify(turn.refused).match(/AST-50676|CHL-A|SMP/));
});

test("D3 (G14): a figure card's parts are its asset's, visible at the board's level", () => {
  const s = createSystem({ seed: 7 }), o = s.ont, lvl = { minClearance: "technician" };
  assert.equal(checkCard(o, lvl, { kind: "figure", ref: { ids: ["AST-85704"] }, opts: { parts: ["PRT-HLP-B-13"] } }), null);
  assert.match(checkCard(o, lvl, { kind: "figure", ref: { ids: ["AST-85704"] }, opts: { parts: ["PRT-HLP-A-13"] } }), /is not a part of HLP-B/);
  assert.match(checkCard(o, lvl, { kind: "figure", ref: { ids: ["AST-85704"] }, opts: { parts: ["PRT-CHL-A-01"] } }), /^no object PRT-CHL-A-01$/);
  // a client add keeps the parts, bounded
  const b = o.get(act(s, "P-028", "create_board", {}).decision.objects[0]);
  const d = act(s, "P-028", "update_board", { boardId: b.id, version: b.version, op: { op: "add_card", card: { kind: "figure", ref: { ids: ["AST-85704"] }, opts: { parts: ["PRT-HLP-B-13", 7] } } } });
  assert.equal(d.status, "done", d.reason);
  assert.deepEqual(o.get(b.id).cards.at(-1).opts, { parts: ["PRT-HLP-B-13"] });
});

// ---- D4 (G14): frame, the valve, the figure's parts, the refused footer, the picker ----
test("D4 (G14): the board frames its 3D (never flyTo); a valve sits outside its filter's footprint, its building opened", async () => {
  const board = src("web/board.js"), plant = src("web/plant.js");
  assert.doesNotMatch(board, /flyTo\(/);
  assert.match(board, /view\.select\(x\.card\.ref\.ids\[0\]\); view\.frame\(x\.card\.ref\.ids, FRAME\)/);
  assert.match(board, /live\.view\.frame\(\[id\], FRAME\)/);
  assert.match(plant, /valveSpot\(pts, f, role\)/);
  assert.match(plant, /else if \(e\.kind === "valve"\) setOpen\(/);
  const { valveSpot } = await import("../web/terraces.js");
  const bed = { centre: [828.75, 457.5], w: 7, l: 11.4 };
  // AST-VLV-15AA01-inlet's line RB-L-101 ends at the bed's centre: the valve goes 1.5 m outside the bed, on the line
  const inlet = valveSpot([[839.93, 454.69], [828.75, 454.69], [828.75, 457.5]], bed, "inlet");
  assert.ok(Math.abs(inlet[0] - 833.75) < 0.3 && Math.abs(inlet[1] - 454.69) < 1e-6, String(inlet));
  const outlet = valveSpot([[828.75, 457.5], [839.93, 457.5], [839.93, 454.69]], bed, "outlet");
  assert.ok(Math.abs(outlet[0] - 833.75) < 0.3 && Math.abs(outlet[1] - 457.5) < 1e-6, String(outlet));
  const out = (p) => Math.abs(p[0] - bed.centre[0]) > bed.w / 2 || Math.abs(p[1] - bed.centre[1]) > bed.l / 2;
  assert.ok(out(inlet) && out(outlet));
  // a line that never leaves the footprint keeps the old 3 m rule
  assert.deepEqual(valveSpot([[829, 457], [828.75, 457.5]], bed, "inlet").map((n) => Math.round(n * 100) / 100), [829, 457]);
});

test("D4 (G14): a figure card lights its part and names a picked one with a link that opens the Workbench isolated", async () => {
  const { figurePick, figureDefault, chatHtml } = await import("../web/board.js");
  const m = { asset: { id: "AST-85704" }, parts: [{ id: "PRT-HLP-B-13", name: "Wear ring" }], figure: { parts: { "wear-ring-de": "PRT-HLP-B-13" } } };
  assert.deepEqual(figurePick(m, "wear-ring-de"), { id: "PRT-HLP-B-13", name: "Wear ring", href: "#/asset/AST-85704/PRT-HLP-B-13" });
  assert.equal(figurePick(m, "nope"), null);
  const board = src("web/board.js"), app = src("web/app.js");
  assert.match(board, /anatomy:select", part: m\.figure\.lights\[x\.card\.opts\.parts\[0\]\]/);
  assert.match(board, /e\.data\?\.type !== "anatomy:pick"/);
  assert.match(board, /Open isolated in the Workbench/);
  // the Workbench: #/asset/<asset>/<part> selects, shows the 3D model and isolates; Isolate on the figure does too
  assert.match(app, /async asset\(arg\) \{\s*state\.copilot = null;[^\n]*\n\s*const \[id, part\] = arg\.split\("\/"\)/);
  assert.match(app, /\$\("#iso"\)\.addEventListener\("click", async \(\) => \{ await show3d\(\); state\.twin\?\.isolate\(selected\); \}\)/);
  assert.match(app, /if \(part && partById\[part\]\) \{ select\(part\); await show3d\(\); state\.twin\?\.isolate\(part\); \}/);
  // the picker starts on the board's asset
  const opts = [["AST-30819", "RWP-A · AST-30819"], ["AST-85704", "HLP-B · AST-85704"]];
  assert.equal(figureDefault(opts, "AST-85704"), "AST-85704");
  assert.equal(figureDefault(opts, "AST-00000"), "AST-30819");
  assert.equal(figureDefault(opts, null), "AST-30819");
  assert.match(board, /figureDefault\(opts, chipSubject\(b\)\)/);
  // a refused card is said under its turn
  const html = chatHtml({ opts: { turns: [{ by: "P-1", question: "q", text: "t", citations: [], at: "2026-10-14T06:00:00Z", made: [], refused: [{ kind: "model3d", why: "a 3D view shows plant items, and these parts have no figure" }] }] } }, { esc: escT, nameOf: (x) => x, cards: [], archived: [] });
  assert.match(html, /Not put on the board: 3D \(a 3D view shows plant items, and these parts have no figure\)/);
});

// ---- D5 (G15): Open on canvas from the Workbench, readable rows, type-ahead ----
test("D5 (G15): the Workbench opens on the canvas", () => {
  assert.match(src("web/app.js"), /href="#\/object\/\$\{encodeURIComponent\(a\.id\)\}">Object view<\/a><button class="btn" data-canvas="\$\{esc\(a\.id\)\}">Open on canvas<\/button>/);
});

test("D5 (G15): a search row is the name, then the id and type, escaped", async () => {
  const { searchRowHtml } = await import("../web/board.js");
  const h = searchRowHtml({ id: "AST-85704", type: "Asset", name: "High-lift pump <B>" }, escT);
  assert.equal(h, '<span class="srow-name">High-lift pump &lt;B&gt;</span> <span class="srow-id">AST-85704 · Asset</span>');
  assert.match(searchRowHtml({ id: "WO-1", type: "WorkOrder", title: "Rings" }, escT), /srow-name">Rings</);
  assert.match(searchRowHtml({ id: "X-1", type: "Chunk" }, escT), /srow-name">X-1</);
  assert.match(src("web/board.js"), /class="srow" value="cancel" data-add="\$\{esc\(o\.id\)\}">\$\{searchRowHtml\(o, esc\)\}/);
});

test("D5 (G15): typeAhead waits for typing to pause and drops an answer to an older query", async () => {
  const { typeAhead } = await import("../web/board.js");
  const inp = new EventTarget(); inp.value = "";
  const drawn = [], slow = {};
  typeAhead(inp, (q) => new Promise((r) => (q === "hl" ? (slow.r = () => r(["old"])) : r([q]))), (list, q) => drawn.push([q, list]), 5);
  inp.value = "h"; inp.dispatchEvent(new Event("input"));
  inp.value = "hl"; inp.dispatchEvent(new Event("input"));
  await new Promise((r) => setTimeout(r, 20));                 // "h" never ran: typing went on
  inp.value = "hlp"; inp.dispatchEvent(new Event("input"));
  await new Promise((r) => setTimeout(r, 20));
  slow.r(); await new Promise((r) => setTimeout(r, 5));         // "hl" answers last, and is dropped
  assert.deepEqual(drawn, [["hlp", ["hlp"]]]);
  // the board's picker and the top bar both use it; the top bar is a combobox
  assert.match(src("web/board.js"), /typeAhead\(inp, /);
  assert.match(src("web/app.js"), /typeAhead\(cmdIn, /);
  assert.match(src("web/index.html"), /id="cmd-input"[^>]*role="combobox"[^>]*aria-controls="cmd-opts"/);
});

// ---- D6 (G16): the offline pack, the queue and the service worker ----
import vm from "node:vm";
// Cache Storage and localStorage, in memory, as the browser gives them
const fakeCaches = () => {
  const all = new Map();
  const open = async (name) => {
    if (!all.has(name)) all.set(name, new Map());
    const m = all.get(name);
    return { put: async (u, r) => { m.set(u, await r.text()); }, match: async (u) => (m.has(u) ? new Response(m.get(u), { headers: { "content-type": "application/json" } }) : undefined), delete: async (u) => m.delete(u) };
  };
  return { all, open, delete: async (n) => all.delete(n) };
};
const fakeStore = () => { const m = new Map(); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

test("D6 (G16): the pack is the person's: a switch of person, or another signed-in email, never reads it; a refused read leaves it", async () => {
  const { createOfflineApi, packName, OFFLINE_READ } = await import("../web/offline.js");
  assert.notEqual(packName({ id: "P-028", signedIn: null }), packName({ id: "P-029", signedIn: null }));
  assert.notEqual(packName({ id: "P-028", signedIn: "a@x" }), packName({ id: "P-028", signedIn: "b@x" }));
  let who = { id: "P-028", signedIn: null }, up = true, status = 200;
  const fetchF = async (path, init) => { if (!up) throw new TypeError("Failed to fetch"); return new Response(JSON.stringify({ path, as: init.headers["x-acting-user"] }), { status }); };
  const caches = fakeCaches(), off = createOfflineApi({ fetch: fetchF, caches, store: fakeStore(), who: () => who });
  assert.deepEqual(await off.api("/api/boards/BRD-1"), { path: "/api/boards/BRD-1", as: "P-028" });
  assert.equal(caches.all.size, 0, "nothing is kept before Take offline");
  await off.take({ id: "BRD-1", minClearance: "technician", cards: [] }, null);
  assert.ok(caches.all.get(packName(who)).has("/api/boards/BRD-1"));
  up = false;
  assert.deepEqual(await off.api("/api/boards/BRD-1"), { path: "/api/boards/BRD-1", as: "P-028" });
  assert.equal(off.state().offline, true);
  who = { id: "P-029", signedIn: null };                                  // switched person in the app
  await assert.rejects(off.api("/api/boards/BRD-1"), { message: OFFLINE_READ });
  who = { id: "P-028", signedIn: "other@x" };                            // another signed-in email, same persona
  await assert.rejects(off.api("/api/boards/BRD-1"), { message: OFFLINE_READ });
  // back online as P-028: a raise answers 404, and the read leaves the pack
  who = { id: "P-028", signedIn: null }; up = true; status = 404;
  await assert.rejects(off.api("/api/boards/BRD-1"));
  assert.ok(!caches.all.get(packName(who)).has("/api/boards/BRD-1"));
  await off.drop();
  assert.ok(!caches.all.has(packName(who)));
  assert.equal(off.state().pack, null);
});

test("D6 (G16): a job pack lists the board, its comments, the asset's SOP, safety, specs and spares, and its records at the board's level", async () => {
  const { packUrls } = await import("../web/offline.js");
  const b = { id: "BRD-7", minClearance: "technician", cards: [{ kind: "record", ref: { ids: ["WO-1", "WO 2"] } }, { kind: "sheet", ref: { ids: [], sheet: "RB-PID-05" } }, { kind: "procedure", ref: { ids: ["PRC-1", "AST-9"] } }, { kind: "safety", ref: { ids: ["AST-9"] } }] };
  const u = packUrls(b, "AST-85704");
  for (const x of ["/api/boards/BRD-7", "/api/boards/BRD-7/comments", "/api/me", "/api/executions", "/api/me/notifications",
    "/api/assets/AST-85704/context?level=technician", "/api/assets/AST-85704/specs?level=technician", "/api/assets/AST-85704/model?level=technician",
    "/api/objects/WO-1?level=technician", "/api/objects/WO%202?level=technician", "/api/plant/sheets/RB-PID-05?level=technician", "/api/assets/AST-9/context?level=technician"]) assert.ok(u.includes(x), x);
  assert.equal(new Set(u).size, u.length);
});

test("D6 (G16): offline, a step tick and a field note queue as their maker; any other write is refused; only my queue shows", async () => {
  const { createOfflineApi, OFFLINE_WRITE, withQueued } = await import("../web/offline.js");
  let who = { id: "P-028", signedIn: null };
  const off = createOfflineApi({ fetch: async () => { throw new TypeError("offline"); }, caches: fakeCaches(), store: fakeStore(), who: () => who });
  assert.deepEqual(await off.api("/api/actions/complete_step", { method: "POST", body: { params: { executionId: "EXE-1", step: 2, value: "0.5" } } }), { status: "queued" });
  assert.deepEqual(await off.api("/api/actions/add_knowledge_note", { method: "POST", body: { params: { text: "sleeve oval" } } }), { status: "queued" });
  await assert.rejects(off.api("/api/actions/raise_issue", { method: "POST", body: { params: { title: "x" } } }), { message: OFFLINE_WRITE });
  await assert.rejects(off.api("/api/boards/BRD-1/comments", { method: "POST", body: { text: "x" } }), { message: OFFLINE_WRITE });
  assert.equal(off.state().queued, 2);
  const ex = { id: "EXE-1", steps: [{ step: 1, state: "done" }, { step: 2, state: "todo" }, { step: 3, state: "todo" }] };
  assert.deepEqual(withQueued(ex, off.queued()).steps.map((s) => s.state), ["done", "queued", "todo"]);
  off.workOffline(true);                                                    // working offline, nothing replays
  assert.deepEqual([await off.sync(), off.state().queued, off.state().offline], [{ synced: 0, refused: [] }, 2, true]);
  who = { id: "P-029", signedIn: null };
  assert.equal(off.state().queued, 0);
  assert.deepEqual(off.queued(), []);
  assert.equal(withQueued(ex, off.queued()), ex);
});

test("D6 (G16): on reconnect the queue replays in order through the actions, as its maker; a refusal is kept and shown, not dropped", async () => {
  const { createOfflineApi } = await import("../web/offline.js");
  const o = sys.ont, wo = act(sys, "P-009", "create_work_order", { assetId: "AST-85704", title: "D6 rings" }).decision.objects[0];
  const started = act(sys, "P-028", "start_execution", { workOrderId: wo, personId: "P-028" });
  assert.equal(started.status, "done", started.reason);
  const ex = o.list("Execution", (e) => e.workOrderId === wo)[0];
  let up = false, who = { id: "P-028", signedIn: null };
  const fetchF = (path, init) => (up ? fetch(base + path, init) : Promise.reject(new TypeError("offline")));
  const off = createOfflineApi({ fetch: fetchF, caches: fakeCaches(), store: fakeStore(), who: () => who });
  assert.deepEqual(await off.sync(), { synced: 0, refused: [] });          // an empty sync leaves the next one free
  await off.api("/api/actions/add_knowledge_note", { method: "POST", body: { params: { text: "ZEBRA-D6 sleeve oval, measure at three points", assetId: "AST-85704", executionId: ex.id } } });
  await off.api("/api/actions/complete_step", { method: "POST", body: { params: { executionId: ex.id, step: ex.steps[0].step + 5 } } }); // not the next step: refused
  // P-029 queues too, on this browser: P-028's sync never sends it
  who = { id: "P-029", signedIn: null };
  await off.api("/api/actions/add_knowledge_note", { method: "POST", body: { params: { text: "ZEBRA-D6-OTHER" } } });
  who = { id: "P-028", signedIn: null }; up = true;
  const r = await off.sync();
  assert.deepEqual([r.synced, r.refused.length], [1, 1]);
  const note = o.list("KnowledgeNote", (n) => n.text.startsWith("ZEBRA-D6 "))[0];
  assert.equal(note.authorId, "P-028");                                    // made as its maker
  assert.ok(!o.list("KnowledgeNote", (n) => n.text === "ZEBRA-D6-OTHER").length);
  assert.match(r.refused[0].reason, /the next step is/);
  assert.equal(off.state().queued, 0);
  assert.deepEqual(off.state().refused.map((x) => [x.action, x.reason]), [["complete_step", r.refused[0].reason]]);
  off.dismiss(0);
  assert.equal(off.state().refused.length, 0);
  who = { id: "P-029", signedIn: null };
  assert.equal(off.state().queued, 1);                                     // still waiting for its maker
});

test("D6 (G16): the service worker keeps the app's files and never answers /api/, /mcp or the event stream", async () => {
  const code = src("web/sw.js"), handlers = {}, store = new Map();
  const self = { location: { origin: "http://h" }, addEventListener: (k, f) => (handlers[k] = f), skipWaiting: () => {}, clients: { claim: async () => {} } };
  let up = true;
  const sandbox = { self, URL, Response, caches: { open: async () => ({ put: async (r, res) => store.set(r.url, res), addAll: async () => {} }), match: async (r) => store.get(typeof r === "string" ? `http://h${r}` : r.url) },
    fetch: async () => { if (!up) throw new TypeError("offline"); return new Response("ok", { status: 200 }); } };
  vm.runInNewContext(code, sandbox);
  const ev = (url, method = "GET", mode = "cors") => { const e = { request: { url, method, mode }, responded: null, respondWith: (p) => (e.responded = p) }; handlers.fetch(e); return e; };
  for (const u of ["http://h/api/boards/BRD-1", "http://h/api/events?as=P-028", "http://h/mcp"]) assert.equal(ev(u).responded, null, u);
  assert.equal(ev("http://h/app.js", "POST").responded, null);
  assert.equal(ev("http://other/app.js").responded, null);
  assert.equal(await (await ev("http://h/app.js").responded).text(), "ok");
  await new Promise((r) => setTimeout(r, 5));
  up = false;
  assert.equal(await (await ev("http://h/app.js").responded).text(), "ok"); // from its cache
  assert.ok(![...store.keys()].some((k) => k.includes("/api/")));
  assert.match(code, /const SHELL = "wwos-shell-v10"/);
});

test("D6 (G16): the app uses the offline api, registers the worker, shows the badge, and the board takes a pack", () => {
  const app = src("web/app.js"), board = src("web/board.js"), html = src("web/index.html");
  assert.match(app, /const off = createOfflineApi\(\{/);
  assert.match(app, /const api = off\.api;/);
  assert.match(app, /navigator\.serviceWorker\?\.register\("\/sw\.js"\)/);
  assert.match(app, /addEventListener\("online", /);
  assert.match(html, /<button[^>]*id="netbadge"[^>]*hidden/);
  assert.match(board, /data-b="offline">Take offline<\/button>/);
  assert.match(board, /offline\?\.take\(b, chipSubject\(b\)\)/);
  assert.match(board, /withQueued\(ex0, offline\?\.queued\(\) \|\| \[\]\)/);
  assert.match(board, /\/api\/actions\/add_knowledge_note/);
  // the bell panel holds Work offline, Drop offline pack and what didn't sync
  assert.match(app, /id="workoff"/);
  assert.match(app, /data-drop/);
  assert.match(app, /Not synced/);
});

// ---- review round 1 (Phase D) ----
test("D review 1, I-1: no Claude path reads a mention's words: the KG tools never return a Notification, nor does nobody see an audience", async () => {
  const { createSystem } = await import("../src/system.mjs");
  const { createKgTools } = await import("../src/kg/tools.mjs");
  const { createMemoryBackend } = await import("@novatek/core/kg/backend-memory.mjs");
  const s = createSystem({ seed: 7 }), o = s.ont;
  const as = (id) => ({ kind: "person", id, clearance: o.get(id).clearance });
  const act = (who, action, params) => s.actions.invoke({ action, params, actor: as(who) });
  const b = act("P-008", "create_board", { originId: "AST-85704" }).decision.objects[0];
  const nid = act("P-008", "comment_on_board", { boardId: b, text: "SECRETWORD-ZZ pump note", mentions: ["P-028"] }).decision.objects[1];
  assert.equal(o.get(nid).type, "Notification");
  const get = createKgTools({ backend: createMemoryBackend(s), ont: o, tel: s.tel, crosswalk: {} }).find((x) => x.name === "get");
  for (const v of [as("P-001"), { id: null, clearance: "manager" }, as("P-028")]) assert.doesNotMatch(JSON.stringify(await get.run({ id: nid }, v)), /SECRETWORD/);
  assert.ok(!o.view({ id: null, clearance: "manager" }).get(nid), "nobody is in no audience");
  assert.ok(o.view(as("P-001")).get(nid), "a manager still sees it in the app");
});

test("D review 2: a record with an empty audience still counts at the manager's level; the refused-card regex reads 'needs <level>'", async () => {
  const { createSystem } = await import("../src/system.mjs");
  const { neededLevel } = await import("../src/boards.mjs");
  const { readFileSync } = await import("node:fs");
  const s = createSystem({ seed: 7 });
  s.ont.upsert({ id: "DRF-EMPTY", type: "Draft", title: "x", audience: [] });
  assert.equal(neededLevel(s.ont, "DRF-EMPTY"), "manager");
  assert.match(readFileSync(new URL("../src/boards.mjs", import.meta.url), "utf8"), /needs \\w\+; this board is/);
});

test("Phase F re-run: a 3D proposal naming the asset with its parts lights them on its figure; the asset alone shows its own 3D position", async () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  let b = o.get(act(s, "P-028", "create_board", { originId: "AST-85704" }).decision.objects[0]);
  // the pre-fill already shows the pump in 3D, and a card already there isn't added twice: take it off first
  act(s, "P-028", "update_board", { boardId: b.id, version: b.version, op: { op: "delete_card", id: b.cards.find((c) => c.kind === "model3d").id } });
  b = o.get(b.id);
  const r = await agentOf(s, scripted([put([{ kind: "model3d", ids: ["AST-85704", "PRT-HLP-B-13"] }, { kind: "model3d", ids: ["AST-85704"] }]), said("The wear ring [PRT-HLP-B-13].")])).ask(as(s, "P-028"), b.id, "show me the wear ring in 3D");
  const now = o.get(b.id), turn = now.cards.find((c) => c.id === r.chatId).opts.turns.at(-1);
  const made = now.cards.filter((c) => r.made.includes(c.id));
  const fig = made.find((c) => c.kind === "figure"), m3 = made.find((c) => c.kind === "model3d");
  assert.deepEqual([fig?.ref.ids, fig?.opts.parts], [["AST-85704"], ["PRT-HLP-B-13"]]);
  assert.deepEqual(m3?.ref.ids, [o.get("AST-85704").positionId]);
  assert.deepEqual(turn.refused ?? [], []);
});

// Live run 2026-11-21 (D1): "@agent show HLP-B and its wear ring in 3D" claimed a 3D card while made was []
test("Live run D1: a 3D proposal naming the position with its asset's part lights it on the asset's figure", async () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const b = o.get(act(s, "P-028", "create_board", { originId: "AST-85704" }).decision.objects[0]);
  const r = await agentOf(s, scripted([put([{ kind: "model3d", ids: ["POS-HLP-B", "PRT-HLP-B-13"] }]), said("HLP-B with its wear ring [PRT-HLP-B-13].")])).ask(as(s, "P-028"), b.id, "show HLP-B and its wear ring in 3D");
  const now = o.get(b.id), turn = now.cards.find((c) => c.id === r.chatId).opts.turns.at(-1);
  const fig = now.cards.filter((c) => r.made.includes(c.id)).find((c) => c.kind === "figure");
  assert.deepEqual([fig?.ref.ids, fig?.opts.parts], [["AST-85704"], ["PRT-HLP-B-13"]]);
  assert.deepEqual(turn.refused ?? [], []);
});

test("Live run D1: a turn never claims a card it didn't make; what wasn't placed is said under the reply", async () => {
  const { chatHtml } = await import("../web/board.js");
  const s = createSystem({ seed: 7 }), o = s.ont, turnOf = async (b, replies) => {
    const r = await agentOf(s, scripted(replies)).ask(as(s, "P-028"), b, "show HLP-B in 3D");
    return { r, turn: o.get(b).cards.find((c) => c.id === r.chatId).opts.turns.at(-1) };
  };
  const html = (turn) => chatHtml({ opts: { turns: [turn] } }, { esc: (x) => String(x), nameOf: (x) => x, cards: [], archived: [] });
  const board = () => act(s, "P-028", "create_board", { originId: "AST-85704" }).decision.objects[0];
  const claim = "I put a 3D card on the board showing HLP-B [POS-HLP-B].";
  // refused: a part beside a position of another asset
  let { r, turn } = await turnOf(board(), [put([{ kind: "model3d", ids: ["POS-HLP-A", "PRT-HLP-B-13"] }]), said(claim)]);
  assert.deepEqual(r.made, []);
  assert.equal(turn.refused?.length, 1);
  assert.match(html(turn), /Not put on the board: 3D/);
  // already there: the pre-filled 3D of the pump's position, so nothing new is made, and the reply says so
  ({ r, turn } = await turnOf(board(), [put([{ kind: "model3d", ids: ["AST-85704"] }]), said(claim)]));
  assert.deepEqual(r.made, []);
  assert.deepEqual(turn.refused, [{ kind: "model3d", why: "it is already on the board" }]);
  // nothing proposed at all, yet the reply claims a card
  ({ r, turn } = await turnOf(board(), [said(claim)]));
  assert.deepEqual(r.made, []);
  assert.equal(turn.refused?.length, 1);
  assert.match(html(turn), /Not put on the board: card \(no card was proposed\)/);
  // other wordings of the same claim (live re-check 2026-11-21: "added … to the board" slipped past)
  for (const c of ["I've added a figure of HLP-B to the board [POS-HLP-B].", "Placed a 3D view onto your board [POS-HLP-B].", "Added the wear ring to this board [POS-HLP-B]."]) {
    ({ turn } = await turnOf(board(), [said(c)]));
    assert.equal(turn.refused?.length, 1, c);
  }
  // a card from an earlier turn mentioned in passing is not a claim about this one (review 2026-11-21)
  for (const c of ["As the trend I added to the board earlier shows, it rose [POS-HLP-B].", "The 3D view I already put on the board shows it [POS-HLP-B]."]) {
    ({ turn } = await turnOf(board(), [said(c)]));
    assert.equal(turn.refused, undefined, c);
  }
  // a plain answer that claims nothing gets no footer
  ({ turn } = await turnOf(board(), [said("HLP-B runs at 52 Hz [POS-HLP-B].")]));
  assert.equal(turn.refused, undefined);
});

test("board preface: a figure card says which parts it lights, so the agent knows what it already put there (live D1, 2026-11-21)", async () => {
  const { boardPreface } = await import("../src/board-agent.mjs");
  const s = createSystem({ seed: 7 });
  const id = s.actions.invoke({ action: "create_board", params: { originId: "AST-85704" }, actor: { kind: "person", id: "P-028", clearance: "technician", role: "millwright" } }).decision.objects[0];
  const b = s.ont.get(id);
  s.ont.upsert({ ...b, cards: [...b.cards, { id: "c99", kind: "figure", ref: { ids: ["AST-85704"] }, opts: { parts: ["PRT-HLP-B-13"] }, x: 0, y: 0, w: 1, h: 1 }] });
  assert.match(boardPreface(s.ont, s.ont.get(id)), /c99 figure: AST-85704, parts lit: PRT-HLP-B-13/);
});
