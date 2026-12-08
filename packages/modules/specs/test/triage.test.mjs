// Spec Triage's logic over a stub context: its sources and site facts come from the registered profile, not the module.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "@novatek/core";
import specs from "../index.mjs";

const PROFILE = {
  mailbox: "ops@site.example", mailOf: (p) => `${p.name.toLowerCase().split(/\s+/).join(".")}@site.example`,
  sheet: { range: "Rates!A1:C9", measure: "delivery" },
  measures: { delivery: { exact: ["delivery"], synonyms: ["run"], units: ["L/h", "mL/min"] } }, units: { "L/h": ["L/h", 1], "mL/min": ["L/h", 0.06] }
};
register("profile", "specs", PROFILE, "test");
register("site", "managerRole", "site_lead", "test");

const logic = specs.agents.find((a) => a.spec.name === "Spec Triage").logic;
const OBJECTS = [
  { id: "P-1", type: "Person", name: "Mia Boss", role: "site_lead" }, { id: "P-2", type: "Person", name: "Ann Tech", role: "technician" },
  { id: "A-1", type: "Asset", positionTag: "X-1", name: "Feed pump 1" },
  { id: "SPC-X-1-delivery", type: "Spec", assetId: "A-1", key: "delivery", lo: 114, hi: 126, target: 120, unit: "L/h", version: 1, confirmedAt: "2026-01-01T00:00:00Z" }
];
const SHEET = [["Pump", "Delivery L/h", "Updated"], ["X-1", "150", "2026-06-10"]];

// one mail line and one sheet row; acts are recorded, not applied
function triage(from) {
  const mail = { id: "MAIL-1", subject: "Rate", from: { emailAddress: { address: from } }, receivedDateTime: "2026-10-13T16:40:00Z", body: { content: "Please run X-1 at 135 L/h ±5%" } };
  const acts = [];
  const connectors = {
    "m365.mail": { list: (box) => (box === PROFILE.mailbox ? [mail] : []) },
    "m365.files": { list: () => [] },
    "google.sheets": { values: (range) => ({ values: range === PROFILE.sheet.range ? SHEET : [] }) }
  };
  logic({ scope: {}, now: "2026-10-14T00:00:00Z", list: (type, f = () => true) => OBJECTS.filter((o) => o.type === type && f(o)), get: (id) => OBJECTS.find((o) => o.id === id) || null,
    connector: (kind) => connectors[kind], attachment: () => null, sensorsFor: () => [], think: () => {}, act: (action, params) => acts.push({ action, params }) });
  return acts;
}

test("two candidates; the higher-authority sheet value, newer than the confirmed spec, is proposed", () => {
  const acts = triage("ann.tech@site.example");
  assert.deepEqual(acts.map((a) => a.action), ["record_spec_candidates", "update_spec"]);
  assert.deepEqual(acts[0].params.candidates.map((c) => [c.source.kind, c.authority, c.target]), [["m365.mail", "report", 135], ["google.sheets", "spreadsheet", 150]]);
  const p = acts[1].params;
  assert.deepEqual([p.specId, p.lo, p.hi, p.target, p.sourceValue], ["SPC-X-1-delivery", 142.5, 157.5, 150, 150]);
  assert.deepEqual(p.passedOver.map((x) => x.reason), ["lower authority"]);
});

test("the site manager's own mail wins over the sheet", () => {
  const acts = triage("mia.boss@site.example");
  assert.equal(acts[0].params.candidates[0].authority, "manager");
  const p = acts.find((a) => a.action === "update_spec").params;
  assert.deepEqual([p.lo, p.hi, p.target, p.sourceId], [128.25, 141.75, 135, "MAIL-1"]);
  assert.match(p.why, /site manager's newest instruction/);
});
