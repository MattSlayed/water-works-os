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
  assert.ok(plant.includes('import { cardLines } from "./asset-views.js"') && plant.includes("cardLines(e.item).join(\"\\n\")"));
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
    "highlight(m.faultParts.map((f) => f.partId), { fault: true })", "healthHtml(m.health, esc)", 'data-tab="tel"']) assert.ok(page.includes(x), x);
  const twin = fs.readFileSync("web/twin.js", "utf8");
  assert.ok(twin.includes("FAULT = 0xf87171") && twin.includes("highlight(ids, { fault } = {})"));
});
