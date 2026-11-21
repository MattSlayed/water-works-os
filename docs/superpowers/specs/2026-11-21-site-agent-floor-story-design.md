# Design: the Site Agent as the plant's front door (one floor story, end to end)

Status: approved by the product owner, 2026-11-21. Branch `feat/site-agent-floor-story`.
Research behind it (scratchpad, 2026-11-21): orchestration patterns (`orchestration/synthesis.md`), model choice
(`orchestration/models.md`, fact-checked) and A2A (`orchestration/a2a.md`, fact-checked).

## Intent and the why

The product owner wants the **Site Agent** to be the agent people bring things to. In their words, it is "the main agent
that manages and delegates to the other agents in the console". It should be "capable of multi modal ingestion so it
would be able to absorb tribal knowledge, and operational context across multiple floors and hierarchies", and answer
from that context. It also runs brainstorms on boards, which they called "a powerful addition" and "a handy tool".

They picked this approach because "it provides us the best expansion into multi sites and Enterprise Knowledge". It is
one floor story built thin through every layer, the same shape as the adaptive-fleet slice. Plants should then be able
to generate their own learnings and training from the result, in the spirit of Augmentir's Connected Worker.

This continues Palantir's "tribal knowledge beats common knowledge" theme from the adaptive-fleet design: the plant's
own know-how, captured from the floor, owned by the plant, readable only through role-gated tools.

What exists today:
- **The Site Agent** (`src/site-agent.mjs`) is a Claude tool loop with up to 8 turns. It has read-only KG tools plus
  `show_on_map` and `put_on_board`, and falls back to a deterministic brief. It sits outside the 23-agent runtime: it
  has no AgentSpec, AgentRun, trust level, evals or release, and leaves only Answer (ANS) records.
- **"Ask"** (`src/agents.mjs:36`) covers the same ground, has no tools, and no UI calls it.
- **The specialists** are deterministic and run through `runtime.run(name, {actingUser, scope, mission, chain, trigger})`.
  They chain to each other through hard-coded lists, at most 6 levels deep.
- **Multimodal input is not wired:**
  - `visionFields` (`src/digest.mjs:151`) has no caller;
  - Chat Intake stores message media but never reads it;
  - there is no audio path.
- **Hierarchy:**
  - The KG has one site (`SITE-RB`), zones, positions and assets, and people with roles, clearance and a `supervisorId`.
  - An `Organisation` type already exists (`generate.mjs:649`): `ORG-OWNER`, the works' owner, and `ORG-NOVATEK`. It is
    open to all roles and already scopes corrections (`correctionsFor`). Nothing yet links a site to its organisation.
  - Supervisors are assigned by shift, not by zone. There is no department and no `reportsTo` chain.
- **Lessons:**
  - Much of the lesson already exists. A KnowledgeNote already carries `procedureId` and `step`.
  - `verify_knowledge_note` sets the reach (asset, family or site) and tells people with open work in scope.
  - `jobBrief` shows verified step notes as watch-outs on every asset in reach.
- **Boards:** a board turn reads as nobody at the board's level (`src/board-agent.mjs`, ruling 2).

## The floor story the slice must reproduce

1. **Capture.** A millwright at HLP-B (a high-lift pump) sends the Site Agent a 40-second voice note and a photo of the
   coupling. Their message: "soft foot again on B, shimmed the drive end 0.2 mm, check the base bolts after a start".
2. **Perception.** The note is transcribed. The photo is read for the asset tag, what is shown, and any gauge value.
3. **Candidate knowledge.** The result becomes a candidate KnowledgeNote about HLP-B. It carries its provenance: the
   media, the transcript, the perception model, and the contributor by role.
4. **Delegation.** The Site Agent hands the case to Root Cause, scoped to HLP-B, running as the millwright. It answers
   with cites to the transcript, the photo, the Root Cause run and past jobs. It also offers a brainstorm.
5. **Brainstorm.** On a board, "@agent brainstorm how to stop HLP-B soft foot coming back" puts up to four idea cards on
   the canvas. Each card is cited and comes from read-only specialist runs plus KG search. A separate list shows ideas
   the plant already tried and dropped, taken from closed boards.
6. **Verification.** A reliability engineer verifies the note through the existing verify flow.
7. **Lesson.** The verified note becomes a **lesson** on the matching procedure step. The next person who reaches that
   step on any HLP pump is offered the lesson, and the millwright who shared it is credited.
