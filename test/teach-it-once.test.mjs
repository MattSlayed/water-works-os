// Teach It Once on the server (eon-borrow R4): spoken or typed steps and one photo each become a candidate procedure that
// no job follows until an engineer other than the teacher verifies it, and then only for that asset (controller ruling:
// replacing the class procedure is a separate proposal through the existing release path).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { createMediaStore } from "../src/media.mjs";
import { stepsFromTranscript, TEACH_NOTICE } from "../src/teach.mjs";
import { currentProcedure, procedureFor } from "../src/functions.mjs";
import { expireCaptures } from "../src/capture.mjs";
import { safetyPack } from "../src/safety.mjs";
import { assetContext } from "../src/agents.mjs";
import { jobBrief } from "../src/brief.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER", "WWOS_GEMINI_API_KEY", "WWOS_GEMINI_PROVIDER", "WWOS_EMBED_URL"]) delete process.env[k];

const SPOKEN = "Step one, stop the pump and lock out the motor. Step two: check soft foot with a feeler gauge. Step 3 refit the guard";
const THREE = ["Stop the pump and lock out the motor.", "Check soft foot with a feeler gauge.", "Refit the guard."];
const HLPB = "AST-85704", GEN1 = "AST-94429";
const SEEN = { transcript: SPOKEN, language: "en-ZA", assetTags: [], observations: [], readings: [], uncertain: [], model: "m" };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "teach-"));
const system = (perceive) => createSystem({ seed: 7, media: createMediaStore({ dir: tmp() }), ...(perceive ? { perceive } : {}) });
const as = (sys, id) => { const p = sys.ont.get(id); return { kind: "person", id, clearance: p.clearance, role: p.role }; };
const act = (sys, action, params, who, actor = null) => sys.actions.invoke({ action, params, actor: actor || as(sys, who) });
const serve = async (sys) => {
  const srv = createServer(sys);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (p, { as: who = "P-028", method = "POST", body } = {}) => {
    const res = await fetch(base + p, { method, headers: { "content-type": "application/json", "x-acting-user": who }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const upload = async (contentType, text, who = "P-028") => (await call("/api/media", { as: who, body: { contentType, contentBase64: Buffer.from(text).toString("base64"), name: "c" } })).json.id;
  const raw = async (id, who) => (await fetch(`${base}/api/media/${id}/raw?as=${who}`)).status;
  return { srv, call, upload, raw };
};
const taught = (sys, steps, who = "P-028", extra = {}) => act(sys, "teach_procedure", { assetId: HLPB, steps, ...extra }, who);

test("stepsFromTranscript", () => {
  assert.deepEqual(stepsFromTranscript(SPOKEN), THREE);
  assert.deepEqual(stepsFromTranscript("First stop the pump. Then close the suction valve, next check the coupling. Finally, refit the guard"), ["Stop the pump.", "Close the suction valve.", "Check the coupling.", "Refit the guard."]);
  assert.deepEqual(stepsFromTranscript(""), []);
  assert.deepEqual(stepsFromTranscript(null), []);
  assert.equal(stepsFromTranscript(Array.from({ length: 40 }, (_, i) => `Do thing ${i}.`).join(" ")).length, 30);
  assert.ok(stepsFromTranscript(`Step 1 ${"x".repeat(900)}`)[0].length <= 500);
});

test("read my steps: the viewer's own voice note, on an asset they see, with the s72 notice", async () => {
  let calls = 0;
  const sys = system(async () => { calls++; return structuredClone(SEEN); }), { srv, call, upload } = await serve(sys);
  try {
    const voice = await upload("audio/ogg", "v"), photo = await upload("image/jpeg", "p"), theirs = await upload("audio/ogg", "w", "P-030");
    const r = await call(`/api/assets/${HLPB}/teach/read`, { body: { mediaId: voice } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { mediaId: voice, transcript: SPOKEN, steps: THREE, uncertain: [], notice: TEACH_NOTICE });
    assert.equal(calls, 1);
    assert.ok(sys.audit.all().some((e) => e.action === "perceive_media" && e.ref === voice && e.actor === "P-028"));
    assert.equal((await call(`/api/assets/${HLPB}/teach/read`, { body: { mediaId: photo } })).status, 404, "an image is not a voice note");
    assert.equal((await call(`/api/assets/${HLPB}/teach/read`, { body: { mediaId: theirs } })).status, 404, "another person's recording");
    assert.equal((await call(`/api/assets/${GEN1}/teach/read`, { body: { mediaId: voice } })).status, 404, "an asset hidden from P-028");
    assert.equal((await call(`/api/assets/${HLPB}/teach/read`, { body: {} })).status, 400);
    assert.equal(calls, 1, "nothing refused was read");
  } finally { srv.close(); }
});

test("a voice note nobody can read: no steps, the person types them, nothing is spent", async () => {
  const sys = system(async () => null), { srv, call, upload } = await serve(sys);
  try {
    const voice = await upload("audio/ogg", "v");
    const r = await call(`/api/assets/${HLPB}/teach/read`, { body: { mediaId: voice } });
    assert.deepEqual(r.json, { mediaId: voice, transcript: null, steps: [], uncertain: [], notice: TEACH_NOTICE });
    assert.deepEqual(sys.ont.list("Spend"), []);
  } finally { srv.close(); }
});

test("teach_procedure: a candidate, never released, every step behind a permit and isolation", async () => {
  const sys = system(), { srv, upload } = await serve(sys);
  try {
    const voice = await upload("audio/ogg", "v"), p1 = await upload("image/jpeg", "one"), p2 = await upload("image/jpeg", "two"), other = await upload("image/jpeg", "x", "P-030");
    const r = taught(sys, [{ text: THREE[0], photoId: p1 }, { text: THREE[1], photoId: p2 }, { text: THREE[2] }], "P-028", { voiceId: voice, transcript: SPOKEN });
    assert.equal(r.status, "done", r.reason);
    const id = r.decision.objects[0], pr = sys.ont.get(id);
    assert.match(id, /^PRC-TAUGHT-/);
    assert.equal(pr.state, "candidate");
    assert.equal(pr.status, "candidate");
    assert.equal(pr.version, null);
    assert.equal(pr.template, "centrifugal_pump");
    assert.equal(pr.assetId, HLPB);
    assert.equal(pr.source, "teach-it-once");
    assert.equal(pr.contributorRole, "millwright");
    assert.equal(pr.minClearance, "technician");
    assert.deepEqual(pr.steps[0], { id: `${id}-S01`, step: 1, text: THREE[0], photoId: p1, intrusive: true, hazard: null, expectedMinutes: 25, partNames: [], requires: { permit: true, isolation: true, reading: null } });
    assert.ok(pr.steps.every((s) => s.requires.permit && s.requires.isolation));
    assert.equal(sys.ont.get(p1).procedureId, id);
    assert.equal(sys.ont.get(voice).procedureId, id);
    const told = sys.ont.list("Notification", (n) => n.aboutId === id).flatMap((n) => n.to);
    assert.deepEqual(told.sort(), ["P-002", "P-003"], "engineers outside NOVATEK who see the asset, not P-047");
    // never released, never used by a job
    const rel = act(sys, "release_procedure", { procedureId: id }, "P-001");
    assert.equal(rel.status, "refused");
    assert.equal(rel.reason, `${id} is candidate, not a draft`);
    assert.equal(currentProcedure(sys.ont.list("Procedure"), "centrifugal_pump").id, "PRC-CENTRIFUGAL_PUMP-v3");
    assert.equal(procedureFor(sys.ont.list("Procedure"), { assetId: HLPB, title: "Overhaul" }, "centrifugal_pump").id, "PRC-CENTRIFUGAL_PUMP-v3");
    // the same media cannot be taught twice
    assert.equal(taught(sys, [{ text: "Again.", photoId: p1 }]).reason, `media ${p1} not found`);
    // refusals
    const bad = (steps, extra) => taught(sys, steps, "P-028", extra);
    const fresh = await upload("image/jpeg", "f");
    assert.equal(bad([{ text: "a", photoId: fresh }, { text: "b", photoId: fresh }]).reason, "a photo belongs to one step");
    assert.equal(bad(Array.from({ length: 31 }, (_, i) => ({ text: `s${i}` }))).reason, "steps is a list of 1 to 30, each with text up to 500 characters");
    assert.equal(bad([]).reason, "steps is a list of 1 to 30, each with text up to 500 characters");
    assert.equal(bad([{ text: "x".repeat(501) }]).reason, "steps is a list of 1 to 30, each with text up to 500 characters");
    assert.equal(bad([{ text: "a", photoId: voice }]).reason, `media ${voice} not found`);
    assert.equal(bad([{ text: "a", photoId: other }]).reason, `media ${other} not found`);
    assert.equal(bad([{ text: "a" }], { voiceId: fresh }).reason, `media ${fresh} not found`);
    const viaAgent = act(sys, "teach_procedure", { assetId: HLPB, steps: [{ text: "a" }] }, null, { kind: "agent", id: "Site Agent", clearance: "technician", onBehalfOf: "P-028" });
    assert.equal(viaAgent.status, "refused");
    assert.equal(viaAgent.reason, "teach_procedure is human-only");
    // revert: withdrawn, media released, notices removed
    const undo = sys.actions.reverse(r.decision.id, as(sys, "P-028"));
    assert.notEqual(undo.status, "refused", undo.reason);
    assert.equal(sys.ont.get(id).state, "withdrawn");
    assert.ok(!sys.ont.get(p1).procedureId);
    assert.deepEqual(sys.ont.list("Notification", (n) => n.aboutId === id), []);
  } finally { srv.close(); }
});

test("an engineer who did not teach it verifies it; it serves that asset only, a class change is a separate proposal", async () => {
  const sys = system(), now = sys.tel.now();
  const id = taught(sys, [{ text: THREE[0] }, { text: THREE[1] }, { text: THREE[2] }]).decision.objects[0];
  const v = (who) => act(sys, "verify_taught_procedure", { procedureId: id }, who);
  assert.equal(v("P-028").reason, "verify_taught_procedure needs engineer clearance");
  const own = taught(sys, [{ text: "Mine." }], "P-002").decision.objects[0];
  assert.equal(act(sys, "verify_taught_procedure", { procedureId: own }, "P-002").reason, "the person who taught it does not verify it");
  const ok = v("P-002");
  assert.equal(ok.status, "done", ok.reason);
  const pr = sys.ont.get(id);
  assert.equal(pr.state, "verified");
  assert.equal(pr.scope, "asset");
  assert.equal(pr.assetId, HLPB);
  assert.equal(pr.basedOn, "PRC-CENTRIFUGAL_PUMP-v3");
  assert.equal(pr.version, null, "no class version is taken");
  assert.deepEqual(pr.verified, [{ by: "human:reliability_engineer", at: now }]);
  assert.equal(pr.verifiedBy, "P-002");
  assert.equal(pr.verifiedAt, now);
  assert.equal(pr.reason, "Taught on site by a millwright; verified by an engineer");
  assert.equal(v("P-003").reason, `${id} is not a candidate taught on site`);
  assert.deepEqual(sys.ont.list("Notification", (n) => n.aboutId === id && n.to.includes("P-001")).length, 1, "the works manager is told");
  // not released: the class procedure is untouched
  assert.equal(act(sys, "release_procedure", { procedureId: id }, "P-001").reason, `${id} is verified, not a draft`);
  assert.equal(currentProcedure(sys.ont.list("Procedure"), "centrifugal_pump").id, "PRC-CENTRIFUGAL_PUMP-v3");
  // a job on this asset follows it; a job on a sister asset follows the class procedure
  const procs = sys.ont.list("Procedure");
  assert.equal(procedureFor(procs, { assetId: HLPB, title: "Overhaul" }, "centrifugal_pump").id, id);
  const sister = sys.ont.list("Asset", (a) => a.template === "centrifugal_pump" && a.id !== HLPB)[0];
  assert.equal(procedureFor(procs, { assetId: sister.id, title: "Overhaul" }, "centrifugal_pump").id, "PRC-CENTRIFUGAL_PUMP-v3");
  assert.equal(procedureFor(procs, { assetId: HLPB, title: "Vibration survey" }, "centrifugal_pump").id, "PRC-CENTRIFUGAL_PUMP-v3", "a survey takes only checks that need no permit, so it falls back");
  // replacing the class procedure: a person proposes a version and the works manager releases it, as for any version
  const prop = act(sys, "propose_procedure_version", { procedureId: id, steps: pr.steps.map((s) => ({ text: s.text })), reason: "Taught on HLP-B, proposed for the class" }, "P-002");
  assert.equal(prop.status, "done", prop.reason);
  const v4 = prop.decision.objects[0];
  assert.equal(sys.ont.get(v4).state, "draft");
  assert.equal(currentProcedure(sys.ont.list("Procedure"), "centrifugal_pump").id, "PRC-CENTRIFUGAL_PUMP-v3");
  assert.equal(act(sys, "release_procedure", { procedureId: v4 }, "P-001").status, "done");
  assert.equal(currentProcedure(sys.ont.list("Procedure"), "centrifugal_pump").id, v4);
});

test("a verifier needs a competence that counts today", () => {
  const sys = system();
  const id = taught(sys, [{ text: THREE[0] }]).decision.objects[0];
  for (const c of sys.ont.list("Competency", (x) => x.personId === "P-003")) sys.ont.upsert({ id: c.id, type: "Competency", validTo: "2020-01-01" });
  assert.equal(act(sys, "verify_taught_procedure", { procedureId: id }, "P-003").reason, "a verifier needs a competence that counts today");
});

test("who may play its photos, and how long they are kept", async () => {
  const sys = system(), { srv, call, upload, raw } = await serve(sys);
  try {
    const p1 = await upload("image/jpeg", "one"), p2 = await upload("image/jpeg", "two");
    const id = taught(sys, [{ text: THREE[0], photoId: p1 }, { text: THREE[1], photoId: p2 }]).decision.objects[0];
    assert.equal(await raw(p1, "P-028"), 200);
    assert.equal(await raw(p1, "P-002"), 200, "an engineer who sees the procedure");
    assert.equal(await raw(p1, "P-030"), 404);
    const a = await call(`/api/procedures/${id}`, { as: "P-002", method: "GET" }), b = await call(`/api/procedures/${id}`, { as: "P-028", method: "GET" });
    assert.equal(a.json.procedure.mayVerifyTaught, true);
    assert.equal(b.json.procedure.mayVerifyTaught, false);
    assert.deepEqual(a.json.procedure.steps[0].photo, { id: p1, raw: true });
    assert.equal(a.json.procedure.steps[0].photoId, p1);
    assert.deepEqual(b.json.procedure.steps[0].photo, { id: p1, raw: true }, "the teacher plays their own");
    const late = new Date(Date.parse(sys.ont.get(p1).at) + 91 * 864e5).toISOString();
    expireCaptures(sys.ont, late);
    assert.equal(sys.ont.get(p1).state, "archived", "a candidate's photos archive at 90 days");
    assert.equal(sys.ont.get(p2).state, "archived");
    // verified: they stay
    const q = await upload("image/jpeg", "three"), id2 = taught(sys, [{ text: "Stop it.", photoId: q }]).decision.objects[0];
    assert.equal(act(sys, "verify_taught_procedure", { procedureId: id2 }, "P-002").status, "done");
    expireCaptures(sys.ont, new Date(Date.parse(sys.ont.get(q).at) + 91 * 864e5).toISOString());
    assert.equal(sys.ont.get(q).state, "live");
    // an unverified candidate's photo shown to the engineer is not offered once archived
    const c = await call(`/api/procedures/${id}`, { as: "P-002", method: "GET" });
    assert.deepEqual(c.json.procedure.steps[0].photo, { id: p1, raw: false });
  } finally { srv.close(); }
});

// one procedure rule (controller ruling): every reader of "the procedure for this asset" follows the job's lookup
test("with a verified taught procedure on an asset, copilot, safety and the brief read it; a sister asset reads the class SOP", async () => {
  const sys = system(), now = sys.tel.now(), view = sys.ont.view(as(sys, "P-002"));
  const id = taught(sys, [{ text: THREE[0] }, { text: THREE[1] }]).decision.objects[0];
  assert.equal(act(sys, "verify_taught_procedure", { procedureId: id }, "P-002").status, "done");
  sys.ont.upsert({ id, type: "Procedure", stale_after: "2026-01-01T00:00:00.000Z", steps: sys.ont.get(id).steps.map((s, i) => (i < 2 ? { ...s, hazard: "Stored energy" } : s)) });
  const sister = sys.ont.list("Asset", (a) => a.positionTag === "HLP-C")[0];
  sys.ont.upsert({ id: "WO-T4", type: "WorkOrder", assetId: sister.id, title: "Overhaul", state: "open", planned: now.slice(0, 10) });
  const CLASS = "PRC-CENTRIFUGAL_PUMP-v3";
  // safety pack cites the procedure it read
  // safety is the union: the taught hazards and the class SOP's, each citing its own procedure; a sister reads the class only
  const cites = (a) => safetyPack(sys.ont, sys.ont.get(a), { today: now.slice(0, 10) }).hazards.map((h) => h.cite.split("#")[0]);
  assert.ok(cites(HLPB).includes(id) && cites(HLPB).includes(CLASS));
  assert.ok(cites(sister.id).every((c) => c === CLASS) && cites(sister.id).length === cites(HLPB).filter((c) => c === CLASS).length);
  // the asset context (Copilot, asset page, agents) lists the taught steps
  const ctxSteps = assetContext(sys.ont, as(sys, "P-002"), HLPB, { now }).procedure.steps;
  assert.deepEqual(ctxSteps.slice(0, 2).map((s) => s.text), [THREE[0], THREE[1]]);
  assert.ok(ctxSteps.length > 2, "and the class hazards and readings after them");
  assert.equal(assetContext(sys.ont, as(sys, "P-002"), sister.id, { now }).procedure.id, CLASS);
  // the brief's review-date line names the procedure the job follows
  const woOn = (a) => sys.ont.list("WorkOrder", (w) => w.assetId === a && !["closed", "cancelled"].includes(w.state))[0].id;
  assert.ok(JSON.stringify(jobBrief(view, woOn(HLPB), { now })).includes(`${id}`));
  assert.ok(!JSON.stringify(jobBrief(view, woOn(sister.id), { now })).includes(id));
  // the Copilot offers a lesson written on the taught step, here and not on the sister
  const n = act(sys, "add_knowledge_note", { text: "feeler gauge is in the grey toolbox, left drawer", procedureId: id, step: 2, assetId: HLPB }, "P-028").decision.objects[0];
  assert.equal(act(sys, "verify_knowledge_note", { noteId: n, scope: "asset" }, "P-002").status, "done");
  const here = await sys.copilot.open({ assetId: HLPB, step: 2, user: as(sys, "P-029") }).ask("what next?");
  assert.ok(here.answer.includes(`[${n}]`), here.answer);
  const there = await sys.copilot.open({ assetId: sister.id, step: 2, user: as(sys, "P-029") }).ask("what next?");
  assert.ok(!there.answer.includes(`[${n}]`));
});

test("a job on an asset with a verified taught procedure keeps the class hazards, reading gates and part scope; the verifier sees what the taught steps leave out", async () => {
  const sys = system(), { srv, call } = await serve(sys);
  try {
    const id = taught(sys, [{ text: THREE[0] }]).decision.objects[0];
    const view = async (who) => (await call(`/api/procedures/${id}`, { as: who, method: "GET" })).json.procedure;
    const before = await view("P-002");
    assert.ok(before.uncovered.some((s) => s.hazard) && before.uncovered.some((s) => s.reading), "the verifier sees the class steps with a hazard or a reading");
    assert.equal(act(sys, "verify_taught_procedure", { procedureId: id }, "P-002").status, "done");
    const cls = sys.ont.get("PRC-CENTRIFUGAL_PUMP-v3"), merged = procedureFor(sys.ont.list("Procedure"), { assetId: HLPB, title: "Overhaul" }, "centrifugal_pump");
    assert.equal(merged.id, id);
    assert.equal(merged.steps[0].text, THREE[0]);
    for (const s of cls.steps.filter((x) => x.hazard || x.requires?.reading)) assert.ok(merged.steps.some((m) => m.text === s.text && m.hazard === s.hazard && JSON.stringify(m.requires) === JSON.stringify(s.requires) && m.partNames.join() === s.partNames.join()), `class step ${s.step} carried`);
    assert.deepEqual(merged.steps.map((s) => s.step), merged.steps.map((_, i) => i + 1));
    // the job's own execution holds the reading gate: a reading step is in it, and cannot be signed without the reading
    const wo = sys.ont.list("WorkOrder", (w) => w.title === "HLP-B: 6-monthly inspection and overhaul")[0], who = "P-028";
    const permit = act(sys, "open_permit", { assetId: HLPB, kind: "general", holderId: who }, "P-009").decision.objects[0];
    act(sys, "record_isolation", { permitId: permit, point: "MCC-2 feeder 4" }, "P-009");
    act(sys, "verify_isolation", { permitId: permit, point: "MCC-2 feeder 4" }, "P-008");
    const started = act(sys, "start_execution", { workOrderId: wo.id, personId: who }, who);
    assert.equal(started.status, "done", started.reason);
    const ex = sys.ont.get(started.decision.objects[0]), proc = sys.ont.get(ex.procedureId), gate = proc.steps.find((s) => s.requires?.reading);
    assert.equal(proc.id, id, "the job follows the taught procedure, with the class reading gate in it");
    assert.ok(cls.steps.some((s) => JSON.stringify(s.requires.reading) === JSON.stringify(gate.requires.reading)));
    for (const s of proc.steps.filter((x) => x.step < gate.step)) assert.equal(act(sys, "complete_step", { executionId: ex.id, step: s.step }, who).status, "done", `step ${s.step}`);
    const refused = act(sys, "complete_step", { executionId: ex.id, step: gate.step }, who);
    assert.equal(refused.status, "refused");
    assert.match(refused.reason, /reading|measure/i, refused.reason);  } finally { srv.close(); }
});

test("only a released or verified procedure is a source for a permit draft; the Knowledge tools label a candidate", async () => {
  const sys = system();
  const id = taught(sys, [{ text: THREE[0] }]).decision.objects[0];
  const draft = (cite) => act(sys, "draft_document", { kind: "permit", title: "Permit draft: HLP-B", body: `Stop the pump [${cite}].\nLock out the motor [PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S02].`, aboutId: HLPB }, "P-008");
  const cand = draft(`${id}#${id}-S01`);
  assert.equal(cand.status, "done");
  assert.deepEqual(sys.ont.get(cand.decision.objects[0]).data.notWritten, [`Stop the pump [${id}#${id}-S01].`], "a candidate is no source");
  assert.equal(act(sys, "verify_taught_procedure", { procedureId: id }, "P-002").status, "done");
  assert.deepEqual(sys.ont.get(draft(`${id}#${id}-S01`).decision.objects[0]).data.notWritten, [], "verified, it is");
  const id2 = taught(sys, [{ text: "Quokka step." }], "P-029").decision.objects[0];
  const tools = createKgTools({ backend: createMemoryBackend(sys), ont: sys.ont, tel: sys.tel });
  const r = await tools.find((x) => x.name === "documents").run({ aboutId: id2 }, { id: "P-002", clearance: "engineer" });
  const steps = r.items.filter((i) => i.type === "ProcedureStep" && i.id === id2);
  assert.ok(steps.length && steps.every((s) => s.snippet.startsWith("[unverified candidate")), "candidate steps are labelled, never plain procedure steps");
});
test("a taught procedure the class has moved past is stale: the asset reads the class SOP until an engineer verifies it again", async () => {
  const sys = system(), { srv, call } = await serve(sys);
  try {
    const id = taught(sys, [{ text: THREE[0] }]).decision.objects[0], cites = () => safetyPack(sys.ont, sys.ont.get(HLPB), { today: sys.tel.now().slice(0, 10) }).hazards.map((h) => h.cite.split("#")[0]);
    const procFor = () => procedureFor(sys.ont.list("Procedure"), { assetId: HLPB, title: "Overhaul" }, "centrifugal_pump").id;
    assert.equal(act(sys, "verify_taught_procedure", { procedureId: id }, "P-002").status, "done");
    assert.equal(procFor(), id);
    // the class moves on: a new version is proposed from the old one and released
    const cls = sys.ont.get("PRC-CENTRIFUGAL_PUMP-v3");
    const v4 = act(sys, "propose_procedure_version", { procedureId: cls.id, steps: [...cls.steps.map((s) => ({ text: s.text, hazard: s.hazard, requires: s.requires })), { text: "Check the new guard interlock", hazard: "Rotating shaft", requires: { permit: true, isolation: true } }], reason: "A new interlock" }, "P-002").decision.objects[0];
    assert.equal(act(sys, "release_procedure", { procedureId: v4 }, "P-001").status, "done");
    assert.equal(procFor(), v4, "stale: the job reads the class SOP");
    assert.ok(cites().length && cites().every((c) => c === v4));
    const shown = (await call(`/api/procedures/${id}`, { as: "P-002", method: "GET" })).json.procedure;
    assert.equal(shown.taughtStale, true);
    assert.equal(shown.mayVerifyTaught, true);
    assert.equal(act(sys, "verify_taught_procedure", { procedureId: id }, "P-028").status, "refused", "the teacher still does not verify it");
    // verified again, it is back and carries the new class hazards
    assert.equal(act(sys, "verify_taught_procedure", { procedureId: id }, "P-003").status, "done");
    assert.equal(procFor(), id);
    assert.equal(sys.ont.get(id).basedOn, v4);
    assert.ok(sys.ont.get(id).steps.some((s) => s.text === "Check the new guard interlock" && s.hazard === "Rotating shaft"));
    assert.equal(sys.ont.get(id).steps.filter((s) => s.classStep == null).length, 1, "the taught steps are kept once");
    assert.ok(cites().includes(id) || cites().includes(v4));
    assert.equal((await call(`/api/procedures/${id}`, { as: "P-002", method: "GET" })).json.procedure.taughtStale, false);
    assert.equal(act(sys, "verify_taught_procedure", { procedureId: id }, "P-002").reason, `${id} is not a candidate taught on site`);
  } finally { srv.close(); }
});
// ---------- Task 6: the form and the candidate, in the asset page and the procedure page ----------
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
test("the teach form, the candidate notice, and where they are wired", async () => {
  const web = await import("../web/capture.js");
  assert.equal(web.TEACH_NOTICE, TEACH_NOTICE);
  const t = web.teachHtml("HLP-B", esc);
  for (const x of ["Teach it once: speak the steps of a job on HLP-B", "It becomes a candidate procedure, never released, until an engineer verifies it.", TEACH_NOTICE, 'id="tvoice"', 'id="tiread"', ">Read my steps<", 'id="tsend"', ">Submit for an engineer to verify<", 'id="tadd"', 'id="tsteps"', 'accept="audio/*"']) assert.ok(t.includes(x), x);
  assert.ok(t.indexOf(TEACH_NOTICE) < t.indexOf('id="tiread"'), "the s72 notice comes before the Read button");
  const s = web.teachStepsHtml(["Stop the pump.", "<x>"], esc);
  for (const x of ['data-tstep="0"', 'data-tphoto="1"', "Stop the pump.", "&lt;x&gt;", "One photo for this step", 'accept="image/jpeg,image/png"', 'maxlength="500"']) assert.ok(s.includes(x), x);
  assert.ok(web.teachStepsHtml(["a"], esc, 4).includes('data-tstep="4"'), "an added step continues the numbering");
  const p = { source: "teach-it-once", state: "candidate", contributorRole: "millwright", created: "2026-10-14T06:00:00.000Z", transcript: "said", mayVerifyTaught: true,
    steps: [{ step: 1, text: "Stop the pump.", photo: { id: "MED-1", raw: true } }, { step: 2, text: "Refit the guard.", photo: { id: "MED-2", raw: false } }] };
  const h = web.taughtHtml(p, (id) => `/raw/${id}`, esc);
  for (const x of ["Candidate procedure", "taught on site by a millwright on 2026-10-14", "Not released and not used for any job: an engineer verifies it first.", 'href="/raw/MED-1"', "Photo not available to you", "What was said", 'id="tverify"']) assert.ok(h.includes(x), x);
  assert.ok(!web.taughtHtml({ ...p, mayVerifyTaught: false }, (id) => id, esc).includes('id="tverify"'));
  assert.equal(web.taughtHtml({ source: "sop" }, (id) => id, esc), "");
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), slice = (a, b) => app.slice(app.indexOf(a), app.indexOf(b));
  for (const x of ["teachHtml(a.positionTag, esc)", "bindTeach($(\"#tab\"), id)"]) assert.ok(slice("  async asset(arg)", "  async work()").includes(x), x);
  for (const x of ["taughtHtml(", "/api/actions/verify_taught_procedure", "procSuffix(p)"]) assert.ok(slice("  async procedure(id)", "  async mywork()").includes(x), x);
  assert.ok(app.indexOf("function bindTeach(") < app.indexOf("// ---------- Ask:"), "outside the Ask slice");
  for (const x of ["/teach/read", "/api/actions/teach_procedure", "uploadFiles("]) assert.ok(slice("function bindTeach(", "// ---------- Ask:").includes(x), x);
});

test("the verify view: what the class carries in, what it does not cover, and a stale one", async () => {
  const web = await import("../web/capture.js");
  const uncovered = [{ id: "S9", step: 4, text: "Check the seal-water flow", hazard: "Pressurised water", reading: { partName: "Seal", measure: "flow", unit: "l/min" } }];
  const cand = web.taughtHtml({ source: "teach-it-once", state: "candidate", contributorRole: "<b>", created: "2026-10-14T06:00:00.000Z", steps: [{ step: 1, text: "<i>Stop</i>" }], uncovered, mayVerifyTaught: true }, (id) => id, esc);
  for (const x of ["Class steps with a hazard or a reading this procedure does not cover", "Check the seal-water flow", "Pressurised water", "flow", "carried in when you verify", "&lt;i&gt;Stop&lt;/i&gt;", "a &lt;b&gt;"]) assert.ok(cand.includes(x), x);
  assert.ok(!cand.includes("<i>Stop"), "taught text is escaped");
  const ver = web.taughtHtml({ source: "teach-it-once", state: "verified", contributorRole: "millwright", created: "2026-10-14T06:00:00.000Z", verifiedAt: "2026-10-15T08:00:00.000Z",
    steps: [{ step: 1, text: "Stop the pump." }, { step: 2, text: "Check the seal-water flow", classStep: 4, hazard: "Pressurised water" }] }, (id) => id, esc);
  for (const x of ["Taught on site", "verified by an engineer", "2026-10-15", "this asset only", "Carried in from the class procedure", "Check the seal-water flow", "A person approves"]) assert.ok(ver.includes(x), x);
  assert.ok(!ver.includes('id="tverify"') && !ver.includes("Not released"));
  const stale = web.taughtHtml({ source: "teach-it-once", state: "verified", taughtStale: true, mayVerifyTaught: true, contributorRole: "millwright", created: "2026-10-14T06:00:00.000Z", steps: [{ step: 1, text: "Stop." }], uncovered }, (id) => id, esc);
  for (const x of ["Stale", "class procedure has moved on", "follow the class procedure", 'id="tverify"', "Verify again", "Check the seal-water flow"]) assert.ok(stale.includes(x), x);
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), proc = app.slice(app.indexOf("  async procedures()"), app.indexOf("  async mywork()"));
  for (const x of ["procSuffix(p)", "versionLabel(v)"]) assert.ok(proc.includes(x), x);
});
