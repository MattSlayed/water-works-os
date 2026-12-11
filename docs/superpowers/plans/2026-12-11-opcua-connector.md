# OPC UA Connector (read-only) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Water Works OS reads live values from a client's OPC UA server (or aggregator) through one read-only gateway, so every existing feature (health, tiles, time to limit, overview, trends) runs unchanged on real plant data.

**Architecture:** An industry-free gateway in `packages/core/opcua/` polls a session that can only `read` and `close` (a frozen guard object, so writes, method calls and subscriptions do not exist), scales values per a node map, keeps the received samples per sensor, and patches the existing telemetry object (`createTelemetry`, `packages/core/telemetry.mjs`) in place so every service that already holds `tel` gets OPC UA values with `source: "opcua"` and a sync time. Each connect and read batch goes into the hash-chained audit (`packages/core/audit.mjs`). The node map for the Riverbend demo lives in the Water pack; the status shows as one panel on the Works console.

**Tech Stack:** Node >= 22 plain ES modules, `node:test`, optional `node-opcua-client` (pending Decision D1), a local Playwright install for the browser check.

**Spec:** user agreement of 11 Dec 2026, the connector-direction notes and the SA/Japan connector research (kept outside this repo) (OPC UA findings: vendors support it; no SA or Japan utility confirmed with it switched on).

## Decisions for the user (answer before Task 1 ends)

