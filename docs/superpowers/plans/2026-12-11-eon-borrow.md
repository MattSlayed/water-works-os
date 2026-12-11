# EON borrow: source or silence, three proofs, two reviewers, Teach It Once Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the four EON-borrowed rules: a permit draft line without a source that opens is not written; a competence counts only with a knowledge check, real work and a named assessor's signature, with an expiry, and qualified is not permission to start; a captured note records the contributor's consent and needs a second competent reviewer before it leaves the site; and a technician can teach a job once (voice, one photo per step, edit, submit) into a candidate procedure an engineer must verify.

**Architecture:** The two rules every drafter and every gate must obey live in the core: `sourceOrSilence` and `proofsOf` in `packages/core/base-ops/functions.mjs`, the permit gate inside `draft_document` and the new `confirm_competence` in `packages/core/base-ops/actions.mjs`. Knowledge and procedure actions stay in `src/actions-legacy.mjs` beside `verify_knowledge_note` and `propose_procedure_version`; new pure logic goes in `src/lessons.mjs` (beyond-site predicate and export) and a new `src/teach.mjs` (spoken steps to step texts). `apps/server/server.mjs` reads through `ont.view(v)` and adds two routes. All new markup is pure helpers in `web/render.js` and `web/capture.js`; `web/app.js` only wires them into existing sections (Work, the Plant page person panel, Ask, the Knowledge Hub, the asset page's Procedure tab, the procedure page).

**Tech Stack:** Node 22 ES modules, `node:test`, plain browser JS. No new dependencies, no build step.

**Spec:** `C:\Users\user-pc\OneDrive\Documents\NOVATEK LLC\04 KNOWLEDGE-BASE\Project-Scopes\Project Scope's\Business Brain\Knowledge-Capture Intel\11-eon-ai-ventures.md` §7 (second-reviewer rule with consent at the start; source gate), `11a-eon-demos-solutions-kg-pairing.md` §5.3 D (consent first, second reviewer), §5.5 (D2: competence is a named person's event, never inferred; POPIA cross-border; AI output flagged until a named reviewer signs), §7 rows "Three proofs…", "Source or silence", "Teach It Once"; `Business Brain\Ecosystem Strategy\01-training-and-talent-ecosystem.md` §4.2 (a second reviewer for anything that leaves the site), §5 (consent of employer and expert, strip site details, no people scoring, a qualified reviewer before learners). Format model: `docs/superpowers/plans/2026-12-10-xmpro-extras.md`.

## Global Constraints

- Lean UI: the left menu stays at 7 items (`test/web.test.mjs:23`). No new side tab, no new menu item, no new tab on the asset page, and no new `  async <name>(` view method in `web/app.js` (lean-nav test, `test/web.test.mjs:26-33`). Every feature folds into an existing section (R5).
- The knowledge graph is the source of truth, read through the viewer's clearance-pruned view (`ont.view(v)`). A cite that does not open for the drafter, a note, a procedure or a person the viewer cannot see changes nothing they are shown, and a refusal never says whether a hidden record exists.
- Agents propose, people approve. `confirm_competence`, `review_beyond_site`, `teach_procedure` and `verify_taught_procedure` are human-only (`ceiling "human"`). No competence is ever inferred or scored (decision D2): the only way a three-proof competence is written is a named assessor's act.
- POPIA: anything exportable carries roles, never names or person ids; consent is recorded when captured; every path that sends a capture to a model shows the s72 notice before the call.
- Colour is never the only signal: every state (not written, proof missing, candidate, cleared to leave the site) is also a word.
- New pure server logic carries no water word and joins the scan in `packages/core/test/industry-free.test.mjs:48-54`: the list gains `"src/lessons.mjs"` and `"src/teach.mjs"`. Core files are scanned already (`:41-46`). No "filter", "chlorine", "dosing", "reservoir" or tag like `HLP-B` in those files' code or comments; tests may use them.
- Routes live in `apps/server/server.mjs`: 400 on bad input, 401 without an acting person, 403 below the clearance, 404 when the object is missing or hidden.
- Plain ES modules, no new dependencies. Tests are `node:test` via `npm test` from PowerShell. Baseline: 2,041 tests green at `4db28ec`. A test that starts a server or a Site Agent first deletes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `WWOS_LLM`, `WWOS_LLM_PROVIDER`, `WWOS_GEMINI_API_KEY`, `WWOS_GEMINI_PROVIDER` from `process.env` (as `test/floor-capture.test.mjs:19`), and a test that stores media uses `createMediaStore({ dir: <tmp dir> })`.
- `web/sw.js`: no web file is added, so `SHELL` stays `wwos-shell-v10` (`test/phase-d.test.mjs:354`).
- Test-sensitive slices of `web/app.js` keep their anchors and order: `"  async ask(q)"`..`"  async console()"` (`test/web.test.mjs:701`), `"  async overview()"`..`"  async refreshOverview()"` (`:945`), `"// ---------- Ask:"`..`"const views = {"` (`test/ask-page.test.mjs:7`), `"// the chips (Phase B ruling 8)"`..next `"drawTab();"` (`test/procedure-card.test.mjs:161`). New helpers go in `web/render.js` and `web/capture.js`; the one new top-level function in `web/app.js` (`bindTeach`) goes directly after `bindWithdraw` (l.147-157), above the `// ---------- Ask:` anchor.
- `CAPTURE_NOTICE` (`src/capture.mjs:6`) is pinned by `test/floor-capture.test.mjs:58`: do not change its words.
- Commits on `feat/eon-borrow` only. No merge, no push. Each commit message ends with a blank line, then exactly these two lines. From PowerShell: `git commit -m "<subject>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`nClaude-Session: https://claude.ai/code/session_01EMdWu4ioNtiUw9nyVU12Xd"`.

## Review Focus

1. **A permit line citing a record hidden from the drafter, or one that does not exist,** must read exactly like a line with no cite ("not written: no source"), so the refusal tells nobody the record exists; the same line drafted by a manager who can open it is written. Pinned in Task 1 (`DOC-T1`, manager-only).
2. **The 78 seeded competences have no proofs.** The gate, the Scheduler, Permit Guard and Shift Cover must behave exactly as before; the person panel must say "recorded before the three proofs" rather than "valid" alone; a record that has `proofs` but lacks one must not count. Pinned in Task 2 (all 78 legacy, P-028 still qualifies, P-029 still lapsed until confirmed, a partial record refused with "lacks its real work") and by the full `npm test`.
3. **The second review collapsing into one person:** the engineer who verified, the contributor, or a later re-verify by the second reviewer must never yield a note cleared to leave the site; an exported note carries no name, no person id and no plant tag. Pinned in Task 3.
4. **A voice note nobody can read** (no Gemini key: Claude reads no audio; a failed call; the spend cap): the read returns no steps, the technician types them, and nothing is recorded as spend. Pinned in Task 4 (perceive returns null → `steps: []`).
5. **A taught candidate reaching a job:** it must never be released or used by a job before an engineer verifies it, and the engineer who taught it cannot verify it. Pinned in Task 4 (release refused, `currentProcedure` still v3, teacher-engineer refused).

## Rulings made while planning (data checked against `createSystem({ seed: 7 })` on 2026-12-11; plant now 2026-10-14T06:00Z)

- **R1 There is no permit drafting path today.** `open_permit` is human-only (`packages/core/base-ops/actions.mjs:128`); `request_permit` carries a note of at most 500 characters (`:112`); the Work Pack draft's one "Safety:" line summarises `safetyPack` with no cite (`src/agents-legacy.mjs:436`); the Site Agent drafts only quality documents (`src/site-agent.mjs:43`, kinds ncr, capa, 8d, report); no "Permit agent" exists (Permit Guard only raises alerts). Fallback: the rule lives in the shared `draft_document` action for `kind: "permit"`, so every drafter (the Site Agent, a Studio agent, a person) is held to it, and the Site Agent gains a permit mode that drafts that kind. The Work Pack is not a permit draft and is untouched. A line is written only when it carries at least one cite and every cite on it opens for the drafter (`actorId(ctx)`, the person an agent acts for); blank lines and markdown headings pass uncounted; a draft with no written line is refused. Refused lines are kept on the Draft as `data.notWritten` and shown as "Not written: no source". Seed cites a supervisor (P-008) opens: `PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S02`, `DOC-SOP-CENTRIFUGAL_PUMP`, `PTW-PRJ-2`. The seed has no IsolationPoint and no JSA.
- **R2 Three proofs, and how legacy records read.** A Competency gains `proofs: { knowledge: { ref, at }, work: { ref, kind, at }, signature: { by, role, at } }`. The only trigger is `confirm_competence`: human-only, supervisor clearance and a `VERIFIERS` role (seed: shift_supervisor, safety_officer, reliability_engineer, works_manager; a planner is refused, as `verify_isolation` refuses one), never one's own. The knowledge check is a reference and date the assessor enters (no assessment record type exists: fallback); real work must open as this person's closed WorkOrder (`assigneeId`), finished Execution (`state "done"`) or verified Finding (`authorId`); the expiry is required and after today. **Legacy records** (all 78 seed records, and any record an Odoo skill sync touches, `src/odoo-sync.mjs:201`) have no `proofs` and are read as "the HR record's signature only; knowledge check and real work not on record". They still count until their own `validTo` (a transition: otherwise every seed gate closes and the 2,041 tests with them); a renewal comes only through `confirm_competence`. A record that has `proofs` counts only with all three. Shortcut, stated in code: the c-author and c-model gates (`src/actions-legacy.mjs:411`, `:868`, …), Shift Cover and the people panel's "competent" reason read `validTo` directly, not `competenceCheck`; every record `confirm_competence` writes is complete, so they agree; a partial record could only come from a direct write. **Qualified is not permission to start:** `competenceCheck` and `qualifies` read no permit; `start_execution` asks competence, `complete_step`'s lock asks permit and isolation (`src/actions-legacy.mjs:521`). Seed: P-029's `trade:millwright` (CMP-043) lapsed 2026-09-30; P-029 closed WO-26013 and WO-26036; P-028 holds CMP-041 to 2028-12-31.
- **R3 Consent and the second reviewer.** `capture_knowledge` records `consent: { scope: "site" | "beyond", at }`; absent means `"site"`. The contributor opts in on the Ask page only (a checkbox beside Attach); Plant-panel and works-chat captures stay site-only. A debrief answer or a part tag has no consent and never leaves the site. `verify_knowledge_note` keeps its single-verifier rule for on-site lessons and now records `verifierBasis: { role, clearance, competencies: [ids valid that day] }`. `review_beyond_site` is the second review: engineer clearance (the same bar as verifying; no stricter competence exists to require), not the note's latest verifier, not its contributor, the note verified, not withdrawn, not due again, consent `"beyond"`, not already reviewed. A note leaves the site only through `GET /api/knowledge/beyond-site`, manager only (the employer's own decision, ecosystem §5.1), and only when `leavesSite` holds; each entry carries roles, the class (`template`), the step, and its words with plant tags replaced by "[tag removed]". Seed: P-002 holds CMP-068 (c-author), P-003 holds CMP-069 (c-author) and CMP-070 (c-model). A capture on HLP-B saying "step 3" lands on `PRC-CENTRIFUGAL_PUMP-v3` step 3, part `PRT-HLP-B-01`.
- **R4 Teach It Once.** Entry: a `<details>` at the foot of the asset page's existing Procedure tab. Voice is read by `perceiveMedia`, which for audio means Gemini only (`src/perception.mjs:153`, Claude reads no audio), so without Gemini the technician types the steps. The s72 notice sits beside "Read my steps" before any call. `teach_procedure` writes a Procedure `{ state: "candidate", status: "candidate", version: null, source: "teach-it-once" }` whose every step needs a permit and isolation (as `propose_procedure_version` treats a new step). It can never be released: `release_procedure` refuses anything not `"draft"` (`src/actions-legacy.mjs:452`), and `currentProcedure` reads only `"released"`. `verify_taught_procedure` (engineer, not the teacher) makes it the template's next draft version (`max + 1`, `basedOn` the released one); the works manager releases it through the existing `release_procedure`, which, as for any version, replaces that class's procedure. Media of a taught procedure is kept past 90 days only once verified (`expireCaptures`), and an engineer who sees the procedure may play it (`mayPlay`). Told on submit: people at engineer clearance outside `ORG-NOVATEK` who can see the asset (seed: P-002, P-003; P-047 is NOVATEK's). Rejection is not built: an unverified candidate's photos archive at 90 days like any capture.
- **R5 Placement.** Not-written lines: the Work page's Agent drafts. Proofs, the not-permission sentence and the confirm form: the Plant page's person panel (`profileSide`, the only place competences show). Consent checkbox and the s72 line: the Ask form. Second review and export: the Knowledge Hub. Teach form: the asset page's Procedure tab. Candidate notice, photos and Verify: the procedure page.