8. **Rollup.** A supervisor looking at Z07 (the high-lift zone) sees "Z07 today": the topics captured and the cases
   raised there, by asset. For example, "HLP-B: soft foot recurring, 1 capture, 1 verified". It is rolled up to what
   their clearance allows and never names who asked or captured. The works manager sees the same across the site.
9. **Dream.** That night the plant dream sees the two other soft-foot captures on HLP pumps from earlier in the week. It
   proposes merging them into the verified note, crediting all three contributors. It flags a note on HLP-C that gives a
   different shim location, and suggests a Procedure Steward change to the HLP alignment step. The reliability engineer
   reviews the DreamReport at start of shift.
10. **Record.** Every step is a KG object with an audit row. The question appears in the console as a run tree: the Site
   Agent at the top, the specialist runs beneath it.

## Goals, non-goals, anti-goals

Goals (this slice):
1. The Site Agent joins the fleet as an AgentSpec with a trust level, evals and a release. "Ask" is folded into it.
2. It delegates to specialists that only read or draft, always running as the person asking. It reports their results
   back as cited evidence, and the console shows the delegation as a tree.
3. Voice notes, photos and PDFs sent to it become candidate knowledge that an engineer verifies.
4. It answers from KG search plus a clearance-filtered embedding index over KG objects, transcripts and notes.
5. "@agent brainstorm" on a board produces cited idea cards.
6. A verified note about a procedure step becomes a lesson offered at that step, crediting the contributor.
7. Context rolls up by place (site, zone, asset) and by role (operator, supervisor, manager). Multi-site is modelled in
   the KG (an organisation above sites) but not federated.
8. Run records are A2A-shaped, so adding A2A endpoints later is mechanical.
9. The live harness gains tests for each step, including a hard-gate leak test.
10. A nightly plant dream works in three tiers:
    - it writes derived knowledge directly: rollups, the index, similarity links, clusters and counts;
    - it merges duplicate candidate notes automatically;
    - it proposes changes to verified knowledge, procedures and agents for an engineer to review.
    Categories can earn bounded autonomy through the existing harness. Contradictions always stay with a person.

Non-goals (later projects):
- Delegating to specialists that write, and plan-then-approve flows.
- A2A endpoints and federation between site instances.
- A second running site.
- Proficiency scoring of people. The product owner must first rule on who sees a person's progress.
- Live voice conversation.
- Offline capture on devices.
- Moving the hard-coded chains under the Site Agent.

Anti-goals (a failure even if it works):
- **Widened permissions.** The Site Agent, or a delegated run, lets a person see or do more than they could themselves
  (the confused deputy).
- **Invented knowledge.** Unverified perception output reaches anyone as fact, or a lesson is made from an unverified
  note.
- **Leaks through search.** The embedding index returns, ranks or counts anything above the viewer's clearance.
- **Monitoring.** People feel watched: capture is framed as credit, and nothing scores a person.
- **Runaway cost.** Paid calls run without a meter and a cap.

## Constraints
- **Agents and the knowledge graph:**
  - Hard constraints are never removable, and plant or control changes stay human-approved proposals.
  - The KG is the source of truth, and agent outputs are written back as KG objects.
- **Clearance:**
  - Clearance is never widened.
  - The R2 past-job rule holds for outside viewers.
  - Names go to models only as labels.
- **UI:** the 7-item menu stays, with no side tabs. Removals offer Archive (the default) and Delete.
- **Process:**
  - Zero dependencies: Gemini and embeddings are reached over `fetch`, with no SDK.
  - Build test-first, with a fresh reviewer until PASS.
- **Paid AI:**
  - Every paid call is metered against the product owner's budget.
  - Claude is used for reasoning, Gemini for perception.
  - Inference is cross-border and disclosed under POPIA s72.

## Approaches considered
- **A. Front door first.** Delegation, brainstorm and a run tree only.
  - For: smallest, and the orchestrator is visible fast.
  - Against: no tribal-knowledge capture.
- **B. Knowledge first.** Perception, embeddings and hierarchy only.
  - For: captures knowledge soonest.
  - Against: no delegation and no brainstorm.
- **C. One floor story, end to end (picked by the product owner).** Every layer built thin, proven on one real shift
  moment. It has the most moving parts, and it best opens the way to multi-site and enterprise knowledge.

## The design

