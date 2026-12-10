# Twin views: the eight XMPro gaps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the eight ranked gaps of section 6 of the XMPro twin-views comparison: Overview click-through, a hover card with top alert and worst reading, a sensor tile row, work-order history and next due, alerts pinned over the asset model with the faulted part tinted, a class view on the Assets page, a derived health index with an Asset / Operations lens, and consequence plus time-to-limit on each recommendation.

**Architecture:** Two new pure, industry-free server modules (`src/asset-health.mjs` for one asset, `src/asset-classes.mjs` for a class) compute every figure from objects already read through the viewer's pruned view (`ont.view(v)`). `apps/server/server.mjs` adds those figures to `/api/plant` machines and `/api/assets/:id/model`, adds `GET /api/assets/classes`, and passes consequences into `overview()`. One new pure web module (`web/asset-views.js`, like `web/overview.js`) renders cards, tiles, lists and the class view; `app.js`, `plant.js` and `twin.js` only wire them.

**Tech Stack:** Node 22 ES modules, `node:test`, three.js 0.160 (already vendored by import map). No new dependencies, no build step.

**Spec:** `C:\Users\user-pc\OneDrive\Documents\NOVATEK LLC\04 KNOWLEDGE-BASE\Project-Scopes\Project Scope's\Business Brain\Knowledge-Capture Intel\08b-xmpro-digital-twin-views.md`, section 6 (the eight gaps) and the patterns it cites in section 3 (T4, T5, T6, A1, A2, A4, A6, A7, A8, A12, T8, C1, C2, C4).

## Global Constraints

