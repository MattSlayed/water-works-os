// The final review's fix wave (eon-borrow): source-or-silence cannot be dodged, a taught step never drops a class safety gate,
// a candidate's step is labelled on read, governance competences need the works manager, a merge never widens consent, and
// a stale taught procedure is no permit source. The pure UI helpers are pinned here too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { sourceOrSilence } from "@novatek/core/base-ops/functions.mjs";
import { carriedSteps } from "@novatek/core/procedures.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";

const HLPB = "AST-85704", SRC = "[PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S02]";
const boot = () => { const sys = createSystem({ seed: 7 }); return { ...sys, sys, as: (id) => ({ kind: "person", id, clearance: sys.ont.get(id).clearance, role: sys.ont.get(id).role }) }; };

test("I1: every permit-like kind meets the source gate and is stored as permit", () => {
  const { ont, actions, as } = boot();
  for (const kind of ["ptw", "PTW", "permit-to-work", "permit_to_work", "Permit to work", "work_permit", "hot_work_permit", "permit_form", "ptw_form", "permits", "electrical", "chemical", "confined_space", "general"]) {
    const r = actions.invoke({ action: "draft_document", params: { kind, title: "Permit draft", body: "Wear ear defenders.", aboutId: HLPB }, actor: as("P-008") });
    assert.equal(r.status, "refused", kind);
    const ok = actions.invoke({ action: "draft_document", params: { kind, title: "Permit draft", body: `Wear ear defenders.\nStop the pump ${SRC}.`, aboutId: HLPB }, actor: as("P-008") });
    assert.equal(ok.status, "done", kind);
    const d = ont.get(ok.decision.objects[0]);
    assert.equal(d.kind, "permit", kind); assert.deepEqual(d.data.notWritten, ["Wear ear defenders."]);
  }
  assert.equal(actions.invoke({ action: "draft_document", params: { kind: "handover", title: "H", body: "Wear ear defenders.", aboutId: HLPB }, actor: as("P-008") }).status, "done");
});

test("I2: an unsourced heading passes only as the title (the first non-blank line)", () => {
  const r = sourceOrSilence("\n# Permit\n## Isolate the pump now\nX [DOC-SOP-CENTRIFUGAL_PUMP]\n### Do not test for gas", (c) => c === "DOC-SOP-CENTRIFUGAL_PUMP");
  assert.deepEqual(r.notWritten, ["## Isolate the pump now", "### Do not test for gas"]);
  assert.equal(r.body, "\n# Permit\nX [DOC-SOP-CENTRIFUGAL_PUMP]");
  assert.equal(sourceOrSilence("## Isolate [DOC-A]", () => true).written, 1);
});

test("I3: a class step with a hazard, reading or part scope is carried even when a taught step has the same text", () => {
  const cls = { steps: [{ id: "S1", step: 1, text: "Check soft foot with a feeler gauge.", hazard: "Rotating shaft" }, { id: "S2", step: 2, text: "Plain step." }, { id: "S3", step: 3, text: "Measure", requires: { reading: { partName: "x" } } }] };
  const taught = { steps: [{ text: "Check soft foot with a feeler gauge.", hazard: null }, { text: "Measure", hazard: null }, { text: "Plain step." }] };
  assert.deepEqual(carriedSteps(taught, cls).map((s) => s.id), ["S1", "S3"]);
});

test("I4 and M2/11: a candidate's step is labelled on read; a stale verified taught procedure is no permit source", async () => {
  const { sys, ont, actions, tel, as } = boot();
  const id = actions.invoke({ action: "teach_procedure", params: { assetId: HLPB, steps: [{ text: "Quokka step." }] }, actor: as("P-028") }).decision.objects[0];
  const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel }), viewer = { id: "P-002", clearance: "engineer" };
  const r = await tools.find((x) => x.name === "read").run({ chunkId: `${id}#${id}-S01` }, viewer);
  assert.equal(r.found, true);
  assert.equal(r.text, "[unverified candidate taught on site, not a procedure to follow] Quokka step.");
  assert.equal(actions.invoke({ action: "verify_taught_procedure", params: { procedureId: id }, actor: as("P-002") }).status, "done");
  assert.equal((await tools.find((x) => x.name === "read").run({ chunkId: `${id}#${id}-S01` }, viewer)).text, "Quokka step.", "verified, no label");
  const draft = () => actions.invoke({ action: "draft_document", params: { kind: "permit", title: "P", body: `Stop the pump [${id}#${id}-S01].\nLock out ${SRC}.`, aboutId: HLPB }, actor: as("P-008") });
  assert.deepEqual(ont.get(draft().decision.objects[0]).data.notWritten, []);
  ont.upsert({ id, type: "Procedure", basedOn: "PRC-MOVED-ON" }); // the class moved past what it was verified against
  assert.deepEqual(ont.get(draft().decision.objects[0]).data.notWritten, [`Stop the pump [${id}#${id}-S01].`]);
});

