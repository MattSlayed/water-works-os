# Adaptive Agent Fleet (first slice: Process Watch end to end) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One agent, Process Watch's backwash proposals, goes round the whole adaptation loop on KG records: rejections with reasons → Agent Steward drafts a versioned agent release → replay gate → an engineer (NOVATEK FDE or plant) proposes → the works manager releases → v2 runs → override rate per version is visible.

**Architecture:** A new `AgentRelease` KG object (skill text + bounded rule settings) with the ContextPack propose/release lifecycle; a pure replay/search module over proposal snapshots; an Agent Steward built-in agent that only records Suggestions; Process Watch reads its one setting from the released version. UI folds into Agents > Agents and Work > Approvals.

**Tech Stack:** Node 22, zero dependencies, vanilla ESM, `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-21-adaptive-agent-fleet-design.md`

## Global Constraints

- Zero npm dependencies; vanilla ESM; tests with `node --test`, run with `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `WWOS_LLM`, `WWOS_LLM_PROVIDER` unset.
- 7-item menu, no side tabs: UI goes in Agents > Agents (agent detail) and Work > Approvals.
- KG is the source of truth; every step is a KG object plus an audit row.
- Release is human-only at manager clearance with the hash the releaser saw; `HARD_CONSTRAINTS` "human-only-releases" text gains "or releases an agent version".
- Only setting in the registry: Process Watch `backwashMinRisk`, default 0.35, bounds 0.35–0.60, unit "breakthrough risk". The breakthrough alert keeps the fixed 0.35 in code; hard constraints, compliance limits and alert thresholds are never in the registry.
- The release id is separate from `AgentSpec.version`; `AgentSpec.version` is untouched.
- Evidence shown to adapters and sent to Claude names roles, never people.
- Claude only for the optional wording polish, scrubbed with `forClaude`, with a deterministic template fallback; at most one live call in verification.
- Test-first; commit by explicit path; never touch `deploy/gcp/front-door.env` or `.env`; never push.

## Review Focus

1. **A resumed state file from before this change** (no AgentRelease, proposals without `snapshot`): boot must seed v1 if missing, Process Watch must use the default, the replay must skip unsnapshotted cases and report them as `unreplayable`. → Task 1 and Task 3 tests.
2. **An "Edit and approve" on a backwash proposal**: counts as an override for demotion (as today) but as "should fire" in the replay. → Task 2 test.
3. **A second draft for the same agent while one is open, or releasing a version older than the released one**: refused, as ContextPack does. → Task 4 test.
4. **A setting name that isn't in the registry, a non-number, or a value outside bounds**, from the steward or a person: refused naming the setting and its bounds. → Task 4 test.
5. **A rejection with free text only and no reason chip** (old data, other agents): the steward groups by normalised reason text as a fallback. → Task 5 test.

---

### Task 1: AgentRelease registry, v1 seed, and Process Watch reads its setting

**Files:**
- Create: `src/agent-release.mjs`
- Modify: `src/agents.mjs` (runtime ctx ~line 860-960: add `ctx.param`, `run.releaseId`; Process Watch ~line 417-425)
- Modify: `src/system.mjs` or the boot path that seeds (call `ensureReleases(ont, now)` after generation and after a state resume)
- Test: `test/agent-release.test.mjs`

**Interfaces:**
- Produces: `SETTINGS: { "Process Watch": { backwashMinRisk: { default: 0.35, min: 0.35, max: 0.60, unit: "breakthrough risk", label: "Propose a backwash at or above" } } }`; `releasedFor(ont, agent) -> AgentRelease|null`; `paramOf(ont, agent, name) -> number` (released value, else default); `ensureReleases(ont, nowIso) -> string[]` (ids created; idempotent); `releaseHash({agent, version, skill, params}) -> string` (sha256 hex of canonical JSON); `V1_SKILL["Process Watch"]` (string).
- AgentRelease shape: `{ id: "AGR-process-watch-v1", type: "AgentRelease", agent, version, state, skill, params, basedOn, proposedBy, proposedRole, releasedBy, reason, evidence: [], tests: null, hash, minClearance: "engineer", created, releasedAt }`, link `REVISES` predecessor.
- `ctx.param(name)` inside an agent run returns `paramOf(ont, spec.name, name)`; each AgentRun carries `releaseId` (released id or null).

- [ ] **Step 1: Write failing tests** `v1 is seeded once with today's value`, `paramOf falls back to the default with no release`, `Process Watch output is unchanged under v1` (run Process Watch on `createSystem({seed:7})` before and after seeding; assert identical alert and proposal titles/params), `the alert still fires at 0.35 when backwashMinRisk is 0.60 but no proposal is made` (upsert a released release with 0.60; assert an alert and no `request_setpoint_change` proposal for a filter whose risk is in [0.35, 0.60)), `AgentRun records releaseId`.
- [ ] **Step 2: Run** `node --test test/agent-release.test.mjs` — expected FAIL (module not found).
- [ ] **Step 3: Implement** `src/agent-release.mjs` exports above; in Process Watch keep `if (r.score < 0.35 || activeAlert) continue;` and `raise_alert` as is, then call `request_setpoint_change` only when `r.score >= ctx.param("backwashMinRisk")`; add `ctx.param` and `releaseId` in the runtime; call `ensureReleases` on boot and on resume.
- [ ] **Step 4: Run** the test file, then the full suite — expected PASS.
- [ ] **Step 5: Commit** `src/agent-release.mjs src/agents.mjs src/system.mjs test/agent-release.test.mjs` — "Agent releases: registry, v1 seed, Process Watch reads backwashMinRisk".

