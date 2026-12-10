// The initial assessment on the asset page (src/asset-assessment.mjs, GET /api/assets/:id/assessment): deterministic text from
// the records the viewer can see; Claude may reword it only with a key and spend left. No test reaches a real model.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { ASSESS_NOTICE, ASSESS_SYSTEM, trendOf, assessmentOf, phraseAssessment } from "../src/asset-assessment.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const boot = async (opts) => {
  const sys = createSystem({ seed: 7 });
  const srv = createServer(sys, opts);
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const get = async (path, as = "P-001") => {
    const res = await fetch(base + path, { headers: as ? { "x-acting-user": as } : {} });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const post = async (path, as = "P-001", ct = "application/json") => {
    const res = await fetch(base + path, { method: "POST", headers: { ...(as ? { "x-acting-user": as } : {}), ...(ct ? { "content-type": ct } : {}) }, body: "{}" });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  return { sys, get, post, close: () => srv.close() };
};
let shared;
before(async () => { shared = await boot(); });
after(() => shared.close());
const get = (path, as) => shared.get(path, as);

const SEED = [
  { heading: "Health", lines: ["Health 63, fair (derived from the records you can see).", "DE vibration is past its alarm limit: 25 points.", "Deductions count 1.5 times on a criticality A asset."], cites: ["SEN-HLP-B-vib_de"] },
  { heading: "Readings", lines: ["Worst reading: DE vibration 5.89 mm/s, past its alarm limit of 4.50 mm/s.", "Up 1.48 mm/s over the last 24 h."], cites: ["SEN-HLP-B-vib_de"] },
  { heading: "Alerts and findings", lines: ["No open alert or finding."], cites: [] },
  { heading: "Planned work", lines: ["Next: WO-26043, HLP-B: 6-monthly inspection and overhaul, due in 6 days (2026-10-20)."], cites: ["WO-26043"] },
  { heading: "Time to limit", lines: ["DE bearing temperature: about 142 h to its 85.0 °C limit. An estimate from a straight line over the last 24 h."], cites: ["SEN-HLP-B-temp_de"] }];

test("the seed's HLP-B: five headings from its records, cited", async () => {
  const r = (await get("/api/assets/AST-85704/assessment")).json;
  assert.equal(r.notice, ASSESS_NOTICE); assert.equal(r.model, false); assert.equal(r.text, null); assert.equal(r.canReword, false);
  assert.deepEqual(r.sections, SEED);
  assert.deepEqual(r.citations, [{ id: "SEN-HLP-B-vib_de", label: "DE vibration" }, { id: "WO-26043", label: "HLP-B: 6-monthly inspection and overhaul" }, { id: "SEN-HLP-B-temp_de", label: "DE bearing temperature" }]);
  assert.deepEqual((await get("/api/assets/AST-85704/assessment", "P-028")).json.sections, r.sections);
  const gen = (await get(`/api/assets/${shared.sys.ont.list("Asset", (a) => a.positionTag === "GEN-1")[0].id}/assessment`)).json.sections.map((s) => s.lines[0]);
  assert.deepEqual(gen, ["Health: no data.", "No reading with an alarm limit to compare.", "No open alert or finding.", "No planned job booked.", "No reading is trending toward its limit within a week."]);
  assert.equal((await get("/api/assets/NOPE/assessment")).status, 404);
  assert.equal((await get("/api/assets/AST-85704/assessment", null)).status, 401);
});

test("a manager-only alert reaches the manager's assessment and no one else's", async () => {
  const t = await boot();
  try {
    t.sys.ont.upsert({ id: "ALT-T1", type: "Alert", assetId: "AST-85704", targetId: "AST-85704", zoneId: "Z07", minClearance: "manager",
      audience: null, title: "Manager-only alert", severity: "critical", evidence: [], score: null, state: "active", at: t.sys.tel.now() });
    const mgr = (await t.get("/api/assets/AST-85704/assessment", "P-001")).json.sections;
    assert.equal(mgr[0].lines[0], "Health 3, poor (derived from the records you can see).");
    assert.deepEqual(mgr[2], { heading: "Alerts and findings", lines: ["Alert (critical): Manager-only alert."], cites: ["ALT-T1"] });
    assert.deepEqual((await t.get("/api/assets/AST-85704/assessment", "P-028")).json.sections, SEED);
  } finally { t.close(); }
});

test("the model path: opt-in only, gated, cached per viewer, usage recorded, and nothing hidden goes to Claude", async () => {
  const calls = [];
  let answer = " Reworded. ";
  const ask = async (x) => { calls.push(x); x.onUsage?.({ input_tokens: 1000, output_tokens: 500 }); return answer; };
  const t = await boot({ ask });
  process.env.WWOS_LLM = "1"; // the on-switch only: the injected ask stands in for the model, so nothing is sent anywhere
  try {
    t.sys.ont.upsert({ id: "ALT-T1", type: "Alert", assetId: "AST-85704", targetId: "AST-85704", zoneId: "Z07", minClearance: "manager",
      audience: null, title: "Manager-only alert", severity: "critical", evidence: [], score: null, state: "active", at: t.sys.tel.now() });
    const url = "/api/assets/AST-85704/assessment";
    // opening the page never calls the model; it only says the model path is there
    const open = (await t.get(url)).json;
    assert.equal(calls.length, 0); assert.equal(open.text, null); assert.equal(open.model, false); assert.equal(open.canReword, true);
    // the click asks once; usage lands on the meter
    // a GET never calls the model, even with the old query: only the click (a POST) does
    assert.equal((await t.get(`${url}?reword=1`)).json.text, null); assert.equal(calls.length, 0);
    assert.equal((await t.post(url, "P-001", "text/plain")).status, 400); assert.equal(calls.length, 0);
    const a = (await t.post(url)).json;
    assert.equal(calls.length, 1); assert.equal(a.text, "Reworded."); assert.equal(a.model, true); assert.deepEqual(a.sections, open.sections);
    assert.equal(calls[0].system, ASSESS_SYSTEM);
    assert.ok(Math.abs(t.sys.spend.month().usd - 0.014) < 1e-9); assert.equal(t.sys.spend.month().usd > 0, true);
    // the same page for the same viewer is a cache hit: no second call, no second charge
    assert.equal((await t.post(url)).json.text, "Reworded."); assert.equal(calls.length, 1); assert.ok(Math.abs(t.sys.spend.month().usd - 0.014) < 1e-9);
    // another viewer has another key, and what is hidden from them is not in what goes to Claude
    assert.equal((await t.post(url, "P-028")).json.text, "Reworded."); assert.equal(calls.length, 2);
    assert.ok(!JSON.stringify(calls[1].context).includes("Manager-only alert"));
    assert.ok(JSON.stringify(calls[0].context).includes("Manager-only alert")); // the positive control: the manager's own context does carry it
    // no answer: the records' own wording, never cached
    answer = null;
    t.sys.ont.upsert({ id: "ALT-T2", type: "Alert", assetId: "AST-85704", targetId: "AST-85704", zoneId: "Z07", minClearance: "manager", audience: null, title: "Second", severity: "low", evidence: [], score: null, state: "active", at: t.sys.tel.now() });
    const none = (await t.post(url)).json;
    assert.equal(calls.length, 3); assert.equal(none.text, null); assert.equal(none.model, false); assert.ok(none.sections.length === 5);
    // past the cap: the button is gone and the click calls nothing
    t.sys.spend.record({ kind: "claude", usd: 1000 });
    const capped = (await t.post(url)).json;
    assert.equal(calls.length, 3); assert.equal(capped.canReword, false); assert.equal(capped.text, null);
  } finally { delete process.env.WWOS_LLM; t.close(); }
});

test("assessmentOf: not rated, a finding, an overdue job, a low limit, no trend", () => {
  const s = (o) => ({ id: "S", name: "Level", unit: "m", value: 3, alarmHi: null, alarmLo: 2, ...o });
  const r = assessmentOf({ asset: { state: "isolated", criticality: "B" }, sensors: [s()], health: null, alerts: [],
    findings: [{ id: "F1", partId: "PT1", text: "Seal weeps", verified: false }, { id: "F2", text: "Old", verified: false, state: "withdrawn" }, { id: "F3", text: "Done", verified: true }],
    partsById: { PT1: { name: "Seal" } }, next: { id: "W1", title: "Overhaul", planned: "2026-10-10", days: -4, overdue: true }, trend: null, limit: null,
    workOrders: [{ id: "W1", state: "open", planned: "2026-10-10" }], today: "2026-10-14" });
  assert.deepEqual(r.sections.map((x) => x.heading), ["Health", "Readings", "Alerts and findings", "Planned work", "Time to limit"]);
  assert.deepEqual(r.sections[0], { heading: "Health", lines: ["Health: not rated (isolated)."], cites: ["W1"] });
  assert.deepEqual(r.sections[1].lines, ["Worst reading: Level 3.00 m, within its low alarm limit of 2.00 m.", "No recent readings to show a trend."]);
  assert.deepEqual(r.sections[2].lines, ["Open finding on Seal: Seal weeps."]);
  assert.equal(r.sections[3].lines[0], "Next: W1, Overhaul, overdue by 4 days (planned 2026-10-10).");
  const t = assessmentOf({ asset: {}, sensors: [], health: null, alerts: [], findings: [{ id: "F1", text: "Cracked.", verified: false }], partsById: {}, next: { id: "W", title: "T", planned: "2026-10-14", days: 0 },
    trend: { delta: 0, word: "steady" }, limit: { sensorId: "S", name: "Temp", unit: "C", limit: 9, side: "high", hours: 0, windowH: 24 } });
  assert.equal(t.sections[2].lines[0], "Open finding on this asset: Cracked.");
  assert.equal(t.sections[3].lines[0], "Next: W, T, due today (2026-10-14).");
  assert.match(t.sections[4].lines[0], /^Temp: under 1 h to its 9\.00 C limit\./);
});

test("trendOf and phraseAssessment", async () => {
  assert.deepEqual(trendOf([{ v: 4.41 }, { v: 5.891 }], { alarmHi: 4.5 }), { delta: 1.481, word: "up" });
  assert.deepEqual(trendOf([{ v: 70 }, { v: 70.5 }], { alarmHi: 85 }), { delta: 0.5, word: "steady" });
  assert.deepEqual(trendOf([{ v: 5 }, { v: 3 }], { alarmLo: 2 }), { delta: -2, word: "down" });
  assert.equal(trendOf([{ v: 1 }], { alarmHi: 2 }), null);
  const seen = [], ask = async (x) => { seen.push(x); return " Phrased. "; };
  assert.equal(await phraseAssessment({ sections: [] }, { ask, context: { a: 1 } }), "Phrased.");
  assert.equal(seen[0].system, ASSESS_SYSTEM); assert.deepEqual(seen[0].context, { a: 1 });
  assert.equal(await phraseAssessment({}, { ask: async () => null, context: {} }), null);
  assert.equal(await phraseAssessment({}, { ask: async () => { throw new Error("x"); }, context: {} }), null);
  const src = fs.readFileSync(new URL("../apps/server/server.mjs", import.meta.url), "utf8");
  for (const x of ["llmEnabled() && sys.spend.allow()", "forClaude(ont, view)", 'kind: "claude"']) assert.ok(src.includes(x), x);
});
