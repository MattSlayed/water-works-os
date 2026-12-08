import { test } from "node:test";
import assert from "node:assert/strict";
import { createOntology } from "@novatek/core/ontology.mjs";
import { loadExtensions } from "@novatek/core/host.mjs";
import { unnamer } from "@novatek/core/kg/privacy.mjs";
import water from "@novatek/pack-water";

const ont = createOntology({ objects: [{ id: "P-012", type: "Person", name: "Thabo Nkosi", clearance: "technician" }], links: [] });
test("the water pack's units keep its readings", () => {
  loadExtensions([water]);
  assert.equal(unnamer(ont)("P 12 ntu"), "P 12 ntu");
  assert.equal(unnamer(ont)("P 12 ml/d"), "P 12 ml/d");
});