### Task 2: Snapshot at proposal time, reason codes, per-release demotion window

**Files:**
- Modify: `src/actions.mjs` (`invoke` proposal creation ~1425-1433; `resolve` ~1440-1480)
- Modify: `src/agents.mjs` (Process Watch passes the snapshot in `ctx.act` meta)
- Modify: `src/harness.mjs` (`demoteIfNeeded` ~136-144)
- Test: `test/agent-release.test.mjs`

**Interfaces:**
- Consumes: `releasedFor` (Task 1); AgentRun `releaseId`.
- Produces: Proposal gains `snapshot` (from `invoke({..., snapshot})`, else null) and `releaseId` (from the run's AgentRun, else null). Process Watch's snapshot: `{ filter: f.positionTag, risk: r.score, hoursToLimit: r.hoursToLimit }`. `resolve(id, { verdict, params, reason, reasonCode, by })`: `reasonCode` ∈ `REASON_CODES = ["already-requested", "not-needed-yet", "sensor-wrong", "other"]` (exported from `src/agent-release.mjs`) or absent; stored on Feedback and LearnedEval; LearnedEval also copies `snapshot` and `releaseId`.
- `demoteIfNeeded` counts only proposals whose `releaseId` equals the agent's current released id (proposals with no `releaseId` count only while the current release is v1).

- [ ] **Step 1: Write failing tests** `a backwash proposal carries its snapshot and releaseId`, `reject with reasonCode stores it on Feedback and LearnedEval with the snapshot`, `an unknown reasonCode is refused`, `edit-and-approve counts as an override but keeps the snapshot as a should-fire case` (assert Feedback verdict edit and Proposal state edited with snapshot), `a new release starts a fresh demotion window` (5 rejections under v1 → v1 would demote; after releasing v2 with no v2 proposals, `demoteIfNeeded` returns null).
- [ ] **Step 2: Run** — expected FAIL.
- [ ] **Step 3: Implement** the fields and the filter; `/api/proposals/:id/resolve` passes `reasonCode` through.
- [ ] **Step 4: Run** the file and full suite — PASS.
- [ ] **Step 5: Commit** — "Proposals keep a snapshot and release id; reason codes; demotion per release".

### Task 3: Replay and settings search (pure)

**Files:**
- Modify: `src/agent-release.mjs`
- Modify: `src/evals.mjs:185` (report `learned` as `{ total, replayable }` via `casesFor`)
- Test: `test/agent-release.test.mjs`

**Interfaces:**
- Produces: `casesFor(ont, agent, { sinceReleaseId } = {}) -> { cases: [{ id, snapshot, expect: "fire"|"hold", reasonCode, reason, role, at }], unreplayable: number }` (hold = rejected backwash proposals; fire = approved or edited ones; role = resolver's role, never id or name); `firesUnder(agent, snapshot, params) -> boolean` (Process Watch: `snapshot.risk >= params.backwashMinRisk`); `replayCases(cases, agent, params) -> { passed, failed: [caseId], total }`; `searchSettings(cases, agent, current) -> { params, passed, total, change } | null` — grid over each setting's bounds in steps of 0.01, keep candidates passing all cases, choose the smallest absolute change from `current`, ties to the lower value; null when nothing passes all.

- [ ] **Step 1: Write failing tests** with the story's numbers: holds at 0.35, 0.36, 0.37, 0.38, 0.40, 0.41 and fires at 0.45, 0.52, 0.61, 0.70 → `searchSettings` returns `{ params: { backwashMinRisk: 0.42 }, passed: 10, total: 10 }`; `replayCases` at 0.35 fails the 6 holds; a fire at 0.36 among the holds makes `searchSettings` return null; proposals without snapshot are counted in `unreplayable`; `casesFor` output contains no person id or name.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Use integer hundredths in the grid to avoid float drift.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — "Replay learned cases against candidate settings".

### Task 4: Propose and release an agent version; NOVATEK's forward-deployed engineer

**Files:**
- Modify: `src/actions.mjs` (new `propose_agent_release`, `release_agent_release` next to the ContextPack pair ~1514-1537)
- Modify: `src/harness.mjs` (human-only-releases text)
- Modify: `src/generate.mjs` (Organisation `ORG-NOVATEK`; one person, role `forward_deployed_engineer`, clearance `engineer`, `orgId: "ORG-NOVATEK"`, c-author valid to 2028-12-31, like `generate.mjs:377`)
- Modify: `src/kg/tools.mjs` (`JOB_HISTORY_ROLES` adds `forward_deployed_engineer`), `web/mcp-connect.js` role label if needed
- Test: `test/agent-release.test.mjs`; update tests that pin the person count (grep for the current count, 45)

**Interfaces:**
- Consumes: `SETTINGS`, `releaseHash`, `casesFor`, `replayCases` (Tasks 1-3).
- Produces: `propose_agent_release { agent, params, skill?, reason, overrideReason?, fromSuggestion? }` (stores `fromSuggestion` = the steward Suggestion id when the draft came from one, so the handover can tell steward-drafted from hand-made; engineer clearance + current c-author; agent must be in `SETTINGS`; every param name in the registry, a finite number within bounds; one open draft per agent; runs `replayCases` on `casesFor(agent)` and refuses if any case fails unless `overrideReason` is given (logged); creates `AGR-<slug>-v<n>` draft with `tests: { passed, total, unreplayable }`, `evidence` (case ids), `proposedRole`; notifies works managers). `release_agent_release { releaseId, hash }` (manager, human-only; draft only; not older than the released; hash must equal `releaseHash` of the draft; supersedes the previous). Rollback = propose the old values as a new version.

- [ ] **Step 1: Write failing tests** `a reliability engineer and the FDE may propose; a technician may not`, `the FDE cannot release`, `an agent cannot release (human-only)`, `out-of-bounds, unknown and non-number settings are refused naming the bounds`, `a second open draft is refused`, `a failing replay is refused without overrideReason and accepted with it`, `release needs the shown hash`, `releasing an older version is refused`, `rollback releases the old value as v3`, `the release history records proposedRole forward_deployed_engineer`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**, reusing the ContextPack pattern (`create`, `setProps`, revert closures, notifications).
- [ ] **Step 4: Run** the file and full suite — PASS (fix pinned person counts).
- [ ] **Step 5: Commit** — "Propose and release agent versions; NOVATEK forward-deployed engineer role".

### Task 5: Agent Steward

**Files:**
- Modify: `src/agents.mjs` (`AGENT_SPECS` entry `Agent Steward`: purpose "Find repeated overrides and draft a reviewed change to the agent's settings or skill text", trigger `{ kind: "schedule", every: "day" }`, tools `["record_suggestion", "notify"]`, autonomy act; logic beside Procedure Steward ~708)
- Modify: `src/actions.mjs` (`record_suggestion` ~548-558: allow `Agent Steward` with signal `agent-pattern` to suggest to a current c-author holder and keep `proposal`)
- Modify: `src/server.mjs` (schedule it each plant day beside Procedure Steward ~978)
- Test: `test/agent-release.test.mjs`; update `test/agents.test.mjs:11`, `test/rca.test.mjs:94`, `test/recommend.test.mjs:79` from 22 to 23

**Interfaces:**
- Consumes: `casesFor`, `searchSettings`, `paramOf`, `REASON_CODES`.
- Produces: for each agent in `SETTINGS`, when cases since the current release include ≥ 3 holds with the same `reasonCode` (or the same normalised reason text when no code) or ≥ 5 holds in total, within the last 14 plant days: if `searchSettings` finds a value, `record_suggestion` to each current c-author holder with `signal: "agent-pattern"`, `key: "<agent>|<releaseId>"`, `proposal: { action: "propose_agent_release", params: { agent, params, skill, reason } }`, `evidence` = case ids, `basis` = lines "role, date, reason: risk 0.38 would hold at 0.42"; else `notify` the reliability engineers "the pattern needs a person: a skill or connector change, not a setting". At most one open suggestion per agent and release.
- Skill text: template `At Riverbend, propose a backwash only at breakthrough risk ${v} or above; the alert still fires at 0.35. Operators said: ${topReason}.`; optional Claude polish through the existing LLM helper with `forClaude` scrubbing, falling back to the template.

- [ ] **Step 1: Write failing tests** `steward drafts 0.42 from the six holds and four fires`, `below threshold it drafts nothing`, `it groups free-text reasons when no code`, `when nothing passes it notifies instead`, `only one open suggestion per agent`, `it cannot create AgentRelease or LearnedEval` (assert its run's tool calls), `the suggestion basis names roles only`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** file and full suite — PASS.
- [ ] **Step 5: Commit** — "Agent Steward drafts reviewed agent changes from repeated overrides".

### Task 6: Seeded backwash history for a fresh server

**Files:**
- Modify: `src/generate.mjs` (two plant weeks before the clock: 10 Process Watch `request_setpoint_change` proposals on rapid-gravity filters with `snapshot`, `releaseId: "AGR-process-watch-v1"`; 6 rejected at risk 0.35, 0.36, 0.37, 0.38, 0.40, 0.41 with `reasonCode: "not-needed-yet"`, reason "Not needed yet: headloss still low", resolved by process controllers and one shift supervisor, each with Feedback and LearnedEval; 4 approved at 0.45, 0.52, 0.61, 0.70)
- Test: `test/agent-release.test.mjs`

**Interfaces:**
- Consumes: Tasks 1-5. Produces: on `createSystem({seed:7})` the Agent Steward's first run drafts `backwashMinRisk: 0.42`.

- [ ] **Step 1: Write failing test** `a fresh system's Agent Steward drafts 0.42` and `the seeded history keeps v1 behaviour unchanged`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** with fixed ids (`PRP-PW-H01`…) and the existing seeding helpers.
- [ ] **Step 4: Run** file and full suite — PASS (update any count tests the new objects break).
- [ ] **Step 5: Commit** — "Seed two weeks of backwash decisions for the adaptation demo".

### Task 7: Released skill text in the context pack

**Files:**
- Modify: `src/context-pack.mjs` (`packSources` adds `agentSkills: [{ agent, slug, version, skill }]` from released AgentReleases; render `agents/<slug>.md`; a `packPaths(sources)` helper replaces direct use of `PACK_PATHS` where files are listed; CLAUDE.md routing lists the agent files)
- Modify: `src/mcp-server.mjs` / resource listing if it iterates `PACK_PATHS`; `scripts/context-pack.mjs` exports the new files
- Test: `test/phase-h-packs.test.mjs`

**Interfaces:**
- Consumes: `releasedFor`. Produces: pack file `agents/process-watch.md` with the released skill text; a new release marks the pack `behind`.

- [ ] **Step 1: Write failing tests** `the pack serves agents/process-watch.md with the released skill`, `releasing v2 marks the pack behind`, `the file is served over MCP resources and the export script`, `deterministic: same KG gives byte-identical files`, `an outside process_controller cannot get an AgentRelease over the KG tools, a millwright's assistant can` (AgentRelease stays out of `OPEN_TYPES`).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** file and full suite — PASS.
- [ ] **Step 5: Commit** — "Context pack serves released agent skill text".

### Task 8: The adapters' view, reason chips, accept and release in the UI

**Files:**
- Modify: `src/server.mjs` (`GET /api/agents/:name/adapt` → `{ settings, released, drafts, history: [{ id, version, state, proposedRole, releasedBy role, reason, tests }], reasons: [{ code, label, count, last }], perVersion: [{ releaseId, proposals, approved, edited, rejected }], handover: [{ quarter: "2026-Q4", byFde, byPlant, fromSteward }], suggestion, mayPropose, mayRelease }`, engineer clearance and above; roles only. `handover` counts released versions per quarter by `proposedRole` (forward_deployed_engineer vs plant roles) and `fromSuggestion`.)
- Modify: `web/app.js` (Agents > Agents: a "What the floor is telling us" panel per agent with a `SETTINGS` entry, "too few cases" under 10 per version, Propose button for c-author holders prefilled from the steward's suggestion; Work > Approvals: reason chips on Process Watch backwash proposals posting `reasonCode`, an "Agent changes" section for manager with Release (sends the shown hash); Studio suggestion accept dispatches on `s.proposal.action` instead of always `propose_procedure_version` (~1549))
- Test: `test/web.test.mjs` (pure render helpers), `test/agent-release.test.mjs` (route payload, clearance, roles only)

**Interfaces:**
- Consumes: Tasks 1-7.

- [ ] **Step 1: Write failing tests** `adapt route refuses below engineer`, `payload names roles, never person ids or names`, `perVersion counts match the seeded history`, `handover counts a steward-drafted FDE release in 2026-Q4`, `accept of an agent-pattern suggestion calls propose_agent_release`, `reject chip posts reasonCode`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** in the existing panel style; no new menu item.
- [ ] **Step 4: Run** file and full suite — PASS.
- [ ] **Step 5: Commit** — "Agents: what the floor is telling us; reason chips; agent changes in Approvals".

### Task 9: The Riverbend story end to end, docs and ledger

**Files:**
- Test: `test/adaptive-fleet-story.test.mjs`
- Modify: `docs/MCP-CONNECT.md` (agent skill files in the pack), `.superpowers/sdd/2026-11-20-odoo-emulator-and-gaps/progress.md` (ledger)

- [ ] **Step 1: Write the story test**: fresh `createSystem({seed:7})` → run Agent Steward → the FDE accepts the suggestion (proposes v2 at 0.42, tests 10/10) → the works manager releases with the hash → Process Watch under v2 holds a proposal at risk 0.38 and still raises the alert → a new proposal at 0.5 is approved → `/api/agents/Process Watch/adapt` shows v1 with 6 rejected of 10 and v2 with 0 rejected of 1 → every step has an audit row and the pack is behind.
- [ ] **Step 2: Run** — PASS once Tasks 1-8 are in (fix anything it finds in the owning file).
- [ ] **Step 3: Full suite** `node --test` — all pass.
- [ ] **Step 4: Commit** the story test, docs and ledger — "Adaptive fleet: the Riverbend backwash story end to end".

---

## Outcome (2026-11-21)

Built test-first with a fresh implementer and reviewer per task, a whole-branch review and one fix wave (commits 74a2e9c..7560723, suite 1479/1479).

### Follow-ups for the next slice
- Require `fromSuggestion` to be the proposer's own open agent-pattern suggestion with the current key (today any c-author engineer can close colleagues' copies and inflate the "from steward" handover count; audited and undoable).
- Refuse a supplied skill whose backwash line states a threshold different from the proposed params (the manager now sees the text, but nothing enforces it).
- List suggestions closed by adopt/release in the decision's objects.
- Gate replay: decide whether seeded demo cases stay in the propose gate permanently, or only until enough live cases exist.
- Smaller: "ORG-NOVATEK" hard-coded in three places (a vendor-org predicate); the same revert-after-release flaw pre-exists in `propose_context_pack`; `block()` has no unit test and caps code points, not bytes; agentSkills/packPaths sort orders differ; the v2 story approval proposal is hand-written (no seed-7 filter reaches 0.42); "other"-coded holds group as one; no browser click-through of the new panels yet.
