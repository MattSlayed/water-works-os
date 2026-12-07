// Phase E review round 1 (plan 2026-11-20, Phase E, "Review round 1"): C1, C2, I1, I2 and the minors.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createCopilot } from "../src/copilot.mjs";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { syncFromOdoo } from "../src/odoo-sync.mjs";
import { jobCompetence } from "../src/functions.mjs";

// a valid competence for the job, so a test about something else can assign anyone (Phase G2)
const qualify = (o, pid, wo) => { const type = jobCompetence(o.get(o.get(wo).assetId), o.get(wo)).type; o.upsert({ id: `CMP-T-${pid}-${type}`, type: "Competency", personId: pid, competency: type, level: 3, validFrom: "2023-01-01", validTo: "2028-12-31" }); };

const as = (sys, id) => ({ kind: "person", id, clearance: sys.ont.get(id).clearance, role: sys.ont.get(id).role });
const tagged = (sys, tag) => sys.ont.list("Asset", (a) => a.positionTag === tag)[0];
const SYS = { kind: "person", id: "SYSTEM", clearance: "manager", role: "system" };
const setup = () => {
  const sys = createSystem({ seed: 7 });
  const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(sys, who) });
  const ok = (r) => { assert.equal(r.status, "done", r.reason); return r.decision.objects; };
  return { sys, o: sys.ont, act, ok };
};
// every held person's full name, first name and surname, as whole tokens in any case
const nameRe = (o) => new RegExp(`(?<![\\w-])(?:${[...new Set(o.list("Person").flatMap((p) => { const [f, ...s] = p.name.split(" "); return [p.name, f, s.join(" ")]; }))].filter((x) => x.length >= 3).join("|")})(?![\\w-])`, "i");

const odooServers = [];
after(() => odooServers.forEach((x) => x.close()));
const serveOdoo = async (data) => {
  const srv = createOdooServer(data);
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  odooServers.push(srv);
  return connectOdoo({ url: `http://127.0.0.1:${srv.address().port}`, db: "riverbend", login: "admin", key: apiKey("admin") });
};

// C1: P-009's CHL-A note at dosing-pump step 2, verified for the family (DP-1, DP-2, CHL-A, CHL-B)
const chlorineNote = (t) => {
  const [id] = t.ok(t.act("add_knowledge_note", { text: "SECRETSUP chlorinator spring first", assetId: tagged(t.sys, "CHL-A").id, procedureId: "PRC-DOSING_PUMP-v3", step: 2 }, "P-009"));
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002"));
  return id;
};

test("C1: the Steward never puts a supervisor-zone note into a procedure technicians read", () => {
  const t = setup(), id = chlorineNote(t);
  t.sys.runtime.run("Procedure Steward", { actingUser: SYS, chain: false });
  assert.equal(t.o.list("Suggestion", (s) => s.key === id).length, 0);
});

test("C1: propose_procedure_version refuses step text carrying a note above the procedure's readers, naming nothing", () => {
  const t = setup(), id = chlorineNote(t), v3 = t.o.get("PRC-DOSING_PUMP-v3");
  const steps = v3.steps.map((s) => ({ text: s.step === 2 ? `${s.text}. Secretsup chlorinator spring first.` : s.text }));
  const r = t.act("propose_procedure_version", { procedureId: v3.id, steps, reason: "field experience" }, "P-002");
  assert.equal(r.status, "refused");
  assert.equal(r.reason, "step 2 carries a note above the level this procedure is read at");
  // in the reason too
  const r2 = t.act("propose_procedure_version", { procedureId: v3.id, steps: v3.steps.map((s) => ({ text: s.text })), reason: `Verified field note ${id}: SECRETSUP chlorinator spring first` }, "P-002");
  assert.equal(r2.status, "refused");
  assert.equal(t.o.list("Procedure", (p) => p.template === "dosing_pump").length, 1);
});

