import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import water from "../index.mjs";
import { generateWorks } from "../generate.mjs";
import { createOntology } from "@novatek/core/ontology.mjs";
import { parseNodeMap } from "@novatek/core/opcua/config.mjs";

test("the Riverbend node map parses cleanly against the seeded plant", () => {
  const text = readFileSync(new URL("riverbend/opcua-map.csv", water.dataDir), "utf8");
  const { rows, rejected } = parseNodeMap(text, createOntology(generateWorks(7)));
  assert.deepEqual(rejected, []);
  assert.equal(rows.length, text.trim().split(/\r?\n/).length - 1);
  assert.ok(rows.some((r) => r.sensorId === "SEN-HLP-B-vib_de"));
});
