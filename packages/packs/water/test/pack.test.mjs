// The Water pack's manifest, its telemetry model, actions and functions, and one pack per instance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import water from "@novatek/pack-water";
import base from "@novatek/core/base-ops/index.mjs";
import { loadExtensions } from "@novatek/core/host.mjs";
import { ACTIONS, FUNCTIONS } from "@novatek/core/registry.mjs";
import { createSystem } from "../../../../src/system.mjs";

// sha256 of each Sensor's full 14-day series, captured on the commit before the telemetry model moved
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/series-7.json", import.meta.url), "utf8"));
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

test("the pack manifest declares what it provides and is marked synthetic", () => {
  assert.equal(water.synthetic, true); assert.equal(water.id, "water");
  for (const k of ["processGraph", "layout", "region", "designBasis"]) assert.ok(water.provides.includes(k));
});

test("telemetry from the core plus the water model matches the pre-move series", () => {
  const sys = createSystem({ seed: 7 });
  assert.ok(Object.keys(FIXTURE).length > 100);
  for (const [id, h] of Object.entries(FIXTURE)) assert.equal(sha(sys.tel.series(id, sys.tel.start, sys.tel.end).map((p) => p.v)), h, id);
});

test("water actions and functions come from the pack", () => {
  loadExtensions([base, water]);
  for (const id of ["request_setpoint_change", "propose_dose_change", "start_sampling_round", "submit_compliance_pack"]) assert.ok(ACTIONS[id], id);
  assert.equal(typeof FUNCTIONS.breakthroughRisk, "function");
  for (const id of ["request_setpoint_change", "propose_dose_change", "start_sampling_round", "submit_compliance_pack"]) assert.ok(water.actions[id], id);
  assert.equal(water.functions.breakthroughRisk, FUNCTIONS.breakthroughRisk);
});

test("the executive overview's demo data is synthetic, covers the year and names no person", () => {
  const x = water.profiles["command-centre"];
  assert.equal(x.synthetic, true); assert.match(x.label, /synthetic/i);
  assert.equal(x.output.budgetPerDay.length, 12); assert.equal(x.output.budgetPerDay[9], 105);
  for (const m of ["01", "02", "03", "04", "05", "06", "07", "08", "09"]) { assert.ok(x.output.actualMl[`2026-${m}`] > 0, m); assert.ok(x.energy.monthlyMwh[`2026-${m}`] > 0, m); }
  assert.ok(x.safety.incidents.length && x.safety.incidents.every((i) => ["lost time", "recordable", "first aid"].includes(i.kind)));
  assert.doesNotMatch(JSON.stringify(x.safety.incidents), /P-\d{3}/);
});

test("one pack per instance", () => {
  assert.throws(() => createSystem({ pack: { id: "mining" } }), /one pack per instance/);
  assert.equal(createSystem({ seed: 7 }).pack.id, "water");
});
