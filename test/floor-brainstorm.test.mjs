// Brainstorm on a board (floor story plan, Task 9; design §5): "@agent brainstorm <topic>" puts at most four cited idea
// cards up, from read-only specialist runs as the board and KG search, and lists what closed boards already tried.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { createSiteAgent } from "../src/site-agent.mjs";
import { createBoardAgent, CAP_REFUSAL, ASK_LIMIT } from "../src/board-agent.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER", "WWOS_GEMINI_API_KEY", "WWOS_GEMINI_PROVIDER", "WWOS_EMBED_URL"]) delete process.env[k];

const sys = createSystem({ seed: 7 }), { ont } = sys;
const as = (id) => ({ kind: "person", id, clearance: ont.get(id).clearance, role: ont.get(id).role });
const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(who) });
const board = (who, originId) => ont.get(act("create_board", originId ? { originId } : {}, who).decision.objects[0]);
const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel: sys.tel, crosswalk: {}, index: sys.index });
let day = "2026-10-14";
const agent = (client = null) => createBoardAgent({ ont, tel: sys.tel, actions: sys.actions, siteAgent: createSiteAgent({ ont, tel: sys.tel, tools, client }), runtime: sys.runtime, tools, today: () => day });
const scripted = (replies, calls = []) => ({ calls, beta: { messages: { create: async (req) => { calls.push(structuredClone(req)); return replies[Math.min(calls.length, replies.length) - 1]; } } } });
const put = (cards) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "p1", name: "put_on_board", input: { cards } }] });
const said = (text) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const ideasOn = (b, made) => ont.get(b.id).cards.filter((c) => made.includes(c.id) && c.kind === "idea");
const TOPIC = "brainstorm how to stop HLP-B soft foot";
// a note only P-028 may read, about the same soft foot: a board never sees it, so no card may carry it
ont.upsert({ id: "KN-ZEBRA", type: "KnowledgeNote", text: "ZEBRA-AUD soft foot on HLP-B: shim the motor feet", assetId: "AST-85704", authorId: "P-028", verified: [{ by: "P-012" }], status: "stable", audience: ["P-028"], minClearance: "technician" });

const listen = async (s) => { await new Promise((r) => s.listen(0, r)); return `http://127.0.0.1:${s.address().port}`; };
let srv;
after(() => srv?.close());

test(`"@agent brainstorm how to stop HLP-B soft foot" posts up to 4 cited idea cards`, async () => {
  const s2 = createSystem({ seed: 7 }), calls = [];
  const client = scripted([put([
    { kind: "idea", title: "Shim and re-torque the motor feet", text: "HLP-A had 0.15 mm soft foot under the NDE foot [FND-001]", takes: "Two hours with the pump isolated", approverRole: "maintenance supervisor" },
    { kind: "idea", title: "Check the baseplate grout", text: "The baseplate carries the motor [PRT-HLP-B-01]", takes: "A visual check", approverRole: "maintenance supervisor" },
    { kind: "idea", title: "Trend DE vibration after each start", text: "Vibration is the symptom [SEN-HLP-B-vib_de]", takes: "Nothing new", approverRole: "reliability engineer" },
    { kind: "idea", title: "Uncited guess", text: "Replace the whole pump", takes: "A new pump", approverRole: "works manager" }
  ]), said("Three ideas are on the board [AST-85704].")], calls);
  srv = createServer(s2, { siteAgentClient: client });
  const base = await listen(srv);
  const hdr = { "content-type": "application/json", "x-acting-user": "P-028" };
  const b = await (await fetch(`${base}/api/boards`, { method: "POST", headers: hdr, body: JSON.stringify({ originId: "AST-85704" }) })).json();
  const c = await (await fetch(`${base}/api/boards/${b.id}/comments`, { method: "POST", headers: hdr, body: JSON.stringify({ text: `@agent ${TOPIC}` }) })).json();
  assert.ok(!c.askError, c.askError);
  const ideas = s2.ont.get(b.id).cards.filter((x) => c.answer.made.includes(x.id) && x.kind === "idea");
  assert.equal(ideas.length, 3, "the uncited idea is dropped");
  assert.ok(ideas.length <= 4);
  for (const i of ideas) {
    assert.ok(i.opts.cites.length >= 1 && typeof i.opts.approverRole === "string" && i.opts.approverRole && typeof i.opts.takes === "string" && i.opts.title, JSON.stringify(i.opts));
  }
  assert.ok(calls[0].tools.find((t) => t.name === "put_on_board").input_schema.properties.cards.items.properties.kind.enum.includes("idea"));
});

