// Consent at capture and a second reviewer before a note leaves the site (eon-borrow Task 3): consent is recorded when
// captured; one verifier keeps a lesson on site; leaving needs a different second engineer whose basis is recorded; the
// export is manager only, carries roles not names and no plant tag.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { createMediaStore } from "../src/media.mjs";
import { captureFrom } from "../src/capture.mjs";
import { lessonsAt, leavesSite, BEYOND_NOTICE } from "../src/lessons.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER", "WWOS_GEMINI_API_KEY", "WWOS_GEMINI_PROVIDER", "WWOS_EMBED_URL"]) delete process.env[k];

const NOW = "2026-10-14T06:00:00.000Z";
const SAID = "HLP-B step 3: soft foot again, shim the motor NDE foot 0.2 mm before the feeler gauge check";
const system = (opts = {}) => createSystem({ seed: 7, media: createMediaStore({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "beyond-")) }), ...opts });
const as = (sys, id) => { const p = sys.ont.get(id); return { kind: "person", id, clearance: p.clearance, role: p.role }; };
const mediaOf = (sys, who, contentType, text) => {
  const { sha, size } = sys.media.put({ contentType, contentBase64: Buffer.from(text).toString("base64") }), p = sys.ont.get(who);
  const id = `MED-T${Math.random().toString(36).slice(2, 8)}`;
  sys.ont.upsert({ id, type: "Media", sha, contentType, size, name: "c", contributorId: who, at: sys.tel.now(), minClearance: p.clearance, audience: [who], state: "live" });
  return id;
};
const capture = (sys, consent, who = "P-028") => captureFrom(sys, { media: { id: mediaOf(sys, who, "audio/ogg", `x${Math.random()}`) }, perception: null, contributor: as(sys, who), text: SAID, ...(consent ? { consent } : {}) });
const serve = async (sys) => {
  const srv = createServer(sys);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (p, { as: who = "P-028", method = "POST", body } = {}) => {
    const res = await fetch(base + p, { method, headers: { "content-type": "application/json", "x-acting-user": who }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const upload = async (contentType, text, who = "P-028") => (await call("/api/media", { as: who, body: { contentType, contentBase64: Buffer.from(text).toString("base64"), name: "c" } })).json.id;
  return { srv, call, upload };
};

test("consent is recorded when captured, site by default", () => {
  const sys = system(), a = capture(sys, "beyond"), b = capture(sys);
  assert.deepEqual(sys.ont.get(a).consent, { scope: "beyond", at: NOW }); assert.deepEqual(sys.ont.get(b).consent, { scope: "site", at: NOW });
  assert.throws(() => capture(sys, "world"), /consent is site or beyond/);
});

test("one verifier for the site, a second engineer before it leaves, each with their basis recorded", () => {
  const sys = system(), id = capture(sys, "beyond"), act = (a, p, who) => sys.actions.invoke({ action: a, params: p, actor: as(sys, who) });
  assert.equal(act("verify_knowledge_note", { noteId: id, scope: "asset" }, "P-002").status, "done");
  assert.deepEqual(sys.ont.get(id).verifierBasis, { role: "reliability_engineer", clearance: "engineer", competencies: ["CMP-068"] });
  assert.deepEqual(lessonsAt(sys.ont.view({ id: "P-030", clearance: "technician" }), { procedureId: "PRC-CENTRIFUGAL_PUMP-v3", step: 3, assetId: "AST-85704" }).map((n) => n.id), [id]); // on site after one verify
  assert.equal(act("review_beyond_site", { noteId: id }, "P-002").reason, "a second reviewer is someone other than the engineer who verified it");
  assert.equal(act("review_beyond_site", { noteId: id }, "P-028").reason, "review_beyond_site needs engineer clearance");
  assert.equal(act("review_beyond_site", { noteId: id }, "P-003").status, "done");
  assert.deepEqual(sys.ont.get(id).beyond, { reviewedBy: "P-003", basis: { role: "reliability_engineer", clearance: "engineer", competencies: ["CMP-069", "CMP-070"] }, at: NOW });
  assert.equal(act("review_beyond_site", { noteId: id }, "P-001").reason, `${id} is already reviewed for use beyond the site`);
  assert.equal(leavesSite(sys.ont.get(id), NOW), true);
  sys.ont.upsert({ id, type: "KnowledgeNote", verifiedBy: "P-003" }); assert.equal(leavesSite(sys.ont.get(id), NOW), false); // one person twice is not two reviewers
  const site = capture(sys); act("verify_knowledge_note", { noteId: site, scope: "asset" }, "P-002");
  assert.equal(act("review_beyond_site", { noteId: site }, "P-003").reason, "the contributor did not consent to use beyond the site");
  const un = capture(sys, "beyond");
  assert.equal(act("review_beyond_site", { noteId: un }, "P-003").reason, `${un} is not verified on site yet`);
});

test("the contributor never reviews their own capture; a reviewer with no competence that counts is refused; revert clears the review", () => {
  const sys = system(), act = (a, p, who) => sys.actions.invoke({ action: a, params: p, actor: as(sys, who) });
  const own = capture(sys, "beyond", "P-002");
  assert.equal(act("verify_knowledge_note", { noteId: own, scope: "asset" }, "P-003").status, "done");
  assert.equal(act("review_beyond_site", { noteId: own }, "P-002").reason, "the contributor does not review their own capture");
  const id = capture(sys, "beyond");
  act("verify_knowledge_note", { noteId: id, scope: "asset" }, "P-002");
  for (const c of sys.ont.list("Competency", (x) => x.personId === "P-003")) sys.ont.upsert({ id: c.id, type: "Competency", validTo: "2026-01-01" }); // all lapsed
  assert.equal(act("review_beyond_site", { noteId: id }, "P-003").reason, "a reviewer needs a competence that counts today");
  const sys2 = system(), id2 = capture(sys2, "beyond"), a2 = (x, p, who) => sys2.actions.invoke({ action: x, params: p, actor: as(sys2, who) });
  a2("verify_knowledge_note", { noteId: id2, scope: "asset" }, "P-002");
  const done = a2("review_beyond_site", { noteId: id2 }, "P-003");
  assert.equal(done.status, "done");
  assert.equal(sys2.actions.reverse(done.decision.id, as(sys2, "P-003")).status, "done");
  assert.equal(sys2.ont.get(id2).beyond ?? null, null);
});

test("the export: manager only, roles not names, tags removed", async () => {
  const sys = system(), { srv, call } = await serve(sys), act = (a, p, who) => sys.actions.invoke({ action: a, params: p, actor: as(sys, who) });
  try {
    const id = capture(sys, "beyond");
    const before = await call("/api/knowledge", { as: "P-003", method: "GET" });
    assert.equal(act("verify_knowledge_note", { noteId: id, scope: "asset" }, "P-002").status, "done");
    const pre = (who) => call("/api/knowledge", { as: who, method: "GET" }).then((r) => r.json);
    const n3 = (await pre("P-003")).notes.find((n) => n.id === id);
    assert.deepEqual([n3.mayReviewBeyond, n3.consent, n3.beyond], [true, "beyond", null]);
    assert.equal((await pre("P-002")).notes.find((n) => n.id === id).mayReviewBeyond, false);
    assert.equal(before.status, 200);
    assert.equal((await pre("P-002")).canExport, false); assert.equal((await pre("P-001")).canExport, true);
    assert.equal(act("review_beyond_site", { noteId: id }, "P-003").status, "done");
    assert.equal((await call("/api/knowledge/beyond-site", { as: "P-002", method: "GET" })).status, 403);
    const r = await call("/api/knowledge/beyond-site", { as: "P-001", method: "GET" });
    assert.equal(r.status, 200);
    assert.equal(r.json.notice, BEYOND_NOTICE);
    assert.deepEqual(r.json.notes, [{ id, text: "[tag removed] step 3: soft foot again, shim the motor NDE foot 0.2 mm before the feeler gauge check",
      template: "centrifugal_pump", procedureId: "PRC-CENTRIFUGAL_PUMP-v3", step: 3, contributorRole: "millwright", consentAt: NOW,
      reviews: [{ role: "reliability_engineer", at: NOW }, { role: "reliability_engineer", at: NOW }] }]);
    const s = JSON.stringify(r.json);
    for (const bad of ["P-0", "Nomsa", "Megan", "Gift", "HLP-B", "AST-"]) assert.ok(!s.includes(bad), bad);
    const site = capture(sys); act("verify_knowledge_note", { noteId: site, scope: "asset" }, "P-002");
    assert.equal((await call("/api/knowledge/beyond-site", { as: "P-001", method: "GET" })).json.notes.length, 1, "a site-only note never leaves");
  } finally { srv.close(); }
});

test("the Ask route records the contributor's consent with each capture", async () => {
  const sys = system({ perceive: async () => ({ transcript: SAID, language: "en-ZA", assetTags: ["HLP-B"], observations: [], readings: [], uncertain: [], model: "fake" }) }), { srv, call, upload } = await serve(sys);
  try {
    const m = await upload("audio/wav", "RIFF a voice note");
    const r = await call("/api/plant/ask", { body: { question: "HLP-B soft foot", mediaIds: [m], consentBeyond: true } });
    assert.equal(r.status, 200); assert.equal(r.json.captured[0].consent, "beyond"); assert.equal(sys.ont.get(r.json.captured[0].noteId).consent.scope, "beyond");
    const m2 = await upload("audio/wav", "RIFF another");
    const bad = await call("/api/plant/ask", { body: { question: "HLP-B soft foot", mediaIds: [m2], consentBeyond: "yes" } });
    assert.equal(bad.status, 400); assert.equal(bad.json.error, "consentBeyond is true or false");
    const d = await call("/api/plant/ask", { body: { question: "HLP-B soft foot", mediaIds: [m2] } });
    assert.equal(d.json.captured[0].consent, "site");
  } finally { srv.close(); }
});

const cleared = (sys, id) => { const act = (a, p, who) => sys.actions.invoke({ action: a, params: p, actor: as(sys, who) }); act("verify_knowledge_note", { noteId: id, scope: "asset" }, "P-002"); act("review_beyond_site", { noteId: id }, "P-003"); };

test("an agent never supplies consent beyond the site", () => {
  const sys = system(), mid = mediaOf(sys, "P-028", "audio/ogg", "a");
  const r = sys.actions.invoke({ action: "capture_knowledge", params: { mediaIds: [mid], contributorId: "P-028", text: SAID, consent: "beyond" }, actor: { kind: "agent", id: "Chat Intake", onBehalfOf: "P-028", clearance: "technician" }, autonomy: "act" });
  assert.notEqual(r.status, "done");
  assert.equal(sys.ont.list("KnowledgeNote").some((n) => n.consent?.scope === "beyond"), false);
});

test("the contributor withdraws consent after it is cleared: it stays on site and leaves no export", () => {
  const sys = system(), id = capture(sys, "beyond"), act = (a, p, who) => sys.actions.invoke({ action: a, params: p, actor: as(sys, who) });
  cleared(sys, id);
  assert.equal(leavesSite(sys.ont.get(id), NOW), true);
  assert.equal(act("withdraw_capture", { noteId: id, mode: "consent" }, "P-002").status, "refused"); // not the contributor's
  assert.equal(act("withdraw_capture", { noteId: id, mode: "consent" }, "P-028").status, "done");
  const n = sys.ont.get(id);
  assert.equal(n.consent.scope, "site"); assert.ok(!n.beyond); assert.equal(leavesSite(n, NOW), false); assert.equal(!!n.verified, true, "the lesson stays on site");
  assert.equal(act("withdraw_capture", { noteId: id, mode: "consent" }, "P-028").reason, `${id} was not shared for use beyond the site`);
});

test("re-verifying clears the second review: a fresh one is needed", () => {
  const sys = system(), id = capture(sys, "beyond"), act = (a, p, who) => sys.actions.invoke({ action: a, params: p, actor: as(sys, who) });
  cleared(sys, id);
  sys.ont.upsert({ id, type: "KnowledgeNote", stale_after: "2026-10-01" }); // due again
  assert.equal(act("verify_knowledge_note", { noteId: id, scope: "asset" }, "P-003").status, "done");
  assert.ok(!sys.ont.get(id).beyond); assert.equal(leavesSite(sys.ont.get(id), NOW), false);
  assert.equal(act("review_beyond_site", { noteId: id }, "P-003").reason, "a second reviewer is someone other than the engineer who verified it");
  assert.equal(act("review_beyond_site", { noteId: id }, "P-002").status, "done");
  assert.equal(leavesSite(sys.ont.get(id), NOW), true);
});

test("a note from before consent was recorded never reaches the export", async () => {
  const sys = system(), id = capture(sys, "beyond"), { srv, call } = await serve(sys);
  try {
    cleared(sys, id);
    sys.ont.upsert({ id, type: "KnowledgeNote", consent: null });
    assert.equal(leavesSite(sys.ont.get(id), NOW), false);
    assert.deepEqual((await call("/api/knowledge/beyond-site", { as: "P-001", method: "GET" })).json.notes, []);
  } finally { srv.close(); }
});

test("the export strips whole tags, any case, with no residue", async () => {
  const sys = system(), { srv, call } = await serve(sys), text = "PRT-HLP-B-01 and hlp-b near ast-85704, pos-77, SEN-12, WO-26013, ALT-9, PRP-3, 16UGH01 then re-check, repeat step-by-step until up-to-date, built-in, end-to-end, pre-op";
  try {
    const id = captureFrom(sys, { media: { id: mediaOf(sys, "P-028", "audio/ogg", "t") }, perception: null, contributor: as(sys, "P-028"), text: `HLP-B step 3: ${text}`, consent: "beyond" });
    cleared(sys, id);
    const out = (await call("/api/knowledge/beyond-site", { as: "P-001", method: "GET" })).json.notes[0].text;
    assert.equal(out, "[tag removed] step 3: [tag removed] and [tag removed] near [tag removed], [tag removed], [tag removed], [tag removed], [tag removed], [tag removed], [tag removed] then re-check, repeat step-by-step until up-to-date, built-in, end-to-end, pre-op");
  } finally { srv.close(); }
});
