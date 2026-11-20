// A quote follows what it quotes (Industrial Canvas plan, phase 4, rulings 15 and 29; spec §6.4, §6.9): chat turns and
// answer cards on one board that cite another board, its comments or its notes go when that is raised above them or
// deleted, and so do stored Answers that cite a deleted note.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "../src/kg/backend-memory.mjs";
import { createSiteAgent } from "../src/site-agent.mjs";
import { snapshotOf } from "../src/state.mjs";
import { createBoardAgent, boardPreface } from "../src/board-agent.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const said = (text) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const put = (cards) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "p1", name: "put_on_board", input: { cards } }] });
const scripted = (replies, calls = []) => ({ beta: { messages: { create: async (req) => { calls.push(structuredClone(req)); return replies[calls.length - 1]; } } } });
// a fresh works per test, so no other test's closed board joins the memory lines
function works() {
  const sys = createSystem({ seed: 7 }), { ont } = sys;
  const as = (id) => ({ kind: "person", id, clearance: ont.get(id).clearance });
  const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(who) });
  const board = (who, originId, title) => ont.get(act("create_board", { originId, ...(title ? { title } : {}) }, who).decision.objects[0]);
  const upd = (b, op, who) => act("update_board", { boardId: b.id, version: ont.get(b.id).version, op }, who);
  const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel: sys.tel, crosswalk: {} });
  const site = (client) => createSiteAgent({ ont, tel: sys.tel, tools, client });
  const agent = (client = null) => createBoardAgent({ ont, tel: sys.tel, actions: sys.actions, siteAgent: site(client), today: () => "2026-11-20" });
  const saved = () => JSON.stringify(snapshotOf(sys));
  return { sys, ont, as, act, board, upd, site, agent, saved };
}

test("another board's conclusion quoted in a turn and a doc: a raise takes them off boards below it, a delete off every board; other turns stay", async () => {
  const { ont, as, act, board, upd, agent, saved } = works(), g = agent();
  const B = board("P-029", "AST-85704");
  const keep = await g.ask(as("P-029"), B.id, "KEEP-TURN what should we check first?");
  const A = board("P-028", "AST-85704", "ELAND-TITLE");
  act("close_board", { boardId: A.id, conclusion: "ELAND-CONCLUSION we replaced the DE bearing" }, "P-028");
  const S = board("P-008", "AST-85704"); upd(S, { op: "set_level", level: "supervisor" }, "P-008");
  const quoted = await g.ask(as("P-029"), B.id, "What happened before? Write a report", { chatId: keep.chatId });
  const turn = ont.get(B.id).cards.find((c) => c.id === keep.chatId).opts.turns[1];
  assert.ok(turn.text.includes("ELAND-CONCLUSION") && turn.citations.some((c) => c.id === `${A.id}#conclusion`), turn.text);
  upd(B, { op: "archive_card", id: quoted.made[0] }, "P-029"); // an archived doc goes too
  await g.ask(as("P-008"), S.id, "What happened before?");
  assert.ok(JSON.stringify(ont.get(S.id)).includes("ELAND-CONCLUSION"));

  act("reopen_board", { boardId: A.id }, "P-008");
  const v = ont.get(B.id).version;
  assert.equal(upd(A, { op: "set_level", level: "supervisor" }, "P-008").status, "done");
  const b = ont.get(B.id), text = JSON.stringify(b);
  assert.ok(!text.includes("ELAND") && !text.includes(A.id), "nothing of A on the technician board");
  assert.deepEqual(b.cards.find((c) => c.id === keep.chatId).opts.turns.map((t) => t.question), ["KEEP-TURN what should we check first?"]);
  assert.ok(!b.archived.some((a) => a.item.id === quoted.made[0]), "the doc is removed, not blanked");
  assert.equal(b.version, v + 1, "one more version, so open tabs refetch");
  assert.ok(!boardPreface(ont, b, keep.chatId).includes("ELAND"));
  assert.ok(JSON.stringify(ont.get(S.id)).includes("ELAND-CONCLUSION"), "a board at A's new level keeps its quote");

  assert.equal(act("delete_board", { boardId: A.id }, "P-008").status, "done");
  assert.ok(!saved().includes("ELAND"), "no quote of A anywhere");
  assert.equal(ont.get(S.id).cards.find((c) => c.kind === "chat").opts.turns.length, 0);
});