test("brainstorm runs specialists as the board, not as the asker", async () => {
  const b = board("P-028", "AST-85704"), runs0 = sys.runtime.runs().length;
  assert.ok(ont.view(as("P-028")).get("KN-ZEBRA"), "P-028 can read the note");
  const r = await agent().ask(as("P-028"), b.id, TOPIC);
  const kids = sys.runtime.runs().slice(runs0).filter((x) => x.trigger?.from === b.id);
  assert.ok(kids.length >= 2 && kids.length <= 4, `${kids.length} specialists`);
  assert.ok(kids.every((x) => x.actingUserId.startsWith("BOARD:") && x.preview), JSON.stringify(kids.map((x) => x.actingUserId)));
  // Claude on: an idea citing only the hidden note never lands, and nothing of it reaches any card
  const leak = scripted([put([{ kind: "idea", title: "From the note", text: "As the note says [KN-ZEBRA]", takes: "x", approverRole: "y" }]), said("One idea [AST-85704].")]);
  const r2 = await agent(leak).ask(as("P-028"), b.id, TOPIC, { chatId: r.chatId });
  const all = JSON.stringify(ont.get(b.id).cards);
  assert.ok(!all.includes("KN-ZEBRA") && !all.includes("ZEBRA-AUD"), "the audience-bound note never appears on the board");
  assert.equal(ideasOn(b, r2.made).length, 0);
});

test("ideas are cards, not proposals", async () => {
  const b = board("P-028", "AST-85704"), props = ont.list("Proposal").length, drafts = ont.list("Draft").length;
  const r = await agent().ask(as("P-028"), b.id, TOPIC);
  assert.ok(ideasOn(b, r.made).length >= 1);
  assert.equal(ont.list("Proposal").length, props);
  assert.equal(ont.list("Draft").length, drafts);
});

test("already-tried lists ideas from closed boards on the same topic", async () => {
  const a = board("P-028", "AST-85704");
  const ra = await agent().ask(as("P-028"), a.id, TOPIC);
  const titles = ideasOn(a, ra.made).map((c) => c.opts.title);
  assert.ok(titles.length);
  act("close_board", { boardId: a.id, conclusion: "Shimmed the feet; it came back" }, "P-028");
  const other = board("P-028", "AST-30819");
  act("close_board", { boardId: other.id, conclusion: "ZEBRA-OTHER unrelated" }, "P-028");
  const b = board("P-028", "AST-85704");
  const r = await agent().ask(as("P-028"), b.id, TOPIC);
  const turn = ont.get(b.id).cards.find((c) => c.id === r.chatId).opts.turns.at(-1);
  assert.deepEqual(r.tried, turn.tried);
  assert.ok(turn.tried.some((t) => t.boardId === a.id && titles.includes(t.text)), JSON.stringify(turn.tried));
  assert.ok(!turn.tried.some((t) => t.boardId === other.id), "a board about other things is no earlier try");
});