test("C1: record_suggestion's Steward exception refuses a holder below the note's level", () => {
  const t = setup(), id = chlorineNote(t), steward = { kind: "agent", id: "Procedure Steward", clearance: "manager", onBehalfOf: "SYSTEM" };
  t.o.upsert({ id: "CMP-T-AUTHOR", type: "Competency", personId: "P-032", competency: "c-author", validTo: "2028-12-31" });
  const r = t.sys.actions.invoke({ action: "record_suggestion", params: { personId: "P-032", signal: "verified-note", key: id, title: "t" }, actor: steward, autonomy: "act" });
  assert.equal(r.status, "refused");
});

test("C2a: no held person's name reaches the Copilot's Claude context", async () => {
  const t = setup(), sleeve = t.o.list("Part", (p) => p.assetId === tagged(t.sys, "HLP-B").id && p.name === "Shaft sleeve")[0];
  const [id] = t.ok(t.act("add_knowledge_note", { text: "Check stock before you strip the pump. Stripped with Zanele Zulu; ask Werner.", partId: sleeve.id, procedureId: "PRC-CENTRIFUGAL_PUMP-v3", step: 8 }, "P-028"));
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002"));
  const calls = [], cop = createCopilot({ ont: t.o, tel: t.sys.tel, actions: t.sys.actions, runtime: t.sys.runtime, llm: async (a) => { calls.push(a); return null; } });
  const s = cop.open({ assetId: tagged(t.sys, "RWP-A").id, user: as(t.sys, "P-029") });
  await s.ask("what happened before on this pump? Werner Pretorius asking");
  await s.ask("what should I check next?");
  assert.equal(calls.length, 2);
  assert.ok(JSON.stringify(calls[0]).includes(id), "the note is in the context");
  for (const c of calls) assert.equal(JSON.stringify({ context: c.context, question: c.question }).match(nameRe(t.o))?.[0] ?? null, null);
});

test("C2b: a mined Odoo note names a held person by role, never by name", async () => {
  const sys = createSystem({ seed: 7 });
  await syncFromOdoo(sys, await serveOdoo(generateOdoo()));
  const mined = sys.ont.list("KnowledgeNote", (n) => n.prov?.source === "ODOO");
  assert.equal(mined.length, 11);
  for (const n of mined) assert.doesNotMatch(n.text, nameRe(sys.ont), n.id);
  assert.match(mined.find((n) => n.text.startsWith("Shaft sleeve scored")).text, /Stripped with a millwright\.$/);
});

test("I1: a withdrawn note is never verified; a verified note later withdrawn reaches no Handover or Steward suggestion", () => {
  const t = setup(), sleeve = t.o.list("Part", (p) => p.assetId === tagged(t.sys, "HLP-B").id && p.name === "Shaft sleeve")[0];
  const add = (text) => t.act("add_knowledge_note", { text, partId: sleeve.id, procedureId: "PRC-CENTRIFUGAL_PUMP-v3", step: 8 }, "P-028");
  const r0 = add("WITHDRAWNTEXT measure it");
  t.sys.actions.reverse(r0.decision.id, as(t.sys, "P-028"));
  const rv = t.act("verify_knowledge_note", { noteId: r0.decision.objects[0], scope: "family" }, "P-002");
  assert.equal(rv.status, "refused");
  assert.match(rv.reason, /withdrawn/);

  const r1 = add("LATERWITHDRAWN measure it"), id = r1.decision.objects[0];
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002"));
  assert.equal(t.sys.actions.reverse(r1.decision.id, as(t.sys, "P-028")).status, "done");
  t.sys.runtime.run("Shift Handover", { actingUser: SYS, chain: false });
  assert.ok(!t.o.list("Draft", (d) => d.kind === "handover").at(-1).body.includes("LATERWITHDRAWN"));
  t.sys.runtime.run("Procedure Steward", { actingUser: SYS, chain: false });
  assert.equal(t.o.list("Suggestion", (s) => s.key === id).length, 0);
});

