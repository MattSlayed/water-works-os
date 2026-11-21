# Design: an agent fleet that adapts to how Riverbend actually works (first slice: one agent, end to end)

Status: approved by the product owner, 2026-11-21. Build plan: `docs/superpowers/plans/2026-11-21-adaptive-agent-fleet.md`.
Results page: https://claude.ai/artifact/Nj1AHG6iVfxZ9Jfevj1f59 (section "An agent fleet that learns how the plant works").

## Context: intent and the why

The product owner's agent catalogue (Agents > Agents, 22 built-in agents, `src/agents.mjs:21-46`) was their attempt to
picture people actually using agents. Their real picture, in their words: "an orchestration of agents with specialised
roles (skill.md files, MCPs to connect to relevant business systems), done through Forward Deployed Engineering based
on usage patterns and the way they work on the floor; the files, business logic, MCPs and agents adapt to how the plant
actually works."

Rulings from the brainstorm (2026-11-21):
- **Who adapts: a mix over time.** NOVATEK's forward-deployed team leads at first, then the plant's own engineers and
  system-drafted changes take over as the plant matures.
- **Outcome: both, design first.** Agree this design, add it to the results page, then plan the first build slice.
- **Usage signals: a blend.** Patterns across jobs tune shared rules; a person's own habits tune their own agents
  privately; an adapter may look at one person's way of working with consent. Framed as capturing and crediting
  expertise, never as monitoring.
- **Approach: one agent, end to end** (picked over "FDE workbench first" and "adaptation engine first").

Inspiration, Palantir's AIPCon 10 theme "Tribal knowledge beats common knowledge" (Karp; video has no captions, theme
from Palantir's own post and Karp's 2026 remarks): frontier models give everyone the same common knowledge; the edge is
the plant's own know-how, owned by the plant, encoded in its own systems, compounding. So what this loop produces is
Riverbend's know-how as versioned, plant-owned files and rules, readable by any assistant only through the role-gated
MCP, never handed to a vendor model as training data.

