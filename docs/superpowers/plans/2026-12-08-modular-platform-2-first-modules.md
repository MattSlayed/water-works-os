# Modular platform, Plan 2: first modules — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close Plan 1's carry-over list, teach the core host to load modules (manifest, `requires`/`needs`, routes under `/api/m/<id>/`, failure of one module never stops the others), and move the first two modules, Specs and Root Cause, into `packages/modules/`, industry-free, with `npm start` on :8830 behaving as before.

**Architecture:** A module is the existing extension object plus §6.2 metadata, loaded by a new `loadModules` in `packages/core/host.mjs` after the core's base operations and the pack, and before the legacy extension, still as an import side effect of `src/register.mjs`. Whatever a module needs from an industry (a mailbox, a sensor id, a duty cycle, a word for what flows) comes from the pack through a new `profiles` registry, so module code passes the same water-word test as the core. Old HTTP paths stay as aliases to the module routes, so `web/` does not change in this plan.

**Tech Stack:** Node 22 ES modules, npm workspaces, `node:test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-07-modular-platform-design.md` (§6.2 manifest, §6.4 modules, §6.5 packs, §6.10 versions, §6.11 testing, §6.12 step 4). Plan 1: `docs/superpowers/plans/2026-12-07-modular-platform-1-foundation.md`. Recon notes (paths and line numbers this plan cites): `.superpowers/sdd/2026-12-08-modular-platform-2-first-modules/recon/` (copy of the 8 Dec recon; see Task 0).

## Global Constraints

