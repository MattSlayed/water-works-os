// Phase E review round 2 (plan 2026-11-20, Phase E, "Review round 2"): K1, I-a, I-b and the minors.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { createCopilot } from "../src/copilot.mjs";
import { assetContext } from "../src/agents.mjs";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { syncFromOdoo } from "../src/odoo-sync.mjs";

const as = (sys, id) => ({ kind: "person", id, clearance: sys.ont.get(id).clearance, role: sys.ont.get(id).role });
const tagged = (sys, tag) => sys.ont.list("Asset", (a) => a.positionTag === tag)[0];
const setup = () => {
  const sys = createSystem({ seed: 7 });
  const act = (action, params, who) => sys.actions.invoke({ action, params, actor: typeof who === "string" ? as(sys, who) : who });
  const ok = (r) => { assert.equal(r.status, "done", r.reason); return r.decision.objects; };
  return { sys, o: sys.ont, act, ok };
};
const closers = [];
after(() => closers.forEach((x) => x.close()));
const serve = async (srv) => { await new Promise((r) => srv.listen(0, "127.0.0.1", r)); closers.push(srv); return `http://127.0.0.1:${srv.address().port}`; };

// K1: a field note naming P-030 by bare first name and surname, verified for the family (HLP-A to HLP-E)
const namingNote = (t) => {
  const [first, ...rest] = t.o.get("P-030").name.split(" "), last = rest.join(" ");
  const [id] = t.ok(t.act("add_knowledge_note", { text: `Measure the sleeve at 3 points; ${first} showed me. ${last.toUpperCase()}'s gauge is in the store.`, assetId: tagged(t.sys, "HLP-A").id }, "P-028"));
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002"));
  return { id, first, re: new RegExp(`(?<![\\w-])(?:${first}|${last})(?![\\w-])`, "i") };
};

test("K1: the Site Agent's question and its asset_context result reach Claude with no bare person name", async () => {
  const t = setup(), { first, re } = namingNote(t), sent = [];
  let n = 0;
  const client = { beta: { messages: { create: async (req) => {
    sent.push(JSON.stringify(req.messages));
    return n++ === 0 ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "asset_context", input: { asset: "HLP-B" } }] } : { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] };
  } } } };
  const base = await serve(createServer(t.sys, { siteAgentClient: client }));
  const res = await fetch(`${base}/api/plant/ask`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": "P-028" }, body: JSON.stringify({ question: `what did ${first} say about HLP-B?` }) });
  assert.equal(res.status, 200);
  assert.equal(sent.length, 2);
  assert.ok(sent[1].includes("sleeve at 3 points"), "the note still reaches Claude");
  assert.ok(!re.test(sent[0]), "the question is unnamed");
  assert.ok(!re.test(sent[1]), "the tool result is unnamed");
});

test("K1: an MCP asset_context call carries the note with no bare person name; the Knowledge Hub still names", async () => {
  const t = setup(), { re } = namingNote(t), base = await serve(createServer(t.sys));
  const res = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": "P-028" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "asset_context", arguments: { asset: "HLP-B" } } }) });
  const text = (await res.json()).result.content[0].text;
  assert.ok(text.includes("sleeve at 3 points"));
  assert.ok(!re.test(text));
  // the member's own screen is no Claude path: the note keeps the name there
  const hub = await (await fetch(`${base}/api/knowledge`, { headers: { "x-acting-user": "P-028" } })).text();
  assert.ok(re.test(hub));
});

