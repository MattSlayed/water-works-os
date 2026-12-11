import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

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
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), ov = app.slice(app.indexOf("  async overview()"), app.indexOf("  async refreshOverview()"));
  assert.ok(ov.includes("onSelect: (it) => { if (it?.assetId) location.hash = `#/asset/${encodeURIComponent(it.assetId)}`; }"));
  assert.ok(app.includes("topAlert: m.topAlert, worst: m.worst, health: m.health"), "plantStates carries the card");
  const plant = fs.readFileSync(new URL("../web/plant.js", import.meta.url), "utf8");
  assert.ok(/import \{ cardLines[,} ][^}]*\} from "\.\/asset-views\.js"/.test(plant) && plant.includes("cardLines(e.item).join(\"\\n\")"));
  assert.match(fs.readFileSync(new URL("../web/styles.css", import.meta.url), "utf8"), /\.plabel\.hover \{[^}]*white-space: pre-line/);
  assert.ok(fs.readFileSync(new URL("../web/sw.js", import.meta.url), "utf8").includes('"/asset-views.js"'));
});

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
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
    "highlight(m.faultParts.map((f) => f.partId), { fault: true })", "healthHtml(m.health, esc, a.state)", 'data-tab="tel"']) assert.ok(page.includes(x), x);
  const twin = fs.readFileSync("web/twin.js", "utf8");
  assert.ok(twin.includes("FAULT = 0xf87171") && twin.includes("highlight(ids, { fault } = {})"));
});
test("classHtml: counts in words, cycle times with their basis, service badges", async () => {
  const { classHtml } = await import("../web/asset-views.js");
  const c = { assetClass: "Horizontal split-case pump", total: 11, criticality: { A: 8, B: 3, C: 0 }, alerts: { critical: 0, high: 1, medium: 0, low: 0 }, workOrders: { requested: 0, open: 1, scheduled: 0, in_progress: 0 },
    cycle: { alertToWorkOrder: { medianHours: null, n: 0 }, workOrderToClosed: { medianDays: 3, n: 24, fromPlanned: 24 } }, service: { due: 1, overdue: 0, dueWithinDays: 14 },
    rows: [{ id: "AST-85704", tag: "HLP-B", name: "Horizontal pump B", state: "running", criticality: "A", hero: true, health: { score: 63, band: "fair" }, lastService: null, next: { id: "WO-26043", planned: "2026-10-20", days: 6, overdue: false } },
      { id: "AST-1", tag: "X<1>", name: "n", state: "idle", criticality: "B", hero: false, health: null, lastService: "2026-08-10", next: null }] };
  const h = classHtml(c, esc);
  for (const x of ["11 assets", "criticality A 8 · B 3", "Work order to closed: median 3 days", "24 timed from the planned date", "Alert to work order: no data", "1 due within 14 days · 0 overdue", "Due in 6 days",
    'href="#/asset/AST-85704"', "Health 63 · fair", "none on record", "1 high", "1 open", "3D model", "Health: no data", "2026-08-10", "No planned job booked", "X&lt;1&gt;"]) assert.ok(h.includes(x), x);
  assert.ok(h.includes('class="tscroll"') && !h.includes("X<1>"));
  const solo = classHtml({ ...c, total: 1, alerts: { critical: 0, high: 0, medium: 0, low: 0 }, workOrders: { requested: 0, open: 0, scheduled: 0, in_progress: 0 }, cycle: { alertToWorkOrder: { medianHours: 36, n: 2 }, workOrderToClosed: { medianDays: 1, n: 1, fromPlanned: 0 } }, rows: [] }, esc);
  for (const x of ["1 asset<", "no open alerts", "no open work orders", "median 1 day<", "Alert to work order: median 36 hours<"]) assert.ok(solo.includes(x), x);
});
test("the Assets page renders the class view in place of the bare table", () => {
  const app = fs.readFileSync("web/app.js", "utf8"), page = app.slice(app.indexOf("  async assets()"), app.indexOf("  async plant(id)"));
  for (const x of ["/api/assets/classes", "classHtml(", "<h1>Assets and twin</h1>", 'class="sub"']) assert.ok(page.includes(x), x);
  assert.ok(app.includes("classHtml") && /import \{[^}]*classHtml[^}]*\} from "\/asset-views.js"/.test(app));
  assert.match(fs.readFileSync("web/styles.css", "utf8"), /\.classview/);
});
test("the Overview twin carries the lens and repaints through the tint path", () => {
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), ov = app.slice(app.indexOf("  async overview()"), app.indexOf("  async refreshOverview()"));
  for (const x of ['data-lens="asset"', 'data-lens="operations"', "aria-pressed", '"wwos.ovLens"', 'id="ovlens" aria-live="polite"',
    'state.ovLens === "asset" ? HEALTH_TINT[mc.health?.band] ?? null : o.tint[mc.positionId] ?? null']) assert.ok(ov.includes(x), x);
});

