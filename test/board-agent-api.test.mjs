// The board agent's routes (Industrial Canvas plan, phase 4, Task 4.7, rulings 2, 5-8, 19-21, 30; spec §6.7).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { snapshotOf } from "../src/state.mjs";
import { MODEL } from "@novatek/core/llm.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

// stateless: on the person's text it puts a doc on the board; after the tool result it answers
const fakeClaude = { beta: { messages: { create: async (req) => typeof req.messages.at(-1).content === "string"
  ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "p1", name: "put_on_board", input: { cards: [{ kind: "doc", text: "ZEBRA-DOC check DE [SEN-HLP-B-vib_de]" }] } }] }
  : { stop_reason: "end_turn", content: [{ type: "text", text: "ZEBRA-ANS check DE [SEN-HLP-B-vib_de]" }] } } } };

let srv, base, sys, srv2, base2, sys2;
const listen = async (s) => { await new Promise((r) => s.listen(0, r)); return `http://127.0.0.1:${s.address().port}`; };
before(async () => {
  sys = createSystem({ seed: 7 }); srv = createServer(sys); base = await listen(srv);
  sys2 = createSystem({ seed: 7 }); srv2 = createServer(sys2, { siteAgentClient: fakeClaude }); base2 = await listen(srv2);
});
after(() => { srv.close(); srv2.close(); });