- **D1, the OPC UA client library.** No OPC UA package is installed today (`node_modules` has none; `package.json` has only `optionalDependencies` for Anthropic and transformers). Options:
  - **A (recommended): add `node-opcua-client` pinned at `2.192.0` as an `optionalDependency`** (same pattern as `@anthropic-ai/sdk`). Facts from `npm view` on 11 Dec 2026: MIT licence; last published 8 Dec 2026 (active, one lead maintainer, Etienne Rossignon / Sterfive); engines `node >=22.13.0` (stricter than our `>=22`, so the Dockerfile's Node must be checked); the client package itself is 1.5 MB unpacked but pulls about 40 `node-opcua-*` packages plus `node-opcua-crypto`; total install size not measured, measure on install and record it. The meta-package `node-opcua` also bundles the server and nodesets; we do not need it.
  - **B: A plus `node-opcua-server` `2.192.0` as a devDependency**, so Task 7 also runs a real `opc.tcp://` server on localhost with Basic256Sha256 SignAndEncrypt. Costs a second large install, test-time only.
  - **C: no dependency, a hand-written minimal subset.** Rejected in this plan's view: OPC UA binary encoding plus SecureChannel signing and encryption is thousands of lines of security code; writing it ourselves is the riskiest option.
  - If the user says no to any dependency, Tasks 2, 3, 5, 6 and the fake-session half of Task 7 still ship (they never import the library); Task 4 is skipped and the connector cannot reach a real server.
- **D2, poll interval default.** Plan assumes 60 s (matches the 1-minute series), floor 1 s, stale after 3 missed intervals. Change here if the user wants otherwise.

## Global Constraints

- READ-ONLY, absolutely: nothing in this plan writes to an OPC UA server, calls a method, or creates a subscription or monitored item. The only OPC UA services used are Connect/CreateSession/ActivateSession, Read (attribute Value), CloseSession and Disconnect. SCADA setpoint writes are never allowed. A test proves a write attempt is refused (Task 3) and a source scan proves the adapter names no write, call or subscription API (Task 4).
- One gateway: agents, copilots and tools never touch OPC UA. They read `tel` as today. No agent tool, MCP tool or action is added.
- Security: endpoint must be `opc.tcp://`; security mode `SignAndEncrypt` by default, `Sign` accepted, `None` refused unless `WWOS_OPCUA_LAB=1`; policy `Basic256Sha256`, `Aes128_Sha256_RsaOaep` or `Aes256_Sha256_RsaPss`; `Basic128Rsa15` and `Basic256` refused. Certificate, private key and password come from files named by env (`WWOS_OPCUA_CERT_FILE`, `WWOS_OPCUA_KEY_FILE`, `WWOS_OPCUA_PASSWORD_FILE`, mounted from Secret Manager in Cloud Run), never from the repo or the node map. No secret appears in the audit, the status payload or an error message.
- The knowledge graph is the source of truth, read through the viewer's clearance-pruned view (`ont.view(v)`). OPC UA values attach only to `Sensor` objects that already exist; an unmapped node is ignored and a map row naming an unknown sensor is rejected, never auto-created. Status counts are over the viewer's visible sensors only.
- Agents propose, people approve, nothing auto-executes. This plan changes no permission, level or action; it adds no route (the status rides on the existing `GET /api/console`).
- Lean UI: the left menu stays at 7 items (`test/web.test.mjs:23`). No new menu item, side tab or `  async <name>(` view method in `web/app.js`. The status is one panel inside the existing `console()` view (Works console).
- Colour is never the only signal: every link state is a word ("reading", "backing off", "not configured", "lab: unencrypted"), and stale is a count in words.
- Industry-free: everything under `packages/core/opcua/` carries no water word; it is scanned automatically by `walkFiles(ROOT, "packages/core")` in `packages/core/test/industry-free.test.mjs:41`. Water-specific mapping (sensor ids like `SEN-HLP-B-vib_de`) lives in `packages/packs/water/data/riverbend/opcua-map.csv` only.
- Network: the connector only dials out to a reachable OPC UA server or aggregator. Nothing in this plan opens a port at the plant or accepts inbound OPC UA.
- Routes live in `apps/server/server.mjs`; 401 without an acting person (`asViewer`), as `/api/console` already does.
- Plain ES modules; the only new dependency is whatever D1 decides. Tests are `node:test` via `npm test` from PowerShell. Baseline: 2,041 tests green at `4db28ec`. A test that starts a server first deletes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `WWOS_LLM`, `WWOS_LLM_PROVIDER` from `process.env` (as `test/asset-context.test.mjs:15`).
- `web/sw.js`: no shell file is added, so `SHELL` stays `wwos-shell-v10`.
- Test-sensitive slices of `web/app.js` keep their anchors and order, notably `"  async ask(q)"`..`"  async console()"` (`test/web.test.mjs:701`); the new panel goes inside the `console()` body, after that anchor.
- Commits on `feat/opcua-connector` only. No merge, no push. Each commit message ends with a blank line, then exactly these two lines. From PowerShell: `git commit -m "<subject>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`nClaude-Session: https://claude.ai/code/session_01EMdWu4ioNtiUw9nyVU12Xd"`.

## Review Focus

1. **The server stops answering or the network drops mid-shift**: readings go stale after 3 intervals, `tel.latest` returns `null` (the existing "no data" path, `src/overview.mjs:45`), the run profile shows "no reading" not "stopped", and no alarm fires on an old value. Pinned in Task 3 (`stale after 3 missed intervals`) and Task 5 (`stale sensor reads as no data in the overview`).
2. **A map row with the wrong unit or scale** (kPa vs bar, raw counts): the row is rejected with its line number and the sensor stays on its old source; a wrong scale must never drive an alarm. Pinned in Task 2 (`unit mismatch rejects the row`).
3. **A lower-clearance viewer** must not learn of hidden sensors through the status counts. Pinned in Task 5 (`status counts are pruned to the viewer`).
4. **A Bad or Uncertain status code from the server** (sensor fault, comms loss at the PLC): the value is not stored, it counts under `bad`, and the sensor goes stale on schedule. Pinned in Task 3 (`bad status code is not a reading`).
5. **A misconfigured lab flag left on in production**: security `None` is accepted only with `WWOS_OPCUA_LAB=1`, and the panel then says "lab: unencrypted" in words on every load. Pinned in Task 2 and Task 6.

---

### Task 1: Decision gate, the OPC UA client library (D1)

**Files:**
- Modify (only if D1 = A or B): `package.json`, `package-lock.json`
- Test: `packages/core/test/opcua-dependency.test.mjs`

**Interfaces:**
- Produces: `node-opcua-client` resolvable by `import("node-opcua-client")` when installed; nothing else imports it except Task 4's adapter.

- [ ] **Step 1: Put D1 to the user** with the facts in "Decisions for the user". Do not edit `package.json` until the user answers. Record the answer and the measured install size in this plan's D1 line.
- [ ] **Step 2: Write the failing test** `packages/core/test/opcua-dependency.test.mjs`: `test("the OPC UA client is optional and pinned")` asserts `pkg.optionalDependencies["node-opcua-client"] === "2.192.0"` and that `dependencies` (if present) has no `node-opcua*` key; if D1 = B also asserts `pkg.devDependencies["node-opcua-server"] === "2.192.0"`. If D1 = C or no, the test instead asserts no `node-opcua*` key anywhere in `package.json`.
- [ ] **Step 3: Run it to verify it fails.** Run: `node --test packages/core/test/opcua-dependency.test.mjs`. Expected: FAIL (key missing).
- [ ] **Step 4: Install** with `npm install --save-optional --save-exact node-opcua-client@2.192.0` (plus `npm install --save-dev --save-exact node-opcua-server@2.192.0` for B). Check the `Dockerfile` base image Node is >= 22.13; if not, note it and bump it in this commit.
- [ ] **Step 5: Run `npm test`.** Expected: 2,042 pass, 0 fail.
- [ ] **Step 6: Commit** `chore(opcua): pin node-opcua-client 2.192.0 as optional` with the trailer.

### Task 2: Config, security policy and node map

**Files:**
- Create: `packages/core/opcua/config.mjs`
- Create: `packages/packs/water/data/riverbend/opcua-map.csv`
- Test: `packages/core/test/opcua-config.test.mjs`, `packages/packs/water/test/opcua-map.test.mjs`

**Interfaces:**
- Produces: `opcuaConfig(env, readFile = fs.readFileSync) -> null | { endpoint, securityMode, securityPolicy, lab, user, password, certificate, privateKey, pollMs, staleAfter, mapFile }` (null when `WWOS_OPCUA_ENDPOINT` is unset; throws `Error` naming the env var on any refused value, never echoing a secret).
- Produces: `parseNodeMap(text, ont) -> { rows: [{ nodeId, sensorId, unit, scale, offset }], rejected: [{ line, reason }] }`. CSV header `nodeId,sensorId,unit,scale,offset` (scale default 1, offset default 0); a `.json` array of the same objects is also accepted (`text` starting with `[`).
- Env: `WWOS_OPCUA_ENDPOINT`, `WWOS_OPCUA_SECURITY_MODE` (default `SignAndEncrypt`), `WWOS_OPCUA_SECURITY_POLICY` (default `Basic256Sha256`), `WWOS_OPCUA_LAB`, `WWOS_OPCUA_USER`, `WWOS_OPCUA_PASSWORD_FILE`, `WWOS_OPCUA_CERT_FILE`, `WWOS_OPCUA_KEY_FILE`, `WWOS_OPCUA_POLL_MS` (default 60000, floor 1000), `WWOS_OPCUA_STALE_AFTER` (default 3), `WWOS_OPCUA_MAP_FILE`.

- [ ] **Step 1: Write the failing tests** in `opcua-config.test.mjs`:
  - `unset endpoint means no connector`: `opcuaConfig({})` is `null`.
  - `defaults are SignAndEncrypt and Basic256Sha256`: with only the endpoint, cert and key files set (stub `readFile`), `securityMode === "SignAndEncrypt"`, `securityPolicy === "Basic256Sha256"`, `pollMs === 60000`, `staleAfter === 3`.
  - `None is refused without the lab flag`: `WWOS_OPCUA_SECURITY_MODE=None` throws `/WWOS_OPCUA_SECURITY_MODE/`; with `WWOS_OPCUA_LAB=1` it returns `lab: true`.
  - `weak policies are refused`: `Basic128Rsa15` and `Basic256` each throw `/WWOS_OPCUA_SECURITY_POLICY/`.
  - `only opc.tcp endpoints`: `http://x:4840` throws `/WWOS_OPCUA_ENDPOINT/`.
  - `secrets come from files and never appear in errors`: a password file holding `s3cret!` loads into `password`; a later refusal's message does not contain `s3cret!`.
  - `poll interval has a floor`: `WWOS_OPCUA_POLL_MS=10` gives `pollMs === 1000`.
  - `node map: unknown sensor is rejected, never created`: a row naming `SEN-NOPE` lands in `rejected` with its line number, and `ont.get("SEN-NOPE")` stays undefined.
  - `node map: unit mismatch rejects the row`: a row whose `unit` differs from the sensor's `unit` in the ontology is rejected with reason `/unit/`.
  - `node map: duplicate nodeId or sensorId is rejected` (second occurrence only).
  - `node map: JSON form parses to the same rows as CSV`.
  - Use a two-sensor ontology fixture with neutral ids (`S-1`, `S-2`), so the core test carries no water word.
- [ ] **Step 2: Run to verify they fail.** Run: `node --test packages/core/test/opcua-config.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `opcuaConfig` and `parseNodeMap` in `packages/core/opcua/config.mjs`.** No library import. Units compare as exact strings.
- [ ] **Step 4: Write `opcua-map.csv`** in the Water pack: one row per sensor of two assets the demo already alarms on (the high-lift pump `SEN-HLP-B-*` and one more of the implementer's choice), `nodeId` in the form `ns=2;s=<sensorId>` (the fake session in Task 3 serves that form), units copied from each sensor's KG `unit`, scale 1, offset 0. Add one deliberately unmapped node to the fake's node set later, not to this file.
- [ ] **Step 5: Write `opcua-map.test.mjs`**: `the Riverbend node map parses cleanly against the seeded plant` (`rejected` is empty, `rows.length` equals the file's data lines).
- [ ] **Step 6: Run `npm test`.** Expected: all pass (industry-free scan included).
- [ ] **Step 7: Commit** `feat(opcua): config with refused weak security, and the node map` with the trailer.

### Task 3: Read-only session guard, fake server and gateway

**Files:**
- Create: `packages/core/opcua/gateway.mjs`
- Create: `packages/core/opcua/fake-session.mjs`
- Test: `packages/core/test/opcua-gateway.test.mjs`

**Interfaces:**
- Consumes: `parseNodeMap` rows (Task 2); `createAudit().append` (`packages/core/audit.mjs`).
- Produces: `readOnlySession(raw) -> Readonly<{ read(nodeIds: string[]): Promise<Array<{ nodeId, value: number, status: "Good"|"Uncertain"|"Bad", sourceTimestamp: string }>>, close(): Promise<void> }>`, a frozen object built only from `raw.read` and `raw.close`; any other property is absent, and assigning one throws in strict mode.
- Produces: `createOpcuaGateway({ connect: () => Promise<raw session>, rows, audit, endpoint, lab = false, now = () => new Date().toISOString(), pollMs, staleAfter, maxBatch = 500, maxBackoffMs = 900000 }) -> Readonly<{ poll(): Promise<void>, stop(): Promise<void>, latest(sensorId), samples(sensorId): Array<{ t, v }>, sourceOf(sensorId): "opcua"|null, status(visibleSensorIds?: Set<string>) -> { state: "reading"|"lab: unencrypted"|"backing off", endpoint, lastReadAt, mapped, unmapped, stale, bad, nextTryAt } }>` (`state` is `"lab: unencrypted"` instead of `"reading"` when `lab`). No method named write, call, subscribe or set exists.
- Produces: `createFakeSession({ nodes: Map<nodeId, () => { value, status? }>, fail?: () => boolean, clock }) -> raw session` with `read`, `close`, and a `write`/`call` pair that record into `fake.calls` so a test can prove they are never reached; `fake.calls` lists every call by name.

- [ ] **Step 1: Write the failing tests** in `opcua-gateway.test.mjs` (neutral sensor ids, a fake clock):
  - `a write attempt is refused`: `const s = readOnlySession(fake)`; `assert.equal(s.write, undefined)`, `assert.equal(s.call, undefined)`, `assert.throws(() => { "use strict"; s.write = () => {}; }, TypeError)`, `assert.ok(Object.isFrozen(s))`; same four checks on the gateway object; after a full poll `fake.calls` contains only `read` (and `close` after `stop`), never `write` or `call`.
  - `a poll scales values and stamps source and sync time`: row `scale 0.1, offset 2`, raw 100 gives `latest(id)` `{ value: 12, at: <sourceTimestamp>, quality: "good", source: "opcua", syncedAt: <now> }`.
  - `unmapped nodes are ignored`: the fake serves an extra node not in the rows; it is never requested and `status().unmapped` counts KG sensors with no row, not server nodes.
  - `bad status code is not a reading`: `status: "Bad"` stores nothing, `status().bad === 1`.
  - `stale after 3 missed intervals`: after a good read, advance the clock 3 x `pollMs` + 1 ms with failing reads; `latest(id) === null`, `status().stale === 1`; a later good read clears it.
  - `backoff doubles on failure and resets on success`: `nextTryAt` gaps go `pollMs`, `2 x`, `4 x` ... capped at `maxBackoffMs`; `state === "backing off"`; one success returns `state === "reading"`.
  - `batches never exceed maxBatch`: 1,201 rows with `maxBatch 500` make 3 `read` calls.
  - `every connect and read batch is audited, without values or secrets`: after connect plus 2 polls, the audit has 1 `opcua_connect` and 2 `opcua_read` entries, each `{ actor: "OPCUA", actorKind: "system", outcome: "done"|"failed", ref: endpoint }` with counts in `trace.observed`; `audit.verify() === true`; no entry string contains a password.
- [ ] **Step 2: Run to verify they fail.** Run: `node --test packages/core/test/opcua-gateway.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `readOnlySession`, `createOpcuaGateway`** in `gateway.mjs` and `createFakeSession` in `fake-session.mjs`. The gateway keeps per sensor an array of `{ t, v }` capped at 7 days of samples (`10080 x 60000 / pollMs`), stale when `now - lastReceived > staleAfter x pollMs`. `endpoint` in `status()` and the audit is host and port only (strip any `user:pass@`). Stale and backoff are pure functions of `now()`, so the tests drive time; the server owns the timer (Task 5).
- [ ] **Step 4: Run `npm test`.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(opcua): read-only gateway with stale, backoff and audit, and a fake session` with the trailer.

### Task 4: The real OPC UA adapter (skip if D1 is no)

**Files:**
- Create: `packages/core/opcua/node-opcua-session.mjs`
- Test: `packages/core/test/opcua-adapter.test.mjs`

**Interfaces:**
- Consumes: `opcuaConfig` result (Task 2).
- Produces: `connectNodeOpcua(cfg) -> Promise<raw session { read(nodeIds), close() }>` using `OPCUAClient.create({ securityMode, securityPolicy, certificateFile, privateKeyFile, endpointMustExist: true, connectionStrategy: { maxRetry: 0 } })`, `client.connect`, `client.createSession({ type: UserTokenType.UserName, userName, password })` (anonymous only when `cfg.lab`), `session.read([{ nodeId, attributeId: AttributeIds.Value }])`, mapping each DataValue to `{ nodeId, value, status, sourceTimestamp }`; `close` runs `session.close()` then `client.disconnect()`. The library is loaded with `await import("node-opcua-client")`; if that throws, `connectNodeOpcua` throws `"OPC UA client not installed (decision D1)"`. Retries are the gateway's job, so the library's own retry is off.

- [ ] **Step 1: Write the failing tests**:
  - `the adapter names no write, call or subscription API` (always runs): read the source text; assert it does not match `/\.write\(|writeSingleNode|\.call\(|callMethod|createSubscription|ClientSubscription|monitor|setValue|historyUpdate|addNodes|deleteNodes/`.
  - `missing library gives the D1 message` (runs only when `import("node-opcua-client")` fails; else `t.skip`).
  - If D1 = B: `reads a real server with SignAndEncrypt` starts `node-opcua-server` on `opc.tcp://localhost:<free port>` with one variable `ns=1;s=V1 = 42`, Basic256Sha256 SignAndEncrypt, a throwaway self-signed cert in `os.tmpdir()`; asserts `read(["ns=1;s=V1"])` gives `value 42, status "Good"`; then a server-side check that the session's write count stays 0. Skips when the dev dependency is absent.
- [ ] **Step 2: Run to verify they fail.** Run: `node --test packages/core/test/opcua-adapter.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `connectNodeOpcua`** in `node-opcua-session.mjs` as described.
- [ ] **Step 4: Run `npm test`.** Expected: all pass (skips reported, not failures).
- [ ] **Step 5: Commit** `feat(opcua): node-opcua read-only adapter` with the trailer.

### Task 5: Readings into telemetry, server wiring and the status payload

**Files:**
- Create: `packages/core/opcua/attach.mjs`
- Modify: `apps/server/server.mjs` (startup near `kgToolsFor`, `:116-130`; `consolePayload`, `:282`)
- Modify: `src/history.mjs:12-24` (source label only)
- Test: `test/opcua-telemetry.test.mjs`

**Interfaces:**
- Consumes: `createOpcuaGateway`, `createFakeSession`, `opcuaConfig`, `parseNodeMap`, `connectNodeOpcua`.
- Produces: `attachOpcua(tel, gateway) -> tel` mutating the same object so every service already holding `tel` sees it: for a sensor with `gateway.sourceOf(id) === "opcua"`, `latest(id)` returns `gateway.latest(id)` (null when stale), `history(id, n)` returns the last `n` sample values, `series(id, from, to)` returns samples inside the window (gaps stay gaps); other sensors fall through to the original methods. Adds `tel.sourceOf(id) -> "opcua" | null`.
- Produces: `startOpcua(sys, env) -> Promise<{ gateway, stop() } | null>` in `apps/server/server.mjs`: null when `opcuaConfig(env)` is null; when `WWOS_OPCUA_ENDPOINT=fake:` and `WWOS_OPCUA_LAB=1`, `connect` is `createFakeSession` over the map's nodes driven by `tel`'s own synthetic values (so the demo works with no PLC); otherwise `connectNodeOpcua(cfg)`. Polls with `setInterval(gateway.poll, cfg.pollMs).unref()`. Sets `sys.opcua = gateway`.
- Produces: `consolePayload(v).opcua -> null | gateway.status(visibleSensorIdsFor(v))` where visible ids are `ont.view(v).list("Sensor")` ids.
- Produces: `readHistory` replies `source: "opcua"` when `tel.sourceOf?.(id) === "opcua"`; `SOURCES` unchanged.

- [ ] **Step 1: Write the failing tests** in `test/opcua-telemetry.test.mjs` (built on `createSystem()`, the Riverbend map and a fake session; deletes the four LLM env vars first):
  - `mapped sensors read from OPC UA with source and sync time`: after one poll, `sys.tel.latest("SEN-HLP-B-vib_de").source === "opcua"`.
  - `unmapped sensors keep their old source`: a sensor not in the map returns the store's reading with no `source` key.
  - `the overview, health and time to limit run unchanged`: `GET /api/overview` and the asset health for `HLP-B` return 200 with the same keys as without OPC UA.
  - `stale sensor reads as no data in the overview`: advance past 3 intervals with the fake failing; the overview's figure for that sensor is `null` (not 0) and no new alert is raised from the stale value.
  - `the trend says where it came from`: `readHistory(..., "SEN-HLP-B-vib_de", "4h").source === "opcua"`.
  - `status counts are pruned to the viewer`: mark one mapped sensor's asset manager-only; for `P-028` `c.opcua.mapped` is one less than for `P-001`.
  - `no connector configured means opcua is null` in `/api/console`.
  - `the lab fake needs the lab flag`: `WWOS_OPCUA_ENDPOINT=fake:` without `WWOS_OPCUA_LAB=1` makes `startOpcua` throw `/WWOS_OPCUA_LAB/`.
- [ ] **Step 2: Run to verify they fail.** Run: `node --test test/opcua-telemetry.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `attachOpcua`** in `packages/core/opcua/attach.mjs`, **`startOpcua`** and the `consolePayload` field in `apps/server/server.mjs`, and the one-line source label in `src/history.mjs`. Start OPC UA after `createSystem` and before `listen`; a failed first connect logs one line, leaves `state: "backing off"`, and never stops the server.
- [ ] **Step 4: Run `npm test`.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(opcua): readings land in telemetry; status on the console payload` with the trailer.

### Task 6: Status panel on the Works console, and the network note

**Files:**
- Modify: `web/app.js` (inside `async console()`, `:372`, as one more `<section class="panel">` beside "Agent activity")
- Create: `deploy/opcua-network.md`
- Test: `test/opcua-panel.test.mjs`

**Interfaces:**
- Consumes: `c.opcua` from `/api/console` (Task 5): `{ state, endpoint, lastReadAt, mapped, unmapped, stale, bad, nextTryAt }` or `null`.

- [ ] **Step 1: Write the failing tests** in `test/opcua-panel.test.mjs` (fetch `/app.js` as `test/web.test.mjs` does, and render through a started server with the fake):
  - `the panel is inside the console view`: `app.js` slice from `"  async console()"` to the next `"  async "` contains `aria-label="Plant data link"`.
  - `no new view method or menu item`: the `^  async (\w+)\(` list equals the one at `4db28ec` (hard-code it in the test) and the seven `data-nav` items are unchanged.
  - Copy pinned exactly: heading `Plant data link · OPC UA, read only`; not configured: `No OPC UA server configured.`; otherwise lines `Link: <state>` (one of `reading`, `backing off`, `lab: unencrypted`), `Last read: <lastReadAt or "never">`, `Sensors mapped: <n> · not mapped: <n>`, `Stale: <n>` and, when `bad > 0`, `Bad quality: <n>`; when backing off, `Next try: <time>`.
  - `sw.js` still says `wwos-shell-v10`.
- [ ] **Step 2: Run to verify they fail.** Run: `node --test test/opcua-panel.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement the panel** with `esc()` on every server string; state is a word, never only a colour; stale and bad use the existing warning text style plus the word.
- [ ] **Step 4: Write `deploy/opcua-network.md`** (one page): the connector dials out only; three patterns with a plain diagram each: (1) OPC UA server or aggregator in the plant DMZ, firewall allows outbound from WaterOS to `opc.tcp` port 4840 only, nothing inbound to the control network; (2) data diode or one-way gateway pushing to an aggregator on the IT side, which WaterOS reads; (3) WaterOS on-prem in the DMZ for sites with no outbound internet. Plus: use a server-side OPC UA user whose role is read-only (defence in depth with our code), trust the server certificate explicitly, the env vars from Task 2, and the D1 Node floor.
- [ ] **Step 5: Run `npm test`.** Expected: all pass.
- [ ] **Step 6: Commit** `feat(opcua): link status on the Works console; network patterns note` with the trailer.

### Task 7: End to end on the fake server, and the browser check

**Files:**
- Create: `scripts/opcua-e2e.mjs`
- Test: `test/opcua-e2e.test.mjs`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write `test/opcua-e2e.test.mjs`**: start `apps/server/server.mjs` in-process with `WWOS_OPCUA_ENDPOINT=fake:`, `WWOS_OPCUA_LAB=1`, `WWOS_OPCUA_POLL_MS=1000`, `WWOS_OPCUA_MAP_FILE` at the Riverbend map; wait for two polls; assert `/api/console` gives `opcua.state === "lab: unencrypted"`, `mapped` equals the map's row count, `stale === 0`; the audit route lists `opcua_connect` and `opcua_read` entries and `audit.verify()` is true; then stop the fake from answering, wait 3 intervals, and assert `stale === mapped`. If D1 = B, repeat the first half against the real `node-opcua-server` from Task 4 with SignAndEncrypt and `state === "reading"`.
- [ ] **Step 2: Run it.** Run: `node --test test/opcua-e2e.test.mjs`. Expected: PASS.
- [ ] **Step 3: Write `scripts/opcua-e2e.mjs`**: starts the server as in Step 1 on a free port, launches headless Chromium (a local Playwright install), signs in as `P-001`, opens `#/console`, waits for `[aria-label="Plant data link"]`, saves a screenshot to the scratchpad, prints the panel's text, and exits non-zero if the text lacks `Link: lab: unencrypted` or `Sensors mapped:`.
- [ ] **Step 4: Run it.** Run: `node scripts/opcua-e2e.mjs`. Expected: exit 0, the panel text printed, screenshot path printed. Look at the screenshot: the panel reads in words at 1280 and 390 px widths with no clipping.
- [ ] **Step 5: Run `npm test` from PowerShell.** Expected: all pass, 0 fail.
- [ ] **Step 6: Commit** `test(opcua): end to end on the fake server, and the panel browser check` with the trailer.

## Follow-ups after the final review (not fixed on this branch)

- Gate before live use: plant replay clock vs PLC wall time (trends, time-to-limit and overview means read "no data" against a real PLC).
- Server pin matches the exact leaf certificate only; a server that sends a chain is refused.
- Lab `None` path still lets node-opcua write its own throwaway key under %APPDATA% on a fresh machine.
- Telemetry tab live refresh does not update the source label; anatomy-figure readings unlabelled.
- "Next try" time can drift from the real retry; a constant value repeats its sample time; "Stale" counts only sensors that once had data.
- A missing node-opcua-client looks like a network fault on the panel; every viewer sees the endpoint host:port.
- `sourceOf`/`unmapped` scan rows linearly; audit volume high in the lab fake; refuse or document a poll under 60000 in fake mode.
- Endpoint accepts non-numeric port, ?query, #fragment; whitespace-only password not refused; guard `maxBatch <= 0`.
- Tripwire: strips comments before strings; a call chained on `createSession(...)` is not caught.
- Explicit `source=historian` for a mapped sensor still asks the Historian; label it as a synthetic copy.
