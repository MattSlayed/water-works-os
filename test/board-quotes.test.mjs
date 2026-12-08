// A quote follows what it quotes (Industrial Canvas plan, phase 4, rulings 15 and 29; spec §6.4, §6.9): chat turns and
// answer cards on one board that cite another board, its comments or its notes go when that is raised above them or
// deleted, and so do stored Answers that cite a deleted note.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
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

test("get gives Claude a board's header, never its notes or turns, so every quote of one is a cited passage", async () => {
  const { ont, as, board, upd, agent } = works();
  const X = board("P-028", "AST-85704");
  upd(X, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "GNU-NOTE grease gun empty" } } }, "P-028");
  await agent(scripted([said("GNU-TURN the cage cracked [SEN-HLP-B-vib_de]")])).ask(as("P-028"), X.id, "GNU-Q what broke?");
  const Y = board("P-030", "AST-85704"), calls = [];
  await agent(scripted([{ stop_reason: "tool_use", content: [{ type: "tool_use", id: "g1", name: "get", input: { id: X.id } }] }, said("ok")], calls)).ask(as("P-030"), Y.id, "what do other boards say?");
  const got = JSON.stringify(calls[1].messages.at(-1).content);
  assert.ok(got.includes(X.id) && !got.includes("GNU-"), got);
});

test("a doc a turn made goes with that turn, though the doc cites nothing; the turn's other cards stay", async () => {
  const { ont, as, act, board, upd, agent, saved } = works();
  const X = board("P-028", "AST-85704");
  upd(X, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-NOTE pump seal leaked at 3am" } } }, "P-028");
  const cite = `${X.id}#c${ont.get(X.id).cardSeq}`, Y = board("P-030", "AST-85704");
  const r = await agent(scripted([put([{ kind: "doc", text: "Write-up: the earlier board found ZEBRA-NOTE pump seal leaked at 3am." }, { kind: "trend", ids: ["SEN-RAW-turb"] }]),
    said(`The earlier board found a seal leak [${cite}]; watch [SEN-RAW-turb].`)])).ask(as("P-030"), Y.id, "write up what the earlier board found");
  assert.equal(r.made.length, 2);
  assert.deepEqual(ont.get(Y.id).cards.find((c) => c.id === r.made[0]).opts.citations, []);
  upd(Y, { op: "archive_card", id: r.made[0] }, "P-030"); // an archived doc goes too
  assert.equal(upd(X, { op: "set_level", level: "supervisor" }, "P-008").status, "done");
  assert.ok(!JSON.stringify(ont.view(as("P-030")).get(Y.id)).includes("ZEBRA"));
  const y = ont.get(Y.id);
  assert.deepEqual([y.archived.some((a) => a.item.id === r.made[0]), y.cards.find((c) => c.id === r.made[1])?.kind], [false, "trend"]);
  act("delete_board", { boardId: X.id }, "P-008");
  assert.ok(!saved().includes("ZEBRA"));
});

test("a cite written #C7, @c7 or in lower case is stored as BRD-x#c7, so deleting the note finds it", async () => {
  const { ont, as, board, upd, agent, saved } = works();
  const N = board("P-028", "AST-85704");
  upd(N, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ORYX-NOTE" } } }, "P-028");
  const n = ont.get(N.id).cardSeq, B = board("P-028", "AST-85704"), forms = [`${N.id}#C${n}`, `${N.id}@c${n}`, `${N.id.toLowerCase()}#c${n}`];
  for (const [i, f] of forms.entries()) await agent(scripted([said(`ORYX-${i} [${f}]`)])).ask(as("P-028"), B.id, `q${i}?`);
  assert.deepEqual(ont.get(B.id).cards.find((c) => c.kind === "chat").opts.turns.map((t) => t.citations.map((c) => c.id)), forms.map(() => [`${N.id}#c${n}`]));
  upd(N, { op: "delete_card", id: `c${n}` }, "P-028");
  assert.ok(!saved().includes("ORYX"));
});

test("a board that changes while the agent answers refuses the turn, uncounted; nothing it quoted lands", async () => {
  for (const mode of ["raise", "delete", "note", "comment"]) {
    const { ont, as, act, board, upd, agent, saved } = works();
    const X = board("P-028", "AST-85704");
    upd(X, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: `RACE-${mode} words` } } }, "P-028");
    const xn = `c${ont.get(X.id).cardSeq}`, cid = act("comment_on_board", { boardId: X.id, text: "RACE-comment words" }, "P-028").decision.objects[0];
    const Y = board("P-030", "AST-85704");
    const g = agent({ beta: { messages: { create: async () => {
      if (mode === "raise") upd(X, { op: "set_level", level: "supervisor" }, "P-008");
      if (mode === "delete") act("delete_board", { boardId: X.id }, "P-008");
      if (mode === "note") upd(X, { op: "delete_card", id: xn }, "P-028");
      if (mode === "comment") act("delete_comment", { boardId: X.id, commentId: cid }, "P-028");
      return said(`X says RACE-${mode} words [${mode === "comment" ? cid : `${X.id}#${xn}`}].`);
    } } } });
    const left = g.left(as("P-030"));
    await assert.rejects(g.ask(as("P-030"), Y.id, "what does X say?"), { status: 409, message: "the board changed while I was answering; ask again" }, mode);
    assert.equal(g.left(as("P-030")), left, `${mode}: the refused ask is not counted`);
    assert.ok(!JSON.stringify(ont.get(Y.id)).includes("RACE-"), mode);
    if (mode === "delete" || mode === "note") assert.ok(!saved().includes(`RACE-${mode}`), mode);
  }
  // a card number the board never reached quotes nothing, so it is no change
  const { ont, as, board, upd, agent } = works(), X = board("P-028", "AST-85704"), Y = board("P-030", "AST-85704");
  const r = await agent(scripted([said(`X says [${X.id}#c${ont.get(X.id).cardSeq + 60}]`)])).ask(as("P-030"), Y.id, "what does X say?");
  assert.equal(ont.get(Y.id).cards.find((c) => c.id === r.chatId).opts.turns.length, 1);
  // a draft is refused the same way: its text would reach the person to paste into a conclusion
  upd(X, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "RACE-draft" } } }, "P-028");
  const xn = `c${ont.get(X.id).cardSeq}`;
  const d = agent({ beta: { messages: { create: async () => { upd(X, { op: "delete_card", id: xn }, "P-028"); return said(`RACE-draft [${X.id}#${xn}]`); } } } });
  await assert.rejects(d.draftConclusion(as("P-030"), Y.id), { status: 409 });
});

