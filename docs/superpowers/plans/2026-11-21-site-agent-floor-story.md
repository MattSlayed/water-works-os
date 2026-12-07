# Site Agent floor story Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Site Agent the plant's front door. It delegates to specialists in preview, captures multimodal tribal
knowledge as candidate notes, answers from clearance-filtered semantic search and topics-only rollups, brainstorms on
boards, turns verified step notes into lessons, and runs a nightly three-tier plant dream. The patterns and rollups it
produces are served to outside assistants through MCP.

**Architecture:**
- **Delegation:** the Site Agent becomes an AgentSpec whose Claude loop gains a `delegate` tool. The tool runs
  specialists through the existing runtime in a new per-run **preview** mode: checkWrite still grades every action,
  nothing is applied, and results come back on the AgentRun.
- **Perception and retrieval:**
  - Media bytes live outside the KG, keyed by hash.
  - Perception is a `fetch` call to Gemini that writes candidate KnowledgeNotes.
  - Embeddings come from an HTTP embedder (EmbeddingGemma 2), with a deterministic local fallback, into an in-memory
    index that is filtered through the viewer's view before any similarity is computed.
- **Plant Dream:** a scheduled agent that writes derived objects (tier 1), merges candidates (tier 2) and proposes the
  rest in a DreamReport (tier 3).

**Tech Stack:** Node 22, zero-dependency ESM (no new packages; Gemini and the embedder over `fetch`), `node:test`, vanilla
web modules, the existing live harness in `scripts/live/`.

**Spec:** `docs/superpowers/specs/2026-11-21-site-agent-floor-story-design.md` (approved 2026-11-21). Code maps for
implementers (git-ignored, in this worktree): `.superpowers/sdd/floor-story/code-map-{site-agent,runtime,knowledge,search,ui,org-and-ops}.md`.

## Global Constraints

- **Clearance:**
  - Never widen it. Nothing above a viewer's clearance reaches them by any path, except the explicit assignment grant.
  - Delegated runs act as the person asking. On a board they act as the board principal.
  - Names reach Claude and outside models only as labels (`forClaude` / `unnamer`). Rollups and patterns never name
    people or include question text.
  - R2 holds: outside MCP viewers whose role is not in `JOB_HISTORY_ROLES` get no past-job data and no candidate notes.
- **Human approval:**
  - Hard constraints (`HARD_CONSTRAINTS`, src/harness.mjs:7) are never removable.
  - Plant and control changes stay proposals a person approves.
  - The dream never changes a verified note, a procedure or an agent release outside the proposal tier.
- **Knowledge graph:**
  - The KG is the source of truth: every new object is a KG object with an audit row.
  - Vectors and media bytes are never KG objects, never streamed over SSE, never in the state file, and never returned to
    clients.
- **UI:** the 7-item menu (`SECTIONS`, web/app.js:1678) is unchanged: no new top-level view, no side tabs. Removals offer
  Archive (the default) and Delete.
- **Dependencies:**
  - Zero new ones. `fetch` for Gemini and the embedder.
  - Run the suite with `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `WWOS_LLM`, `WWOS_LLM_PROVIDER`, `WWOS_GEMINI_API_KEY`,
    `WWOS_GEMINI_PROVIDER` and `WWOS_EMBED_URL` unset.
- **Paid calls:**
  - Every paid call is metered. Live harness caps: $1 a round, $5 in total.
  - Product defaults: 30 Site Agent asks per person per day, one perception call per capture, and a monthly spend cap per
    site with a deterministic fallback.
- **Perception and storage:**
  - Perception runs on Gemini in the `eu` multi-region (Vertex) or through the Gemini API (development).
  - Media is stored in South Africa: `WWOS_MEDIA_DIR`, default `./media` at the repo root, git-ignored and outside
    `data/`.
- **Embeddings:** EmbeddingGemma 2, self-hosted (`WWOS_EMBED_URL`). Without it, the deterministic `hashEmbed` fallback is
  used.
- **Process:**
  - Test-first. Commit with explicit paths; messages end with
    `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  - Never `git add -A`, never stash, never touch `deploy/gcp/front-door.env` or `.env`.
- **Agent count:** stays at 23 until Task 10. Task 10 makes it 24 (Site Agent replaces Ask; Plant Dream is new).

## Review Focus

1. **An attachments-only ask** (no text) must be accepted and answered, not refused with 400. Owner: Task 5.
2. **A media-only chat message** (empty text) must not be dropped as off-topic. It is captured. Owner: Task 5.
3. **Withdraw and unmerge after a server restart** must still work: undo is data-driven, not the in-memory `reverts` map.
   Owner: Tasks 5 and 10.
4. **A note's clearance raised after indexing** must disappear from semantic results for lower viewers at once, with
   ranks and counts unchanged. Owner: Task 6.
5. **Gemini or the embedder down, or the budget spent:** a capture is still stored as "needs transcript", the ask is
   still answered deterministically, and search falls back to lexical. Owners: Tasks 4–6.

---

### Task 1: Preview runs, the board principal, capability cards and A2A-shaped run records

**Files:**
- Modify: `src/agents.mjs`
  - `run()` :1017-1055 takes `preview` and `contextId`;
  - `makeCtx` `act` :975-985 passes `preview` to `invoke`;
  - AGENT_SPECS :23-50 gains capability fields.
- Modify: `src/actions.mjs`, `invoke` :1398-1458: a preview branch that grades then returns a would-be result.
- Modify: `src/ontology.mjs`, `view` :146-151: an id starting `BOARD:` is treated as no id for audience checks.
- Modify: `src/board-agent.mjs`: export `boardPrincipal`.
- Test: `test/floor-preview.test.mjs`

