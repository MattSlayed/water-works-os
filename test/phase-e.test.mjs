// Phase E: tribal knowledge, captured once and used site-wide (plan 2026-11-20, Phase E rulings 1-13).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { jobCompetence } from "../src/functions.mjs";

// a valid competence for the job, so a test about something else can assign anyone (Phase G2)
const qualify = (o, pid, wo) => { const type = jobCompetence(o.get(o.get(wo).assetId), o.get(wo)).type; o.upsert({ id: `CMP-T-${pid}-${type}`, type: "Competency", personId: pid, competency: type, level: 3, validFrom: "2023-01-01", validTo: "2028-12-31" }); };

const as = (sys, id) => ({ kind: "person", id, clearance: sys.ont.get(id).clearance, role: sys.ont.get(id).role });
const tagged = (sys, tag) => sys.ont.list("Asset", (a) => a.positionTag === tag)[0];
const setup = () => {
  const sys = createSystem({ seed: 7 });
  const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(sys, who) });
  const ok = (r) => { assert.equal(r.status, "done", r.reason); return r.decision.objects; };
  // Nomsa (P-028) records on HLP-B at step 8, on the shaft sleeve
  const nomsaNote = (text = "sleeve oval, not undersize: measure the OD at three points") => {
    const sleeve = sys.ont.list("Part", (p) => p.assetId === tagged(sys, "HLP-B").id && p.name === "Shaft sleeve")[0];
    return ok(act("add_knowledge_note", { text, partId: sleeve.id, procedureId: "PRC-CENTRIFUGAL_PUMP-v3", step: 8 }, "P-028"))[0];
  };
  // an open work order on an asset, assigned (there is no open HLP-D job in the seed)
  const openWo = (tag, who, title = `${tag}: planned inspection`) => {
    const [wo] = ok(act("create_work_order", { assetId: tagged(sys, tag).id, title }, "P-009"));
    qualify(sys.ont, who, wo);
    ok(act("schedule_work", { workOrderId: wo, assigneeId: who }, "P-009"));
    return wo;
  };
  return { sys, o: sys.ont, act, ok, nomsaNote, openWo };
};
const PUMPS = ["RWP-A", "RWP-B", "RWP-C", "BWP-A", "BWP-B", "HLP-A", "HLP-B", "HLP-C", "HLP-D", "HLP-E", "SLP-A"];

test("E1: Megan verifies for the HSC 350-500 family: it reaches the 11 split-case pumps, and the decision holds the note and its finding", () => {
  const t = setup(), id = t.nomsaNote();
  const objs = t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002"));
  const n = t.o.get(id);
  assert.equal(n.status, "stable");
  assert.equal(n.scope, "family");
  assert.deepEqual(n.reach.map((a) => t.o.get(a).positionTag).sort(), [...PUMPS].sort());
  assert.deepEqual(objs, [id, n.promotedTo]);
  // the default scope is the family
  const id2 = t.nomsaNote("second note");
  t.ok(t.act("verify_knowledge_note", { noteId: id2 }, "P-002"));
  assert.equal(t.o.get(id2).scope, "family");
  assert.equal(t.act("verify_knowledge_note", { noteId: t.nomsaNote("x"), scope: "galaxy" }, "P-002").reason, "scope is one of asset, family, site");
});

test("E1: an asset scope reaches its own asset; a site scope every asset, the chlorine house too", () => {
  const t = setup(), a = t.nomsaNote("a"), s = t.nomsaNote("s");
  t.ok(t.act("verify_knowledge_note", { noteId: a, scope: "asset" }, "P-002"));
  assert.deepEqual(t.o.get(a).reach, [tagged(t.sys, "HLP-B").id]);
  t.ok(t.act("verify_knowledge_note", { noteId: s, scope: "site" }, "P-002"));
  const reach = t.o.get(s).reach.map((x) => t.o.get(x).positionTag);
  assert.ok(reach.includes("DP-1") && reach.includes("BLW-A") && reach.includes("HLP-D"));
  // product owner, 2026-11-21: the knowledge is about the asset, so it reaches every asset in scope; each person's own
  // access (RBAC) decides what they see of it, quietly
  assert.ok(reach.includes("CHL-A") && reach.includes("CHL-B"), "the chlorine zone's crew get the lesson too");
});

