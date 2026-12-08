import { test } from "node:test";
import assert from "node:assert/strict";
import { createOntology } from "@novatek/core/ontology.mjs";
import { unnamer } from "@novatek/core/kg/privacy.mjs";

const ont = createOntology({ objects: [{ id: "P-012", type: "Person", name: "Thabo Nkosi", clearance: "technician" }], links: [] });
test("a listed unit keeps a reading", () => assert.equal(unnamer(ont)("P 12 bar"), "P 12 bar"));
test("a unit no extension registered reads as a person id", () => assert.equal(unnamer(ont)("P 12 ntu"), "[withheld] ntu"));