What WaterOS already has (research round 2, repo map): specialised agents with trust levels, shadow mode and auto
demotion (`src/harness.mjs`, `src/agents.mjs:935-940`); release gates (`propose_context_pack` / `release_context_pack`,
`propose_procedure_version` / `release_procedure`, `src/actions.mjs`); the Steward pattern that drafts a change as a
Suggestion with a ready proposal (Procedure Steward, `src/agents.mjs:708-739`); rich floor signals: a reject or edit
needs a reason, and an agent override with a reason already becomes a `LearnedEval` (`src/actions.mjs:1446-1456`).
What is missing: LearnedEval is only counted (`src/evals.mjs:185`), agent rules are constants in code (e.g. Process
Watch's breakthrough threshold 0.35, `src/agents.mjs:421`), skill wording is in code (`src/context-pack.mjs:41-98`), and
nothing turns floor signals into a reviewed change to an agent.

## Goals, non-goals, anti-goals

Goals (first slice):
1. One agent, Process Watch's backwash proposals, goes round the whole loop on real records: people reject with a
   reason → a steward drafts a change → it is tested against those cases → a person proposes it → the manager releases
   it → the agent runs the new version → the override rate before and after is visible.
2. The thing that changes is a versioned, plant-owned **agent release**: its skill text and its rule settings.
3. Every step is a KG object and an audit row; the release looks like a procedure release to everyone involved.
4. A clear explainer on the results page so NOVATEK can show plants the model.

Non-goals (later slices): the full "one decision desk" rework; agents on every object page; @agent routing; WhatsApp
corrections as signals; per-person consented views for adapters; process mining of job paths; requesting new
connectors; Studio composition beyond templates; moving all 22 agents' rules into releases.

Anti-goals (a failure even if it works):
- The loop learns an unsafe floor habit. Hard constraints and compliance limits are never adjustable by this path.
- The steward edits its own tests or widens its own access.
- People feel watched: evidence shown to adapters names roles, not people, in this slice.
- Changes land without a human release, or a released change can't be rolled back.

## Constraints

7-item menu, no side tabs (fold into Agents and Work > Approvals). KG is the source of truth. Clearance never weakened;
names go to Claude only as labels. Human-only releases (`HARD_CONSTRAINTS` "human-only-releases" in `src/harness.mjs`
gets "or releases an agent version"). Zero dependencies, test-first, fresh reviewer until PASS, ledger entry. Paid
Claude only for optional wording, from the remaining budget, with a deterministic fallback.

## Approaches considered

- **One agent, end to end (picked):** a thin slice through every layer on one agent. Proves the model, gives a demo,
  exercises the release path once. Medium effort.
- **FDE workbench first:** an evidence view for NOVATEK's engineers, who change things by hand via the pack release.
  Quickest for selling the service, but the system drafts nothing and rules stay in code.
- **Adaptation engine first:** the full versioned release machinery for all agents before any screens. Most robust,
  least visible, longest before anything can be shown.
The picked approach builds the smallest parts of the other two that the loop needs (a small evidence panel; the release
object for one agent).

## The design

### The Riverbend story the slice must reproduce
Process Watch raises a breakthrough alert and proposes "initiate backwash" on a filter when breakthrough risk ≥ 0.35
(one check today, `src/agents.mjs:421`). Process controllers keep rejecting the proposals that are only just over the
line, with the reason "not needed yet" (headloss still low, backwash due on schedule anyway), and approve the ones at
higher risk. Six such rejections become LearnedEval cases; the approved ones are positive cases. The **Agent Steward**
finds the pattern, replays every case against candidate settings (rejected must not fire, approved must still fire),
and drafts "Process Watch v2: propose a backwash at risk ≥ 0.42 (the alert still fires at 0.35)", with the cases as
evidence (roles only). NOVATEK's forward-deployed engineer (early on) or a reliability engineer with `c-author` reviews
and proposes it; the works manager releases it; v2 runs; Agents shows v1 vs v2 overrides.

**Safety call (mine):** the adjustable setting gates only the backwash *proposal*. The breakthrough *alert* keeps the
fixed 0.35 threshold in code and is not in the registry, so the loop can never quieten an alert.

**Demo on a fresh server (mine):** the simulator's filters follow a fixed sawtooth and never react to a backwash
(`src/telemetry.mjs:63`), and a fresh boot has no proposal history. So `src/generate.mjs` seeds two weeks of Process
Watch backwash proposals with their snapshots: 6 rejected "not needed yet" at risk 0.35-0.41, 4 approved at 0.45-0.70,
resolved by process controllers and a shift supervisor. A fresh server then shows the evidence and the steward's draft;
the story test also scripts it live. Resumed state files keep whatever they hold.

### 1. Agent release (new KG object `AgentRelease`)
- One per agent version: `id AGR-<agent>-v<n>`, `agent`, `version`, `state` draft | released | superseded | withdrawn,
  `skill` (Riverbend's wording for this agent, plain Markdown), `params` (named rule settings with values), `basedOn`,
  `proposedBy`, `releasedBy`, `reason`, `evidence` (ids of LearnedEval cases and decisions), `tests` (pass counts at
  proposal), `hash`; link `REVISES` its predecessor. Lifecycle copied from ContextPack: propose needs an engineer with
  current `c-author`; release is human-only at manager, with the hash the releaser saw; rollback = propose and release
  the old values as a new version.
- **Rule settings registry (in code):** each adjustable setting declares its name, default, unit, and hard min/max.
  This slice has one: Process Watch `backwashMinRisk` (default 0.35, bounds 0.35–0.60; it can only make the backwash
  proposal more conservative, never fire earlier than the alert). Hard constraints, compliance limits and alert
  thresholds are not in the registry, so nothing can propose them.
- **Seed:** v1 for Process Watch is created at boot with today's value and a v1 skill text written from its purpose
  and rule, so behaviour is unchanged until someone releases v2.
- Process Watch is split so the alert check (fixed 0.35) and the proposal check (`ctx.param("backwashMinRisk")` →
  released value, else default) are separate; with v1 the output is byte-identical to today.
- **Version identity (mine):** the release id is separate from `AgentSpec.version` (`src/harness.mjs:20`), which stays
  untouched. AgentRun and Proposal record `releaseId`, so overrides are attributed per release.
- **Demotion (mine):** `demoteIfNeeded` (`src/harness.mjs:136-144`) counts only proposals made under the current
  release, so a release starts a fresh window; rejections still count toward demotion (safety first). A release never
  promotes an agent by itself; promotion stays the existing human path.

### 2. Better reasons on rejection (Work > Approvals)
- For a Process Watch backwash proposal, the reject box offers quick reasons ("backwash already requested", "not
  needed yet", "sensor looks wrong", "other") plus free text. The reason text is stored as today; the chip is also
  stored (`reasonCode` on Feedback and LearnedEval) so the steward groups cleanly.
- **Snapshot at proposal time (mine):** approving without a reason writes no Feedback and no LearnedEval
  (`src/actions.mjs:1456,1474`), so the replay inputs are stored on the Proposal when it is made (`snapshot`: filter,
  risk score, hours to limit; plus `releaseId`). LearnedEval copies it on reject; the replay reads approved proposals'
  snapshots as positive cases.

### 3. Replay test gate (makes LearnedEval live)
- `replayCases(agent, params)`: for each recorded case, re-run that agent's decision rule on the snapshot with the
  candidate settings. Pass = rejected cases do not fire AND approved cases still fire. Pure function over stored
  snapshots; no live plant needed.
- `propose_agent_release` refuses a draft that fails the gate unless the proposer gives a written override reason
  (logged), and stores the pass counts on the release.

### 4. Agent Steward (new built-in agent, sibling of Procedure Steward)
- Runs daily (plant day) and on demand from the Agents panel. For each agent with a release registry: if ≥ 3 rejections
  with the same reason code (or ≥ 5 in total) in the last 14 days since the current release, search the settings
  within bounds (small grid) for the value set that passes the most cases with the smallest change from today.
- If one passes the gate, record a Suggestion with a ready `propose_agent_release` proposal to every current `c-author`
  holder, with the evidence lines (role, date, reason, the setting that would have changed the outcome). If none
  passes, notify the engineers that the pattern needs a person (likely a skill or connector change, not a setting).
- `record_suggestion` today only carries a proposal for Procedure Steward's "verified-note" signal
  (`src/actions.mjs:548-558`) and the web accept handler always calls `propose_procedure_version`
  (`web/app.js:1549`). Both are generalised: a suggestion carries `proposal.action`, the accept handler dispatches on
  it, and Agent Steward suggestions also show in that agent's panel (not only Studio).
- Skill text change: deterministic paragraph from a template ("At Riverbend, propose a backwash only at breakthrough
  risk 0.42 or above; the alert still fires at 0.35. Operators said: not needed yet, headloss still low"). Optional
  Claude polish of the wording, scrubbed, falls back to the template.
- The steward cannot write AgentRelease, LearnedEval or the registry; it only records Suggestions and notifications.
  Capped at one open suggestion per agent.

### 5. The adapters' view (Agents section, per agent, no new tab)
- On an agent's detail in Agents > Agents: **"What the floor is telling us"**: rejections grouped by reason with counts
  and dates (roles only), the steward's open draft with its test result, the release history (v1, v2…, who released,
  why), and **override rate per version** (proposals, approved, edited, rejected), with an honest "too few cases"
  note under 10.
- Engineers and NOVATEK's team propose from here; the manager releases from Work > Approvals like a context pack.

### 6. Feed into skill files and outside assistants
- The pack has no per-agent skill text today and Process Watch belongs to no persona (`src/context-pack.mjs:41-98`).
  Released AgentRelease skill texts become new pack files `agents/<agent-slug>.md` (added to `PACK_PATHS`, listed in
  CLAUDE.md's routing, served as MCP resources); `packSources` includes them, so a release marks the pack "behind" and
  outside assistants see Riverbend's wording after the next pack release. No persona changes in this slice.

### 6b. NOVATEK's forward-deployed engineer as a role (product owner ruling)
- New role `forward_deployed_engineer` (label "Forward deployed engineer"), engineer clearance, organisation NOVATEK,
  seeded as one person with a current `c-author`. Can see the floor evidence and propose agent releases; can never
  release (manager only). In JOB_HISTORY_ROLES (an engineer's work reads past jobs).
- Release history records who proposed each version and their role, so the handover over time (NOVATEK → plant
  engineers → steward-drafted) is visible as a count per quarter in the agent panel.
- AgentRelease is plant-owned: `scripts/context-pack.mjs` exports it with the pack as plain files.

### 7. Results page explainer
A new section: the six layers (specialised agents, skill files, connectors, business rules, the people who adapt them,
signals from the floor) and which WaterOS has; the loop drawn as the Riverbend backwash story; the three-stage handover
(NOVATEK's team → plant engineers → system-drafted changes, always human-released); Karp's tribal-knowledge framing
with sources; what the first slice proves and what comes next (decision desk, agents on the object, shift rhythm,
@agent routing, WhatsApp-first, build-from-what-you-did, visible track record as signal sources).

## What is left to the builder
Exact object field names; the grid step for the settings search; chip wording; the agents panel layout within the
existing style; the v1 skill text wording; whether Process Watch's other loops (dosing, chlorine) get settings now
(default: no). Tests pin the agent count at 22 (`test/agents.test.mjs:11`, `test/rca.test.mjs:94`,
`test/recommend.test.mjs:79`); adding Agent Steward updates them to 23.

## Critical files
- New: `src/agent-release.mjs` (registry, seed, `paramOf`, `replayCases`, settings search), tests
  `test/agent-release.test.mjs`.
- Changed: `src/generate.mjs` (seeded backwash proposal history, the NOVATEK FDE person and role, v1 release),
  `src/agents.mjs` (Process Watch alert/proposal split, settings; Agent Steward spec and logic; AgentRun releaseId),
  `src/actions.mjs`
  (`propose_agent_release`, `release_agent_release`, LearnedEval snapshot + reasonCode, positive-case snapshot on
  approve), `src/harness.mjs` (human-only-releases text), `src/context-pack.mjs` (skill text from releases),
  `src/evals.mjs` (replay count instead of count only), `src/server.mjs` (agent detail payload), `web/app.js` (reject
  chips, "What the floor is telling us", release in Approvals), `src/kg/tools.mjs` (AgentRelease readable to
  engineers; not in OPEN_TYPES for outside non-job roles by default).
- Reuse: ContextPack lifecycle (`src/actions.mjs:1514-1537`), Procedure Steward suggestion pattern
  (`src/agents.mjs:708-739`), `resolve()` feedback/LearnedEval (`src/actions.mjs:1446-1456`), `breakthroughRisk`
  (`src/functions.mjs:45`), `record_suggestion`, `nextId`, `create`, `trackChanges`.

## Verification
- Unit: registry bounds refuse out-of-range values; v1 seed reproduces today's Process Watch output exactly; replay
  passes/fails as specified; steward drafts only on the threshold, never touches its own tests, caps at one open
  suggestion; propose needs c-author; release human-only at manager with hash; rollback works; hard constraints absent
  from the registry.
- Story test: scripted Riverbend run reproduces the backwash story end to end (rejections with reasons → steward
  suggestion → propose → release → v2 behaviour → override rate per version), all as KG objects and audit rows.
- Clearance: evidence shows roles only; outside non-job roles can't read AgentRelease; the pack serves released text.
- Full suite green; fresh reviewer until PASS; ledger entry; results page section published to the same URL.
- Optional live check (one Claude call at most, for the wording polish) against a local server.
