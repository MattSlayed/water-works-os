# Modular platform: a shared core, sellable modules and industry packs

Status: draft for Matthew's approval · 7 Dec 2026 · repo `water-works-os` (branch at time of writing: `feat/gcp-front-door`, 568 tests)

## 1. Intent

NOVATEK wants to **sell Water Works OS one pain point at a time to any industrial sector**. A mine might buy Root Cause
first, a factory Asset Health, a utility Drawings to Twin, and each adds modules later ("land and expand"). Water stays
the deep reference customer. Today the system is one Node program in which every capability knows about every other,
and the Riverbend plant is wired into shared code, so a module cannot be sold, switched off or reused on its own.
Building Ops OS already shows the cost: it copied five core files (ontology, actions, audit, llm, server) rather than
sharing them.

This design turns the code into **one core every customer gets, modules sold separately, and industry packs that hold
the domain content**, running the same way **hosted by NOVATEK by default or on the customer's premises** when they
insist.

## 2. What XMPro's applications teach (from `Knowledge-Capture Intel/08-xmpro.md` and the scrape)

| XMPro does | What we take | Where it lands here |
|---|---|---|
| One platform (Data Stream Designer, App Designer, Recommendations, MAGS) plus 68 solution pages and 145 agent accelerators per industry | Product = core + modules; content per industry is a separate, swappable pack | §5, §6.4, §6.5 |
| Sells by use case: XMForge qualifies the pain point, proof of value is priced per use case, unlimited users | A module is named after the pain point it removes and priced per module per site, not per seat | §6.4 names; pricing is Matthew's, outside this design |
| Stream Hosts run at the edge and push to the hosted platform | A site gateway at the plant, outbound only, buffering when the link drops | §6.6 |
| MAGS agents run in their own runtime under APEX governance | Agents run in a separate agent worker, always through the core's permission and audit path | §6.6 |
| Data Stream Designer "agents" are packaged, versioned components with declared inputs and outputs | Every module ships a manifest that declares exactly what it adds | §6.2 |
| App Designer builds screens from blocks and templates; landing pages per role | Modules declare screens; the console assembles the navigation from what is licensed | §6.9 |
| Subscription Manager: one sign-in, per-product licences and roles across all products | Core owns identity, roles and a signed licence that switches modules on | §6.7 |
| Cloud, on-prem and hybrid deployment from one product | One container image, one compose file and one Cloud Run script, no on-prem fork | §6.8 |
| Decision Trace (Observed, Context, Action, Policy, Approval, Outcome) | Already close to our audit record; the record shape becomes a core contract every module writes | §6.3 |
| Honest template labels ("what to test, not evidence of successful execution") | Packs mark synthetic content as synthetic in the catalogue | §6.5 |
| **Avoid:** renaming products (iBOS, iDTS, APEX, MAGS) and eight engine names | Module names are plain pain points and stay stable | §6.4 |

The UI capture in progress (`Knowledge-Capture Intel/08a-xmpro-ui-ux.md`, command centres, twins, workbenches) will add
screen-level patterns for the console; it does not change this architecture.

## 3. Goals, non-goals, anti-goals

**Goals**
1. A **core with no water knowledge**: no asset types, tags, places, units or scenarios of any industry. It includes a
   **base operations layer** (§6.3a) every customer gets, so any single module works end to end.
2. **Modules register themselves** with the core: object types, actions, functions, agents, graph tools, screens and
   connectors. The core never imports a module.
3. A **signed licence** decides which modules and packs load. An unlicensed module is not loaded at all: its routes,
   tools, agents and screens do not exist.
4. **The Water pack** holds everything Riverbend: layout, generator, drawings, region, scenes, SOPs, fault trees,
   design basis, eval questions.
5. **A thin second pack (Mining starter)** proves the core is industry-free: a conveyor, a crusher and a pump, one
   fault scenario, and Asset Health plus Root Cause working on it.
6. **Runtimes from one image**: in v1 the core server (serving the web console) and the site gateway; agents stay in
   the server behind the context interface, ready for a separate worker later (§6.13).
