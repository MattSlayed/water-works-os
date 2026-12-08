# Water Works OS — Phases 1–3

An ontology-driven operating system for a **synthetic** water treatment works (Riverbend WTW), built from
`../03-PRD-Water-Works-OS.md` (NVT-PROJ-BBR-WTW-002). Grade: `demonstrable` over synthetic data.

## Run it

```bash
npm test          # 1911 tests: generator, ontology, telemetry, functions, actions, agents + evals, copilot, chat, drawings, parsers, plant model, process graph, region, trackers, scenes, Geo Watch, live mode, agent harness, root cause, connectors, digester, studio, recommendations, spec triage, job briefs, API, web
npm start         # http://localhost:8830  (plant clock advances 1 minute every 2 seconds)
```

Node 22 or later. No other dependency is needed. `@anthropic-ai/sdk` is optional: with `ANTHROPIC_API_KEY` set, the
Technician Copilot writes its answers with Claude (`claude-opus-5-5`) from the same cited records; without it, every
agent runs on deterministic logic. Inference is cross-border and disclosed under POPIA s72 (NVT-PROJ-BBR-ARC-001 §4).

Use the "Acting as" selector to switch people. Try P-001 (works manager), P-002 (reliability engineer, can turn the
autonomy dial), P-004 (planner, resolves proposals) and P-028 (millwright, artisan view).

Phase 2, Workforce Intelligence (design: `docs/superpowers/specs/2026-10-23-workforce-intelligence-design.md`):

- **P-028, Chat:** send `start`. Step 1 is locked until a permit exists. Switch to **P-009** and open a permit and
  isolation on HLP-B (Assets & twin → HLP-B → **Open permit and isolate**), then back to P-028 and send `done` per step,
  `done 110.065` at step 7 (out of band: a deviation is proposed), and a sentence ending in `?` to ask the Copilot.
  After the last step, answer the question: it becomes a field note, and the Scribe sends the job card for a yes/no.
- **P-004, Projects:** the CL-4 contract, read from its WhatsApp group. Confirm the claimed milestone.
- **P-002, Procedures:** edit a step of the pump SOP and propose v4; **P-001** releases it.
- **P-028, My work:** your own time per step against the procedure; turn on agent submission. **P-030** has it on.
- The contractor's side of the group: `curl -X POST localhost:8830/api/channels/CHN-GRP-CL4/inbound -H "x-channel-sender: PAR-001" -H "content-type: application/json" -d '{"text":"Bearings out and slewing ring replaced"}'`

## Layout

An npm workspace in five parts:

- `packages/core` (`@novatek/core`): the industry-free core. Ontology, audit log, action service, agent runtime and
  harness, the registries every extension fills (`registry.mjs`) and the loader (`host.mjs`), KG backends, the MCP
  server and the telemetry engine.
- `packages/packs/water` (`@novatek/pack-water`): the Water pack. Riverbend's generator, layout, region, telemetry
  model, actions, agents and constraints, and its data in `data/` (drawings, geo, crosswalk, eval questions).
- `packages/modules/*` (`@novatek/module-<id>`): modules, each a folder with an `index.mjs` that default-exports a
  manifest (`id`, `version`, `core` range, `requires`, `needs`, and the actions, agents, routes and schedules it adds).
  Two so far: `specs` (Spec Triage and the Specs tab) and `root-cause` (the Root Cause agent and its report routes).
  The core host loads them after the pack; a module whose `needs` the pack does not `provide`, or that fails to load,
  is skipped with a reason (`GET /api/modules`) and the rest run. Their routes sit under `/api/m/<id>/…`. A module
  imports only `@novatek/core`, never `src/` or a pack, and holds no industry words (`packages/core/test/` guards it).
- `apps/server` (`@novatek/server`): the HTTP server and API. `npm start` runs it.
- `src/`: code not yet split into the core or the pack; Plan 2 empties it. `src/register.mjs` loads the extensions
  (core base operations, the pack, then `src/legacy-extension.mjs`). `src/actions.mjs` and `src/agents.mjs` re-export
  the core and the `*-legacy.mjs` files.