- Lean UI: the left menu stays at 7 items (`test/web.test.mjs:23`, `:938`). Features fold into existing pages and sections. No new side tab, no new menu item, and no new `  async <name>(` view method in `app.js` (the lean-nav test at `test/web.test.mjs:26-33` requires every such method to have a section).
- The knowledge graph is the source of truth: every figure is read through the viewer's clearance-pruned view (`ont.view(v)`, the same view `consolePayload` and `plantPayload` use). Nothing hidden from a viewer may appear in a hover card, tile, list, count or tint, and no hidden object may lower or raise a health score.
- Agents propose, people approve: nothing in this plan executes an action. Every new route is a GET.
- Colour is never the only signal: severity and band are always words; every chart is `role="img"` with a spoken sentence in `aria-label` (as `gaugeSvg` in `web/overview.js:12-19`).
- Health index: derived only from data we hold, labelled "derived", with its formula shown to the user (the `HEALTH_FORMULA` text, Task 1). No RUL, no live camera.
- Time-to-limit: a straight-line fit over the last 24 h of the store's readings, shown only when the reading is inside its limit and trending toward it, within 168 h, and always labelled an estimate. Otherwise omitted.
- New pure server logic that may later move to a module carries no water word: `src/asset-health.mjs` and `src/asset-classes.mjs` join `src/overview.mjs` in the scan in `packages/core/test/industry-free.test.mjs:47-51`. `src/overview.mjs` must still pass it (so it never spells the consequence's `storageHours` field: it passes the object through).
- Routes live in `apps/server/server.mjs`: 400 on bad input, 401 without an acting person (`asViewer`, l.235-239, already does this), 404 when the object is missing or hidden.
- Plain ES modules, no build step, no new dependencies. Tests are `node:test` via `npm test`, run from PowerShell (node is not on the Git Bash path). Baseline: 1,979 tests green at `12be9a6`.
- `web/sw.js`: adding `/asset-views.js` to the shell file list bumps `SHELL` from `wwos-shell-v9` to `wwos-shell-v10`, and `test/phase-d.test.mjs:354` changes with it.
- Test-sensitive source slices: `test/web.test.mjs:701` slices `app.js` from `"  async ask(q)"` to `"  async console()"`; `:945` slices `"  async overview()"` to `"  async refreshOverview()"`; `test/ask-page.test.mjs:7` slices `"// ---------- Ask:"` to `"const views = {"`; `test/procedure-card.test.mjs:161` slices from `"// the chips (Phase B ruling 8)"` to the next `"drawTab();"`. Keep those anchors and their order; put new top-level helpers in `web/asset-views.js`, not between those anchors.
- Keep the asset page's Telemetry tab: `src/figures.mjs:24` and the figure pages say "Readings: Telemetry tab".
- Commits go on `feat/twin-views` only. No merge, no push. Each commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A viewer with lower clearance** must not see a hidden alert's title, count or effect on health, in any of the hover card, health, class counts or lens tint. Pinned in Task 1 (a manager-only alert on HLP-B: P-001 sees it and a lower score, P-028 sees neither) and Task 4 (the Chlorinator and Diesel generator classes are absent for P-028).
2. **A sensor with no limit or no reading** (every flow meter in the seed) must read "NO LIMIT SET" or "NO DATA", never NORMAL, and must not count in health or the worst reading. Pinned in Task 1 (`worstReading`, `healthOf`) and Task 3 (`tileHtml`).
3. **The plant clock past the historian's end** (no readings in the window) must drop the time-to-limit, never show 0 h. Pinned in Task 6.
4. **An asset with no parts, no figure or no health data** (GEN-1, the reservoirs, the sample point) must still render its page: pins as a list only, "Health: no data", "No planned job booked". Pinned in Tasks 1 and 3.
5. **A phone (under 720 px) or a browser without WebGL** gets the flat SVG plan: no hover card and no lens, but tapping a machine still opens its asset page (`bindMap` and `data-href` already do this). Pinned in Task 5 (the lens lives inside `#ovtwin`, which `flat()` replaces) and Task 7 (390 x 844).

## Rulings made while planning (data checked against `createSystem({ seed: 7 })` on 2026-12-10)

- **R1 Alert to part.** No Alert carries a `partId`. `raise_alert` on a Part target stores `targetId: <part id>` and `assetId: <its asset>` (`packages/core/base-ops/actions.mjs:202-206`), so an alert's part is its `targetId` when that is a visible Part. Sensors carry no part link (their `anchor.geometryId` names a scene node such as `GEO-HLP-B_Base`, not a Part), so a sensor alarm is listed, never tinted. A Finding has `partId`; only an open one (`verified === false`, not `withdrawn`, as `tag_part` writes at `src/actions-legacy.mjs:399`) marks a part. The seed's three findings are verified and closed, and its one alert has no asset, so the seed shows **no tinted part**: list only.
- **R2 Work-order timestamps.** Seed and ERP work orders have `planned` (date) and `closed` (date) and no creation time; `requested` (ISO) exists only on work orders created in WaterOS (`create_work_order`) or synced from Odoo (`x_requested_at`, `src/odoo-sync.mjs:118`). "Work order to closed" is timed from `requested`, else from `planned`, and the view says how many were timed from the planned date. "Alert to work order" needs `WorkOrder.source === alert.id` (set only by the Work Pack agent, `src/agents-legacy.mjs:416`): the seed has none, so it reads "no data".
- **R3 Next due.** There is no PM interval field. Next due is the earliest open (not closed or cancelled) PM work order with a `planned` date; none reads "No planned job booked". No due date is extrapolated. Seed: HLP-B `WO-26043`, planned 2026-10-20, plant date 2026-10-14: "Due in 6 days". "Due" in the class view is within 14 days; "overdue" is planned before today and still open. Last service is the latest `closed` date of a closed PM; none reads "none on record".
- **R4 Consequence.** An alert carries `consequence` only after Maintenance Triage ranks it (`rank_alert`); a proposal never does. The Overview uses the alert's own ranked consequence when present, else the existing `assess("consequence", { view, tel }, assetId)` over the viewer's view (`src/assess.mjs:85-99`). "not enough data" (the viewer cannot see the stores or the outgoing flow) reads "Consequence: not enough data". An item with no asset shows no consequence line.
- **R5 Health formula** (pinned in Task 1): starts at 100; minus 25 for each sensor past its alarm limit, 40 for each open critical alert, 25 high, 10 medium, 5 low, and 10 for each planned job past its date; the total deduction counts 1.5 times on a criticality A asset; rounded with `Math.round`, never below 0. Good 80 and up, fair 50 to 79, poor under 50. `null` ("no data") when the viewer sees no sensor with both a limit and a reading, no work order and no active alert on the asset. Seed, P-001: HLP-B 63 fair (vibration 5.891 past 4.5, criticality A), F07 75 fair, GEN-1 and the reservoirs no data, every other asset 100 good.
- **R6 Health is computed on read, not stored.** It is a view over KG objects; writing it back would make a second source of truth that goes stale on every reading.
- **R7 Fault tint.** `twin.highlight(ids, { fault: true })` sets a separate, persistent fault set painted red under the select and look-here colours, so the Copilot's `highlight(r.lookHere)` and the Reset button (`highlight([])`) do not wipe it.
- **R8 Work-order history lives in the Brief tab**, with next due also in the page header. No new tab.
- **R9 Overview lens** acts on machines only (structures carry no asset). Asset view: poor tints `fault`, fair tints `watch`, good and no data keep the state colour; a spoken line under the camera bar gives the counts.

---

### Task 1: Asset facts on the server (health, worst reading, top alert, next due, faulted parts)

**Files:**
- Create: `src/asset-health.mjs`
- Modify: `apps/server/server.mjs:55` (import), `:258` (helper beside `latest`), `:358-361` (`plantPayload` machines), `:700-705` (`/api/assets/:id/model`)
- Modify: `packages/core/test/industry-free.test.mjs:47-51` (scan the list `["src/overview.mjs", "src/asset-health.mjs", "src/asset-classes.mjs"]`, skipping a file that does not exist yet; test name becomes "the overview and twin-view logic carry no water word")
- Test: `test/asset-health.test.mjs`

**Interfaces:**
- Consumes: the server's `latest(s)` shape `{ id, name, unit, value, at, quality, alarmHi, alarmLo }` (server.mjs:258).
- Produces (all exported from `src/asset-health.mjs`):
  - `HEALTH_FORMULA: string`, exactly: `"Derived from the records you can see: starts at 100; minus 25 for each sensor past its alarm limit, 40 for each open critical alert, 25 high, 10 medium, 5 low, and 10 for each planned job past its date; deductions count 1.5 times on a criticality A asset; never below 0. Good is 80 and up, fair 50 to 79, poor under 50."`
  - `pastLimit(s) -> boolean` (value present and above `alarmHi` or below `alarmLo`).
  - `healthOf({ asset, sensors, alerts, workOrders, today }) -> { score: number, band: "good"|"fair"|"poor", deductions: [{ why: string, points: number }], weight: 1|1.5, formula: string } | null`; `today` is `YYYY-MM-DD`; `alerts` are active ones.
  - `worstReading(sensors) -> { sensorId, name, value, unit, limit, side: "high"|"low", past: boolean } | null`: among sensors with a value and a limit, the highest of `value/alarmHi` and `alarmLo/value` (value > 0).
  - `topAlert(alerts) -> { id, title, severity } | null`: severity order critical, high, medium, low, then newest `at`.
  - `nextDue(workOrders, today) -> { id, title, planned, days: integer, overdue: boolean } | null` (R3; `days` = whole days between the two dates, negative when overdue).
  - `faultParts({ alerts, findings }) -> [{ partId, why: "alert"|"finding", id, text }]` (R1; alerts already carry `partId`; one entry per part, alert before finding).
  - Server helper `factsOf(view, a) -> { sensors, alerts, workOrders, health }` inside `createServer`, used by Tasks 1, 4.
  - `/api/plant` machine (visible asset only, beside `assetId/state/assetClass/alerts`): `topAlert`, `worst`, `health`.
  - `/api/assets/:id/model` adds: `alerts` (active, visible, each with `partId: string|null`, sorted as `topAlert`), `workOrders` (visible, sorted by `closed || planned || requested` descending), `nextDue`, `health`, `faultParts` (parts the viewer can see only).

- [ ] **Step 1: Write the failing tests** in `test/asset-health.test.mjs` (fresh `createSystem({ seed: 7 })` per mutating test; server pattern as `test/overview.test.mjs:9-17`):

```js
test("healthOf: the formula, the band and no data", () => {
  const s = (id, value, alarmHi = null, alarmLo = null) => ({ id, name: id, unit: "u", value, alarmHi, alarmLo });
  const a = { criticality: "A" }, today = "2026-10-14";
  const h = healthOf({ asset: a, sensors: [s("S1", 5.891, 4.5), s("S2", 74, 85), s("S3", 30)], alerts: [], workOrders: [{ kind: "PM", state: "open", planned: "2026-10-20" }], today });
  assert.equal(h.score, 63); assert.equal(h.band, "fair"); assert.equal(h.weight, 1.5); assert.equal(h.formula, HEALTH_FORMULA);
  assert.deepEqual(h.deductions, [{ why: "S1 is past its alarm limit", points: 25 }]);
  assert.equal(healthOf({ asset: a, sensors: [s("S1", 5.891, 4.5)], alerts: [{ severity: "critical", state: "active" }], workOrders: [], today }).score, 3);
  assert.equal(healthOf({ asset: { criticality: "B" }, sensors: [s("S1", 5, 4.5)], alerts: [], workOrders: [{ kind: "PM", state: "open", planned: "2026-10-01" }], today }).score, 65);
  assert.equal(healthOf({ asset: a, sensors: [s("S3", 30), s("S4", null, 4)], alerts: [], workOrders: [], today }), null);
});
test("worstReading, topAlert, nextDue and faultParts", () => { /* worst picks the highest ratio; a null value or no limit is skipped;
  nextDue: planned 2026-10-20 vs 2026-10-14 -> days 6, overdue false; planned 2026-10-11 -> days -3, overdue true; closed and CM ignored; none -> null;
  faultParts: an alert with partId "P1" and an open finding on "P1" -> one entry, why "alert"; a verified finding -> none */ });
test("/api/plant: each machine's top alert, worst reading and health, as the viewer sees them", async () => {
  const m = (d, tag) => d.machines.find((x) => x.tag === tag);
  const mgr = (await get("/api/plant")).json;
  assert.deepEqual(m(mgr, "HLP-B").worst, { sensorId: "SEN-HLP-B-vib_de", name: "DE vibration", value: 5.891, unit: "mm/s", limit: 4.5, side: "high", past: true });
  assert.equal(m(mgr, "HLP-B").topAlert, null); assert.equal(m(mgr, "HLP-B").health.score, 63); assert.equal(m(mgr, "HLP-B").health.band, "fair");
  assert.equal(m(mgr, "HLP-A").worst.sensorId, "SEN-HLP-A-current"); assert.equal(m(mgr, "HLP-A").worst.past, false);
  assert.equal(m(mgr, "GEN-1").health, null);
  const tech = (await get("/api/plant", "P-028")).json;
  for (const t of ["CHL-A", "CHL-B", "GEN-1"]) for (const k of ["assetId", "health", "worst", "topAlert"]) assert.ok(!(k in m(tech, t)), `${t}.${k}`);
});
test("a manager-only alert reaches the manager's card and health, and no one else's", async () => {
  // fresh system; s.ont.upsert({ id: "ALT-T1", type: "Alert", assetId: "AST-85704", targetId: "AST-85704", zoneId: "Z07", minClearance: "manager",
  //   audience: null, title: "Manager-only alert", severity: "critical", evidence: [], score: null, state: "active", at: s.tel.now() })
  // P-001: HLP-B topAlert.title "Manager-only alert", health.score 3, band "poor"
  // P-028: HLP-B topAlert null, health.score 63
});
test("/api/assets/:id/model: work orders, next due, health and pinned alerts", async () => {
  const m = (await get("/api/assets/AST-85704/model")).json;
  assert.deepEqual(m.workOrders.map((w) => w.id), ["WO-26043", "WO-26005", "WO-26008", "WO-26042"]);
  assert.deepEqual(m.nextDue, { id: "WO-26043", title: "HLP-B: 6-monthly inspection and overhaul", planned: "2026-10-20", days: 6, overdue: false });
  assert.equal(m.health.score, 63); assert.deepEqual(m.alerts, []); assert.deepEqual(m.faultParts, []);
  // fresh system: raise_alert { targetId: "PRT-HLP-B-10", title: "Seal leak", severity: "medium" } as P-001 ->
  // alerts[0].partId "PRT-HLP-B-10"; faultParts deepEqual [{ partId: "PRT-HLP-B-10", why: "alert", id: <its id>, text: "Seal leak" }]; health.score 48, band "poor"
  assert.equal((await get("/api/assets/NOPE/model")).status, 404);
  assert.equal((await get("/api/assets/AST-85704/model", null)).status, 401);
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/asset-health.test.mjs` from PowerShell. Expected: FAIL, `Cannot find module '../src/asset-health.mjs'`.
- [ ] **Step 3: Implement `src/asset-health.mjs`** (no imports; no water word, so no "filter", "reservoir" or "storage" in names or comments) and wire `factsOf` into `plantPayload` and the model route. `factsOf` reads `tel.sensorsFor(a.id).filter((s) => view.get(s.id)).map(latest)`, `view.list("Alert", active on a.id)`, `view.list("WorkOrder", on a.id)` and `today = tel.now().slice(0, 10)`. The model route adds `partId: view.get(x.targetId)?.type === "Part" ? x.targetId : null` to each alert, and passes `view.list("Finding", ...)` (its existing `findings`) to `faultParts`. Add the industry-free list change.
- [ ] **Step 4: Run to verify they pass.** `node --test test/asset-health.test.mjs packages/core/test/industry-free.test.mjs test/overview.test.mjs` then `npm test`. Expected: all pass (1,979 plus the new ones).
- [ ] **Step 5: Commit.** `git add src/asset-health.mjs apps/server/server.mjs packages/core/test/industry-free.test.mjs test/asset-health.test.mjs` and `git commit -m "feat(twin): asset health, worst reading, top alert, next due and faulted parts on the plant and asset payloads"`.

---

### Task 2: Overview twin: click through to the asset, and the hover card

**Files:**
- Create: `web/asset-views.js`
- Modify: `web/app.js:99` (`plantStates`), `:463` (`mountPlant` options in `overview()`)
- Modify: `web/plant.js:13` (import), `:396-398` (`nameOf`/`place`)
- Modify: `web/styles.css:206` (`.plabel.hover`)
- Modify: `web/sw.js:4-5` (`SHELL = "wwos-shell-v10"`, add `"/asset-views.js"` to `FILES`), `test/phase-d.test.mjs:354` (`v10`)
- Test: `test/asset-views.test.mjs`

**Interfaces:**
- Consumes: Task 1's machine fields `topAlert`, `worst`, `health`.
- Produces: `web/asset-views.js` exports `fmt(v) -> string` (same rule as `app.js` `num`, l.56: 0 dp at 100 and up, 1 dp at 10 and up, else 2 dp) and `cardLines(item) -> string[]`. `plantStates(d)` entries become `{ state, alerts, topAlert, worst, health }` so `setStates` refreshes the card (it `Object.assign`s into the item, plant.js:698-702).

- [ ] **Step 1: Write the failing tests** in `test/asset-views.test.mjs` (read sources with `fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8")`, as `test/procedure-card.test.mjs:161` does; the short paths below stand for that):

```js
test("cardLines: tag and state, the top alert, the worst reading against its limit, and health", async () => {
  const { cardLines } = await import("../web/asset-views.js");
  const worst = { sensorId: "SEN-HLP-B-vib_de", name: "DE vibration", value: 5.891, unit: "mm/s", limit: 4.5, side: "high", past: true };
  assert.deepEqual(cardLines({ tag: "HLP-B", state: "running", worst, health: { score: 63, band: "fair" }, topAlert: null }),
    ["HLP-B · running", "DE vibration 5.89 mm/s, alarm above 4.50 mm/s: past the limit", "Health 63 · fair (derived)"]);
  assert.equal(cardLines({ tag: "X", state: "running", topAlert: { id: "A", title: "Vibration high", severity: "high" } })[1], "Alert (high): Vibration high");
  assert.equal(cardLines({ tag: "P", worst: { name: "Pressure", value: 3.9, unit: "bar", limit: 3, side: "low", past: false } })[1], "Pressure 3.90 bar, alarm below 3.00 bar: within it");
  assert.deepEqual(cardLines({ tag: "GEN-1", state: "running", health: null }), ["GEN-1 · running"]);
});
test("the Overview twin opens the asset on click, and the hover label is the card", () => {
  const app = fs.readFileSync("web/app.js", "utf8"), ov = app.slice(app.indexOf("  async overview()"), app.indexOf("  async refreshOverview()"));
  assert.ok(ov.includes("onSelect: (it) => { if (it?.assetId) location.hash = `#/asset/${encodeURIComponent(it.assetId)}`; }"));
  assert.ok(app.includes("topAlert: m.topAlert, worst: m.worst, health: m.health"), "plantStates carries the card");
  const plant = fs.readFileSync("web/plant.js", "utf8");
  assert.ok(plant.includes('import { cardLines } from "./asset-views.js"') && plant.includes("cardLines(e.item).join(\"\\n\")"));
  assert.match(fs.readFileSync("web/styles.css", "utf8"), /\.plabel\.hover \{[^}]*white-space: pre-line/);
  assert.ok(fs.readFileSync("web/sw.js", "utf8").includes('"/asset-views.js"'));
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/asset-views.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** `cardLines`: line 1 is the existing machine label (`${tag} · ${state}`, or the tag alone); then `Alert (<severity>): <title>` if any; then `<name> <fmt value> <unit>, alarm above|below <fmt limit> <unit>: past the limit|within it` if any; then `Health <score> · <band> (derived)` if not null. In `plant.js` the hover label of a machine uses `cardLines(e.item).join("\n")`; the selected label and other kinds keep `nameOf`. In `app.js:463` add the `onSelect` exactly as the test says (plantSide's `assetId` rule: only an item with an asset navigates; a structure or valve click still just selects). Bump the shell and its test.
- [ ] **Step 4: Run to verify they pass.** `node --test test/asset-views.test.mjs test/web.test.mjs test/phase-d.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add web/asset-views.js web/app.js web/plant.js web/styles.css web/sw.js test/phase-d.test.mjs test/asset-views.test.mjs` and `git commit -m "feat(overview): the twin opens the asset on click; the hover card shows the top alert, worst reading and health"`.

---

### Task 3: The asset page: sensor tiles, work orders and next due, pinned alerts, faulted part, health

**Files:**
- Modify: `web/asset-views.js` (new exports below)
- Modify: `web/app.js:1056-1233` (`asset()`: header l.1067-1068, tile row before `.work` at l.1070, pins inside `.stage3d` at l.1072, Brief tab l.1093, after `mountModel` l.1135-1144)
- Modify: `web/twin.js:6` (`FAULT`), `:59-71` (`paint`), `:97` (`highlight`)
- Modify: `web/styles.css` (after l.144: `.tiles`, `.tile`, `.spark .lim`; after l.127: `.stage3d .pins`; `.pill.good/.fair/.poor` beside l.77-79)
- Test: `test/asset-views.test.mjs`

**Interfaces:**
- Consumes: Task 1's model route fields `alerts`, `workOrders`, `nextDue`, `health`, `faultParts`; `/api/telemetry/:id?window=24h` (`values: number[]`, server.mjs:707-713).
- Produces (`web/asset-views.js`): `TILE_WORD = { normal: "NORMAL", issue: "ISSUE", nolimit: "NO LIMIT SET", nodata: "NO DATA" }`; `limitSpark(values, s, esc) -> string` (svg, `role="img"`, dashed `<line class="lim">` per limit, y-range widened to include the limits; `""` under 2 values); `tileHtml(s, values, esc) -> string`; `dueText(next) -> string`; `workHtml(workOrders, next, esc) -> string`; `pinsHtml(alerts, faults, partsById, esc) -> string`; `healthHtml(h, esc) -> string`. `twin.highlight(ids, { fault } = {})` per R7.

- [ ] **Step 1: Write the failing tests** (in `test/asset-views.test.mjs`; `esc` as in `test/web.test.mjs:950`):

```js
test("tileHtml: value, unit, a spoken sparkline with dashed limit lines, and the word", async () => {
  const { tileHtml } = await import("../web/asset-views.js");
  const s = { id: "S1", name: "DE vibration", unit: "mm/s", value: 5.891, alarmHi: 4.5, alarmLo: null };
  const t = tileHtml(s, [2.1, 3, 5.891], esc);
  for (const x of ["5.89", "mm/s", ">ISSUE<", 'role="img"', 'aria-label="DE vibration over the last 24 h: 2.10 to 5.89 mm/s, alarm above 4.50 mm/s, issue"']) assert.ok(t.includes(x), x);
  assert.equal((t.match(/class="lim"/g) || []).length, 1);
  assert.ok(tileHtml({ ...s, value: 2 }, [2, 2.1], esc).includes(">NORMAL<"));
  const flow = tileHtml({ ...s, alarmHi: null }, [1, 2], esc); assert.ok(flow.includes(">NO LIMIT SET<") && !flow.includes('class="lim"'));
  const none = tileHtml({ ...s, value: null }, [], esc); assert.ok(none.includes(">NO DATA<") && !none.includes("<svg"));
});
test("dueText, workHtml, pinsHtml and healthHtml", async () => {
  const { dueText, workHtml, pinsHtml, healthHtml } = await import("../web/asset-views.js");
  assert.equal(dueText({ id: "W", days: 6, overdue: false }), "Due in 6 days");
  assert.equal(dueText({ id: "W", days: 1, overdue: false }), "Due in 1 day");
  assert.equal(dueText({ id: "W", days: 0, overdue: false }), "Due today");
  assert.equal(dueText({ id: "W", days: -3, overdue: true }), "Overdue by 3 days");
  assert.equal(dueText(null), "No planned job booked");
  assert.match(workHtml([], null, esc), /No work orders on record\./);
  const p = pinsHtml([{ id: "ALT-1", title: "Seal leak", severity: "medium", partId: "P1" }, { id: "ALT-2", title: "Vibration high", severity: "high", partId: null }],
    [{ partId: "P1", why: "alert", id: "ALT-1", text: "Seal leak" }], { P1: { name: "Mechanical seal" } }, esc);
  for (const x of ["Seal leak", ">medium<", "Mechanical seal", 'data-pin="P1"', "Vibration high", ">high<"]) assert.ok(p.includes(x), x);
  assert.equal((p.match(/data-pin=/g) || []).length, 1, "only an alert on a part selects one");
  assert.ok(pinsHtml([], [{ partId: "P1", why: "finding", id: "FND-9", text: "x" }], { P1: { name: "Mechanical seal" } }, esc).includes("Mechanical seal · open finding"));
  assert.equal(pinsHtml([], [], {}, esc), "");
  assert.ok(healthHtml(null, esc).includes("Health: no data"));
  const h = healthHtml({ score: 63, band: "fair", formula: "F", deductions: [{ why: "S1 is past its alarm limit", points: 25 }], weight: 1.5 }, esc);
  for (const x of ["Health 63", ">fair<", "derived", "How this is worked out", "F", "S1 is past its alarm limit (25 points)", "1.5 times on a criticality A asset"]) assert.ok(h.includes(x), x);
});
test("the asset page wires the tiles, the work orders, the pins, the fault tint and health", () => {
  const app = fs.readFileSync("web/app.js", "utf8"), page = app.slice(app.indexOf("  async asset(arg)"), app.indexOf("  async work()"));
  for (const x of ["tileHtml(", "?window=24h", "dueText(m.nextDue)", "workHtml(m.workOrders, m.nextDue, esc)", "pinsHtml(m.alerts, m.faultParts, partById, esc)",
    "highlight(m.faultParts.map((f) => f.partId), { fault: true })", "healthHtml(m.health, esc)", 'data-tab="tel"']) assert.ok(page.includes(x), x);
  const twin = fs.readFileSync("web/twin.js", "utf8");
  assert.ok(twin.includes("FAULT = 0xf87171") && twin.includes("highlight(ids, { fault } = {})"));
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/asset-views.test.mjs`. Expected: FAIL on the missing exports.
- [ ] **Step 3: Implement.** Tile word: `nodata` when `value == null`, `nolimit` when both limits are null, `issue` when `pastLimit`, else `normal`. Spoken sentence: `<name> over the last 24 h: <fmt min> to <fmt max> <unit>, alarm above <hi> <unit>[ and below <lo> <unit>], <word in lower case>`. In `asset()`: render `<section class="panel tiles" aria-label="Sensors">` between `#verifylist` and `.work` with every `m.sensors` tile, then fill each spark from `api(\`/api/telemetry/${encodeURIComponent(s.id)}?window=24h\`)` taking every 10th value (a failed read leaves the tile without a spark). Header gets `healthHtml(m.health, esc)` and `<span class="meta" id="nextdue">${esc(dueText(m.nextDue))}</span>`; the existing "sensor above alarm" pill stays. Brief tab returns `workHtml(...)` followed by the existing brief text. Pins go inside `.stage3d` after `.disclose`, as an `<ul class="pins" aria-label="Active alerts on this asset">`, and stay visible in figure mode; a `[data-pin]` click calls `select(pid)`. After `mountModel` mounts, call `state.twin?.highlight(m.faultParts.map((f) => f.partId), { fault: true })`. `healthHtml`: a pill `Health <score> · <band word>` (class `good|fair|poor`, the band always a word) with the word "derived", then `<details><summary>How this is worked out</summary>` holding `h.formula`, each deduction as `<why> (<points> points)`, and, when `weight` is 1.5, "Deductions count 1.5 times on a criticality A asset."; `null` gives "Health: no data". In `twin.js`, `highlight(ids, { fault } = {})` sets `faults` when `fault` is true, else `look`; `paint` gives selected > look > fault.
- [ ] **Step 4: Run to verify they pass.** `node --test test/asset-views.test.mjs test/web.test.mjs test/procedure-card.test.mjs test/figures.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add web/asset-views.js web/app.js web/twin.js web/styles.css test/asset-views.test.mjs` and `git commit -m "feat(asset): sensor tiles with limit lines, work orders and next due, alerts pinned over the model, faulted part tinted, derived health"`.

---

### Task 4: The class view on the Assets page

**Files:**
- Create: `src/asset-classes.mjs`
- Modify: `apps/server/server.mjs:55` (import), routes beside `:700` (`GET /api/assets/classes`)
- Modify: `web/asset-views.js` (`classHtml`), `web/app.js:654-659` (`assets()`), `web/styles.css` (class panel rows)
- Test: `test/asset-classes.test.mjs`, `test/asset-views.test.mjs`

**Interfaces:**
- Consumes: `factsOf(view, a)` (Task 1), `nextDue`, `healthOf` results.
- Produces:
  - `classSummary({ assets, alerts, workOrders, health, today, days }) -> Class[]`, sorted by `assetClass`, where `health` is `{ [assetId]: health|null }` and `Class = { assetClass, total, criticality: { A, B, C }, alerts: { critical, high, medium, low }, workOrders: { requested, open, scheduled, in_progress }, cycle: { alertToWorkOrder: { medianHours: number|null, n }, workOrderToClosed: { medianDays: number|null, n, fromPlanned } }, service: { due, overdue, dueWithinDays: 14 }, rows: [{ id, tag, name, state, criticality, hero, health: { score, band }|null, lastService: string|null, next }] }` (R2, R3; closed work orders counted when `closed` falls within the last `days` days; medians of whole days or hours).
  - `GET /api/assets/classes?days=30|90|365` (default 365) -> `{ at, days, classes: Class[] }`; any other `days` is 400 `"days is 30, 90 or 365"`. Everything is read through `ont.view(v)`; a class with no visible asset does not appear.
  - `classHtml(c, esc) -> string`.

- [ ] **Step 1: Write the failing tests** in `test/asset-classes.test.mjs` (route) and `test/asset-views.test.mjs` (render):

```js
test("seed 7, the works manager, a year: the pump class", async () => {
  const r = (await get("/api/assets/classes")).json, c = r.classes.find((x) => x.assetClass === "Horizontal split-case pump");
  assert.equal(r.days, 365); assert.equal(c.total, 11); assert.deepEqual(c.criticality, { A: 8, B: 3, C: 0 });
  assert.deepEqual(c.alerts, { critical: 0, high: 0, medium: 0, low: 0 });
  assert.deepEqual(c.cycle, { alertToWorkOrder: { medianHours: null, n: 0 }, workOrderToClosed: { medianDays: 3, n: 24, fromPlanned: 24 } });
  assert.deepEqual(c.service, { due: 1, overdue: 0, dueWithinDays: 14 });
  const hlpB = c.rows.find((x) => x.tag === "HLP-B");
  assert.deepEqual(hlpB.health, { score: 63, band: "fair" }); assert.equal(hlpB.lastService, null); assert.equal(hlpB.next.days, 6);
  const dosing = r.classes.find((x) => x.assetClass === "Diaphragm dosing pump");
  assert.equal(dosing.workOrders.in_progress, 1); assert.equal(dosing.cycle.workOrderToClosed.medianDays, 6);
  assert.equal(r.classes.find((x) => x.assetClass === "Clarifier scraper drive").rows.find((x) => x.tag === "CL-3").lastService, "2026-08-10");
});
test("a raised alert counts in its class; hidden classes never appear", async () => {
  // fresh system: raise_alert { targetId: "AST-85704", title: "HLP-B vibration high", severity: "high" } -> pumps alerts.high 1
  // P-028: no "Chlorinator" and no "Diesel generator" class; every row id is visible to P-028
});
test("the route: 400 for a bad window, 401 with no acting person", async () => {
  for (const d of ["7", "abc", "-1"]) assert.equal((await get(`/api/assets/classes?days=${d}`)).status, 400, d);
  assert.equal((await get("/api/assets/classes", null)).status, 401);
});
test("classHtml: counts in words, cycle times with their basis, service badges", async () => {
  // build the pump class from the route's JSON (or a literal copy of it) and assert classHtml includes:
  // "11 assets", "criticality A 8 · B 3", "Work order to closed: median 3 days", "24 timed from the planned date",
  // "Alert to work order: no data", "1 due within 14 days · 0 overdue", "Due in 6 days", 'href="#/asset/AST-85704"', "Health 63 · fair", "none on record"
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/asset-classes.test.mjs test/asset-views.test.mjs`. Expected: FAIL (404 on the route, missing export).
- [ ] **Step 3: Implement** `src/asset-classes.mjs` (no imports beyond `./asset-health.mjs`; no water word), the route (one `factsOf` call per visible asset, feeding `health`), and `classHtml`: one panel per class with a heading line (class, total, criticality), a facts line per metric (alerts by severity in words, open work orders by state in words, the two cycle times with "no data" when null and the planned-date basis count, service due and overdue), and the rows as a `tscroll` table (tag link, name, state pill, criticality, health or "no data", last service or "none on record", `dueText(next)`, the 3D model pill for `hero`). `assets()` fetches `/api/assets/classes` and renders every class; the page title and sub line stay; no new menu item or tab.
- [ ] **Step 4: Run to verify they pass.** `node --test test/asset-classes.test.mjs test/asset-views.test.mjs packages/core/test/industry-free.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add src/asset-classes.mjs apps/server/server.mjs web/asset-views.js web/app.js web/styles.css test/asset-classes.test.mjs test/asset-views.test.mjs` and `git commit -m "feat(assets): class view with alerts by severity, work-order states, cycle times, service due and health"`.

---

### Task 5: The Asset view / Operations view lens on the Overview twin

**Files:**
- Modify: `web/asset-views.js` (`HEALTH_TINT`, `lensSaid`)
- Modify: `web/app.js:400-469` (`overview()`: lens buttons in `.ovbar` l.408, a spoken line inside `#ovtwin`, `draw()` tint at l.424-425, click wiring after l.468)
- Test: `test/asset-views.test.mjs`

**Interfaces:**
- Consumes: `d.machines[].health` (Task 1), `o.tint` and `o.recommendations.counts` (existing).
- Produces: `HEALTH_TINT = { poor: "fault", fair: "watch" }`; `lensSaid(lens: "asset"|"operations", machines, o) -> string`; `state.ovLens` from `store.get("wwos.ovLens", "operations")`, anything else falls back to `"operations"`.

- [ ] **Step 1: Write the failing tests:**

```js
test("lensSaid: the counts in words, health said to be derived", async () => {
  const { lensSaid, HEALTH_TINT } = await import("../web/asset-views.js");
  assert.deepEqual(HEALTH_TINT, { poor: "fault", fair: "watch" });
  const d = (await get("/api/plant")).json, o = (await get("/api/overview")).json; // seed 7, P-001
  assert.ok(lensSaid("asset", d.machines, o).startsWith("Asset view: 0 poor, 1 fair, 20 good, 1 no data."));
  assert.ok(lensSaid("asset", d.machines, o).includes("Health is derived"));
  assert.equal(lensSaid("operations", d.machines, o), "Operations view: 1 machine tinted for an alert or a proposal; 3 proposals and 1 alert open.");
});
test("the Overview twin carries the lens and repaints through the tint path", () => {
  const app = fs.readFileSync("web/app.js", "utf8"), ov = app.slice(app.indexOf("  async overview()"), app.indexOf("  async refreshOverview()"));
  for (const x of ['data-lens="asset"', 'data-lens="operations"', "aria-pressed", '"wwos.ovLens"', 'id="ovlens" aria-live="polite"',
    'state.ovLens === "asset" ? HEALTH_TINT[mc.health?.band] ?? null : o.tint[mc.positionId] ?? null']) assert.ok(ov.includes(x), x);
});
```

(Put the server-backed test in `test/asset-classes.test.mjs`, which already starts a server, if `test/asset-views.test.mjs` has none.)

- [ ] **Step 2: Run to verify they fail.** Expected: FAIL on the missing exports and strings.
- [ ] **Step 3: Implement.** The lens is a `role="group" aria-label="Lens"` pair of `btn`s in `.ovbar`, each `aria-pressed`, the Operations button showing `(<proposals + alerts>)` and the Asset button `(<fair + poor>)`. `draw()` sets each machine's `tint` with the expression in the test and writes `lensSaid(...)` into `#ovlens`. A click sets `state.ovLens`, stores it and calls `draw(o)`. Both sit inside `#ovtwin`, so `flat()` removes them on phones (Review Focus 5). The Operations sentence counts machines whose position is in `o.tint`.
- [ ] **Step 4: Run to verify they pass.** `node --test test/asset-views.test.mjs test/asset-classes.test.mjs test/web.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add web/asset-views.js web/app.js test/asset-views.test.mjs test/asset-classes.test.mjs` and `git commit -m "feat(overview): Asset view and Operations view lens, repainting the twin by derived health or by alerts and proposals"`.

---

### Task 6: Consequence and time-to-limit on each recommendation

**Files:**
- Modify: `src/asset-health.mjs` (`timeToLimit`)
- Modify: `src/overview.mjs:50` (signature), `:104-114` (items)
- Modify: `apps/server/server.mjs:481-486` (route becomes `async`, builds `consequences`)
- Modify: `web/overview.js:33-38` (`recsHtml`: one more meta line per item)
- Test: `test/asset-health.test.mjs`, `test/overview.test.mjs`, `test/web.test.mjs:950-971` (add assertions to the existing overview.js test)

**Interfaces:**
- Consumes: `assess` (already imported, server.mjs:16), `tel.series(id, fromIso, toIso) -> [{ t, v }]`.
- Produces:
  - `timeToLimit(points, sensor, { windowH = 24, maxHours = 168, minPoints = 60 } = {}) -> { sensorId, name, unit, limit, side: "high"|"low", hours: integer, windowH, estimate: true } | null`: least-squares slope of `v` against hours over `points`; `null` under `minPoints`, when the last value is past the limit, when the slope points away from the limit or is zero, or when the hours exceed `maxHours`.
  - `overview({ ..., consequences = {} })`: `consequences` is `{ [assetId]: { label, supply, storageHours, score } }` (opaque to `overview.mjs`). Each item gains `consequence` (an alert's own `consequence`, else `consequences[assetId]`, else `null`) and `timeToLimit` (the smallest over the asset's visible sensors with a limit, from `tel.series` over the last 24 h, else `null`). Items with no asset get both `null`.
  - The route computes `consequences` for each distinct visible Asset id among `c.proposals` and `c.alerts` that has no ranked consequence: `assess("consequence", { view, tel }, id)`; a `"not enough data"` verdict is left out.

- [ ] **Step 1: Write the failing tests:**

```js
// test/asset-health.test.mjs
test("timeToLimit: a straight line to the limit, or nothing", () => {
  const at = Date.UTC(2026, 9, 14, 6), pts = (n, f) => Array.from({ length: n }, (_, i) => ({ t: new Date(at - (n - 1 - i) * 60000).toISOString(), v: f(i) }));
  const s = { id: "S", name: "Temp", unit: "u", alarmHi: 85, alarmLo: null };
  assert.deepEqual(timeToLimit(pts(241, (i) => 70 + i / 60), s), { sensorId: "S", name: "Temp", unit: "u", limit: 85, side: "high", hours: 11, windowH: 24, estimate: true });
  assert.equal(timeToLimit(pts(241, (i) => 40 - i / 60), { ...s, alarmHi: null, alarmLo: 30 }).hours, 6);
  assert.equal(timeToLimit(pts(241, (i) => 74 - i / 60), s), null, "moving away");
  assert.equal(timeToLimit(pts(241, (i) => 86 + i / 60), s), null, "already past");
  assert.equal(timeToLimit(pts(59, (i) => 70 + i / 60), s), null, "too few readings");
  assert.equal(timeToLimit(pts(241, (i) => 70 + i / 6000), s), null, "beyond a week");
  assert.equal(timeToLimit(pts(241, () => 70), s), null, "flat");
});
// test/overview.test.mjs (its own system and server, after the existing tests)
test("each recommendation carries its consequence and, when trending, an estimated time to limit", async () => {
  // s2 = createSystem({ seed: 7 }); raise_alert { targetId: "AST-85704", title: "HLP-B vibration high", severity: "high" } as P-001; serve s2; GET /api/overview as P-001
  // item PRP-00022 (DP-2): consequence { label: "high", supply: "no standby unit", storageHours: 5.3 } (deepEqual on those three keys); timeToLimit null
  // the alert item (tag "HLP-B"): consequence.label "high", consequence.supply "one standby unit";
  //   timeToLimit deepEqual { sensorId: "SEN-HLP-B-temp_de", name: "DE bearing temperature", unit: "°C", limit: 85, side: "high", hours: 142, windowH: 24, estimate: true }
  //   (the DE vibration is already past its limit, so it gives no estimate)
  // PRP-00007 (no asset): consequence null, timeToLimit null
});
test("past the historian's end, no recommendation shows a time to limit", () => { /* tick as the existing test at :74-77; every item's timeToLimit is null */ });
// test/web.test.mjs, inside the existing overview.js test
// recsHtml with { ..., consequence: { label: "high", supply: "one standby unit", storageHours: 5.3 }, timeToLimit: { name: "DE bearing temperature", unit: "°C", limit: 85, hours: 142, windowH: 24, estimate: true } } includes
//   "Consequence high · one standby unit · 5.3 h storage" and "About 142 h to the DE bearing temperature limit (85 °C): an estimate, a straight line over the last 24 h";
// an item with a tag and consequence null includes "Consequence: not enough data"; an item with tag null includes neither line.
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/asset-health.test.mjs test/overview.test.mjs test/web.test.mjs`. Expected: FAIL (`timeToLimit` not exported; items lack the fields).
- [ ] **Step 3: Implement** `timeToLimit`, the item fields in `overview.mjs` (import from `./asset-health.mjs`; keep the file free of water words: no `storageHours` in it), the async route, and the `recsHtml` lines (the consequence line only when `x.tag`; the time line only when `x.timeToLimit`).
- [ ] **Step 4: Run to verify they pass.** Same command, plus `packages/core/test/industry-free.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add src/asset-health.mjs src/overview.mjs apps/server/server.mjs web/overview.js test/asset-health.test.mjs test/overview.test.mjs test/web.test.mjs` and `git commit -m "feat(overview): consequence and an estimated time to limit on each recommendation"`.

---

### Task 7: Browser check at 1440 x 900 and 390 x 844

**Files:** none changed unless a defect is found (then fix in the task that owns the file, re-run its tests, and commit as `fix(twin): ...`). Screenshots go to the session scratchpad, not the repo.

- [ ] **Step 1: Start the server** from PowerShell in the worktree, in the background: `node apps/server/server.mjs 8830`. Expected: it listens on 8830. The plant clock ticks while it runs, so numbers may differ from the seed values in tests; check presence and wording, not exact values.
- [ ] **Step 2: 1440 x 900 as P-001** (Playwright: `browser_resize`, `browser_navigate http://localhost:8830/#/overview`):
  - Hover HLP-B: move the mouse to `window.__plant.screenOf("POS-HLP-B")`. Expected: `.plabel.hover` text has "HLP-B", "DE vibration", "alarm above", "Health" and "(derived)".
  - Click there. Expected: `location.hash === "#/asset/AST-85704"`.
  - On the asset page: a tile per sensor; the DE vibration tile says ISSUE; the flow tile says NO LIMIT SET; each spark has an `aria-label`; the header shows "Health" with "How this is worked out" and "Due in" (or "Overdue by"); the Brief tab lists WO-26043; the Telemetry tab still works; no pins unless an alert is active on HLP-B.
  - Back on `#/overview`: press "Asset view". Expected: `#ovlens` starts "Asset view:"; HLP-B's plinth is amber. Press "Operations view": `#ovlens` starts "Operations view:". Each recommendation with an asset shows a consequence line.
  - `#/assets`: class panels, no bare table at the top, "Work order to closed" and "Alert to work order" lines present, the left menu still has 7 items.
  - `browser_console_messages`: no errors.
- [ ] **Step 3: 390 x 844 as P-001.** `#/overview` shows the flat plan (no `.ovbar`, no lens); tapping the HLP-B dot opens `#/asset/AST-85704`; the tile row wraps without horizontal page scroll; `#/assets` tables scroll inside their panels. No console errors.
- [ ] **Step 4: As P-028** (`localStorage["wwos.user"] = "P-028"`, reload) at 1440 x 900: `#/assets` has no Chlorinator or Diesel generator class; the CHL-A machine shows no hover card beyond its tag.
- [ ] **Step 5: Stop the server** (only the process this task started) and run `npm test` once more. Expected: all pass. Commit only if Step 2-4 needed a fix.