test("E1: a family scope reaches its assets above the note's level too; each viewer sees only the reach they may see", async () => {
  const t = setup();
  const [dp] = t.ok(t.act("add_knowledge_note", { text: "Ball first, then diaphragm.", assetId: tagged(t.sys, "DP-1").id, procedureId: "PRC-DOSING_PUMP-v3", step: 2 }, "P-032"));
  t.ok(t.act("verify_knowledge_note", { noteId: dp, scope: "family" }, "P-002"));
  const reach = t.o.get(dp).reach, hidden = reach.filter((id) => !t.o.view({ id: "P-032", clearance: "technician" }).get(id));
  assert.ok(hidden.length > 0, "the dosing family has assets a technician can't see, and the note reaches them");
  const { createServer } = await import("@novatek/server/server.mjs");
  const srv = createServer(t.sys); await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    const get = (who) => fetch(`http://127.0.0.1:${srv.address().port}/api/objects/${dp}`, { headers: { "x-acting-user": who } }).then((r) => r.json());
    const tech = (await get("P-032")).object, boss = (await get("P-001")).object;
    assert.ok(!tech.reach.some((id) => hidden.includes(id)), "a technician's copy names none of the assets they can't see");
    assert.deepEqual([...boss.reach].sort(), [...reach].sort());
    const list = await fetch(`http://127.0.0.1:${srv.address().port}/api/objects?type=KnowledgeNote`, { headers: { "x-acting-user": "P-032" } }).then((r) => r.json());
    assert.ok(!list.find((n) => n.id === dp).reach.some((id) => hidden.includes(id)), "nor does the list");
    // nor any other route: the view itself trims reach (review 2026-11-21: the procedure route and the Copilot leaked it)
    const raw = (r) => r.text();
    const proc = await fetch(`http://127.0.0.1:${srv.address().port}/api/procedures/PRC-DOSING_PUMP-v3`, { headers: { "x-acting-user": "P-032" } }).then(raw);
    const cop = await fetch(`http://127.0.0.1:${srv.address().port}/api/copilot/open`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": "P-032" }, body: JSON.stringify({ assetId: tagged(t.sys, "DP-1").id }) }).then(raw);
    assert.ok(proc.includes(dp) && cop.includes(dp), "both carry the note");
    for (const id of hidden) assert.ok(!proc.includes(id) && !cop.includes(id), `${id} is not in either`);
    assert.ok(!t.o.view({ id: "P-032", clearance: "technician" }).get(dp).reach.some((id) => hidden.includes(id)), "the view's copy is trimmed");
    assert.equal(t.o.get(dp).reach.length, reach.length, "the stored note keeps its whole reach");
  } finally { srv.close(); }
});

test("E1: verification tells each assignee of open work in reach who can read the note, once, and its undo takes the notices back", () => {
  const t = setup(), id = t.nomsaNote();
  const hlpd = t.openWo("HLP-D", "P-029"), rwpa = t.openWo("RWP-A", "P-029"), dp = t.openWo("DP-1", "P-033");
  const r = t.act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002");
  const told = t.o.list("Notification", (n) => n.aboutId === id);
  assert.deepEqual(told.map((n) => n.to[0]).sort(), ["P-028", "P-029"], "WO-26043 (Nomsa, HLP-B) and P-029's two; DP-1 is not in the family");
  const w = told.find((n) => n.to[0] === "P-029");
  assert.deepEqual(w.audience, ["P-029"]);
  assert.equal(w.minClearance, "technician");
  assert.equal(w.message, `Megan Ismail verified a field note for the Hydrava HSC 350-500 family: "sleeve oval, not undersize: measure the OD at three points" (${id}, from HLP-B). It applies to your ${hlpd} on HLP-D, ${rwpa} on RWP-A.`);
  assert.ok(!told.some((n) => n.message.includes(dp)));
  assert.equal(t.sys.actions.reverse(r.decision.id, as(t.sys, "P-002")).status, "done");
  assert.equal(t.o.list("Notification", (n) => n.aboutId === id).length, 0);
});