A pack supplies a module's industry facts as a profile: `profiles: { "<module id>": { … } }` in the pack's
`index.mjs`, read by the module as `PROFILES["<module id>"]`, with the pack's `provides` list naming what the module
`needs`. The Water pack gives `specs` its mailbox, dose sheet, measures and units, and `root-cause` what flows, the
source sensor, the filters' duty cycle and the storm plume (`packages/packs/water/index.mjs`). A second industry
writes its own profiles and no module changes.

Guards in `packages/core/test/`: `industry-free.test.mjs` keeps water words and ids out of the core;
`boundaries.test.mjs` stops the core importing `src/` or a pack; `cycles.test.mjs` keeps import cycles out of the
registration path. To move a file, run `node scripts/mv.mjs <from> <to>`: it moves it with `git mv` and rewrites the
imports and paths that point at it.

## What is in it

| Area | Where | PRD |
|---|---|---|
| Synthetic works: 12 zones, 10 process stages, 22 hero/plant assets with part breakdowns, 45 people (with an accounts clerk, a finance officer and an IT administrator), competencies, shifts, WOs, permits, SOPs, OEM fault trees, lab samples | `packages/packs/water/generate.mjs` | AC-01, Appendix B |
| Ontology store with provenance, links, search, events and server-side pruning by clearance and zone | `packages/core/ontology.mjs` | FR-ONT, FR-GOV-001 |
| 14-day, 1-minute telemetry replay with fault scenarios (HLP-B bearing, F07 breakthrough, DP-2 prime loss) | `packages/core/telemetry.mjs`, `packages/packs/water/telemetry.mjs` | FR-INT-001/002 |
| Function tools: failure risk, anomaly, breakthrough risk, storage hours, consequence, competence check | `src/functions.mjs` | §6.4, FR-ANL |
| Typed actions shared by people and agents; autonomy dial with ceilings; proposals, feedback, reversal; hash-chained audit | `src/actions.mjs`, `packages/core/audit.mjs` | §6.3, FR-AGT-004/007/011, FR-GOV-002/003 |
| 14 agents, run logs, chaining (Asset Watch → Triage → Work Pack → Parts Readiness → Scheduler), manifest checks, eval suites | `src/agents.mjs`, `src/evals.mjs` | FR-AGT, AC-08..13 |
| Technician Copilot: situational insight, safety-gated checks, band checks with deviation proposal, tagging | `src/copilot.mjs`, `packages/core/llm.mjs` | FR-AVZ-005..010 |
| HTTP API, SSE events, plant clock with scheduled agents, muster mode | `apps/server/server.mjs` | FR-CON, FR-GEO-006 |
| Versioned procedures from SOPs (SharePoint source, permit locks, readings, expected minutes); executions, issues, field notes | `packages/packs/water/generate.mjs`, `src/actions.mjs`, `src/functions.mjs` | Phase 2 design §6 |
| Works number: chat stub, rule parser, Chat Intake agent, one reply per message, contractor claims from group chat | `src/channels.mjs`, `src/parse.mjs`, `src/agents.mjs` | Phase 2 design §5, §7, §8 |
| Scribe (job cards, close-outs, weekly reports; consent-gated submission), Project Watch, Procedure Steward; performance and project status | `src/agents.mjs`, `src/functions.mjs` | Phase 2 design §6.4, §7 |
| Chat, Issues, Projects, Procedures and My work views | `web/app.js` | Phase 2 design §9 |
| Web console (NOVATEK design system): console, site map + muster, asset workbench with three.js twin, agent hub, proposals, knowledge, compliance, ontology explorer, audit | `web/` | FR-CON, FR-GEO, FR-TWN, FR-AVZ |
| Canonical Riverbend plant sized for 100 ML/d: 8 filters (F01–F08, two filter buildings), clarifiers CL-1..4, high-lift pumps HLP-A..E, on-site reservoirs RES-1/2 and command reservoirs CR-1/2 on the bulk line (structures, water levels falling 4.1 m by gravity from the clarifiers to RES-1/2 and 14.4 m from RWR-1/2, machine placements, georeference) and a synthetic drawing set in real text formats: DXF R2000 GA and hydraulic profile, DEXPI 1.3-subset PFD and eight P&IDs, CSV line, equipment and instrument lists; rev A and rev B, with seeded disagreements | `packages/packs/water/layout.mjs`, `src/drawings/make.mjs`, `packages/packs/water/data/drawings/` | Phase 3 design §4.1–4.2 |
| Zero-dependency DXF, DEXPI-subset and CSV readers; extraction into graded cells (EXTRACTED / INFERRED / AMBIGUOUS) and whole-tag binding to Positions and Sensors | `src/ingest/` | Phase 3 design §4.3 |
| Plant model revisions: seeded rev A, live ingest of newer sheets with review marks carried forward, cell review, four-eyes release with a content hash, revision-scoped plant objects, Issues for accepted disagreements | `src/plant.mjs`, `src/actions.mjs` | Phase 3 design §4.3–4.5 |
| Process graph over the released model: upstream and downstream sets with split shares, all simple paths, travel windows (onset, mean, tail), change-onset detection | `src/functions.mjs` | Phase 3 design §4.6 |
| Plant view: physical 3D (sky, sun shadows baked once, procedural materials, click-down into pump houses, states, alerts, band-tinted filter water) and blueprint (hidden-line, process lines by service, flow arrows, x-ray, skeletal map, upstream highlight with travel-window captions); SVG fallback without WebGL; server-side pruning that cuts lines at hidden zones; revision review and release screen | `web/plant.js`, `web/app.js`, `apps/server/server.mjs` | Phase 3 design §5, §7 |
| Region geography in WGS84 (catchment, Riverbend Dam, river, intake, raw-water main, bulk line, roads, areas of interest), bulk-line zones Z13–Z15, remote pump stations, reservoirs and valve chambers with telemetry; spatial functions (within, distance, along a line, objects in an area) | `packages/packs/water/region.mjs`, `src/functions.mjs` | Region design §4.1–4.2 |
| Tagged vehicles and portable plant: pings every minute moving and five parked, live/stale/lost by age, allowed areas with geofence events; people are never tracked | `src/trackers.mjs` | Region design §4.3 |
| Seven projects with footprints, budget and spend, what they take out of service; treatment capacity as the bottleneck stage | `packages/packs/water/region.mjs`, `src/regionview.mjs` | Region design §4.4 |
| Synthetic Sentinel-2 and Sentinel-1 scenes: a year of statistics in the Planetary Computer shape, 90-day baselines, banded grids (index, not calibrated), the day-10 storm plume reaching the intake as a contributing cause of F07 | `packages/packs/water/scenes.mjs`, `packages/packs/water/telemetry.mjs` | Region design §5.1–5.3 |
| Geo Watch (agent 19): suggested detections, alert, coagulant-dose and sampling-round proposals, the round by chat, a Sample, human confirm or reject | `src/agents.mjs`, `src/actions.mjs` | Region design §5.4 |
| Agent harness: a decision statement per agent read back in plain sentences; shadow, assisted and bounded modes; shadow actions matched to what people did; four-eyes promotion one step at a time, automatic demotion; evidence freshness ("evidence stale"); inherited hard constraints (no control writes, chlorine and money at propose, the permit holder's own); named approvers with a backup after escalation, timeouts that drop or hold and never apply; approval cards; off switches per agent and per tool; relative revert that keeps a later human edit | `packages/core/harness.mjs`, `src/actions.mjs`, `src/agents.mjs` | Agents design §4 |
| Root Cause (agent 20): symptom onset, upstream candidates on the released model with travel windows, the raw water and the plume, the breadth test, ranked local and contributing causes with evidence and "show me", rejected hypotheses with their timing, "Insufficient evidence" instead of a guess; an outcome check after a fix | `packages/modules/root-cause/rca.mjs`, `packages/modules/root-cause/index.mjs` | Agents design §5 |
| Synthetic connectors in the real APIs' shapes (Microsoft Graph mail and driveItems, Teams, Gmail, Drive, Sheets, an ERP): 30 days of accounts mail with five planted traps (a duplicate, a smudged photo, no PO number, a total 6% over its PO, changed bank details), 40 POs, goods receipts and the clerk's filing log; nothing touches the network | `src/connectors/` | Agents design §7 |
| IT's connector catalogue: per connector and operation, the roles that may use it, the most an agent may do, and a per-role IT sign-off; studio agents run as their builder, whoever starts them, and read only the connectors their statement lists | `packages/packs/water/generate.mjs`, `src/actions.mjs`, `src/agents.mjs` | Agents design §7 |
| Document digester: fields graded read clearly / worked out / unsure from the text layer (Claude reads images when it is on), three-way match within a tolerance, duplicates and bank changes, the filing folder learnt from past filings; file only what is clean, post only as a proposal, bank changes to a person, unsure fields to review beside the document | `src/digest.mjs`, `src/templates.mjs`, `src/actions.mjs` | Agents design §8 |
| Agent Studio: rule / agent / person screen, a keyword planner for five templates (digester, watch, weekly report, chaser, supplier tidy-up) or Claude when on, statement checks against the catalogue, read-back sentences that edit the statement both ways, a 14-day replay matched to what the person did, start in shadow, IT sign-off before promotion, the named approver promotes | `src/studio.mjs`, `src/templates.mjs`, `packages/core/harness.mjs` | Agents design §6 |
| Recommender (agent 21): six signals from each person's own work (filings by hand, the same check every morning, slow approvals, repeated overrides, long steps, a pile of one kind of issue); private, with evidence and a basis, dismissed for 30 days | `src/recommend.mjs`, `src/agents.mjs` | Agents design §9 |
| Studio, Suggested for you, IT catalogue and Documents screens | `web/app.js` | Agents design §10 |
| Specs per asset and measure, with their sources and every earlier version (seeded from the SOP bands; the coagulant pumps' delivery from the owner's spec); corrections scoped to an asset, a make and model or an organisation, carried from project to project | `packages/packs/water/generate.mjs`, `src/actions.mjs` | Job brief design §4 |
| Spec Triage (agent 22): reads the works mailbox, the Engineering folders, the dose sheet and the works chat, ties each line to an asset, grades it, ranks by the site manager's newest word then authority and date, and proposes one answer; only the site manager confirms, a rejected value is not proposed again, an unreadable source is never proposed | `packages/modules/specs/specs.mjs`, `packages/modules/specs/agents.mjs`, `packages/packs/water/connectors/engineering.mjs` | Job brief design §5 |
| The job brief: at most 8 lines in chat before step 1 (target, waiting change, corrections, last time, open, watch-outs), the full brief one reply away, recorded per job; specs pinned when the job starts and readings tested against them | `src/brief.mjs`, `src/actions.mjs`, `src/agents.mjs` | Job brief design §6 |
| Brief panel, Specs tab, Spec changes for the site manager (with "this source is wrong" corrections), corrections on asset and project pages | `web/app.js`, `apps/server/server.mjs` | Job brief design §8 |
| Optional live mode (`GEO_LIVE=1`): Sentinel-2 index statistics from Microsoft Planetary Computer over `packages/packs/water/data/geo/live-aoi.geojson`; tests use captured fixtures | `src/geolive.mjs` | Region design §5.5 |
| Region view: Since you left, Today's supply risks, scene timeline, layers and filters, clustering, projects and operations tab with the four-part project panel, operation focus, Enter plant; offline basemap fallback; phone layout; server-side pruning | `web/region.js`, `web/app.js`, `apps/server/server.mjs` | Region design §6–7 |

Phase 3, project 1 — the plant from its drawings (design: `docs/superpowers/specs/2026-10-23-plant-blueprint-twin-design.md`):

- **J14, click-down (P-001):** Plant → select the high-lift pump house 20UMC01; it turns translucent. Select HLP-B in place
  (its alert ring pulses) → **Open twin**.
- **J15, blueprint reading (P-002):** Plant → **Blueprint** → select filter 15HFA07 → **Show upstream**. The path lights back
  through all four clarifiers at ¼ each and the dosing branches to the intake, with "onset ≈ …, mean ≈ … (design values
  at the measured inlet flow)".
