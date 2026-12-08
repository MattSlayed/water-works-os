// The board agent (Industrial Canvas plan, phase 4, Task 4.6, rulings 2, 4, 7, 9, 10 and 22–33; spec §6.7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { createSiteAgent } from "../src/site-agent.mjs";
import { snapshotOf } from "../src/state.mjs";
import { createBoardAgent, boardPreface, proposalsFor, draftFrom, CAP_REFUSAL, ASK_LIMIT, DRAFT_QUESTION } from "../src/board-agent.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const sys = createSystem({ seed: 7 }), { ont } = sys;
const as = (id) => ({ kind: "person", id, clearance: ont.get(id).clearance });
const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(who) });
const board = (who, originId) => ont.get(act("create_board", originId ? { originId } : {}, who).decision.objects[0]);
const upd = (b, op, who = "P-028") => act("update_board", { boardId: b.id, version: ont.get(b.id).version, op }, who);
const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel: sys.tel, crosswalk: {} });
let day = "2026-10-14";
const agent = (client = null) => createBoardAgent({ ont, tel: sys.tel, actions: sys.actions, siteAgent: createSiteAgent({ ont, tel: sys.tel, tools, client }), today: () => day });
const scripted = (replies, calls = []) => ({ calls, beta: { messages: { create: async (req) => { calls.push(structuredClone(req)); return replies[calls.length - 1]; } } } });
const put = (cards) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "p1", name: "put_on_board", input: { cards } }] });
const said = (text) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("the constants the routes use", () => {
  assert.equal(ASK_LIMIT, 30);
  assert.equal(CAP_REFUSAL, "You have asked the agent 30 times on boards today; you can ask again tomorrow.");
  assert.match(DRAFT_QUESTION, /^Draft this board's conclusion for the people on it to edit/);
  assert.equal(draftFrom({ cards: [], archived: [] }), "Nothing on this board to conclude from yet: add notes or ask the agent, then draft again.");
});
test("the preface holds the board at its level: cards, the last 20 live comments, and history marked archived", () => {
  const b = board("P-028", "AST-85704");
  upd(b, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-N1" } } });
  upd(b, { op: "archive_card", id: "c6", reason: "done" });
  for (let i = 0; i < 22; i++) act("comment_on_board", { boardId: b.id, text: `k${i}` }, "P-028");
  const last = ont.list("BoardComment", (c) => c.boardId === b.id && c.text === "k21")[0];
  act("archive_comment", { boardId: b.id, commentId: last.id }, "P-028");
  const p = boardPreface(ont, ont.get(b.id));
  assert.match(p, new RegExp(`^Board "HLP-B" \\(${b.id}\\) at technician level, open\\.`));
  assert.match(p, /\nc1 sheet RB-PID-\d\d: POS-HLP-B\n/);
  // Phase B4: c7 is the History card, read as its ids only
  assert.match(p, /\nc7 record: WO-26005, WO-26008, WO-26042\n/);
  assert.match(p, /\nc8 note: ZEBRA-N1\n/);
  assert.match(p, /\narchived: c6 record: WO-26043 \(done\)/);
  assert.match(p, /\narchived comment, Member 1: k21/);
  assert.ok(p.includes("Member 1: k20\n") && p.includes("Member 1: k1\n") && !p.includes("Member 1: k0\n"));
  assert.ok(p.length <= 12000);
});
test("the context sent to Claude names no person: each is \"Member <n>\" by first appearance, the same person the same label", async () => {
  const b = board("P-028", "AST-85704"), calls = [];
  act("comment_on_board", { boardId: b.id, text: "seal looks wet" }, "P-028");
  act("comment_on_board", { boardId: b.id, text: "agreed" }, "P-008");
  const first = await agent().ask(as("P-028"), b.id, "first?");
  await agent().ask(as("P-029"), b.id, "second?", { chatId: first.chatId });
  await agent().ask(as("P-028"), b.id, "third?", { chatId: first.chatId });
  await agent(scripted([put([]), said("ok [SEN-HLP-B-vib_de]")], calls)).ask(as("P-028"), b.id, "fourth?", { chatId: first.chatId });
  const sent = calls[0].messages[0].content;
  for (const p of ont.list("Person")) assert.ok(!sent.includes(p.name) && !new RegExp(`\\b${p.id}\\b`).test(sent), `${p.id} ${p.name}`);
  assert.match(sent, /\nMember 1: seal looks wet\nMember 2: agreed\n/);
  assert.match(sent, /\nMember 1 asked: first\?\nYou answered: [^]*\nMember 3 asked: second\?\nYou answered: [^]*\nMember 1 asked: third\?\n/);
});
test("a supervisor's turn on a technician board runs at its level, as nobody: nothing above it or private to them gets out, in the reply or any card", async () => {
  const iss = act("raise_issue", { title: "ZEBRA-PRIV", assetId: "AST-85704", audience: ["P-008"] }, "P-008").decision.objects[0];
  const b = board("P-028", "AST-85704"), c = scripted([
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "get", input: { id: "CHL-A" } }, { type: "tool_use", id: "t2", name: "search", input: { q: "ZEBRA-PRIV" } }] },
    put([{ kind: "trend", ids: ["SEN-HLP-B-vib_de", "SEN-HLP-B-temp_de"], window: "7d" }, { kind: "record", ids: ["AST-50676"] }, { kind: "record", ids: [iss] },
      { kind: "doc", text: "DE bearing [SEN-HLP-B-vib_de]; not CHL-A [AST-50676] or Chlorinator A." }]),
    said(`Check DE [SEN-HLP-B-vib_de], not CHL-A [AST-50676] or [${iss}].`)]);
  const r = await agent(c).ask(as("P-008"), b.id, "What should we check?");
  const results = JSON.stringify(c.calls[1].messages.at(-1));
  assert.ok(results.includes('{\\"found\\":false}') && !results.includes(iss) && !results.includes("ZEBRA-PRIV"));
  const now = ont.get(b.id), card = (id) => now.cards.find((x) => x.id === id), turn = card(r.chatId).opts.turns.at(-1);
  assert.deepEqual([card(r.chatId).kind, turn.citations.map((x) => x.id), turn.level, turn.by, turn.made], ["chat", ["SEN-HLP-B-vib_de"], "technician", "P-008", r.made]);
  assert.deepEqual(r.made.map((id) => [card(id).kind, card(id).ref.ids]), [["trend", ["SEN-HLP-B-vib_de", "SEN-HLP-B-temp_de"]], ["answer", ["SEN-HLP-B-vib_de"]]]);
  assert.ok(turn.text.includes("[withheld]") && card(r.made[1]).opts.text.includes("[withheld]"));
  const all = JSON.stringify(now);
  for (const s of ["AST-50676", "CHL-A", "Chlorinator A", iss, "ZEBRA-PRIV"]) assert.ok(!all.includes(s), s);
  const dec = ont.list("Decision", (d) => d.action === "update_board" && d.params.boardId === b.id).at(-1);
  assert.deepEqual([dec.params.op, dec.minClearance], ["agent_turn", "technician"]);
  // the preface it was given was read at the board's level too
  const asked = c.calls[0].messages[0].content;
  for (const s of ["AST-50676", "CHL-A", iss, "ZEBRA-PRIV"]) assert.ok(!asked.includes(s), s);
});
test("Claude off: the brief plus earlier conclusions; a chart or report request puts a trend or a doc beside the chat, once", async () => {
  const a = board("P-028", "AST-85704"); act("close_board", { boardId: a.id, conclusion: "ZEBRA-EARLIER replace the DE bearing" }, "P-028");
  const s = board("P-008", "AST-85704"); upd(s, { op: "set_level", level: "supervisor" }, "P-008"); act("close_board", { boardId: s.id, conclusion: "ZEBRA-HIGHER" }, "P-008");
  const b = board("P-028", "AST-85704"), g = agent();
  const r1 = await g.ask(as("P-028"), b.id, "What was decided before?");
  const cards = () => ont.get(b.id).cards, card = (id) => cards().find((x) => x.id === id);
  const t1 = card(r1.chatId).opts.turns[0];
  assert.deepEqual([r1.chatId, r1.made, t1.model], ["c8", [], null]);
  assert.ok(t1.text.includes(`Earlier board "HLP-B" concluded: ZEBRA-EARLIER replace the DE bearing [${a.id}#conclusion]`), t1.text);
  assert.ok(!t1.text.includes("ZEBRA-HIGHER") && t1.citations.some((x) => x.id === `${a.id}#conclusion`));
  const r2 = await g.ask(as("P-028"), b.id, "Chart the turbidity over the last week");
  const r3 = await g.ask(as("P-028"), b.id, "Write a report on that", { chatId: r1.chatId });
  assert.deepEqual([r2.chatId, r3.chatId, card(r1.chatId).opts.turns.length], ["c8", "c8", 3]);
  const trend = card(r2.made[0]), doc = card(r3.made[0]);
  assert.deepEqual([trend.kind, trend.ref, trend.opts.agent.model, trend.opts.agent.from.slice(0, 2)], ["trend", { ids: ["SEN-RAW-turb"], window: "7d" }, null, ["ALT-00005", "SEN-RAW-turb"]]);
  assert.deepEqual([doc.kind, doc.ref.ids, doc.opts.question], ["answer", ["ALT-00005", "SEN-RAW-turb"], "Write a report on that"]);
  for (const x of cards()) for (const y of cards()) assert.ok(x === y || !overlap(x, y), `${x.id} overlaps ${y.id}`);
  assert.deepEqual((await g.ask(as("P-028"), b.id, "Chart the turbidity over the last week")).made, []);   // already on the board
  assert.match(boardPreface(ont, ont.get(b.id), "c8"), /This chat so far \(oldest first\):\nMember 1 asked: What was decided before\?\nYou answered: /);
  assert.deepEqual([proposalsFor("Plot the turbidity for the last 4 hours", "x [SEN-RAW-turb] [ALT-00005]", ont.view(as("P-028"))), proposalsFor("What next?", "x [SEN-RAW-turb]", ont.view(as("P-028")))],
    [[{ kind: "trend", ids: ["SEN-RAW-turb"], window: "4h" }], []]);
});
test("Claude off, a chart is of the cited sensors the request names (name, tag or key), and none when it names none of them", () => {
  const v = ont.view(as("P-028"));
  assert.deepEqual(proposalsFor("Chart the turbidity", "x [SEN-HLP-B-vib_de] [SEN-RAW-turb]", v), [{ kind: "trend", ids: ["SEN-RAW-turb"], window: "24h" }]);
  assert.deepEqual(proposalsFor("Chart the turbidity", "x [SEN-HLP-B-vib_de] [SEN-HLP-B-temp_de]", v), []);
  assert.deepEqual(proposalsFor("Trend VT-602 over the week", "x [SEN-HLP-B-vib_de] [SEN-HLP-B-temp_de]", v), [{ kind: "trend", ids: ["SEN-HLP-B-vib_de"], window: "7d" }]);
  assert.deepEqual(proposalsFor("Plot it for the last 4 hours", "x [SEN-RAW-turb]", v), []);
});
test("Claude off, a draft names a doc whose question was removed as such", () => {
  const d = draftFrom({ cards: [{ kind: "answer", opts: { question: null, text: "Regrease the DE bearing" } }], archived: [] });
  assert.equal(d, "Agent answers:\n- (question removed): Regrease the DE bearing");
});
test("with no chat named, a turn goes to the newest live chat; an archived one is skipped", async () => {
  const b = board("P-028", "AST-85704"), g = agent();
  for (let i = 8; i <= 11; i++) upd(b, { op: "add_card", card: { kind: i === 9 ? "note" : "chat", ref: { ids: [] }, opts: { text: "x" } } });
  upd(b, { op: "archive_card", id: "c11" });
  assert.equal((await g.ask(as("P-028"), b.id, "anything?")).chatId, "c10");
});
test("a turn runs at most one assessment, never an RCA, at the board's level", async () => {
  const b = board("P-028", "AST-85704"), drafts = ont.list("Draft").length;
  const c = scripted([put([{ kind: "assessment", assess: "rca", ids: ["AST-85704"] }, { kind: "assessment", assess: "failure_risk", ids: ["AST-85704"] }, { kind: "assessment", assess: "anomaly", ids: ["SEN-HLP-B-vib_de"] }]),
    said("Failure risk is on the board [AST-85704].")]);
  const r = await agent(c).ask(as("P-028"), b.id, "How likely is HLP-B to fail?");
  const made = r.made.map((id) => ont.get(b.id).cards.find((x) => x.id === id));
  assert.deepEqual(made.map((x) => [x.kind, x.opts.result.kind, x.opts.result.by]), [["assessment", "failure_risk", "P-028"]]);
  assert.match(made[0].opts.result.verdict, /^Failure risk 82% within 3\.9 days/);
  assert.equal(ont.list("Draft").length, drafts);
});
test("the chat and its cards are archived and deleted like any card; a deleted chat leaves none of its words", async () => {
  const b = board("P-028", "AST-85704"), g = agent();
  const r = await g.ask(as("P-028"), b.id, "ZEBRA-CHAT write a report");
  assert.equal(ont.get(b.id).cards.find((x) => x.id === r.made[0]).kind, "answer");
  upd(b, { op: "archive_card", id: r.chatId }); upd(b, { op: "restore_card", id: r.chatId });
  upd(b, { op: "delete_card", id: r.chatId }); upd(b, { op: "delete_card", id: r.made[0] });
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes("ZEBRA-CHAT"));
  await assert.rejects(g.ask(as("P-028"), b.id, "more", { chatId: r.chatId }), { status: 400, message: `no chat ${r.chatId} on this board` });
});
test("30 turns per person per calendar day in South Africa, counted when a turn starts; refusals don't count; the plant clock doesn't reset it; the next day starts again", async () => {
  const b = board("P-028", "AST-85704"), sup = board("P-008", "AST-50676"), g = agent();
  await assert.rejects(g.ask(as("P-028"), sup.id, "x"), { status: 404, message: "This board was deleted, or you can no longer see it." });
  for (let i = 0; i < 30; i++) await g.ask(as("P-028"), b.id, `q${i}`);
  await assert.rejects(g.ask(as("P-028"), b.id, "one more"), { status: 429, message: CAP_REFUSAL });
  await assert.rejects(g.ask(as("P-029"), b.id, " "), { status: 400, message: "a question is 1 to 500 characters" });
  await assert.rejects(g.ask(as("P-029"), b.id, "x", { chatId: "c1" }), { status: 400, message: "no chat c1 on this board" });
  assert.deepEqual([g.left(as("P-028")), g.left(as("P-029"))], [0, 30]);
  sys.tel.tick(1440); // a plant day later, the same real day
  await assert.rejects(g.ask(as("P-028"), b.id, "one more"), { status: 429, message: CAP_REFUSAL });
  day = "2026-10-15"; assert.equal(g.left(as("P-028")), 30); day = "2026-10-14";
});
test("a conclusion draft writes nothing; Claude off it is built from the board", async () => {
  const b = board("P-028", "AST-85704");
  upd(b, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-DN DE bearing at 9 mm/s" } } });
  upd(b, { op: "archive_card", id: "c6" });
  const v = ont.get(b.id).version, g = agent(), d = await g.draftConclusion(as("P-028"), b.id);
  assert.equal(d.model, null);
  assert.match(d.text, /^Notes on the board:\n- ZEBRA-DN DE bearing at 9 mm\/s\n/);
  assert.match(d.text, /\nTried and dropped: record: WO-26043$/);
  assert.deepEqual([ont.get(b.id).version, g.left(as("P-028"))], [v, 29]);
  act("close_board", { boardId: b.id, conclusion: "x" }, "P-028");
  await assert.rejects(g.draftConclusion(as("P-028"), b.id), { status: 409, message: `${b.id} is closed; reopen it to edit` });
});
test("a drafted conclusion by the model is scrubbed at the board's level and asked without put_on_board", async () => {
  const b = board("P-028", "AST-85704"), c = scripted([said("Replace the DE bearing [SEN-HLP-B-vib_de]; CHL-A [AST-50676] is fine.")]);
  const d = await agent(c).draftConclusion(as("P-008"), b.id);
  assert.ok(d.model && d.text.includes("[withheld]") && !/CHL-A|AST-50676/.test(d.text), d.text);
  assert.deepEqual(d.citations.map((x) => x.id), ["SEN-HLP-B-vib_de"]);
  assert.ok(!c.calls[0].tools.some((t) => t.name === "put_on_board") && c.calls[0].messages[0].content.endsWith(`Question: ${DRAFT_QUESTION}`));
});
test("what Claude reads names no person: an @Full Name, an id, a bare first name or surname is withheld in the question and the board; the stored question keeps a member's name", async () => {
  const b = board("P-028", "AST-85704"), calls = [], p = ont.get("P-008"), [first, ...rest] = p.name.split(" "), last = rest.join(" ");
  upd(b, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: `Ask ${first.toLowerCase()} or ${last} about it` } } });
  const q = `@${p.name} (${p.id}) what did ${first} find?`;
  const r = await agent(scripted([put([]), said("ok [SEN-HLP-B-vib_de]")], calls)).ask(as("P-028"), b.id, q);
  const sent = calls[0].messages[0].content;
  for (const x of [p.name, first, last, p.id]) assert.ok(!sent.toLowerCase().includes(x.toLowerCase()), x);
  assert.match(sent, /\nc\d+ note: Ask \[withheld\] or \[withheld\] about it\n/);
  assert.ok(sent.endsWith("Question: @[withheld] ([withheld]) what did [withheld] find?"), sent.slice(-120));
  assert.equal(ont.get(b.id).cards.find((c) => c.id === r.chatId).opts.turns.at(-1).question, q);
});
test("Claude off, a chart request's short and stop words name no sensor", () => {
  const v = ont.view(as("P-028"));
  assert.deepEqual(proposalsFor("chart in the last hour", "x [SEN-CR1-in] [SEN-RAW-turb]", v), []);
  assert.deepEqual(proposalsFor("chart the reservoir 1 inflow in the last hour", "x [SEN-CR1-in] [SEN-RAW-turb]", v), [{ kind: "trend", ids: ["SEN-CR1-in"], window: "4h" }]);
});