test("E1: a note above a person's clearance is never told to them, whatever work they hold in its reach", () => {
  const t = setup();
  const [chl] = t.ok(t.act("add_knowledge_note", { text: "Chlorinator vacuum regulator: check the spring first.", assetId: tagged(t.sys, "CHL-A").id }, "P-009"));
  t.openWo("HLP-D", "P-029");
  const sup = t.openWo("DP-2", "P-011");
  t.ok(t.act("verify_knowledge_note", { noteId: chl, scope: "site" }, "P-002"));
  assert.ok(t.o.get(chl).reach.includes(tagged(t.sys, "HLP-D").id));
  const told = t.o.list("Notification", (n) => n.aboutId === chl);
  assert.ok(!told.some((n) => n.to.includes("P-029")), "a technician can't read a chlorine-house note");
  assert.ok(told.some((n) => n.to.includes("P-011") && n.message.includes(sup)));
  assert.ok(told.every((n) => n.minClearance === "supervisor"));
});

test("E1: a verified note is verified again only once past its review date, with no second finding", () => {
  const t = setup(), id = t.nomsaNote();
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "asset" }, "P-002"));
  const first = t.o.get(id);
  assert.match(t.act("verify_knowledge_note", { noteId: id }, "P-003").reason, /already verified/);
  t.o.upsert({ id, type: "KnowledgeNote", stale_after: "2026-01-01T00:00:00.000Z" });
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-003"));
  const n = t.o.get(id);
  assert.equal(n.verified.length, 2);
  assert.equal(n.scope, "family");
  assert.equal(n.promotedTo, first.promotedTo);
  assert.equal(t.o.list("Finding", (f) => f.fromNoteId === id).length, 1);
  assert.ok(n.stale_after > t.sys.tel.now());
});

import { jobBrief } from "../src/brief.mjs";
import { assetContext } from "../src/agents.mjs";

const NOTE = "sleeve oval, not undersize: measure the OD at three points";
const watch = (t, wo, who) => jobBrief(t.o.view(as(t.sys, who)), wo, { now: t.sys.tel.now() }).full.watchOuts.map((x) => x.text);

test("E2: a family-verified HLP-B note is a watch-out in P-029's HLP-D brief and the RWP pumps', named by its source and marked verified", () => {
  const t = setup(), id = t.nomsaNote(), hlpd = t.openWo("HLP-D", "P-029"), rwpc = t.openWo("RWP-C", "P-030");
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002"));
  const line = `On HLP-B, step 8: ${NOTE} (${id}, verified).`;
  assert.equal(watch(t, hlpd, "P-029")[0], line, "a verified note comes before a sister's unverified ones");
  assert.ok(watch(t, rwpc, "P-030").includes(line));
  assert.ok(jobBrief(t.o.view(as(t.sys, "P-029")), hlpd, { now: t.sys.tel.now() }).lines.includes(line));
});

test("E2: an asset scope keeps a note on its asset; a site scope carries it to another make, named by its source", () => {
  const t = setup(), id = t.nomsaNote(), hlpd = t.openWo("HLP-D", "P-029"), blw = t.openWo("BLW-A", "P-031");
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "asset" }, "P-002"));
  assert.ok(!watch(t, hlpd, "P-029").some((x) => x.includes(id)), "an unverified sister note reaches HLP-D, an asset-scoped one does not");
  assert.ok(watch(t, "WO-26043", "P-028").includes(`Step 8: ${NOTE} (${id}, verified).`));
  const [any] = t.ok(t.act("add_knowledge_note", { text: "Check stock before you strip anything.", assetId: tagged(t.sys, "HLP-C").id }, "P-030"));
  t.ok(t.act("verify_knowledge_note", { noteId: any, scope: "site" }, "P-002"));
  assert.ok(watch(t, blw, "P-031").includes(`On HLP-C: check stock before you strip anything (${any}, verified).`));
});

test("E2: a candidate or a withdrawn note reaches no brief, asset_context or Copilot", () => {
  const t = setup(), hlpd = t.openWo("HLP-D", "P-029"), hlpb = tagged(t.sys, "HLP-B");
  t.o.upsert({ id: "KN-T-CAND", type: "KnowledgeNote", text: "Candidate words", assetId: hlpb.id, procedureId: "PRC-CENTRIFUGAL_PUMP-v3", step: 8, status: "candidate", at: "2026-10-01T00:00:00Z" });
  const gone = t.nomsaNote("Withdrawn words"), dec = t.o.list("Decision", (d) => d.objects.includes(gone))[0];
  t.sys.actions.reverse(dec.id, as(t.sys, "P-028"));
  const words = (x) => /Candidate words|Withdrawn words/.test(JSON.stringify(x));
  assert.ok(!words(watch(t, hlpd, "P-029")));
  assert.ok(!words(watch(t, "WO-26043", "P-028")));
  assert.ok(!words(assetContext(t.o, as(t.sys, "P-028"), hlpb.id).notes));
  assert.ok(!words(t.sys.copilot.open({ assetId: hlpb.id, user: as(t.sys, "P-028") }).insight.notes));
});