- Every existing test stays green after every task: `npm test` (1,911 tests at `ea93d1f`). A test may change only where this plan says so.
- A module imports only `@novatek/core` (and `@novatek/core/*`), `node:` built-ins and files inside its own folder. Never `src/`, a pack or another module (§6.2). `src/` and `apps/` may import a module.
- Module source (non-test `.mjs` under `packages/modules/`) carries no water word: it passes the `TERMS`/`IDENTS` scan of `packages/core/test/industry-free.test.mjs`. Never narrow those lists to make a task pass.
- The core carries no water word and imports no module or pack (Plan 1 rules, unchanged).
- Agents are keyed by name (`AGS-<slug>`), never by number (§6.4).
- Modules declare `core: "^0.1.0"` (the core is `0.1.0`; the spec's `^1.0.0` example would refuse to load).
- One failing module stops only itself: it registers nothing, the rest load, and the failure is logged and shown by `GET /api/modules` (§6.10).
- `src/register.mjs` keeps registering everything at import, so the pinned counts hold: `AGENT_SPECS.length === 24`, 84 actions, `"24 84"` (`test/catalogue.test.mjs:90-96`).
- Files move with `node scripts/mv.mjs` (history follows), after Task 1's fixes.
- Never stage or commit `deploy/gcp/front-door.env`. Commit messages end with the two attribution lines the session gives.
- Plain words in comments and messages; no new framework in `web/`.

## Review Focus

1. **A module that fails half-way** (a clashing action after a good one) must leave no trace in any registry, and the next module must still load. Pinned in Task 2 and Task 7.
2. **A chain to an agent whose module is absent** (Maintenance Triage → Root Cause) must skip the link, not fail the run. Pinned in Task 7.
3. **Old paths after the move** (`/api/assets/:id/specs`, `/recheck-specs`, `/api/rca`, `/api/rca/:id`) must answer exactly as before, and answer 404 with a plain reason when the module is not loaded. Pinned in Tasks 10 and 11.
4. **A truncated or `null` state file** must be set aside and the server must start fresh, never crash-loop on Cloud Run. Pinned in Task 4.
5. **Load order changes the context-pack hash**: after Task 4 the hash must not depend on registration order. Pinned in Task 4 (two orders, one hash).

## Rulings made while planning (spec §9 leaves these to the builder)

- **R1 Scope.** Plan 2 = carry-over list + module loading + Specs + Root Cause. Re-deferred by name: the licence (§6.7, Plan 3); console screens and the `screens` field (§6.9); the other six modules; moving `state.mjs`, `context-pack.mjs`, `agent-release.mjs`, `answer-evidence.mjs`, `site-agent.mjs` and `createKgTools` into core (Plan 1 :41, :932); Command Centre's board registrations (Plan 1 :933); "each pack states the modules it was made for" (§6.10); the manifest's `ontology`, `connectors` and `evals` fields; a generic agent scheduler (only Spec Triage's schedule moves, Task 7). Cost if wrong: these move to Plan 3.
- **R2 Modules pass the water-word test.** The spec only requires it of the core, but §6.5's Mining proof needs it, and moving water text into a module would be moved twice. Industry facts come from the pack's `profiles`. Cost: about 30 lines of profile per module.
- **R3 The process graph goes to core, not to Root Cause** (§6.4 maps it to Root Cause). Five areas and the server use it, and modules may not import each other. The generic walk (`graphFrom`, `upstreamOf`, `downstreamOf`, `processPaths`, `onsetMinute`) becomes `packages/core/process-graph.mjs`; the water-only `travelWindow` and its residence-time table go to the Water pack as a registered function. The public `mode: "backwash"` value stays: `src/functions.mjs` keeps thin wrappers that turn it into the core's `{ intermittent: true }`.
- **R4 Corrections go to core base operations.** `correctionsFor`, `specsWithLatest` and `record_correction` are read by Workforce and Specs alike. The site manager's role comes from `SITE.managerRole` (Water: `works_manager`), not a literal.
- **R5 Evals stay in `src/evals.mjs`** (recon critic C7, option a). The `RUN_SCOPE` entry for Root Cause stays in legacy.
- **R6 The matrix checks loading, not agent runs.** A Specs run alone needs Back-office's connectors and a Root Cause run needs a released plant model (Drawings to Twin); agent behaviour is pinned by each module's own tests with stub contexts and by the whole-system tests in `test/`.
- **R7 Old HTTP paths stay as aliases** of the module routes until the console split.

---

### Task 0: Workspace for this plan

**Files:** Create: `.superpowers/sdd/2026-12-08-modular-platform-2-first-modules/recon/*.md` (git-ignored)

- [x] **Step 1:** Create a worktree on branch `feat/modular-2` from `main` at `ea93d1f` (superpowers:using-git-worktrees), run `npm install` and `npm test`. Expected: 1,911 pass.
- [x] **Step 2:** Copy the recon reports (`host.md`, `specs.md`, `rca.md`, `carry1.md`, `carry2.md`, `tests.md`, `critic.md`) from the session scratchpad into the folder above. Line numbers in them are for `ea93d1f`.

---

### Task 1: Move tooling and guards that would pass vacuously

**Files:**
- Modify: `scripts/mv.mjs` (`:17`, `:21`, `:23`, `:43-44`, `:130`, `:157`, `:163-168`), `test/mv.test.mjs`
- Modify: `packages/core/test/cycles.test.mjs` (`:35`, `:41-42`), `test/retired-ids.test.mjs` (`:12`, `:17`), `packages/core/test/boundaries.test.mjs` (`:35-49`)

**Interfaces:** Produces `coreBad(i)` and `packBad(file, i)` predicates exported from `boundaries.test.mjs` (Task 10 adds `moduleBad`).

- [x] **Step 1: Write the failing tests** in `test/mv.test.mjs`:
  - `refsOf` finds `` await import(`../src/${n}.mjs`) `` as kind `dynamic` with prefix `../src/`.
  - `refsOf` finds `/* x */ import { y } from "../../src/state.mjs"`.
  - `refsOf` finds `path.join(import.meta.dirname, "..", "web")` and a named `join(ROOT, "src", "kg", "tools.mjs")` where `ROOT = path.resolve(<dirname>, "..")`.
  - `rewrite` keeps `from "@novatek/core"` bare when the importer moves into a pack (today it becomes `@novatek/core/index.mjs`).
  - A dry move of `skills/` leaves `test/mv.test.mjs` unchanged (its fixtures are strings).
- [x] **Step 2:** In `packages/core/test/cycles.test.mjs`, `joined` and the closure guard first `assert.ok(NODES.has(f), `${f} moved: re-point this guard`)` for every named file. In `test/retired-ids.test.mjs:12` skip `node_modules` beside `vendor`, and add `packages/modules` (non-test `.mjs`) to the `:17` list. In `boundaries.test.mjs`, lift the rules at `:37` and `:44-46` into exported `coreBad(i)` and `packBad(f, i)`, and add one self-check test: a core `../../src/x.mjs` import, a pack `@novatek/pack-other` import and a pack shim import are each flagged.
- [x] **Step 3:** Run `node --test test/mv.test.mjs packages/core/test/cycles.test.mjs packages/core/test/boundaries.test.mjs test/retired-ids.test.mjs`. Expected: the new mv cases FAIL; the rest pass.
- [x] **Step 4:** Fix `scripts/mv.mjs`: skip `test/mv.test.mjs` from the scanned files; the dynamic-import pattern accepts a backtick specifier up to its first `${`; the static pattern allows a leading `/* … */`; path bases include `import.meta.dirname` and a `const X = path.resolve(<base>, "..")` or `fileURLToPath(new URL("..", import.meta.url))` with a `..` offset; `join(`/`resolve(` count when imported from `node:path`; `:130` emits the bare package name when the new target is `<pkg>/index.mjs`. After the rewrite loop, print one warning line for each `(join|resolve)\((ROOT|REPO)\s*,\s*"<first segment of a moved path>"` left unrewritten.
- [x] **Step 5:** Run the four files, then `npm test`. Expected: all pass.
- [x] **Step 6: Commit** `fix(tools): mv.mjs reads every import form and spares its fixtures; guards fail when a named file moves`

---

### Task 2: The host loads an extension all or nothing; reserved and vendor names

**Files:**
- Modify: `packages/core/registry.mjs`, `packages/core/host.mjs`, `packages/core/actions.mjs:8,262`, `packages/core/base-ops/actions.mjs:7,21,34,41`, `packages/core/base-ops/write.mjs:120,136`, `src/legacy-extension.mjs`, `src/kg/tools.mjs:429-430`
- Test: `packages/core/test/registry.test.mjs`, `test/kg-registry.test.mjs`

**Interfaces:**
- Produces: `clash(kind: string, key: string, value: any): string | null` (the owner already holding `kind/key` with a different value) in `registry.mjs`.
- Produces: `SYSTEMS` record and registry kind `system`; extension field `systems: { [id]: displayName }`.
- `loadExtensions(exts)` keeps its contract (throws on error) but now checks every entry of an extension before registering any.

- [x] **Step 1: Write the failing tests** in `registry.test.mjs`:
  - `an extension with a bad unit registers nothing`: an extension with one action `t2_ok` and `units: [""]` throws, and afterwards `ACTIONS.t2_ok === undefined`.
  - `an extension that clashes on its second entry registers nothing`: first load `{ id: "a", actions: { t2_x: X } }`, then `{ id: "b", actions: { t2_y: Y, t2_x: Z } }` throws `action t2_x registered by a and b`, and `ACTIONS.t2_y === undefined`.
  - `an extension without a string id is refused` (`{ actions: {} }` throws).
  - `core alone knows no system of record`: with only base-ops loaded, `Object.keys(SYSTEMS)` is `[]`.
- [x] **Step 2:** In `test/kg-registry.test.mjs`, beside the `cypher` case: registering a graph tool named `get_context` throws `graph tool get_context is a built-in tool name`.
- [x] **Step 3:** Run both files. Expected: the new cases FAIL.
- [x] **Step 4:** Implement. `host.mjs`: split into `entriesOf(ext)` (returns `[kind, key, value][]`; throws on a missing id, a bad unit, a duplicate key inside the extension, or `clash(...)`) and an apply loop; validation of `units` moves before any `register`. Add `["systems", "system"]` to `RECORDS`. `registry.mjs`: `SYSTEMS = Object.create(null)`, sink `system`, export `clash`. `write.mjs:120` keeps only `SYSTEM_ACTIONS`; its readers import `SYSTEMS` from `registry.mjs`. `src/legacy-extension.mjs` registers `systems: { ODOO: "Odoo" }`. `src/kg/tools.mjs:430` reserves `["cypher", "get_context"]`; reword the core comments that name Odoo to "a system of record".
- [x] **Step 5:** Run both files, then `npm test`. Expected: all pass (`src/odoo-sync.mjs:216` still calls `asSystem(..., "ODOO")` and works because legacy registers it).
- [x] **Step 6: Commit** `fix(core): an extension registers all or nothing; get_context reserved; the system-of-record names come from extensions`

---

### Task 3: Empty `PACK_LEGACY_ALLOWED`

**Files:**
- Create: `packages/core/stats.mjs`, `packages/core/procedures.mjs`, `packages/core/plant-ids.mjs`, `packages/packs/water/scenes.mjs`
- Move: `src/kg/geometry.mjs` → `packages/packs/water/kg/geometry.mjs` (with `scripts/mv.mjs`)
- Modify: `src/functions.mjs`, `packages/packs/water/functions.mjs`, `packages/packs/water/index.mjs:15`, `packages/packs/water/{actions,agents,generate}.mjs`, `packages/packs/water/kg/{seed,projects-seed}.mjs`, `packages/core/base-ops/write.mjs`, `src/actions-legacy.mjs:219-227`, `src/scenes.mjs`, `src/plant.mjs:25,32-33`, `packages/core/test/boundaries.test.mjs:11-16,45,64-66`

**Interfaces:**
- `packages/core/stats.mjs` exports `clamp01, mean, std, tail, head, slope, median` (same bodies as `src/functions.mjs:7-19,112`). Not registered as functions.
- `packages/core/procedures.mjs` exports `currentProcedure, stepRequires, staleAfter, isStale, reviewEvent, releasedOkf` (bodies from `src/functions.mjs:64-70,178-183`).
- `packages/core/plant-ids.mjs` exports `currentPlantModel(ont)`, `plantId(modelId, kind, tag)` and the `KIND` map (from `src/plant.mjs:25,32-33`).
- `packages/core/base-ops/write.mjs` gains `openExecution` (from `src/actions-legacy.mjs:219-227`).
- `packages/packs/water/functions.mjs` gains `isAnalyser`; the pack's `functions:` lists it. `packages/packs/water/scenes.mjs` exports `makeScenes` and the constants only it uses.

- [x] **Step 1: Write the failing test:** in `boundaries.test.mjs` replace the "exactly the four" test with `packs import nothing outside their folder and core`: every pack import is inside its pack, `@novatek/core[/…]` or `node:`. Delete `PACK_LEGACY_ALLOWED` and the `||` clause at `:45`.
- [x] **Step 2:** Run it. Expected: FAIL naming the six pack imports that carry `// Plan 2:`.
- [x] **Step 3:** Move each helper to the file named above. `src/functions.mjs` imports the stats helpers and re-exports `currentProcedure, stepRequires, staleAfter, isStale, reviewEvent, releasedOkf` and `isAnalyser` (so legacy still registers the same function objects and every `src/` importer keeps working). `src/plant.mjs` and `src/actions-legacy.mjs` re-export what moved out of them. Pack files import from core. The pack's duplicate `clamp01, mean, tail, slope` go; it imports `stats.mjs`.
- [x] **Step 4:** Run `npm test`. Expected: all pass, including `industry-free.test.mjs` (if a moved helper carries a water word, it belongs in the pack instead: move it there).
- [x] **Step 5: Commit** `refactor: the pack imports only core; shared helpers move to core, Riverbend scenes and geometry to the pack`

---

### Task 4: Saved state, seeding and the context-pack hash

**Files:**
- Modify: `src/state.mjs:67-75`, `packages/packs/water/generate.mjs:10,565`, `src/system.mjs:32`, `src/context-pack.mjs:148-151`, `docs/CLOUD-RUN.md` (recovery text)
- Test: `test/state-v2.test.mjs`, `test/phase-h-packs.test.mjs`, `test/generate.test.mjs`

**Interfaces:** `loadState(file, seed, pack, { setAside })`: with `setAside`, an unreadable file (bad JSON, or JSON that is not an object) is renamed to `${file}.corrupt.bak` and `null` is returned; without it, it throws and the file stays.

- [x] **Step 1: Write the failing tests:**
  - `state-v2.test.mjs`: a file holding `{"seed":` and one holding `null`, each with `setAside: true` → returns `null`, the `.corrupt.bak` exists, the original is gone; the same without `setAside` throws and the file is unchanged.
  - `generate.test.mjs`: `generateWorks(7)` holds no `AgentSpec`; `createSystem({ seed: 7 })` holds one `AgentSpec` per `AGENT_SPECS` entry (24), each with prov `SYNTH-HARNESS` as before.
  - `phase-h-packs.test.mjs`: `packHash(buildPack(ont))` is the same when `HARD_CONSTRAINTS`, `VERIFIERS`, `HAZARD_COMPETENCE` and `TRADE_FOR` are filled in two different orders (build the second by copying, reversing, and calling `buildPack` on it; restore after).
- [x] **Step 2:** Run the three files. Expected: the new cases FAIL.
- [x] **Step 3:** Implement: the set-aside branch in `loadState` (rename, never delete; one `console.warn` line); delete `generate.mjs:565` and its `AGENT_SPECS` import, and seed the specs in `createSystem` right after `pack.seed(seed)` with the same object shape `add()` produced; sort constraints by id, verifiers, and the keys of the two records in `packSources`.
- [x] **Step 4:** Run `npm test`. Expected: all pass. A test that indexed `ont.list()` by position and moved because AgentSpecs now come last is fixed by looking objects up by id, never by changing the order back.
- [x] **Step 5:** Add to `docs/CLOUD-RUN.md` under "Start over": a corrupt state file is set aside as `.corrupt.bak`; and a release note: after this deploy the context pack shows "behind" once, so an engineer proposes and the works manager releases the next version (Agents → Connect an assistant).
- [x] **Step 6: Commit** `fix(state): an unreadable state file is set aside, not crash-looped; the host seeds agent statements; the context-pack hash ignores load order`

---

### Task 5: Read the pack's data from its manifest

**Files:** Modify: `apps/server/server.mjs:101,455,657,668`, `src/plant.mjs:12`, `scripts/kg/eval-claude.mjs:24,26`, `scripts/live/run.mjs:446`. Test: `test/server.test.mjs`

- [x] **Step 1: Write the failing test** in `test/server.test.mjs`: the server source names no path under `packages/packs/water/data` (`assert.doesNotMatch(readFileSync(server.mjs), /packs\/water\/data/)`), and the same for `src/plant.mjs`.
- [x] **Step 2:** Run it. Expected: FAIL.
- [x] **Step 3:** Use `new URL(<file>, PACK.dataDir)`, `new URL(<file>, PACK.drawings)` and `PACK.evalQuestions`. The server and scripts take `PACK` from `src/register.mjs`; `src/plant.mjs` imports the manifest directly (`import water from "@novatek/pack-water"`), because importing `register.mjs` from it would make a cycle (`cycles.test.mjs`). The generators under `scripts/` that write into the pack keep their paths.
- [x] **Step 4:** Run `npm test`. Expected: all pass.
- [x] **Step 5: Commit** `refactor: the server and scripts read Riverbend files through the pack manifest`

---

### Task 6: The deleted Google Cloud project leaves the live docs and tests

**Files:** Modify: `deploy/gcp/front-door.env.example`, `deploy/gcp/mcp-carveout.sh:6`, `docs/CLOUD-RUN.md`, `docs/MCP-CONNECT.md:109`, `docs/adr/0001-stack-decision.md:48` (append only), `test/front-door-script.test.mjs`, `test/phase-h-mcp.test.mjs`. Never `deploy/gcp/front-door.env`.

- [x] **Step 1:** `test/front-door-script.test.mjs`: pin `PROJECT: "novatek-wateros-prod"` in the env it builds (`:21`), so it never follows the uncommitted live file; replace `se-project-49281` with `novatek-wateros-prod` and the fake project number with `628717288701` in its assertions. Same replacements in `test/phase-h-mcp.test.mjs:373-390`. Run both: pass.
- [x] **Step 2:** Replace the old project id, bucket, URL and project number in the example env comments, the carve-out usage line, `docs/CLOUD-RUN.md` and `docs/MCP-CONNECT.md` (values: project `novatek-wateros-prod`, number `628717288701`, URL `https://water-works-os-628717288701.africa-south1.run.app`, bucket `novatek-wateros-prod-water-works-os-state`). Reword `CLOUD-RUN.md:97` as general guidance for a project with no organisation. In the example env, remove the old billing account id and the personal address from the comments (the repository is public). Append to the ADR note: `*2026-12-08:* hosting moved to novatek-wateros-prod; Claude still on the Anthropic API.` Leave `docs/superpowers/plans/2026-11-07-gcp-front-door.md` as history.
- [x] **Step 3:** `git grep -n se-project-49281 -- . ':!docs/superpowers/plans' ':!docs/adr' ':!deploy/gcp/front-door.env'` → no output. `npm test` passes.
- [x] **Step 4: Commit** `docs: name the business project in the runbooks and tests; drop personal details from the example env`

---

### Task 7: The host loads modules

**Files:**
- Create: `packages/core/version.mjs`, `packages/core/test/modules.test.mjs`, `packages/core/test/fixtures/modules/*.mjs` (toy modules)
- Modify: `packages/core/registry.mjs`, `packages/core/host.mjs`, `packages/core/index.mjs`, `packages/core/runtime.mjs:173`, `apps/server/server.mjs` (after the `routes` literal closes at `:1045`; `:1047-1079`), `src/register.mjs`
- Test: `apps/server/test/modules-api.test.mjs`, `packages/core/test/runtime-registry.test.mjs`

**Interfaces (Produces):**
- `CORE_VERSION = "0.1.0"` in `version.mjs` (a test pins it equal to `packages/core/package.json`).
- `satisfies(range: string, version: string): boolean` in `host.mjs`: caret ranges only (`^x.y.z`); 0.x carets keep the minor (`^0.1.0` takes `0.1.5`, not `0.2.0`); anything else is `false`.
- Registry kinds and stores: `route` → `ROUTES: { module, method, path, handler }[]`; `schedule` → `SCHEDULES: { module, id, every: "plant-day", atStart: boolean, run(sys) }[]`; `profile` → `PROFILES[moduleId]`. Extension fields: `routes`, `schedules`, `profiles` (a pack's `profiles` is keyed by module id).
- `loadModules(mods: Manifest[], { pack, coreVersion = CORE_VERSION }): { loaded: string[], failed: { id, reason }[] }` and `MODULES: Map<id, { manifest, status: "loaded"|"failed", reason }>` in `host.mjs`, exported from `@novatek/core`.
- Manifest: `{ id, version, core, name, painPoint, requires: string[], needs: string[], actions?, agents?, functions?, graphTools?, routes?, schedules? }`. `id` matches `/^[a-z][a-z0-9-]*$/`. Route: `{ method: "GET"|"POST"|"PUT"|"DELETE", path: "/…" (no `..`), handler(req) }`, where `req = { sys, viewer, params: string[], url: URL, body: () => Promise<object> }`; a handler throws an `Error` with `.status` for an HTTP error.
- Route key `"<module> <METHOD> <path>"`; schedule key `"<module> <id>"`.
- Server: `viaModule(module, method, path)` returns a route handler that finds the module's entry in `ROUTES` at request time and calls it, or throws 404 `the <module> module is not loaded`; Tasks 10–11 use it for the old paths.
- Server: `GET /api/modules` → `[{ id, name, painPoint, version, status, reason }]` for any signed-in viewer; module routes at `/api/m/<id><path>` (`:name` segments become `params`); schedules run once at `createServer` when `atStart`, and on each plant-day change in `tick`.
- `src/register.mjs`: `loadExtensions([coreBaseOps, water]); export const MODULE_LOAD = loadModules([], { pack: water }); loadExtensions([legacy]); export const PACK = water;` (Tasks 10–11 fill the list).

- [x] **Step 1: Write the failing tests** in `packages/core/test/modules.test.mjs` (each test in a child process, the pattern of `core-alone.test.mjs:10-23`, because registries are process-wide):
  - `satisfies`: `^0.1.0` takes `0.1.0` and `0.1.9`, refuses `0.2.0` and `1.0.0`; `^1.2.0` takes `1.9.0`, refuses `2.0.0` and `1.1.9`; `>=1.0.0` is refused.
  - `a good module loads and its routes are stamped`: toy `good` with one action, one agent, one route → `loaded: ["good"]`; `ROUTES[0].module === "good"`; `MODULES.get("good").status === "loaded"`.
  - `one failing module stops only itself`: toy modules `clash` (second action clashes with `good`'s), `needy` (`needs: ["noSuchThing"]`), `child` (`requires: ["clash"]`), `old` (`core: "^9.0.0"`), `bad-route` (path `/../x`), plus `good` → `loaded: ["good"]`; each other id is in `failed` with a reason naming the cause (`action …`, `needs noSuchThing, which the pack does not provide`, `requires clash, which did not load`, `core ^9.0.0 does not match 0.1.0`, `route path …`); the registries hold nothing from them.
  - `requires orders the load and a cycle fails both`: `b` requires `a`, listed `[b, a]` → loaded `["a","b"]`; `x`↔`y` → both failed `requires … (cycle)`.
  - `duplicate ids fail the second`.
- [x] **Step 2:** In `runtime-registry.test.mjs`: an agent that returns `[{ agent: "Absent", scope: {} }]` completes, the chain skips the link, and the run's reasoning holds `Absent is not loaded; the chain stops here.`
- [x] **Step 3:** `apps/server/test/modules-api.test.mjs`: boot `createSystem` + `createServer` on port 0 and `GET /api/modules` → `[]` (no module yet) with status 200.
- [x] **Step 4:** Run the three files. Expected: FAIL.
- [x] **Step 5:** Implement as the interfaces say. `loadModules` order: shape check → duplicate id → `core` range → `needs ⊆ pack.provides` → topological order by `requires` (a missing, failed or cyclic requirement fails the module) → `loadExtensions([manifestWithStampedRoutesAndSchedules])` in a `try`, recording failures; one `console.error` line per failure. Runtime `:173`: skip `x` when `!specs.has(x.agent)` and push the reasoning line. Server: push mounted module routes into `routes` after `:1045`; add `GET /api/modules`; run `SCHEDULES` as above (the existing Spec Triage calls stay until Task 10).
- [x] **Step 6:** Run the three files, then `npm test`. Expected: all pass.
- [x] **Step 7: Commit** `feat(core): modules load with requires, needs and a core range; one failure stops only that module; routes mount under /api/m`

---

### Task 8: The process graph moves to core; the travel window to the pack

**Files:**
- Create: `packages/core/process-graph.mjs`, `packages/core/test/process-graph.test.mjs`
- Modify: `src/functions.mjs:185-276`, `packages/packs/water/functions.mjs`, `packages/packs/water/index.mjs:15`, `src/plant.mjs:10,27-30`

**Interfaces:**
- `packages/core/process-graph.mjs` exports `graphFrom(objects)`, `upstreamOf(id, g, { depth = 20, intermittent = false })`, `downstreamOf(id, g, opts)`, `processPaths(from, to, g, { limit = 10, depth = 20, intermittent = false })`, `onsetMinute(values, { baseline = 120, rel = 0.25, period })`, `processEdges(ont)` (from `src/plant.mjs:27-30`). Same results as today; `intermittent: true` is today's `mode: "backwash"`.
- `packages/packs/water/functions.mjs` exports `travelWindow(path, g, { flowMlD = CAPACITY_MLD, lagMin = 0 })` with the residence-time table; the pack's `functions:` registers it, so `FUNCTIONS.travelWindow` exists whenever Water is loaded.
- `src/functions.mjs` keeps exporting `graphFrom, onsetMinute` (re-exported), `upstreamOf, downstreamOf, processPaths` as wrappers mapping `mode === "backwash"` to `{ intermittent: true }`, and `travelWindow` re-exported from the pack (like `breakthroughRisk`).

- [x] **Step 1: Write the failing test** `process-graph.test.mjs`: a hand-built graph of four Structures, one MachinePlacement, flow Lines with splits, one injection Line, one `intermittent` Line and one recycle Line (generic ids `STR-A…`). Assert the upstream shares, that the intermittent line is walked only with `intermittent: true`, that the recycle node is marked and not crossed, the two paths found, and `onsetMinute` on a step series (index of the step) and on a periodic series with `period`. Port the assertions of `test/graph.test.mjs` that need no Water data.
- [x] **Step 2:** Run it. Expected: FAIL (file missing).
- [x] **Step 3:** Move the code; comments use neutral words (the word test runs on core). `processEdges` moves with `currentPlantModel` (Task 3's `plant-ids.mjs`).
- [x] **Step 4:** Run `npm test`. Expected: all pass; `test/graph.test.mjs`, the kg tool tests and `/api/plant/graph/*` answer as before.
- [x] **Step 5: Commit** `refactor(core): the process graph is core; the water travel window is a pack function`

---

### Task 9: Corrections and spec reads in base operations

**Files:** Create: `packages/core/base-ops/reads.mjs`. Modify: `packages/core/base-ops/actions.mjs`, `src/brief.mjs:9-17,143-147`, `src/actions-legacy.mjs:416-427`, `packages/packs/water/index.mjs:14`, `packages/core/test/core-alone.test.mjs`. Test: `packages/core/test/base-ops.test.mjs`

**Interfaces:**
- `packages/core/base-ops/reads.mjs` exports `correctionsFor(view, asset, workOrder = null)` and `specsWithLatest(view, assetId, { jobs = true })` (bodies from `src/brief.mjs`; not registered as functions).
- `record_correction` moves to `BASE_ACTIONS`; it refuses unless the person's role is `SITE.managerRole`.
- The Water pack's `site` gains `managerRole: "works_manager"`.
- `src/brief.mjs` re-exports both reads, so its importers do not change.

- [x] **Step 1: Write the failing tests** in `base-ops.test.mjs` (child process): with base-ops and a toy site `{ managerRole: "site_lead" }`, `record_correction` by a `site_lead` person is done and writes a `Correction`; by anyone else it is refused `only the site manager records a correction`; with no `managerRole` in `SITE` it is refused the same way. `correctionsFor` orders asset, then template, then organisation, newest first.
- [x] **Step 2:** Update `core-alone.test.mjs` only where its list of base actions is pinned: it gains `record_correction`.
- [x] **Step 3:** Run both. Expected: FAIL. Implement. Run `npm test`: all pass.
- [x] **Step 4: Commit** `refactor(core): corrections and spec reads are base operations; the site manager's role comes from the site`

---

### Task 10: The Specs module

**Files:**
- Create: `packages/modules/specs/{package.json,index.mjs,agents.mjs,actions.mjs,routes.mjs,test/*.test.mjs}`; `packages/packs/water/connectors/engineering.mjs` (moved from `src/connectors/engineering.mjs`); `packages/core/test/module-alone.test.mjs`
- Move: `src/specs.mjs` → `packages/modules/specs/specs.mjs`; `test/specs.test.mjs` → `packages/modules/specs/test/specs.test.mjs`
- Modify: `package.json` (workspaces and test glob), `package-lock.json` (by `npm install`), `Dockerfile` (one `COPY packages/modules/specs/package.json …` line before `npm ci`), `src/register.mjs`, `src/agents-legacy.mjs` (`:11`, `:16`, `:42-44`, `:189-266`), `src/actions-legacy.mjs:367-415`, `src/connectors/index.mjs:7`, `apps/server/server.mjs` (`:13`, `:298-328`, `:776`, `:792-797`, `:1052-1058`, `:1075`), `packages/packs/water/index.mjs`, `packages/core/test/{boundaries,industry-free}.test.mjs`

**Interfaces:**
- Package `@novatek/module-specs` (`version "1.0.0"`, `type: "module"`, exports `"."` and `"./*"`, like the pack).
- Manifest: `{ id: "specs", version: "1.0.0", core: "^0.1.0", name: "Specs", painPoint: "Specifications disagree across mail, drawings and sheets", requires: [], needs: ["specSources"], actions: { record_spec_candidates, update_spec, withdraw_spec_change }, agents: [{ spec: <Spec Triage, as at agents-legacy:42-44>, logic }], routes, schedules: [{ id: "triage", every: "plant-day", atStart: true, run: (sys) => triage(sys) }] }`.
- Routes: `GET /assets/:id` (today's `specsPayload`), `POST /assets/:id/recheck` (today's recheck body).
- `triage(sys, scope = null, by = null)`: runs Spec Triage as the person whose role is `SITE.managerRole`, `chain: false`; `null` when there is none.
- `specs.mjs`: `readValue(text, { measures, units, measureKeys, measure, unit })` and `authorityOf(source, people, { managerRole, mailOf })` take their tables and site facts as arguments; no default tables remain in the module.
- Water pack: `provides` gains `"specSources"`; `profiles.specs = { mailbox, mailOf(person) → address, sheet: { range, measure: "delivery" }, measures, units }` (today's `WORKS_MAILBOX`, the `@riverbend.example` rule, `DOSE_SHEET`, `MEASURES`, `UNITS`).
- Server aliases: `GET /api/assets/:id/specs` and `POST /api/assets/:id/recheck-specs` call the Specs routes and answer 404 `the specs module is not loaded` when it is absent.
- `boundaries.test.mjs` exports `moduleBad(file, i)`; `industry-free.test.mjs` gains `modules carry no water word` over non-test `.mjs` under `packages/modules`.
- `module-alone.test.mjs`: for every folder in `packages/modules`, a child process loads `[base, water]`, then `loadModules([that module and its requires], { pack: water })`, and prints `{ failed, extraAgents, extraActions, routes, schedules }`; the test asserts `failed` is empty and every extra agent, action, route and schedule belongs to that module.

- [x] **Step 1:** Create `packages/modules/specs/package.json` and an empty manifest, add `"packages/modules/*"` to `workspaces` and `"packages/modules/*/test/*.test.mjs"` to the test script, add the Dockerfile line, run `npm install` (updates the lockfile and links `@novatek/module-specs`). `npm test`: pass.
- [x] **Step 2: Write the failing guards:** the module rule in `boundaries.test.mjs` (with a self-check that a module importing `../other/x.mjs`, `@novatek/pack-water` or `../../../src/x.mjs` is flagged), the modules word test, and `module-alone.test.mjs`. Run: the matrix fails (empty manifest has no id) until Step 4.
- [x] **Step 3: Write the failing module tests** in `packages/modules/specs/test/`:
  - `specs.test.mjs` (moved): module tests do not load the pack, so each call passes a local test table `{ delivery: { exact: ["delivery", "delivering"], synonyms: ["run at", "run", "output"], units: ["L/h", "mL/min"] } }` and units `{ "L/h": ["L/h", 1], "mL/min": ["L/h", 0.06], bar: ["bar", 1] }`, keeping each original assertion's numbers. A case that relied on a water word (`dose rate`, `NTU`) uses `output` and `bar` instead.
  - `triage.test.mjs`: the Spec Triage logic over a stub `ctx` (people, one asset with a `Spec`, a stub `connector()` serving one mail line and one sheet row, a registered test profile) records two candidates and proposes `update_spec` with the newer, higher-authority value; with the site manager's own mail it proposes the manager's value.
- [x] **Step 4:** Move the code: `node scripts/mv.mjs src/specs.mjs packages/modules/specs/specs.mjs` and the test; move `src/connectors/engineering.mjs` into the pack (`src/connectors/index.mjs` imports it from `@novatek/pack-water/connectors/engineering.mjs`); the agent spec and logic (with `specSourceLines`) leave `LEGACY_AGENTS` for `agents.mjs`, reading `PROFILES.specs` and `SITE.managerRole`; the three actions leave `LEGACY_ACTIONS` for `actions.mjs`; `specsPayload`, `readsSource`, `sourceText` and `cite` leave the server for `routes.mjs` (mailbox from the profile); the server's `triageSpecs` and its two calls are deleted (the schedule replaces them; the recheck route calls `triage`); `roleOf` comes from `@novatek/core`. `src/register.mjs` loads `[specs]`. Comments and strings in the module carry no water word.
- [x] **Step 5:** Run the module tests, the guards, then `npm test`. Expected: all pass, including `test/specs-api.test.mjs`, `test/spec-triage.test.mjs`, `test/specs-sources.test.mjs`, `test/catalogue.test.mjs` (24 agents, 84 actions) and the web tests, unchanged.
- [x] **Step 6:** Add to `apps/server/test/modules-api.test.mjs`: `GET /api/modules` lists `specs` as loaded; `GET /api/m/specs/assets/<the DP-2 asset id>` equals `GET /api/assets/<id>/specs` for the same viewer; with the specs entries spliced out of `ROUTES` (restored in `finally`), the old path answers 404 `the specs module is not loaded`.
- [x] **Step 7: Commit** `feat(modules): Specs is a module; its Riverbend sources and units come from the Water pack`

---

### Task 11: The Root Cause module

**Files:**
- Create: `packages/modules/root-cause/{package.json,index.mjs,rca.mjs,routes.mjs,test/*.test.mjs}`
- Move: `src/rca.mjs` → `packages/modules/root-cause/rca.mjs`
- Modify: `Dockerfile`, `package-lock.json`, `src/register.mjs`, `src/agents-legacy.mjs` (`:10`, `:39`, `:789-798`), `apps/server/server.mjs:812-820`, `packages/packs/water/index.mjs`, `test/rca.test.mjs:6` (import path only)

**Interfaces:**
- Package `@novatek/module-root-cause`. Manifest: `{ id: "root-cause", version: "1.0.0", core: "^0.1.0", name: "Root Cause", painPoint: "The same fault keeps coming back", requires: [], needs: ["processGraph"], agents: [{ spec: <Root Cause, as at agents-legacy:39>, logic }], routes }`.
- Routes: `POST /run` (body `{ targetId }`, today's `/api/rca` body) and `GET /reports/:id` (today's `/api/rca/:id`). Aliases at the old paths, 404 `the root-cause module is not loaded` when absent.
- `rootCause(ctx, { targetId, at })`, `rcaSummary(r)`, `outcomeOf(ctx, { reportId, actionAt, windowH })`: same results for Water. Graph from `@novatek/core/process-graph.mjs`; travel window from `FUNCTIONS.travelWindow` (no `ctx.fn`, so a run's trace is unchanged; absent → `Insufficient evidence`, why `the pack gives no travel window`); industry facts from `PROFILES["root-cause"]`.
- Water's `profiles["root-cause"]` (values from today's `src/rca.mjs:9-11,25,92-99,115`):
  ```js
  { carrier: "water",                                   // the word in reasons: "water needs at least …", "Upstream water"
    carried: /-(turb|headloss)$/,                       // measures the carrier changes; others are local
    source: { sensorId: "SEN-RAW-turb", label: "Raw-water turbidity", rise: "Raw-water turbidity rise", note: "raw-water turbidity", baselineMin: 1440, periodMin: 1440 },
    cycle: { assetClass: "Rapid gravity filter", sensorOf: (asset) => `SEN-${asset.positionTag}-headloss`, baselineMin: 2880, periodMin: 1800 },
    plume: { kind: "plume", label: (area, status) => `Storm plume in the ${area} (${status})` } }
  ```
- `processGraph` stays in Water's `provides`; the pack now backs it with `FUNCTIONS.travelWindow` and this profile (the released plant model itself is still seeded by `src/plant.mjs`).

- [x] **Step 1:** Package, workspace link (`npm install`), Dockerfile line; `npm test` passes.
- [x] **Step 2: Write the failing module tests** in `packages/modules/root-cause/test/rca.test.mjs`, over a stub `ctx` and a hand-built released model (generic ids `STR-…`, `SEN-…`), with a test extension registering a profile (`carrier: "air"`, a source sensor and no cycle) and a `travelWindow` stub returning `{ onsetH: 1, meanH: 2, tailH: 3 }`:
  - a source rise inside the window is a contributing cause, labelled by the profile;
  - a rise after the symptom is rejected `too late: …`;
  - two siblings with the same onset reject the local cause and name the peers;
  - a sensor the profile does not carry is rejected with `upstream air cannot cause it`;
  - no released model → `Insufficient evidence`, why `no released plant model`; no `travelWindow` → why `the pack gives no travel window`;
  - `outcomeOf` returns `Effective` for a series that settles back within 25 %.
- [x] **Step 3:** Run. Expected: FAIL. Move the code with `scripts/mv.mjs`; replace every water constant and phrase with the profile (rename the local `filter` flag to `cyclic`); the agent spec and logic leave `LEGACY_AGENTS`; the two server routes become module routes with aliases; `src/register.mjs` loads `[specs, rootCause]`.
- [x] **Step 4:** Run the module tests, the guards (boundaries, water words, module-alone for both modules), then `npm test`. Expected: all pass, including `test/rca.test.mjs`, `test/review-fixes-4.test.mjs`, `test/live-harness.test.mjs`, `test/floor-*.test.mjs`, `test/assess.test.mjs` and `test/server.test.mjs:309-324`, unchanged apart from `rca.test.mjs`'s import path.
- [x] **Step 5:** Add to `modules-api.test.mjs`: `POST /api/m/root-cause/run` and `POST /api/rca` return the same report for the same Alert and viewer; with the root-cause entries spliced out of `ROUTES` (restored in `finally`), `GET /api/rca/x` answers 404 `the root-cause module is not loaded`.
- [x] **Step 6: Commit** `feat(modules): Root Cause is a module; what flows, the source sensor and the duty cycle come from the Water pack`

---

### Task 12: Seal and record

**Files:** Modify: `README.md` (layout and the module list), `docs/superpowers/specs/2026-12-07-modular-platform-design.md` (append to §8 and §9 only), `docs/superpowers/plans/2026-12-08-modular-platform-2-first-modules.md` (tick boxes)

- [x] **Step 1: Parity.** Boot `main` at `ea93d1f` and this branch, each with `createSystem({ seed: 7 })` and `createServer` on a free port; compare: the sorted agent names, the sorted action ids, the route list (method + pattern) minus the new `/api/m/…` and `/api/modules`, and the JSON of `GET /api/assets/<DP-2 asset>/specs` and `POST /api/rca` for the Alert used by `test/rca.test.mjs` as `P-001`. Expected: identical, except `record_correction` now owned by core and the AgentSpec seed order. Record the result in the ledger.
- [x] **Step 2:** `npm test` and `apps/server/test/smoke.test.mjs`: pass. `docker build .` if Docker is available; otherwise record "not built".
- [x] **Step 3:** README: the `packages/modules/` folder, the two modules, and how a pack supplies a profile. Spec §8 gets R2–R7 as "Calls made by Claude (Plan 2)"; §9 notes the re-deferred items of R1.
- [x] **Step 4: Commit** `docs: Plan 2 layout, module profiles and the calls made while building`

---

## Self-review notes (writer)

- Spec coverage: §6.2 manifest and rules (Tasks 7, 10, 11); §6.4 Specs and Root Cause rows (10, 11), with R3 and R4 recorded as deviations; §6.5 `needs`/`provides` (7) and packs carrying industry facts (10, 11); §6.10 core range, `requires`, per-module failure, console status (7; console display deferred with the console split); §6.11 import boundaries, each module alone, word test (10, 11); licence, gateway, console, deployment and Mining pack are later steps of §6.12.
- Carry-over list: mv.mjs gaps and M6 (1); cycles name guards (1); test glob (10); unit check order (2); get_context (2); retired-ids `node_modules` (1); corrupt state (4); `PACK_LEGACY_ALLOWED` (3); Odoo name (2); duplicate helpers (3); agent-spec seeding (4); M5 self-checks (1); CTX hash (4, plus the operator re-release note); old project names (6); hard-coded data paths (5).