**Interfaces:**
- Produces:
  - `runtime.run(name, {actingUser, scope, mission, chain, trigger, preview: true, contextId})`. In preview it returns an
    AgentRun whose `outputs[]` entries are `{action, status: "would", wouldBe: {params, level, caps}, ref: null}`. It
    writes no objects except the AgentRun.
  - AgentRun gains `contextId` (default: its own id) and `state` ∈
    `SUBMITTED|WORKING|COMPLETED|FAILED|REJECTED|INPUT_REQUIRED`, mapped from status:
    - completed → COMPLETED;
    - failed → FAILED;
    - skipped or refused-only → REJECTED.
  - AgentRun gains `artifacts[]`: `{data: {action, status, ref}, text, metadata: {cites}}`, derived from outputs and
    sources.
  - AGENT_SPECS entries may carry `delegable: true`, `scopeKeys: ["assetId"|"alertId"|"workOrderId"|"targetId"|...]` and
    `whenToUse: string`.
  - `boardPrincipal(board) -> {id: "BOARD:<boardId>", kind: "board", clearance: board.minClearance, role: "board"}`,
    exported from `src/board-agent.mjs`.

- [ ] **Step 1: Write failing tests** in `test/floor-preview.test.mjs`:
  - `preview Root Cause on HLP-B writes no Draft and no applied Decision`:
    - `const before = sys.ont.list("Draft").length`;
    - run `"Root Cause"` with `{actingUser: P-028 viewer, scope: {targetId: hlpB.id}, chain: false, preview: true}`;
    - assert `sys.ont.list("Draft").length === before`;
    - assert `r.outputs.every(o => o.status === "would")`;
    - assert no Decision has `runId === r.id`.
  - `preview still grades hard constraints`: a preview run that would breach `chlorine-propose` lists the hit in
    `r.constraintHits` and shows the would-be at level `propose`.
  - `preview writes no ShadowAction even for a shadow-mode agent`.
  - `AgentRun carries contextId and an A2A state`: a normal run has `contextId === r.id` and `state === "COMPLETED"`; a
    run with `contextId: "CTX-x"` keeps it.
  - `a BOARD principal at manager clearance sees no audience-bound object`: pick an object with `audience: ["P-028"]`;
    assert `ont.view({id: "BOARD:B1", clearance: "manager"}).get(id) === undefined` while
    `ont.view({id: "P-001", clearance: "manager"}).get(id)` is defined.
  - `capability cards`: `AGENT_SPECS.filter(s => s.delegable).map(s => s.name)` includes "Root Cause", "Technician
    Copilot", "Parts Readiness", "Scheduler" and "Tag Matcher", and every delegable spec has non-empty `scopeKeys` and
    `whenToUse`.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test test/floor-preview.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement the preview branch in `invoke`.**
  - When `ctx.preview`, run `checkWrite` (the shadow branch today returns before it; the preview branch must not), and
    record hits through the existing `constraintHits` path.
  - Return `{status: "would", wouldBe: {params, level, caps}}` without calling `apply`, creating a Proposal or writing a
    ShadowAction. Write the audit row with `outcome: "previewed"`.
  - `run()` passes `preview` through `makeCtx`. Chain is forced off in preview.
- [ ] **Step 4: Implement `contextId`, `state` and `artifacts` on AgentRun, the `BOARD:` rule in `view`, and the
  capability fields.**
  - Capability fields go on: Root Cause (`targetId`/`alertId`), Technician Copilot (`assetId`), Parts Readiness
    (`workOrderId`), Scheduler (`workOrderId`), Tag Matcher (`targetId`), Asset Watch (`assetId`), Process Watch (none),
    Permit Guard (none).
  - `whenToUse` is one sentence each.
- [ ] **Step 5: Run the new tests and the full suite** (LLM and Gemini env unset). Expected: all PASS.
- [ ] **Step 6: Commit** `src/agents.mjs src/actions.mjs src/ontology.mjs src/board-agent.mjs test/floor-preview.test.mjs`
  with message `feat(runtime): preview runs, a board principal, capability cards and A2A-shaped run records`.

### Task 2: The Site Agent joins the fleet (replaces Ask)

**Files:**
- Modify: `src/agents.mjs`:
  - rename the "Ask" spec :36 and the LOGIC `Ask` :690-707 to "Site Agent", keeping the deterministic body as its logic
    and fallback;
  - set `delegable: false`;
  - add `runtime.open(name, opts) -> AgentRun` and `runtime.close(run, {status, outputs, answerId}) -> AgentRun`, using the
    same `n` counter.
- Modify: `src/harness.mjs` / `src/generate.mjs:565`: the Site Agent's AgentSpec `mode: "assisted"`.
  `test/harness.test.mjs:16` gets an explicit exemption list `["Site Agent", "Plant Dream"]`.
- Modify: `src/evals.mjs:122-127`: `EVALS["Site Agent"]`, the four Ask cases moved.
- Create: `src/site-agent-release.mjs`:
  - `SITE_AGENT_SKILL` (Markdown: purpose, delegation rules, cite rules, never names people, never writes control);
  - `ensureSiteAgentRelease(ont, nowIso)` upserts `AGR-site-agent-v1`;
  - `migrateAskSpec(ont)` removes a leftover `AGS-ask` object from resumed state.
  - Do not add the Site Agent to `SETTINGS` (agent-release.mjs consumers assume Process Watch params).
- Modify: `src/system.mjs` :26: call `ensureSiteAgentRelease` and `migrateAskSpec` after `ensureReleases`.
- Modify: `src/server.mjs` `POST /api/plant/ask` :824-828: open an AgentRun (trigger `{kind: "ask"}`, acting user = viewer),
  pass `runId` into `siteAgent.ask`, and close it with `answerId`. The response gains `runId`.
  - Enforce `SITE_AGENT_DAILY = 30` asks per person per plant day, counted like `ASK_LIMIT` in board-agent.mjs. Over the
    cap, return 429 with `CAP_REFUSAL`-style text.