test("E2: asset_context (both agents) and the Copilot carry the verified family note; the author is a role, never a person", async () => {
  const t = setup(), id = t.nomsaNote(), hlpd = tagged(t.sys, "HLP-D");
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002"));
  const n = assetContext(t.o, as(t.sys, "P-029"), hlpd.id).notes.find((x) => x.id === id);
  assert.deepEqual(n, { id, sourceTag: "HLP-B", step: 8, text: NOTE, at: t.o.get(id).at, verified: true, scope: "family", by: "millwright" });
  const s = t.sys.copilot.open({ assetId: hlpd.id, user: as(t.sys, "P-029") });
  assert.ok(s.insight.notes.some((x) => x.id === id));
  assert.ok((await s.ask("what happened before")).answer.includes(`${id} (${t.o.get(id).at.slice(0, 10)}, field note, verified, from HLP-B): ${NOTE}`));
});

// E3: the Riverbend emulator (seed 11) on port 0, as test/odoo-sync.test.mjs
import { after } from "node:test";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { syncFromOdoo } from "../src/odoo-sync.mjs";

const odooServers = [];
after(() => odooServers.forEach((x) => x.close()));
const syncedSystem = async () => {
  const srv = createOdooServer(generateOdoo());
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  odooServers.push(srv);
  const odoo = connectOdoo({ url: `http://127.0.0.1:${srv.address().port}`, db: "riverbend", login: "admin", key: apiKey("admin") });
  const sys = createSystem({ seed: 7 });
  await syncFromOdoo(sys, odoo);
  return { sys, odoo };
};
const mined = (sys) => sys.ont.list("KnowledgeNote", (n) => n.status === "candidate" && n.prov?.source === "ODOO");

test("E3: the 18 months of Odoo technician notes are mined into candidates: one per lesson and family, Johan's unnamed", async () => {
  const { sys, odoo } = await syncedSystem(), c = mined(sys);
  assert.equal(c.length, 11);
  const johan = c.filter((n) => n.authorLabel === "former staff, from Odoo");
  assert.equal(johan.length, 6, "the retired millwright's six lessons, each from his own jobs");
  assert.ok(johan.every((n) => n.authorId === null && !/Johan|Coetzee/.test(JSON.stringify(n))));
  const sleeve = c.find((n) => n.text.startsWith("Measure the sleeve OD at 3 points, 120 apart."));
  assert.equal(sleeve.procedureId, "PRC-CENTRIFUGAL_PUMP-v3");
  assert.equal(sleeve.step, 8);
  assert.equal(sys.ont.get(sleeve.partId).name, "Shaft sleeve");
  assert.equal(sleeve.sources.length, 3, "one lesson, three of his jobs");
  assert.match(sleeve.prov.source_uri, /^odoo:[/][/]maintenance[.]request[/]\d+$/);
  // a lesson on a WaterOS person's job is theirs; a line with no part named has no step
  const oval = c.find((n) => /It was oval, not undersize: measure at 3 points/.test(n.text));
  assert.deepEqual([oval.authorId, oval.step, sys.ont.get(oval.assetId).positionTag], ["P-030", 8, "RWP-B"]);
  assert.equal(c.find((n) => n.text.startsWith("Break the split joint")).step, null);
  assert.ok(!c.some((n) => /Torque trend|Check valves|always did these/.test(n.text)), "no log line, no 'check valve', no line about a person");
  // candidates reach nobody until verified
  const rwpb = tagged(sys, "RWP-B");
  assert.ok(!assetContext(sys.ont, as(sys, "P-030"), rwpb.id).notes.some((n) => n.id === oval.id));
  // idempotent, and a verified candidate is WaterOS's and stays verified
  assert.equal(sys.actions.invoke({ action: "verify_knowledge_note", params: { noteId: sleeve.id, scope: "family" }, actor: as(sys, "P-002") }).status, "done");
  assert.equal((await syncFromOdoo(sys, odoo)).changed, 0);
  assert.equal(sys.ont.get(sleeve.id).status, "stable");
  assert.ok(assetContext(sys.ont, as(sys, "P-029"), tagged(sys, "HLP-D").id).notes.some((n) => n.id === sleeve.id && n.by === "former staff, from Odoo"));
});

