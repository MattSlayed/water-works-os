// Board comments, mention autocomplete, my notifications, presence and the boardroom over HTTP and SSE (Industrial Canvas
// phase 3, Task 3.5): every route 404s for a board the viewer can't see, and board events reach only those who can.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { TTL } from "@novatek/core/presence.mjs";

let srv, base, sys, t = 0;
before(async () => {
  sys = createSystem({ seed: 7 });
  srv = createServer(sys, { now: () => t }); // presence on a test clock: expiry without sleeps
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

const call = async (path, { as = "P-001", method = "GET", body } = {}) => {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(as ? { "x-acting-user": as } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};
const post = (p, body, as = "P-001") => call(p, { method: "POST", body, as });

test("comments over HTTP; a technician gets 404 on a supervisor board's comments", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const c = (await post(`/api/boards/${b.id}/comments`, { text: "check DE", cardId: "c1", mentions: ["P-029"] }, "P-028")).json;
  assert.deepEqual([c.text, c.cardId], ["check DE", "c1"]);
  assert.equal((await call(`/api/boards/${b.id}/comments`, { as: "P-029" })).json[0].authorName, "Nomsa Dlamini");
  assert.deepEqual((await post(`/api/boards/${b.id}/comments/${c.id}/archive`, {}, "P-029")).json, { archived: c.id });
  assert.equal((await post(`/api/boards/${b.id}/comments/${c.id}/archive`, {}, "P-029")).status, 409);
  const del = await post(`/api/boards/${b.id}/comments/${c.id}/delete`, {}, "P-029");
  assert.deepEqual([del.status, del.json.error], [403, "only the comment's author or a supervisor deletes a comment"]);
  assert.deepEqual((await post(`/api/boards/${b.id}/comments/${c.id}/delete`, {}, "P-028")).json, { deleted: c.id });
  assert.equal((await post(`/api/boards/${b.id}/comments/${c.id}/delete`, {}, "P-028")).status, 404);
  assert.equal((await post(`/api/boards/${b.id}/comments`, { text: "" }, "P-028")).status, 400);
  await post(`/api/boards/${b.id}/close`, { conclusion: "done" }, "P-028");
  assert.equal((await post(`/api/boards/${b.id}/comments`, { text: "late" }, "P-028")).status, 409);
  const s = (await post("/api/boards", { originId: "AST-50676" }, "P-008")).json;
  await post(`/api/boards/${s.id}/comments`, { text: "ZEBRA-SUP" }, "P-008");
  for (const p of [`/api/boards/${s.id}/comments`, `/api/boards/${s.id}/people`, `/api/boards/${s.id}/presence`]) assert.equal((await call(p, { as: "P-028" })).status, 404, p);
  for (const p of [`/api/boards/${s.id}/comments`, `/api/boards/${s.id}/presence`, `/api/boards/${s.id}/present`, `/api/boards/${s.id}/view`]) assert.equal((await post(p, { text: "x", on: true, cx: 0, cy: 0, k: 1 }, "P-028")).status, 404, p);
  for (const p of ["/api/objects?type=BoardComment", "/api/objects?q=ZEBRA-SUP"]) assert.ok(!JSON.stringify((await call(p, { as: "P-028" })).json).includes("ZEBRA-SUP"), p);
});
test("mention autocomplete offers only people at or above the board's level", async () => {
  const s = (await post("/api/boards", { originId: "AST-50676" }, "P-008")).json, t = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const ppl = (await call(`/api/boards/${s.id}/people?q=`, { as: "P-008" })).json;
  assert.ok(ppl.length && ppl.length <= 8 && ppl.every((p) => ["supervisor", "engineer", "manager"].includes(p.clearance)));
  assert.deepEqual(ppl.map((p) => p.name), ppl.map((p) => p.name).sort((a, b) => a.localeCompare(b)));
  assert.deepEqual((await call(`/api/boards/${s.id}/people?q=nomsa`, { as: "P-008" })).json, []);
  assert.equal((await call(`/api/boards/${t.id}/people?q=nomsa`)).json[0].id, "P-028");
  assert.equal((await call(`/api/boards/${t.id}/people?q=p-028`)).json[0].id, "P-028");
  const r = await post("/api/actions/comment_on_board", { params: { boardId: s.id, text: "x", mentions: ["P-028"] } }, "P-008");
  assert.equal(r.status, 400); assert.match(r.json.error, /can't see this board; it is supervisor/);
});
test("my notifications: mentions to me, newest first, with the comment text and ids (Phase D); a raise takes them away", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-001")).json;
  await post(`/api/boards/${b.id}/comments`, { text: "ZEBRA-NTF", mentions: ["P-028"] }, "P-001");
  const n = (await call("/api/me/notifications", { as: "P-028" })).json;
  assert.deepEqual([n[0].aboutId, n[0].aboutType, n[0].message], [b.id, "Board", 'Precious Sithole mentioned you on the board "HLP-B": "ZEBRA-NTF"']);
  assert.deepEqual(Object.keys(n[0]).sort(), ["aboutId", "aboutType", "at", "cardId", "commentId", "id", "message"]);
  assert.ok(n.length <= 50);
  assert.ok(!(await call("/api/me/notifications", { as: "P-029" })).json.some((x) => x.aboutId === b.id));
  await post(`/api/boards/${b.id}/ops`, { op: "set_level", level: "supervisor", version: 1 }, "P-001");
  assert.ok(!(await call("/api/me/notifications", { as: "P-028" })).json.some((x) => x.aboutId === b.id));
  assert.ok(!JSON.stringify((await call("/api/me/notifications", { as: "P-028" })).json).includes("ZEBRA-NTF"));
});
test("presence: a heartbeat lists who is here; a raise drops those below at once; expiry and leave remove", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-008")).json;
  await post(`/api/boards/${b.id}/presence`, {}, "P-028");
  assert.deepEqual((await post(`/api/boards/${b.id}/presence`, {}, "P-008")).json.people.map((p) => p.id), ["P-028", "P-008"]);
  await post(`/api/boards/${b.id}/ops`, { op: "set_level", level: "supervisor", version: 1 }, "P-008");
  assert.deepEqual((await call(`/api/boards/${b.id}/presence`, { as: "P-008" })).json, { people: [{ id: "P-008", name: "Werner Jacobs" }], presenter: null });
  await post(`/api/boards/${b.id}/presence`, {}, "P-001");
  t += TTL + 1;
  await post(`/api/boards/${b.id}/presence`, {}, "P-008");
  assert.deepEqual((await call(`/api/boards/${b.id}/presence`, { as: "P-008" })).json.people.map((p) => p.id), ["P-008"]);
  assert.deepEqual((await post(`/api/boards/${b.id}/presence`, { leave: true }, "P-008")).json.people, []);
});
test("boardroom: one presenter, and only they send a view", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-001")).json;
  assert.deepEqual((await post(`/api/boards/${b.id}/present`, { on: true }, "P-001")).json, { presenter: "P-001" });
  const busy = await post(`/api/boards/${b.id}/present`, { on: true }, "P-008");
  assert.deepEqual([busy.status, busy.json.error], [409, "Precious Sithole is presenting this board"]);
  const not = await post(`/api/boards/${b.id}/view`, { cx: 0, cy: 0, k: 1 }, "P-008");
  assert.deepEqual([not.status, not.json.error], [403, "you are not presenting this board"]);
  assert.equal((await post(`/api/boards/${b.id}/present`, { on: false }, "P-008")).status, 403);
  assert.equal((await post(`/api/boards/${b.id}/view`, { cx: "a", cy: 0, k: 1 }, "P-001")).status, 400);
  assert.equal((await post(`/api/boards/${b.id}/view`, { cx: 0, cy: 0, k: 1, sel: "POS-HLP-B" }, "P-001")).status, 400);
  assert.deepEqual((await post(`/api/boards/${b.id}/view`, { cx: 0, cy: 0, k: 1 }, "P-001")).json, { ok: true });
  assert.equal((await call(`/api/boards/${b.id}/presence`, { as: "P-008" })).json.presenter, "P-001");
  assert.deepEqual((await post(`/api/boards/${b.id}/present`, { on: false }, "P-001")).json, { presenter: null });
  assert.equal((await post(`/api/boards/${b.id}/present`, { on: true }, "P-008")).json.presenter, "P-008");
  await post(`/api/boards/${b.id}/delete`, {}, "P-001");
  assert.equal((await call(`/api/boards/${b.id}/presence`, { as: "P-008" })).status, 404);
});
test("SSE: a technician hears a technician board's comment, presence and view, never a supervisor board's", async () => {
  const s = (await post("/api/boards", { originId: "AST-50676" }, "P-008")).json, tb = (await post("/api/boards", { originId: "AST-85704" }, "P-001")).json;
  assert.deepEqual([s.minClearance, tb.minClearance], ["supervisor", "technician"]);
  const ctl = new AbortController(), res = await fetch(`${base}/api/events?as=P-028`, { signal: ctl.signal });
  const reader = res.body.getReader(), dec = new TextDecoder();
  let text = "";
  const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); } } catch {} })();
  await new Promise((r) => setTimeout(r, 50));
  await post(`/api/boards/${s.id}/comments`, { text: "ZEBRA-SSE-S" }, "P-008");
  await post(`/api/boards/${s.id}/presence`, {}, "P-008");
  await post(`/api/boards/${s.id}/present`, { on: true }, "P-008");
  await post(`/api/boards/${s.id}/view`, { cx: 1, cy: 1, k: 1, sel: ["AST-50676"] }, "P-008");
  await post(`/api/boards/${tb.id}/comments`, { text: "tech" }, "P-001");
  await post(`/api/boards/${tb.id}/presence`, {}, "P-001");
  await post(`/api/boards/${tb.id}/present`, { on: true }, "P-001");
  await post(`/api/boards/${tb.id}/view`, { cx: 10, cy: 10, k: 3, sel: ["POS-HLP-B", "AST-50676"], card: "c99" }, "P-001");
  await new Promise((r) => setTimeout(r, 100));
  ctl.abort();
  await pump;
  const events = text.split("\n\n").filter((x) => x.startsWith("data: ")).map((x) => JSON.parse(x.slice(6)));
  assert.ok(events.some((e) => e.kind === "board.presence" && e.boardId === tb.id && e.presenter === "P-001"));
  assert.ok(events.some((e) => e.kind === "ontology.upsert" && e.type === "BoardComment" && e.boardId === tb.id));
  const view = events.find((e) => e.kind === "board.view" && e.boardId === tb.id);
  assert.deepEqual([view.by, view.cx, view.cy, view.k, view.sel, view.card], ["P-001", 10, 10, 2, ["POS-HLP-B"], null]);
  assert.ok(!text.includes(s.id) && !text.includes("ZEBRA-SSE-S") && !text.includes("AST-50676"), "nothing of the supervisor board does");
});