- Modify the tests that pin "Ask":
  - agents.test.mjs:13;
  - server.test.mjs:96,103;
  - review-fixes-2.test.mjs:109;
  - workforce.test.mjs:148;
  - phase-h-packs.test.mjs:95,110;
  - agent-release.test.mjs:32,40,313,328, if the release count changes (it does: 2 releases).
- Test: `test/floor-site-agent.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`contextId`, `state`).
- Produces:
  - `runtime.open(name, {actingUser, trigger, mission, contextId}) -> AgentRun` (status `running`, state `WORKING`);
  - `runtime.close(run, {status, outputs, answerId}) -> AgentRun`;
  - `siteAgent.ask({..., runId})` (`runId` threads into delegation in Task 3);
  - the `/api/plant/ask` response includes `runId`.

- [ ] **Step 1: Write failing tests** in `test/floor-site-agent.test.mjs`:
  - `the fleet has a Site Agent and no Ask`: `AGENT_SPECS.some(s => s.name === "Site Agent")` and no "Ask", with length
    still 23.
  - `the Site Agent is assisted`: `specFor(sys.ont, "Site Agent").mode === "assisted"`.
  - `an ask opens and closes an AgentRun linked to its Answer`:
    - via HTTP with a fake client, `POST /api/plant/ask` as P-028;
    - assert `res.runId` matches `/^RUN-/`;
    - `GET /api/runs/<runId>` has `agent === "Site Agent"`, `trigger.kind === "ask"`, `actingUserId === "P-028"`,
      `answerId === res.answerId` and `state === "COMPLETED"`.
  - `runtime.open never collides with run ids`: interleave `open` and `run`, and assert all ids are unique.
  - `AGR-site-agent-v1 is released and resumed state drops AGS-ask`: save state containing an `AGS-ask` object, reload
    it, and assert `get("AGS-ask")` is undefined and `get("AGR-site-agent-v1").state === "released"`.
  - `GET /api/evals/Site%20Agent returns 4 cases, all passing`.
  - `the 31st ask in a plant day is refused with 429`.
- [ ] **Step 2: Run them and see them fail.** Run: `node --test test/floor-site-agent.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement the rename, the assisted mode, the moved evals, `runtime.open`/`close`, the release module,
  the migration and the ask route.** Update the pinned tests.
- [ ] **Step 4: Run the full suite.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(site-agent): the Site Agent joins the fleet, replaces Ask, records each ask as a run`.

### Task 3: Delegation, code routing and the run tree

**Files:**
- Modify: `src/site-agent.mjs`:
  - `createSiteAgent({ont, tel, tools, client, runtime})` :112;
  - in `claudeBrief` :123-174, add the `delegate` tool;
  - add `routeByIds(ont, view, question) -> {agent, scope}[]` for code routing;
  - before the Claude loop, run code-routed delegations;
  - feed child results back as tool results.
- Modify: `src/server.mjs` :185 (pass `runtime`) and `/api/console` runs payload :269 (add `trigger`, `contextId`).
- Create: `web/runs.js` (pure): `runTree(runs) -> [{run, depth}]` and `runTreeHtml(tree, esc)`.
- Modify: `web/app.js`:
  - Console "Agent activity" :337 renders `runTreeHtml`;
  - Run log `views.run` :1191 gains a "Delegated runs" list (children by `trigger.from === id`);
  - Agents "Recent runs" :1124 indents children.
- Test: `test/floor-delegate.test.mjs`, and add cases to `test/web.test.mjs`.

**Interfaces:**
- Consumes:
  - `runtime.run(..., {preview: true, contextId})` (Task 1);
  - `runId` from Task 2;
  - delegable specs (Task 1).
- Produces:
  - tool `delegate({agent: string, scope: object, why: string})`. The result to Claude is
    `{runId, agent, state, outputs: [{action, status, wouldBe?}], reasoning: string[], cites: string[], refused?: string}`,
    built from the child run read through `ont.view(viewer)` and scrubbed with the same `scrub` as other tools.
  - Children carry `trigger: {kind: "orchestrator", from: <site-agent runId>}` and `contextId` equal to the parent's.
  - `MAX_DELEGATIONS = 4` per ask (exported).

- [ ] **Step 1: Write failing tests** in `test/floor-delegate.test.mjs`:
  - `a question naming HLP-B is routed to Root Cause by code, with no Claude call`:
    - fake client that throws if called before the routed delegation;
    - ask "why is HLP-B vibrating?" with `record: true`;
    - assert a child run exists with `agent === "Root Cause"`, `trigger.from === parent runId`, `actingUserId === asker`
      and no Draft created.
  - `Claude can delegate by tool`: a scripted fake returns `tool_use delegate {agent: "Parts Readiness", scope:
    {workOrderId}}`; assert the child exists and the tool_result content includes its `runId`.
  - `a non-delegable or studio agent is refused`: delegate `{agent: "Shift Handover"}` returns `refused`, and no run.
  - `at most 4 delegations`: a fifth `delegate` call returns `refused: "delegation limit"`.
  - `a refusal is reported, not re-routed`: a child that refuses (scope on a Z06 asset for an operator) returns
    `state: "REJECTED"`, and the next Claude turn receives `refused` with no automatic second delegation.
  - `a child's audience narrows the answer`: a child that read an audience-bound object yields an Answer whose `audience`
    includes that narrowing (`audienceOf`).
  - web: `runTree nests children under their parent by trigger.from` (pure import), and `the console payload carries
    trigger.from`.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement** `routeByIds`, using KG ids found by `citeIds`-style matching plus tag tokens:
  - Alert → Root Cause `{alertId}`;
  - Asset → Root Cause `{targetId}` and Technician Copilot `{assetId}`;
  - WorkOrder → Parts Readiness and Scheduler `{workOrderId}`.

  Then the `delegate` tool, the limits, refusal reporting, server wiring and the web tree.
