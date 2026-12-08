// Phase 4 review round 5: a mid-run change counts only for what the board could see at the start (no oracle for hidden
// boards), card cites read c07 as c7, a raise/delete clears a lower board's origin it hides, and the chat's cite text.
for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { createSiteAgent, canonCite } from "../src/site-agent.mjs";
import { createBoardAgent } from "../src/board-agent.mjs";
import { canPick, citeText, answerHtml } from "../web/board.js";

const sys = createSystem({ seed: 7 }), { ont } = sys;
const as = (id) => ({ kind: "person", id, clearance: ont.get(id).clearance });
const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(who) });
const board = (who) => ont.get(act("create_board", { originId: "AST-85704" }, who).decision.objects[0]);
const upd = (id, op, who = "P-028") => act("update_board", { boardId: id, version: ont.get(id).version, op }, who);
const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel: sys.tel, crosswalk: {} });
let script = [];
const calls = [];
const client = { beta: { messages: { create: async (req) => { calls.push(req); const r = script.shift(); return typeof r === "function" ? r() : r; } } } };
const site = createSiteAgent({ ont, tel: sys.tel, tools, client });
const agent = createBoardAgent({ ont, tel: sys.tel, actions: sys.actions, siteAgent: site, today: () => "2026-11-20" });
const said = (text) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const go = (p) => p.then(() => "landed", (e) => String(e.status));
const lastTurn = (b) => ont.get(b).cards.find((c) => c.kind === "chat")?.opts.turns.at(-1);
const hidden = () => { const h = board("P-001"); upd(h.id, { op: "set_level", level: "manager" }, "P-001"); return h; };

test("a hidden board touched mid-run lands with its cite withheld: no 409 to tell it exists", async () => {
  const Y = board("P-028"), H = hidden();
  script = [async () => { upd(H.id, { op: "add_card", card: { kind: "note", opts: { text: "t" } } }, "P-001"); return said(`x [${H.id}#c1] y`); }];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "q?")), "landed");
  assert.ok(!lastTurn(Y.id).text.includes(H.id) && !lastTurn(Y.id).citations.some((c) => c.id.startsWith(H.id)));
});

test("a hidden board created, or a hidden comment posted, mid-run lands", async () => {
  const Y = board("P-028"), H = hidden();
  script = [async () => { const n = board("P-001"); upd(n.id, { op: "set_level", level: "manager" }, "P-001"); return said(`see [${n.id}]`); }];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "q?")), "landed");
  script = [async () => { act("comment_on_board", { boardId: H.id, text: "secret talk" }, "P-001"); return said(`see [${ont.list("BoardComment").at(-1).id}]`); }];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "q?")), "landed");
});

test("the draft path: a hidden board touched mid-run gives a draft, not a 409", async () => {
  const Y = board("P-028"), H = hidden();
  script = [async () => { upd(H.id, { op: "add_card", card: { kind: "note", opts: { text: "t" } } }, "P-001"); return said(`Decided [${H.id}#c1].`); }];
  assert.equal(await go(agent.draftConclusion(as("P-028"), Y.id)), "landed");
});

test("a board visible at the start and raised mid-run still refuses the turn", async () => {
  const Y = board("P-028"), V = board("P-001");
  script = [async () => { upd(V.id, { op: "set_level", level: "manager" }, "P-001"); return said(`see [${V.id}]`); }];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "q?")), "409");
  const W = board("P-001"); script = [async () => { upd(W.id, { op: "set_level", level: "manager" }, "P-001"); return said(`Decided [${W.id}].`); }];
  assert.equal(await go(agent.draftConclusion(as("P-028"), Y.id)), "409");
});

test("a zero-padded card cite is that card: c07 is c7, no false 409 when its board is touched", async () => {
  assert.equal(canonCite("brd-00012#c07"), "BRD-00012#c7");
  assert.equal(canonCite("BRD-00012@C010"), "BRD-00012#c10");
  const Y = board("P-028"), V = board("P-028");
  script = [async () => { upd(V.id, { op: "add_card", card: { kind: "note", opts: { text: "t" } } }); return said(`see [${V.id}#c01]`); }];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "q?")), "landed");
  assert.ok(lastTurn(Y.id).citations.some((c) => c.id === `${V.id}#c1`));
});