const caller = (at) => async (path, { as = "P-001", method = "GET", body } = {}) => {
  const res = await fetch(at() + path, { method, headers: { "content-type": "application/json", ...(as ? { "x-acting-user": as } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};
const call = caller(() => base), call2 = caller(() => base2);
const post = (p, body, as = "P-001") => call(p, { method: "POST", body, as });
const post2 = (p, body, as = "P-001") => call2(p, { method: "POST", body, as });

test("Claude off: a turn lands in a chat card end to end and counts one; a chart request adds a trend; refusals map to 400, 404 and 409", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const r = await post(`/api/boards/${b.id}/ask`, { question: "What should we check first?" }, "P-028");
  const chat = r.json.cards.find((c) => c.id === r.json.chatId);
  assert.deepEqual([r.status, chat.kind, chat.opts.turns[0].model, chat.opts.turns[0].level, r.json.made, r.json.asksLeft], [200, "chat", null, "technician", [], 29]);
  const t = (await post(`/api/boards/${b.id}/ask`, { question: "Chart the turbidity over the last week", chatId: r.json.chatId }, "P-028")).json;
  assert.deepEqual([t.chatId, t.cards.find((c) => c.id === t.made[0]).ref, t.asksLeft], [r.json.chatId, { ids: ["SEN-RAW-turb"], window: "7d" }, 28]);
  assert.deepEqual((await call(`/api/boards/${b.id}/ask`, { as: "P-028" })).json, { left: 28, limit: 30, llm: false });
  const s = (await post("/api/boards", { originId: "AST-50676" }, "P-008")).json;
  const hidden = await post(`/api/boards/${s.id}/ask`, { question: "x" }, "P-028");
  assert.deepEqual([hidden.status, hidden.json.error, (await call(`/api/boards/${s.id}/ask`, { as: "P-028" })).status], [404, "This board was deleted, or you can no longer see it.", 404]);
  assert.equal((await post(`/api/boards/${s.id}/conclusion-draft`, {}, "P-028")).status, 404);
  for (const q of ["", "x".repeat(501), 42]) {
    const bad = await post(`/api/boards/${b.id}/ask`, { question: q }, "P-028");
    assert.deepEqual([bad.status, bad.json.error], [400, "a question is 1 to 500 characters"]);
  }
  const notChat = await post(`/api/boards/${b.id}/ask`, { question: "x", chatId: "c1" }, "P-028");
  assert.deepEqual([notChat.status, notChat.json.error], [400, "no chat c1 on this board"]);
  assert.equal((await call(`/api/boards/${b.id}/ask`, { as: "P-028" })).json.left, 28, "refusals don't count");
  await post(`/api/boards/${b.id}/close`, { conclusion: "done" }, "P-028");
  const closed = await post(`/api/boards/${b.id}/ask`, { question: "x" }, "P-028");
  assert.deepEqual([closed.status, closed.json.error], [409, `${b.id} is closed; reopen it to edit`]);
  assert.equal((await post(`/api/boards/${b.id}/conclusion-draft`, {}, "P-028")).status, 409);
});
test("a chatId that isn't a card id is ignored: the turn goes to the newest chat", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-005")).json;
  const r = (await post(`/api/boards/${b.id}/ask`, { question: "first" }, "P-005")).json;
  const t = (await post(`/api/boards/${b.id}/ask`, { question: "second", chatId: { $ne: 1 } }, "P-005")).json;
  assert.equal(t.chatId, r.chatId);
  assert.deepEqual(t.cards.find((c) => c.id === r.chatId).opts.turns.map((x) => x.question), ["first", "second"]);
});
test("@agent in a comment is a turn in the board's chat; past the cap the comment stands and says why", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-029")).json;
  const plain = (await post(`/api/boards/${b.id}/comments`, { text: "mail me at x@agentry.co" }, "P-029")).json;
  assert.ok(!("answer" in plain) && !("askError" in plain));
  const c = (await post(`/api/boards/${b.id}/comments`, { text: "@agent is the DE bearing the cause?" }, "P-029")).json;
  const turn = (await call(`/api/boards/${b.id}`, { as: "P-029" })).json.cards.find((x) => x.id === c.answer.chatId).opts.turns[0];
  assert.deepEqual([turn.question, turn.commentId, c.answer.made], ["is the DE bearing the cause?", c.id, []]);
  for (let i = 1; i < 30; i++) await post(`/api/boards/${b.id}/ask`, { question: `q${i}` }, "P-029");
  const over = await post(`/api/boards/${b.id}/comments`, { text: "and now @agent?" }, "P-029");
  assert.deepEqual([over.status, over.json.text, over.json.askError], [200, "and now @agent?", "You have asked the agent 30 times on boards today; you can ask again tomorrow."]);
  const r = await post(`/api/boards/${b.id}/ask`, { question: "one more" }, "P-029");
  assert.deepEqual([r.status, r.json.error], [429, over.json.askError]);
  assert.equal((await post(`/api/boards/${b.id}/conclusion-draft`, {}, "P-029")).status, 429);
  await post("/api/clock/tick", { minutes: 1440 }, "P-001");
  assert.equal((await post(`/api/boards/${b.id}/ask`, { question: "a plant day later" }, "P-029")).status, 429, "the plant clock doesn't reset the cap");
  assert.equal((await call(`/api/boards/${b.id}/ask`, { as: "P-001" })).json.left, 30, "another person starts fresh"); // P-001 has not asked yet
});
test("deleting an @agent comment takes its turn out of the chat and the doc it made off the board; other turns stay", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-030")).json;
  const first = (await post(`/api/boards/${b.id}/ask`, { question: "ZEBRA-KEEP what next?" }, "P-030")).json;
  const c = (await post(`/api/boards/${b.id}/comments`, { text: "@agent write a report ZEBRA-CMT" }, "P-030")).json;
  const doc = c.answer.made[0];
  let board = (await call(`/api/boards/${b.id}`, { as: "P-030" })).json;
  assert.deepEqual([c.answer.chatId, board.cards.find((x) => x.id === doc).opts.commentId], [first.chatId, c.id]);
  await post(`/api/boards/${b.id}/ops`, { op: "archive_card", id: doc, version: board.version }, "P-030"); // an archived doc is cleaned too
  assert.ok(JSON.stringify(snapshotOf(sys)).includes("ZEBRA-CMT"));
  assert.equal((await post(`/api/boards/${b.id}/comments/${c.id}/delete`, {}, "P-030")).status, 200);
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes("ZEBRA-CMT"), "the comment's words are nowhere");
  board = (await call(`/api/boards/${b.id}`, { as: "P-030" })).json;
  assert.deepEqual(board.cards.find((x) => x.id === first.chatId).opts.turns.map((t) => t.question), ["ZEBRA-KEEP what next?"]);
  assert.ok(!board.archived.some((a) => a.item.id === doc), "the doc it made goes too: its text may echo the comment");
  assert.equal(board.version, 5, "one more version, so open tabs refetch");
});
test("a conclusion draft stores nothing and counts one ask", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-001")).json;
  await post(`/api/boards/${b.id}/ops`, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-DRAFT" } }, version: 1 }, "P-001");
  const d = (await post(`/api/boards/${b.id}/conclusion-draft`, {}, "P-001")).json;
  assert.match(d.text, /ZEBRA-DRAFT/); assert.equal(d.model, null); assert.equal(d.asksLeft, 29);
  assert.equal((await call(`/api/boards/${b.id}`)).json.version, 2);
});
test("with Claude: the turn and its doc carry the model; a deleted board leaves nothing of its turns anywhere", async () => {
  assert.equal((await call2(`/api/boards/${(await post2("/api/boards", {}, "P-028")).json.id}/ask`, { as: "P-028" })).json.llm, true);
  const b = (await post2("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const r = (await post2(`/api/boards/${b.id}/ask`, { question: "ZEBRA-Q what next?" }, "P-028")).json;
  const doc = r.cards.find((c) => c.id === r.made[0]);
  assert.deepEqual([r.cards.find((c) => c.id === r.chatId).opts.turns[0].model, doc.kind, doc.opts.agent.model, doc.opts.agent.from], [MODEL, "answer", MODEL, ["SEN-HLP-B-vib_de"]]);
  assert.ok((await call2("/api/boards?about=SEN-HLP-B-vib_de", { as: "P-028" })).json.some((x) => x.id === b.id));
  await post2(`/api/boards/${b.id}/delete`, {}, "P-028");
  const snap = JSON.stringify(snapshotOf(sys2));
  for (const s of ["ZEBRA-Q", "ZEBRA-ANS", "ZEBRA-DOC"]) assert.ok(!snap.includes(s), s);
  assert.ok(!(await call2("/api/boards?about=SEN-HLP-B-vib_de", { as: "P-028" })).json.some((x) => x.id === b.id));
});
test("an assessment reads as nobody at the board's level: a record private to the asker is no subject", async () => {
  const iss = sys.actions.invoke({ action: "raise_issue", params: { title: "ZEBRA-PRIV", assetId: "AST-85704", audience: ["P-008"] }, actor: { kind: "person", id: "P-008", clearance: "supervisor" } }).decision.objects[0];
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-008")).json;
  const r = await post(`/api/boards/${b.id}/assess`, { kind: "failure_risk", subjectId: iss }, "P-008");
  assert.deepEqual([r.status, r.json.error], [404, `no object ${iss}`]);
  assert.equal((await post(`/api/boards/${b.id}/assess`, { kind: "failure_risk", subjectId: "AST-85704" }, "P-008")).status, 200);
});
test("a raise through /api/actions tells the room", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-008")).json;
  await post(`/api/boards/${b.id}/presence`, {}, "P-028");
  await post(`/api/boards/${b.id}/presence`, {}, "P-008");
  const ctl = new AbortController(), res = await fetch(`${base}/api/events?as=P-008`, { signal: ctl.signal });
  const reader = res.body.getReader(), dec = new TextDecoder();
  let text = "";
  const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); } } catch {} })();
  await new Promise((r) => setTimeout(r, 50));
  const r = await post("/api/actions/update_board", { params: { boardId: b.id, version: 1, op: { op: "set_level", level: "supervisor" } } }, "P-008");
  assert.equal(r.status, 200);
  await new Promise((r) => setTimeout(r, 100));
  ctl.abort();
  await pump;
  const events = text.split("\n\n").filter((x) => x.startsWith("data: ")).map((x) => JSON.parse(x.slice(6)));
  const told = events.filter((e) => e.kind === "board.presence" && e.boardId === b.id);
  assert.deepEqual(told.at(-1)?.people, [{ id: "P-008", name: "Werner Jacobs" }]);
});
