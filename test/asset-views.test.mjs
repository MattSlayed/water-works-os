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