### 1. The Site Agent joins the fleet
- **The spec:** add a "Site Agent" AgentSpec with purpose, tools, trust level (assisted), owner (reliability engineer)
  and release. "Ask" is removed from `AGENT_SPECS`. Its eval cases move to the Site Agent. The agent count stays 23 and
  the tests that pin it are updated.
- **Recording questions:** each question to the Site Agent creates an AgentRun (trigger `ask`, acting user = the asker)
  that links to its Answer. Existing Answer storage and clearance levelling stay as they are.
- **Release:** the Site Agent's operating text becomes its AgentRelease skill, so the adaptive-fleet loop applies to it
  later. The Process Watch pattern is reused.

### 2. Delegation (agents-as-tools)
- **The `delegate` tool:** a new tool in the Site Agent loop, `delegate({agent, scope, why})`, backed by
  `runtime.run(agent, {actingUser: asker, scope, chain: false, trigger: {kind: "orchestrator", from: <site-agent run id>}})`.
- **Capability card:** each AgentSpec gains `delegable`, `scopeKeys` and `whenToUse`. Studio-built agents are never
  offered, because they run as their builder.
- **Preview mode (my call):** a delegated run executes in preview, reusing the runtime's shadow path.
  - Its actions are never applied. What it would have drafted, proposed or written comes back as would-be outputs on
    its AgentRun only, so no drafts or proposals pile up in the KG.
  - The run still reads only through the acting user's view, and checkWrite and the hard constraints still grade each
    would-be action.
  - This makes any delegable specialist safe to consult, not only the few with read- or draft-only tools: Root Cause,
    Technician Copilot, Parts Readiness, Scheduler, Tag Matcher and others.
  - Acting on a would-be output stays a person's action: they run the agent themselves, or approve.