// review round 3: a stored Ask-page Snapshot or Answer that quotes a board is itself a quote of it, to any depth
test("a turn citing a ProjectSnapshot or Answer that quotes a board's note goes when the note is deleted, or the board raised", async () => {
  const { ont, as, board, upd, site, agent, saved } = works();
  const proj = ont.list("Project")[0].id, techSees = (id, s) => JSON.stringify(ont.view(as("P-030")).get(id) ?? null).includes(s);
  const noteOn = (B, text) => { upd(B, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text } } }, "P-028"); return `${B.id}#c${ont.get(B.id).cardSeq}`; };
  const status = (id) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id, name: "project_status", input: { projectId: proj } }] });
  const Y = board("P-030", "AST-85704");
  // the Ask page's project brief quotes board B's note: the snapshot is stored at technician level
  const B = board("P-028", proj), bn = noteOn(B, "PSNNOTE valve V-9 is passing");
  await site(scripted([status("s1"), said(`A board notes PSNNOTE valve V-9 is passing [${bn}].`)])).ask({ question: `status of ${proj}`, viewer: as("P-030") });
  const psn = ont.list("ProjectSnapshot").filter((s) => s.projectId === proj).at(-1);
  assert.ok(psn.brief.includes("PSNNOTE") && psn.minClearance === "technician");
  await agent(scripted([said(`The snapshot says PSNNOTE valve V-9 is passing [${psn.id}].`)])).ask(as("P-030"), Y.id, "what does the snapshot say?");
  assert.ok(techSees(Y.id, "PSNNOTE"));
  assert.equal(upd(B, { op: "delete_card", id: bn.split("#")[1] }, "P-028").status, "done");
  assert.ok(!techSees(Y.id, "PSNNOTE") && !saved().includes("PSNNOTE"), "deleted note: nowhere");
  // raised instead: the snapshot rises with it, so a technician board citing it loses the turn
  const B2 = board("P-028", proj), b2n = noteOn(B2, "RAISENOTE pump P-4 cavitating");
  await site(scripted([status("s2"), said(`A board notes RAISENOTE pump P-4 cavitating [${b2n}].`)])).ask({ question: `status of ${proj}`, viewer: as("P-030") });
  const psn2 = ont.list("ProjectSnapshot").filter((s) => s.projectId === proj).at(-1);
  await agent(scripted([said(`The snapshot says RAISENOTE pump P-4 cavitating [${psn2.id}].`)])).ask(as("P-030"), Y.id, "and the newest?");
  assert.equal(upd(B2, { op: "set_level", level: "supervisor" }, "P-008").status, "done");
  assert.equal(ont.get(psn2.id).minClearance, "supervisor");
  assert.ok(!techSees(Y.id, "RAISENOTE"), "raised board: a technician reads none of it on Y");
  // an Answer quoting a snapshot quoting a note: the chain is followed to its end
  const C = board("P-028", proj), cn = noteOn(C, "CHAINNOTE weir blocked");
  ont.upsert({ id: "PSN-CHAIN-1", type: "ProjectSnapshot", projectId: proj, minClearance: "technician", brief: "CHAINNOTE weir blocked", citations: [{ id: cn }] });
  ont.upsert({ id: "ANS-900", type: "Answer", minClearance: "technician", answer: "CHAINNOTE weir blocked", citations: [{ id: "PSN-CHAIN-1" }] });
  await agent(scripted([said("CHAINNOTE weir blocked [ANS-900].")])).ask(as("P-030"), Y.id, "and the answer?");
  assert.ok(techSees(Y.id, "CHAINNOTE"));
  upd(C, { op: "delete_card", id: cn.split("#")[1] }, "P-028");
  assert.ok(!saved().includes("CHAINNOTE") && !ont.get("ANS-900") && !ont.get("PSN-CHAIN-1"));
});

