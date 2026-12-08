// Board memory in the KG tools (Industrial Canvas plan, phase 4, Task 4.4, rulings 4 and 11; spec §6.7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools, withholdIds } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { citeContext } from "../src/kg/grade.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const sys = createSystem({ seed: 7 }), { ont } = sys;
const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel: sys.tel });
const tool = (name) => tools.find((t) => t.name === name);
const as = (id) => ({ kind: "person", id, clearance: ont.get(id).clearance });
const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(who) });
const board = (who, originId) => ont.get(act("create_board", originId ? { originId } : {}, who).decision.objects[0]);
const upd = (b, op, who = "P-028") => act("update_board", { boardId: b.id, version: ont.get(b.id).version, op }, who);
const docs = (who, input) => tool("documents").run(input, as(who)), cites = (r) => r.items.map((i) => i.cite);

test("documents finds a board's conclusion, notes and comments at the reader's level; archived is marked; deleted is gone", async () => {
  const b = board("P-028", "AST-85704");
  const note = upd(b, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-NOTE DE bearing" } } }).decision.params.id;
  upd(b, { op: "archive_card", id: note });
  const c1 = act("comment_on_board", { boardId: b.id, text: "ZEBRA-CMT check grease" }, "P-028").decision.objects[0];
  act("archive_comment", { boardId: b.id, commentId: c1 }, "P-028");
  act("close_board", { boardId: b.id, conclusion: "ZEBRA-END replace the DE bearing" }, "P-028");
  const r = await docs("P-029", { q: "ZEBRA" });
  assert.deepEqual(cites(r).filter((c) => c.startsWith(b.id) || c === c1).sort(), [`${b.id}#${note}`, `${b.id}#conclusion`, c1].sort());
  assert.deepEqual(r.items.filter((i) => i.boardId === b.id).map((i) => i.archived).sort(), [false, true, true]);
  assert.equal(r.items.find((i) => i.cite === `${b.id}#conclusion`).type, "BoardConclusion");
  for (const aboutId of ["AST-85704", "POS-HLP-B", b.id]) assert.ok(cites(await docs("P-029", { aboutId, q: "ZEBRA-END" })).includes(`${b.id}#conclusion`), aboutId);
  const s = board("P-008", "AST-50676");
  act("close_board", { boardId: s.id, conclusion: "ZEBRA-SUP" }, "P-008");
  assert.deepEqual([cites(await docs("P-028", { q: "ZEBRA-SUP" })), cites(await docs("P-008", { q: "ZEBRA-SUP" }))], [[], [`${s.id}#conclusion`]]);
  act("delete_board", { boardId: b.id }, "P-028");
  assert.ok(!JSON.stringify(await docs("P-029", { q: "ZEBRA" })).includes(b.id));
});

test("answer cards are not searched, so the agent never cites itself", async () => {
  const b = board("P-028", "AST-85704");
  const card = { kind: "answer", ref: { ids: [] }, opts: { question: "ZEBRA-ANS why?", text: "ZEBRA-ANS the bearing", citations: [], model: null, level: "technician", by: "P-028", at: sys.tel.now(), commentId: null } };
  ont.upsert({ ...ont.get(b.id), cards: [...ont.get(b.id).cards, { id: "c99", x: 0, y: 0, w: 380, h: 300, ...card }] });   // server-made in 4.6
  assert.deepEqual(cites(await docs("P-028", { q: "ZEBRA-ANS" })), []);
  act("delete_board", { boardId: b.id }, "P-028");
});

test("read gives a board passage in full; neighbors finds a board by its cards until it is raised", async () => {
  const b = board("P-028", "AST-85704");
  act("close_board", { boardId: b.id, conclusion: "ZEBRA-READ " + "x".repeat(300) }, "P-028");
  const r = await tool("read").run({ chunkId: `${b.id}#conclusion` }, as("P-029"));
  assert.deepEqual([r.found, r.text.length, r.cite], [true, 311, `${b.id}#conclusion`]);
  const n = await tool("neighbors").run({ id: "WO-26043" }, as("P-029"));
  assert.ok(n.items.some((i) => i.id === b.id && i.rel === "ABOUT" && i.dir === "in" && i.type === "Board"));
  act("reopen_board", { boardId: b.id }, "P-028");
  upd(b, { op: "set_level", level: "supervisor" }, "P-008");
  assert.ok(!(await tool("neighbors").run({ id: "WO-26043" }, as("P-029"))).items.some((i) => i.id === b.id));
  assert.deepEqual(await tool("read").run({ chunkId: `${b.id}#conclusion` }, as("P-029")), { found: false });
});

test("read gives a note, live or archived, and a comment", async () => {
  const b = board("P-028", "AST-85704");
  const note = upd(b, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-RN grease the DE bearing" } } }).decision.params.id;
  const c = act("comment_on_board", { boardId: b.id, text: "ZEBRA-RC done" }, "P-028").decision.objects[0];
  const rd = (id) => tool("read").run({ chunkId: id }, as("P-029"));
  assert.deepEqual(await rd(`${b.id}#${note}`), { found: true, id: b.id, boardId: b.id, heading: ont.get(b.id).title, text: "ZEBRA-RN grease the DE bearing", archived: false, cite: `${b.id}#${note}` });
  upd(b, { op: "archive_card", id: note });
  assert.equal((await rd(`${b.id}#${note}`)).archived, true);
  assert.deepEqual([(await rd(c)).text, (await rd(c)).cite], ["ZEBRA-RC done", c]);
  assert.deepEqual(await rd(`${b.id}#conclusion`), { found: false });   // open: no conclusion yet
  assert.deepEqual(await rd(`${b.id}#c1`), { found: false });           // a sheet card, not a note
});

test("withholdIds hides ids above the view; the grader resolves board cites", () => {
  assert.equal(withholdIds(ont, ont.view(as("P-028")), "see AST-50676 and AST-85704, ask P-008"), "see [withheld] and AST-85704, ask [withheld]");
  const b = board("P-028", "AST-85704"); act("close_board", { boardId: b.id, conclusion: "done" }, "P-028");
  const note = ont.get(b.id).cards.length;   // no notes yet: c<n> for a sheet card does not resolve
  const ctx = citeContext(ont, {});
  assert.deepEqual([ctx.exists(`${b.id}#conclusion`), ctx.exists(`${b.id}#c99`), ctx.exists(`${b.id}#c${note}`), ctx.visible(`${b.id}#conclusion`, "P-028")], [true, false, false, true]);
});

test("withholdIds also hides a hidden object's tag and name, whole tokens only, never short or visible ones", () => {
  const tech = ont.view(as("P-028")), sup = ont.view(as("P-008"));
  const w = (view, s) => withholdIds(ont, view, s);
  assert.equal(w(tech, "dose on CHL-A (Chlorinator A), chl-a and chlorinator a"), "dose on [withheld] ([withheld]), [withheld] and [withheld]");
  assert.equal(w(sup, "dose on CHL-A (Chlorinator A)"), "dose on CHL-A (Chlorinator A)");   // the supervisor sees Z06
  assert.equal(w(tech, "HLP-B and High-lift pump B run"), "HLP-B and High-lift pump B run");   // visible
  assert.equal(w(tech, "CHL-AB and chlorinator alpha and Chlorinators"), "CHL-AB and chlorinator alpha and Chlorinators");   // not whole tokens
  ont.upsert({ id: "AST-T-SHORT", type: "Asset", tag: "AB", name: "pH", minClearance: "manager" });
  try { assert.equal(w(tech, "AB set the pH"), "AB set the pH"); } finally { ont.remove("AST-T-SHORT"); }
  assert.equal(w(tech, "ask Werner Jacobs"), "ask [withheld]");   // a person's name, as their id
});

test("get on a board gives its header only: its notes, chat turns and docs are passages, read by cite with documents and read", async () => {
  const b = board("P-028", "AST-85704");
  upd(b, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-HDR grease gun empty" } } });
  const r = await tool("get").run({ id: b.id }, as("P-029"));
  assert.deepEqual(Object.keys(r.item).sort(), ["aboutIds", "cite", "id", "level", "origin", "passages", "status", "title", "type"]);
  assert.deepEqual([r.item.id, r.item.level, r.item.status, r.item.cite, r.item.aboutIds.includes("WO-26043")], [b.id, "technician", "open", b.id, true]);
  assert.match(r.item.passages, /documents/);
  assert.ok(!JSON.stringify(r).includes("ZEBRA-HDR"));
});
