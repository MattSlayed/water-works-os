// The harness with the core alone: constraints come from the registry, read when a spec is built, not at import.
import { test } from "node:test";
import assert from "node:assert/strict";
import { HARD_CONSTRAINTS, specFromManifest, expectedEffect } from "../harness.mjs";
import { loadExtensions } from "../host.mjs";

test("core alone knows only the neutral constraints", () => assert.deepEqual(HARD_CONSTRAINTS.map((c) => c.id), ["no-control-write", "permit-holder", "money-propose", "human-only-releases"]));
test("a constraint registered after import reaches new specs", () => {
  loadExtensions([{ id: "t", hardConstraints: [{ id: "t-cap", text: "It tests." }] }]);
  assert.ok(specFromManifest({ name: "X", version: "1", tools: [], autonomy: {} }).constraints.includes("t-cap"));
});
test("an action with no effect text gets the generic one", () => assert.equal(expectedEffect("x_y"), "Applies x y with the parameters shown."));