- [ ] **Step 4: Run the full suite.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(site-agent): delegate to specialists in preview, route by id, show the run tree`.

### Task 4: Media store, upload route and perception

**Files:**
- Create: `src/media.mjs`:
  - `createMediaStore({dir = process.env.WWOS_MEDIA_DIR || "media"})` -> `{put({contentType, contentBase64, name}) ->
    {sha, size}, read(sha) -> Buffer|null, remove(sha), dir}`. Files are named by sha256 and written atomically.
  - `MEDIA_TYPES = ["audio/wav", "audio/mpeg", "audio/ogg", "audio/webm", "audio/mp4", "image/jpeg", "image/png",
    "application/pdf"]`. `MAX_MEDIA_BYTES = 25e6`.
- Create: `src/perception.mjs`:
  - `geminiProvider(env) -> "apikey"|"vertex"|null` (`WWOS_GEMINI_API_KEY`, or `WWOS_GEMINI_PROVIDER=vertex` with
    `WWOS_VERTEX_PROJECT`; location `WWOS_GEMINI_LOCATION`, default `"eu"`);
  - `geminiModel(env)`, default `"gemini-4-hydrogen"`, overridable by `WWOS_GEMINI_MODEL`;
  - `perceive({contentType, contentBase64}, {env, fetch = globalThis.fetch, meter = null}) -> {transcript, language,
    assetTags[], observations[], readings: [{what, value, unit}], uncertain[], model} | null`;
  - `PERCEPTION_SCHEMA` (the strict JSON shape above);
  - Claude fallback for image or PDF when Gemini is off: `askClaude({system, content})` with the same schema. Audio with
    no provider returns `null`.
- Modify: `src/server.mjs`:
  - `body(req, max = 1e6)`, a per-call cap, assembled as a Buffer to avoid split multibyte characters;
  - `POST /api/media {contentType, contentBase64, name}` with cap `34e6`, returning the Media object (no bytes);
  - `GET /api/media/:id/raw`, allowed only to the contributor and an engineer-or-above who can see the note it belongs
    to; everyone else gets 404.
- Modify: `.gitignore` (`/media/`).
- Create: `src/spend.mjs`, the product's spend meter:
  - `createSpend({ont, capUsd = Number(process.env.WWOS_MONTHLY_CAP_USD || 20)})` -> `{allow(kind) -> boolean,
    record({kind: "claude"|"gemini"|"embed", usd, at}), month() -> {usd, cap}}`;
  - stored as one KG object per month, `SPD-<YYYY-MM>` (minClearance manager), holding totals only (no prompts or ids);
  - the Site Agent client, `perceive` and Plant Dream's Claude wording all check `allow` first, and fall back
    deterministically when it returns false.
- Modify: `scripts/live/meter.mjs`: `geminiCostOf(usage, model)` and `createGeminiMeter({...})`, using the same spend file
  and caps. Hydrogen is $1.50 in / $7.50 out per MTok; confirm audio input pricing against
  https://aistudio.google.com/docs/pricing and record it in the report.
- Test: `test/floor-perception.test.mjs`

**Interfaces:**
- Produces:
  - KG type **`Media`**: `{id: "MED-nnnnn", type: "Media", sha, contentType, size, name, contributorId, at, assetId?,
    minClearance, noteId?, state: "live"|"archived"}`. It has no bytes and no URL.
  - `perceive(...)` as above, with an injectable `fetch` for tests.
  - The `/api/media` and `/api/media/:id/raw` routes.

- [ ] **Step 1: Write failing tests** in `test/floor-perception.test.mjs`:
  - `put/read round-trips by sha and refuses an unknown type or an over-size file`.
  - `perceive builds the Gemini API request and parses strict JSON`:
    - fake `fetch` captures the URL and body;
    - assert the URL contains `:generateContent`, the body carries `inlineData.mimeType === "audio/wav"`, and the
      generation config requests JSON;
    - return a canned candidate and assert the parsed `{transcript, assetTags: ["HLP-B"]}`.
  - `perceive marks unsure fields uncertain and never invents`: a canned response without readings gives
    `readings: []`.
  - `no provider: audio returns null, an image falls back to Claude` (inject a fake Claude via the existing test hook).
  - `vertex mode uses the eu location`: the URL contains `/locations/eu/`.
  - `the upload route accepts a 5 MB base64 photo and returns a Media object without bytes`.
  - `the raw route serves the contributor and a verifying engineer, and 404s an operator`.
  - `the Gemini meter refuses at the cap before calling fetch`.
  - `the product spend meter stops paid calls at the monthly cap and the ask still answers deterministically`.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** Confirm the current Gemini REST endpoint and request shape for the API-key and Vertex `eu`
  modes from Google's docs before coding, and note the URLs in the report. The model id must be one the docs list.
- [ ] **Step 4: Run the full suite.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(capture): a media store, an upload route and Gemini perception behind a meter`.

### Task 5: Capture into candidate knowledge (ask box and Chat Intake), withdraw and expiry

**Files:**
- Modify: `src/actions.mjs`:
  - new action `capture_knowledge`, at agent or system level. Params `{mediaIds[], text?, contributorId, assetId?,
    procedureId?, step?, perception}`. It writes a KnowledgeNote with **`status: "candidate"`** (not "draft").
  - new human action `withdraw_capture {noteId, mode: "archive"|"delete"}`. It is data-driven (no `reverts` closure) and
    refused once the note is verified.
- Modify: `src/site-agent.mjs` / `src/server.mjs`:
  - `/api/plant/ask` accepts `{question?, mediaIds?}`. Text is optional when there are mediaIds; the cap stays at 500
    characters.
  - Each media item is perceived (once), captured, and the note id is returned in `captured[]` with a consent line.
