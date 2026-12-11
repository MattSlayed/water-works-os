import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

test("proofsHtml: legacy, complete and missing, in words", async () => {
  const { proofsHtml, confirmCompetenceHtml, NOT_PERMISSION } = await import("../web/render.js");
  const legacy = { proofs: { knowledge: null, work: null, signature: { by: null, role: null, at: "2023-01-01", source: "SYNTH-HR" }, legacy: true, missing: ["knowledge check", "real work"] }, signedBy: null };
  assert.ok(proofsHtml(legacy, esc).includes("Recorded before the three proofs: read as the HR record's signature only. Knowledge check and real work are not on record."));
  assert.ok(proofsHtml(legacy, esc).includes("proofs missing: knowledge check, real work"));
  const full = { proofs: { knowledge: { ref: "DOC-OEM-CENTRIFUGAL_PUMP", at: "2026-10-13" }, work: { ref: "WO-26036", kind: "WorkOrder", at: "2026-08-11" }, signature: { by: "P-008", role: "shift_supervisor", at: "2026-10-14T06:00:00.000Z" }, legacy: false, missing: [] }, signedBy: "Werner Jacobs" };
  assert.ok(proofsHtml(full, esc).includes("Knowledge check: DOC-OEM-CENTRIFUGAL_PUMP (2026-10-13) · Real work: WO-26036 (2026-08-11) · Signed by Werner Jacobs (shift supervisor) on 2026-10-14"));
  assert.ok(proofsHtml({ ...full, proofs: { ...full.proofs, work: null, missing: ["real work"] } }, esc).includes("Missing: real work. It does not count until all three proofs are in."));
  const f = confirmCompetenceHtml("P-029", esc);
  for (const x of ['data-confirm="P-029"', 'id="cc-work"', "Three proofs: a knowledge check, real work done, and your signature as the assessor.", "A competence is only ever confirmed by a named person, never inferred.", NOT_PERMISSION, "Sign and confirm"]) assert.ok(f.includes(x), x);
});
test("consent and the second review, in words", async () => {
  const { capturedHtml, withdrawConsentHtml, beyondText, CONSENT_LABEL, ATTACH_NOTICE } = await import("../web/capture.js");
  assert.ok(capturedHtml([{ noteId: "KN-1", mediaId: "M", consent: "beyond" }], "N.", esc).includes("You allowed use beyond this site, with your name removed, after a second engineer's review."));
  const once = (h, x) => h.split(x).length - 1;
  const own = capturedHtml([{ noteId: "KN-1", mediaId: "M", consent: "beyond" }], "N.", esc);
  assert.equal(once(own, "You allowed use beyond this site"), 1);
  assert.equal(once(own, 'data-consent-off="KN-1"'), 1);
  assert.ok(own.includes("Withdraw permission to use beyond this site"));
  const site = capturedHtml([{ noteId: "KN-1", mediaId: "M" }], "N.", esc);
  assert.equal(once(site, "For use on this site only."), 1);
  assert.ok(!site.includes("data-consent-off"));
  assert.ok(withdrawConsentHtml("KN-2", esc).includes('data-consent-off="KN-2"'));
  assert.equal(beyondText({ consent: "site", group: "verified", beyond: null }), "On this site only: the contributor did not consent to use beyond it.");
  assert.equal(beyondText({ consent: "beyond", group: "verify", beyond: null }), "The contributor consented to use beyond this site: verify it on site first, then a second engineer reviews it.");
  assert.equal(beyondText({ consent: "beyond", group: "verified", beyond: null }), "The contributor consented to use beyond this site: it needs a second engineer's review.");
  assert.equal(beyondText({ consent: "beyond", group: "verified", beyond: { role: "reliability_engineer", at: "2026-10-14T06:00:00.000Z" } }), "Cleared to leave the site: second review by a reliability engineer on 2026-10-14.");
  assert.match(ATTACH_NOTICE, /POPIA s72/);
  assert.match(CONSENT_LABEL, /second engineer's review/);
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), slice = (a, b) => app.slice(app.indexOf(a), app.indexOf(b));
  for (const x of ['id="askbeyond"', "consentBeyond", "ATTACH_NOTICE", "CONSENT_LABEL"]) assert.ok(slice("  async ask(q)", "  async console()").includes(x), x);
  for (const x of ["proofsHtml(c, esc)", "NOT_PERMISSION", "confirmCompetenceHtml(p.id, esc)", "/api/actions/confirm_competence"]) assert.ok(slice("  async plant(id)", "  async board(arg)").includes(x), x);
  for (const x of ["beyondText(n)", "n.mine", "data-consent-off", "data-beyond", "/api/actions/review_beyond_site", "/api/knowledge/beyond-site"]) assert.ok(slice("  async knowledge()", "  async compliance()").includes(x), x);
});