test("a board ask's get gives a stored Snapshot or Answer that quotes a board without its text", async () => {
  const { ont, as, board, agent } = works();
  ont.upsert({ id: "ANS-901", type: "Answer", minClearance: "technician", answer: "GETNOTE words", citations: [{ id: "BRD-00001#c1" }] });
  const Y = board("P-030", "AST-85704"), calls = [];
  await agent(scripted([{ stop_reason: "tool_use", content: [{ type: "tool_use", id: "g1", name: "get", input: { id: "ANS-901" } }] }, said("ok")], calls)).ask(as("P-030"), Y.id, "what does ANS-901 say?");
  const got = JSON.stringify(calls[1].messages.at(-1).content);
  assert.ok(got.includes("ANS-901") && !got.includes("GETNOTE"), got);
});

test("a bracket of several cites, [A, B], [A; B] or [A,B], is each of them: tracked, and no false 'board changed'", async () => {
  const { ont, as, board, upd, agent, saved } = works();
  const C = board("P-028", "AST-85704"), Z = board("P-030", "AST-85704");
  for (const [i, sep] of [", ", "; ", ","].entries()) {
    upd(C, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: `MULTI${i}` } } }, "P-028");
    const cn = `${C.id}#c${ont.get(C.id).cardSeq}`;
    const r = await agent(scripted([said(`Another board found MULTI${i} [${cn}${sep}SEN-HLP-B-vib_de].`)])).ask(as("P-030"), Z.id, `q${i}?`);
    assert.deepEqual(ont.get(Z.id).cards.find((c) => c.id === r.chatId).opts.turns.at(-1).citations.map((c) => c.id), [cn, "SEN-HLP-B-vib_de"], sep);
    upd(C, { op: "delete_card", id: cn.split("#")[1] }, "P-028");
    assert.ok(!saved().includes(`MULTI${i}`), sep);
  }
});

