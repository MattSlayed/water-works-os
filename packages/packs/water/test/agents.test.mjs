// The water agents come with the pack: loading the pack alone registers exactly its three.
import { test } from "node:test";
import assert from "node:assert/strict";
import water from "@novatek/pack-water";
import { loadExtensions } from "@novatek/core/host.mjs";
import { AGENT_SPECS, AGENT_LOGIC } from "@novatek/core/registry.mjs";

test("water agents are registered by the pack alone", () => {
  loadExtensions([water]);
  for (const n of ["Process Watch", "Shift Cover", "Drop Pack"]) assert.ok(AGENT_SPECS.some((s) => s.name === n) && AGENT_LOGIC.has(n), n);
  assert.equal(AGENT_SPECS.length, 3);
});