test("an earlier board raised above this one takes the turn that listed it and any idea quoting it (ruling 15)", async () => {
  day = "2026-10-19";
  const a = board("P-028", "AST-85704");
  act("close_board", { boardId: a.id, conclusion: "ZEBRA-TRIED shimmed the feet" }, "P-028");
  const b = board("P-028", "AST-85704");
  const quoting = scripted([put([{ kind: "idea", title: "Not shims again", text: `Shims were tried [${a.id}#conclusion]`, takes: "x", approverRole: "y" }]), said("One idea.")]);
  const r = await agent(quoting).ask(as("P-028"), b.id, TOPIC);
  assert.ok(ont.get(b.id).cards.find((c) => c.id === r.chatId).opts.turns.at(-1).tried.some((t) => t.boardId === a.id));
  assert.equal(ideasOn(b, r.made).length, 1);
  act("reopen_board", { boardId: a.id }, "P-028");
  act("update_board", { boardId: a.id, version: ont.get(a.id).version, op: { op: "set_level", level: "supervisor" } }, "P-008");
  const now = JSON.stringify(ont.get(b.id));
  assert.ok(!now.includes(a.id) && !now.includes("ZEBRA-TRIED"), "nothing of the raised board is left below it");
});

test("the 30-asks cap applies", async () => {
  day = "2026-10-20";
  const g = agent(), b = board("P-029", "AST-85704"), me = as("P-029");
  let chatId = null;
  for (let i = 0; i < ASK_LIMIT - 1; i++) chatId = (await g.ask(me, b.id, `q${i}?`, { chatId })).chatId;
  await g.ask(me, b.id, TOPIC, { chatId });
  await assert.rejects(g.ask(me, b.id, TOPIC, { chatId }), (e) => e.status === 429 && e.message === CAP_REFUSAL);
});

test("no Claude: deterministic idea cards from would-be outputs", async () => {
  day = "2026-10-21";
  const b = board("P-028", "AST-85704");
  const r = await agent().ask(as("P-028"), b.id, TOPIC);
  const ideas = ideasOn(b, r.made), turn = ont.get(b.id).cards.find((c) => c.id === r.chatId).opts.turns.at(-1);
  assert.equal(turn.model, null);
  assert.ok(ideas.length >= 1 && ideas.length <= 4);
  assert.ok(ideas.every((i) => i.opts.cites.length >= 1 && i.opts.approverRole && i.opts.takes && i.opts.title));
  assert.ok(ideas.some((i) => i.opts.cites.some((c) => /^RUN-/.test(c.id))), "an idea from a specialist's would-be output cites its run");
  assert.ok(ideas.some((i) => i.opts.cites.some((c) => c.id === "FND-001")), "an idea from a verified note");
});

test("a client cannot add an idea card itself", () => {
  const b = board("P-028", "AST-85704");
  const r = act("update_board", { boardId: b.id, version: ont.get(b.id).version, op: { op: "add_card", card: { kind: "idea", ref: { ids: [] }, opts: { title: "x", text: "y", cites: [], takes: "", approverRole: "" } } } }, "P-028");
  assert.notEqual(r.status, "done");
});

test("web: madeText names idea cards and what was tried; the idea card shows what it takes and who approves", async () => {
  const { madeText, ideaHtml, triedHtml } = await import("../web/board-agent.js");
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  assert.equal(madeText(["c8"], [{ id: "c8", kind: "idea" }], { idea: "idea" }, [{ text: "t", boardId: "BRD-1" }]), "Put on the board: idea c8; 1 tried on earlier boards");
  assert.equal(madeText([], [], {}, []), "");
  const h = ideaHtml({ opts: { title: "Shim <it>", text: "Do [FND-001]", cites: [{ id: "FND-001", label: "Finding" }], takes: "2 h", approverRole: "maintenance supervisor" } }, esc);
  assert.ok(h.includes("Shim &#60;it&#62;") && h.includes("2 h") && h.includes("maintenance supervisor") && h.includes("FND-001"));
  assert.match(triedHtml([{ text: "Shimmed", boardId: "BRD-1" }], esc), /Already tried[\s\S]*Shimmed[\s\S]*#\/board\/BRD-1/);
  assert.equal(triedHtml([], esc), "");
});