7. **Hosted and on-prem from the same artefacts**: Cloud Run per customer (extending `deploy/gcp/front-door.sh`) and a
   `docker compose` file for a customer's server.
8. **Nothing a user can do today stops working.** All current tests pass (moved with their code), and the browser
   journeys J1 to J34 still walk with the Water pack and every module licensed.

**Non-goals (this project)**
- Kubernetes, Helm, a message broker, or a database per module.
- Several customers in one instance. One instance per customer stays the rule.
- **More than one site or more than one pack in an instance** (Matthew, 7 Dec 2026). A second site is a second
  instance. The licence still lists `packs` as a list so this can open later, but v1 accepts exactly one.
- A separately deployed agent worker. Agent logic reads the ontology synchronously today (`makeCtx` in `agents.mjs`),
  so an HTTP adapter means making about 1,100 lines async. v1 keeps agents in the server behind the context
  interface; the worker runtime is a later project (§6.6).
- Billing, a module marketplace or self-service sign-up.
- Moving Building Ops OS onto the core. That is the next project, and this design leaves the door open (§8).
- Replacing the plain-JS web console with a framework.
- A real OPC UA or MQTT driver. The gateway gets the interface, a simulated source and the historian reader that exists.

**Anti-goals (failure even if it runs)**
- Water words in the core.
- A module that silently needs another module. Dependencies are declared and checked at start-up.
- An on-prem branch or fork of the code.
- Weakening what makes the system trustworthy today: every action through one permission check, the server-side
  pruning by clearance and zone, the hash-chained audit, the agent harness (shadow, assisted, bounded, four-eyes,
  off switches).

## 4. Constraints

- Node 22, ES modules, `node --test`, near-zero dependencies (only optional SDKs). Keep that style.
- Repo is `eol=lf`; the dev box is Windows (Python patch scripts write with `newline=''`).
- Hosting today: Cloud Run behind IAP, Claude through the API or Vertex AI, state in one JSON file on a mounted bucket
  (ADR 0001), optional Neo4j Atlas graph backend, optional Timebase historian.
- POPIA: inference is cross-border and disclosed; on-prem customers must be able to run with Claude off (the
  deterministic fallbacks already exist) or pointed at their own endpoint.
- The data is synthetic; packs must say so.

## 5. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | One program, modules as plug-ins, one container | Cheapest to build and support; no module releases or scales alone | Kept as the base |
| B | Full microservices: a service and database per module, message bus, Kubernetes | Independent releases, but about ten services to install at every on-prem site, the audit chain and permission check split across services, heavy running cost for a small team | Rejected for now |
| **C** | **A, plus a few runtimes split by job: core, agent worker, site gateway, console** | Modules stay plug-ins; the parts that genuinely run elsewhere (the plant edge, AI and heavy jobs) are separate; one install file for hosted and on-prem. Same shape as XMPro (edge stream hosts, platform, agent runtime) | **Chosen by Matthew, 7 Dec 2026** |

## 6. Design

### 6.1 Repository layout

The repo becomes an npm-workspaces monorepo. Files move with `git mv` so history follows them.

```
packages/
  core/                 the platform (§6.3)
  modules/
    asset-health/  root-cause/  drawings-to-twin/  field-region/
    workforce/  specs/  back-office-agents/  command-centre/
  packs/
    water/              Riverbend (today's data/ and generator)
    mining-starter/     the proof pack (§3 goal 5)
apps/
  server/               core HTTP API, SSE, MCP, module host, serves the console
  worker/               agent worker (§6.6)
  gateway/              site gateway (§6.6)
  console/              today's web/, split per module (§6.9)
deploy/
  gcp/                  extended front-door.sh
  onprem/               docker-compose.yml, licence and env examples
```

### 6.2 The module manifest

Each module's `index.mjs` exports one manifest. The core reads nothing else from it.