- **J13, living blueprint:** **P-002**, Plant → Revisions and review → **Ingest received drawings** (GA, line list and
  PID-05 at rev B). Accept extracted cells per sheet, accept the inferred lengths one by one, and **Exclude** the old
  washwater route RB-L-421X (the one AMBIGUOUS cell). P-002's Release is refused (four eyes). Switch to **P-001** and
  Release: the Plant re-renders at rev B with filter-to-waste lines on F01–F04, and an Issue is raised for instrument
  15CQ13, which matches no sensor.
- **J16, phone (P-004):** at under 720 px wide the Plant opens in blueprint; a tap selects an item and links its record.
- With WebGL off, the Plant shows the site plan with structure outlines and line paths, each linking to its record.

Phase 3, project 2 — the Region map and satellite layer (design: `docs/superpowers/specs/2026-10-23-region-map-satellite-design.md`):

- **J17, the 07:00 view (P-001):** Region. *Since you left* lists the suggested plume, PP-2 off the raw-water main site
  and the slipped main milestone; *Today's supply risks* shows raw water raised, 10 ML/d out of service (CL-4 refurbishment
  limits clarification to 90) and RES-1 and RES-2 under 12 h.
- **J18, plume response (P-008, then P-005):** click the plume: the panel opens, the day-11 NDTI grid lights the inflow arm
  and focus shows the sample boat, the intake and the coagulant truck with its ETA. Approve Geo Watch's sampling round in
  Proposals. As **P-005**, Chat: reply `raw 88 NTU at intake jetty`; a Sample is recorded. Back on Region, **Confirm**.
