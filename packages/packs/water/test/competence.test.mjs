// The pack's competence rules reach the core's gate: its hazard map and, through the jobCompetence hook, its trade rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import base from "@novatek/core/base-ops/index.mjs";
import water from "@novatek/pack-water";
import { loadExtensions } from "@novatek/core/host.mjs";
import { qualifies } from "@novatek/core/base-ops/functions.mjs";

loadExtensions([base, water]);

test("chlorine needs gas safety once the water pack is loaded", () => {
  const q = qualifies({ id: "U-1" }, [], { asset: { id: "A-1", template: "raw_sampling" }, zone: { hazard: "chlorine" }, wo: { priority: "P3" } }, "2026-10-01");
  assert.equal(q.ok, false); assert.equal(q.need.type, "gas-safety:chlorine");
});
test("the pack's trade rule applies", () => {
  assert.deepEqual(qualifies({ id: "U-1" }, [], { asset: { template: "centrifugal_pump" }, zone: null, wo: { priority: "P1" } }, "2026-10-01").need, { type: "trade:millwright", level: 3 });
  assert.deepEqual(qualifies({ id: "U-1" }, [], { asset: { template: "unknown" }, zone: null, wo: { priority: "P2" } }, "2026-10-01").need, { type: "trade:fitter", level: 2 });
});