- Modify: `src/channels.mjs` :15-35: a message whose `media` is non-empty is never dropped as off-topic. Media ids that
  name `MED-` objects go through the same capture pipeline (Chat Intake LOGIC, agents.mjs:290-388).
- Modify: `src/server.mjs` day job :988: expire unverified capture media after 90 days (archive the Media; the note keeps
  its transcript).
- Create: `src/capture.mjs`: `captureFrom(sys, {media, perception, contributor, text}) -> noteId` (the shared pipeline)
  and `transcriptChunk(note) -> Chunk` (copies the note's `assetId` and `minClearance`).
- Test: `test/floor-capture.test.mjs`

**Interfaces:**
- Consumes: Task 4 (`createMediaStore`, `perceive`, `Media`), and Task 2 (the ask route with `runId`).
- Produces:
  - KnowledgeNote fields `{status: "candidate", source: "capture", mediaIds[], transcript, perception: {model, language,
    uncertain[]}, contributorId, contributorRole, capturedAt}`, plus links `ABOUT asset` and `FROM media`.
  - A `Chunk` for the transcript.
  - `/api/plant/ask` response `captured: [{noteId, mediaId}]` and `notice: "Shared as candidate knowledge for an engineer
    to verify. You can withdraw it until it is verified."`

- [ ] **Step 1: Write failing tests** in `test/floor-capture.test.mjs`:
  - `a voice note and a photo become candidate notes on HLP-B`:
    - fake perceive returns tags `["HLP-B"]` and a transcript;
    - assert two notes, `status === "candidate"`, `assetId === hlpB.id`, `contributorRole === "millwright"`, and that
      `mediaIds` and `transcript` are present.
  - `an attachments-only ask is answered` (Review Focus 1): `POST /api/plant/ask {mediaIds: [m]}` with no question gives
    200, an answer and `captured.length === 1`.
  - `a media-only chat message is captured, not dropped` (Review Focus 2).
  - `a candidate is never fact`:
    - `jobBrief` watch-outs exclude it;
    - the Site Agent's deterministic answer does not state it as fact;
    - an outside viewer's `asset_context` omits it.
  - `withdraw archives by default, can delete, and is refused after verify`.
  - `withdraw works after a restart` (Review Focus 3): `saveState`, then `loadState`, then `withdraw_capture`. It
    succeeds.
  - `no Gemini and no Claude: the capture is stored as "needs transcript"` (Review Focus 5).
  - `unverified capture media archives after 90 days`: tick 90 days and assert the Media `state === "archived"`, while a
    verified note's media stays live.
  - `every capture is metered once`.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement** `capture.mjs`, the two actions, the ask route changes, the channels fix, the Chat Intake
  wiring and the expiry. Check the brief tests that rely on `"draft"` notes stay unchanged; captures use `"candidate"`
  only.
- [ ] **Step 4: Run the full suite.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(capture): attachments become candidate knowledge, withdrawable until verified`.

### Task 6: Clearance-filtered semantic search

**Files:**
- Create: `src/kg/embed.mjs`:
  - `createEmbedder(env, {fetch})` -> `{model, dims, embed(texts[]) -> number[][]}`;
  - `http` mode: `WWOS_EMBED_URL`, `POST {inputs: string[]}` → `number[][]`, 768 dims (EmbeddingGemma 2);
  - fallback `hashEmbed(text, dims = 256)`: deterministic, normalised, for tests and when the embedder is unset.
- Create: `src/kg/index.mjs`:
  - `createIndex({ont, embedder, types = ["KnowledgeNote", "Chunk", "Finding", "Rollup", "Pattern", "Document"]})` ->
    `{refresh(), query(view, q, k) -> [{id, score}], size(), srcHashOf(id)}`;
  - it subscribes via `ont.on`, keeps vectors in a Map outside `ont`, and treats `remove` as delete;
  - `srcHash` comes from the searchable text only, and a change re-embeds;
  - writes happen inside `changes.untracked` and never upsert from the listener.
- Modify: `src/kg/tools.mjs`:
  - export `viewFor`;
  - `search` (:333-344) gains semantic recall. Index hits are filtered with `sees(viewFor(ont, viewer), id)`
    **before** scoring and merging; scores, `more` and counts are computed after.
  - schema adds `semantic?: boolean` (default true). Update the description and `test/search.test.mjs:80-88`.
- Modify: `src/system.mjs` (build the index after the overlay) and `src/server.mjs` (pass it to `createKgTools`).
- Test: `test/floor-search.test.mjs`

**Interfaces:**
- Produces: `createIndex`, `createEmbedder`, `hashEmbed`, the `search` result unchanged in shape
  (`{items: [{id, type, label, score, cite}], more?}`), and the exported `viewFor`.

- [ ] **Step 1: Write failing tests** in `test/floor-search.test.mjs`:
  - `"pump rocks on its base after a start" finds the soft-foot note` (with `hashEmbed`, phrased to share words). A
    lexical-only search misses it.
  - **Leak gate:** `no hidden object in results, scores or counts for any persona`:
    - for each of P-043 (operator), P-028, P-012, P-002 and an outside process controller;
    - query 10 phrases and assert every returned id passes `ont.view(v).get`;
    - assert `items.length` and `more` equal the values computed over visible items only.
  - `a clearance raised after indexing disappears at once` (Review Focus 4): index a note, raise its `minClearance` to
    manager, and the next query by an operator returns no such id, with ranks of the others unchanged.
  - `an outside viewer without job history never gets a candidate note through semantic search`.
  - `the http embedder posts inputs and reads vectors` (fake fetch). `WWOS_EMBED_URL` unset gives `hashEmbed`, and an
    embedder error falls back to lexical (Review Focus 5).
  - `vectors never reach SSE or state`: snapshot the state and assert no numeric array longer than 64 appears; an SSE
    client receives no vector.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the full suite.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(search): semantic recall filtered by the viewer before any scoring`.

### Task 7: The site under its owner, and topics-only rollups

**Files:**
- Modify: `src/generate.mjs` near :648-649, after every seeded draw: `SITE-RB.orgId = "ORG-OWNER"` and the link
  `SITE-RB -PART_OF-> ORG-OWNER`. Do not add `pick`/`r()` before :649 (rng trap).
- Create: `src/rollup.mjs`: `buildRollups(ont, {at, levels = ["operator", "supervisor", "manager"]})` -> Rollup ids.
- Modify: `src/kg/tools.mjs` OPEN_TYPES :74-83: add `Rollup`. Update `test/specs-seed.test.mjs:34` if it pins the org
  links.
- Test: `test/floor-rollup.test.mjs`

**Interfaces:**
- Produces KG type **`Rollup`**:
  - `{id: "ROL-<level>-<placeId>-<YYYY-MM-DD>", type: "Rollup", place: {kind: "site"|"zone", id}, level, minClearance:
    level, at, items: [{assetId, topics: string[], captures: n, verified: n, cases: n, cites: string[]}]}`;
  - built only from objects `ont.view({id: null, clearance: level})` can see;
  - no person id, no name, no question text.
- `buildRollups` is idempotent per day (it upserts the same ids).

- [ ] **Step 1: Write failing tests** in `test/floor-rollup.test.mjs`:
  - `SITE-RB belongs to ORG-OWNER and seeded ids are unchanged` (snapshot 5 known asset ids before and after).
  - `Z07 today at supervisor lists HLP-B topics with counts`.
  - `a rollup names no one`: assert no `P-\d{3}` and no Person name from the ontology appears in `JSON.stringify(rollup)`,
    and no Answer question text.
  - `an operator rollup excludes Z06 content and its minClearance is operator`.
  - `rebuilding the same day upserts, not duplicates`.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** Topics are the cluster labels from Task 10 when present, else the note's first five
  significant words via `searchWords`.
- [ ] **Step 4: Run the full suite.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(context): Riverbend under its owner, and rollups by place and level that never name people`.

### Task 8: Lessons at the step

**Files:**
- Modify: `src/copilot.mjs`:
  - in `ask`'s else branch (`nextChecks`) and the history branch, list verified notes whose `procedureId` and `step`
    match the session step and whose reach covers the asset, as "Lesson: <text> [KN-x]";
  - each listing calls `markShown`.
- Modify: `web/app.js` step view (`views.chat`, :1346-1361): a "Lesson for this step" line under the running step.
- Create: `src/lessons.mjs`:
  - `lessonsAt(view, {procedureId, step, assetId}) -> notes` (verified only, via `verifiedLive`);
  - `creditOf(note, view, {forModel}) -> string`: the author's role when `forModel`, else the author's name if the viewer
    can see the Person (`LESSON_CREDIT`, default `"name"`, set via env `WWOS_LESSON_CREDIT=role` to switch);
  - `markShown(ont, noteId)` increments `note.shown` (on the note, never the person).
- Test: `test/floor-lessons.test.mjs`

**Interfaces:**
- Consumes: KnowledgeNote `procedureId`, `step`, `reach` and `verified` (existing).
- Produces: `lessonsAt`, `creditOf`, `markShown`, and `GET /api/procedures/:id` steps carrying `lessons: [{id, text,
  credit}]`.

- [ ] **Step 1: Write failing tests**:
  - `a verified step note is offered at that step on every asset it reaches`: verify a note on HLP-B at family scope;
    open a copilot on HLP-C at that step and the answer includes `Lesson:` and the note id.
  - `a candidate is never a lesson`.
  - `credit is a role to the model and a name to a colleague`: `creditOf(note, view, {forModel: true})` equals the role
    label; without `forModel` it is the name; with `WWOS_LESSON_CREDIT=role` it is the role.
  - `shown counts on the note only`: no Person object changes.
  - Existing jobBrief watch-out tests still pass unchanged.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the full suite.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(lessons): verified step notes offered at the step, crediting who shared them`.

### Task 9: Brainstorm on a board

**Files:**
- Modify: `src/board-agent.mjs`:
  - `BRAINSTORM = /^\s*brainstorm\b/i`;
  - in `askIn` (:148-208), a brainstorm question runs `brainstorm(viewer, board, topic)`, which:
    - delegates in preview as `boardPrincipal(board)` to 2–4 delegable specialists chosen by `scopeKeys` against the KG
      ids in the topic;
    - searches the KG and the index;
    - reads closed-board memory (:141-146);
    - asks the Site Agent with `propose: true` for at most 4 idea cards.
  - The deterministic fallback makes idea cards from the specialists' would-be outputs and verified notes.
- Modify: the boards `ARTIFACT_KINDS`: add kind `"idea"` with `{title, text, cites[], takes: string, approverRole:
  string}`, plus a `"tried"` list on the agent turn (`{text, boardId}` from closed boards).
- Modify: `web/board-agent.js` `madeText` and the card renderer for `idea` and `tried`.
- Test: `test/floor-brainstorm.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`preview`, `boardPrincipal`), Task 3 (`delegate` result shape), Task 6 (`search` with semantic).
- Produces: card kind `idea`; the turn field `tried[]`.

- [ ] **Step 1: Write failing tests**:
  - `"@agent brainstorm how to stop HLP-B soft foot" posts up to 4 cited idea cards`, with a scripted fake
    `put_on_board`: each card has `cites.length >= 1` and an `approverRole`.
  - `brainstorm runs specialists as the board, not as the asker`: the child runs' `actingUserId` starts with `BOARD:`,
    and an audience-bound object only P-028 can see never appears in any card.
  - `ideas are cards, not proposals`: no Proposal is created.
  - `already-tried lists ideas from closed boards on the same topic`.
  - `the 30-asks cap applies`, and `no Claude: deterministic idea cards from would-be outputs`.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the full suite.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(boards): @agent brainstorm, cited idea cards and what was already tried`.

### Task 10: The plant dream (three tiers, DreamReport, earned autonomy)

**Files:**
- Modify: `src/agents.mjs`:
  - add the AgentSpec **"Plant Dream"** (trigger schedule daily, `mode: "assisted"`, tools listed below, `delegable:
    false`);
  - LOGIC `"Plant Dream"(ctx)`: deterministic first; Claude only for the wording of contradictions and patterns
    (metered, nightly cap); fallback is template text.
- Modify: `src/server.mjs` day job :988: run Plant Dream after Agent Steward, as `SYSTEM_USER`.
- Modify: `src/actions.mjs`:
  - `link_similar {a, b, score}` (tier 1; deduped via `ont.links(a, {rel: "SIMILAR_TO", dir: "out"})`);
  - `flag_stale {noteId, why}` (tier 1; sets `possiblyStale`);
  - `merge_candidates {intoId, fromIds[]}` and its data-driven inverse `unmerge {intoId}` (tier 2; candidates only,
    refused on a verified note; `MERGED_INTO` links; `contributorIds[]` unioned);
  - `write_dream_report {items[]}`;
  - `resolve_dream_item {reportId, itemId, verdict: "accept"|"edit"|"dismiss", edit?}` (human, engineer). Accept
    dispatches by category to `verify_knowledge_note`, the note withdraw/archive, or `record_suggestion` with the
    stewards.
  - `record_suggestion` :555-557: add an allowlist entry for "Plant Dream" with signal `"dream-pattern"` to current
    c-author holders.
- Create: `src/dream.mjs`:
  - `dream(ctx, {maxItems = 20}) -> {written[], merged[], items[], dropped: n}`;
  - helpers `clusters(index, notes, {threshold})`, `contradictions(notes)` (same asset or step, conflicting numbers or
    sides: drive/non-drive, left/right, values beyond 10%), `superseded(notes, procedures)`, and `patterns(ont, since)`:
    - fault recurrence by asset family;
    - LearnedEval reason recurrence by agent;
    - question recurrence from Answer topics, never askers.
- Create: KG types:
  - **`DreamReport`** `{id: "DRM-<date>", type, at, written[], merged[], items: [{id, category:
    "contradiction"|"retire"|"verify-merge"|"pattern"|"steward", subject, why, cites[], proposal, state:
    "open"|"accepted"|"edited"|"dismissed", minClearance}], dropped, minClearance: "engineer"}`;
  - **`Pattern`** `{id: "PAT-<hash>", type, kind: "fault"|"rejection"|"question", subject: {assetFamily?|assetId?|agent?|zoneId?},
    count, since, cites[], status: "proposed"|"accepted"}`.
- Modify: `src/harness.mjs`: `dreamPromotion(ont, category)` reuses `promotionGap` criteria over `resolve_dream_item`
  outcomes per category. `"contradiction"` always returns `"never"`. A promoted category applies itself with an undo
  item in the report.
- Modify the count tests to 24: agents.test.mjs:11, rca.test.mjs:94, recommend.test.mjs:79.
- Test: `test/floor-dream.test.mjs`

**Interfaces:**
- Consumes: Task 6 (index similarity), Task 7 (`buildRollups`), Task 5 (candidate notes).
- Produces: `dream`, the DreamReport, the Pattern, `resolve_dream_item`, `unmerge`, and `dreamPromotion`.

- [ ] **Step 1: Write failing tests** in `test/floor-dream.test.mjs`, using a planted week of three soft-foot captures on
  HLP-A, HLP-B and HLP-D, a verified note on HLP-C with the opposite shim side, and a note superseded by a procedure
  version:
  - `tier 1: rebuilds rollups, links similar notes once, counts recurrence`. Run the dream twice and assert
    `SIMILAR_TO` link counts are equal (idempotent).
  - `tier 2: merges the three candidates into one crediting three contributors; unmerge restores them after a restart`
    (Review Focus 3).
  - `tier 3: a contradiction item for HLP-C, never auto-resolved`: the verified note is unchanged after the dream, and
    the item's category is "contradiction".
  - **Hard gate:** `no verified note, procedure or AgentRelease changes during a dream`. Hash every such object before
    and after.
  - `a superseded note becomes a "retire" item, and accepting it archives the note`.
  - `a pattern of recurring soft foot on the HLP family is a Pattern (proposed) and a steward suggestion to a c-author
    holder`.
  - `at most 20 items; the rest are counted in dropped`.
  - `no person id or name in any Pattern or DreamReport item text`.
  - `dreamPromotion: retire can be promoted after 20 accepts at 90% or more; contradiction never`.
  - `AGENT_SPECS.length === 24`.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the full suite.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(dream): the plant dream writes derived knowledge, merges candidates and proposes the rest`.

### Task 11: Patterns and rollups through MCP

**Files:**
- Modify: `src/kg/tools.mjs`:
  - new tools `patterns({assetId?, family?, zoneId?, agent?, since?})` and `rollup({level: "site"|"zone"|"asset", id})`,
    following the existing tool shape (description, inputSchema `additionalProperties: false`, `run`, wrapped by
    audienced and scrub);
  - OPEN_TYPES gains `Rollup` and `Pattern`;
  - `sees` rule: a `Pattern` with `status !== "accepted"`, and every `DreamReport`, are visible to outside viewers only
    when their role is in `JOB_HISTORY_ROLES`.
- Modify: `src/context-pack.mjs`: add `skills/patterns.md` to `PACK_PATHS` and `TOOL_ROUTES` entries for `patterns` and
  `rollup`. The skill text says:
  - cite every fact;
  - never name or compare people;
  - "other people's habits are not available";
  - your own records are yours.
- Modify: `docs/MCP-CONNECT.md` tool list.
- Modify: the tests that pin the tool count and pack paths (`test/mcp-server.test.mjs:28`, phase-h-packs).
- Test: `test/floor-mcp.test.mjs`

**Interfaces:**
- Consumes: Task 7 (`Rollup`), Task 10 (`Pattern`, `DreamReport`).
- Produces: the MCP tools `patterns` and `rollup`, and the pack skill.

- [ ] **Step 1: Write failing tests** (over `/mcp`, as in test/phase-h-mcp.test.mjs, with OAuth outside viewers):
  - `an outside millwright gets accepted and proposed patterns; an outside process controller gets accepted only`.
  - `rollup returns the topics-only rollup at the caller's clearance`.
  - `no tool returns a person name or id inside a pattern or rollup`.
  - `the served pack lists skills/patterns.md and the CLAUDE.md routes name patterns and rollup`.
  - `a question about another person's habits gets no person-level data` (the tool has no person parameter, and
    `additionalProperties: false` refuses `personId`).
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** Keep layer-0 CLAUDE.md under 4096 bytes: trim an existing line if the routes push it over
  (T5-report noted 4013 bytes).
- [ ] **Step 4: Run the full suite.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(mcp): patterns and rollups for outside assistants, role-gated, never about people`.

### Task 12: The floor-story UI

**Files:**
- Create: `web/capture.js` (pure):
  - `fileToUpload(name, type, base64) -> {contentType, contentBase64, name}`;
  - `capturedHtml(captured, notice, esc)` with Withdraw → Archive (default) or Delete.
- Create: `web/dream.js` (pure): `dreamReportHtml(report, esc)` (written, merged with undo, items with
  Accept/Edit/Dismiss, dropped count) and `rollupHtml(rollup, esc)`.
- Modify: `web/app.js`:
  - Ask page `#askf` (:282) and Plant panel `#pask` (:549): a file input (`accept="audio/*,image/*,application/pdf"`,
    multiple) that reads files as base64, posts `/api/media` then `/api/plant/ask {question?, mediaIds}`, and renders
    `capturedHtml`;
  - Agents page: a DreamReport panel beside `#adapt`;
  - Console: a start-of-shift block with the latest DreamReport summary and the viewer's site rollup;
  - Knowledge page: the candidate's provenance (transcript, media name; raw playback link only when allowed).
  - Keep the `"// ---------- Ask:"` and `"const views = {"` markers (test/ask-page.test.mjs).