- **J19, project check (P-004):** Projects tab → RES-2 relining: the footprint, the contractor and PP-1 on site, R 1.90 m
  of R 2.40 m, storage −50% until 14 Nov, and the open issue with its log entry.
- **J20, into the plant (P-002):** zoom in over the works → **Enter plant** opens the Plant on the intake pump house;
  Back returns to the same map.
- **J21, technician (P-028):** nothing from the PS-2 MCC room (Z15) reaches the map, the panel, focus or the stream.
- **J22, offline:** with no tiles the map draws every layer on a plain background and says "basemap offline".
- **J23, the harness (P-002):** Agents → Decision statements → Process Watch reads back what it may do, who answers
  (anyone with the action's clearance) and that it never writes to the control system. Turn `request_setpoint_change`
  off: its open backwash request is withdrawn. Turn it back on. P-002 owns the default agents, so Promote is refused.
- **J24, root cause (P-001):** the F07 alert's record → **Find root cause**. F07 (local) ranks first, the storm plume
  contributes (suggested, weight 0.5; 0.7 once confirmed), raw water rose about 2.7 h before F07, inside the travel
  window, and DP-2 is rejected as too late. **Show me** on the plume opens the Region on it.
- **J25, the clerk builds an agent (P-043):** Agent Studio → "When a supplier invoice comes into the accounts inbox,
  read it, check it against the PO and file it in the right supplier folder." → an agent. The read-back says filing
  needs IT approval, Thandi Mokoena answers for posting, and Precious Sithole after 4 hours. Replay: 23 of 25 agree,
  1 unsure, 1 caught. **Start in shadow.**
- **J26, IT and finance (P-045, then P-044):** IT catalogue → **Sign off for accounts_clerk** on m365.files write.
  As P-044, Agents → the clerk's digester → **Promote to assisted**. The clerk cannot promote it herself.
- **J27, a suggestion (P-028):** Agent Studio → Suggested for you shows a watch on HLP-B bearing temperature with its
  readings as evidence. Dismiss it with "I like to look myself"; a day later it has not come back.
- **J28, Claude off:** with no API key, J25 works on the text-layer documents and the studio says "Claude is off".
- **J29, triage (P-001):** Proposals → Spec changes shows "DP-2 delivery at 60% stroke: 114–126 → 128.25–141.75 L/h",
  the site manager's mail as the winner and four sources passed over with their reasons. The handwritten tag photo is
  under "Read these yourself".
- **J30, the brief before confirmation (P-032):** on the works chat, `start WO-26044` → the 8-line brief: the
  confirmed 114–126 L/h with "a newer value, 135 L/h, waits for the site manager", the DM 400 and mL/min corrections,
  last time, ISS-H04 and the step 2 note. `start step 1` gives step 1; step 2 asks for the delivery with its target.
- **J31, confirm with a correction (P-001):** Confirm, ticking the dose sheet as wrong for this asset. Spec v3 is
  written and the correction appears on DP-2. As P-008, Confirm is refused.
- **J32, tested to the spec (P-032):** a new job on DP-2 shows target 128.25–141.75 L/h; 127 L/h at step 2 is
  "1.25 L/h under the band" and the job records Spec v3.
- **J33, the next project inherits (P-004):** a new Synthetic Contractor project on DP-1 lists COR-H02 "from
  PRJ-H2025-DOSE".
- **J34, Claude off:** J29–J32 run on the text layers; the photo stays unsure.
- Live mode: `GEO_LIVE=1 npm start` fetches real Sentinel-2 statistics for the example area (a rough outline of
  Rietvlei Dam) and shows them as their own line; they are never mixed into the synthetic works.

Leaflet 1.9.4 (BSD-2-Clause) is vendored under `web/vendor/leaflet@1.9.4/` from the npm tarball; OpenStreetMap tiles load
in the browser only, with attribution.

three.js 0.160.0 (MIT) is vendored under `web/vendor/three@0.160.0/` from the npm tarball, so the console needs no CDN;
it is not a package dependency. Regenerate the drawing set with `node scripts/make-drawings.mjs`.

Design prototypes for the same screens: https://claude.ai/artifact/LwS7u1g2MyCjYfzRA4ivKL (private until shared).

## Knowledge graph on Timebase

Design: `docs/superpowers/specs/2026-10-29-riverbend-knowledge-graph-design.md` and `2026-10-29-riverbend-timebase-backend.md`.
Production stack: `docs/adr/0001-stack-decision.md` (Historian at the edge, Atlas on hold).
The Timebase vendor docs the specs cite (`docs/vendor/timebase/`) are Flow Software's, for internal use only, so they are
not in this repository. Rebuild the local mirror with `scripts/vendor/mirror-timebase-docs.py`.
Eleven read-only tools (search, get, neighbors, upstream, downstream, readings, events, documents, read, locate, people)
over the Riverbend plant, each answer item carrying a `cite` id and pruned to the acting person's clearance. They are served
as an MCP endpoint at `POST /mcp` on the same port as the console.

- **Run the MCP server:** `npm start`, then
  `claude mcp add --transport http wateros http://localhost:8830/mcp --header "x-acting-user: P-028"`.
  `WWOS_KG_BACKEND=memory` (default) reads the in-memory works; `WWOS_KG_BACKEND=hybrid` keeps the graph in memory and reads
  the agents' `readings` tool from Historian (it needs no Atlas licence, and the console's own charts still draw from memory);
  `WWOS_KG_BACKEND=atlas` reads Timebase Atlas and Historian through their MCP. Do not set `atlas` until the install is licensed and the domain compiles: the MCP connection succeeds
  even then (only the compile is refused), so there is no fallback to memory and every graph query fails. `WWOS_KG_CYPHER=1` adds a twelfth,
  linted `cypher` tool.