// E4: Debrief when a work order closes, and its answers as candidate notes
import { createServer } from "@novatek/server/server.mjs";

const debriefs = (sys, wo) => sys.ont.list("Draft", (d) => d.kind === "debrief" && d.aboutId === wo);

test("E4: a chat job's last step closes the work order and runs Debrief once, as the technician; the answers become her candidate notes", async () => {
  const t = setup(), hlpb = tagged(t.sys, "HLP-B");
  const p = t.act("open_permit", { assetId: hlpb.id, kind: "general", holderId: "P-028" }, "P-009");
  t.act("record_isolation", { permitId: p.decision.objects[0], point: "MCC-2 feeder 4" }, "P-009");
  t.act("verify_isolation", { permitId: p.decision.objects[0], point: "MCC-2 feeder 4" }, "P-008"); // a second supervisor (Phase G2)
  const say = (text) => t.sys.channels.inbound("CHN-P-028", "P-028", { text });
  await say("start");
  const values = { 7: "110.02", 8: "64.98", 10: "0.5" };
  for (let n = 1; n <= 11; n++) await say(values[n] ? `done ${values[n]}` : "done");
  assert.equal(t.o.get("WO-26043").state, "closed");
  const [d] = debriefs(t.sys, "WO-26043");
  assert.ok(d, "Debrief drafted its questions at the close");
  assert.equal(t.o.list("AgentRun", (r) => r.agent === "Debrief" && r.scope.workOrderId === "WO-26043")[0].actingUserId, "P-028");
  await say("Measure the sleeve at three points next time");
  assert.equal(debriefs(t.sys, "WO-26043").length, 1, "once per work order");

  // the Debrief is for the job's people only (Phase E review 1, I2): another technician doesn't see it
  assert.match(t.act("answer_debrief", { documentId: d.id, answers: ["x"] }, "P-029").reason, /not found/);
  const objs = t.ok(t.act("answer_debrief", { documentId: d.id, answers: ["The sleeve was oval, not undersize", "Measured at one point only", "n/a", "Yes, step 8: measure the OD at three points"] }, "P-028"));
  const notes = objs.slice(1).map((id) => t.o.get(id));
  assert.deepEqual(notes.map((n) => [n.text, n.step, n.status, n.authorId]), [
    ["The sleeve was oval, not undersize", 8, "candidate", "P-028"],
    ["Measured at one point only", null, "candidate", "P-028"],
    ["measure the OD at three points", 8, "candidate", "P-028"]
  ]);
  assert.equal(t.o.get(notes[0].partId).name, "Shaft sleeve");
  assert.deepEqual([notes[0].workOrderId, notes[0].debriefId, notes[0].procedureId], ["WO-26043", d.id, "PRC-CENTRIFUGAL_PUMP-v3"]);
  assert.equal(t.o.get(d.id).state, "answered");
  assert.match(t.act("answer_debrief", { documentId: d.id, answers: ["again"] }, "P-028").reason, /not an open debrief/);
  // an agent never answers for a person
  assert.equal(t.sys.actions.invoke({ action: "answer_debrief", params: { documentId: d.id, answers: ["x"] }, actor: { kind: "agent", id: "Debrief", clearance: "manager", onBehalfOf: "P-028" } }).reason, "answer_debrief is human-only");
});

