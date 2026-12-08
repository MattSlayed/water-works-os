# Modular Platform, Plan 1 of 5: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the single `src/` program into an npm-workspaces repo with an industry-free `@novatek/core` (leaf files, registries for actions, agents and graph tools, the base operations layer) and a `@novatek/pack-water` that holds Riverbend, with the app still served by `npm start` on :8830 and behaving the same.

**Architecture:** The core owns live registries (`ACTIONS`, `AGENTS`, `GRAPH_TOOLS`, `HARD_CONSTRAINTS`, `FUNCTIONS`, `HAZARD_COMPETENCE`) that start empty and are filled by `loadExtensions([...])`. The Water pack and a temporary "legacy" extension (the code that Plan 2 will split into modules, left in `src/`) declare what they add as plain objects. The three import cycles disappear because the shared tables move into one core file that imports nothing. `src/system.mjs` stays the wiring point until Plan 2. It loads the extensions, then seeds from `pack.seed`.

**Tech Stack:** Node 22, ES modules (`.mjs`), `node --test`, npm workspaces, no new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-07-modular-platform-design.md` (§3, §6.1-6.5, §6.3a, §6.11-6.13, §7-8). This plan covers §6.12 steps 1-3 and §6.3a. Plans 2-5 cover modules, licence/host, gateway/console/deploy, and Mining starter.

## Global Constraints

- Node 22, ES modules, `node --test`, near-zero dependencies (only optional SDKs). Keep that style. (§4)
- Repo is `eol=lf`; the dev box is Windows (Python patch scripts write with `newline=''`). (§4)
- Files move with `git mv` so history follows them. (§6.1)
- "The core never imports a module." Core imports nothing from `packages/packs/*`, `src/`, `apps/`. (§3 goal 2, §6.11)
- Anti-goal: "Water words in the core." The word test "matches whole identifiers and domain terms, not JavaScript (`.filter(` stays legal)." (§3, §6.13)
- Anti-goal: never weaken "every action through one permission check, the server-side pruning by clearance and zone, the hash-chained audit, the agent harness (shadow, assisted, bounded, four-eyes, off switches)." (§3)
- Agents stay identified by name (`AGS-<slug>`), never by number, because saved autonomy settings are keyed by name. (§6.4)
- "`loadState`'s format check gets a version bump." "Existing [audit] records keep verifying under the v1 rules, so the chain is never rewritten." (§6.13)
- v1 accepts exactly one pack per instance. (§3 non-goals)
- Every task ends with `npm test` fully green (1,826 tests at start, plus the new ones) and one commit. Never stage `deploy/gcp/front-door.env`.
- Every commit message ends with:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01EMdWu4ioNtiUw9nyVU12Xd
  ```

## Decisions this plan makes (spec §9 "left to the builder")

- **Package names:** `@novatek/core` (`packages/core`), `@novatek/pack-water` (`packages/packs/water`), `@novatek/server` (`apps/server`). Each `package.json` has `"type": "module"` and `"exports": { ".": "./index.mjs", "./*": "./*" }`, so deep imports like `@novatek/core/audit.mjs` resolve.
- **Temporary home for module code:** everything not core and not pack **stays in `src/`** during Plan 1 and is called "legacy". It reaches the registries through one extension object, `src/legacy-extension.mjs`. Plan 2 empties `src/` module by module.
- **Existing tests stay in `test/`.** Their import paths are rewritten by the move script. New core and pack tests live in `packages/core/test/` and `packages/packs/water/test/`. The `npm test` glob covers all three. Moving old test files next to their code happens in Plan 2, with the modules.
- **Ingest readers:** `ingest/csv.mjs`, `ingest/dxf.mjs` and `ingest/dexpi.mjs` are generic file parsers and go to core (§6.12 step 1). `ingest/extract.mjs` builds the plant model and stays legacy for Drawings to Twin (§6.4).
- **Ask / Site Agent:** the Ask spec, `context-pack.mjs` and `answer-evidence.mjs` go to core (§6.3, §6.3a). `site-agent.mjs` imports Command Centre and Field and Region code (boards, assess, project-indicators, project-snapshot). Its file move is therefore deferred to Plan 2, where those deps become registry reads. It already registers nothing, so it does not block the inversion.
- **Pack → legacy imports:** a pack imports only `@novatek/core`, its own folder and `node:` builtins. The one exception is an explicit allowlist in the boundary test (`PACK_LEGACY_ALLOWED`) for legacy files that Plan 2 has not yet turned into modules (e.g. `src/scenes.mjs` used by `generate.mjs`). Plan 2 must empty the allowlist.

## Review Focus

1. **A v1 saved state on the bucket (Cloud Run restart after deploy):** the server must start with a fresh demo. It must not crash-loop. `loadState` moves the old file to `<file>.v1.bak` and returns `null`. Pinned in Task 10.
2. **A test or script that imports `src/actions.mjs` (or `agents.mjs`, `kg/tools.mjs`) without booting the system:** it must still see the full catalogue. Each shim imports `src/register.mjs`, which loads extensions idempotently. Idempotency is pinned in Task 3 ("loading the same extension twice is a no-op"). The shim imports are checked by the full suite in Tasks 4, 5 and 7.
3. **The same action, agent or tool id registered twice by two extensions:** start-up must fail loudly and name both. The second one must never win silently, because it would skip the one permission check. Pinned in Task 3.
4. **A mixed audit chain (v1 records from the saved file followed by new v2 records):** `verify()` must return true, and tampering with a v1 record must still return false. Pinned in Task 2.
5. **Hazard competence for a hazard the pack never mapped:** `qualifies()` must treat it as needing no extra competence, exactly as today when a hazard is absent from `HAZARD_COMPETENCE`, and must not throw. Pinned in Task 6.

---

### Task 1: Workspace skeleton, move script and guard tests

**Files:**
- Modify: `package.json` (add `"workspaces": ["packages/core", "packages/packs/*", "apps/*"]`; `test` script becomes `node --test "test/*.test.mjs" "packages/*/test/*.test.mjs" "packages/packs/*/test/*.test.mjs"`)
- Create: `packages/core/package.json`, `packages/core/index.mjs` (empty barrel)
- Create: `packages/packs/water/package.json`, `packages/packs/water/index.mjs` (manifest `{ id: "water", version: "1.0.0", synthetic: true, provides: [] }`)
- Create: `apps/server/package.json` (`@novatek/server`, depends on `@novatek/core` and `@novatek/pack-water` via `"*"`)
- Create: `scripts/mv.mjs`
- Create: `packages/core/test/industry-free.test.mjs`, `packages/core/test/boundaries.test.mjs`
- Modify: `package-lock.json` (by `npm install`)

**Interfaces:**
- Produces: `node scripts/mv.mjs <from> <to> [<from> <to> ...]`. It runs `git mv` per pair, then rewrites every relative import specifier (static `import`/`export ... from` and `import("...")`, plus `new URL("...", import.meta.url)`) in `src/ test/ scripts/ apps/ packages/ emulators/` that resolved to a moved file, so it points at the new place. It writes LF and touches only files whose text changed. Files moved into `packages/core` are imported from outside core as `@novatek/core/<path>`. Files moved into `packages/packs/water` are imported as `@novatek/pack-water/<path>`. Inside one package, imports stay relative.
- Produces: `TERMS` and `IDENTS` lists in `industry-free.test.mjs`, which every later task keeps green.

- [ ] **Step 1: Write the guard tests**

`industry-free.test.mjs`: walk `packages/core/**/*.mjs`, excluding `packages/core/test/`. Fail with `file:line: term` for any match of:
```js
const TERMS = /\b(chlorine|chlorination|clarifier|turbidity|NTU|coagula\w*|flocculat\w*|backwash|disinfection|dosing|dose|reservoir|borehole|potable|Riverbend|Blue Drop|Green Drop|SANS 241|Reg\.? ?3630|ML\/d|MLD|raw[- ]water|water works|abstraction)\b/i;
const IDENTS = /(?<![.\w])filter(?!\s*\()|\b(breakthroughRisk|storageHours|CAPACITY_MLD|DESIGN_ML_D|centrifugal_pump|clarifier_drive|dosing_pump|RWP-[A-Z]|RS-(PS|CR|VC)\d|PRJ-RES\d|\d{2}[A-Z]{3}\d{2})\b/;
```
(`.filter(` and `filter(` calls are legal; a bare word `filter` as an asset noun is not.) Add a self-check: running the matcher on the string `"const f = xs.filter(Boolean)"` finds nothing, and `"// the clarifier"` finds `clarifier`.

`boundaries.test.mjs`: parse every import specifier in `packages/core/**/*.mjs` and assert each is relative within `packages/core`, `node:*`, or an optional SDK (`@anthropic-ai/*`, `@huggingface/transformers`). For `packages/packs/**/*.mjs`, allow `@novatek/core/*`, its own folder, `node:*`, and `PACK_LEGACY_ALLOWED` (an exported `Set` of repo-relative paths, empty now).

- [ ] **Step 2: Run them and make sure the self-checks pass and the scans pass on the empty core**

Run: `node --test packages/core/test/*.test.mjs`
Expected: PASS

- [ ] **Step 3: Write `scripts/mv.mjs`, the workspace `package.json` files, then `npm install`**

Run: `npm install && node -e "import('@novatek/core').then(()=>console.log('ok'))"`
Expected: `ok`

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: all pass (1,826 + new)

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json packages apps scripts/mv.mjs
git commit -m "build: npm workspaces skeleton for core, water pack and server

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01EMdWu4ioNtiUw9nyVU12Xd"
```

### Task 2: Move the leaf core files, and audit records gain Decision Trace v2

**Files:**
- Move (`scripts/mv.mjs`): `src/ontology.mjs`, `src/audit.mjs`, `src/llm.mjs`, `src/parse.mjs`, `src/uns.mjs`, `src/spend.mjs`, `src/kg/chunks.mjs`, `src/kg/cypher-lint.mjs`, `src/kg/grade.mjs`, `src/kg/index.mjs`, `src/kg/embed.mjs`, `src/ingest/csv.mjs`, `src/ingest/dxf.mjs`, `src/ingest/dexpi.mjs`, `src/timebase/historian-read.mjs` → same relative path under `packages/core/` (e.g. `packages/core/kg/embed.mjs`)
- Modify: `packages/core/audit.mjs`; reword water examples in comments (e.g. `uns.mjs` "Riverbend/Z01/RWP-A/VT-101" → "Site/Z01/P-101A/VT-101")
- Test: `packages/core/test/audit-v2.test.mjs`

**Interfaces:**
- Consumes: `scripts/mv.mjs` (Task 1)
- Produces: `createAudit(records = [])` keeps its shape. `append(entry)` now writes `{ v: 2, seq, at, trace, ...entry, prev, hash }`, where `trace = { observed, context, action, policy, approval, outcome }` is taken from `entry.trace` and defaults each missing field to `null`. `AUDIT_VERSION = 2` exported. `verify()` is unchanged. Records without `v` are v1 and hash exactly as before.

- [ ] **Step 1: Write the failing test**

```js
test("new records are v2 with the six trace fields", () => {
  const a = createAudit(); const r = a.append({ kind: "x", trace: { action: "notify" } });
  assert.equal(r.v, 2);
  assert.deepEqual(Object.keys(r.trace).sort(), ["action","approval","context","observed","outcome","policy"]);
  assert.equal(r.trace.observed, null);
});
test("a saved v1 chain followed by v2 records verifies; tampering a v1 record fails", () => {
  const chain = createAudit(legacyChainFixture()); chain.append({ kind: "new" });
  assert.equal(chain.verify(), true);
  const bad = legacyChainFixture(); bad[0].kind = "edited";
  assert.equal(createAudit(bad).verify(), false);
});
```
`legacyChainFixture()` returns a fresh copy of two records written by `createAudit().append()` on `9fc04ce`, before this task's change. Run `node -e` against `src/audit.mjs` once, before Step 3. Commit the output as `packages/core/test/fixtures/audit-v1.json`.

- [ ] **Step 2: Run it and make sure it fails**

Run: `node --test packages/core/test/audit-v2.test.mjs`
Expected: FAIL, `r.v` is `undefined`

- [ ] **Step 3: Move the files**

Run: `node scripts/mv.mjs src/ontology.mjs packages/core/ontology.mjs src/audit.mjs packages/core/audit.mjs ...` (all pairs above). `historian-read.mjs` is needed by `kg/backend-atlas.mjs` in Task 7 and holds no water terms. If any moved file fails the industry-free test, reword the comment or string. If it is a real water value, leave the file in `src/` and note it in the commit.

- [ ] **Step 4: Implement the v2 `append` in `packages/core/audit.mjs`**

- [ ] **Step 5: Run the full suite**

Run: `npm test`
Expected: all pass, including `industry-free` and `boundaries`. If an existing test asserted the exact audit record keys, update it to expect `v` and `trace`.

- [ ] **Step 6: Commit**

```bash
git add -A packages src test scripts
git commit -m "refactor(core): move leaf core files; audit records versioned with decision trace

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01EMdWu4ioNtiUw9nyVU12Xd"
```

### Task 3: Core registries and the extension loader

**Files:**
- Create: `packages/core/registry.mjs` (imports nothing)
- Create: `packages/core/host.mjs`
- Test: `packages/core/test/registry.test.mjs`

**Interfaces:**
- Produces (in `registry.mjs`, all live objects whose identity never changes, so `ACTIONS[x]` lookups work everywhere):
  - `LEVELS` (moved from `src/actions.mjs:19`, same value)
  - `ACTIONS: Record<string, ActionDef>` and `VERIFIERS: Record<string, Function>`
  - `AGENT_SPECS: Spec[]` and `AGENT_LOGIC: Map<string, (ctx) => any>`
  - `GRAPH_TOOLS: Array<{ name: string, make(deps) => Tool }>`, where `deps = { backend, ont, tel, crosswalk, env, index, embed }` and `Tool` is today's tool object from `src/kg/tools.mjs`
  - `HARD_CONSTRAINTS: Array<{ id, text, caps?: ({ ont, action, params }) => boolean }>`
  - `FUNCTIONS: Record<string, Function>` (pure functions agents and screens may call)
  - `HAZARD_COMPETENCE: Record<string, string>`, preset `{ "confined-space": "confined-space" }`
  - `TRADE_FOR: Record<string, string>` (empty; the pack fills it)
  - `register(kind, key, value, from)`: adds one entry. If the key already holds a *different* value it throws `Error("<kind> <key> registered by <first> and <from>")`. Re-registering the identical value is a no-op.
- Produces (in `host.mjs`): `loadExtensions(exts: Extension[]) => void`, idempotent per extension `id`, where
  ```
  Extension = { id, actions?: Record<id, ActionDef>, verifiers?: Record, agents?: Array<{ spec, logic }>,
                graphTools?: Array<{ name, make }>, hardConstraints?: Array, functions?: Record,
                hazardCompetence?: Record, tradeFor?: Record }
  ```
  `ActionDef` is exactly today's `def(level, ceiling, required, handler)` result from `src/actions.mjs` (move `def` into `registry.mjs`). An `agents` entry's `spec` is exactly today's `AGENT_SPECS` element (`v({...})` result).

- [ ] **Step 1: Write the failing tests**

```js
test("loadExtensions fills the registries", () => { loadExtensions([{ id: "t1", actions: { t_ping: def("read","read",[],()=>({})) } }]); assert.ok(ACTIONS.t_ping); });
test("loading the same extension twice is a no-op", () => { const e = { id: "t2", functions: { f: () => 1 } }; loadExtensions([e]); loadExtensions([e]); assert.equal(FUNCTIONS.f(), 1); });
test("two extensions claiming one action id fail and name both", () => {
  loadExtensions([{ id: "a", actions: { dup: def("read","read",[],()=>1) } }]);
  assert.throws(() => loadExtensions([{ id: "b", actions: { dup: def("read","read",[],()=>2) } }]), /action dup registered by a and b/);
});
test("hazard competence starts with confined-space only", () => assert.deepEqual(Object.keys(HAZARD_COMPETENCE), ["confined-space"]));
```
(The last test runs in its own file process, so it sees the preset before any pack loads. Put it first in the file.)

- [ ] **Step 2: Run them and make sure they fail**

Run: `node --test packages/core/test/registry.test.mjs`
Expected: FAIL, module not found

- [ ] **Step 3: Implement `registry.mjs` and `host.mjs`**

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: all pass

- [ ] **Step 5: Commit** (`feat(core): registries and extension loader`, same trailer)

### Task 4: Invert the action registry; break actions↔harness and actions↔context-pack

**Files:**
- Move: `src/harness.mjs` → `packages/core/harness.mjs`; `src/agent-release.mjs` → `packages/core/agent-release.mjs`; `src/context-pack.mjs` → `packages/core/context-pack.mjs`; `src/answer-evidence.mjs` → `packages/core/answer-evidence.mjs`
- Create: `packages/core/kg/privacy.mjs` (take `unnamer`, `withholder`, `forClaude`, `verifiedNow`, `PRIVATE` out of `src/kg/tools.mjs`; `src/kg/tools.mjs` re-exports them)
- Modify: `src/actions.mjs`: rename its `ACTIONS` literal to `LEGACY_ACTIONS` and its verifiers to `LEGACY_VERIFIERS`. Delete `LEVELS`, `def`, `catalogueAllows` and `catalogueLine` from it and re-export them, plus `ACTIONS` and `VERIFIERS`, from `@novatek/core/registry.mjs` (move `catalogueAllows`/`catalogueLine` into `registry.mjs`; the IT catalogue is core per §6.3). Add `import "./register.mjs"` at the top.
- Create: `src/legacy-extension.mjs` (`export default { id: "legacy", actions: LEGACY_ACTIONS, verifiers: LEGACY_VERIFIERS }`; grows in Tasks 5-7)
- Create: `src/register.mjs` (`loadExtensions([waterPack, legacy])`, top-level, idempotent)
- Create: `packages/packs/water/constraints.mjs`
- Modify: `packages/packs/water/index.mjs` (adds `hardConstraints`)
- Test: `packages/core/test/harness-core.test.mjs`, `packages/core/test/cycles.test.mjs`

**Interfaces:**
- Consumes: `registry.mjs`, `loadExtensions` (Task 3)
- Produces: `checkWrite({ ont, tel, actor, action, params, evidence, spec, now })` keeps its signature and result. The hard-coded `chlorine-propose` branch (`harness.mjs:199-200`) becomes a loop: `for (const c of HARD_CONSTRAINTS) if (c.caps?.({ ont, action, params })) cap(c.id)`. `inDisinfection` moves to the pack as the `caps` of `chlorine-propose`. Core seeds `HARD_CONSTRAINTS` with `no-control-write`, `permit-holder`, `money-propose` and `human-only-releases`. The pack adds `chlorine-propose` and `reg3630-cover` (text only, no `caps`), with today's exact texts. Order in the statement text: core four first, then pack, so `HARD_IDS` stays deterministic.
- `packages/core/context-pack.mjs` reads `ACTIONS`, `VERIFIERS`, `HARD_CONSTRAINTS`, `HAZARD_COMPETENCE` and `TRADE_FOR` from `registry.mjs`. Its water text (e.g. `_config/compliance.md` at line 226) comes from a pack field `contextPack: { compliance: string[] }`, read via `FUNCTIONS.packText?.("compliance")`. The registered function is named `packText(key) => string[]`.

- [ ] **Step 1: Write the failing tests**

`cycles.test.mjs`: build the static import graph of `packages/core/**/*.mjs` + `src/**/*.mjs` (reuse the parser from `boundaries.test.mjs`, exported as `importsOf(file)`), then assert that no cycle contains any of these pairs: `actions.mjs`↔`context-pack.mjs`, `actions.mjs`↔`harness.mjs`, `agents.mjs`↔`kg/tools.mjs`. Mark the agents pair `{ todo: "Task 5" }` until Task 5.

`harness-core.test.mjs`:
```js
test("core alone knows only the neutral constraints", async () => {
  const { HARD_CONSTRAINTS } = await import("@novatek/core/registry.mjs");
  assert.deepEqual(HARD_CONSTRAINTS.map((c) => c.id), ["no-control-write","permit-holder","money-propose","human-only-releases"]);
});
```
Add a second test in `packages/packs/water/test/constraints.test.mjs`. After `loadExtensions([waterPack])`, `checkWrite` for `propose_dose_change` on a disinfection asset caps at `propose` with `caps` including `chlorine-propose`. Reuse the fixture the existing `test/harness.test.mjs` uses for that case.

- [ ] **Step 2: Run them and make sure they fail**

Run: `node --test packages/core/test/cycles.test.mjs packages/core/test/harness-core.test.mjs`
Expected: FAIL, the actions↔harness cycle is found and the registry has no seeded constraints

- [ ] **Step 3: Move the files, re-point imports, and implement the constraint loop and pack constraints**

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: all pass. If a test file uses `ACTIONS` without importing `src/actions.mjs` or `src/system.mjs`, add `import "../src/register.mjs";` to it, and to nothing else.

- [ ] **Step 5: Commit** (`refactor(core): action registry in core; harness and context pack move; two cycles broken`, same trailer)

### Task 5: Invert the agent registry; break agents↔kg/tools

**Files:**
- Create: `packages/core/agents.mjs`: `createRuntime` (with `makeCtx`, from `src/agents.mjs:994-1175`), `APPROVER_ROLES` use, `approverRole`, `proposalAsks`, `RUN_SCOPE`
- Modify: `src/agents.mjs`: keeps `LOGIC` entries and the specs that belong to modules. Exports `LEGACY_AGENTS = [{ spec, logic }]`. Re-exports `AGENT_SPECS`, `createRuntime`, `approverRole`, `proposalAsks` and `RUN_SCOPE` from core. Imports `./register.mjs`.
- Create: `packages/packs/water/agents.mjs`: Process Watch, Shift Cover, Drop Pack (specs from `src/agents.mjs:27,35,37` and their `LOGIC` entries, plus `dropPackEvidence` used by `server.mjs`)
- Modify: `src/legacy-extension.mjs` (adds `agents: LEGACY_AGENTS`), `packages/packs/water/index.mjs` (adds `agents`)
- Test: `packages/core/test/runtime-registry.test.mjs`

**Interfaces:**
- Consumes: `AGENT_SPECS`, `AGENT_LOGIC`, `FUNCTIONS` (Task 3), `kg/privacy.mjs` (Task 4)
- Produces: `createRuntime({ ont, tel, actions, audit, connectors = null, state = null, index = null })` keeps its signature. It builds `specs` from `AGENT_SPECS` and `logic` from `AGENT_LOGIC` at call time (not at import). `makeCtx` exposes `ctx.fn` = `FUNCTIONS` where it exposed `F` (`import * as F from "./functions.mjs"`). Legacy registers every current `src/functions.mjs` export into `FUNCTIONS` via `functions: F` on the legacy extension (Task 6 and Task 8 take the base and water ones out). The chain contract is unchanged: a logic returning an array chains to those `{ agent, scope }` entries (`agents.mjs:1123-1124`).
- `kg/tools.mjs` gets `approverRole` and `proposalAsks` from core `agents.mjs`, and `assetContext` from `FUNCTIONS.assetContext`. `assetContext` stays in `src/agents.mjs` because it reads jobs and procedures, and the legacy extension's `functions` adds `{ ...F, assetContext, assetInsight }`. `kg/tools.mjs` no longer imports `src/agents.mjs`.
- Unknown agent name in saved `state.autonomy` is skipped, as today (`if (specs.has(name))`).

- [ ] **Step 1: Write the failing test**

```js
test("runtime runs an agent registered after import", async () => {
  const { loadExtensions } = await import("@novatek/core/host.mjs");
  loadExtensions([{ id: "t", agents: [{ spec: testSpec("Echo"), logic: (ctx) => ctx.think("echo") }] }]);
  const rt = createRuntime(miniSystem()); const r = rt.run("Echo", { actingUser: SYS, trigger: { kind: "manual" }, chain: false });
  assert.equal(r.agent, "Echo");
});
test("water agents are registered by the pack", async () => {
  await import("../../../src/register.mjs");
  for (const n of ["Process Watch", "Shift Cover", "Drop Pack"]) assert.ok(AGENT_SPECS.some((s) => s.name === n));
});
```
`testSpec` and `miniSystem` are local helpers built like the smallest spec and system in `test/agents.test.mjs`. Flip the `todo` on the agents↔kg/tools pair in `cycles.test.mjs`.

- [ ] **Step 2: Run them and make sure they fail**

Run: `node --test packages/core/test/runtime-registry.test.mjs packages/core/test/cycles.test.mjs`
Expected: FAIL

- [ ] **Step 3: Split `src/agents.mjs` as above**

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: all pass. The agent order in `AGENT_SPECS` must match today's, because `generate.mjs` seeds `AgentSpec` objects from it and tests compare ids. Register core agents first, then the pack, then legacy, and keep each group in its original relative order. If a test pins absolute order, check that it still matches. If it doesn't, adjust the registration order, not the test.

- [ ] **Step 5: Commit** (`refactor(core): agent runtime reads a registry; water agents in the pack`, same trailer)

### Task 6: Base operations layer in core (§6.3a)

**Files:**
- Create: `packages/core/base-ops/actions.mjs`. Move these entries from `LEGACY_ACTIONS`, with their private helpers (`create`, `setProps`, `nextId`, `actorId` and anything else they share go to `packages/core/base-ops/write.mjs`, re-exported by `src/actions.mjs`):
  - Alert: `raise_alert`, `notify`
  - WorkOrder: `create_work_order` and the schedule/close actions (grep `LEGACY_ACTIONS` for `work_order`)
  - Permit and Isolation: every action whose id contains `permit` or `isolation`
  - Part, Stock, Reservation: every action whose id contains `part`, `stock` or `reserv`
  - Draft and Document: every action whose id contains `draft` or `document`
- Create: `packages/core/base-ops/functions.mjs`: `qualifies`, `isolationOf`, `jobIsolation`, `pointIso`, `assetIsolation`, `verifiedIso`, `coveringPermits`, `expiredPermits`, `grantable`, from `src/functions.mjs`. `src/functions.mjs` re-exports them.
- Create: `packages/core/base-ops/agents.mjs`: Permit Guard (`agents.mjs:36`, logic `:686`), Agent Steward (`:52`) and the Ask spec
- Create: `packages/core/base-ops/index.mjs`: `export default { id: "core-base-ops", actions, functions, agents }`
- Modify: `src/register.mjs` (loads `coreBaseOps` first), `packages/packs/water/index.mjs` (`hazardCompetence: { chlorine: "gas-safety:chlorine" }`)
- Test: `packages/core/test/base-ops.test.mjs`

**Interfaces:**
- Consumes: registries and `loadExtensions` (Task 3), `createActionService` still in `src/actions.mjs`, which reads `ACTIONS` from the registry
- Produces: `qualifies(person, competencies, { asset, zone, wo }, onDate) => boolean`, same as `src/functions.mjs:167`, but it reads `HAZARD_COMPETENCE` from `registry.mjs`. Everything else the base layer exports keeps today's name and signature.
- Rule: if an action in the groups above needs a legacy helper (procedures, brief, boards), it stays legacy and the commit message lists it. The base layer must not import `src/`.

- [ ] **Step 1: Write the failing tests**

```js
test("base operations exist with only the core loaded", async () => {
  const { loadExtensions } = await import("@novatek/core/host.mjs"); const base = (await import("@novatek/core/base-ops/index.mjs")).default;
  loadExtensions([base]);
  for (const id of ["raise_alert", "notify", "create_work_order"]) assert.ok(ACTIONS[id], id);
  for (const n of ["Permit Guard", "Agent Steward"]) assert.ok(AGENT_SPECS.some((s) => s.name === n), n);
});
test("a hazard with no competence mapped needs none", () => {
  assert.equal(qualifies(personWithNoCompetence, [], { asset: { hazards: ["noise"] }, zone: null, wo: null }, "2026-10-01"), true);
});
test("chlorine needs gas safety once the water pack is loaded", ...); // in packages/packs/water/test, using the same person, asset hazards ["chlorine"], expect false
```

- [ ] **Step 2: Run them and make sure they fail**

Run: `node --test packages/core/test/base-ops.test.mjs`
Expected: FAIL, module not found

- [ ] **Step 3: Move the actions, functions and agents**

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: all pass, and `industry-free` passes over `base-ops/`. Reword water comments, e.g. "the chlorine room" → "a hazardous room".

- [ ] **Step 5: Commit** (`feat(core): base operations layer (alerts, work orders, permits, parts, drafts, competence)`, same trailer)

### Task 7: Action engine and graph tools into core

**Files:**
- Move to `packages/core/actions.mjs`: `createActionService` (`src/actions.mjs:1539` to end), `actionIds`, `connectorId`, `runningJobOf`, `DREAM_CATEGORIES`, `awaitingTranscript` and any generic helpers they need. `src/actions.mjs` re-exports them.
- Move: `src/kg/tools.mjs` generic part → `packages/core/kg/tools.mjs`; `src/kg/backend-memory.mjs` → `packages/core/kg/backend-memory.mjs`; `src/kg/backend-atlas.mjs` → `packages/core/kg/backend-atlas.mjs`; `src/mcp-server.mjs` → `packages/core/mcp-server.mjs`; `src/mcp-auth.mjs`, `src/iap.mjs`, `src/presence.mjs` → `packages/core/`
- Create: `src/kg/legacy-tools.mjs`: every tool from `createKgTools`'s list (`src/kg/tools.mjs:353`) that reads module code (project indicators, boards `aboutIds`, brief `readingNeed`, `assetContext`), each as `{ name, make(deps) }`. It is added to `legacy-extension.mjs` as `graphTools`.
- Test: `packages/core/test/kg-registry.test.mjs`

**Interfaces:**
- Consumes: `GRAPH_TOOLS`, `FUNCTIONS` (Task 3)
- Produces: `createKgTools({ backend, ont, tel, crosswalk = {}, env = process.env, index = null, embed })` keeps today's signature. It returns `[...coreTools, ...GRAPH_TOOLS.map((t) => t.make(deps))]` in today's tool order (core tools first, then registered ones in registration order; check `test/kg-tools.test.mjs` for pinned order). `toolsFor(tools, viewer)` is unchanged.
- `createMemoryBackend({ ont, tel })` keeps its signature. Its two module reads become `FUNCTIONS.processEdges(ont) => Edge[]` (legacy registers it from `graphFrom` + `currentPlantModel`, the exact body of `backend-memory.mjs:21-22`). If none is registered, it returns `[]`.
- `createActionService({ ont, audit, clock, tel, connectors, media })` keeps its signature. Any call it makes into legacy code (digest, brief, boards, rollup, capture, studio, plant) moves into the action handler that needs it. If the engine itself needs one, read it from `FUNCTIONS`. The engine keeps the single permission check, `checkWrite` and the audit append path byte for byte.

- [ ] **Step 1: Write the failing test**

```js
test("a registered graph tool appears and obeys clearance", () => {
  loadExtensions([{ id: "t", graphTools: [{ name: "t_echo", make: () => ({ name: "t_echo", minClearance: "engineer", run: () => 1 }) }] }]);
  const tools = createKgTools({ backend: createMemoryBackend({ ont, tel }), ont, tel });
  assert.ok(tools.some((t) => t.name === "t_echo"));
  assert.ok(!toolsFor(tools, { clearance: "operator" }).some((t) => t.name === "t_echo"));
});
test("memory backend with no process graph registered returns no edges", ...);
```

- [ ] **Step 2: Run it and make sure it fails**

Run: `node --test packages/core/test/kg-registry.test.mjs`
Expected: FAIL

- [ ] **Step 3: Move and split**

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: all pass, `cycles.test.mjs` passes on all three pairs, and `boundaries` passes (core imports no `src/`)

- [ ] **Step 5: Commit** (`refactor(core): action engine, graph tools, MCP and sign-in into core`, same trailer)

### Task 8: Water pack, code (generator, layout, region, crosswalk, kg seeds, water functions, telemetry profile)

**Files:**
- Move to `packages/packs/water/`: `src/generate.mjs`, `src/layout.mjs`, `src/region.mjs`, `src/crosswalk.mjs`, `src/kg/seed.mjs` → `kg/seed.mjs`, `src/kg/design-basis.mjs` → `kg/design-basis.mjs`, `src/kg/projects-seed.mjs` → `kg/projects-seed.mjs`
- Move: `src/telemetry.mjs` → `packages/core/telemetry.mjs`. Its `PROFILE` table (lines 21-33) and any branch keyed on water tags or templates go to `packages/packs/water/telemetry-profile.mjs`.
- Create: `packages/packs/water/functions.mjs`: `breakthroughRisk`, `storageHours` (from `src/functions.mjs:45,54`), `TRADE_FOR`, `HAZARD_COMPETENCE` entries, `inDisinfection`
- Modify: `packages/packs/water/index.mjs` to the full §6.5 manifest: `{ id: "water", version: "1.0.0", synthetic: true, provides: ["processGraph","layout","region","scenes","procedures","faultTrees","designBasis"], site: { name: "Riverbend", areas: ZONES, origin: GEOREF.origin }, seed: generateWorks, seedKg, functions: { breakthroughRisk, storageHours }, tradeFor: TRADE_FOR, hazardCompetence, hardConstraints, actions, agents, telemetry: { profile: PROFILE, scenario }, contextPack: { compliance }, drawings: "data/drawings", evalQuestions: "data/eval-questions.json" }`
- Create: `packages/packs/water/actions.mjs`: `request_setpoint_change`, `submit_compliance_pack` (`src/actions.mjs:878,882`), `propose_dose_change`, `start_sampling_round` (`:1288,1292`), with their `EFFECTS`/`APPROVER_ROLES` entries from `harness.mjs:213-229`. Turn those two harness tables into registries: `ActionDef.effect` and `ActionDef.approverRole` fields, read by `expectedEffect` and `approverRole`.
- Modify: `src/system.mjs`: `createSystem({ pack = waterPack, seed = 7, ... })` calls `pack.seed(seed)` and `pack.seedKg(ont)`, and `createTelemetry({ ont, seed, start, startCursorMin, profile: pack.telemetry.profile, scenario: pack.telemetry.scenario })`. It imports `./register.mjs`.
- Modify: `packages/core/test/boundaries.test.mjs`: add to `PACK_LEGACY_ALLOWED` exactly the legacy files the pack still imports (expected: `src/scenes.mjs`, `src/functions.mjs`, `src/plant.mjs`, `src/drawings/make.mjs` for `kg/seed.mjs`→`geometry`). Each entry gets a comment `// Plan 2: <module>`.
- Test: `packages/packs/water/test/pack.test.mjs`

**Interfaces:**
- Consumes: everything above
- Produces: `createTelemetry({ ont, seed = 7, start, minutes, startCursorMin, profile = {}, scenario = () => 0 })`. Same series as today when given the water profile. `scenario(sensor, asset, minute) => number` is the additive fault shape, extracted from the current inline scenario code. Keep the series pure (CACHE key unchanged plus `pack id`).
- `start_sampling_round` uses `openExecution`/`samplerOf` (procedures, which become Workforce in Plan 2). Export those two from `src/actions.mjs`, import them in the pack, and add `src/actions.mjs` to `PACK_LEGACY_ALLOWED` with `// Plan 2: workforce`.

- [ ] **Step 1: Write the failing tests**

```js
test("the pack manifest declares what it provides and is marked synthetic", () => {
  assert.equal(water.synthetic, true); assert.equal(water.id, "water");
  for (const k of ["processGraph","layout","region","designBasis"]) assert.ok(water.provides.includes(k));
});
test("telemetry from the core plus the water profile matches the pre-move series", () => {
  const sys = createSystem({ seed: 7 }); const s = sys.ont.list("Sensor")[0];
  assert.deepEqual(sys.tel.window(s.id, 0, 60), FIXTURE); // FIXTURE: captured on 9fc04ce with the same call; commit as fixtures/series-7.json
});
test("water actions and functions come from the pack", async () => {
  await import("../../../../src/register.mjs");
  for (const id of ["request_setpoint_change","propose_dose_change","start_sampling_round","submit_compliance_pack"]) assert.ok(ACTIONS[id]);
  assert.equal(typeof FUNCTIONS.breakthroughRisk, "function");
});
```
(Use whichever series reader `test/telemetry*`/`history.test.mjs` already calls in place of `window`.)

- [ ] **Step 2: Run them and make sure they fail**

Run: `node --test packages/packs/water/test/pack.test.mjs`
Expected: FAIL

- [ ] **Step 3: Move and wire**

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: all pass, `industry-free` passes over `packages/core/telemetry.mjs`, `assess.mjs`/`evals.mjs` now take `breakthroughRisk`/`storageHours` from `FUNCTIONS`

- [ ] **Step 5: Commit** (`refactor(pack-water): generator, layout, region, seeds, water functions, actions and telemetry profile`, same trailer)

### Task 9: Water pack, data

**Files:**
- Move: `data/` → `packages/packs/water/data/` (`git mv data packages/packs/water/data`)
- Modify: every `new URL("../data/...")`, `../../data/...` and `"data/..."` reference. Known: `src/plant.mjs:11`, `apps`-bound `src/server.mjs:657,668`, `packages/packs/water/layout.mjs`, `kg/seed.mjs`, `kg/projects-seed.mjs`, `src/figures.mjs`, `scripts/*.mjs`, `Dockerfile`, `.gitattributes`/`.dockerignore` if they name `data/`. Find the rest with `git grep -n "data/" -- src scripts test apps packages Dockerfile`.
- Legacy code reaches pack data through `pack.dataDir` (a `URL` exported by the pack index as `new URL("./data/", import.meta.url)`), never through a hard-coded path.
- Modify: `source_uri` strings like `"data/riverbend/projects.json"` stay **unchanged**: they are provenance already saved in state and audit.
- Test: `packages/packs/water/test/data.test.mjs`

**Interfaces:**
- Produces: `water.dataDir: URL`, `water.drawings = new URL("./data/drawings/", import.meta.url)`, `water.evalQuestions = new URL("./data/eval-questions.json", import.meta.url)`

- [ ] **Step 1: Write the failing test**

```js
test("every file the pack names exists", () => {
  assert.ok(existsSync(water.dataDir)); assert.ok(existsSync(water.evalQuestions)); assert.ok(readdirSync(water.drawings).length > 0);
});
test("no code outside the pack names the old data path", () => assert.equal(gitGrep(String.raw`["'\`]\.\.?/(\.\./)*data/`, ["src","apps","packages/core","scripts"]).length, 0));
```

- [ ] **Step 2: Run them and make sure they fail**

Run: `node --test packages/packs/water/test/data.test.mjs`
Expected: FAIL

- [ ] **Step 3: Move `data/` and re-point the references**

- [ ] **Step 4: Run the full suite and the drawing scripts**

Run: `npm test && node scripts/build-crosswalk.mjs --check 2>&1 | tail -1` (if the script has no `--check`, run it and confirm `git status` shows no changed data files)
Expected: all pass; no data file changed

- [ ] **Step 5: Commit** (`refactor(pack-water): Riverbend data moves into the pack`, same trailer)

### Task 10: Server app, saved-state v2 and the start-up check

**Files:**
- Move: `src/server.mjs` → `apps/server/server.mjs`, `src/state.mjs` stays in `src/` (it imports legacy `channelIds`; Plan 2 moves it)
- Modify: `package.json` `start` → `node --env-file-if-exists=.env apps/server/server.mjs`; `Dockerfile:15` CMD → `["node", "apps/server/server.mjs"]`; `README.md`, `scripts/live/boot.mjs`, `scripts/live/run.mjs`, `scripts/kg/eval-claude.mjs`, `scripts/live/ui-floor-story.md` paths; the `// Usage:` line at `server.mjs:2`
- Modify: `src/state.mjs`: `V = 2`; `snapshotOf` adds `pack: { id, version }`; `loadState(file, seed, pack)` as below
- Test: `test/state-v2.test.mjs`, `apps/server/test/smoke.test.mjs` (add `"apps/*/test/*.test.mjs"` to the `npm test` glob)

**Interfaces:**
- Consumes: `createSystem({ pack })` (Task 8)
- Produces: `loadState(file, seed, pack = { id: "water" }) => Snapshot | null`
  - No file: `null`
  - `s.v === 1`: rename the file to `${file}.v1.bak`, `console.warn` one line naming both paths, return `null`. The demo restarts from the seed (§6.13).
  - `s.v !== 2`: throw as today (`state format ${s.v}, expected 2`)
  - `s.seed !== seed`: throw as today
  - `s.pack?.id !== pack.id`: throw `${file}: saved for pack ${s.pack?.id}, not ${pack.id}`

- [ ] **Step 1: Write the failing tests**

```js
test("a v1 state file is set aside and the system starts fresh", () => {
  writeFileSync(f, JSON.stringify({ v: 1, seed: 7 })); assert.equal(loadState(f, 7), null);
  assert.ok(existsSync(`${f}.v1.bak`)); assert.ok(!existsSync(f));
});
test("a v2 snapshot round-trips and names its pack", () => { saveState(f, createSystem({ seed: 7 })); const s = loadState(f, 7); assert.equal(s.v, 2); assert.equal(s.pack.id, "water"); });
test("a state saved for another pack is refused", () => { /* write v:2 pack mining */ assert.throws(() => loadState(f, 7), /saved for pack mining, not water/); });
```
`smoke.test.mjs`: spawn `node apps/server/server.mjs 18830` with `WWOS_STATE` pointing at a temp file. Poll `http://127.0.0.1:18830/` until it answers 200 with `text/html` (10 s budget). Then request one pruned API route an existing server test already uses with `x-acting-user: P-001` and assert 200. Kill the process.

- [ ] **Step 2: Run them and make sure they fail**

Run: `node --test test/state-v2.test.mjs apps/server/test/smoke.test.mjs`
Expected: FAIL

- [ ] **Step 3: Move the server, bump the state, update the entry points**

- [ ] **Step 4: Run the full suite, then start the app by hand**

Run: `npm test`
Expected: all pass

Run: `npm start`, then open `http://127.0.0.1:8830/`. Walk J1, ask one question through Ask, run Permit Guard and Process Watch from the Agents screen, and approve one proposal. Do the same on `9fc04ce` in a second worktree (`git worktree add ../wwos-main 9fc04ce`, `npm start` there on port 8831) and compare.
Expected: the same screens, answers, tool lists and audit entries (new entries now carry `v: 2`)

- [ ] **Step 5: Commit** (`refactor(server): server app under apps/server; saved state v2 names its pack`, same trailer)

### Task 11: Seal the boundaries

**Files:**
- Modify: `packages/core/index.mjs`: the barrel re-exports the public core surface used by `src/` and the pack (registry, host, ontology, audit, harness, actions engine, agents runtime, kg tools, base-ops)
- Modify: `packages/core/test/industry-free.test.mjs`: add every water term found while moving (asset ids, tags and place names from `generate.mjs`/`region.mjs` that the first list missed)
- Test: `packages/core/test/core-alone.test.mjs`

**Interfaces:**
- Consumes: all previous tasks
- Produces: the guarantee Plan 2 builds on. A fresh process that imports only `@novatek/core` and loads only `core-base-ops` can create an ontology, run the action service and an agent, and build kg tools, with no `src/` or pack file in `import.meta` resolution.

- [ ] **Step 1: Write the failing test**

```js
test("core boots alone with no water and no legacy", async () => {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { loadExtensions, createOntology, createAudit, createActionService, createRuntime, createKgTools, createMemoryBackend } from "@novatek/core";
    import base from "@novatek/core/base-ops/index.mjs";
    loadExtensions([base]); const ont = createOntology(); const audit = createAudit();
    const actions = createActionService({ ont, audit });
    console.log(JSON.stringify({ ok: audit.verify(), tools: createKgTools({ backend: createMemoryBackend({ ont, tel: null }), ont, tel: null }).length }));`]);
  assert.equal(r.status, 0, String(r.stderr)); assert.equal(JSON.parse(r.stdout).ok, true);
});
test("the core's import closure stays inside packages/core", () => {
  // walk importsOf() (boundaries.test.mjs) from packages/core/index.mjs, resolving relative specifiers; skip node: and optional SDKs
  assert.deepEqual(closure("packages/core/index.mjs").filter((f) => !f.startsWith("packages/core/")), []);
});
```

- [ ] **Step 2: Run it and make sure it fails**

Run: `node --test packages/core/test/core-alone.test.mjs`
Expected: FAIL (barrel exports missing, or a core file still reaches `src/`)

- [ ] **Step 3: Fill the barrel and fix whatever the test finds**

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: all pass; record the new total in the commit body

- [ ] **Step 5: Commit** (`test(core): core boots alone; boundaries sealed for Plan 2`, same trailer)

---

## Self-Review notes

- **Spec coverage:**
  - §6.12 step 1 → Tasks 1-2. Step 2 (registries, three cycles) → Tasks 3-5 and 7.
  - Step 3 (Water pack) → Tasks 8-9.
  - §6.3a → Task 6.
  - §6.5 pack regulatory content → Tasks 4, 5, 8.
  - §6.11 industry-free and import-boundary tests → Tasks 1 and 11.
  - §6.13 state bump and audit versioning → Tasks 10 and 2.
  - Deferred by design: module folders, moving `state.mjs`, `site-agent.mjs` and the old tests, the module host and the licence (Plan 2); site gateway, telemetry ingest and deployment (Plan 3); console split (Plan 4); Mining starter (Plan 5).
- **Cycles on `9fc04ce`:** all three spec pairs were confirmed in the code. `actions.mjs` imports `context-pack.mjs` and `harness.mjs`, and both import `ACTIONS` back. `agents.mjs` imports `unnamer` from `kg/tools.mjs`, which imports `assetContext`/`approverRole`/`proposalAsks` back. Further cycles exist that are not in the spec's list: `actions`↔`studio`, `actions`↔`dream`, and `agent-release`→`kg/tools`→`agents`→`agent-release`. These go away as a side effect of Tasks 4-5, and `cycles.test.mjs` only pins the spec's three.
- **Type consistency:** `def`, `ActionDef`, `{ spec, logic }`, `{ name, make(deps) }`, `FUNCTIONS.processEdges`, `FUNCTIONS.packText`, `loadExtensions` and `createSystem({ pack })` are used with the same names in every task.