test("an out-of-service asset says it is not rated, in the card, the page header and the class table", async () => {
  const { cardLines, healthHtml, classHtml, healthText } = await import("../web/asset-views.js");
  const say = "Health: not rated (out of service)";
  assert.equal(healthText(null, "out of service"), say); assert.equal(healthText(null, "running"), "Health: no data");
  assert.deepEqual(cardLines({ tag: "CL-4", state: "out of service", health: null }), ["CL-4 · out of service", say]);
  assert.deepEqual(cardLines({ tag: "GEN-1", state: "running", health: null }), ["GEN-1 · running"]);
  assert.ok(healthHtml(null, esc, "out of service").includes(say) && !healthHtml(null, esc, "out of service").includes("no data"));
  assert.ok(healthHtml(null, esc, "running").includes("Health: no data") && healthHtml(null, esc).includes("Health: no data"));
  const c = { assetClass: "C", total: 2, criticality: { A: 0, B: 2, C: 0 }, alerts: {}, workOrders: {}, cycle: { alertToWorkOrder: { medianHours: null, n: 0 }, workOrderToClosed: { medianDays: null, n: 0, fromPlanned: 0 } }, service: { due: 0, overdue: 0, dueWithinDays: 14 },
    rows: [{ id: "1", tag: "CL-4", name: "n", state: "out of service", criticality: "B", health: null, next: null }, { id: "2", tag: "GEN-1", name: "n", state: "running", criticality: "B", health: null, next: null }] };
  const h = classHtml(c, esc);
  assert.equal(h.split(say).length - 1, 1); assert.equal(h.split("Health: no data").length - 1, 1);
});

test("an isolated asset is not rated either, and the lens says so", async () => {
  const { cardLines, healthHtml, healthText, lensSaid, pinsHtml } = await import("../web/asset-views.js");
  const say = "Health: not rated (isolated)";
  assert.equal(healthText(null, "isolated"), say);
  assert.deepEqual(cardLines({ tag: "RWP-C", state: "isolated", health: null }), ["RWP-C · isolated", say]);
  assert.ok(healthHtml(null, esc, "isolated").includes(say));
  assert.match(lensSaid("asset", [{ health: null }, { health: { band: "good" } }], {}), /1 good, 1 not rated or no data\./);
  assert.match(pinsHtml([{ id: "A", severity: "high", title: "t" }], [], {}, esc), /aria-label="Alerts and open findings on this asset"/);
});

test("insideSummary: a closed building takes the worst tint of the machines inside and names them", async () => {
  const { insideSummary } = await import("../web/asset-views.js");
  assert.deepEqual(insideSummary([]), { tint: null, card: [] });
  assert.deepEqual(insideSummary([{ tag: "DP-1", tint: null }, { tag: "DP-3" }]), { tint: null, card: [] });
  assert.deepEqual(insideSummary([{ tag: "DP-1", tint: null }, { tag: "DP-2", tint: "watch", why: "alert (medium)" }]), { tint: "watch", card: ["Inside: DP-2 · alert (medium)", "Click to open"] });
  const both = insideSummary([{ tag: "A", tint: "watch", why: "proposal" }, { tag: "B", tint: "fault", why: "alert (high)" }, { tag: "C", tint: "watch" }]);
  assert.equal(both.tint, "fault"); assert.equal(both.card[0], "Inside: A · proposal, B · alert (high), C");
});