test("a cite of a board, comment, card, snapshot or answer that never existed is no change: the turn lands without it", async () => {
  const { ont, as, board, agent } = works();
  const Y = board("P-030", "AST-85704");
  for (const cite of ["BRD-99999#c1", "BCM-99999", `${Y.id}#zz`, `${Y.id}#conclusion`, `${Y.id}#c999`, "PSN-NOPE-1", "ANS-99999"]) {
    const r = await agent(scripted([said(`fact [${cite}] [SEN-HLP-B-vib_de]`)])).ask(as("P-030"), Y.id, "q?");
    assert.deepEqual(ont.get(Y.id).cards.find((c) => c.id === r.chatId).opts.turns.at(-1).citations.map((c) => c.id), ["SEN-HLP-B-vib_de"], cite);
  }
});

test("an ask that fails after the run gives the ask back: its board closed meanwhile, or its chat filled", async () => {
  const { ont, as, act, board, agent, sys } = works();
  const Y = board("P-030", "AST-85704");
  const g = agent({ beta: { messages: { create: async () => { act("close_board", { boardId: Y.id, conclusion: "done" }, "P-030"); return said("ok"); } } } });
  const left = g.left(as("P-030"));
  await assert.rejects(g.ask(as("P-030"), Y.id, "q?"), { status: 409 });
  assert.equal(g.left(as("P-030")), left);
  const Z = board("P-030", "AST-85704"), first = await agent(scripted([said("ok")])).ask(as("P-030"), Z.id, "q?");
  const turns = () => ont.get(Z.id).cards.find((c) => c.id === first.chatId).opts.turns.length;
  const fill = () => { while (turns() < 40) sys.actions.invoke({ action: "update_board", actor: as("P-030"), serverMade: true, params: { boardId: Z.id, version: ont.get(Z.id).version, op: { op: "agent_turn", chatId: first.chatId, turn: { question: "f", text: "f", citations: [] }, cards: [] } } }); };
  const h = agent({ beta: { messages: { create: async () => { fill(); return said("ok"); } } } });
  const left2 = h.left(as("P-030"));
  await assert.rejects(h.ask(as("P-030"), Z.id, "q?", { chatId: first.chatId }));
  assert.equal(h.left(as("P-030")), left2);
});

test("a turn of more than 40 citations keeps every board, comment, snapshot and answer cite", async () => {
  const { ont, as, board, upd, agent, saved } = works();
  const N = board("P-028", "AST-85704"), Y = board("P-030", "AST-85704");
  upd(N, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "CAPNOTE" } } }, "P-028");
  const cn = `${N.id}#c${ont.get(N.id).cardSeq}`, sensors = ont.view({ id: null, clearance: "technician" }).list("Sensor").slice(0, 45).map((s) => `[${s.id}]`);
  assert.equal(sensors.length, 45);
  const r = await agent(scripted([said(`CAPNOTE ${sensors.join(" ")} [${cn}]`)])).ask(as("P-030"), Y.id, "q?");
  assert.ok(ont.get(Y.id).cards.find((c) => c.id === r.chatId).opts.turns.at(-1).citations.some((c) => c.id === cn));
  upd(N, { op: "delete_card", id: cn.split("#")[1] }, "P-028");
  assert.ok(!saved().includes("CAPNOTE"));
});

// product owner, 2026-11-20 (ruling 22 amended): what the board stores of a question hides what is above the board
test("the question is stored scrubbed at the board's level: a hidden object's id or name is [withheld], a visible tag and a member's name stay", async () => {
  const { ont, as, act, board, agent, saved } = works();
  const p = ont.get("P-008"), b = board("P-028", "AST-85704"), q = `what about CHL-A and Chlorinator A, near HLP-B? ask ${p.name}`;
  const r = await agent(scripted([put([{ kind: "doc" }]), said("ok [SEN-HLP-B-vib_de]")])).ask(as("P-001"), b.id, q);
  const now = ont.get(b.id), turn = now.cards.find((c) => c.id === r.chatId).opts.turns.at(-1), doc = now.cards.find((c) => c.id === r.made[0]);
  assert.equal(turn.question, `what about [withheld] and [withheld], near HLP-B? ask ${p.name}`);
  assert.equal(doc.opts.question, turn.question);
  // an @agent comment keeps its words as typed; the turn it starts stores the scrubbed copy
  const cq = "@agent is CHL-A dosing?", cid = act("comment_on_board", { boardId: b.id, text: cq }, "P-001").decision.objects[0];
  await agent(scripted([said("ok [SEN-HLP-B-vib_de]")])).ask(as("P-001"), b.id, "is CHL-A dosing?", { commentId: cid });
  assert.equal(ont.get(b.id).cards.find((c) => c.id === r.chatId).opts.turns.at(-1).question, "is [withheld] dosing?");
  assert.equal(ont.get(cid).text, cq);
  const seen = JSON.stringify(ont.view(as("P-030")).get(b.id)), all = saved();
  for (const s of ["CHL-A", "Chlorinator A"]) assert.ok(!seen.includes(s), s);
  assert.ok(!all.includes("Chlorinator A,") && !all.includes("about CHL-A"), "no stored copy of the question");
});

