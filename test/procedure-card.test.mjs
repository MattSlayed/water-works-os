// Plan 2026-11-20 Phase B3 (rulings 8–10): the chips, the procedure card and Start job as the person.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { applyOp, KINDS, SIZE } from "../src/boards.mjs";
import { boardPreface } from "../src/board-agent.mjs";
import { CHIPS, chipSubject, chipCard, procedureRows, procedureHtml, sparesHtml, jobChoice } from "../web/board-agent.js";
import { BADGE, canPick, menuItems, SIZE as WEB_SIZE } from "../web/board.js";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const sys = createSystem({ seed: 7 }), { ont } = sys;
const at = "2026-10-14T06:00:00.000Z", sup = { id: "P-008", clearance: "supervisor" };
const B = (x = {}) => ({ id: "BRD-T", type: "Board", title: "t", minClearance: "technician", status: "open", version: 3, cardSeq: 0, cards: [], arrows: [], archived: [], origin: null, ...x });
const add = (card, b = B()) => applyOp(ont, b, { op: "add_card", card }, { actor: sup, at, version: b.version });
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

test("procedure is a card kind of its own size, on the server and in the browser", () => {
  assert.ok(KINDS.includes("procedure"));
  assert.deepEqual(WEB_SIZE.procedure, SIZE.procedure);
  assert.equal(BADGE.procedure, "procedure");
  assert.ok(canPick("procedure", { type: "Asset" }) && !canPick("procedure", { type: "WorkOrder" }));
  const m = menuItems(null, true);
  assert.deepEqual(m.at(-1), { id: "add:procedure", label: "Add procedure…", disabled: false });
});

test("a procedure card is the asset's released procedure and its asset, at the board's level", () => {
  const b = add({ kind: "procedure", ref: { ids: ["PRC-CENTRIFUGAL_PUMP-v3", "AST-85704"] } });
  assert.deepEqual([b.cards[0].kind, b.cards[0].ref.ids, b.cards[0].w, b.cards[0].h], ["procedure", ["PRC-CENTRIFUGAL_PUMP-v3", "AST-85704"], ...SIZE.procedure]);
  assert.throws(() => add({ kind: "procedure", ref: { ids: ["PRC-CENTRIFUGAL_PUMP-v3"] } }), /a procedure card is one procedure and its asset/);
  assert.throws(() => add({ kind: "procedure", ref: { ids: ["AST-85704", "PRC-CENTRIFUGAL_PUMP-v3"] } }), /a procedure card is one procedure and its asset/);
  assert.throws(() => add({ kind: "procedure", ref: { ids: ["PRC-BLOWER-v3", "AST-85704"] } }), /PRC-BLOWER-v3 is not HLP-B's procedure/);
  // CHL-A sits at supervisor: nothing above the board's level goes on a card
  assert.throws(() => add({ kind: "procedure", ref: { ids: ["PRC-DOSING_PUMP-v3", "AST-50676"] } }), /CHL-A needs supervisor; this board is technician/);
  assert.equal(add({ kind: "procedure", ref: { ids: ["PRC-DOSING_PUMP-v3", "AST-50676"] } }, B({ minClearance: "supervisor" })).cards.length, 1);
});

const withServer = async (fn) => {
  const s = createSystem({ seed: 7 }), srv = createServer(s);
  await new Promise((r) => srv.listen(0, r));
  const call = async (path, { as = "P-028", method = "GET", body } = {}) => {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method, headers: { "x-acting-user": as, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  try { await fn({ s, call }); } finally { srv.close(); }
};

test("GET /api/assets/:id/context is the asset_context tool at the caller's view: a tag works, no person is named", async () => withServer(async ({ s, call }) => {
  const r = await call("/api/assets/HLP-B/context");
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.asset.id, r.json.procedure.id, r.json.brief.workOrderId], ["AST-85704", "PRC-CENTRIFUGAL_PUMP-v3", "WO-26043"]);
  assert.deepEqual(r.json.procedure.steps[1].requires, { permit: true, isolation: true, reading: null }); // step 2 takes the isolation (fix wave 3, V1)
  const text = JSON.stringify(r.json);
  for (const p of s.ont.list("Person")) { assert.ok(!text.includes(p.name), p.name); assert.ok(!new RegExp(`\\b${p.id}\\b`).test(text), p.id); }
  assert.match(text, /SOP revision C, confirmed\)/); // review 1, M2: the builder names no confirmer, so nothing is left to withhold
  // above the caller, or above the level asked for, is not found
  assert.equal((await call("/api/assets/AST-50676/context")).status, 404);
  assert.equal((await call("/api/assets/AST-50676/context", { as: "P-008" })).status, 200);
  assert.equal((await call("/api/assets/AST-50676/context?level=technician", { as: "P-008" })).status, 404);
  assert.equal((await call("/api/assets/NOPE/context")).status, 404);
}));