test("tintWhy: the reason a machine is tinted, by lens", async () => {
  const { tintWhy } = await import("../web/asset-views.js");
  assert.equal(tintWhy("asset", { health: { band: "fair" } }, {}), "health fair");
  assert.equal(tintWhy("asset", { health: null }, {}), null);
  assert.equal(tintWhy("operations", { positionId: "POS-DP-2" }, { tintWhy: { "POS-DP-2": "alert (medium)" } }), "alert (medium)");
  assert.equal(tintWhy("operations", { positionId: "POS-X" }, { tintWhy: {} }), null);
});

test("plant.js paints a closed building from its machines and puts the same on its hover card", () => {
  const plant = fs.readFileSync(new URL("../web/plant.js", import.meta.url), "utf8");
  assert.ok(/import \{[^}]*insideSummary[^}]*\} from "\.\/asset-views\.js"/.test(plant));
  for (const x of ["const insideOf = (sid) => insideSummary(machines.filter((m) => m.structureId === sid))", "id === open ? null : insideOf(id).tint", "paintBuildings();", "...insideOf(e.item.id).card"]) assert.ok(plant.includes(x), x);
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), ov = app.slice(app.indexOf("  async overview()"), app.indexOf("  async refreshOverview()"));
  assert.ok(ov.includes("s[mc.positionId].why = tintWhy(state.ovLens, mc, o)"));
});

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
test("alertLine, hm and profileHtml", async () => {
  const { alertLine, hm, profileHtml } = await import("../web/asset-views.js");
  assert.equal(alertLine([], null), "No alert"); assert.equal(alertLine([{ id: "A" }], null), "1 open alert"); assert.equal(alertLine([{}, {}], null), "2 open alerts");
  const last = { id: "ALT-R1", title: "HLP-B vibration high", severity: "high", resolvedAt: "2026-10-14T03:00:00.000Z", workOrder: { id: "WO-R1", title: "Realign HLP-B", closed: "2026-10-14" } };
  assert.equal(alertLine([], last), "No alert · Resolved 2026-10-14 03:00: HLP-B vibration high, work order WO-R1 raised from it, closed");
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
test("placeHtml: four rows, each link's source in words and a border class", async () => {
  const { placeHtml, sourceText } = await import("../web/asset-views.js");
  const L = (x) => ({ id: "X", tag: "T", name: "N", assetId: null, via: null, kind: "flow", source: "confirmed", sheet: "S1", by: "reliability_engineer", at: "2025-01-30", ...x });
  // a role, never a name
  assert.equal(sourceText(L()), "confirmed by a person: reliability engineer, 2025-01-30");
  assert.equal(sourceText(L({ by: null })), "confirmed by a person: a person, 2025-01-30");
  assert.equal(sourceText(L({ source: "system" })), "from a source system: drawing S1");
  assert.equal(sourceText(L({ source: "found" })), "found by the platform from drawing S1: not yet confirmed by a person");
  assert.equal(sourceText(L({ source: "found", sheet: null })), "found by the platform: not yet confirmed by a person"); // never "drawing null"
  assert.equal(sourceText(L({ source: "system", sheet: null })), "from a source system");
  assert.equal(sourceText(L({ source: null })), "source not recorded");
  const h = placeHtml({ rev: "A", here: { tag: "HLP-B", structure: "20UMC01 · pump house (rev A)", source: "confirmed", sheet: "RB-GA-001", by: "reliability_engineer", at: "2025-01-30" },
    upstream: [L({ tag: "20UBA01", name: "20UBA01 · store", via: "RB-L-311" })], downstream: [L({ tag: "D", name: "D · dose", via: "RB-L-501", kind: "injection", source: null })], coupled: [L({ tag: "HLP-A", assetId: "AST-80576", kind: "contains", source: "found" })] }, esc);
  for (const x of ["Where it sits", "From the released plant model, rev A.", "Upstream", "This asset", "Downstream", "Coupled equipment", "via RB-L-311", "via RB-L-501, injected", "source not recorded",
    'class="src-confirmed"', 'class="src-found"', 'class="src-none"', 'href="#/asset/AST-80576"', "border colour", "reliability engineer"]) assert.ok(h.includes(x), x);
  const none = placeHtml({ rev: "A", here: L({ tag: "H", structure: "S" }), upstream: [], downstream: [], coupled: [] }, esc);
  for (const x of ["Nothing upstream in the released plant model.", "Nothing downstream in the released plant model.", "No other machine in the same structure."]) assert.ok(none.includes(x), x);
  const hidden = placeHtml({ rev: "A", here: L({ tag: "H", structure: null }), upstream: [], downstream: [], coupled: [] }, esc);
  assert.ok(hidden.includes("<li class=\"src-confirmed\">H<br>") && !hidden.includes("cannot see") && !hidden.includes("· in "), "a hidden structure is not hinted at");
  assert.ok(placeHtml(null, esc).includes("Not placed in the released plant model."));
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), page = app.slice(app.indexOf("  async asset(arg)"), app.indexOf("  async work()"));
  assert.ok(page.includes("placeHtml(m.place, esc)"));
});
test("figureBoxes, readingText and figureListHtml", async () => {
  const { figureBoxes, figureListHtml, readingText } = await import("../web/asset-views.js");
  const S = [{ id: "S1", name: "DE vibration", value: 5.891, unit: "mm/s", alarmHi: 4.5, alarmLo: null }, { id: "S2", name: "Flow", value: null, unit: "l/s", alarmHi: null, alarmLo: null }, { id: "S3", name: "Current", value: 290, unit: "A", alarmHi: 330, alarmLo: null }];
  assert.deepEqual(figureBoxes(S, { S1: "vt602", S2: "fit602" }), [{ part: "vt602", sensorId: "S1", text: "DE vibration 5.89 mm/s ▲ past limit", past: true }, { part: "fit602", sensorId: "S2", text: "Flow: no data", past: false }]);
  assert.equal(readingText(S[2]), "Current 290 A");
  const l = figureListHtml(S, new Set(["S1"]), esc);
  for (const x of ['aria-label="Readings not drawn on the figure"', "Flow: no data", "Current 290 A"]) assert.ok(l.includes(x), x);
  assert.ok(!l.includes("DE vibration")); assert.equal(figureListHtml(S, new Set(["S1", "S2", "S3"]), esc), "");
  assert.ok(figureListHtml(S, new Set(), esc).includes("DE vibration 5.89 mm/s ▲ past limit"), "a listed reading past its limit says so in words");
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), page = app.slice(app.indexOf("  async asset(arg)"), app.indexOf("  async work()"));
  for (const x of ['"anatomy:readings"', '"anatomy:placed"', "figureBoxes(m.sensors, m.figure.sensors)", "figureListHtml(", "state.assetLive"]) assert.ok(page.includes(x), x);
  assert.ok(app.includes('if (name === "asset" && state.assetLive)'));
  // a live update redraws the tiles and the alarm pill from the same sensors as the boxes
  const live = page.slice(page.indexOf("state.assetLive ="), page.indexOf("state.assetLive =") + 1500), draw = page.slice(page.indexOf("const drawTiles"), page.indexOf("// live readings"));
  assert.ok(live.includes("m.sensors = n.sensors;") && live.includes("postReadings(); drawTiles();"));
  // I3: the header (health, alerts, last resolved) and the Telemetry values follow the same readings; the header is written only on change
  for (const x of ["m.health = n.health", "m.alerts = n.alerts", "m.lastResolved = n.lastResolved", "hl !== healthSaid", 'tab === "tel"', "[data-val="]) assert.ok(live.includes(x), x);
  assert.ok(page.includes('data-val="${esc(s.id)}"'));
  // M1: "No sensors." can show; M2: a live tile redraws its spark from the kept values; I6: the assessment box is taken before any await
  assert.ok(page.includes("(m.sensors.map(") && page.includes("sparkVals[x.id] = "));
  for (const x of ['id="sensortiles"', 'id="alarmpill"', "tileHtml(x, sparkVals[x.id] || [], esc)", "m.sensors.some(isAlarm)"]) assert.ok(page.includes(x), x);
  const boxAt = page.indexOf('const box = $("#assess")');
  assert.ok(boxAt > 0 && boxAt < page.indexOf("await mountModel()") && boxAt < page.indexOf('await import("/board-agent.js")'), "the assessment box is taken before any later await");
  const spec = app.slice(app.indexOf("const specCard"), app.indexOf("const specCard") + 700);
  assert.ok(spec.includes('controlPill("approves", esc)'), "D1: the spec-change card says who decides");
  assert.ok(draw.includes("#sensortiles") && draw.includes("#alarmpill"));
});