test("a raise clears a lower board's origin that names a quoting Answer, and its ABOUT link", () => {
  const B = board("P-008"); upd(B.id, { op: "add_card", card: { kind: "note", opts: { text: "BNOTE" } } }, "P-008");
  ont.upsert({ id: "ANS-801", type: "Answer", minClearance: "technician", answer: "q", citations: [{ id: `${B.id}#c${ont.get(B.id).cardSeq}` }] });
  const L = board("P-028");
  ont.upsert({ ...ont.get(L.id), origin: { id: "ANS-801", type: "Answer" } }); ont.link(L.id, "ABOUT", "ANS-801"); // as before 878f573
  assert.equal(upd(B.id, { op: "set_level", level: "supervisor" }, "P-008").status, "done");
  assert.equal(ont.get(L.id).origin, null);
  assert.ok(!ont.links(L.id, { rel: "ABOUT", dir: "out" }).some((l) => l.to === "ANS-801"));
});

test("+ Record offers no stored Answer or Snapshot, like Add to board", () => {
  for (const type of ["Answer", "ProjectSnapshot"]) assert.ok(!canPick("record", { type }), type);
  assert.ok(canPick("record", { type: "WorkOrder" }));
});

test("a cite bracket shows its short label, or the bare id without the range, still marked", () => {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[c]};`);
  const id = "SEN-HLP-B-temp_de@2026-10-07T06:44:00Z..2026-10-14T06:45:00.000Z";
  const out = citeText(esc(`Rising [${id}] and [SEN-X@2026-10-07..2026-10-08; WO-1] but [withheld].`), [{ id, label: "DE bearing temperature · 7 d" }, { id: "SEN-X@2026-10-07..2026-10-08" }], esc);
  assert.ok(!out.replace(/<[^>]*>/g, "").includes("2026-10-07T06:44"), out); // the full id stays only as the title
  assert.ok(out.includes(`<span class="bcite"`) && out.includes("[DE bearing temperature · 7 d]"), out);
  assert.ok(out.includes("[SEN-X; WO-1]") && out.includes("[withheld]"), out);
  const html = answerHtml({ opts: { by: "P-028", question: "q", text: `see [${id}]`, citations: [{ id, label: "DE <temp>" }] } }, { esc, nameOf: (x) => x, cards: [] });
  const para = html.match(/<p class="banswer-t">.*?<\/p>/)[0];
  assert.ok(para.includes("[DE &lt;temp&gt;]") && !para.replace(/<[^>]*>/g, "").includes("06:44:00Z.."), para);
  // the web mirror reads a zero-padded card cite as the server does
  assert.ok(citeText("[BRD-00012#c07]", [{ id: "BRD-00012#c7", label: "Note" }], esc).includes("[Note]"));
});

test("the board ask's system prompt says to claim only what put_on_board made this turn", async () => {
  const Y = board("P-028");
  calls.length = 0; script = [said("ok [SEN-RAW-turb]")];
  await agent.ask(as("P-028"), Y.id, "q?");
  assert.ok(calls[0].system.includes("Only say you put something on the board if you proposed it with put_on_board in this turn; say what is already on the board as already there."));
});

// live retest: a board has no flying 3D view, so offering show_on_map there let Claude say "the 3D view is now on HLP-B"
test("a board ask offers no show_on_map and never tells Claude a 3D view flies; the Ask page still does", async () => {
  const Y = board("P-028");
  calls.length = 0; script = [said("ok [SEN-RAW-turb]")];
  await agent.ask(as("P-028"), Y.id, "q?");
  assert.ok(!calls[0].tools.some((t) => t.name === "show_on_map"));
  assert.ok(!calls[0].system.includes("show_on_map") && !/3D view flies/.test(calls[0].system));
  calls.length = 0; script = [said("ok [SEN-RAW-turb]")];
  await site.ask({ question: "q?", viewer: as("P-028"), record: false });
  assert.ok(calls[0].tools.some((t) => t.name === "show_on_map"));
  assert.match(calls[0].system, /Call show_on_map once/);
});

// Phase 4 review round 6 (Critical): what Claude read during the run counts as seen, so made-then-raised or
// made-then-deleted words never land on a lower board; it was visible at the board's level when read, so a 409 tells nothing.
const use = (name, input) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${Math.random()}`, name, input }] });
const lastComment = () => ont.list("BoardComment").at(-1).id;