// I-a: P-028's note on HLP-B's sleeve, verified for the family by P-002, then withdrawn by its author's undo
test("I-a: a note withdrawn after it was verified takes its Finding with it, everywhere it was passed on", async () => {
  const t = setup(), v = as(t.sys, "P-029");
  const sleeve = t.o.list("Part", (p) => p.assetId === tagged(t.sys, "HLP-B").id && p.name === "Shaft sleeve")[0];
  const r0 = t.act("add_knowledge_note", { text: "LATEWITHDRAW measure it twice", partId: sleeve.id, procedureId: "PRC-CENTRIFUGAL_PUMP-v3", step: 8 }, "P-028");
  const [nid] = t.ok(r0);
  t.ok(t.act("verify_knowledge_note", { noteId: nid, scope: "family" }, "P-002"));
  const [f] = t.o.list("Finding", (x) => x.fromNoteId === nid);
  assert.equal(f.verified, true);
  assert.equal(t.sys.actions.reverse(r0.decision.id, as(t.sys, "P-028")).status, "done");
  assert.equal(t.o.get(f.id).verified, false);
  for (const x of ["HLP-B", "HLP-D"]) assert.ok(!JSON.stringify(assetContext(t.o, v, tagged(t.sys, x).id, { now: t.sys.tel.now() })).includes("LATEWITHDRAW"), x);
  const calls = [], cop = createCopilot({ ont: t.o, tel: t.sys.tel, actions: t.sys.actions, runtime: t.sys.runtime, llm: async (a) => { calls.push(a); return null; } });
  const s = cop.open({ assetId: tagged(t.sys, "HLP-B").id, user: v });
  await s.ask("anything on the shaft sleeve?");
  assert.ok(!JSON.stringify(s.insight).includes("LATEWITHDRAW"));
  assert.ok(!JSON.stringify(calls).includes("LATEWITHDRAW"));
  const base = await serve(createServer(t.sys));
  assert.ok(!(await (await fetch(`${base}/api/knowledge`, { headers: { "x-acting-user": "P-029" } })).text()).includes("LATEWITHDRAW"));
});

test("I-a: a debrief's undo withdraws its verified answer's Finding too", () => {
  const t = setup();
  const [wo] = t.ok(t.act("create_work_order", { assetId: tagged(t.sys, "HLP-B").id, title: "w" }, "P-009"));
  t.ok(t.act("schedule_work", { workOrderId: wo, assigneeId: "P-028" }, "P-009"));
  const closed = t.act("update_work_order", { workOrderId: wo, patch: { state: "closed" } }, "P-009");
  t.sys.runtime.debriefClosed(t.ok(closed), as(t.sys, "P-009"));
  const d = t.o.list("Draft", (x) => x.kind === "debrief" && x.aboutId === wo)[0];
  const r = t.act("answer_debrief", { documentId: d.id, answers: ["DEBRIEFGONE the sleeve was scored"] }, "P-028");
  const [, nid] = t.ok(r);
  t.ok(t.act("verify_knowledge_note", { noteId: nid, scope: "asset" }, "P-002"));
  assert.equal(t.sys.actions.reverse(r.decision.id, as(t.sys, "P-028")).status, "done");
  assert.deepEqual(t.o.list("Finding", (x) => x.fromNoteId === nid).map((x) => x.verified), [false]);
});

// I-b: the word check looks only at live notes above the procedure's level that the proposer can see, on a meaningful span
const PR = "PRC-DOSING_PUMP-v3";
const steps = (t) => t.o.get(PR).steps.map((s) => ({ text: s.text, intrusive: s.intrusive, hazard: s.hazard, expectedMinutes: s.expectedMinutes }));
const propose = (t, mut, reason = "tidy the wording") => { const st = steps(t); mut(st); return t.act("propose_procedure_version", { procedureId: PR, steps: st, reason }, "P-002"); };

test("I-b: a one-word supervisor note blocks no procedure version, live or withdrawn", () => {
  const t = setup();
  t.ok(t.act("add_knowledge_note", { text: "the", assetId: tagged(t.sys, "CHL-A").id }, "P-009"));
  t.ok(t.act("add_knowledge_note", { text: "check the pump", assetId: tagged(t.sys, "CHL-B").id }, "P-009"));
  assert.equal(propose(t, (st) => { st[0].text += " (check the pump)"; }).status, "done");
});