test("E4: closing a work order over HTTP runs Debrief once, as the person who closed it", async () => {
  const sys = createSystem({ seed: 7 }), srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  try {
    const post = (action, params) => fetch(`http://127.0.0.1:${srv.address().port}/api/actions/${action}`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": "P-009" }, body: JSON.stringify({ params }) }).then((r) => r.json());
    const made = await post("create_work_order", { assetId: tagged(sys, "HLP-D").id, title: "HLP-D: seal" });
    const wo = made.decision.objects[0];
    assert.equal(debriefs(sys, wo).length, 0);
    await post("update_work_order", { workOrderId: wo, patch: { state: "closed" } });
    assert.equal(debriefs(sys, wo).length, 1);
    assert.equal(sys.ont.list("AgentRun", (r) => r.agent === "Debrief" && r.scope.workOrderId === wo)[0].actingUserId, "P-009");
    await post("update_work_order", { workOrderId: wo, patch: { title: "HLP-D: seal, done" } });
    assert.equal(debriefs(sys, wo).length, 1);
  } finally { srv.close(); }
});

// E5: the Procedure Steward's suggestion, stale notes, the Shift Handover
const SYS = { kind: "person", id: "SYSTEM", clearance: "manager", role: "system" };
const STEP8 = "Inspect the shaft sleeve for scoring and measure the OD. Sleeve oval, not undersize: measure the OD at three points.";

test("E5: the Procedure Steward turns a family-verified note into one step 8 suggestion per c-author holder; it never proposes a version itself", () => {
  const t = setup(), id = t.nomsaNote();
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002"));
  const run = t.sys.runtime.run("Procedure Steward", { actingUser: SYS, chain: false });
  const sugs = t.o.list("Suggestion", (s) => s.signal === "verified-note" && s.key === id);
  assert.deepEqual(sugs.map((s) => s.personId).sort(), ["P-002", "P-003"]);
  assert.ok(sugs.every((s) => s.audience.length === 1 && s.audience[0] === s.personId));
  const v3 = t.o.get("PRC-CENTRIFUGAL_PUMP-v3"), prop = sugs.find((s) => s.personId === "P-002").proposal;
  assert.equal(prop.procedureId, v3.id);
  assert.equal(prop.reason, `Verified field note ${id}: ${NOTE}`);
  assert.equal(prop.steps[7].text, STEP8);
  assert.deepEqual(prop.steps[7].requires, v3.steps[7].requires);
  assert.deepEqual(prop.steps.filter((s, i) => i !== 7).map((s) => s.text), v3.steps.filter((s, i) => i !== 7).map((s) => s.text));
  assert.ok(!run.calls.some((c) => c.tool === "propose_procedure_version"));
  t.sys.runtime.run("Procedure Steward", { actingUser: SYS, chain: false });
  assert.equal(t.o.list("Suggestion", (s) => s.signal === "verified-note" && s.key === id).length, 2, "once per note and person");

  // Megan accepts it as Studio does: her own proposal of v4, then the suggestion
  const s = sugs.find((x) => x.personId === "P-002");
  const [v4] = t.ok(t.act("propose_procedure_version", s.proposal, "P-002"));
  t.ok(t.act("accept_suggestion", { suggestionId: s.id }, "P-002"));
  const p4 = t.o.get(v4);
  assert.deepEqual([p4.version, p4.state, p4.proposedBy, p4.steps[7].text], [4, "draft", "P-002", STEP8]);
  assert.deepEqual(p4.steps[7].requires, v3.steps[7].requires);
  assert.ok(t.o.list("Notification", (n) => n.aboutId === v4 && n.to.includes("P-001")).length, "the works manager is told to release it");
  t.o.list("Suggestion", (x) => x.key === id && x.personId === "P-003").forEach((x) => t.o.remove(x.id));
  t.sys.runtime.run("Procedure Steward", { actingUser: SYS, chain: false });
  assert.equal(t.o.list("Suggestion", (x) => x.key === id && x.personId === "P-003").length, 0, "a note already proposed is not put again");
});

test("E5: only the Steward, only for a c-author holder, only this signal, may record a suggestion for someone else", () => {
  const t = setup(), steward = { kind: "agent", id: "Procedure Steward", clearance: "manager", onBehalfOf: "SYSTEM" };
  const rec = (personId, signal) => t.sys.actions.invoke({ action: "record_suggestion", params: { personId, signal, key: "k", title: "t" }, actor: steward, autonomy: "act" });
  assert.equal(rec("P-028", "verified-note").status, "refused");
  assert.equal(rec("P-002", "odoo-sop").status, "refused");
  assert.equal(rec("P-002", "verified-note").status, "done");
});

test("E5: the Steward names a procedure's verified notes past their review date for the engineers", () => {
  const t = setup(), id = t.nomsaNote();
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "asset" }, "P-002"));
  t.o.upsert({ id, type: "KnowledgeNote", stale_after: "2026-01-01T00:00:00.000Z" });
  t.sys.runtime.run("Procedure Steward", { actingUser: SYS, chain: false });
  const n = t.o.list("Notification", (x) => x.aboutId === "PRC-CENTRIFUGAL_PUMP-v3" && x.message.includes(id))[0];
  assert.ok(n, "told");
  assert.match(n.message, /1 verified note\(s\) past their review date/);
});