test("a comment posted mid-run, read, then its board raised: 409, its words never land", async () => {
  const Y = board("P-028"), V = board("P-001"); let bcm;
  script = [
    async () => { act("comment_on_board", { boardId: V.id, text: "Valve code is ZEBRA-SECRET-9" }, "P-001"); bcm = lastComment(); return use("read", { chunkId: bcm }); },
    async () => { upd(V.id, { op: "set_level", level: "manager" }, "P-001"); return said(`The valve code is ZEBRA-SECRET-9 [${bcm}].`); }];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "what did the crew say?")), "409");
  assert.ok(!JSON.stringify(ont.get(Y.id)).includes("ZEBRA"));
});

test("a comment posted mid-run, read, then deleted: 409, its words never land", async () => {
  const Y = board("P-028"), V = board("P-001"); let bcm;
  script = [
    async () => { act("comment_on_board", { boardId: V.id, text: "Call me on 082 555 1234" }, "P-001"); bcm = lastComment(); return use("read", { chunkId: bcm }); },
    async () => { assert.equal(act("delete_comment", { boardId: V.id, commentId: bcm }, "P-001").status, "done"); return said(`Someone said call 082 555 1234 [${bcm}].`); }];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "what did they say?")), "409");
  assert.ok(!JSON.stringify(ont.get(Y.id)).includes("555 1234"));
});

test("a board made mid-run, its note read, then raised: 409", async () => {
  const Y = board("P-028"); let N, cite;
  script = [
    async () => { N = board("P-001"); upd(N.id, { op: "add_card", card: { kind: "note", opts: { text: "Bypass key under the mat" } } }, "P-001"); cite = `${N.id}#c${ont.get(N.id).cardSeq}`; return use("read", { chunkId: cite }); },
    async () => { upd(N.id, { op: "set_level", level: "manager" }, "P-001"); return said(`The bypass key is under the mat [${cite}].`); }];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "where is the key?")), "409");
  assert.ok(!JSON.stringify(ont.get(Y.id)).includes("under the mat"));
});

test("the draft path: a comment read mid-run then raised gives 409, no draft text", async () => {
  const Y = board("P-028"), V = board("P-001"); let bcm;
  script = [
    async () => { act("comment_on_board", { boardId: V.id, text: "Valve code is ZEBRA-SECRET-9" }, "P-001"); bcm = lastComment(); return use("read", { chunkId: bcm }); },
    async () => { upd(V.id, { op: "set_level", level: "manager" }, "P-001"); return said(`Decided: valve code ZEBRA-SECRET-9 [${bcm}].`); }];
  assert.equal(await go(agent.draftConclusion(as("P-028"), Y.id)), "409");
});

// Phase 4 review round 7: the scrub is built when the turn lands, not when the run starts, and the draft reads the live board.
const titled = (who, title) => ont.get(act("create_board", { originId: "AST-85704", title }, who).decision.objects[0]);

test("a board read mid-run and raised: its title never lands on the lower board (ask)", async () => {
  const Y = board("P-028"), V = titled("P-001", "Operation Kestrel Shutdown");
  script = [async () => use("get", { id: V.id }), async () => { upd(V.id, { op: "set_level", level: "manager" }, "P-001"); return said("The crew is planning Operation Kestrel Shutdown next week [SEN-RAW-turb]."); }];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "what is planned?")), "landed");
  assert.ok(!lastTurn(Y.id).text.includes("Kestrel"), lastTurn(Y.id).text);
});

test("a board read mid-run and raised: its title never reaches the draft", async () => {
  const Y = board("P-028"), V = titled("P-001", "Project Osprey Layoffs");
  script = [async () => use("get", { id: V.id }), async () => { upd(V.id, { op: "set_level", level: "manager" }, "P-001"); return said("Decided after Project Osprey Layoffs review [SEN-RAW-turb]."); }];
  const d = await agent.draftConclusion(as("P-028"), Y.id);
  assert.ok(!d.text.includes("Osprey"), d.text);
});

test("a failed Claude draft falls back to the board as it is now: a quote removed mid-run is not in it", async () => {
  const Y = board("P-028"), V = board("P-008");
  upd(V.id, { op: "add_card", card: { kind: "note", opts: { text: "Pump bypass PIN is 7731" } } }, "P-008");
  script = [said(`V's note says the PIN is 7731 [${V.id}#c${ont.get(V.id).cardSeq}].`)];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "what does V say?")), "landed");
  script = [async () => { upd(V.id, { op: "set_level", level: "supervisor" }, "P-008"); throw Object.assign(new Error("overloaded"), { status: 529 }); }];
  const d = await agent.draftConclusion(as("P-028"), Y.id);
  assert.ok(!d.text.includes("7731"), d.text);
});