test("assessmentHtml: the notice, the headings, the citations, the opt-in button and who wrote it", async () => {
  const { assessmentHtml, REWORD_NOTICE } = await import("../web/asset-views.js");
  const r = { notice: "N.", sections: [{ heading: "Health", lines: ["Health 63, fair (derived from the records you can see)."], cites: ["S1"] }], citations: [{ id: "S1", label: "DE vibration" }], text: null, model: false, canReword: false };
  const plain = assessmentHtml(r, esc);
  for (const x of ["Initial assessment", "N.", "<h3>Health</h3>", "from the records, not Claude", "DE vibration (S1)"]) assert.ok(plain.includes(x), x);
  assert.ok(!plain.includes("Reword with Claude") && !plain.includes("POPIA"));
  // the button and the s72 notice come together, and only when the model path is there
  const offer = assessmentHtml({ ...r, canReword: true }, esc);
  for (const x of ["Reword with Claude", "outside South Africa (POPIA s72)", "<h3>Health</h3>"]) assert.ok(offer.includes(x), x);
  assert.ok(REWORD_NOTICE.includes("outside South Africa (POPIA s72)"));
  const m = assessmentHtml({ ...r, text: "Line one.\nLine two.", model: true, canReword: true }, esc);
  for (const x of ["Line one.", "Line two.", "written by Claude from the records cited", "outside South Africa (POPIA s72)", "DE vibration (S1)"]) assert.ok(m.includes(x), x);
  assert.ok(!m.includes("Reword with Claude") && !m.includes("<h3>"));
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), page = app.slice(app.indexOf("  async asset(arg)"), app.indexOf("  async work()"));
  for (const x of ['id="assess"', "/assessment`", "assessmentHtml(", "box.isConnected"]) assert.ok(page.includes(x), x);
  // the open call is a plain GET; only the click is a POST, and no URL carries a reword flag
  assert.ok(!page.includes("?reword") && page.includes("api(aUrl)") && page.includes('api(aUrl, { method: "POST", body: {} })'));
});