test("I5: only the works manager confirms c-author, c-model or a reg3630 competence", () => {
  const { actions, as } = boot();
  const params = (competency) => ({ personId: "P-029", competency, level: 3, validTo: "2028-10-14", knowledge: { ref: "DOC-OEM-CENTRIFUGAL_PUMP", at: "2026-10-13" }, work: { ref: "WO-26036" } });
  for (const c of ["c-model", "c-author", "reg3630:2"]) {
    const r = actions.invoke({ action: "confirm_competence", params: params(c), actor: as("P-008") });
    assert.equal(r.status, "refused", c); assert.match(r.reason, /a works manager confirms a .* competence/, c);
  }
  // the manager passes this gate (any later refusal is about the proofs, not the type)
  const m = actions.invoke({ action: "confirm_competence", params: params("c-model"), actor: as("P-001") });
  assert.doesNotMatch(m.reason ?? "", /works manager confirms/);
});

test("M1/10: a merge that credits a contributor who never consented beyond the site loses its beyond consent; unmerge restores it", () => {
  const { ont, actions, as } = boot();
  const note = (id, scope, who) => ont.upsert({ id, type: "KnowledgeNote", status: "candidate", text: `Words of ${id}.`, contributorId: who, consent: { scope, at: "2026-10-01T00:00:00.000Z" } });
  note("KN-A", "beyond", "P-028"); note("KN-B", "site", "P-029"); note("KN-C", "beyond", "P-030"); note("KN-D", "beyond", "P-031");
  const m = actions.invoke({ action: "merge_candidates", params: { intoId: "KN-A", fromIds: ["KN-B"] }, actor: as("P-002") });
  assert.equal(m.status, "done", m.reason);
  assert.equal(ont.get("KN-A").consent.scope, "site");
  assert.equal(actions.invoke({ action: "unmerge", params: { intoId: "KN-A" }, actor: as("P-002") }).status, "done");
  assert.equal(ont.get("KN-A").consent.scope, "beyond");
  const ok = actions.invoke({ action: "merge_candidates", params: { intoId: "KN-C", fromIds: ["KN-D"] }, actor: as("P-002") });
  assert.equal(ok.status, "done", ok.reason);
  assert.equal(ont.get("KN-C").consent.scope, "beyond", "every credited contributor consented");
});

test("UI helpers (items 6-9): read-steps mode, procedure title suffix, from and version labels, the neutral not-open line", async () => {
  const web = await import("../web/capture.js");
  assert.equal(web.readMode([{ text: " ", photo: false }, { text: "", photo: false }]), "replace");
  assert.equal(web.readMode([{ text: "Stop the pump.", photo: false }]), "append", "typed steps are kept");
  assert.equal(web.readMode([{ text: "", photo: true }]), "append", "a chosen photo is kept");
  assert.equal(web.procSuffix({ version: 3, state: "released" }), "v3");
  assert.equal(web.procSuffix({ version: null, state: "candidate" }), "(candidate)");
  assert.equal(web.procSuffix({ version: null, state: "verified" }), "(taught on site)");
  assert.equal(web.procFrom({ documentId: null }, null), "taught on site");
  assert.equal(web.procFrom({ documentId: "DOC-X" }, null), "DOC-X");
  assert.equal(web.procFrom({ documentId: "DOC-X" }, { title: "SOP" }), "SOP");
  assert.equal(web.versionLabel({ id: "PRC-T-1", version: 4, title: "t" }), "v4");
  assert.equal(web.versionLabel({ id: "PRC-T-1", version: null, title: "Taught: Overhaul" }), "Taught: Overhaul");
  assert.equal(web.versionLabel({ id: "PRC-T-1", version: null }), "PRC-T-1");
  assert.equal(web.NOT_OPEN, "This procedure is not open to you or does not exist.");
});