- Modify: `test/web.test.mjs`: pure helper tests, plus "the menu still has exactly 7 items".

**Interfaces:**
- Consumes the routes and objects from Tasks 3–10.

- [ ] **Step 1: Write failing tests**:
  - `capturedHtml shows the notice and a Withdraw with Archive as the default`;
  - `dreamReportHtml lists merged items with undo, and contradiction items with no auto action`;
  - `rollupHtml shows topics and counts, never a P- id`;
  - `the served app.js has a file input in #askf and still exactly 7 data-nav items`.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** No new top-level view; panels only.
- [ ] **Step 4: Run the full suite.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(web): attach and capture, the dream report, rollups and lessons on screen`.

### Task 13: Live harness tracks for the floor story

**Files:**
- Modify: `scripts/live/run.mjs`:
  - tracks `E` (orchestration), `F` (perception), `G` (dream) and `L` (leak gate);
  - delete the Gemini and embedder env from every instance except the metered perception path.
- Modify: `scripts/live/scenarios.mjs`:
  - `E_QUESTIONS` (20 golden questions, each `{n, as, question, expect: {agent, scopeKey}}`);
  - `F_ARTEFACTS`;
  - the `G_WEEK` planter.
- Modify: `scripts/live/score.mjs`:
  - `writeScorecard` regex `/^[ABCEFGL]-[^.]+\.json$/`;
  - graders `routingLine` (right specialist, right scope, acting as the asker) and `synthesisLine` (cites child runs;
    graded only when routing is right);
  - `perceptionLines` (field accuracy, invented-field rate as a hard fail, cost, latency);
  - `dreamLines` (from the Task 10 assertions, with the hard gate);
  - `leakGate` (zero hidden ids in results, scores or counts, across every persona).
- Create: `scripts/live/fixtures/floor-story/`:
  - a synthetic voice note in South African English, made with Windows System.Speech (`Add-Type -AssemblyName
    System.Speech`) saying the millwright's line from the spec story;
  - a gauge photo and a handwritten job card, rendered from SVG and screenshotted with the Playwright MCP;
  - a P&ID snippet cut from an existing drawing in `src/drawings`;
  - a README saying all four are synthetic.
- Create: `scripts/live/ui-floor-story.md`: the Playwright MCP script for the whole floor story, run by the loop's UI
  agents, not by npm.
- Modify: `test/live-harness.test.mjs` with unit tests for the new graders and the Gemini meter.

**Interfaces:**
- Consumes everything above.
- Produces E, F, G and L records on the round scorecard.

- [ ] **Step 1: Write failing grader tests:**
  - `routingLine` scores a wrong specialist 0 and a right one with the wrong scope at half;
  - `perceptionLines` fails hard on any invented field;
  - `leakGate` fails on one hidden id;
  - the scorecard includes E, F, G and L files.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement** the tracks, the graders and the fixtures. Run `node scripts/live/run.mjs --round 0 --tracks
  E,G,L --hold-min 0` without `.env` (no paid calls) and record the scores in the report. Track F runs only with a key,
  under the meter.
- [ ] **Step 4: Run the full suite.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat(live): orchestration, perception, dream and leak-gate tracks for the floor story`.
