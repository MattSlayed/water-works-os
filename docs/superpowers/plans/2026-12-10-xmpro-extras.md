# XMPro extras: eight more twin-view and agent patterns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the eight approved XMPro-inspired features: three plain control-mode words for agent actions, a recommendation throughput strip, asset status by class and a maintenance-due list on the Overview, a "No alert" / recently resolved line, a derived running/stopped profile, a where-it-sits card with source colours, live readings on the 2D figure, and an initial assessment on the asset page.

**Architecture:** Server figures stay pure and industry-free: `src/asset-health.mjs` (run profile, last resolved), `src/asset-classes.mjs` (status by class, due soon), `src/overview.mjs` (throughput, `soonestLimit` exported), and two new modules `src/asset-place.mjs` (where it sits) and `src/asset-assessment.mjs` (the report and its optional Claude wording). `packages/core/registry.mjs` gains `controlMode`. `apps/server/server.mjs` reads everything through `ont.view(v)` and adds fields to `/api/agents`, `/api/overview` and `/api/assets/:id/model`, plus `GET /api/assets/:id/assessment`. All new markup is pure helpers in `web/render.js`, `web/overview.js` and `web/asset-views.js`; `web/app.js` only wires them into existing sections. The figure bridge gets one more script for value boxes.

**Tech Stack:** Node 22 ES modules, `node:test`, plain browser JS. No new dependencies, no build step.

**Spec:** `C:\Users\user-pc\OneDrive\Documents\NOVATEK LLC\04 KNOWLEDGE-BASE\Project-Scopes\Project Scope's\Business Brain\Knowledge-Capture Intel\08-xmpro.md` §6 ("Three control modes"), `08a-xmpro-ui-ux.md` (recommendation-count and resolution-time tiles, P78 schematic with sensor tiles and red triangles, "Initial Assessment from AI Advisor", 24-hour Time Profile), `08b-xmpro-digital-twin-views.md` §3 patterns T7, T8, T11, A3, A9, A10, A13, A15, A20. Format model: `docs/superpowers/plans/2026-12-10-twin-views-xmpro-gaps.md`.

## Global Constraints

- Lean UI: the left menu stays at 7 items (`test/web.test.mjs:23`, `:938`). No new side tab, no new menu item, no new tab on the asset page, and no new `  async <name>(` view method in `web/app.js` (lean-nav test, `test/web.test.mjs:26-33`). Every feature folds into an existing section (Ruling R9).
- The knowledge graph is the source of truth, read through the viewer's clearance-pruned view (`ont.view(v)`). Nothing hidden from a viewer appears in, or changes, any count, strip, card, list, box, tint, profile or assessment, and nothing hidden goes to Claude.
- Agents propose, people approve, nothing auto-executes. This plan changes no permission, level or action; the only new route is a GET. The control-mode words describe what is set; they never change it.
- Colour is never the only signal: every state, source and severity is also a word; every chart is `role="img"` with a spoken `aria-label`; an out-of-range box says "▲ past limit" in words.
- Derived figures say how they are derived: the run profile (from motor current, R5), the assessment (from the records, may be wrong), throughput (how each count is made, R2).
- New pure server logic carries no water word and joins the scan in `packages/core/test/industry-free.test.mjs:48-54` ("the overview and twin-view logic carry no water word"): the list becomes `["src/overview.mjs", "src/asset-health.mjs", "src/asset-classes.mjs", "src/asset-place.mjs", "src/asset-assessment.mjs"]` (it already skips files that do not exist). No "filter", "reservoir", "storage", "dosing" or tag like `HLP-B` in those files' code or comments.
- Routes live in `apps/server/server.mjs`: 400 on bad input, 401 without an acting person (`asViewer`), 404 when the object is missing or hidden.
- Plain ES modules, no new dependencies. Tests are `node:test` via `npm test` from PowerShell. Baseline: 2,011 tests green at `ab4cfea`. A test that starts a server and could reach Claude first deletes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `WWOS_LLM`, `WWOS_LLM_PROVIDER` from `process.env` (as `test/asset-context.test.mjs:15`).
- `web/sw.js`: no shell file is added, so `SHELL` stays `wwos-shell-v10`. If a task does add a web file, bump to `v11`, add it to `FILES`, and change `test/phase-d.test.mjs:354` with it.
- Test-sensitive slices of `web/app.js` keep their anchors and order: `"  async ask(q)"`..`"  async console()"` (`test/web.test.mjs:701`), `"  async overview()"`..`"  async refreshOverview()"` (`:945`), `"// ---------- Ask:"`..`"const views = {"` (`test/ask-page.test.mjs:7`), `"// the chips (Phase B ruling 8)"`..next `"drawTab();"` (`test/procedure-card.test.mjs:161`). New helpers go in the web modules named above, not between anchors.
- Keep the asset page's Telemetry tab and its "Readings: Telemetry tab" wording (`src/figures.mjs:24`).
- Commits on `feat/xmpro-extras` only. No merge, no push. Each commit message ends with a blank line, then exactly these two lines. From PowerShell: `git commit -m "<subject>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`nClaude-Session: https://claude.ai/code/session_01EMdWu4ioNtiUw9nyVU12Xd"`.

## Review Focus