test("I-b: a withdrawn supervisor note is no longer checked", () => {
  const t = setup(), r = t.act("add_knowledge_note", { text: "SECRETSUP spring the chlorinator relief first", assetId: tagged(t.sys, "CHL-A").id }, "P-009");
  t.ok(r);
  assert.equal(t.sys.actions.reverse(r.decision.id, as(t.sys, "P-009")).status, "done");
  assert.equal(propose(t, (st) => { st[1].text += ". SECRETSUP spring the chlorinator relief first."; }).status, "done");
});

test("I-b: a note the proposer cannot see is not checked, so the refusal is no oracle", () => {
  const t = setup();
  t.o.upsert({ id: "KN-MGR", type: "KnowledgeNote", text: "MGRONLY the relief valve spring is cracked on the left", minClearance: "manager", assetId: tagged(t.sys, "CHL-A").id, state: null, status: "draft" });
  assert.equal(t.o.view(as(t.sys, "P-002")).get("KN-MGR"), null);
  assert.equal(propose(t, (st) => { st[1].text += ". MGRONLY the relief valve spring is cracked on the left."; }).status, "done");
});

test("I-b: a visible note above the readers is caught in any case, spacing or punctuation, in any step field or the reason", () => {
  const t = setup();
  t.ok(t.act("add_knowledge_note", { text: "SECRETSUP spring the chlorinator relief first", assetId: tagged(t.sys, "CHL-A").id }, "P-009"));
  const refused = (r) => { assert.equal(r.status, "refused"); assert.match(r.reason, /carries a note above the level this procedure is read at/); };
  refused(propose(t, (st) => { st[1].text += ".  SECRETSUP,   SPRING the chlorinator relief first!"; }));
  refused(propose(t, (st) => { st.push({ text: "Extra step", hazard: "secretsup spring the chlorinator relief first", intrusive: true }); }));
  refused(propose(t, (st) => { st[2].text += ". then the chlorinator relief first"; }));
  refused(propose(t, () => {}, "field note: SECRETSUP spring the chlorinator relief"));
});

test("minor: an agent's draft at a level it names must be about something that resolves", () => {
  const t = setup(), agent = { kind: "agent", id: "Debrief", clearance: "manager" };
  const draft = (p) => t.sys.actions.invoke({ action: "draft_document", params: { kind: "x", title: "x", body: "x", minClearance: "technician", ...p }, actor: agent });
  assert.equal(draft({}).status, "refused");
  assert.equal(draft({ aboutId: "WO-NOPE" }).status, "refused");
  assert.equal(draft({ assetId: tagged(t.sys, "HLP-A").id }).status, "refused");
  const [wo] = t.ok(t.act("create_work_order", { assetId: tagged(t.sys, "HLP-A").id, title: "w" }, "P-009"));
  assert.equal(draft({ aboutId: wo }).status, "done");
});

test("minor: the sync mines no second candidate for a lesson already held under an older id", async () => {
  const data = generateOdoo(), base = await serve(createOdooServer(data));
  const odoo = () => connectOdoo({ url: base, db: "riverbend", login: "admin", key: apiKey("admin") });
  const a = createSystem({ seed: 7 });
  await syncFromOdoo(a, odoo());
  const mined = a.ont.list("KnowledgeNote", (n) => /^KN-ODOO-/.test(n.id))[0];
  assert.ok(mined);
  // saved state from before the mined-id change: the same lesson under another job's id
  const b = createSystem({ seed: 7 });
  b.ont.upsert({ ...mined, id: "KN-ODOO-999999-1", prov: { source: "ODOO", source_uri: "odoo://maintenance.request/999999" } });
  await syncFromOdoo(b, odoo());
  assert.equal(b.ont.get(mined.id), null);
  assert.equal(b.ont.list("KnowledgeNote", (n) => n.text === mined.text && n.assetId === mined.assetId).length, 1);
});