test("the board itself raised above the drafter mid-run: 404, as on the ask path", async () => {
  const Y = board("P-008");
  script = [async () => { upd(Y.id, { op: "set_level", level: "supervisor" }, "P-008"); throw new Error("x"); }];
  assert.equal(await go(agent.draftConclusion(as("P-028"), Y.id)), "404");
});

// a level is only raised (boards.mjs set_level), so a raise the asker can still see is the one case left
test("the board's own level raised mid-run: the turn is refused (409)", async () => {
  const Y = board("P-001");
  script = [async () => { upd(Y.id, { op: "set_level", level: "supervisor" }, "P-001"); return said("ok [SEN-RAW-turb]"); }];
  assert.equal(await go(agent.ask(as("P-001"), Y.id, "q?")), "409");
});

// Phase 4 review round 8: an @agent comment deleted mid-run takes its turn with it; a cut never drops a board cite it covers.
test("an @agent comment deleted while Claude answers: 409, its words never land (ruling 29)", async () => {
  const Y = board("P-028");
  act("comment_on_board", { boardId: Y.id, text: "@agent my locker combination is 4417, is HLP-B ok?" }, "P-028");
  const c = ont.get(lastComment());
  script = [async () => { assert.equal(act("delete_comment", { boardId: Y.id, commentId: c.id }, "P-028").status, "done"); return said("HLP-B looks fine [SEN-RAW-turb]."); }];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "my locker combination is 4417, is HLP-B ok?", { commentId: c.id })), "409");
  assert.ok(!JSON.stringify(ont.get(Y.id)).includes("4417"));
});

test("a doc cut at 8000 keeps the board cite its words came from, so a raise still takes it off the lower board", async () => {
  const Y = board("P-028"), V = board("P-001");
  upd(V.id, { op: "add_card", card: { kind: "note", opts: { text: "Bypass key under the mat" } } }, "P-001");
  const cite = `${V.id}#c${ont.get(V.id).cardSeq}`;
  const doc = `${"Filler sentence about turbidity. ".repeat(300).slice(0, 7975)} Key under the mat [${cite}].`;
  script = [async () => use("read", { chunkId: cite }), async () => use("put_on_board", { cards: [{ kind: "doc", text: doc }] }), said("Wrote a doc [SEN-RAW-turb].")];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "write a report")), "landed");
  assert.ok(ont.get(Y.id).cards.find((c) => c.kind === "answer").opts.citations.some((x) => x.id.startsWith(V.id)));
  upd(V.id, { op: "set_level", level: "manager" }, "P-001");
  assert.ok(!JSON.stringify(ont.get(Y.id)).includes("under the mat"));
});

test("a reply cut at 4000 keeps the board cite its words came from", async () => {
  const Y = board("P-028"), V = board("P-001");
  upd(V.id, { op: "add_card", card: { kind: "note", opts: { text: "Bypass key under the mat" } } }, "P-001");
  const cite = `${V.id}#c${ont.get(V.id).cardSeq}`;
  script = [async () => use("read", { chunkId: cite }), said(`${"Filler sentence about turbidity. ".repeat(130).slice(0, 3975)} Key under the mat [${cite}].`)];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "what is on V?")), "landed");
  upd(V.id, { op: "set_level", level: "manager" }, "P-001");
  assert.ok(!JSON.stringify(ont.get(Y.id)).includes("under the mat"));
});

// Phase 4 review round 9 (minor, cost): deleting your @agent comment mid-run spends the ask (ruling 7), it is your doing
test("an @agent comment deleted mid-run still counts against the asker's daily cap", async () => {
  const Y = board("P-028");
  act("comment_on_board", { boardId: Y.id, text: "@agent is HLP-B ok?" }, "P-028");
  const c = ont.get(lastComment()), before = agent.left(as("P-028"));
  script = [async () => { act("delete_comment", { boardId: Y.id, commentId: c.id }, "P-028"); return said("ok [SEN-RAW-turb]."); }];
  assert.equal(await go(agent.ask(as("P-028"), Y.id, "is HLP-B ok?", { commentId: c.id })), "409");
  assert.equal(agent.left(as("P-028")), before - 1);
});