1. **A viewer with lower clearance** must not see a hidden proposal, alert, work order or structure counted or listed anywhere new. Pinned: Task 2 (P-028 sees 5 generated, not 6, and 1 open proposal), Task 3 (no Chlorinator or Diesel generator class for P-028; a manager-only due job is absent), Task 4 (a manager-only resolved alert gives P-028 no resolved line), Task 5 (a manager-only structure is absent upstream for P-028), Task 7 (a manager-only alert reaches P-001's assessment and health line only).
2. **The plant clock past the historian's end** (no readings for the last hours): the run profile shows those minutes as "no reading", never "stopped"; the assessment drops the trend and the time to limit rather than show zero. Pinned in Task 4 (tick 20 h: 120 minutes no reading) and Task 7 (trend null with fewer than 2 points).
3. **A record that disagrees with the readings**: CL-4 is "out of service" but the store gives it 8.5 to 9.5 A all day (the series ignore that state); HLP-D is "standby" at 0 A. The profile shows the derived figure and the record side by side and says one of the two is wrong, never picks one. Pinned in Task 4.
4. **An asset with no figure, no placement, no current sensor or no health data** (GEN-1, the filters, the stores, the sample point) still renders every new section with a plain sentence: "No state history…", "Not placed in the released plant model.", the readings list without a figure, every assessment heading with its "nothing" line. Pinned in Tasks 4, 5, 6, 7.
5. **Claude unavailable, refusing, failing or capped**: the assessment is the deterministic one, never blank or an error, and no spend is recorded without a call. Pinned in Task 7 (`phraseAssessment` returns null on null, throw and cap; the route gates on `llmEnabled() && sys.spend.allow()`).

## Rulings made while planning (data checked against `createSystem({ seed: 7 })` on 2026-12-10; plant now 2026-10-14T06:00Z)

- **R1 Control modes.** The engine's effective level is `min(dial, action ceiling, "propose" if the spec mode is assisted)`, applied when it reaches the action's `needs` and proposed when it reaches `propose` (`packages/core/actions.mjs:147-172`). So: ceiling `human`, an unknown action, a tool turned off, or spec mode `shadow` → `decides`; effective ≥ `needs` → `policy`; effective ≥ `propose` → `approves`; else `decides`. Ids `decides | approves | policy`; the words live only in `web/render.js` `CONTROL`: "a person decides" / "A person decides and acts; the agent may only point it out.", "a person approves" / "The agent proposes; nothing happens until a person approves it.", "policy decides" / "The agent acts on its own within its set limits, and every act is recorded." The label is the mode as set; a hard constraint or IT's catalogue can still lower an act to a proposal at run time, which the legend says. A proposal card is always "a person approves" (a Proposal exists only because the level stopped at propose); an alert in Recommendations is "a person decides" (no agent action waits on it). Seed: every dial maps to `policy` or `approves`; Site Agent's `draft_document` at `draft` is `policy` (needs `draft`).
- **R2 Throughput.** Over the Overview period window `[from, to]` (end inclusive, so items made at plant now count): generated = proposals `created` plus alerts `at` in the window; assigned = of those, proposals with a string `approver` and alerts `acknowledged` or with a visible work order whose `source` is the alert id; resolved = proposals not open with `resolvedAt` in the window plus alerts `resolved` with `resolvedAt` in the window; median hours from `created`/`at` to `resolvedAt` over those resolved, 1 dp, `null` when none; open = active alerts by severity plus open proposals, which carry no priority and are counted apart. Proposals marked `seeded` are left out, as `/api/agents` leaves them out of a track record (server.mjs:745). Seed P-001, 7 days: 6 generated, 0 assigned, 3 resolved, median 0.7 h, open 1 medium alert and 2 proposals.
- **R3 Status and due.** Status by class counts the visible assets' recorded `state` words (a snapshot, any period). Due soon reuses `nextDue` (prior plan R3), so it is one item per asset, its earliest open PM job: due within 14 days, or overdue, soonest first. Seed: one item, HLP-B `WO-26043` due in 6 days.
- **R4 Resolved.** No person action resolves an alert today: only permit and system-of-record flows set `state: "resolved"` and `resolvedAt` (`packages/core/base-ops/write.mjs:129`, `actions.mjs:149`, `src/odoo-sync.mjs:358`), and closing a work order does not resolve its alert. This plan changes neither. "Which work order closed it" is the latest visible closed WorkOrder whose `source` is the alert id; otherwise the line says "no work order recorded against it". "Recently" is the last 7 days (168 h). The seed has no resolved alert and no work order with a `source`, so every seed asset reads "No alert".
- **R5 State history does not exist at any useful resolution.** `Asset.state` is one current field with no timestamps; no action writes it, so the audit log has no state changes; the telemetry store generates 14 days of series from the asset's present state (standby and isolated read 0 A for all 14 days; "out of service" CL-4 keeps drawing current); the only state series, `SEN-PS1-state` and `SEN-PS2-state`, belong to bulk-line pump stations, not plant assets, and are a constant 1. Fallback: a running/stopped profile derived from the asset's visible motor-current sensor (key `current`) over the last 24 h at the store's 1-minute resolution: running when above a tenth of its `alarmHi`, stopped otherwise, "no reading" where the store has no point. Idle and down are not told apart, and the page says so. No current sensor or no `alarmHi`: "No state history". The record's state is shown beside it and a disagreement is said.
- **R6 Where it sits, and where each link came from.** KG link `prov.source` (SYNTH, SYNTH-ERP, APP, ODOO) names a feed but no confirmation, and the plant-model objects' own `prov` is minted `APP` at load with the wall clock, so neither is the source. The released PlantModel's `cells` are: per item field, `grade` (EXTRACTED 1457, INFERRED 106, AMBIGUOUS 3), `sheet`, and `reviewed: { by, at }`. A link's cells: flow `<line>|from` and `<line>|to`; injection `<line>|from` and `<line>|injectionAt`; this asset `<machine>|structure`; coupled both machines' `|structure`. Any cell missing → `null` ("source not recorded"); else any unreviewed non-EXTRACTED → `found`; else any unreviewed EXTRACTED → `system`; else `confirmed` (latest review's person and date). Seed: every cell reviewed by P-002 Megan Ismail on 2025-01-30, so the seed shows only "confirmed by a person". One hop only: what feeds the machine's structure, what it feeds, and the other machines in it. "Safety locked" is not built (not asked).
- **R7 Figure readings.** Sensors carry no part link. Figures draw transmitters as `data-part` = the source asset's sensor tag lower-cased without punctuation (HLP-B page: `vt602`, `tt612`; BLW-A: `vt160`, `tt160`, `pit160`; CL-4 and DP-1 draw none), and a sister page keeps the source's keys. So a sensor maps to the part named by the figure source's sensor of the same `key`; the figure replies with the parts it found, and every other sensor is listed. The bridge goes into the committed copies by an exact string insert, not a re-sync: a fresh sync reproduces 18 of 19 copies byte for byte, but `hlp-b-split-case-pump.html` carries a hand fix (`aafb031`) that a re-sync would revert. Known limit, not changed here: HLP-B's own page has an authored readout ("VT-602 DE vibration 5.89 mm/s · over 4.5 alarm") that does not update.
- **R8 Assessment.** Deterministic by default. Claude only when `llmEnabled() && sys.spend.allow()`, with the context passed through `forClaude(ont, view)`, usage recorded as `spend.record({ kind: "claude", usd: costOf(u) })` (the pattern of `src/dream.mjs:182-183`). Note: the Technician Copilot itself has no spend check today; the assessment uses `sys.spend` as the Site Agent and the dream do. Citations are always the deterministic ones. One in-memory cache entry per viewer, asset and report, so reopening an unchanged page makes no second call.
- **R9 Placement.** Throughput: top of the Recommendations panel. Status by class: a panel under the Overview twin. Due list: the Overview's side column, after Recommendations. Resolved line: the asset header's `.healthline`. Run profile: top of the Telemetry tab. Where it sits: top of the Specs tab. Figure list: inside `.stage3d`, figure mode only. Assessment: the Technician Copilot panel, above the chat. Control words: Agents page dials, Approvals cards, Recommendations items.

---

### Task 1: Control modes as three plain words

**Files:**
- Modify: `packages/core/registry.mjs` (after `def`, l.7: `controlMode`)
- Modify: `apps/server/server.mjs:744-749` (`/api/agents` adds `control`), `:831-837` (PUT autonomy returns `{ ...s, control }`); import `controlMode` from `@novatek/core/registry.mjs`, `specFor` is already imported
- Modify: `web/render.js` (`CONTROL`, `controlPill`, `controlLegendHtml`), `web/overview.js` (import from `./render.js`; `recsHtml`), `web/app.js:1259-1270` (`agents()` dial cell and legend), `:1348-1350` (dial change), `:1409-1440` (`proposals()` legend and card header), `web/styles.css` (`.ctl`, `.ctlkey`)
- Test: `test/control-modes.test.mjs` (new; boots a server as `test/asset-health.test.mjs:10-19` does)

**Interfaces:**
- Produces: `controlMode(action: string, level: string, spec: { mode?, tools?: [{ action, enabled }] } | null) -> "decides" | "approves" | "policy"` (R1; an action missing from `spec.tools`, or a null spec, counts as enabled). `/api/agents` items gain `control: { [action]: id }`; the PUT response gains the same `control` for that agent. `web/render.js`: `CONTROL = { decides: { label, why }, approves: {…}, policy: {…} }` (R1 copy), `controlPill(id, esc) -> string` (`<span class="ctl ctl-<id>" title="<why>">label</span>`, `""` for an unknown id), `controlLegendHtml(esc) -> string` (a `<details class="ctlkey">` with summary "What the control words mean", the three label/sentence pairs, and "The word shown is the mode as set. A hard limit can still turn an act into a proposal; nothing turns a proposal into an act.").

- [ ] **Step 1: Write the failing tests** (call `createSystem({ seed: 7 })` before importing `controlMode`'s registry users, so the packs have registered their actions):

```js
test("controlMode: the engine's own rule, in three words", () => {
  const live = (enabled = true) => ({ mode: "bounded", tools: [{ action: "raise_alert", enabled }] });
  assert.equal(controlMode("raise_alert", "act", live()), "policy");
  assert.equal(controlMode("raise_alert", "propose", null), "approves");
  assert.equal(controlMode("raise_alert", "notify", null), "decides");
  assert.equal(controlMode("raise_alert", "act", { mode: "assisted" }), "approves");
  assert.equal(controlMode("draft_document", "draft", { mode: "assisted" }), "policy");
  assert.equal(controlMode("raise_alert", "act", { mode: "shadow" }), "decides");
  assert.equal(controlMode("raise_alert", "act", live(false)), "decides");
  assert.equal(controlMode("schedule_work", "act", null), "approves"); // its ceiling is propose
  assert.equal(controlMode("open_permit", "act", null), "decides");   // human-only
  assert.equal(controlMode("no_such_action", "act", null), "decides");
});
test("/api/agents carries each action's control word, and a dial change returns the new one", async () => {
  const ag = (await get("/api/agents")).json, by = (n) => ag.find((a) => a.name === n).control;
  assert.deepEqual(by("Scheduler"), { schedule_work: "approves" });
  assert.deepEqual(by("Asset Watch"), { raise_alert: "policy" });
  assert.deepEqual(by("Site Agent"), { draft_document: "policy" });
  assert.deepEqual(by("Parts Readiness"), { reserve_parts: "policy", raise_purchase_requisition: "approves" });
  const { CONTROL } = await import("../web/render.js");
  for (const a of ag) for (const id of Object.values(a.control)) assert.ok(Object.hasOwn(CONTROL, id), `${a.name}: ${id}`);
  // fresh system: PUT /api/agents/Asset%20Watch/autonomy { action: "raise_alert", level: "notify" } as P-002 -> 200, json.control.raise_alert "decides";
  //   then GET /api/agents shows Asset Watch control { raise_alert: "decides" }; level "propose" -> "approves"
});
test("the words, the legend, and where they show", async () => {
  const { controlPill, controlLegendHtml } = await import("../web/render.js"), { recsHtml } = await import("../web/overview.js");
  assert.ok(controlPill("policy", esc).includes(">policy decides<") && controlPill("policy", esc).includes('class="ctl ctl-policy"'));
  assert.equal(controlPill("nope", esc), "");
  const key = controlLegendHtml(esc);
  for (const x of ["A person decides and acts; the agent may only point it out.", "The agent proposes; nothing happens until a person approves it.", "The agent acts on its own within its set limits, and every act is recorded.", "nothing turns a proposal into an act"]) assert.ok(key.includes(x), x);
  const r = recsHtml({ items: [{ kind: "proposal", id: "P", href: "#/proposals", severity: "medium", tag: null, title: "Schedule work", line: "x", at: null }, { kind: "alert", id: "A", href: "#", severity: "high", tag: null, title: "T", line: "y", at: null }], counts: { proposals: 1, alerts: 1, mine: 0 } }, esc);
  assert.ok(r.includes(">a person approves<") && r.includes(">a person decides<") && r.includes("What the control words mean"));
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), ag = app.slice(app.indexOf("  async agents()"), app.indexOf("  async proposals()")), pr = app.slice(app.indexOf("  async proposals()"));
  for (const x of ["controlPill(a.control[t], esc)", "controlLegendHtml(esc)", "r.control[s.dataset.action]"]) assert.ok(ag.includes(x), x);
  for (const x of ['controlPill("approves", esc)', "controlLegendHtml(esc)"]) assert.ok(pr.includes(x), x);
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/control-modes.test.mjs`. Expected: FAIL, `controlMode` is not exported.
- [ ] **Step 3: Implement.** `controlMode` in `registry.mjs` uses its own `ACTIONS`, `LEVELS` and `lv` (the file imports nothing; keep it so). In the server, `const controlsOf = (s) => Object.fromEntries(s.tools.map((t) => [t, controlMode(t, s.autonomy[t], specFor(ont, s.name))]))`. In `agents()`: wrap each dial's pill as `<span data-ctl="${esc(a.name + "|" + t)}">${controlPill(a.control[t], esc)}</span>` after the `<select>`, put `controlLegendHtml(esc)` after the `.sub` paragraph (keep its existing sentences), and in the change handler take the PUT reply `r` and set that span's `innerHTML` to `controlPill(r.control[s.dataset.action], esc)`. In `proposals()`: the legend under the page title; each open card's header meta gets `controlPill("approves", esc)`. In `recsHtml`: each item's meta line gets `· ${controlPill(x.kind === "proposal" ? "approves" : "decides", esc)}`, and the legend closes the panel.
- [ ] **Step 4: Run to verify they pass.** `node --test test/control-modes.test.mjs test/web.test.mjs test/server.test.mjs packages/core/test/industry-free.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add packages/core/registry.mjs apps/server/server.mjs web/render.js web/overview.js web/app.js web/styles.css test/control-modes.test.mjs`, subject `feat(agents): three control words, a person decides, a person approves, policy decides, on the dials, approvals and recommendations`.

---

### Task 2: Recommendation throughput strip

**Files:**
- Modify: `src/overview.mjs` (`throughputOf`; `recommendations.throughput`, l.120)
- Modify: `web/overview.js:33-38` (`recsHtml`: the strip above the list)
- Test: `test/overview.test.mjs` (server and direct; mutations on a fresh system as its test at l.107 does)

**Interfaces:**
- Consumes: `windowOf(period, at)` (overview.mjs:20), `PERIODS`.
- Produces: `throughputOf({ proposals, alerts, workOrders, from, to }) -> { generated, assigned, resolved, medianHours: number | null, open: { critical, high, medium, low, proposals } }` (R2; `from`/`to` are ms). `overview()` reads `view.list("Proposal")`, `view.list("Alert")`, `view.list("WorkOrder")` and sets `recommendations.throughput = { period, label: PERIODS[period], ...throughputOf(...) }`.

- [ ] **Step 1: Write the failing tests:**

```js
test("throughputOf: generated, assigned, resolved, the median and open by priority", () => {
  const from = Date.parse("2026-10-07T06:00:00.000Z"), to = Date.parse("2026-10-14T06:00:00.000Z");
  assert.deepEqual(throughputOf({ from, to,
    proposals: [{ id: "P1", created: "2026-10-10T00:00:00Z", state: "approved", resolvedAt: "2026-10-10T02:00:00Z", approver: "P-002" }, { id: "P2", created: "2026-10-13T00:00:00Z", state: "open" },
      { id: "P3", created: "2026-10-12T00:00:00Z", state: "rejected", resolvedAt: "2026-10-12T01:00:00Z", seeded: true }],
    alerts: [{ id: "A1", at: "2026-10-14T01:00:00Z", state: "resolved", resolvedAt: "2026-10-14T04:00:00Z", severity: "high" }, { id: "A2", at: "2026-10-13T00:00:00Z", state: "acknowledged", severity: "low" },
      { id: "A3", at: "2026-10-01T00:00:00Z", state: "active", severity: "critical" }, { id: "A4", at: "2026-10-12T00:00:00Z", state: "active", severity: "medium" }],
    workOrders: [{ id: "W1", source: "A4" }] }),
    { generated: 5, assigned: 3, resolved: 2, medianHours: 2.5, open: { critical: 1, high: 0, medium: 1, low: 0, proposals: 1 } });
});
test("the strip in the overview, as each viewer sees it", async () => {
  const t = async (p, as) => (await get(`/api/overview?period=${p}`, as)).json.recommendations.throughput;
  assert.deepEqual(await t("7d"), { period: "7d", label: "Last 7 days", generated: 6, assigned: 0, resolved: 3, medianHours: 0.7, open: { critical: 0, high: 0, medium: 1, low: 0, proposals: 2 } });
  assert.deepEqual(await t("today"), { period: "today", label: "Today", generated: 3, assigned: 0, resolved: 0, medianHours: null, open: { critical: 0, high: 0, medium: 1, low: 0, proposals: 2 } });
  assert.equal((await t("ytd")).medianHours, 2.5); assert.equal((await t("mtd")).resolved, 9);
  const tech = await t("7d", "P-028"); assert.equal(tech.generated, 5); assert.equal(tech.open.proposals, 1); // PRP-00007 is above a technician
  // fresh system: ALT-00005 upserted { state: "acknowledged" } and a resolved alert { id: "ALT-T2", type: "Alert", assetId: "AST-85704", targetId: "AST-85704",
  //   zoneId: "Z07", title: "T2", severity: "high", evidence: [], score: null, state: "resolved", at: "2026-10-14T01:00:00.000Z", resolvedAt: "2026-10-14T04:00:00.000Z" }
  //   -> 7d: generated 7, assigned 1, resolved 4, medianHours 1.8, open.medium 0
});
test("recsHtml: the strip in words, with how it is counted", async () => {
  const { recsHtml } = await import("../web/overview.js");
  const th = { period: "7d", label: "Last 7 days", generated: 6, assigned: 0, resolved: 3, medianHours: 0.7, open: { critical: 0, high: 0, medium: 1, low: 0, proposals: 2 } };
  const h = recsHtml({ items: [], counts: { proposals: 2, alerts: 1, mine: 0 }, throughput: th }, esc);
  for (const x of ["Last 7 days: 6 generated · 0 assigned · 3 resolved · median 0.7 h to resolve", "Open now: 0 critical · 0 high · 1 medium · 0 low alerts · 2 proposals (no priority set)", "How these are counted", "Seeded demo history is left out."]) assert.ok(h.includes(x), x);
  assert.ok(recsHtml({ items: [], counts: { proposals: 0, alerts: 0, mine: 0 }, throughput: { ...th, resolved: 0, medianHours: null } }, esc).includes("no resolution time yet"));
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/overview.test.mjs`. Expected: FAIL, `throughputOf` is not exported.
- [ ] **Step 3: Implement** `throughputOf` (R2; median as in `src/asset-classes.mjs:8` but on hours, `Math.round(x * 10) / 10`) and the strip: a `<p class="meta tput">` for each of the two lines above, then `<details><summary>How these are counted</summary>` with "Generated: proposals made and alerts raised in the period. Assigned: of those, proposals with a named approver and alerts acknowledged or with a work order raised from them. Resolved: proposals decided and alerts resolved in the period, timed from when each was made. Seeded demo history is left out." The strip shows only when `r.throughput` is present.
- [ ] **Step 4: Run to verify they pass.** `node --test test/overview.test.mjs test/control-modes.test.mjs test/web.test.mjs packages/core/test/industry-free.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add src/overview.mjs web/overview.js test/overview.test.mjs`, subject `feat(overview): recommendation throughput, generated, assigned, resolved, median time to resolve and open by priority`.

---

### Task 3: Asset status by class and maintenance due on the Overview

**Files:**
- Modify: `src/asset-classes.mjs` (`statusByClass`, `dueSoon`)
- Modify: `apps/server/server.mjs:492-503` (the overview route returns `{ ...overview(...), assets }`)
- Modify: `web/asset-views.js` (`statusHtml`, `dueHtml`), `web/app.js:13` (import), `:405-415` (a `#ovstatus` panel after `#ovtwin` in `.grid`; a `#ovdue` panel after `#ovrecs` in the aside), `:418-436` (`draw()` fills both)
- Test: `test/asset-classes.test.mjs`, `test/asset-views.test.mjs`

**Interfaces:**
- Consumes: `nextDue(workOrders, today)` (`src/asset-health.mjs:55`).
- Produces: `statusByClass(assets) -> [{ assetClass, total, states: { [state]: n } }]` sorted by `assetClass` (`"Unclassified"` when none); `dueSoon(assets, workOrders, today, within = 14) -> [{ assetId, tag, id, title, planned, days, overdue }]`: `nextDue` per asset (`tag` is `positionTag || name`), kept when overdue or `days <= within`, sorted by `days`. Overview response gains `assets: { byClass, due, dueWithinDays: 14 }`, from `view.list("Asset")` and `view.list("WorkOrder")`. `statusHtml(rows, esc)`, `dueHtml(items, within, esc)`.

- [ ] **Step 1: Write the failing tests:**

```js
// test/asset-classes.test.mjs
test("statusByClass and dueSoon", () => {
  assert.deepEqual(statusByClass([{ assetClass: "B", state: "running" }, { assetClass: "A", state: "standby" }, { assetClass: "B", state: "running" }, { state: "running" }]),
    [{ assetClass: "A", total: 1, states: { standby: 1 } }, { assetClass: "B", total: 2, states: { running: 2 } }, { assetClass: "Unclassified", total: 1, states: { running: 1 } }]);
  const assets = [{ id: "A1", positionTag: "T1" }, { id: "A2", name: "Two" }, { id: "A3", positionTag: "T3" }];
  const wos = [{ id: "W1", assetId: "A1", kind: "PM", state: "open", planned: "2026-10-20", title: "a" }, { id: "W2", assetId: "A2", kind: "PM", state: "open", planned: "2026-10-11", title: "b" }, { id: "W3", assetId: "A3", kind: "PM", state: "open", planned: "2026-11-30", title: "c" }, { id: "W4", assetId: "A1", kind: "PM", state: "open", planned: "2026-10-30", title: "d" }];
  assert.deepEqual(dueSoon(assets, wos, "2026-10-14").map((x) => [x.tag, x.id, x.days, x.overdue]), [["Two", "W2", -3, true], ["T1", "W1", 6, false]]);
});
test("the Overview carries status by class and the due list, as each viewer sees them", async () => {
  const o = (await get("/api/overview?period=7d")).json;
  assert.deepEqual(o.assets.byClass.map((c) => c.assetClass), ["Chlorinator", "Clarifier scraper drive", "Diaphragm dosing pump", "Diesel generator", "Horizontal split-case pump", "Rapid gravity filter", "Reservoir", "Rotary lobe air-scour blower", "Sample point"]);
  assert.deepEqual(o.assets.byClass.find((c) => c.assetClass === "Horizontal split-case pump"), { assetClass: "Horizontal split-case pump", total: 11, states: { running: 9, isolated: 1, standby: 1 } });
  assert.deepEqual(o.assets.byClass.find((c) => c.assetClass === "Clarifier scraper drive").states, { running: 3, "out of service": 1 });
  assert.deepEqual(o.assets.due, [{ assetId: "AST-85704", tag: "HLP-B", id: "WO-26043", title: "HLP-B: 6-monthly inspection and overhaul", planned: "2026-10-20", days: 6, overdue: false }]);
  assert.equal(o.assets.dueWithinDays, 14);
  const t = (await get("/api/overview?period=7d", "P-028")).json.assets;
  assert.equal(t.byClass.length, 7); assert.ok(!t.byClass.some((c) => ["Chlorinator", "Diesel generator"].includes(c.assetClass)));
  // fresh system: upsert { id: "WO-T9", type: "WorkOrder", assetId: "AST-85704", zoneId: "Z07", kind: "PM", state: "open", planned: "2026-10-17", title: "Manager-only check", minClearance: "manager" }
  //   -> P-001 due ids ["WO-T9"] (days 3: the earliest open PM job on HLP-B); P-028 due ids ["WO-26043"]
});
// test/asset-views.test.mjs
test("statusHtml and dueHtml: counts and due dates in words", async () => {
  const { statusHtml, dueHtml } = await import("../web/asset-views.js");
  const s = statusHtml([{ assetClass: "Horizontal split-case pump", total: 11, states: { running: 9, isolated: 1, standby: 1 } }], esc);
  for (const x of ["Assets by class", "Horizontal split-case pump", ">11<", "9 running · 1 isolated · 1 standby", 'href="#/assets"']) assert.ok(s.includes(x), x);
  const d = dueHtml([{ assetId: "AST-85704", tag: "HLP-B", id: "WO-26043", title: "HLP-B: 6-monthly inspection and overhaul", planned: "2026-10-20", days: 6, overdue: false }], 14, esc);
  for (const x of ["Maintenance due", 'href="#/asset/AST-85704"', "WO-26043", "Due in 6 days", "within 14 days or overdue"]) assert.ok(d.includes(x), x);
  assert.ok(dueHtml([], 14, esc).includes("Nothing due within 14 days."));
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), ov = app.slice(app.indexOf("  async overview()"), app.indexOf("  async refreshOverview()"));
  for (const x of ['id="ovstatus"', 'id="ovdue"', "statusHtml(o.assets.byClass, esc)", "dueHtml(o.assets.due, o.assets.dueWithinDays, esc)"]) assert.ok(ov.includes(x), x);
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/asset-classes.test.mjs test/asset-views.test.mjs`. Expected: FAIL on the missing exports.
- [ ] **Step 3: Implement.** State words in `statusHtml` are ordered by count, then name; the table has columns Class, Assets, State and a link "Open the class view" to `#/assets`. `dueHtml` lists `<a href="#/asset/<id>">tag</a> · <id> <title> · <dueText(item)>` under "Planned jobs due within 14 days or overdue." Both panels sit inside the existing layout and refresh in `draw()` like `#ovrecs`; the flat (phone) plan keeps them.
- [ ] **Step 4: Run to verify they pass.** `node --test test/asset-classes.test.mjs test/asset-views.test.mjs test/overview.test.mjs test/web.test.mjs packages/core/test/industry-free.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add src/asset-classes.mjs apps/server/server.mjs web/asset-views.js web/app.js web/styles.css test/asset-classes.test.mjs test/asset-views.test.mjs`, subject `feat(overview): asset status by class and maintenance due within 14 days`.

---

### Task 4: The resolved line and the derived running/stopped profile

**Files:**
- Modify: `src/asset-health.mjs` (`lastResolved`, `runProfile`)
- Modify: `apps/server/server.mjs:725-732` (model route adds `lastResolved`, `runProfile`)
- Modify: `web/asset-views.js` (`alertLine`, `hm`, `profileHtml`), `web/app.js:1077` (header `.healthline`), `:1103` (`tabs.tel` starts with the profile), `web/styles.css` (`.ribbon`)
- Test: `test/asset-health.test.mjs`, `test/asset-views.test.mjs`

**Interfaces:**
- Produces:
  - `lastResolved(alerts, workOrders, at, withinH = 168) -> { id, title, severity, resolvedAt, workOrder: { id, title, closed } | null } | null` (R4; inputs already pruned).
  - `runProfile(points, sensor, { at, windowH = 24 }) -> { sensorId, name, unit, threshold, windowH, minutes: { running, stopped, noReading }, segments: [{ state: "running" | "stopped" | "no reading", from, to }] } | null` (R5): 1,440 one-minute slots ending at `at`; `threshold = sensor.alarmHi / 10`; `null` without a sensor or `alarmHi`.
  - Model route: `lastResolved` over `view.list("Alert", on the asset)` and its visible work orders; `runProfile` from the first visible sensor with `key === "current"` and `tel.series(id, at − 24 h + 1 min, at)`, else `null`.
  - `alertLine(alerts, last) -> string`; `hm(minutes) -> string`; `profileHtml(p, state, esc) -> string`.

- [ ] **Step 1: Write the failing tests:**

```js
// test/asset-health.test.mjs
test("runProfile: running and stopped against a tenth of the alarm limit, and no reading where the store has none", () => {
  const at = "2026-10-14T06:00:00.000Z", t = (i) => new Date(Date.parse(at) - (1439 - i) * 60000).toISOString();
  const s = { id: "S", name: "Motor current", unit: "A", alarmHi: 330 }, pts = Array.from({ length: 1440 }, (_, i) => ({ t: t(i), v: i < 600 ? 290 : 0 }));
  assert.deepEqual(runProfile(pts, s, { at }), { sensorId: "S", name: "Motor current", unit: "A", threshold: 33, windowH: 24, minutes: { running: 600, stopped: 840, noReading: 0 },
    segments: [{ state: "running", from: t(0), to: t(599) }, { state: "stopped", from: t(600), to: t(1439) }] });
  const gap = runProfile(pts.slice(0, 1320), s, { at });
  assert.deepEqual(gap.minutes, { running: 600, stopped: 720, noReading: 120 }); assert.deepEqual(gap.segments.at(-1), { state: "no reading", from: t(1320), to: t(1439) });
  assert.equal(runProfile(pts, { ...s, alarmHi: null }, { at }), null); assert.equal(runProfile([], null, { at }), null);
});
test("lastResolved: the latest alert resolved in the last 7 days and the work order raised from it", () => {
  const at = "2026-10-14T06:00:00.000Z", a1 = { id: "A1", title: "Vibration high", severity: "high", state: "resolved", at: "2026-10-12T00:00:00Z", resolvedAt: "2026-10-13T14:30:00.000Z" };
  const old = { id: "A0", title: "old", severity: "low", state: "resolved", resolvedAt: "2026-10-01T00:00:00Z" }, wo = { id: "WO-N0001", title: "Fix", source: "A1", state: "closed", closed: "2026-10-13" };
  assert.deepEqual(lastResolved([a1, old, { id: "A2", state: "active" }], [wo], at), { id: "A1", title: "Vibration high", severity: "high", resolvedAt: "2026-10-13T14:30:00.000Z", workOrder: { id: "WO-N0001", title: "Fix", closed: "2026-10-13" } });
  assert.equal(lastResolved([a1], [{ ...wo, state: "in_progress" }], at).workOrder, null);
  assert.equal(lastResolved([old], [], at), null);
});
test("/api/assets/:id/model: the run profile and the last resolved alert, as the viewer sees them", async () => {
  const m = (await get("/api/assets/AST-85704/model")).json;
  assert.deepEqual(m.runProfile, { sensorId: "SEN-HLP-B-current", name: "Motor current", unit: "A", threshold: 33, windowH: 24, minutes: { running: 1440, stopped: 0, noReading: 0 },
    segments: [{ state: "running", from: "2026-10-13T06:01:00.000Z", to: "2026-10-14T06:00:00.000Z" }] });
  assert.equal(m.lastResolved, null);
  assert.deepEqual((await get("/api/assets/AST-92504/model")).json.runProfile.minutes, { running: 0, stopped: 1440, noReading: 0 }); // HLP-D, standby
  assert.deepEqual((await get("/api/assets/AST-76091/model")).json.runProfile.minutes, { running: 1440, stopped: 0, noReading: 0 }); // CL-4, recorded out of service
  // GEN-1 (look its id up by positionTag): runProfile null
  // fresh system: upsert ALT-R1 { type: "Alert", assetId: "AST-85704", targetId: "AST-85704", zoneId: "Z07", title: "HLP-B vibration high", severity: "high", evidence: [], score: null,
  //   state: "resolved", at: "2026-10-13T00:00:00.000Z", resolvedAt: "2026-10-14T03:00:00.000Z" } and WO-R1 { type: "WorkOrder", assetId: "AST-85704", zoneId: "Z07",
  //   title: "Realign HLP-B", kind: "CM", state: "closed", closed: "2026-10-14", source: "ALT-R1" }
  //   -> P-001 lastResolved deepEqual { id: "ALT-R1", title: "HLP-B vibration high", severity: "high", resolvedAt: "2026-10-14T03:00:00.000Z", workOrder: { id: "WO-R1", title: "Realign HLP-B", closed: "2026-10-14" } }
  //   upsert ALT-R1 { minClearance: "manager" } -> P-028 lastResolved null
  // fresh system, sys.tel.tick(20 * 60): HLP-B runProfile.minutes deepEqual { running: 1320, stopped: 0, noReading: 120 }
});
// test/asset-views.test.mjs
test("alertLine, hm and profileHtml", async () => {
  const { alertLine, hm, profileHtml } = await import("../web/asset-views.js");
  assert.equal(alertLine([], null), "No alert"); assert.equal(alertLine([{ id: "A" }], null), "1 open alert"); assert.equal(alertLine([{}, {}], null), "2 open alerts");
  const last = { id: "ALT-R1", title: "HLP-B vibration high", severity: "high", resolvedAt: "2026-10-14T03:00:00.000Z", workOrder: { id: "WO-R1", title: "Realign HLP-B", closed: "2026-10-14" } };
  assert.equal(alertLine([], last), "No alert · Resolved 2026-10-14 03:00: HLP-B vibration high, closed by WO-R1");
  assert.equal(alertLine([], { ...last, workOrder: null }), "No alert · Resolved 2026-10-14 03:00: HLP-B vibration high, no work order recorded against it");
  assert.equal(hm(1440), "24 h 0 min"); assert.equal(hm(61), "1 h 1 min"); assert.equal(hm(0), "0 min");
  const p = { sensorId: "S", name: "Motor current", unit: "A", threshold: 33, windowH: 24, minutes: { running: 1440, stopped: 0, noReading: 0 }, segments: [{ state: "running", from: "a", to: "b" }] };
  const h = profileHtml(p, "running", esc);
  for (const x of ['role="img"', "Last 24 h: running 24 h 0 min · stopped 0 min · no reading 0 min", "Derived from Motor current: running when above 33.0 A, a tenth of its 330 A alarm limit.",
    "Idle and down cannot be told apart from current alone, so both show as stopped.", "The record says: running."]) assert.ok(h.includes(x), x);
  assert.ok(!h.includes("one of the two is wrong"));
  assert.ok(profileHtml(p, "out of service", esc).includes("The record says out of service, but Motor current shows it running for 24 h 0 min in the last 24 h: one of the two is wrong."));
  assert.ok(profileHtml({ ...p, minutes: { running: 0, stopped: 1440, noReading: 0 } }, "running", esc).includes("The record says running, but Motor current shows no running in the last 24 h: one of the two is wrong."));
  assert.ok(profileHtml(null, "running", esc).includes("No state history: there is no motor current reading you can see, and the platform keeps no record of when this asset started or stopped."));
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), page = app.slice(app.indexOf("  async asset(arg)"), app.indexOf("  async work()"));
  for (const x of ['id="alertline"', "alertLine(m.alerts, m.lastResolved)", "profileHtml(m.runProfile, a.state, esc)"]) assert.ok(page.includes(x), x);
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/asset-health.test.mjs test/asset-views.test.mjs`. Expected: FAIL on the missing exports.
- [ ] **Step 3: Implement.** `runProfile` slots minute `i` at `at − (1439 − i) min`, fills each from the point with that ISO minute, and merges equal neighbours into segments. `profileHtml`: an svg `viewBox="0 0 1440 12"` with one rect per segment (classes `r-running`, `r-stopped`, `r-none`), `aria-label` "Last 24 h, derived from <name>: running <hm>, stopped <hm>, no reading <hm>", then the summary, basis, record and disagreement lines as in the tests. A disagreement: the record is `standby`, `isolated` or `out of service` and running > 0, or the record is `running` and running is 0 with stopped > 0. Header: `<span class="meta" id="alertline">${esc(alertLine(m.alerts, m.lastResolved))}</span>` beside `#nextdue`.
- [ ] **Step 4: Run to verify they pass.** `node --test test/asset-health.test.mjs test/asset-views.test.mjs test/web.test.mjs test/procedure-card.test.mjs packages/core/test/industry-free.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add src/asset-health.mjs apps/server/server.mjs web/asset-views.js web/app.js web/styles.css test/asset-health.test.mjs test/asset-views.test.mjs`, subject `feat(asset): "No alert" and the recently resolved line; a running and stopped profile derived from motor current`.

---

### Task 5: Where it sits, with where each link came from

**Files:**
- Create: `src/asset-place.mjs`
- Modify: `apps/server/server.mjs:725-732` (model route adds `place`); `currentPlantModel` is already imported (l.22)
- Modify: `packages/core/test/industry-free.test.mjs:48-54` (add `src/asset-place.mjs`)
- Modify: `web/asset-views.js` (`sourceText`, `placeHtml`), `web/app.js:1105` (`tabs.specs` starts with the card), `web/styles.css` (`.place li` left border; `.src-confirmed`, `.src-system`, `.src-found`, `.src-none` colours)
- Test: `test/asset-place.test.mjs` (new; server as `test/asset-health.test.mjs:10-19`), `test/asset-views.test.mjs`

**Interfaces:**
- Consumes: `graphFrom(objects)` from `@novatek/core/process-graph.mjs`.
- Produces: `placeOf({ objects, cells, rev, positionId, nameOf }) -> null | { rev, here: { tag, structure, source, sheet, by, at }, upstream: Link[], downstream: Link[], coupled: Link[] }`, where `Link = { id, tag, name, assetId: string | null, via: string | null, kind: "flow" | "injection" | "contains", source: "confirmed" | "system" | "found" | null, sheet, by, at }` (R6); lists sorted by tag; `objects` are the current model's objects the viewer can see; `nameOf(id)` is `view.get(id)?.name ?? null`; `assetId` on a coupled link is the visible Asset at that position. Model route: `place: pm ? placeOf({ objects: ont.list(null, (o) => o.modelId === pm.id && view.get(o.id)), cells: pm.cells, rev: pm.rev, positionId: a.positionId, nameOf }) : null` with `pm = currentPlantModel(ont)`. `sourceText(link) -> string`, `placeHtml(p, esc) -> string`.

- [ ] **Step 1: Write the failing tests:**

```js
test("HLP-B sits in 20UMC01, fed by two stores, nothing after it, four machines beside it, all confirmed", async () => {
  const p = (await get("/api/assets/AST-85704/model")).json.place;
  assert.equal(p.rev, "A");
  assert.deepEqual(p.here, { tag: "HLP-B", structure: "20UMC01 · pump house (rev A)", source: "confirmed", sheet: "RB-GA-001", by: "Megan Ismail", at: "2025-01-30" });
  assert.deepEqual(p.upstream[0], { id: "PM-RB-A:STR-20UBA01", tag: "20UBA01", name: "20UBA01 · reservoir covered (rev A)", assetId: null, via: "RB-L-311", kind: "flow", source: "confirmed", sheet: "RB-LL-001", by: "Megan Ismail", at: "2025-01-30" });
  assert.deepEqual(p.upstream.map((x) => [x.tag, x.via]), [["20UBA01", "RB-L-311"], ["20UBA02", "RB-L-312"]]);
  assert.deepEqual(p.downstream, []);
  assert.deepEqual(p.coupled.map((x) => [x.tag, x.assetId, x.source]), [["HLP-A", "AST-80576", "confirmed"], ["HLP-C", "AST-35766", "confirmed"], ["HLP-D", "AST-92504", "confirmed"], ["HLP-E", "AST-50170", "confirmed"]]);
  const dp2 = (await get(`/api/assets/${sys.ont.list("Asset", (a) => a.positionTag === "DP-2")[0].id}/model`)).json.place;
  assert.deepEqual(dp2.downstream.map((x) => [x.tag, x.via, x.kind]), [["11UGA01", "RB-L-501", "injection"]]); assert.deepEqual(dp2.coupled.map((x) => x.tag), ["DP-1"]);
  assert.equal((await get("/api/assets/AST-FLT-F01/model")).json.place, null);
});
test("each link says where it came from, and a hidden neighbour is left out", async () => {
  // fresh system; pm = ont.get("PM-RB-A"); ont.upsert({ id: pm.id, type: "PlantModel", cells: pm.cells
  //   .map((c) => c.key === "RB-L-312|from" ? { ...c, reviewed: null } : c.key === "RB-L-311|to" ? { ...c, grade: "INFERRED", reviewed: null } : c)
  //   .filter((c) => c.key !== "HLP-A|structure") }); ont.upsert({ id: "PM-RB-A:STR-20UBA02", type: "Structure", minClearance: "manager" })
  // P-001 upstream: 20UBA01 source "found", sheet "RB-LL-001", by null, at null; 20UBA02 source "system", sheet "RB-LL-001", by null, at null
  // P-001 coupled HLP-A source null, sheet null; HLP-C still "confirmed"
  // P-028 upstream tags ["20UBA01"]
});
// test/asset-views.test.mjs
test("placeHtml: four rows, each link's source in words and a border class", async () => {
  const { placeHtml, sourceText } = await import("../web/asset-views.js");
  const L = (x) => ({ id: "X", tag: "T", name: "N", assetId: null, via: null, kind: "flow", source: "confirmed", sheet: "S1", by: "Megan Ismail", at: "2025-01-30", ...x });
  assert.equal(sourceText(L()), "confirmed by a person: Megan Ismail, 2025-01-30");
  assert.equal(sourceText(L({ by: null })), "confirmed by a person: a person, 2025-01-30");
  assert.equal(sourceText(L({ source: "system" })), "from a source system: drawing S1");
  assert.equal(sourceText(L({ source: "found" })), "found by the platform from drawing S1: not yet confirmed by a person");
  assert.equal(sourceText(L({ source: null })), "source not recorded");
  const h = placeHtml({ rev: "A", here: { tag: "HLP-B", structure: "20UMC01 · pump house (rev A)", source: "confirmed", sheet: "RB-GA-001", by: "Megan Ismail", at: "2025-01-30" },
    upstream: [L({ tag: "20UBA01", name: "20UBA01 · store", via: "RB-L-311" })], downstream: [], coupled: [L({ tag: "HLP-A", assetId: "AST-80576", kind: "contains", source: "found" })] }, esc);
  for (const x of ["Where it sits", "From the released plant model, rev A.", "Upstream", "This asset", "Downstream", "Coupled equipment", "via RB-L-311", "Nothing downstream in the released plant model.",
    'class="src-confirmed"', 'class="src-found"', 'href="#/asset/AST-80576"', "border colour"]) assert.ok(h.includes(x), x);
  assert.ok(placeHtml(null, esc).includes("Not placed in the released plant model."));
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), page = app.slice(app.indexOf("  async asset(arg)"), app.indexOf("  async work()"));
  assert.ok(page.includes("placeHtml(m.place, esc)"));
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/asset-place.test.mjs test/asset-views.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `placeOf` (R6: upstream from `g.in` of the machine's `structureId`, downstream from `g.out`, `contains` edges skipped; coupled are the other visible MachinePlacements with the same `structureId`; the line tag comes from the Line object in `objects` by `lineId`; cells looked up through a `Map` by key), the route field, the scan list entry, and the card. Injection links read "via RB-L-501, injected". Empty rows: "Nothing upstream in the released plant model.", "Nothing downstream in the released plant model.", "No other machine in the same structure." Under the heading: "From the released plant model, rev A. The border colour and the words both say where each link came from."
- [ ] **Step 4: Run to verify they pass.** `node --test test/asset-place.test.mjs test/asset-views.test.mjs test/web.test.mjs packages/core/test/industry-free.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add src/asset-place.mjs apps/server/server.mjs packages/core/test/industry-free.test.mjs web/asset-views.js web/app.js web/styles.css test/asset-place.test.mjs test/asset-views.test.mjs`, subject `feat(asset): where it sits, upstream, downstream and coupled, each link with its source`.

---

### Task 6: Live readings on the 2D figure

**Files:**
- Modify: `src/figures.mjs` (`READINGS`, `readingsBridge`, `figureSensors`; `withBridge` writes `BLUEPRINT + BRIDGE + READINGS + extra`)
- Modify: every `web/figures/**/*.html` (19 pages) through `readingsBridge`, by the command in Step 3
- Modify: `apps/server/server.mjs:725-732` (model route: `figure: f && { ...f, sensors: figureSensors(a.id, view) }`)
- Modify: `web/asset-views.js` (`readingText`, `figureBoxes`, `figureListHtml`), `web/app.js:1083` (a `<div id="figreads">` inside `.stage3d` after the pins), `:1160-1164` (the message handler also takes `anatomy:placed`), the iframe `load` posting, `state.assetLive`, and the event stream at `:2082` (`if (name === "asset" && state.assetLive) state.assetLive().catch(() => {});`), `web/styles.css` (`.figreads`, hidden when `.stage3d` is not `.fig`)
- Test: `test/figures.test.mjs`, `test/asset-health.test.mjs` (route), `test/asset-views.test.mjs`

**Interfaces:**
- Produces:
  - `READINGS: string`: one `<script>` that, on `{ type: "anatomy:readings", boxes: [{ part, text, past }] }` from `parent`, removes any earlier `.anatomy-reading`, draws for each box whose `[data-part="<part>"]` exists a non-interactive SVG group (rect and text, class `past` when `past`) at the top-left of that part's bounding box in root-SVG coordinates, and posts `{ type: "anatomy:placed", parts: [...] }` back. The algorithm for the corner, because nested transforms decide it: `const b = el.getBBox(), pt = svg.createSVGPoint(); pt.x = b.x; pt.y = b.y; const at = pt.matrixTransform(svg.getScreenCTM().inverse().multiply(el.getScreenCTM()));`.
  - `readingsBridge(html) -> string`: `html` with `READINGS` inserted right after `BRIDGE`; unchanged when it already holds `READINGS`.
  - `figureSensors(assetId, view, dir = path.join(WEB, "figures")) -> { [sensorId]: figurePart }` (R7): the figure's source is the index entry whose page is `/figures/<dir>/<dir>.html`; for each sensor of the asset in `view.list("Sensor")`, the source's sensor (also through `view`) with the same `key`, its `tag` lower-cased with non-alphanumerics dropped. `{}` without a figure.
  - `readingText(s) -> string` (`"<name> <fmt value> <unit>"` plus `" ▲ past limit"` when `pastLimit`; `"<name>: no data"` when no value); `figureBoxes(sensors, map) -> [{ part, sensorId, text, past }]` (mapped sensors only, in sensor order); `figureListHtml(sensors, placedIds: Set, esc) -> string` (`""` when all placed).

- [ ] **Step 1: Write the failing tests:**

```js
// test/figures.test.mjs
test("figureSensors: each sensor to the transmitter its figure draws, by the source's tag for the same key", () => {
  const v = ont.view({ id: "P-001", clearance: "manager" });
  assert.deepEqual(figureSensors("AST-85704", v), { "SEN-HLP-B-vib_de": "vt602", "SEN-HLP-B-temp_de": "tt612", "SEN-HLP-B-current": "it602", "SEN-HLP-B-flow": "fit602" });
  assert.deepEqual(figureSensors("AST-35766", v), { "SEN-HLP-C-vib_de": "vt602", "SEN-HLP-C-temp_de": "tt612", "SEN-HLP-C-current": "it602", "SEN-HLP-C-flow": "fit602" }); // HLP-C, a sister
  assert.deepEqual(figureSensors("AST-76091", v), { "SEN-CL-4-torque": "wt304", "SEN-CL-4-current": "it304", "SEN-CL-4-temp": "tt304" }); // drawn nowhere: the page will place none
  assert.deepEqual(figureSensors(ont.list("Asset", (a) => a.positionTag === "GEN-1")[0].id, v), {});
  const blind = { list: (t, p) => v.list(t, (x) => x.assetId !== "AST-85704" && (!p || p(x))), get: v.get };
  assert.deepEqual(figureSensors("AST-35766", blind), {}, "a source the viewer cannot see maps nothing");
});
test("every page in web/figures carries the readings bridge once, after the bridge, and a re-run changes nothing", () => {
  for (const f of walk(web).filter((x) => x.endsWith(".html"))) {   // walk: recursive file list, as test l.104-110 reads the pages
    const html = fs.readFileSync(f, "utf8");
    assert.equal(html.split(READINGS).length, 2, f); assert.ok(html.indexOf(READINGS) > html.indexOf("anatomy:pick"), f); assert.equal(readingsBridge(html), html, f);
  }
  for (const x of ["anatomy:readings", "anatomy:placed", "getScreenCTM"]) assert.ok(READINGS.includes(x), x);
  assert.ok(fs.readFileSync(path.join(synced().to, "pump", "pump.html"), "utf8").includes(READINGS), "a new sync writes it too");
});
// test/asset-health.test.mjs: (await get("/api/assets/AST-85704/model")).json.figure.sensors deepEqual the HLP-B map above
// test/asset-views.test.mjs
test("figureBoxes, readingText and figureListHtml", async () => {
  const { figureBoxes, figureListHtml, readingText } = await import("../web/asset-views.js");
  const S = [{ id: "S1", name: "DE vibration", value: 5.891, unit: "mm/s", alarmHi: 4.5, alarmLo: null }, { id: "S2", name: "Flow", value: null, unit: "l/s", alarmHi: null, alarmLo: null }, { id: "S3", name: "Current", value: 290, unit: "A", alarmHi: 330, alarmLo: null }];
  assert.deepEqual(figureBoxes(S, { S1: "vt602", S2: "fit602" }), [{ part: "vt602", sensorId: "S1", text: "DE vibration 5.89 mm/s ▲ past limit", past: true }, { part: "fit602", sensorId: "S2", text: "Flow: no data", past: false }]);
  assert.equal(readingText(S[2]), "Current 290 A");
  const l = figureListHtml(S, new Set(["S1"]), esc);
  for (const x of ['aria-label="Readings not drawn on the figure"', "Flow: no data", "Current 290 A"]) assert.ok(l.includes(x), x);
  assert.ok(!l.includes("DE vibration")); assert.equal(figureListHtml(S, new Set(["S1", "S2", "S3"]), esc), "");
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), page = app.slice(app.indexOf("  async asset(arg)"), app.indexOf("  async work()"));
  for (const x of ['"anatomy:readings"', '"anatomy:placed"', "figureBoxes(m.sensors, m.figure.sensors)", "figureListHtml(", "state.assetLive"]) assert.ok(page.includes(x), x);
  assert.ok(app.includes('if (name === "asset" && state.assetLive)'));
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/figures.test.mjs test/asset-views.test.mjs`. Expected: FAIL on the missing exports.
- [ ] **Step 3: Implement**, then rewrite the committed copies from PowerShell in the worktree: `node -e "const fs=require('fs'),p=require('path');import('./src/figures.mjs').then(({readingsBridge})=>{const walk=(d)=>fs.readdirSync(d,{withFileTypes:true}).flatMap((e)=>e.isDirectory()?walk(p.join(d,e.name)):[p.join(d,e.name)]);for(const f of walk('web/figures').filter((f)=>f.endsWith('.html')))fs.writeFileSync(f,readingsBridge(fs.readFileSync(f,'utf8')))})"`. Expected: `git diff --stat web/figures` shows 19 files, each one line changed. Do not run `scripts/sync-figures.mjs` (R7). In `asset()`: on the iframe's `load`, post `{ type: "anatomy:readings", boxes: figureBoxes(m.sensors, m.figure.sensors) }`; render `#figreads` as `figureListHtml(m.sensors, new Set(), esc)` and redraw it with the placed sensor ids when `anatomy:placed` arrives (only from that iframe's `contentWindow`); `state.assetLive = async () => { … }` re-reads `/api/assets/<id>/model`, replaces `m.sensors`, re-posts and redraws, and does nothing once the iframe has left the page. Without a figure, nothing changes on the page.
- [ ] **Step 4: Run to verify they pass.** `node --test test/figures.test.mjs test/asset-health.test.mjs test/asset-views.test.mjs test/web.test.mjs`, then `npm test`. Expected: all pass, including the script-parse test at `test/figures.test.mjs:104`.
- [ ] **Step 5: Commit.** `git add src/figures.mjs web/figures apps/server/server.mjs web/asset-views.js web/app.js web/styles.css test/figures.test.mjs test/asset-health.test.mjs test/asset-views.test.mjs`, subject `feat(asset): live readings in boxes on the 2D figure, a triangle and words past a limit, the rest listed`.

---

### Task 7: The initial assessment on the asset page

**Files:**
- Create: `src/asset-assessment.mjs`
- Modify: `src/overview.mjs:104-116` (move `soon` out of `overview()` as the export `soonestLimit`; `overview()` calls it)
- Modify: `apps/server/server.mjs` (route `GET /api/assets/:id/assessment` beside the model route; imports `askClaude` from `@novatek/core/llm.mjs`, `costOf` from `@novatek/core/spend.mjs`, `forClaude` from `@novatek/core/kg/privacy.mjs`)
- Modify: `packages/core/test/industry-free.test.mjs:48-54` (add `src/asset-assessment.mjs`)
- Modify: `web/asset-views.js` (`assessmentHtml`), `web/app.js:1088` (a `<div id="assess" aria-live="polite">` between `#chipout` and `#chat`, filled after render), `web/styles.css` (`.assess h3`)
- Test: `test/asset-assessment.test.mjs` (new), `test/asset-views.test.mjs`

**Interfaces:**
- Consumes: `factsOf` (server.mjs:262), `worstReading`, `nextDue`, `pastLimit` (asset-health), `soonestLimit`.
- Produces:
  - `soonestLimit({ view, tel, at }, assetId) -> timeToLimit result | null` (the existing `soon`, unchanged in behaviour).
  - `ASSESS_NOTICE = "Written from the records you can see when this page opened. It may be wrong, and it does nothing on its own."`; `ASSESS_SYSTEM = "You rewrite an initial assessment of one asset for the person looking after it. Keep every heading, number, date and record id as given; add nothing that is not in the context; recommend nothing beyond what the records say. Plain words, short sentences."`
  - `trendOf(points, sensor) -> { delta: number, word: "up" | "down" | "steady" } | null` (last minus first, 3 dp; steady below 1% of `alarmHi ?? alarmLo`, else of the last value; `null` under 2 points).
  - `assessmentOf({ asset, sensors, health, alerts, findings, partsById, next, trend, limit }) -> { sections: [{ heading, lines: string[], cites: string[] }], citations: [{ id, label }] }`: headings "Health", "Readings", "Alerts and findings", "Planned work", "Time to limit", always all five. Numbers by the `fmt` rule of `web/asset-views.js:4`. Open finding: `verified === false` and not `withdrawn`.
  - `phraseAssessment(report, { ask, context, onUsage }) -> Promise<string | null>`: one `ask({ system: ASSESS_SYSTEM, context, question: "Rewrite this assessment.", onUsage })`; trimmed text, or `null` on null, empty or a throw.
  - Route: 404 missing or hidden, 401 no person; `{ at, notice, sections, citations, text: string | null, model: boolean }`; `text` only when `llmEnabled() && sys.spend.allow()` and the call answered (R8), cached in a `Map` keyed `${v.id}|${id}|${JSON.stringify(sections)}` (cleared past 200 entries; `// shortcut: an in-memory cache, lost on restart; persist it if reopen costs matter`).
  - `assessmentHtml(r, esc) -> string`.

- [ ] **Step 1: Write the failing tests** (delete the four Claude env vars at the top of the file):

```js
test("the seed's HLP-B: five headings from its records, cited", async () => {
  const r = (await get("/api/assets/AST-85704/assessment")).json;
  assert.equal(r.notice, ASSESS_NOTICE); assert.equal(r.model, false); assert.equal(r.text, null);
  assert.deepEqual(r.sections, [
    { heading: "Health", lines: ["Health 63, fair (derived from the records you can see).", "DE vibration is past its alarm limit: 25 points.", "Deductions count 1.5 times on a criticality A asset."], cites: ["SEN-HLP-B-vib_de"] },
    { heading: "Readings", lines: ["Worst reading: DE vibration 5.89 mm/s, past its alarm limit of 4.50 mm/s.", "Up 1.48 mm/s over the last 24 h."], cites: ["SEN-HLP-B-vib_de"] },
    { heading: "Alerts and findings", lines: ["No open alert or finding."], cites: [] },
    { heading: "Planned work", lines: ["Next: WO-26043, HLP-B: 6-monthly inspection and overhaul, due in 6 days (2026-10-20)."], cites: ["WO-26043"] },
    { heading: "Time to limit", lines: ["DE bearing temperature: about 142 h to its 85.0 °C limit. An estimate from a straight line over the last 24 h."], cites: ["SEN-HLP-B-temp_de"] }]);
  assert.deepEqual(r.citations, [{ id: "SEN-HLP-B-vib_de", label: "DE vibration" }, { id: "WO-26043", label: "HLP-B: 6-monthly inspection and overhaul" }, { id: "SEN-HLP-B-temp_de", label: "DE bearing temperature" }]);
  assert.deepEqual((await get("/api/assets/AST-85704/assessment", "P-028")).json.sections, r.sections);
  const gen = (await get(`/api/assets/${sys.ont.list("Asset", (a) => a.positionTag === "GEN-1")[0].id}/assessment`)).json.sections.map((s) => s.lines[0]);
  assert.deepEqual(gen, ["Health: no data.", "No reading with an alarm limit to compare.", "No open alert or finding.", "No planned job booked.", "No reading is trending toward its limit within a week."]);
  assert.equal((await get("/api/assets/NOPE/assessment")).status, 404);
  assert.equal((await get("/api/assets/AST-85704/assessment", null)).status, 401);
});
test("a manager-only alert reaches the manager's assessment and no one else's", async () => {
  // fresh system: upsert ALT-T1 as in test/asset-health.test.mjs ("Manager-only alert", critical, minClearance "manager", active, on AST-85704)
  // P-001: sections[0].lines[0] "Health 3, poor (derived from the records you can see)."; sections[2] deepEqual { heading: "Alerts and findings", lines: ["Alert (critical): Manager-only alert."], cites: ["ALT-T1"] }
  // P-028: sections deepEqual the seed's above
});
test("trendOf and phraseAssessment", async () => {
  assert.deepEqual(trendOf([{ v: 4.41 }, { v: 5.891 }], { alarmHi: 4.5 }), { delta: 1.481, word: "up" });
  assert.deepEqual(trendOf([{ v: 70 }, { v: 70.5 }], { alarmHi: 85 }), { delta: 0.5, word: "steady" });
  assert.equal(trendOf([{ v: 1 }], { alarmHi: 2 }), null);
  const seen = [], ask = async (x) => { seen.push(x); return " Phrased. "; };
  assert.equal(await phraseAssessment({ sections: [] }, { ask, context: { a: 1 } }), "Phrased.");
  assert.equal(seen[0].system, ASSESS_SYSTEM); assert.deepEqual(seen[0].context, { a: 1 });
  assert.equal(await phraseAssessment({}, { ask: async () => null, context: {} }), null);
  assert.equal(await phraseAssessment({}, { ask: async () => { throw new Error("x"); }, context: {} }), null);
  const src = fs.readFileSync(new URL("../apps/server/server.mjs", import.meta.url), "utf8");
  for (const x of ["llmEnabled() && sys.spend.allow()", "forClaude(ont, view)", 'kind: "claude"']) assert.ok(src.includes(x), x);
});
// test/asset-views.test.mjs
test("assessmentHtml: the notice, the headings, the citations, and who wrote it", async () => {
  const { assessmentHtml } = await import("../web/asset-views.js");
  const r = { notice: "N.", sections: [{ heading: "Health", lines: ["Health 63, fair (derived from the records you can see)."], cites: ["S1"] }], citations: [{ id: "S1", label: "DE vibration" }], text: null, model: false };
  for (const x of ["Initial assessment", "N.", "<h3>Health</h3>", "from the records, not Claude", "DE vibration (S1)"]) assert.ok(assessmentHtml(r, esc).includes(x), x);
  const m = assessmentHtml({ ...r, text: "Line one.\nLine two.", model: true }, esc);
  for (const x of ["Line one.", "Line two.", "written by Claude from the records cited", "DE vibration (S1)"]) assert.ok(m.includes(x), x);
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), page = app.slice(app.indexOf("  async asset(arg)"), app.indexOf("  async work()"));
  for (const x of ['id="assess"', "/assessment`", "assessmentHtml("]) assert.ok(page.includes(x), x);
});
```

- [ ] **Step 2: Run to verify they fail.** `node --test test/asset-assessment.test.mjs test/asset-views.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Section copy beyond the tests: a not-rated asset's health line is "Health: not rated (<state>)."; a reading inside its limit reads "within its alarm limit of …"; a low-side limit says "low alarm limit"; a trend reads "Up/Down <fmt |delta|> <unit> over the last 24 h." or "Steady over the last 24 h.", and with no trend "No readings in the last 24 h to show a trend."; an overdue job "overdue by <n> day(s) (planned <date>)", today "due today (<date>)"; an open finding "Open finding on <part name, else this asset>: <text>."; a limit under 1 h "under 1 h". Health cites the sensors past their limit, the active alerts and the overdue jobs. The route reads `factsOf(view, a)`, the asset's visible findings and parts, `nextDue`, the worst sensor's `tel.series` over the last 24 h, and `soonestLimit({ view, tel, at: tel.now() }, a.id)`. The page shows "Writing an initial assessment…" in `#assess`, then `assessmentHtml(await api(\`/api/assets/${encodeURIComponent(id)}/assessment\`), esc)`; a failed read leaves a one-line "The initial assessment could not be loaded." The Copilot's chat and `ensureCopilot` are untouched.
- [ ] **Step 4: Run to verify they pass.** `node --test test/asset-assessment.test.mjs test/asset-views.test.mjs test/overview.test.mjs test/web.test.mjs packages/core/test/industry-free.test.mjs`, then `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git add src/asset-assessment.mjs src/overview.mjs apps/server/server.mjs packages/core/test/industry-free.test.mjs web/asset-views.js web/app.js web/styles.css test/asset-assessment.test.mjs test/asset-views.test.mjs`, subject `feat(asset): an initial assessment from the records when the page opens, worded by Claude only within the spend cap`.

---

### Task 8: Browser check at 1440 x 900, 390 x 844 and as P-028

**Files:** none unless a defect is found (then fix in the task that owns the file, re-run its tests, commit as `fix(xmpro-extras): ...` with the trailer). Screenshots go to the session scratchpad, not the repo.

- [ ] **Step 1: Start the server** from PowerShell in the worktree, in the background: `node apps/server/server.mjs 8830`. Expected: it listens on 8830. The plant clock ticks, so check presence and wording, not seed numbers.
- [ ] **Step 2: Exact widths.** In one `browser_run_code` call: open a CDP session (`page.context().newCDPSession(page)`), send `Emulation.setDeviceMetricsOverride` `{ width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }`, navigate to `http://localhost:8830/#/overview`, and collect what Steps 3-4 check. Repeat later with `{ width: 390, height: 844, deviceScaleFactor: 3, mobile: true }`.
- [ ] **Step 3: 1440 x 900 as P-001.**
  - `#/overview`: Recommendations starts with "generated · … assigned · … resolved" and "Open now:"; each item shows "a person approves" or "a person decides"; "What the control words mean" opens to three sentences. `#ovstatus` lists classes with state words; `#ovdue` lists HLP-B "Due in …". Machines inside closed buildings show only after the building is clicked open; open the high-lift building before hovering or clicking HLP-B (`window.__plant.screenOf("POS-HLP-B")`).
  - `#/agents`: each dial has its control word; change one as an engineer (`localStorage["wwos.user"] = "P-002"`, reload) from `act` to `propose` and back: the word changes to "a person approves" and back without a reload. `#/proposals`: each open card says "a person approves".
  - `#/asset/AST-85704`: header reads "No alert"; the Copilot panel shows "Initial assessment" with the five headings and "from the records, not Claude" (or "written by Claude…" when a key is set); Telemetry tab starts with the ribbon, "Derived from Motor current" and "The record says: running."; Specs tab starts with "Where it sits" with 20UBA01, 20UBA02 upstream, "Nothing downstream", HLP-A, C, D, E, each "confirmed by a person: Megan Ismail, 2025-01-30". In figure mode, boxes sit at VT-602 and TT-612 with "▲ past limit" on the vibration box, and the list under the figure holds motor current and discharge flow (unless the page placed them). Switch to 3D and back: the list hides in 3D.
  - `#/asset/AST-76091` (CL-4): the profile says the record and the current disagree; the figure shows no boxes and lists all three readings.
  - `browser_console_messages`: no errors.
- [ ] **Step 4: 390 x 844 as P-001.** `#/overview` shows the flat plan with the throughput strip, the status table scrolling inside its panel and the due list; `#/asset/AST-85704` shows the alert line, the assessment and the tabs without horizontal page scroll; the ribbon fits its panel. No console errors.
- [ ] **Step 5: As P-028** (`localStorage["wwos.user"] = "P-028"`, reload) at 1440 x 900: the Overview's status table has no Chlorinator or Diesel generator row; the throughput reads one proposal open; `#/asset/AST-85704` shows the same assessment headings and the same where-it-sits card.
- [ ] **Step 6: Stop the server** (only the process this task started) and run `npm test` once more. Expected: all pass. Commit only if Steps 3-5 needed a fix.