- **On a board (my call, following ruling 2):** delegated runs act as a board-level principal (`BOARD:<id>`, clearance =
  the board's minClearance, no personal audience grants). They never act as the person who typed "@agent", so idea
  cards on a shared board never carry what only that person could see. The runtime and actions accept this principal
  in preview only.
- **Routing:** when the question carries a KG id (an alert, asset or work order), code routes it to a specialist
  without asking Claude. Claude chooses only for free text, and only from the filtered shortlist.
- **Limits:** at most 4 delegations per question, plus the existing turn cap.
  - A refusal or constraint hit ends that step. The Site Agent reports it and never re-routes around it.
  - A specialist's outputs come back as references (run id, output ids). The Site Agent reads them through the asker's
    own view, so a child run's audience narrows what the answer can say.
- **Run tree:** the Run log and the Console's agent activity show runs indented under their `trigger.from` parent. This
  adds no tab.

### 3. Capture: multimodal intake into candidate knowledge
- **Entry points:**
  - the Site Agent ask box takes attachments (voice, photo, PDF);
  - Chat Intake media goes through the same pipeline.
  - Media is stored with a content hash. Locally that is a folder; on Cloud Run, a bucket in africa-south1.
- **Perception:** a new `src/perception.mjs` calls Gemini over REST, with no SDK.
  - Inputs: audio up to the model's limit, images and PDF.
  - Output: strict JSON `{transcript, language, assetTags, observations, readings:[{what, value, unit}], uncertain:[...]}`.
  - Local runs use an API key from `.env`. Cloud Run uses the metadata-server token.
  - If Gemini is off, images and PDFs fall back to Claude vision, and audio is stored with "needs a transcript".
  - Fields Gemini is unsure of are marked uncertain, never filled in.
- **Candidate knowledge:** perception output becomes a candidate KnowledgeNote. It is unverified, has its asset scope
  resolved from the tags, and carries provenance: media ids, transcript, model, contributor role, and the plant time it
  was captured. It is visible to people who can see the asset and is marked "unverified".
- **Verification:** the existing engineer flow verifies, edits or rejects the note. Unverified notes are never used as
  fact by the Site Agent's answers or by lessons, and never reach outside viewers (the existing R2 and candidate rules).

### 4. Context: retrieval with clearance and hierarchy
- **The index:** one record per KG object or document chunk:
  `{id, vector, model, srcHash, siteId, zoneId, positionId, minClearance, audience, reach, verified}`. The access
  fields are copied from the KG object and are never inferred from the text.
- **Search:** filter by the viewer's view first, then compute similarity over what remains. A brute-force dot product
  in memory is enough at Riverbend's scale and needs no dependency.
  - Scores and counts are computed after filtering.
  - Vectors never leave the server.
  - The index is re-embedded when `srcHash` changes. A change of clearance or audience updates only the filter fields.
- **The tool:** the KG `search` tool gains semantic recall alongside lexical matching. The embedding provider sits
  behind a small interface, so EmbeddingGemma 2 (self-hosted) and gemini-embedding-2 (API) can be swapped (see the open
  decisions).
- **Hierarchy:**
  - link `SITE-RB` to its organisation, `ORG-OWNER` (the works' owner, my call): an owner holds several sites, which is
    the boundary for later cross-site knowledge. Zones and positions stay as they are;
  - each **rollup** (for example "Z07 today" or "Riverbend today") is its own KG object. It is built only from inputs
    the target level may see, takes the highest clearance among its inputs, and is embedded like any other object.

### 5. Brainstorm on a board
- **The command:** "@agent brainstorm <topic>" in a board comment, using the existing `AT_AGENT` hook and
  `boardAgent.ask`.
- **What it does:**
  - delegates read-only to 2–4 specialists chosen by capability card;
  - searches the KG and the embedding index;
  - reads board memory for ideas already tried and dropped.
- **What it produces:** at most 4 idea cards through `put_on_board`. Each card is cited, and each says what it would take
  and who would approve it. A separate "already tried" list sits beside them.
- **Limits:** ideas are cards, not proposals; turning one into work is a person's action. The existing 30-asks-a-day cap
  applies.

### 6. Lessons from verified knowledge (an extension, not a new gate; my call)
- **What a lesson is:** a verified KnowledgeNote with `procedureId` and `step`. There is no new flag or gate. Today's
  verified step notes keep showing exactly as they do now.
- **Capture:** links the transcript to its procedure step when perception or the person names it.
- **Offering it:**
  - The work order brief already shows the lesson.
  - This slice adds it to the Technician Copilot and the step view, for the next person on that step, across every
    asset the note reaches (the existing scope rules).
- **Editing:** a note's text is not changed in this slice. The existing verify sets reach, and edit and reject flows are
  out of scope.
- **Credit:** the contributor is credited by name to plant colleagues in the UI, which credits expertise. They appear
  by role in anything sent to a model.
- **Usage:** each time a lesson is shown, that fact is recorded on the lesson, never on the person.
- **Procedure Steward** may later fold lessons into a procedure version. That path already exists.

### 7. A2A-shaped run records (no endpoints)
- **AgentRun fields:** AgentRun gains `contextId` (shared by the Site Agent run and its children) and `state`, using the
  A2A names (`SUBMITTED`, `WORKING`, `COMPLETED`, `FAILED`, `REJECTED`, `INPUT_REQUIRED`), alongside today's status.
- **Artifacts:** outputs are shaped as artifacts `{data: {action, status, ref}, text, metadata.cites}`.
- **Proposals:** a proposal waiting for a person is `COMPLETED` with a pending-approval artifact, not `INPUT_REQUIRED`
  (the A2A brief, §3).

### 8. The plant dream (overnight consolidation, full for one site)
This follows the product owner's direction: add it to C, and make it more than thin. It is modelled on Anthropic's
Managed Agents "Dreams" (research preview, 2026). Dreams reviews a memory and recent sessions and writes a new,
reorganised memory. It merges duplicates, replaces stale or contradicted entries, and surfaces insights, and its input
is never modified. WaterOS keeps the spirit of that: **the dream is part of the knowledge graph.** It reads only from
the KG, and its report, links and proposals are KG objects with audit rows. But it **never changes verified knowledge
on its own.** That rule is approved by the product owner, 2026-11-21, with the tiers below. The reasons:
- a wrong merge or retirement can quietly remove a safety watch-out;
- a contradiction needs an engineer's judgment;
- "verified by an engineer" is what makes a note fit to be a lesson.

- **The agent:** a new scheduled agent, **Plant Dream**, runs at the end of each plant day. The fleet becomes 24 agents
  (my call), and the tests that pin the count are updated.
  - It is deterministic first, with Claude only for wording and for judging contradictions. Claude is metered and has a
    deterministic fallback.
  - It runs as SYSTEM at manager level. Everything it writes or proposes carries the clearance of what it touches, so a
    reader sees only what they may see.
- **Three tiers of action:**

  | Tier | What | How |
  |---|---|---|
  | **Writes directly** (derived, rebuildable, no change of meaning) | Rebuilds rollups; re-embeds the index; adds SIMILAR_TO links between notes; clusters duplicates; recurrence counts; "possibly stale" flags | Written with an audit row. All of it can be rebuilt from the KG, and none of it changes what a note says |
  | **Writes on candidates** (unverified notes only) | Merges duplicate candidate notes into one, crediting every contributor, with the originals kept and linked (MERGED_INTO) | Automatic and undoable through the existing reverse. A verified note is never touched |
  | **Proposes** (verified knowledge, procedures, agents) | Retires or changes a verified note; resolves a contradiction; suggests a procedure version or an agent release | Engineer review in the DreamReport, through the existing actions |

- **Earned autonomy:** the dream is an AgentSpec under the same harness as every agent. It starts **assisted**, and each
  accept, edit or dismiss is recorded per proposal category.
  - A category can be promoted to **bounded** (applies itself, with one-click undo) by the existing human promotion path.
  - The criteria are a high acceptance rate over enough cases and zero hard-constraint breaches, as `promotionGap` already
    defines.
  - "Retire a note superseded by a newer procedure version" is the likely first candidate.
  - **Contradictions always stay with a person.** That category is excluded from promotion.
- **What it reads:**
  - the day's candidate and verified notes, transcripts and media summaries;
  - Site Agent answers and runs;
  - board conclusions and archived ideas;
  - LearnedEval overrides;
  - procedure versions, and the readings around the assets the notes are about.
- **What it does** (each item's tier is given above):
  1. **Merge duplicates.**
     - Candidate notes about the same asset or step whose meaning is close (by embedding similarity, within scope) are
       merged automatically into one candidate that credits every contributor. The originals are linked and can be undone.
     - A candidate that duplicates a verified note is proposed as an addition to that note.
  2. **Flag contradictions.** Two notes that disagree on a value or a method go to an engineer, never resolved by the
     model alone. An example is a torque value, or "shim the drive end" against "shim the non-drive end". A note
     contradicted by later readings is flagged the same way.
  3. **Retire stale knowledge.** A note superseded by a newer procedure version, or by a newer verified note, is proposed
     for archiving.
  4. **Surface patterns.** It looks for:
     - the same fault recurring across assets of one family;
     - the same rejection reason recurring on an agent's proposals;
     - the same question asked repeatedly.
     These become Suggestions to the stewards who already own those changes: a Procedure Steward procedure version, an
     Agent Steward agent release, or a lesson the Site Agent's skill text should carry.
  5. **Refresh what the next shift reads.** It re-embeds whatever changed and rebuilds the zone and site rollups. Rollups
     are topics only, never people.
- **Its output:** one **DreamReport** per night, a KG object with its own audit row. It lists:
  - what it wrote directly and what it merged, each with an undo;
  - every proposal with its evidence (cites to notes, runs, readings).
  It is shown in Agents and in the Console's start-of-shift view, with no new tab.
  An engineer accepts, edits or dismisses each item. Accepting goes through the existing actions:
  - `verify_knowledge_note`;
  - archiving;
  - the stewards' propose and release flows.
- **Limits:**
  - At most 20 proposals a night, ranked by impact: contradictions first, then safety-related, then the rest. The count
    of anything left over is shown, never silently dropped.
  - A nightly spend cap.
  - People are never scored or compared: patterns are about assets, steps and agents.
- **Next slice:** cross-site patterns across the owner organisation's sites, once a second site exists.

### 8b. Through MCP: patterns for the user's own assistant (approved by the product owner, 2026-11-21)
Outside assistants already reach the KG through the role-gated MCP server (OAuth, persona binding, outside-viewer rules
and R2). The floor story's objects reach them the same way, with four additions:
- **Semantic search:** the existing `search` tool gains semantic recall (§4), so every connected assistant benefits with
  no change on its side.
- **A `patterns` tool:** `patterns({assetId?, family?, zoneId?, agent?, since?})` returns accepted patterns and
  recurrence clusters, each cited:
  - recurring faults on an asset family;
  - recurring rejection reasons on an agent's proposals;
  - recurring questions.
  Patterns are about assets, steps and agents, never people.
- **A `rollup` tool:** `rollup({level: "site"|"zone"|"asset", id})` returns the topics-only rollup at the caller's
  clearance.
- **A pack skill:** `skills/patterns.md` tells an assistant which tools answer pattern and "what keeps happening"
  questions. It must cite every fact and never name or compare people, and it must say that "other people's habits" are
  not available.
- **Outside access (my call, following the R2 past-job ruling):**
  - Patterns an engineer has accepted are shared like verified notes.
  - Unreviewed dream proposals and clusters are visible only to outside roles in `JOB_HISTORY_ROLES`.
  - A person's own habits are visible only to that person, through their own records, which the existing view rules
    already give.
- **Later, with the A2A work:** a `consult_specialist` tool that runs a specialist in preview for an outside assistant.

### 9. Live harness
- **Track E, orchestration:** about 20 golden questions, scored on four things:
  - the right specialist;
  - the right scope;
  - acting as the asker;
  - a synthesis that cites the child runs.
  Synthesis is graded only when the routing was right.
- **Track F, perception:**
  - synthetic artefacts in this slice: a voice note in South African English, a gauge photo, a handwritten job card,
    and a P&ID snippet;
  - scored on field accuracy, the rate of invented fields (a hard fail), cost and latency.
  - A real Riverbend bake-off comes when the plant supplies artefacts.
- **Retrieval leak test:** a hard gate. Zero hidden objects in results, scores or counts for lower roles, across every
  persona.
- **Track G, the dream:** a planted week of captures, scored on:
  - duplicates found;
  - contradictions flagged and never auto-resolved;
  - stale notes proposed for retirement;
  - patterns routed to the right steward;
  - zero changes to verified notes, procedures or agent releases outside the proposal tier (a hard gate), and every
    direct write in an allowed tier;
  - no person named in a pattern.
- **The UI track:** a Playwright test of the whole floor story.
- **Spend:** every paid call is metered, with the same per-round and total caps as today.

## What is left to the builder
- Exact field names.
- Where attachments go in the ask box UI, within the existing style.
- The perception JSON schema details.
- The shortlist size and the routing table for code routing.
- Rollup cadence (per shift, by default).
- The lesson wording and where it appears on the step view.
- How the run tree is indented.
- How synthetic test artefacts are made: a TTS voice note is fine for the slice, and a real recording comes later.

## Product owner rulings (2026-11-21)
1. **Rollups: topics only, never people.**
   - A rollup is an asset-level summary, for example "3 captures on HLP-B, soft foot recurring, 1 verified".
   - It never shows who asked or captured what, or the question text. Contributors are credited only on verified lessons.
   - Access is by clearance plus place. `reportsTo` is not added in this slice. Story step 8 reads this way.
2. **Capture: always, and the person can withdraw.**
   - Every attachment sent to the Site Agent, or through Chat Intake, becomes a candidate note, and the sender is told so
     when they send it.
   - They can withdraw it until it is verified. Withdrawing offers Archive (the default) or Delete, under the standing
     removal rule.
   - Every capture is metered.
3. **Perception region:** Gemini in Google's `eu` multi-region, under the existing s72 disclosure. The original media is
   stored in South Africa (africa-south1 on Cloud Run, a local folder otherwise). Only the processing crosses the border.
4. **Embeddings:** EmbeddingGemma 2, self-hosted. It is one small container in africa-south1 in production, and a local
   process in development. Vectors and the index stay in South Africa. The provider interface stays, so the model can be
   swapped later.

My calls (the product owner can overrule them):
- **Raw recordings:** only the contributor and the engineer verifying the note can play a raw recording. Everyone else
  reads the transcript. Voice is personal data.
- **Media lifecycle:**
  - Media of a verified note is kept as evidence for as long as the note exists.
  - Media of an unverified note expires after 90 days, through Archive.
  - A withdrawn note's media follows the person's choice of Archive or Delete.
- **Budget defaults (configurable):**
  - The live harness keeps its caps: $1 a round and $5 in total.
  - In the product, each person gets 30 Site Agent asks a day, the same limit as board asks.
  - Each capture is capped at one perception call. Spend is metered per site per month, with a stop when the cap is
    reached and a deterministic fallback.

Before shipping, not before planning:
- **Voice languages and note length:** the slice uses synthetic South African English.
- **Credit by name or by role:** this is one rendering switch. The code has been moving to roles.
- (Settled 2026-11-21: the plant dream joins this slice, full for one site. See §8.)