// I2: P-009 (supervisor) closes P-029's work order
const closeBy = (t, wo, who) => {
  const objs = t.ok(t.act("update_work_order", { workOrderId: wo, patch: { state: "closed" } }, who));
  t.sys.runtime.debriefClosed(objs, as(t.sys, who));
  return t.o.list("Decision", (d) => d.objects.includes(wo)).at(-1);
};
const job = (t, tag, who) => {
  const [wo] = t.ok(t.act("create_work_order", { assetId: tagged(t.sys, tag).id, title: `${tag}: seal` }, "P-009"));
  qualify(t.o, who, wo); // schedule_work checks the competence (Phase G2); these tests are about the Debrief
  t.ok(t.act("schedule_work", { workOrderId: wo, assigneeId: who }, "P-009"));
  return wo;
};
const debriefsOf = (t, wo) => t.o.list("Draft", (d) => d.kind === "debrief" && d.aboutId === wo);

test("I2: a supervisor's close drafts the Debrief at the work order's level, for the job's people; the assignee answers it", () => {
  const t = setup(), wo = job(t, "HLP-D", "P-029");
  closeBy(t, wo, "P-009");
  const [d] = debriefsOf(t, wo);
  assert.equal(d.minClearance, "technician");
  assert.deepEqual([...d.audience].sort(), ["P-009", "P-029"]);
  assert.ok(t.o.view(as(t.sys, "P-029")).get(d.id), "the person who did the job sees it");
  assert.ok(!t.o.view(as(t.sys, "P-028")).get(d.id), "another technician does not");
  t.ok(t.act("answer_debrief", { documentId: d.id, answers: ["Sleeve scored, step 8"] }, "P-029"));
  // a chlorine-house job's Debrief stays at the zone's level
  const wo2 = job(t, "CHL-A", "P-008");
  closeBy(t, wo2, "P-009");
  assert.equal(debriefsOf(t, wo2)[0].minClearance, "supervisor");
});

test("I2: an agent may not set a draft's level above its own or below what the draft is about", () => {
  const t = setup(), wo = job(t, "CHL-A", "P-008");
  const draft = (clearance, minClearance) => t.sys.actions.invoke({ action: "draft_document", params: { kind: "debrief", title: "t", body: "b", aboutId: wo, minClearance }, actor: { kind: "agent", id: "Debrief", clearance, onBehalfOf: "P-009" }, autonomy: "act" });
  assert.equal(draft("supervisor", "technician").status, "refused");
  assert.equal(draft("supervisor", "engineer").status, "refused");
  assert.equal(t.o.get(draft("supervisor", "supervisor").decision.objects[0]).minClearance, "supervisor");
});

test("minor: undoing a close withdraws its unanswered Debrief; the next close drafts a new one", () => {
  const t = setup(), wo = job(t, "HLP-D", "P-029");
  const dec = closeBy(t, wo, "P-009"), [d] = debriefsOf(t, wo);
  assert.equal(t.sys.actions.reverse(dec.id, as(t.sys, "P-009")).status, "done");
  assert.equal(t.o.get(d.id).state, "withdrawn");
  closeBy(t, wo, "P-009");
  assert.equal(debriefsOf(t, wo).filter((x) => x.state === "draft").length, 1);
});

test("minor: a mined lesson keeps its first job's id, so a newer job repeating it adds no duplicate beside the verified note", async () => {
  const sys = createSystem({ seed: 7 }), data = generateOdoo(), reqs = data.models["maintenance.request"].records;
  await syncFromOdoo(sys, await serveOdoo(data));
  const lesson = (n) => n.text.startsWith("Measure the sleeve OD at 3 points");
  const [first] = sys.ont.list("KnowledgeNote", lesson);
  assert.equal(sys.actions.invoke({ action: "verify_knowledge_note", params: { noteId: first.id, scope: "family" }, actor: as(sys, "P-002") }).status, "done");
  // a newer job with the same lesson
  const src = reqs.find((r) => r.id === Number(first.prov.source_uri.split("/").at(-1)));
  const more = structuredClone(data);
  more.models["maintenance.request"].records.push({ ...structuredClone(src), id: 9001, name: "MR/2026/9001", close_date: "2026-11-01", schedule_date: "2026-10-30 07:00:00" });
  await syncFromOdoo(sys, await serveOdoo(more));
  const all = sys.ont.list("KnowledgeNote", lesson);
  assert.deepEqual(all.map((n) => [n.id, n.status]), [[first.id, "stable"]]);
});
