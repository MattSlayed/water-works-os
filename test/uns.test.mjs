import { test } from "node:test";
import assert from "node:assert/strict";
import { createOntology } from "@novatek/core/ontology.mjs";
import { generateWorks } from "@novatek/pack-water/generate.mjs";
import { unsTopic, unsTopics } from "@novatek/core/uns.mjs";

const ont = createOntology(generateWorks(7));

test("every sensor has one ISA-95 topic: site/area/unit/tag, unique and MQTT-safe", () => {
  const topics = unsTopics(ont), all = Object.values(topics);
  assert.equal(all.length, ont.list("Sensor").length);
  assert.equal(new Set(all).size, all.length, "two sensors share a topic");
  for (const t of all) assert.match(t, /^Riverbend\/Z\d{2}\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/);
  assert.equal(topics["SEN-RWP-A-vib_de"], "Riverbend/Z01/RWP-A/VT-101"); // on an asset: its position tag
  assert.equal(topics["SEN-PS1-flow"], "Riverbend/Z14/RS-PS1/FIT-805"); // at a remote pump station
  assert.equal(topics["SEN-PS2-state"], "Riverbend/Z14/RS-PS2/YS-802"); // in PS-2's MCC room (zone Z15), still under PS-2
  const areasOf = {};
  for (const t of all) { const [, area, unit] = t.split("/"); (areasOf[unit] ||= new Set()).add(area); }
  for (const [unit, areas] of Object.entries(areasOf)) assert.equal(areas.size, 1, `${unit} is in ${[...areas]}`);
});

test("a sensor that cannot be placed fails loudly instead of getting a half topic", () => {
  assert.throws(() => unsTopic(ont, { id: "SEN-X", type: "Sensor", zoneId: "Z01", tag: "XT-1" }), /SEN-X: no valid UNS path/);
  assert.throws(() => unsTopic(ont, { id: "SEN-Y", type: "Sensor", zoneId: "Z01", processUnitId: "PU-intake", tag: "XT #1" }), /SEN-Y/);
});