test("the stylesheet: the Not-drawn list sits under the figure, and the assessment and side panel wrap instead of clipping", () => {
  const css = fs.readFileSync(new URL("../web/styles.css", import.meta.url), "utf8"), rule = (sel) => css.split("\n").find((l) => l.startsWith(sel)) || "";
  assert.ok(/flex-direction: column/.test(rule(".stage3d.fig {")));
  assert.ok(/position: static/.test(rule(".stage3d.fig .figure")) && /flex: 1/.test(rule(".stage3d.fig .figure")) && /min-height: 0/.test(rule(".stage3d.fig .figure")));
  assert.ok(/position: static/.test(rule(".stage3d .figreads {")) && /max-width: none/.test(rule(".stage3d .figreads {")));
  assert.ok(/overflow-wrap: anywhere/.test(rule(".assess {")) && /min-width: 0/.test(rule(".assess {")));
  assert.ok(!/overflow-x: hidden/.test(rule(".side {")), "overflow is fixed at its cause, never clipped silently");
  assert.ok(/overflow-wrap: anywhere/.test(rule(".side .panel")));
  // .meta a is nowrap (an id link wraps at its separators); the assessment's record links must wrap, and come after that rule
  assert.ok(/\.assess \.meta a \{[^}]*white-space: normal[^}]*overflow-wrap: anywhere/.test(css) && css.indexOf(".assess .meta a") > css.indexOf(".meta a { white-space: nowrap; }"));
  assert.ok(!/(^|\n)\.ctl[ {-]/.test(css), "the pill class no longer collides with the 3D control bar");
});