test("E5: the next Shift Handover lists the notes verified since the last one, at its view", () => {
  const t = setup(), id = t.nomsaNote();
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002"));
  const handover = () => { t.sys.runtime.run("Shift Handover", { actingUser: SYS, chain: false }); return t.o.list("Draft", (d) => d.kind === "handover").at(-1).body; };
  assert.ok(handover().includes(`Verified note ${id} for the Hydrava HSC 350-500 family, from HLP-B: ${NOTE}`));
  assert.ok(!handover().includes(id), "said once");
});

// E6: the Knowledge Hub's API and the UI's wiring (pure server reads; browser wiring by source checks, as in Phase D)
import { readFileSync } from "node:fs";
const webSrc = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const serve = async (sys) => {
  const srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  const get = (path, who) => fetch(`http://127.0.0.1:${srv.address().port}${path}`, { headers: { "x-acting-user": who } }).then((r) => r.json());
  return { srv, get };
};

test("E6: /api/knowledge groups notes to verify, due and verified, with source, scope, reach and the author's name, plus corrections and open issues", async () => {
  const t = setup(), id = t.nomsaNote(), due = t.nomsaNote("due note");
  t.ok(t.act("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002"));
  t.ok(t.act("verify_knowledge_note", { noteId: due, scope: "asset" }, "P-002"));
  t.o.upsert({ id: due, type: "KnowledgeNote", stale_after: "2026-01-01T00:00:00.000Z" });
  const [chl] = t.ok(t.act("add_knowledge_note", { text: "Chlorinator spring first.", assetId: tagged(t.sys, "CHL-A").id }, "P-009"));
  const { srv, get } = await serve(t.sys);
  try {
    const k = await get("/api/knowledge", "P-002");
    assert.equal(k.canVerify, true);
    const n = k.notes.find((x) => x.id === id);
    assert.deepEqual({ group: n.group, sourceTag: n.sourceTag, step: n.step, author: n.author, scope: n.scope, reach: n.reach }, { group: "verified", sourceTag: "HLP-B", step: 8, author: "Nomsa Dlamini", scope: "the Hydrava HSC 350-500 family", reach: 11 });
    assert.deepEqual(n.scopes, [["asset", "HLP-B only"], ["family", "the Hydrava HSC 350-500 family"], ["site", "the whole site"]]);
    assert.equal(k.notes.find((x) => x.id === due).group, "due");
    assert.ok(k.notes.some((x) => x.id === "KN-H01" && x.group === "verify"));
    assert.ok(Array.isArray(k.corrections) && k.corrections.length > 0);
    assert.ok(k.issues.some((i) => i.id === "ISS-H01") && !k.issues.some((i) => ["done", "dropped"].includes(i.state)));
    const tech = await get("/api/knowledge", "P-029");
    assert.equal(tech.canVerify, false);
    assert.ok(!tech.notes.some((x) => x.id === chl), "the chlorine-house note stays above a technician");
    assert.ok(tech.notes.some((x) => x.id === id));
  } finally { srv.close(); }
});