---

### Task 1: Source or silence on permit drafts

**Files:**
- Modify: `packages/core/base-ops/functions.mjs` (`NOT_WRITTEN`, `sourceOrSilence`), `packages/core/index.mjs:13` (export both)
- Modify: `packages/core/base-ops/actions.mjs:60-71` (`draft_document`: the gate for `kind === "permit"`)
- Modify: `src/site-agent.mjs` (`isPermitAsk`, `DRAFT_DOCUMENT` kind `permit`, a permit prompt, `drafting`, the stored kind and the tool result)
- Modify: `web/render.js` (`notWrittenHtml`), `web/app.js:8` (import), `:1294` (`work()`: under each draft's `<pre>`)
- Test: `packages/core/test/base-ops.test.mjs`, `test/source-gate.test.mjs` (new), `test/site-agent-quality.test.mjs`

**Interfaces:**
- Produces: `NOT_WRITTEN = "not written: no source"`; `sourceOrSilence(body: string, resolves: (cite: string) => boolean) -> { body: string, written: number, notWritten: string[] }` (R1; a cite is a bracketed token without spaces, several split on `,` or `;`, as `citeIds` reads them; `notWritten` holds the trimmed lines). `draft_document` with `kind: "permit"` stores the kept body and `data: { ...p.data, notWritten }`, and throws `"not written: no line of the permit draft cites a source you can open"` when `written` is 0. `isPermitAsk(question) -> boolean` (`/\b(permits?|ptw|permit[- ]to[- ]work|isolations?|lock[- ]?out)\b/i`). `notWrittenHtml(draft, esc) -> string`.

- [ ] **Step 1: Write the failing tests:**

```js
// packages/core/test/base-ops.test.mjs
test("sourceOrSilence: a line is written only when every cite on it opens", () => {
  const known = new Set(["A-1", "B-2"]), open = (c) => known.has(c.split(/[@#]/)[0]);
  assert.deepEqual(sourceOrSilence("# Permit\n\nIsolate at the panel [A-1].\nWear ear defenders.\nLift with the beam [A-1, Z-9].\nOpen the casing [B-2#c3]; [b c]\n", open),
    { body: "# Permit\n\nIsolate at the panel [A-1].\nOpen the casing [B-2#c3]; [b c]\n", written: 2, notWritten: ["Wear ear defenders.", "Lift with the beam [A-1, Z-9]."] });
  assert.deepEqual(sourceOrSilence("No cite here.", open), { body: "", written: 0, notWritten: ["No cite here."] });
  assert.equal(NOT_WRITTEN, "not written: no source");
});
// test/source-gate.test.mjs (fresh system per test; as = (id) => ({ kind: "person", id, clearance: ont.get(id).clearance }))
const BODY = ["# Permit to work: HLP-B", "", "Stop the pump, then confirm the permit and isolation [PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S02].",
  "Follow the SOP for the casing [DOC-SOP-CENTRIFUGAL_PUMP].", "Wear ear defenders.", "Zone permit in force [PTW-PRJ-2].", "Read the manager's note [DOC-T1].", "Check the made-up clause [DOC-NOPE]."].join("\n");
test("a permit draft keeps only the lines whose source opens for the drafter", () => {
  // ont.upsert({ id: "DOC-T1", type: "Document", kind: "SOP", title: "Manager-only note", minClearance: "manager" })
  const r = actions.invoke({ action: "draft_document", params: { kind: "permit", title: "Permit draft: HLP-B", body: BODY, aboutId: "AST-85704" }, actor: as("P-008") });
  assert.equal(r.status, "done");
  const d = ont.get(r.decision.objects[0]);
  assert.equal(d.body, ["# Permit to work: HLP-B", "", "Stop the pump, then confirm the permit and isolation [PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S02].", "Follow the SOP for the casing [DOC-SOP-CENTRIFUGAL_PUMP].", "Zone permit in force [PTW-PRJ-2]."].join("\n"));
  assert.deepEqual(d.data.notWritten, ["Wear ear defenders.", "Read the manager's note [DOC-T1].", "Check the made-up clause [DOC-NOPE]."]); // hidden reads as missing
  // as("P-001"): notWritten ["Wear ear defenders.", "Check the made-up clause [DOC-NOPE]."]
  // body "Wear ear defenders." -> status "refused", reason "not written: no line of the permit draft cites a source you can open"
  // kind "handover" with BODY -> the whole BODY kept, data null (the rule is for permit drafts only)
});
test("notWrittenHtml and the Work page", async () => {
  const { notWrittenHtml } = await import("../web/render.js");
  const h = notWrittenHtml({ data: { notWritten: ["Wear ear defenders.", "<b>x</b>"] } }, esc);
  for (const x of ["Not written: no source (2)", "Wear ear defenders.", "&lt;b&gt;x&lt;/b&gt;"]) assert.ok(h.includes(x), x);
  assert.equal(notWrittenHtml({ data: null }, esc), "");
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8");
  assert.ok(app.slice(app.indexOf("  async work()"), app.indexOf("  async agents()")).includes("notWrittenHtml(d, esc)"));
});
// test/site-agent-quality.test.mjs (its scripted client, use, say, results, SUPERVISOR)
test("a permit ask may keep one permit draft, and a line without a source is not written", async () => {
  const body = "# Permit to work: HLP-B\nConfirm the permit and isolation [PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S02].\nWear ear defenders.";
  const { calls, client } = scripted(use(["draft_document", { kind: "permit", title: "Permit draft: HLP-B", body, aboutId: "AST-85704" }]), say("Kept as a draft."));
  const r = await createSiteAgent({ ont, tel, tools, client, actions }).ask({ question: "Draft a permit to work for the HLP-B overhaul", viewer: SUPERVISOR, record: false });
  assert.ok(calls[0].tools.some((t) => t.name === "draft_document") && !calls[0].tools.some((t) => t.name === "get_context"), "a permit ask is not a quality ask");
  assert.ok(calls[0].system.includes("A line without a source is not written"));
  const d = ont.get(r.drafts[0]);
  assert.equal(d.kind, "permit"); assert.deepEqual(d.audience, ["P-008"]); assert.deepEqual(d.data.notWritten, ["Wear ear defenders."]);
  assert.equal(results(calls[1])[0].content, `Kept as draft [${d.id}] on the Work page, for the person to review and submit. Not written: no source (1): Wear ear defenders.`);
  assert.ok(isPermitAsk("Who holds the isolation on HLP-B?") && !isPermitAsk("Why is RES-2 red?"));
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test packages/core/test/base-ops.test.mjs test/source-gate.test.mjs test/site-agent-quality.test.mjs`. Expected: FAIL, `sourceOrSilence` and `isPermitAsk` are not exported.
- [ ] **Step 3: Implement.** In `draft_document`, the resolver is `(c) => !!ont.view({ id: actorId(ctx), clearance: ctx.actor.clearance }).get(c.split(/[@#]/)[0])`. In the Site Agent: `const permit = !propose && isPermitAsk(question)`, `drafting = (quality || permit) && !!actions && !!viewer?.id`; `system(propose, quality, permit)` appends, when `permit`: "When the person asks for a permit-to-work draft, call draft_document once with kind permit: one requirement per line, each line ending with the cite of the clause or record it rests on. A line without a source is not written, and the tool result says which. Then reply in at most four sentences: what the draft covers, which lines were not written for want of a source, and its draft id in square brackets."; `DRAFT_DOCUMENT` kind enum gains `"permit"` and its description "…, or a permit-to-work draft (kind permit), every line ending with its cite"; the stored kind is `kind === "permit" ? "permit" : \`quality-${kind}\``; the success result appends `` ` Not written: no source (${n}): ${lines.join(" | ")}` `` read from the stored Draft when `n > 0`. `notWrittenHtml`: `""` without lines, else `<div class="notwritten"><p class="meta">Not written: no source (n)</p><ul class="list">` one `<li>` per line.
- [ ] **Step 4: Run to verify they pass.** `node --test packages/core/test/base-ops.test.mjs packages/core/test/industry-free.test.mjs test/source-gate.test.mjs test/site-agent-quality.test.mjs test/control-modes.test.mjs test/web.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add packages/core/base-ops/functions.mjs packages/core/index.mjs packages/core/base-ops/actions.mjs src/site-agent.mjs web/render.js web/app.js packages/core/test/base-ops.test.mjs test/source-gate.test.mjs test/site-agent-quality.test.mjs`, subject `feat(permits): source or silence, a permit draft line without a source that opens is not written`.

---

### Task 2: Three proofs for a competence, and qualified is not permission to start

**Files:**
- Modify: `packages/core/base-ops/functions.mjs:6-18` (`proofsOf`; `competenceCheck` counts only proven records), `packages/core/index.mjs:13`, `src/functions.mjs:50` (re-export `proofsOf`)
- Modify: `packages/core/base-ops/actions.mjs` (`confirm_competence`, after `verify_isolation`)
- Modify: `src/people.mjs:31-58` (`statusOf` says "proof missing"; each competency gains `proofs` and `signedBy`; the profile gains `mayConfirm`)
- Test: `test/competence-proofs.test.mjs` (new), `test/functions.test.mjs` (unchanged expectations must still pass)

**Interfaces:**
- Produces:
  - `proofsOf(c) -> { knowledge: { ref, at } | null, work: { ref, kind, at } | null, signature: { by, role, at } | { by: null, role: null, at, source } | null, legacy: boolean, missing: string[] }` (R2). Legacy (no `proofs` key): `signature: { by: null, role: null, at: c.validFrom ?? null, source: c.prov?.source ?? null }`, `missing: ["knowledge check", "real work"]`. Otherwise `missing` lists, in this order, whichever of `"knowledge check"`, `"real work"`, `"assessor's signature"` is null.
  - `competenceCheck` keeps its `{ ok, reasons }` shape; a record counts when `legacy || !missing.length`; when the person holds the type but none counts: `reasons: [\`${type} lacks its ${missing.join(" and ")}\`]` from their latest record.
  - `confirm_competence`: `def("act", "human", ["personId", "competency", "level", "validTo", "knowledge", "work"], …, "supervisor")`; params `knowledge: { ref, at }`, `work: { ref }`; writes `{ id: nextId("CMP"), type: "Competency", personId, competency, level, validFrom: today, validTo, proofs }`, links `personId -HOLDS-> id`, revert removes it.
  - Profile competency entries gain `proofs: proofsOf(c)` and `signedBy: <assessor's name in the viewer's view> | null`; a full profile gains `mayConfirm: viewer's role in VERIFIERS && viewer.id !== person.id`.

- [ ] **Step 1: Write the failing tests:**

```js
// test/competence-proofs.test.mjs (fresh system per mutating test; as(id) as in Task 1)
const PARAMS = { personId: "P-029", competency: "trade:millwright", level: 3, validTo: "2028-10-14", knowledge: { ref: "DOC-OEM-CENTRIFUGAL_PUMP", at: "2026-10-13" }, work: { ref: "WO-26036" } };
test("proofsOf: a legacy record is the HR record's signature only; a record with proofs needs all three", () => {
  assert.deepEqual(proofsOf(ont.get("CMP-043")), { knowledge: null, work: null, signature: { by: null, role: null, at: "2023-01-01", source: "SYNTH-HR" }, legacy: true, missing: ["knowledge check", "real work"] });
  assert.equal(ont.list("Competency").filter((c) => proofsOf(c).legacy).length, 78);
  const partial = { id: "X", personId: "U-1", competency: "trade:x", level: 1, validTo: "2030-01-01", proofs: { knowledge: { ref: "K", at: "2026-01-01" }, work: null, signature: { by: "P-008", role: "shift_supervisor", at: "2026-01-02" } } };
  assert.deepEqual(competenceCheck({ id: "U-1" }, [partial], { type: "trade:x", level: 1 }, "2026-10-14"), { ok: false, reasons: ["trade:x lacks its real work"] });
  assert.deepEqual(qualifies(ont.get("P-028"), ont.list("Competency"), { asset: ont.get("AST-85704"), zone: ont.get("Z07"), wo: ont.get("WO-26043") }, "2026-10-14"), { ok: true, need: null, reasons: [] });
});
test("a named assessor confirms a competence with three proofs and an expiry", () => {
  const r = actions.invoke({ action: "confirm_competence", params: PARAMS, actor: as("P-008") });
  assert.equal(r.status, "done");
  const c = ont.get(r.decision.objects[0]);
  assert.deepEqual([c.personId, c.competency, c.level, c.validFrom, c.validTo], ["P-029", "trade:millwright", 3, "2026-10-14", "2028-10-14"]);
  assert.deepEqual(proofsOf(c), { knowledge: { ref: "DOC-OEM-CENTRIFUGAL_PUMP", at: "2026-10-13" }, work: { ref: "WO-26036", kind: "WorkOrder", at: "2026-08-11" },
    signature: { by: "P-008", role: "shift_supervisor", at: "2026-10-14T06:00:00.000Z" }, legacy: false, missing: [] });
  assert.ok(ont.links("P-029", { rel: "HOLDS", dir: "out" }).some((l) => l.to === c.id));
  const p = profileOf(ont, { id: "P-001", clearance: "manager" }, "P-029", tel.now()).competencies.find((x) => x.id === c.id);
  assert.equal(p.status, "valid"); assert.equal(p.signedBy, "Werner Jacobs"); assert.equal(p.proofs.missing.length, 0);
  // work { ref: "EXE-H01" } for P-028 -> kind "Execution", at "2026-07-16"; work { ref: "FND-001" } for P-028 -> kind "Finding", at "2025-08-06"
});
test("only a named person confirms: refusals", () => {
  const no = (params, who, reason) => { const r = actions.invoke({ action: "confirm_competence", params: { ...PARAMS, ...params }, actor: as(who) }); assert.equal(r.status, "refused"); assert.equal(r.reason, reason); };
  no({ personId: "P-008" }, "P-008", "an assessor does not sign their own competence");
  no({}, "P-004", "confirming a competence needs a shift supervisor, the safety officer, an engineer or the works manager"); // a planner at supervisor clearance
  no({}, "P-028", "confirm_competence needs supervisor clearance");
  no({ work: { ref: "WO-26018" } }, "P-008", "real work is a closed work order, a finished job or a verified finding of this person's"); // P-028's job
  no({ validTo: "2026-10-14" }, "P-008", "the expiry date must be after today");
  no({ knowledge: { ref: "" } }, "P-008", "the knowledge check needs what was checked and its date, on or before today");
  const agent = actions.invoke({ action: "confirm_competence", params: PARAMS, actor: { kind: "agent", id: "Shift Cover", clearance: "manager" }, autonomy: "act" });
  assert.equal(agent.reason, "confirm_competence is human-only");
});
test("qualified is not permission to start: the permit and isolation still lock the step", () => {
  assert.equal(actions.invoke({ action: "start_execution", params: { workOrderId: "WO-26043", personId: "P-029" }, actor: as("P-008") }).reason, "the person needs trade:millwright: trade:millwright lapsed on 2026-09-30");
  actions.invoke({ action: "confirm_competence", params: PARAMS, actor: as("P-008") });
  const s = actions.invoke({ action: "start_execution", params: { workOrderId: "WO-26043", personId: "P-029" }, actor: as("P-008") });
  assert.equal(s.status, "done");
  const ex = s.decision.objects[0];
  assert.equal(actions.invoke({ action: "complete_step", params: { executionId: ex, step: 1, value: 2 }, actor: as("P-029") }).status, "done");
  assert.equal(actions.invoke({ action: "complete_step", params: { executionId: ex, step: 2 }, actor: as("P-029") }).reason, "Step 2 needs an open permit to work and an applied isolation first.");
});
test("mayConfirm: an assessor role on someone else's full profile", () => {
  const mc = (viewer, pid) => profileOf(ont, { id: viewer, clearance: ont.get(viewer).clearance }, pid, tel.now()).mayConfirm;
  assert.equal(mc("P-008", "P-029"), true); assert.equal(mc("P-002", "P-029"), true);
  assert.equal(mc("P-004", "P-029"), false); assert.equal(mc("P-008", "P-008"), false); assert.equal(mc("P-028", "P-028"), false);
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/competence-proofs.test.mjs`. Expected: FAIL, `proofsOf` is not exported.
- [ ] **Step 3: Implement.** `confirm_competence` checks, in this order: the person exists (`"person not found"`), not self, the assessor's role in `VERIFIERS`, `competency` a string of 1-80 characters (`"competency is 1 to 80 characters"`), `level` an integer 1-5 (`"level is a whole number from 1 to 5"`), the expiry (`YYYY-MM-DD` and `> today`), the knowledge check (`ref` 1-200 characters, `at` a date `<= today`), then the real work: a `WorkOrder` with `state "closed"` and `assigneeId === personId` (`at = closed`), an `Execution` with `personId` and `state "done"` (`at = finishedAt.slice(0, 10)`), or a `Finding` with `verified === true` and `authorId === personId` (`at = at`). Put a one-line comment over `competenceCheck`: "a legacy record (no proofs) counts until its own expiry; one with proofs counts only with all three (R2). Qualified is not permission to start: this reads no permit." Add the R2 shortcut comment where `src/people.mjs` filters by `validAt`. `statusOf` returns `"proof missing"` first when the record is not legacy and `missing` is not empty.
- [ ] **Step 4: Run to verify they pass.** `node --test test/competence-proofs.test.mjs test/functions.test.mjs test/agents.test.mjs test/people.test.mjs packages/core/test/base-ops.test.mjs packages/packs/water/test/competence.test.mjs packages/core/test/industry-free.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add packages/core/base-ops/functions.mjs packages/core/index.mjs packages/core/base-ops/actions.mjs src/functions.mjs src/people.mjs test/competence-proofs.test.mjs`, subject `feat(competence): three proofs and an expiry, signed only by a named assessor; qualified is not permission to start`.

---

### Task 3: Consent at capture, and a second reviewer before a note leaves the site

**Files:**
- Modify: `src/capture.mjs:20-25` (`captureFrom` passes `consent`), `src/actions-legacy.mjs:593-622` (`capture_knowledge` records consent), `:664-673` (`verify_knowledge_note` records `verifierBasis`), new `review_beyond_site` after it
- Modify: `src/lessons.mjs` (`basisOf`, `leavesSite`, `exportNote`, `BEYOND_NOTICE`)
- Modify: `apps/server/server.mjs:917-948` (`/api/plant/ask`: `consentBeyond`, `captured[].consent`), `:980-991` (`/api/knowledge`: per note `consent`, `beyond`, `mayReviewBeyond`; `canExport`), new `GET /api/knowledge/beyond-site`
- Modify: `packages/core/test/industry-free.test.mjs:49` (add `"src/lessons.mjs"`)
- Test: `test/beyond-site.test.mjs` (new; media store and server as `test/floor-capture.test.mjs:24-50`)

**Interfaces:**
- Consumes: `verifiedLive` (`src/brief.mjs:16`), `isStale` (`src/functions.mjs`).
- Produces:
  - `captureFrom(sys, { …, consent = "site" })`; `capture_knowledge` param `consent: "site" | "beyond"` (else `"consent is site or beyond"`), stored as `consent: { scope, at }`.
  - `basisOf(ont, personId, onDate) -> { role, clearance, competencies: string[] }` (ids of the person's Competency records valid on `onDate`).
  - `review_beyond_site`: `def("act", "human", ["noteId"], …, "engineer")`; writes `beyond: { reviewedBy, basis, at }`; revert clears it.
  - `leavesSite(n, now) -> boolean`: `verifiedLive(n) && n.consent?.scope === "beyond" && !!n.beyond && n.beyond.reviewedBy !== n.verifiedBy && !isStale(n, now)`.
  - `exportNote(n, view) -> { id, text, template, procedureId, step, contributorRole, consentAt, reviews: [{ role, at }, { role, at }] }`: `text` with every `/\b[A-Z]{1,6}-[A-Z0-9]{1,6}\b/g` replaced by `"[tag removed]"` (shortcut comment: a tag-shaped token only; an engineer still reads the words before they leave); `template` from `view.get(n.assetId)`; reviews from `verifierBasis`/`verifiedAt` and `beyond.basis`/`beyond.at`.
  - `GET /api/knowledge/beyond-site` (manager, else 403 `"manager clearance needed"`) → `{ at, notice: BEYOND_NOTICE, notes: exportNote[] }`; `BEYOND_NOTICE = "Notes cleared to leave the site: each verified on site, reviewed again by a second engineer, and shared with its contributor's consent. People show as roles and plant tags are removed. Exporting them is the employer's decision."`
  - `/api/plant/ask` body `consentBeyond` (absent, `true` or `false`; else 400 `"consentBeyond is true or false"`); `captured[]` gains `consent`.
  - `/api/knowledge` notes gain `consent: "site" | "beyond" | null`, `beyond: { role, at } | null`, `mayReviewBeyond: boolean`; the payload gains `canExport: viewer is manager`.

- [ ] **Step 1: Write the failing tests:**

```js
// test/beyond-site.test.mjs; mediaOf and as as in test/floor-capture.test.mjs; NOW = "2026-10-14T06:00:00.000Z"
const SAID = "HLP-B step 3: soft foot again, shim the motor NDE foot 0.2 mm before the feeler gauge check";
const capture = (sys, consent) => captureFrom(sys, { media: mediaOf(sys, "P-028", "audio/ogg", `x${Math.random()}`), perception: null, contributor: as(sys, "P-028"), text: SAID, ...(consent ? { consent } : {}) });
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
  // the contributor at engineer clearance: P-002 captures with consent "beyond", P-003 verifies, P-002 reviews -> "the contributor does not review their own capture"
});
test("the export: manager only, roles not names, tags removed", async () => {
  // fresh system: capture "beyond", verify as P-002, review as P-003; serve(sys)
  // GET /api/knowledge/beyond-site as P-002 -> 403; as P-001 -> notice BEYOND_NOTICE and notes deepEqual [{ id, text: "[tag removed] step 3: soft foot again, shim the motor NDE foot 0.2 mm before the feeler gauge check",
  //   template: "centrifugal_pump", procedureId: "PRC-CENTRIFUGAL_PUMP-v3", step: 3, contributorRole: "millwright", consentAt: NOW,
  //   reviews: [{ role: "reliability_engineer", at: NOW }, { role: "reliability_engineer", at: NOW }] }]
  // JSON.stringify(json) includes none of "P-0", "Nomsa", "Megan", "Gift", "HLP-B", "AST-"
  // GET /api/knowledge as P-003 before the review: that note's mayReviewBeyond true, consent "beyond", beyond null; as P-002 false; canExport false; as P-001 canExport true
});
test("the Ask route records the contributor's consent with each capture", async () => {
  // system({ perceive: fakePerceive() }); upload audio as P-028; POST /api/plant/ask { question: "HLP-B soft foot", mediaIds: [m], consentBeyond: true }
  //   -> json.captured[0].consent "beyond"; ont.get(json.captured[0].noteId).consent.scope "beyond"
  // consentBeyond "yes" -> 400 "consentBeyond is true or false"; no consentBeyond -> captured[0].consent "site"
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/beyond-site.test.mjs`. Expected: FAIL, `leavesSite` is not exported.
- [ ] **Step 3: Implement.** `review_beyond_site` checks, in this order: a KnowledgeNote (`"note not found"`), not withdrawn (`"<id> is withdrawn"`), verified (`"<id> is not verified on site yet"`), not due (`"<id> is due for re-verification first"`), consent, not the latest verifier, not the contributor (`n.contributorId ?? n.authorId`), not already reviewed. `verifierBasis` is written beside `verifiedBy` with `basisOf(ont, ctx.actor.id, ctx.now().slice(0, 10))`. Add `"src/lessons.mjs"` to the scan list.
- [ ] **Step 4: Run to verify they pass.** `node --test test/beyond-site.test.mjs test/floor-capture.test.mjs test/floor-lessons.test.mjs test/channels.test.mjs packages/core/test/industry-free.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add src/capture.mjs src/actions-legacy.mjs src/lessons.mjs apps/server/server.mjs packages/core/test/industry-free.test.mjs test/beyond-site.test.mjs`, subject `feat(knowledge): consent recorded at capture; a second engineer reviews a note before it leaves the site`.

---

### Task 4: Teach It Once on the server

**Files:**
- Create: `src/teach.mjs` (`TEACH_NOTICE`, `stepsFromTranscript`)
- Modify: `src/actions-legacy.mjs` (`teach_procedure`, `verify_taught_procedure`, after `release_procedure`)
- Modify: `src/capture.mjs:35-42` (`expireCaptures` keeps a verified taught procedure's media)
- Modify: `apps/server/server.mjs:405` (`mayPlay` also through `md.procedureId`), new `POST /api/assets/:id/teach/read` after `/api/media`, `:1034-1043` (`/api/procedures/:id`: `mayVerifyTaught`, each step's `photo: { id, raw }`, `voice`)
- Modify: `packages/core/test/industry-free.test.mjs:49` (add `"src/teach.mjs"`)
- Test: `test/teach-it-once.test.mjs` (new)

**Interfaces:**
- Consumes: `perceiveMedia` (`src/capture.mjs:11`), `reviewEvent`, `currentProcedure`.
- Produces:
  - `TEACH_NOTICE = "Reading your voice note sends it to Google Gemini, outside South Africa (POPIA s72). The recording itself stays stored in South Africa."`
  - `stepsFromTranscript(text) -> string[]`: collapse whitespace; if the text says `step <number or one..ten>`, split on those markers, else split on sentence ends and on the words then, next, after that, finally; strip a leading "first"/"firstly"/"and", trailing `[\s,;:-]`; capitalise; end with "." unless it ends in `.!?`; drop empties; at most 30, each at most 500 characters.
  - `POST /api/assets/:id/teach/read` body `{ mediaId }` → `{ mediaId, transcript: string | null, steps: string[], uncertain: string[], notice: TEACH_NOTICE }`; 404 when the asset is hidden or the media is not the viewer's own live, unused `audio/*`; audits `perceive_media`.
  - `teach_procedure`: `def("act", "human", ["assetId", "steps"], …, "technician")`; params `steps: [{ text, photoId? }]` (1-30; text 1-500), `voiceId?` (own audio), `transcript?` (≤ 5000). Writes `{ id: nextId("PRC-TAUGHT"), type: "Procedure", template: asset.template ?? null, assetId, title: "<tag>: taught on site", version: null, state: "candidate", status: "candidate", source: "teach-it-once", steps, voiceId, transcript, contributorId, contributorRole, minClearance: contributor's clearance, created }`, each step `{ id: "<id>-S01", step: 1, text, photoId, intrusive: true, hazard: null, expectedMinutes: 25, partNames: [], requires: { permit: true, isolation: true, reading: null } }`; sets `procedureId` on each Media; tells the engineers of R4. Revert: withdrawn, media released, notices removed.
  - `verify_taught_procedure`: `def("act", "human", ["procedureId"], …, "engineer")` → `state "draft"`, `status "draft"`, `version` (template max + 1, else 1), `basedOn`, `verified: [reviewEvent]`, `verifiedBy`, `verifiedAt`, `proposedBy`, `reason: "Taught on site by a <role>; verified by an engineer"`; tells the works managers as `propose_procedure_version` does.

- [ ] **Step 1: Write the failing tests:**

```js
// test/teach-it-once.test.mjs (env cleared; system({ perceive }) and serve as in test/floor-capture.test.mjs)
const SPOKEN = "Step one, stop the pump and lock out the motor. Step two: check soft foot with a feeler gauge. Step 3 refit the guard";
test("stepsFromTranscript", () => {
  assert.deepEqual(stepsFromTranscript(SPOKEN), ["Stop the pump and lock out the motor.", "Check soft foot with a feeler gauge.", "Refit the guard."]);
  assert.deepEqual(stepsFromTranscript("First stop the pump. Then close the suction valve, next check the coupling. Finally, refit the guard"), ["Stop the pump.", "Close the suction valve.", "Check the coupling.", "Refit the guard."]);
  assert.deepEqual(stepsFromTranscript(""), []); assert.deepEqual(stepsFromTranscript(null), []);
  assert.equal(stepsFromTranscript(Array.from({ length: 40 }, (_, i) => `Do thing ${i}.`).join(" ")).length, 30);
});
test("read my steps: the viewer's own voice note, on an asset they see, with the s72 notice", async () => {
  // perceive: async () => ({ transcript: SPOKEN, language: "en-ZA", assetTags: [], observations: [], readings: [], uncertain: [], model: "m" })
  // voice = upload("audio/ogg", "v") as P-028; POST /api/assets/AST-85704/teach/read { mediaId: voice } as P-028
  //   -> 200, deepEqual { mediaId: voice, transcript: SPOKEN, steps: [the three above], uncertain: [], notice: TEACH_NOTICE }
  // an image -> 404; P-030's audio read by P-028 -> 404; GEN-1 (AST-94429, hidden from P-028) -> 404
  // perceive returning null -> { mediaId, transcript: null, steps: [], uncertain: [], notice } and sys.spend records nothing
});
test("teach_procedure: a candidate, never released, every step behind a permit and isolation", async () => {
  // photos p1, p2 = upload("image/jpeg", …) as P-028; POST /api/actions/teach_procedure as P-028
  //   { params: { assetId: "AST-85704", steps: [{ text: "Stop the pump and lock out the motor.", photoId: p1 }, { text: "Check soft foot with a feeler gauge.", photoId: p2 }, { text: "Refit the guard." }], voiceId: voice, transcript: SPOKEN } }
  // pr = ont.get(id): state "candidate", status "candidate", version null, template "centrifugal_pump", assetId "AST-85704", contributorRole "millwright", minClearance "technician"
  // pr.steps[0] deepEqual { id: `${id}-S01`, step: 1, text: "Stop the pump and lock out the motor.", photoId: p1, intrusive: true, hazard: null, expectedMinutes: 25, partNames: [], requires: { permit: true, isolation: true, reading: null } }
  // ont.get(p1).procedureId === id; notifications to ["P-002"] and ["P-003"] about id, none to P-047
  // release_procedure as P-001 -> refused `${id} is candidate, not a draft`; currentProcedure(ont.list("Procedure"), "centrifugal_pump").id === "PRC-CENTRIFUGAL_PUMP-v3"
  // refusals (400): p1 on two steps -> "a photo belongs to one step"; 31 steps -> "steps is a list of 1 to 30, each with text up to 500 characters";
  //   an audio id as photoId -> `media ${x} not found`; P-030's photo -> `media ${x} not found`; an agent actor -> "teach_procedure is human-only"
});
test("an engineer who did not teach it verifies it; the works manager then releases it", async () => {
  // as P-028 verify -> 403 "verify_taught_procedure needs engineer clearance"
  // P-002 teaches another (on AST-85704), P-002 verifies it -> 400 "the person who taught it does not verify it"
  // P-002 verifies P-028's -> state "draft", version 4, basedOn "PRC-CENTRIFUGAL_PUMP-v3", verified deepEqual [{ by: "human:reliability_engineer", at: NOW }]
  // a second verify -> `${id} is not a candidate taught on site`; release_procedure as P-001 -> done; currentProcedure(...).id === id
});
test("who may play its photos, and how long they are kept", async () => {
  // GET /api/media/p1/raw?as=P-002 -> 200; ?as=P-030 -> 404
  // GET /api/procedures/<id> as P-002 -> procedure.mayVerifyTaught true, steps[0].photo deepEqual { id: p1, raw: true }; as P-028 -> mayVerifyTaught false
  // expireCaptures(ont, <media at + 91 days>) archives a candidate's photos; after verify_taught_procedure they stay "live"
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/teach-it-once.test.mjs`. Expected: FAIL, module `src/teach.mjs` not found.
- [ ] **Step 3: Implement.** In `teach_procedure`, one helper checks own media: `ont.get(id)` is `Media`, `contributorId === actorId(ctx)`, `state "live"`, the content type matches (`/^image\//` for a photo, `/^audio\//` for the voice), and neither `noteId` nor `procedureId` is set; else `` `media ${id} not found` ``. `verify_taught_procedure` refuses with `` `${id} is not a candidate taught on site` `` unless `source === "teach-it-once" && state === "candidate"`. `expireCaptures` adds `if (m.procedureId && ont.get(m.procedureId)?.verifiedBy) continue;`. `mayPlay` becomes `… && ((!!md.noteId && !!ont.view(v).get(md.noteId)) || (!!md.procedureId && !!ont.view(v).get(md.procedureId)))`. The read route rejects with the same 404 words as `/api/plant/ask` (`` `media ${id} not found` ``). Add `"src/teach.mjs"` to the scan list.
- [ ] **Step 4: Run to verify they pass.** `node --test test/teach-it-once.test.mjs test/floor-capture.test.mjs test/procedures.test.mjs test/execution.test.mjs packages/core/test/industry-free.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add src/teach.mjs src/actions-legacy.mjs src/capture.mjs apps/server/server.mjs packages/core/test/industry-free.test.mjs test/teach-it-once.test.mjs`, subject `feat(procedures): Teach It Once, spoken steps and one photo each become a candidate procedure an engineer verifies`.

---

### Task 5: The proofs, consent and second review in the existing pages

**Files:**
- Modify: `web/render.js` (`NOT_PERMISSION`, `proofsHtml`, `confirmCompetenceHtml`)
- Modify: `web/capture.js` (`ATTACH_NOTICE`, `CONSENT_LABEL`, consent words in `capturedHtml`, `beyondText`)
- Modify: `web/app.js:8-10` (imports), `:320` (Ask form: the s72 line and the consent checkbox), `:354` (the ask body sends `consentBeyond` when files are attached and the box is ticked), `:795` (`profileSide`: proofs per competence, `NOT_PERMISSION`, the confirm form and its submit), `:1532-1552` (`knowledge()`: `beyondText`, the review button, the export link), `web/styles.css` (`.proofs`, `.confirmc`)
- Test: `test/eon-views.test.mjs` (new)

**Interfaces:**
- Consumes: profile `competencies[].proofs`, `.signedBy`, `mayConfirm` (Task 2); `/api/knowledge` `consent`, `beyond`, `mayReviewBeyond`, `canExport`, `captured[].consent` (Task 3).
- Produces: `NOT_PERMISSION = "Qualified is not permission to start: every job still needs its own permit and isolation."`; `proofsHtml(c, esc)`; `confirmCompetenceHtml(personId, esc)` (a `<details class="confirmc">` whose `<form data-confirm="<personId>">` has `#cc-comp`, `#cc-level` (1-5), `#cc-to` (date), `#cc-kref`, `#cc-kat` (date), `#cc-work`); `ATTACH_NOTICE = "Attached files are read by Google Gemini or Claude, outside South Africa (POPIA s72). The files stay stored in South Africa."`; `CONSENT_LABEL = "My attached files may also be used beyond this site (training, a sector library), with my name removed and only after a second engineer's review."`; `beyondText(n) -> string`.

- [ ] **Step 1: Write the failing tests:**

```js
test("proofsHtml: legacy, complete and missing, in words", async () => {
  const { proofsHtml, confirmCompetenceHtml, NOT_PERMISSION } = await import("../web/render.js");
  const legacy = { proofs: { knowledge: null, work: null, signature: { by: null, role: null, at: "2023-01-01", source: "SYNTH-HR" }, legacy: true, missing: ["knowledge check", "real work"] }, signedBy: null };
  assert.ok(proofsHtml(legacy, esc).includes("Recorded before the three proofs: read as the HR record's signature only. Knowledge check and real work are not on record."));
  const full = { proofs: { knowledge: { ref: "DOC-OEM-CENTRIFUGAL_PUMP", at: "2026-10-13" }, work: { ref: "WO-26036", kind: "WorkOrder", at: "2026-08-11" }, signature: { by: "P-008", role: "shift_supervisor", at: "2026-10-14T06:00:00.000Z" }, legacy: false, missing: [] }, signedBy: "Werner Jacobs" };
  assert.ok(proofsHtml(full, esc).includes("Knowledge check: DOC-OEM-CENTRIFUGAL_PUMP (2026-10-13) · Real work: WO-26036 (2026-08-11) · Signed by Werner Jacobs (shift supervisor) on 2026-10-14"));
  assert.ok(proofsHtml({ ...full, proofs: { ...full.proofs, work: null, missing: ["real work"] } }, esc).includes("Missing: real work. It does not count until all three proofs are in."));
  const f = confirmCompetenceHtml("P-029", esc);
  for (const x of ['data-confirm="P-029"', 'id="cc-work"', "Three proofs: a knowledge check, real work done, and your signature as the assessor.", "A competence is only ever confirmed by a named person, never inferred.", NOT_PERMISSION, "Sign and confirm"]) assert.ok(f.includes(x), x);
});
test("consent and the second review, in words", async () => {
  const { capturedHtml, beyondText, CONSENT_LABEL, ATTACH_NOTICE } = await import("../web/capture.js");
  assert.ok(capturedHtml([{ noteId: "KN-1", mediaId: "M", consent: "beyond" }], "N.", esc).includes("You allowed use beyond this site, with your name removed, after a second engineer's review."));
  assert.ok(capturedHtml([{ noteId: "KN-1", mediaId: "M" }], "N.", esc).includes("For use on this site only."));
  assert.equal(beyondText({ consent: "site", group: "verified", beyond: null }), "On this site only: the contributor did not consent to use beyond it.");
  assert.equal(beyondText({ consent: "beyond", group: "verify", beyond: null }), "The contributor consented to use beyond this site: verify it on site first, then a second engineer reviews it.");
  assert.equal(beyondText({ consent: "beyond", group: "verified", beyond: null }), "The contributor consented to use beyond this site: it needs a second engineer's review.");
  assert.equal(beyondText({ consent: "beyond", group: "verified", beyond: { role: "reliability_engineer", at: "2026-10-14T06:00:00.000Z" } }), "Cleared to leave the site: second review by a reliability engineer on 2026-10-14.");
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), slice = (a, b) => app.slice(app.indexOf(a), app.indexOf(b));
  for (const x of ['id="askbeyond"', "consentBeyond", "ATTACH_NOTICE", "CONSENT_LABEL"]) assert.ok(slice("  async ask(q)", "  async console()").includes(x), x);
  for (const x of ["proofsHtml(c, esc)", "NOT_PERMISSION", "confirmCompetenceHtml(p.id, esc)", "/api/actions/confirm_competence"]) assert.ok(slice("  async plant(id)", "  async board(arg)").includes(x), x);
  for (const x of ["beyondText(n)", "data-beyond", "/api/actions/review_beyond_site", "/api/knowledge/beyond-site"]) assert.ok(slice("  async knowledge()", "  async compliance()").includes(x), x);
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/eon-views.test.mjs`. Expected: FAIL on the missing exports.
- [ ] **Step 3: Implement.** Role words replace `_` with a space. The Ask form gets, after the Attach label, `<p class="meta">${esc(ATTACH_NOTICE)}</p><label class="meta"><input type="checkbox" id="askbeyond"> ${esc(CONSENT_LABEL)}</label>`; the box is cleared with the files after an ask. In `profileSide`, each competence `<li>` appends `proofsHtml(c, esc)`; under the list `<p class="meta">${esc(NOT_PERMISSION)}</p>` and `${p.mayConfirm ? confirmCompetenceHtml(p.id, esc) : ""}`; the form's submit posts `{ personId, competency, level: Number, validTo, knowledge: { ref, at }, work: { ref } }`, toasts "Competence confirmed and signed by you." and redraws the profile, or toasts the refusal. In `knowledge()`, each note's meta adds `<div class="meta">${esc(beyondText(n))}</div>` and, when `n.mayReviewBeyond`, `<button class="btn" data-beyond="${esc(n.id)}">Review for use beyond this site</button>` (toast "Reviewed. It may now leave the site when the works manager exports it."); with `k.canExport` the Verified notes panel heading gets `<a class="btn" href="/api/knowledge/beyond-site?as=${encodeURIComponent(state.user)}" target="_blank" rel="noopener">Export notes cleared to leave the site</a>`.
- [ ] **Step 4: Run to verify they pass.** `node --test test/eon-views.test.mjs test/web.test.mjs test/ask-page.test.mjs test/procedure-card.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add web/render.js web/capture.js web/app.js web/styles.css test/eon-views.test.mjs`, subject `feat(ui): the three proofs and the confirm form on a person; consent at attach; the second review in the Knowledge Hub`.

---

### Task 6: Teach It Once in the asset page and the procedure page

**Files:**
- Modify: `web/capture.js` (`TEACH_NOTICE`, `teachHtml`, `teachStepsHtml`, `taughtHtml`)
- Modify: `web/app.js:10` (import), after `bindWithdraw` (l.157: `bindTeach`), `:1110` (`tabs.proc` appends `teachHtml(a.positionTag, esc)`), `drawTab` after the `#tagf` binding (`if (tab === "proc") bindTeach($("#tab"), id);`), `:1688` (`procedures()`: version cell), `:1692-1716` (`procedure(id)`: title, `taughtHtml`, Verify), `web/styles.css` (`.teach`, `.taught`)
- Test: `test/teach-it-once.test.mjs` (append)

**Interfaces:**
- Consumes: Task 4's routes and actions; `uploadFiles` (`web/app.js:141`).
- Produces: `TEACH_NOTICE` (identical to `src/teach.mjs`); `teachHtml(tag, esc)` (a `<details class="teach">` with `#tvoice` (`accept="audio/*" capture`), `#tiread`, `#tsteps`, `#tadd`, `#tsend`); `teachStepsHtml(steps, esc)` (one `<li>` per step: `<textarea data-tstep="<i>" maxlength="500">` and `<input type="file" accept="image/jpeg,image/png" capture="environment" data-tphoto="<i>">`); `taughtHtml(p, rawUrl, esc)` (`""` unless `p.source === "teach-it-once"`). `bindTeach(host, assetId)`: Read uploads the voice, posts `/teach/read`, fills `#tsteps` (one empty step when none came back, with "Could not read the voice note: type the steps."); Add appends an empty step; Submit uploads each chosen photo (at most one per step), posts `teach_procedure` with the edited texts, `voiceId` and `transcript`, and replaces the form with "Sent as a candidate procedure. An engineer verifies it; it is never released before that." and a link to `#/procedure/<id>`.

- [ ] **Step 1: Write the failing tests:**

```js
test("the teach form, the candidate notice, and where they are wired", async () => {
  const web = await import("../web/capture.js"), { TEACH_NOTICE } = await import("../src/teach.mjs");
  assert.equal(web.TEACH_NOTICE, TEACH_NOTICE);
  const t = web.teachHtml("HLP-B", esc);
  for (const x of ["Teach it once: speak the steps of a job on HLP-B", "It becomes a candidate procedure, never released, until an engineer verifies it.", TEACH_NOTICE, 'id="tvoice"', 'id="tiread"', ">Read my steps<", 'id="tsend"', ">Submit for an engineer to verify<"]) assert.ok(t.includes(x), x);
  const s = web.teachStepsHtml(["Stop the pump.", "<x>"], esc);
  for (const x of ['data-tstep="0"', 'data-tphoto="1"', "Stop the pump.", "&lt;x&gt;", "One photo for this step", 'accept="image/jpeg,image/png"']) assert.ok(s.includes(x), x);
  const p = { source: "teach-it-once", state: "candidate", contributorRole: "millwright", created: "2026-10-14T06:00:00.000Z", transcript: "said", mayVerifyTaught: true,
    steps: [{ step: 1, text: "Stop the pump.", photo: { id: "MED-1", raw: true } }, { step: 2, text: "Refit the guard.", photo: { id: "MED-2", raw: false } }] };
  const h = web.taughtHtml(p, (id) => `/raw/${id}`, esc);
  for (const x of ["Candidate procedure", "taught on site by a millwright on 2026-10-14", "Not released and not used for any job: an engineer verifies it first.", 'href="/raw/MED-1"', "Photo not available to you", "What was said", 'id="tverify"']) assert.ok(h.includes(x), x);
  assert.ok(!web.taughtHtml({ ...p, mayVerifyTaught: false }, (id) => id, esc).includes('id="tverify"'));
  assert.equal(web.taughtHtml({ source: "sop" }, (id) => id, esc), "");
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), slice = (a, b) => app.slice(app.indexOf(a), app.indexOf(b));
  for (const x of ["teachHtml(a.positionTag, esc)", "bindTeach($(\"#tab\"), id)"]) assert.ok(slice("  async asset(arg)", "  async work()").includes(x), x);
  for (const x of ["taughtHtml(", "/api/actions/verify_taught_procedure", "candidate"]) assert.ok(slice("  async procedure(id)", "  async mywork()").includes(x), x);
  assert.ok(app.indexOf("function bindTeach(") < app.indexOf("// ---------- Ask:"), "outside the Ask slice");
  for (const x of ["/teach/read", "/api/actions/teach_procedure", "uploadFiles("]) assert.ok(slice("function bindTeach(", "// ---------- Ask:").includes(x), x);
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/teach-it-once.test.mjs`. Expected: FAIL, `teachHtml` is not exported.
- [ ] **Step 3: Implement.** `taughtHtml`: `<section class="panel taught">` with "<b>Candidate procedure</b>, taught on site by a <role> on <date>." (verified: "<b>Taught on site</b> and verified by an engineer, …"), the not-released sentence for a candidate, an `<ol>` of steps each with "Photo for step N" linked through `rawUrl` when `photo.raw`, "Photo not available to you" when not, nothing without a photo; `<details><summary>What was said</summary>` with the transcript; `<button class="btn primary" id="tverify">Verify this procedure</button>` when `mayVerifyTaught`. In `procedure(id)`: the title's version reads `v<n>` or `(candidate)`; `taughtHtml(p, (mid) => \`/api/media/${encodeURIComponent(mid)}/raw?as=${encodeURIComponent(state.user)}\`, esc)` after the `.sub` line; `#tverify` posts `verify_taught_procedure`, toasts "Verified. It is now a draft for the works manager to release." and redraws. In `procedures()` the version cell reads `candidate` when `version` is null. `bindTeach` uses `uploadFiles` on one input at a time.
- [ ] **Step 4: Run to verify they pass.** `node --test test/teach-it-once.test.mjs test/web.test.mjs test/procedure-card.test.mjs test/ask-page.test.mjs test/procedures.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add web/capture.js web/app.js web/styles.css test/teach-it-once.test.mjs`, subject `feat(ui): Teach It Once in the asset page's Procedure tab; the candidate and its Verify on the procedure page`.

---

### Task 7: Browser check at 1440 x 900, 390 x 844 and as P-028

**Files:** none unless a defect is found (then fix in the task that owns the file, re-run its tests, commit as `fix(eon-borrow): ...` with the trailer). Screenshots go to the session scratchpad, not the repo.

- [ ] **Step 1: Start the server** from PowerShell in the worktree, in the background: `node apps/server/server.mjs 8830`. Expected: it listens on 8830. Use Playwright MCP if it connects; otherwise a script with headless Chromium from `C:\Users\user-pc\.claude\skills\crawlee\node_modules\playwright` (`chromium.launch()`, `newContext({ viewport })`), saved in the scratchpad. Set the person with `localStorage["wwos.user"] = "<id>"` and reload. Without a Gemini key the voice read returns no steps; type them.
- [ ] **Step 2: 1440 x 900 as P-028 (technician).** `#/asset/AST-85704`, Procedure tab: the step list, then "Teach it once" closed; open it: the s72 sentence shows before any button is pressed. Attach a small `.ogg` and a `.jpg` from the scratchpad (`setInputFiles`), press Read my steps: either steps or "Could not read the voice note: type the steps." Type two steps, attach the photo to step 1, Submit: the confirmation and the procedure link. Open it: "(candidate)", "Candidate procedure, taught on site by a millwright…", the not-released sentence, no Verify button. `#/ask`: the s72 line and the consent checkbox sit under Attach. No menu item or tab was added (7 menu items; asset tabs Part, Telemetry, Procedure, Brief, Specs).
- [ ] **Step 3: 1440 x 900 as P-002 (engineer).** The taught procedure: "Photo for step 1" opens the image; Verify: the toast, then `v4` and the draft state. As P-001: Release v4 works. As P-028 on `#/ask`: tick the consent box, attach the photo, ask "HLP-B soft foot": the capture card says "You allowed use beyond this site…". As P-002 on `#/knowledge`: Verify it; as P-003: "it needs a second engineer's review" and the Review button; press it: "Cleared to leave the site: second review by a reliability engineer…". As P-001: the export link opens JSON with roles only and "[tag removed]".
- [ ] **Step 4: The person panel and the permit draft.** As P-008 on `#/plant`, graph tab, open P-029's profile from a node's people list: competences say "Recorded before the three proofs…", "Qualified is not permission to start…" shows, the confirm form opens; confirm `trade:millwright`, level 3, expiry 2028-10-14, knowledge `DOC-OEM-CENTRIFUGAL_PUMP` 2026-10-13, work `WO-26036`: the new line reads "Knowledge check: … · Real work: WO-26036 (2026-08-11) · Signed by …". As P-004 (planner) the form is absent. With a Claude key set, ask on `#/ask` as P-008 "Draft a permit to work for the HLP-B overhaul" and open `#/work`: the permit draft lists any "Not written: no source" lines; without a key, post the Task 1 test body to `/api/actions/draft_document` from the console and check `#/work`.
- [ ] **Step 5: 390 x 844 as P-028.** The teach form, its step rows and the photo buttons fit without horizontal page scroll; the procedure page's candidate panel wraps; the Ask consent label wraps under Attach. Console: no errors on every page visited.
- [ ] **Step 6: Stop the server** (only the process this task started) and run `npm test` once more. Expected: all pass. Commit only if Steps 2-5 needed a fix.