test("a turn quoting another board's comment goes with that comment", async () => {
  const { ont, as, act, board, agent, saved } = works();
  const A = board("P-028", "AST-85704"), B = board("P-028", "AST-85704");
  const cid = act("comment_on_board", { boardId: A.id, text: "IMPALA-COMMENT the seal leaks" }, "P-028").decision.objects[0];
  await agent(scripted([said(`A says IMPALA-COMMENT the seal leaks [${cid}]`)])).ask(as("P-028"), B.id, "what did they say?");
  assert.ok(saved().includes("IMPALA"));
  act("delete_comment", { boardId: A.id, commentId: cid }, "P-028");
  assert.ok(!saved().includes("IMPALA"));
});

test("deleting a note for good takes every stored answer, turn and doc that quote it; the cards a turn made keep no id of it", async () => {
  const { ont, as, upd, board, site, agent, saved } = works();
  const N = board("P-001", "AST-85704");
  upd(N, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "OKAPI-NOTE the DE bearing was regreased" } } }, "P-001");
  const note = `c${ont.get(N.id).cardSeq}`, cite = `${N.id}#${note}`;
  const ans = await site(scripted([said(`OKAPI-NOTE says it was regreased [${cite}].`)])).ask({ question: "what did the board say?", viewer: as("P-001") });
  assert.ok(ont.get(ans.answerId).citations.some((c) => c.id === cite));
  const B = board("P-028", "AST-85704");
  const r = await agent(scripted([put([{ kind: "trend", ids: ["SEN-HLP-B-vib_de"] }, { kind: "doc" }]), said(`OKAPI-NOTE: regreased [${cite}]; watch DE [SEN-HLP-B-vib_de].`)]))
    .ask(as("P-028"), B.id, "what did the other board say?");
  assert.equal(r.made.length, 2);
  upd(N, { op: "archive_card", id: note }, "P-001"); // an archived note is deleted for good the same way
  assert.equal(upd(N, { op: "delete_card", id: note }, "P-001").status, "done");
  assert.ok(!saved().includes("OKAPI"), "the note's words are nowhere");
  assert.equal(ont.get(ans.answerId), null);
  const b = ont.get(B.id), trend = b.cards.find((c) => c.id === r.made[0]);
  assert.deepEqual([trend.kind, trend.opts.agent.from, b.cards.some((c) => c.id === r.made[1])], ["trend", ["SEN-HLP-B-vib_de"], false]);
});

test("deleting an @agent comment deletes the doc its turn made, so its words are nowhere", async () => {
  const { ont, as, act, board, agent, saved } = works();
  const B = board("P-028", "AST-85704");
  const cid = act("comment_on_board", { boardId: B.id, text: "@agent did KUDU-SECRET-WORDS break the DE bearing?" }, "P-028").decision.objects[0];
  const echo = (req) => req.messages[0].content.split("Question: ").at(-1);
  const client = { beta: { messages: { create: async (req) => typeof req.messages.at(-1).content === "string" ? put([{ kind: "doc" }]) : said(`You asked: "${echo(req)}". Check DE [SEN-HLP-B-vib_de].`) } } };
  const r = await agent(client).ask(as("P-028"), B.id, "did KUDU-SECRET-WORDS break the DE bearing?", { commentId: cid });
  assert.ok(ont.get(B.id).cards.find((c) => c.id === r.made[0]).opts.text.includes("KUDU"));
  act("delete_comment", { boardId: B.id, commentId: cid }, "P-028");
  assert.ok(!saved().includes("KUDU"));
  assert.ok(!ont.get(B.id).cards.some((c) => c.id === r.made[0]));
});