```js
export default {
  id: "root-cause", version: "1.0.0", core: "^1.0.0",
  name: "Root Cause", painPoint: "The same fault keeps coming back",
  requires: [],                         // other module ids, checked at start-up
  needs: ["processGraph"],              // capabilities a pack must provide (§6.5)
  ontology: { types: [...], links: [...] },
  functions: { rootCause, ... },        // pure tools agents and screens may call
  actions: [ { id, level, ceiling, handler, ... } ],   // typed actions, same shape as today's ACTIONS entries
  agents: [ { id: 20, statement, logic, schedule } ],
  graphTools: [ ... ],                  // exposed through kg tools and MCP
  routes: [ { method, path, handler } ], // mounted under /api/m/<id>/
  screens: [ { id, nav: "Assets", title, entry: "screens/rca.js" } ],
  connectors: [ ... ],
  evals: [ ... ],
}
```

Rules:
- A module imports only from `@novatek/core` and its own folder, never another module or a pack. A test enforces it.
- Cross-module work goes through the core: an action, an event, or an ontology read. Example: Asset Watch (Asset
  Health) raises a finding; Work Pack (Workforce) reacts to the event, not to a function call.
- The agent chain that exists today (Asset Watch → Triage → Work Pack → Parts Readiness → Scheduler) is rebuilt on
  core events, so each link is present only when its module is licensed.

### 6.3 The core

Owns what every customer needs and nothing domain-specific:

- **Ontology store** with provenance, links, search, events and server-side pruning by clearance and zone (`ontology.mjs`).
- **People, roles, clearance, presence, sign-in** (`people.mjs` generic part, `presence.mjs`, `iap.mjs`, `mcp-auth.mjs`).
- **Actions engine**: the typed-action runner, autonomy dial, ceilings, proposals, approvals, reversal (`actions.mjs`,
  generic part only). Module actions plug into it; the engine keeps the single permission check.
- **Agent harness and release**: decision statements, shadow / assisted / bounded, four-eyes promotion, demotion,
  evidence freshness, off switches (`harness.mjs`, `agent-release.mjs`).
- **Audit**: hash-chained, with a record shape aligned to XMPro's six Decision Trace fields (observed, context, action,
  policy, approval, outcome) so every module writes the same thing (`audit.mjs`).
- **Events and clock**: the event bus, SSE, the plant clock and scheduler (`server.mjs` parts, `system.mjs` becomes the
  module host).
- **Saved state** (`state.mjs`, ADR 0001), unchanged in shape.
- **LLM gateway** (`llm.mjs`): Claude via API or Vertex, a customer endpoint, or off.
- **Knowledge graph interface**: memory and Atlas backends, chunks, embeddings, Cypher lint, grading, and the tool
  registry that modules add to (`kg/backend-*`, `kg/chunks`, `kg/embed`, `kg/cypher-lint`, `kg/grade`, `kg/tools` generic part).
- **Connector framework and IT catalogue**: who may use which connector operation, the most an agent may do.
- **Chat front door**: channels, the rule parser, one reply per message (`channels.mjs`, `parse.mjs`).
- **Ask, evidence and context packs**: `answer-evidence.mjs`, `context-pack.mjs`, the vendored skills.
- **MCP server**: exposes whatever graph tools the licensed modules registered (`mcp-server.mjs`).
- **Unified namespace** helper (`uns.mjs`), with site and area names supplied by the pack.
- **Module host and licence check** (new, §6.7).
- **Eval framework** (`evals.mjs` generic part); each module brings its own eval suites.

### 6.3a Base operations (in the core, every customer)

Chosen by Matthew (7 Dec 2026) so that a customer who buys one module gets a complete loop. The core owns these shared
objects and their actions, in industry-neutral words:

- **Alert** and `notify`; **WorkOrder** (create, schedule, close); **Permit and Isolation** with the permit gate;
  **Part, Stock and Reservation**; **Draft and Document**; **Competence** with `qualifies()` and the hazard-to-competence
  map (the map's entries come from the pack).
- Permit Guard, Ask (now the Site Agent's front door), Agent Steward and the agent harness belong here.
- A customer's own maintenance system (CMMS/ERP) stays the system of record where they have one: the base layer syncs
  with it through connectors (the Odoo sync is the first). Without one, the base layer is the record.
- Module agent chains are rebuilt on these objects' events. Asset Health alone: Asset Watch → Triage raises an Alert and
  a WorkOrder; Parts Readiness and Scheduler act on the WorkOrder. Work Pack (Workforce) adds the procedure and safety
  pack when Workforce is licensed.

### 6.4 The modules

Proposed mapping of today's code. The builder confirms each file while moving it and records changes in the plan.

| Module (pain point) | Today's code |
|---|---|
| **Asset Health** (unplanned downtime) | telemetry read and history (`history.mjs`, `timebase/*`), failure-risk and anomaly functions, Asset Watch, Triage, Parts Readiness, Scheduler agents |
| **Root Cause** (the same fault keeps coming back) | `rca.mjs`, process-graph functions, Root Cause agent 20 |
| **Drawings to Twin** (drawings out of date, no usable twin) | `ingest/*`, `drawings/*`, `plant.mjs`, `kg/geometry.mjs`, plant revisions and release actions, `web/plant.js`, `web/twin.js` |
| **Field and Region** (assets spread over a wide area) | `regionview.mjs`, `trackers.mjs`, `scenes.mjs`, `geolive.mjs`, `project-indicators.mjs`, `project-snapshot.mjs`, Geo Watch agent 19, `web/region.js` |
| **Workforce and Procedures** (know-how leaving, skills gaps) | procedures and executions, `brief.mjs`, `copilot.mjs`, `safety.mjs`, Work Pack, Scribe, Procedure Steward, Chat Intake agents, performance |
| **Specs** (conflicting specifications) | `specs.mjs`, Spec Triage agent 22, `connectors/engineering.mjs` |
| **Back-office Agents** (paperwork load) | `studio.mjs`, `templates.mjs`, `digest.mjs`, `recommend.mjs`, `connectors/index.mjs`, `connectors/seed.mjs`, `connectors/odoo.mjs`, `odoo-sync.mjs`, agent 21 |
| **Command Centre** (no single view) | `boards.mjs`, `board-agent.mjs`, `assess.mjs`, `figures.mjs`, `site-agent.mjs`, the console board screens |

Agents not named above (from the builder check): Shift Handover, Technician Copilot and Debrief go to Workforce;
Project Watch to Field and Region; Tag Matcher to Drawings to Twin; Permit Guard, Ask and Agent Steward to the core
(§6.3a); Process Watch, Shift Cover (Reg. 3630) and Drop Pack (Blue Drop) to the Water pack (§6.5). Agents stay
identified by name (`AGS-<slug>`), never by number, because saved autonomy settings are keyed by name.

Dependencies that are real get declared, for example Command Centre `requires: []` but shows tiles from whichever
modules are licensed; Workforce's job brief uses Specs only if Specs is present.

### 6.5 Industry packs

A pack is content plus the few domain functions that only make sense in that industry. It declares what it provides:

```js
export default {
  id: "water", version: "1.0.0", synthetic: true,
  provides: ["processGraph", "layout", "region", "scenes", "procedures", "faultTrees", "designBasis"],
  site: { name: "Riverbend", areas: [...], origin: [-25.86, 28.62] },
  assetTypes: [...], measures: [...], bands: [...],
  seed: generateWorks,                  // today's generate.mjs
  functions: { breakthroughRisk, storageHours },   // water-only maths
  drawings: "data/drawings", evalQuestions: "data/eval-questions.json",
}
```

- **Water** takes `generate.mjs`, `layout.mjs`, `region.mjs` data, `crosswalk.mjs`, `kg/seed.mjs`, `kg/design-basis.mjs`,
  `kg/projects-seed.mjs`, `data/*`, the water-specific functions and SOPs.
- **Mining starter** is small and new: one site, a conveyor, a crusher and a pump with sensors, one fault scenario
  (conveyor idler bearing), one procedure, a process graph of three nodes. It exists to prove the core and two modules
  run without water.
- **Packs may also contribute industry-regulatory behaviour**: agents, actions, hard constraints and screens that only
  make sense under that industry's rules. The Water pack takes Process Watch, Shift Cover (Reg. 3630), Drop Pack (Blue
  Drop), `request_setpoint_change`, `propose_dose_change`, `start_sampling_round`, `submit_compliance_pack`, and the
  `chlorine-propose` and `reg3630-cover` hard constraints, which leave `harness.mjs`. The harness keeps only
  industry-neutral constraints (no control writes, money at propose, the permit holder's own) and accepts more from the pack.
- **Telemetry**: a pack provides a scenario generator (today's `telemetry.mjs` `PROFILE` table moves to the Water pack).
  Demos keep the replay clock (`POST /api/clock/tick`). A real customer runs on wall-clock time; the core gains a
  telemetry ingest endpoint whose store is the Timebase historian (already read by `history.mjs`), so nothing heavy is
  added to the saved-state file.
- A module's `needs` must be met by a licensed pack, or the module refuses to load with a plain message.
- The catalogue marks synthetic packs as synthetic.

### 6.6 Runtimes

All four come from **one image**; the first argument picks the runtime (`node apps/<runtime>`).

1. **Server**: HTTP API (today's `/api`, plus `/api/m/<module>/` for module routes), SSE, MCP, the module host, the
   licence check, and the console's static files. It is the only owner of state.
2. **Agent worker**: runs scheduled agents, AI calls and heavy jobs (drawing intake, embeddings, replays). It reaches
   the core through the **context interface agents already use** (reads through the acting user's view, function
   tools, typed actions under the dial; see the header of `agents.mjs`). That interface gets two adapters:
   in-process (development, demos, small on-prem) and HTTP with a service identity (hosted). Agents cannot tell which
   one they run on, so the harness and audit path are unchanged. Jobs are queued in core state and claimed by the
   worker; no broker.
3. **Site gateway**: runs at the plant. Reads sources through a small driver interface (simulated source and the
   existing Timebase historian reader in v1; OPC UA and MQTT later), buffers to local disk when the link drops,
   and pushes batches to the core's telemetry ingest endpoint over HTTPS, **outbound only**, authenticated by a
   per-site key. Hosted customers run only the gateway on site; on-prem customers run all four.
4. **Console**: today's `web/`, served by the server (§6.9).

### 6.7 Licence and entitlements

- A licence is a small JSON document (customer, deployment `hosted` or `onprem`, modules, packs, expiry) signed with
  NOVATEK's private key (Ed25519, Node's built-in `crypto`). The core verifies it with the public key at start-up,
  offline, so air-gapped sites work.
- No licence, a bad signature or an expired one: the core starts with **only the core** and shows why on the console.
- Roles still decide who may use a module's actions. The licence decides whether the module exists.
- A development licence with every module is generated for tests and demos; it never ships.

### 6.8 Deployment

- **Hosted (default)**: one Google Cloud project per customer, `africa-south1`. `deploy/gcp/front-door.sh` gains the
  worker as a second Cloud Run service and the licence as a Secret Manager secret; IAP, budget and uptime alert stay.
  The gateway ships to the site as the same image with a site key.
- **On-prem**: `deploy/onprem/docker-compose.yml` with server, worker and gateway (Neo4j optional), a volume for
  saved state, the licence file mounted read-only, and Claude off unless the customer sets an endpoint.
- Both use the same image tag. A release is one image plus the pack and module versions it contains.

### 6.9 Console

- One shell (rail, header, Ask, Acting as). The navigation is built from the screens the licensed modules register.
- `web/app.js` and friends (about 5,400 lines) split into a shell plus one screen folder per module, loaded as ES
  modules. The look stays the NOVATEK design system; no framework is introduced.
- A screen from an unlicensed module is never served, not just hidden.

### 6.10 Versions and compatibility

- The core uses semver. Each module states the core range it needs; each pack states the modules it was made for.
- At start-up the host checks the licence, core range, `requires` and `needs`, then loads modules in dependency order.
  Any failure stops that module (not the whole system) and is shown on the console and in the log.

### 6.11 Testing

Existing tests move with their code and keep passing. New tests:
- **Core is industry-free**: a test fails if core source contains pack vocabulary (asset ids, tag patterns, place
  names, "filter", "clarifier", "chlorine" and similar, from a list kept in the test).
- **Import boundaries**: modules import only the core and themselves; the core imports no module or pack.
- **Each module alone**: a matrix boots the core with the Water pack and one module at a time and runs that module's tests.
- **Licence**: unlicensed modules have no routes, tools, agents or screens; bad or expired licences fall back to core only.
- **Mining starter**: Asset Health raises the idler-bearing finding and Root Cause names it, with no water module or pack loaded.
- **Gateway**: buffered batches arrive once and in order after a simulated outage.
- **Compose smoke test**: the on-prem stack starts and serves `/api/health` (run in CI or by hand on the dev box).
- **Journeys**: J1 to J34 walked once at the end with every module licensed.

### 6.12 Order of work

Each step keeps every test green and is its own plan or plan section:
1. Workspace skeleton; move the leaf core files (ontology, audit, llm, parse, uns, kg backends, ingest readers).
2. **Invert the registries**: actions, agents and graph tools become registries that modules fill. Break the three
   import cycles found on 7 Dec (actions with context-pack, agents with kg/tools, actions with harness). This is the
   hardest step.
3. Extract the Water pack (generator, layout, region, data, water-only functions).
4. Move modules one at a time, starting with the least coupled (Specs, Root Cause), ending with Workforce and Command Centre.
5. Licence and module host checks.
6. Site gateway with the simulated source and the historian reader, and the core's telemetry ingest endpoint.
7. Console split by module.
8. Deployment: compose file and the extended Cloud Run script.
9. Mining starter pack and its tests.

### 6.13 v1 runtime scope and saved state (after the builder check)

- v1 ships **three** runtimes from one image: server (with console), site gateway, and the agent context interface
  ready for a worker. The separate worker is a later project. On Cloud Run a polling worker cannot scale to zero, so it
  needs its own trigger design then.
- The demo state is synthetic and may be reset by the restructure; `loadState`'s format check gets a version bump.
- The audit record gains a versioned shape for new records (the six Decision Trace fields); existing records keep
  verifying under the v1 rules, so the chain is never rewritten.
- Work starts from `main` after both open branches are merged (§7). Other branches freeze until step 2 lands.
- The "core is industry-free" word test matches whole identifiers and domain terms, not JavaScript (`.filter(` stays legal).

## 7. Decided by Matthew

- Why: sell modules separately to other industries, each aimed at a pain point a sector wants fixed first, then expand.
- Water stays the main focus and first pack; the design must apply across the industrial sector.
- Hosting: hosted by default, with an on-prem option (approach C's deployment).
- Architecture: approach C, a shared core with plug-in modules and separate runtimes.
- A base operations layer in the core that every customer gets (§6.3a).
- One site and one pack per instance in v1.
- Merge `feat/gcp-front-door` and `feat/site-agent-floor-story` into `main` before the restructure.
- Approved the design ("go ahead", 7 Dec 2026); the builder-check answers above were added after.

## 8. Calls made by Claude (Matthew to check)

- Module list and names in §6.4, named after pain points.
- One instance per customer; no shared multi-customer instance.
- A thin Mining starter pack as the proof of an industry-free core, rather than leaving the second industry for later.
- No message broker or per-module databases; jobs queued in core state.
- One image for all runtimes; licence signed with Ed25519 and checked offline.
- Building Ops OS moves onto the core in a later project; its Postgres and PostGIS data foundation is not adopted here.
- The audit record aligns to XMPro's six Decision Trace fields.
- No pricing in this design.
- The agent worker deferred; v1 keeps agents in the server behind the context interface (§6.13).
- Packs carry their industry's regulatory agents, actions and hard constraints (§6.5).
- Real-customer telemetry stored in the Timebase historian; demos keep the replay clock (§6.5).
- Unplaced agents assigned as listed in §6.4; agents keyed by name.
- Demo state may be reset; audit records versioned, never rewritten (§6.13).

### Calls made by Claude (Plan 2)

Made while planning and building the first two modules (Specs, Root Cause). The scope call R1 is under §9.

- **R2 Modules pass the water-word test.** §6.11 requires it of the core only, but §6.5's Mining proof needs it and water text left in a module would be moved twice. Industry facts come from the pack's `profiles`, keyed by module id. Cost: about 30 lines of profile per module.
- **R3 The process graph goes to the core, not to Root Cause** (a deviation from the §6.4 row). Five areas and the server use it and modules may not import each other. The generic walk is `packages/core/process-graph.mjs`; the water-only `travelWindow` and its residence-time table are the Water pack's, registered as a function. The public `mode: "backwash"` value stays, turned into the core's `{ intermittent: true }` by thin wrappers in `src/functions.mjs`.
- **R4 Corrections go to the core's base operations** (a deviation from the §6.4 row). `correctionsFor`, `specsWithLatest` and `record_correction` are read by Workforce and Specs alike. The site manager's role is `SITE.managerRole` (Water: `works_manager`), not a literal. `record_correction` is now owned by core-base-ops, not legacy.
- **R5 Evals stay in `src/evals.mjs`**, and the `RUN_SCOPE` entry for Root Cause stays in legacy.
- **R6 The module matrix checks loading, not agent runs.** A Specs run alone needs Back-office's connectors and a Root Cause run needs a released plant model; agent behaviour is pinned by each module's own tests with stub contexts and by the whole-system tests in `test/`.
- **R7 The old HTTP paths stay as aliases of the module routes** (`/api/assets/:id/specs`, `/recheck-specs`, `/api/rca`, `/api/rca/:id`) until the console split; the same handlers answer, and a missing module answers 404 `the <module> module is not loaded`. Checked against `main` at `ea93d1f` (same seed, viewer P-001): the agent names, action ids, route table (less `/api/m/…` and `/api/modules`), the DP-2 specs JSON and the F07 root-cause report are identical; the AgentSpec seed order differs, because modules load before legacy.
- **Execution rulings.** P1: the retired-ids scan covers `packages/modules` only once the folder exists. P2: a test may also change for a path rewrite by `scripts/mv.mjs` or a lookup-by-id fix (the Recommender pin `AGENT_SPECS[20]` became a lookup by name). The `src/register.mjs` export is `MODULE_LOAD`, not `MODULES`, so it never shadows the core's module status map. A module that takes over a legacy agent or action removes it from legacy in the same commit, or start-up throws. The Task 6 test for the front-door script builds from `front-door.env.example` with fake values rather than following the live file. The Task 2 clash test uses ids `t2-first` and `t2-second` because the registry is process-wide.

## 9. Left to the builder

- The exact split of `actions.mjs`, `agents.mjs`, `functions.mjs` and `kg/tools.mjs` into core and module parts.
- File-by-file confirmation of the §6.4 mapping.
- Package names, the job-queue shape in saved state, the worker's polling interval, the gateway's buffer format.
- How module screens register their routes in the console's hash router.

### Re-deferred by Plan 2 (R1)

Plan 2 was the carry-over list, module loading, Specs and Root Cause. Left for Plan 3 or later, by name:

- The licence (§6.7).
- Console screens and the manifest's `screens` field (§6.9); module routes sit under `/api/m/<id>/…` and the console still uses the old paths.
- The other six modules.
- Moving `state.mjs`, `context-pack.mjs`, `agent-release.mjs`, `answer-evidence.mjs`, `site-agent.mjs` and `createKgTools` into the core (Plan 1).
- Command Centre's board registrations (Plan 1).
- "Each pack states the modules it was made for" (§6.10).
- The manifest's `ontology`, `connectors` and `evals` fields.
- A generic agent scheduler; only Spec Triage's plant-day schedule moved. A schedule with `atStart` runs once at start whatever its `every`; only `every: "plant-day"` runs again on each plant day; any other `every` never reruns.
- Modules are imported statically in `src/register.mjs`, so a module that throws while being imported still stops start-up; the §6.10 isolation covers load-time checks only. Before any optional or third-party module, `register.mjs` moves to dynamic import with try/catch.
- `releasedOkf` in `packages/core/procedures.mjs` still sets `role: "works_manager"`; take it from `SITE.managerRole` in Plan 3.

Carried to the Mining starter pack:

- The Specs agent spec keeps the Water pack's person ids as owner (`P-002`) and approver (`P-001`).
- The "Engineering" folder paths and the sheet's "updated" header are in Specs' code, not its profile.
- Root Cause's lookback, baseline and plume windows are module constants, and the profile's `source` is required while `cycle` and `plume` are optional.