- **Semantic fallback for `documents`:** `WWOS_EMBED=1` (on in the Docker image) returns the eight passages closest in meaning,
  marked `match: "semantic"`, when no passage holds every word of the query. It runs nomic-embed-text in-process through
  `@huggingface/transformers`, so no text leaves the machine, and it ranks only what the viewer may already read. The first run
  downloads the model (about 140 MB; behind a TLS-inspecting proxy set `NODE_EXTRA_CA_CERTS`); boot warms about 120 passages in
  around 5 s. On the Cognee spike's six questions it took paraphrase hit@5 from 0/6 to 6/6 and kept keywords at 6/6.
- **People data and the model provider:** MCP clients such as Claude Code send tool results (people data for supervisors and above) to the model provider; inference is cross-border, disclosed under POPIA s72 (see `packages/core/llm.mjs`). `/mcp` accepts no foreign `Origin` and takes the viewer from `x-acting-user` only.
- **Backfill the Historian and load Atlas** (the stack is at `E:\Timebase`): set `TIMEBASE_CLIENT_ID`,
  `TIMEBASE_SECRET_FILE` (a path under `E:\Timebase\secrets\`, never the secret itself) and, if Pulse's CA is not trusted,
  `NODE_EXTRA_CA_CERTS`. Then `node scripts/timebase/backfill.mjs` (dataset `Riverbend` only; `--reset` clears it) and
  `node scripts/timebase/load-atlas.mjs riverbend` (branch `riverbend` only; safe to re-run).
- **Eval:** `node scripts/kg/eval-claude.mjs --backend memory|hybrid|atlas --out <file>` runs Claude over `packages/packs/water/data/eval-questions.json`
  as each question's asker and grades the structured answers with the rule grader. It needs `ANTHROPIC_API_KEY`, and a
  hybrid or atlas run stops rather than grading memory if Timebase is unreachable.
- **Known limits:** the Atlas model cannot compile until the install is licensed (Instances entitlement 500 against the
  model's 5,814), so Atlas is loaded and published to branch `riverbend` but not read live; use `hybrid` until then. `load-atlas.mjs riverbend-slim` loads only the flow graph, which compiles without a licence and proves the route, but the app can't select it. The Claude eval run has not
  been executed yet.

### Site Agent and project briefs

- **Site Agent:** on the Plant page (`#/plant`), ask about an incident. It reads live data and documents through the KG tools
  (the people tool is never offered), briefs with citations, and flies the 3D camera to the place it names. Without an
  `ANTHROPIC_API_KEY` it briefs from the best-matching active alert. `npm start` loads `.env` when present.
- **Project briefs:** ask "how is the clarifier 4 refurbishment project going?" The brief comes with four expandable
  indicators, **People**, **Plant & Process**, **Procedures** and **Compliance**, each green, amber, red or none. They are
  computed from the KG for the asker's clearance; People shows roles and counts only, never names. The same cards are on
  each project page (`#/project/<id>`), with `GET /api/projects/:id/indicators` and `/api/projects/:id/snapshots`.
- **Snapshots:** every project answer is written back into the KG as a `ProjectSnapshot` linked ABOUT the project. It is
  stored with the asker's clearance, not their identity, and the next answer says what changed since.
- **Plant graph:** the Plant page opens on **Graph**, a Bloom-style view of the plant as the KG holds it (structures,
  their machine positions, process lines), with **3D** one tab over (`#/plant/<id>` still opens 3D on that item).
  Queries run through `/mcp` with the same KG tools the agents use, as the acting person: a word searches;
  `upstream of …`, `downstream of …` and `neighbours of …` walk the graph; double-click or E expands a node. The Site
  Agent's answers highlight their place in whichever view is open.

## Not in this build

- Real connectors (OPC UA/MQTT gateway, ERP/CMMS, LIMS, HR, GIS, RTLS, WhatsApp Business API, Microsoft 365, Google
  Workspace). The store, telemetry, chat and the synthetic Microsoft 365, Google and ERP stores are in-memory stand-ins
  behind the same interfaces; documents carry a text layer rather than real PDFs. The chat stub trusts the
  `x-channel-sender` header; a real webhook must verify the provider's signature.
- Voice-note transcription and photo storage: media are references (`photo:…`) only.
- AI conversion of arbitrary SOP PDFs into steps: the four synthetic SOPs are converted by hand.
- Neo4j, Graphiti, Qdrant and TimescaleDB adapters; the photoreal splat site walk; Unreal showcase.
- Trained ML models: risk functions are transparent heuristics (`functions.mjs`).
- Real CAD, survey or point-cloud geometry: the plant is template geometry generated from a synthetic drawing set, and
  every rendering says so. Roads are not drawn (the GA's road polylines are not extracted into the model). P&ID symbol
  recognition from images is not attempted; the readers take the documented text subsets only.
- Real GPS or vehicle-tracking feeds, satellite imagery tiles, InSAR (no EGMS/OPERA coverage of South Africa), flood maps,
  and calibrated water quality from satellites: indices stay indices. Tracking people is out by design.
- ERP write-back and any control-system write (PRD BR-06).
- Authentication: the acting user is a header for the demo. Do not expose this server beyond localhost.

Implementation plans: `docs/superpowers/plans/2026-10-23-water-works-os-phase1.md`,
`docs/superpowers/plans/2026-10-23-workforce-intelligence-phase2.md`,
`docs/superpowers/plans/2026-10-23-plant-blueprint-twin.md` and
`docs/superpowers/plans/2026-10-23-region-map-satellite.md`.
