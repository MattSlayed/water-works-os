// Plan 2026-11-20 Phase D (G13-G16): mentions, 3D, navigation and offline, test-first. Browser-only behaviour is tested
// through the pure helpers it uses, and its wiring by source checks, as in earlier phases.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createServer } from "../src/server.mjs";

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