// review round 4
test("a reply citing 45 notes of a board keeps every cite, so deleting any note, or raising the board, takes the turn and its doc", async () => {
  for (const mode of ["first", "last", "raise"]) {
    const { ont, as, board, upd, agent, saved } = works();
    const X = board("P-028", "AST-85704"), Y = board("P-030", "AST-85704");
    for (let i = 0; i < 45; i++) upd(X, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: `N${i}` } } }, "P-028");
    const notes = ont.get(X.id).cards.filter((c) => c.kind === "note").map((c) => c.id);
    const reply = notes.map((n, i) => `fact${i} CAPLEAK${i} [${X.id}#${n}]`).join(" ");
    const r = await agent(scripted([put([{ kind: "doc" }]), said(reply)])).ask(as("P-030"), Y.id, "list everything");
    const y = ont.get(Y.id);
    assert.equal(y.cards.find((c) => c.id === r.chatId).opts.turns.at(-1).citations.length, 45, mode);
    assert.equal(y.cards.find((c) => c.id === r.made[0]).opts.citations.length, 45, mode);
    if (mode === "raise") upd(X, { op: "set_level", level: "supervisor" }, "P-008");
    else upd(X, { op: "delete_card", id: mode === "first" ? notes[0] : notes.at(-1) }, "P-028");
    assert.ok(!JSON.stringify(ont.get(Y.id)).includes("CAPLEAK"), mode);
    if (mode !== "raise") assert.ok(!saved().includes(`CAPLEAK${mode === "first" ? 0 : 44} `), mode);
  }
});

test("a record card of an Answer or Snapshot quoting a board goes from boards below it when it is raised, and from every board when the note goes", () => {
  const { ont, as, board, upd } = works();
  const B = board("P-028", "AST-85704");
  upd(B, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "BNOTE" } } }, "P-028");
  const bn = `c${ont.get(B.id).cardSeq}`;
  ont.upsert({ id: "ANS-777", type: "Answer", minClearance: "technician", answer: "BNOTE says", citations: [{ id: `${B.id}#${bn}` }] });
  const L = board("P-030", "AST-85704"), A = board("P-030", "AST-85704");
  upd(L, { op: "add_card", card: { kind: "record", ref: { ids: ["ANS-777"] } } }, "P-030");
  upd(A, { op: "add_card", card: { kind: "record", ref: { ids: ["ANS-777"] } } }, "P-030");
  upd(A, { op: "archive_card", id: `c${ont.get(A.id).cardSeq}` }, "P-030");
  const v = [ont.get(L.id).version, ont.get(A.id).version];
  assert.equal(upd(B, { op: "set_level", level: "supervisor" }, "P-008").status, "done");
  assert.equal(ont.get("ANS-777").minClearance, "supervisor");
  for (const [i, X] of [L, A].entries()) {
    assert.ok(!JSON.stringify(ont.view(as("P-030")).get(X.id)).includes("ANS-777"), X.id);
    assert.ok(!ont.links(X.id, { rel: "ABOUT", dir: "out" }).some((l) => l.to === "ANS-777"), X.id);
    assert.equal(ont.get(X.id).version, v[i] + 1);
  }
  // a delete: the card goes from every board, its own level or not
  const C = board("P-028", "AST-85704"), S = board("P-008", "AST-85704");
  upd(S, { op: "set_level", level: "supervisor" }, "P-008");
  upd(C, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "CNOTE" } } }, "P-028");
  const cn = `c${ont.get(C.id).cardSeq}`;
  ont.upsert({ id: "ANS-778", type: "Answer", minClearance: "technician", answer: "CNOTE says", citations: [{ id: `${C.id}#${cn}` }] });
  upd(S, { op: "add_card", card: { kind: "record", ref: { ids: ["ANS-778", "SEN-HLP-B-vib_de"] } } }, "P-008");
  upd(C, { op: "delete_card", id: cn }, "P-028");
  assert.ok(!ont.get("ANS-778") && !JSON.stringify(ont.get(S.id)).includes("ANS-778"));
});