test("E6: the Hub verifies with a scope, My work answers debriefs, and the field note picks its step (wiring)", () => {
  const app = webSrc("web/app.js"), board = webSrc("web/board.js");
  assert.match(app, /\/api\/actions\/verify_knowledge_note/);
  assert.match(app, /data-scope=/);
  assert.match(app, /Due for re-verification/);
  assert.match(app, /\/api\/actions\/answer_debrief/);
  assert.match(board, /data-note-step/);
  // no new menu item: the Hub stays the Records section's Knowledge tab
  assert.match(app, /\["knowledge", "Knowledge"\]/);
  assert.equal((app.match(/\{ nav: "/g) || []).length, 7);
});

// E7: the worked example, end to end over HTTP as the browser runs it (Phase F re-runs it)
test("E7: Nomsa's HLP-B note, verified by Megan for the HSC 350-500 family, reaches P-029's HLP-D brief, the RWP pumps and the agents; the Steward's step 8 wording becomes Megan's v4", async () => {
  const sys = createSystem({ seed: 7 }), { srv, get } = await serve(sys);
  const post = (action, params, who) => fetch(`http://127.0.0.1:${srv.address().port}/api/actions/${action}`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": who }, body: JSON.stringify({ params }) }).then(async (r) => ({ status: r.status, json: await r.json() }));
  const ok = async (p) => { const r = await p; assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  try {
    const hlpb = tagged(sys, "HLP-B"), hlpd = tagged(sys, "HLP-D"), sleeve = sys.ont.list("Part", (p) => p.assetId === hlpb.id && p.name === "Shaft sleeve")[0];
    // 1. Nomsa (P-028) records on HLP-B at step 8
    const id = (await ok(post("add_knowledge_note", { text: NOTE, assetId: hlpb.id, partId: sleeve.id, procedureId: "PRC-CENTRIFUGAL_PUMP-v3", step: 8 }, "P-028"))).decision.objects[0];
    // the HLP-D job for P-029 (no Thabo in the seed) and an RWP-A job, planned by the B-shift supervisor
    const wo = (await ok(post("create_work_order", { assetId: hlpd.id, title: "HLP-D: sleeve and seal inspection" }, "P-009"))).decision.objects[0];
    qualify(sys.ont, "P-029", wo); // P-029's lapsed trade test renewed: schedule_work checks it (Phase G2)
    await ok(post("schedule_work", { workOrderId: wo, assigneeId: "P-029" }, "P-009"));
    const rwp = (await ok(post("create_work_order", { assetId: tagged(sys, "RWP-A").id, title: "RWP-A: seal" }, "P-009"))).decision.objects[0];
    await ok(post("schedule_work", { workOrderId: rwp, assigneeId: "P-030" }, "P-009"));
    // a technician can't verify; 2. Megan (P-002) verifies for the family
    assert.equal((await post("verify_knowledge_note", { noteId: id, scope: "family" }, "P-029")).status, 403);
    await ok(post("verify_knowledge_note", { noteId: id, scope: "family" }, "P-002"));
    // 3. P-029 is told, and it is in his HLP-D brief, first among the watch-outs; and in the RWP-A job's
    const line = `On HLP-B, step 8: ${NOTE} (${id}, verified).`;
    assert.ok((await get("/api/me/notifications", "P-029")).some((n) => n.aboutId === id && n.message.includes(`${wo} on HLP-D`)));
    assert.equal((await get(`/api/workorders/${wo}/brief`, "P-029")).full.watchOuts[0].text, line);
    assert.ok((await get(`/api/workorders/${rwp}/brief`, "P-030")).full.watchOuts.some((x) => x.text === line));
    for (const tag of ["RWP-A", "RWP-B", "RWP-C"]) assert.ok((await get(`/api/assets/${tag}/context`, "P-030")).notes.some((n) => n.id === id && n.verified && n.by === "millwright"), tag);
    // 4. the Procedure Steward, run from the Agent Hub by Megan, puts the step 8 wording to her; she proposes it as v4
    await ok(fetch(`http://127.0.0.1:${srv.address().port}/api/agents/${encodeURIComponent("Procedure Steward")}/run`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": "P-002" }, body: "{}" }).then(async (r) => ({ status: r.status, json: await r.json() })));
    const sug = (await get("/api/suggestions", "P-002")).find((s) => s.signal === "verified-note" && s.key === id);
    assert.equal(sug.proposal.steps[7].text, STEP8);
    await ok(fetch(`http://127.0.0.1:${srv.address().port}/api/agents/${encodeURIComponent("Procedure Steward")}/run`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": "P-002" }, body: "{}" }).then(async (r) => ({ status: r.status, json: await r.json() })));
    assert.equal(sys.ont.list("Suggestion", (s) => s.key === id).length, 2, "one each for P-002 and P-003, however often it runs");
    const v4 = (await ok(post("propose_procedure_version", sug.proposal, "P-002"))).decision.objects[0];
    await ok(post("accept_suggestion", { suggestionId: sug.id }, "P-002"));
    const p4 = (await get(`/api/procedures/${v4}`, "P-001")).procedure;
    assert.deepEqual([p4.version, p4.state, p4.steps[7].text, p4.reason], [4, "draft", STEP8, `Verified field note ${id}: ${NOTE}`]);
    assert.ok((await get("/api/me/notifications", "P-001")).some((n) => n.aboutId === v4));
  } finally { srv.close(); }
});