test("the five chips: none calls Claude; Safety pack is enabled since Phase C", () => {
  assert.deepEqual(CHIPS.map((c) => c.label), ["What is the SOP for this?", "Create a list of instructions", "Safety pack", "Past jobs", "Spares"]);
  assert.deepEqual(CHIPS.filter((c) => c.disabled), []);
  // the helpers are pure; the board's chip reads the asset's context and adds a card, never asking the agent
  const helpers = readFileSync(new URL("../web/board-agent.js", import.meta.url), "utf8");
  assert.ok(!/\bapi\(|fetch\(/.test(helpers.slice(helpers.indexOf("export const CHIPS"), helpers.indexOf("// onTurn(reply)"))));
  const board = readFileSync(new URL("../web/board.js", import.meta.url), "utf8"), chip = board.slice(board.indexOf("async function chipAdd"), board.indexOf("// ---- the agent's cards"));
  assert.match(chip, /\/context\?level=/);
  assert.ok(!/\/ask\b/.test(chip));
});

test("a board's chips are about its origin asset or position, else an asset on a card", () => {
  assert.equal(chipSubject(B({ origin: { id: "AST-85704", type: "Asset" } })), "AST-85704");
  assert.equal(chipSubject(B({ origin: { id: "POS-HLP-B", type: "Position" } })), "POS-HLP-B");
  assert.equal(chipSubject(B({ origin: { id: "WO-26043", type: "WorkOrder" }, cards: [{ kind: "record", ref: { ids: ["WO-26043"] } }, { kind: "model3d", ref: { ids: ["POS-HLP-B"] } }] })), "POS-HLP-B");
  assert.equal(chipSubject(B({ cards: [{ kind: "procedure", ref: { ids: ["PRC-X", "AST-1"] } }] })), "AST-1");
  assert.equal(chipSubject(B({ cards: [{ kind: "spec", ref: { ids: ["AST-2"] } }] })), "AST-2");
  assert.equal(chipSubject(B({ cards: [{ kind: "note", ref: { ids: [] } }] })), null);
});

test("what each chip puts on a board", () => {
  const ctx = { asset: { id: "AST-85704" }, procedure: { id: "PRC-CENTRIFUGAL_PUMP-v3" },
    parts: [{ id: "PRT-1", stock: { source: "Part", onHand: 2, reserved: 0 } }, { id: "PRT-2", stock: { source: "StockItem", stockItemId: "STK-4101", onHand: 1, reserved: 0, bin: "A1", leadDays: 14 } }] };
  const wos = [{ id: "WO-1", state: "closed", closed: "2026-03-03" }, { id: "WO-2", state: "open" }, { id: "WO-3", state: "closed", closed: "2026-07-18" },
    { id: "WO-4", state: "closed", closed: "2026-07-10" }, { id: "WO-5", state: "closed", closed: "2025-01-01" }, { id: "WO-6", state: "closed", closed: "2026-08-01", audience: ["P-1"] }];
  const card = { kind: "procedure", ref: { ids: ["PRC-CENTRIFUGAL_PUMP-v3", "AST-85704"] } };
  assert.deepEqual(chipCard("sop", ctx), card);
  assert.deepEqual(chipCard("steps", ctx), card);
  assert.deepEqual(chipCard("past", ctx, wos), { kind: "record", ref: { ids: ["WO-3", "WO-4", "WO-1"] } });
  assert.deepEqual(chipCard("spares", ctx), { kind: "record", ref: { ids: ["PRT-1", "STK-4101"] } });
  assert.equal(chipCard("sop", { ...ctx, procedure: null }), null);
  assert.equal(chipCard("past", ctx, []), null);
  assert.deepEqual(chipCard("safety", ctx), { kind: "safety", ref: { ids: ["AST-85704"] } }); // Phase C ruling 4
  assert.equal(chipCard("spares", { ...ctx, parts: Array.from({ length: 25 }, (_, i) => ({ id: `P${i}`, stock: { source: "Part" } })) }).ref.ids.length, 20);
});

test("procedure rows: hazard, PERMIT and ISOLATION flags, minutes, and the step's spec band and latest reading", () => {
  const proc = { steps: [
    { step: 1, text: "Confirm the permit", hazard: "LOTO", requires: { permit: true, isolation: true, reading: null }, expectedMinutes: 10 },
    { step: 2, text: "Record <vibration>", hazard: null, requires: { permit: false, isolation: false, reading: null }, expectedMinutes: null },
    { step: 7, text: "Measure the DE bore", hazard: null, requires: { permit: true, isolation: false, reading: { partName: "Bearing housing", measure: "DE bore diameter", unit: "mm" } }, expectedMinutes: 25 }] };
  const specs = [{ step: 7, measure: "DE bore diameter", unit: "mm", lo: 110, hi: 110.035, target: null, latest: { value: 110.04, unit: "mm", at: "2026-07-18T08:00:00Z" } }, { step: 10, measure: "x", unit: "mm", lo: 0, hi: 1, latest: null }];
  const rows = procedureRows(proc, specs, { steps: [{ step: 1, state: "done" }, { step: 2, state: "todo" }, { step: 7, state: "todo" }] });
  assert.deepEqual(rows.map((r) => [r.step, r.permit, r.isolation, r.minutes, r.done, r.specs.length]), [[1, true, true, 10, true, 0], [2, false, false, null, false, 0], [7, true, false, 25, false, 1]]);
  const h = procedureHtml(rows, esc);
  assert.match(h, /LOTO/);
  assert.match(h, /PERMIT/);
  assert.match(h, /ISOLATION/);
  assert.match(h, /10 min/);
  assert.match(h, /DE bore diameter 110–110\.035 mm/);
  assert.match(h, /latest 110\.04 mm · 2026-07-18 · outside band/);
  assert.match(h, /Record &lt;vibration&gt;/);
  assert.ok(!/data-tick/.test(h), "no ticks without a running job");
  const ticking = procedureHtml(rows, esc, { next: 2 });
  assert.match(ticking, /data-tick="2"/);
  assert.ok(!/data-tick="7"/.test(ticking));
  const reading = procedureHtml(rows, esc, { next: 7 });
  assert.match(reading, /data-tick="7"/);
  assert.match(reading, /DE bore diameter \(mm\)<input[^>]*data-val/); // a step that takes a reading asks for it
});

test("spares list part, on hand, bin and lead time", () => {
  const h = sparesHtml([{ name: "Shaft sleeve", stock: { source: "StockItem", onHand: 0, reserved: 1, bin: "B-07", leadDays: 21 } }, { name: "Motor", stock: { source: "Part", onHand: 2, reserved: 0 } }], esc);
  assert.match(h, /<td>Shaft sleeve<\/td><td>0 \(1 reserved\)<\/td><td>B-07<\/td><td>21 d<\/td>/);
  assert.match(h, /<td>Motor<\/td><td>2<\/td><td>—<\/td><td>—<\/td>/);
});

test("Start job and ticks run as the person through the actions, never as a board operation, and the board agent never sees them", () => {
  const s = createSystem({ seed: 7 }), o = s.ont, nomsa = { kind: "person", id: "P-028", clearance: "technician" };
  const b = o.get(s.actions.invoke({ action: "create_board", params: { originId: "AST-85704" }, actor: nomsa }).decision.objects[0]);
  s.actions.invoke({ action: "update_board", params: { boardId: b.id, version: b.version, op: { op: "add_card", card: { kind: "procedure", ref: { ids: ["PRC-CENTRIFUGAL_PUMP-v3", "AST-85704"] } } } }, actor: nomsa });
  const before = JSON.stringify(o.get(b.id));
  const ex = s.actions.invoke({ action: "start_execution", params: { workOrderId: "WO-26043", personId: "P-028" }, actor: nomsa });
  assert.equal(ex.status, "done", ex.reason);
  const exId = ex.decision.objects[0];
  // step 2 needs a permit (step 1 is the running readings: fix wave 3, V1): the refusal comes from the action, as the card's toast shows it
  assert.equal(s.actions.invoke({ action: "complete_step", params: { executionId: exId, step: 1 }, actor: nomsa }).status, "done");
  assert.match(s.actions.invoke({ action: "complete_step", params: { executionId: exId, step: 2 }, actor: nomsa }).reason, /needs an open permit/);
  assert.equal(JSON.stringify(o.get(b.id)), before, "nothing about the job is stored on the board");
  assert.ok(!boardPreface(o, o.get(b.id)).includes(exId));
  const src = readFileSync(new URL("../web/board.js", import.meta.url), "utf8"), fn = src.slice(src.indexOf("async function renderProcedure"), src.indexOf("// a chip on a chat card"));
  assert.match(fn, /\/api\/actions\/start_execution/);
  assert.match(fn, /\/api\/actions\/complete_step/);
  assert.match(fn, /personId: me\.id/);
  assert.ok(!/send\(/.test(fn), "no board operation");
});

test("the Copilot's chips show the same step list, the last three closed jobs and the spares, from its own view", async () => {
  const { chipAnswer } = await import("../web/board-agent.js");
  const ctx = { asset: { id: "AST-1" }, specs: [], parts: [], procedure: { title: "Pump PM", version: 3, steps: [{ step: 1, text: "Lock out", hazard: "LOTO", requires: { permit: true, isolation: true }, expectedMinutes: 10 }] } };
  assert.match(chipAnswer("sop", ctx, [], esc), /Pump PM v3[\s\S]*Step 1\.[\s\S]*PERMIT/);
  assert.equal(chipAnswer("steps", ctx, [], esc), chipAnswer("sop", ctx, [], esc));
  assert.match(chipAnswer("sop", { ...ctx, procedure: null }, [], esc), /No released procedure/);
  const past = chipAnswer("past", ctx, [{ id: "WO-1", state: "closed", closed: "2026-01-01", title: "a" }, { id: "WO-2", state: "closed", closed: "2026-02-01", title: "b" }, { id: "WO-3", state: "open" }], esc);
  assert.ok(past.indexOf("WO-2") < past.indexOf("WO-1") && !past.includes("WO-3"));
  assert.match(chipAnswer("spares", ctx, [], esc), /No parts on record/);
  const app = readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), wire = app.slice(app.indexOf("// the chips (Phase B ruling 8)"), app.indexOf("drawTab();", app.indexOf("// the chips (Phase B ruling 8)")));
  assert.match(wire, /\/api\/assets\/\$\{encodeURIComponent\(id\)\}\/context`\)/); // no ?level: the Copilot reads at the person's own view
  assert.ok(!/copilot|\/ask/.test(wire));
});

test("a record card lists several records; a part or stock item shows its stores", async () => {
  const { recordHtml } = await import("../web/board.js");
  const one = recordHtml([{ id: "STK-1", object: { id: "STK-1", type: "StockItem", name: "Sleeve", onHand: 2, reserved: 1, bin: "B-07", leadDays: 21 } }], esc);
  assert.match(one, /<p>2 on hand, 1 reserved<\/p><p>bin B-07<\/p><p>lead 21 d<\/p>/);
  const many = recordHtml([{ id: "PRT-1", object: { id: "PRT-1", type: "Part", name: "Motor", stock: 3, erpNo: "STK-4101" } }, { id: "PRT-2", object: null }], esc);
  assert.match(many, /<li><a href="#\/object\/PRT-1">Motor<\/a> <span class="meta">Part · 3 in stores · STK-4101<\/span><\/li>/);
  assert.match(many, /PRT-2 is gone, or not visible to you\./);
});

// ---- Phase B review round 1 ----
test("review 1, M4: a procedure card takes a released or superseded procedure, never a draft or a withdrawn one", () => {
  const steps = ont.get("PRC-CENTRIFUGAL_PUMP-v3").steps;
  for (const [id, state] of [["PRC-T-DRAFT", "draft"], ["PRC-T-WD", "withdrawn"], ["PRC-T-OLD", "superseded"]]) ont.upsert({ id, type: "Procedure", template: "centrifugal_pump", title: "t", version: 1, state, steps });
  assert.throws(() => add({ kind: "procedure", ref: { ids: ["PRC-T-DRAFT", "AST-85704"] } }), /PRC-T-DRAFT is draft; a procedure card shows a released procedure/);
  assert.throws(() => add({ kind: "procedure", ref: { ids: ["PRC-T-WD", "AST-85704"] } }), /PRC-T-WD is withdrawn/);
  assert.equal(add({ kind: "procedure", ref: { ids: ["PRC-T-OLD", "AST-85704"] } }).cards.length, 1, "the card renders the current one");
  for (const id of ["PRC-T-DRAFT", "PRC-T-WD", "PRC-T-OLD"]) ont.remove(id);
});

test("review 1, I1: the card shows my running job on the asset first; several startable jobs are a choice, one is a button", () => {
  const work = [{ id: "WO-26044", state: "in_progress" }, { id: "WO-MR-2026-0274", state: "requested" }];
  const mine = { id: "EXE-1", workOrderId: "WO-MR-2026-0274", assetId: "AST-88656", state: "running", steps: [] };
  assert.deepEqual(jobChoice(work, [mine], "AST-88656"), { ex: mine, wo: "WO-MR-2026-0274", start: [] }, "my running job, whichever work order the brief leads with");
  assert.deepEqual(jobChoice(work, [{ ...mine, assetId: "AST-X" }], "AST-88656"), { ex: null, wo: null, start: ["WO-26044", "WO-MR-2026-0274"] });
  assert.deepEqual(jobChoice(work, [{ ...mine, state: "done" }], "AST-88656").start.length, 2);
  assert.deepEqual(jobChoice(work.slice(0, 1), [], "AST-88656"), { ex: null, wo: null, start: ["WO-26044"] });
  assert.deepEqual(jobChoice([], [], "AST-88656"), { ex: null, wo: null, start: [] });
  const src = readFileSync(new URL("../web/board.js", import.meta.url), "utf8"), fn = src.slice(src.indexOf("async function renderProcedure"), src.indexOf("// a chip on a chat card"));
  assert.match(fn, /jobChoice\(ctx\.openWork/);
  assert.match(fn, /Your job on/);
  assert.match(fn, /One job runs on an asset at a time/);
});