test("a project board's prefilled snapshot that quotes a board goes from it when that board is raised above it", () => {
  const { ont, as, board, upd } = works();
  const proj = ont.list("Project").find((p) => ont.view(as("P-030")).get(p.id)).id;
  const B = board("P-028", "AST-85704");
  upd(B, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "SNAPNOTE" } } }, "P-028");
  ont.upsert({ id: "PSN-R4", type: "ProjectSnapshot", projectId: proj, at: "2099-01-01T00:00:00Z", minClearance: "technician", brief: "SNAPNOTE", citations: [{ id: `${B.id}#c${ont.get(B.id).cardSeq}` }] });
  const P = board("P-030", proj);
  assert.ok(P.cards.some((c) => c.ref.ids.includes("PSN-R4")), "prefilled");
  upd(B, { op: "set_level", level: "supervisor" }, "P-008");
  assert.ok(!JSON.stringify(ont.get(P.id)).includes("PSN-R4"));
});

test("an invented card cite of a board someone touched during the run is dropped, not a 409; a card made and removed during the run is a change", async () => {
  const { ont, as, board, upd, agent } = works();
  const P = board("P-030", "AST-85704"), Q = board("P-030", "AST-85704");
  const r = await agent({ beta: { messages: { create: async () => {
    upd(Q, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "other" } } }, "P-028");
    return said(`invented [${Q.id}#c999] [SEN-HLP-B-vib_de]`);
  } } } }).ask(as("P-030"), P.id, "p?");
  assert.deepEqual(ont.get(P.id).cards.find((c) => c.id === r.chatId).opts.turns.at(-1).citations.map((c) => c.id), ["SEN-HLP-B-vib_de"]);
  const g = agent({ beta: { messages: { create: async () => {
    upd(Q, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "MIDRUN" } } }, "P-028");
    const n = `c${ont.get(Q.id).cardSeq}`;
    upd(Q, { op: "delete_card", id: n }, "P-028");
    return said(`MIDRUN [${Q.id}#${n}]`);
  } } } });
  await assert.rejects(g.ask(as("P-030"), P.id, "q?"), { status: 409 });
});

test("deleting a chat card blanks the question of the docs it made, which stay (ruling 29); the preface shows them as answers", async () => {
  const { ont, as, board, upd, agent, saved } = works();
  const Z = board("P-028", "AST-85704");
  const r = await agent(scripted([put([{ kind: "doc" }]), said("QQREPLY [SEN-HLP-B-vib_de]")])).ask(as("P-028"), Z.id, "QQSECRET write a doc");
  const r2 = await agent(scripted([put([{ kind: "doc" }]), said("QQREPLY2 [SEN-HLP-B-vib_de]")])).ask(as("P-028"), Z.id, "QQSECRET2 write a doc");
  upd(Z, { op: "archive_card", id: r2.made[0] }, "P-028");
  upd(Z, { op: "delete_card", id: r.chatId }, "P-028");
  assert.ok(!saved().includes("QQSECRET"));
  const z = ont.get(Z.id), docs = [...z.cards, ...z.archived.map((a) => a.item)].filter((c) => c.kind === "answer");
  assert.deepEqual(docs.map((d) => d.opts.question), [null, null]);
  assert.ok(saved().includes("QQREPLY"), "the doc's text is the agent's and stays");
  const p = boardPreface(ont, z);
  assert.ok(p.includes(`${r.made[0]} answer`) && !p.includes('answer to "'), p);
});
