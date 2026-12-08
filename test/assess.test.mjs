// Assessments on a board (Industrial Canvas §6.10, plan Task 2b.5): each kind is an existing function, run at the
// board's level, and lands as a server-made card.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { assess } from "../src/assess.mjs";
import { readHistory } from "../src/history.mjs";
import { failureRisk, anomaly, bandCheck, breakthroughRisk, consequence, storageHours } from "../src/functions.mjs";

let srv, base, sys;
before(async () => {
  sys = createSystem({ seed: 7 });
  srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

const call = async (path, { as = "P-001", method = "GET", body } = {}) => {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(as ? { "x-acting-user": as } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};
const post = (p, body, as = "P-001") => call(p, { method: "POST", body, as });

const tech = { id: "P-028", kind: "person", clearance: "technician" };
const deps = (actor) => ({ view: sys.ont.view(actor), tel: sys.tel, read: (id, w) => readHistory({ tel: sys.tel, ont: sys.ont }, id, w), runtime: sys.runtime, actor });
const vals = async (id, w) => (await readHistory({ tel: sys.tel, ont: sys.ont }, id, w)).values;
const pick = (inputs) => inputs.map((i) => [i.id, i.window, i.source]);

test("failure_risk is failureRisk over the asset's vibration and temperature", async () => {
  const r = await assess("failure_risk", deps(tech), "AST-85704");
  assert.deepEqual(r.numbers, failureRisk({ vib: await vals("SEN-HLP-B-vib_de", "7d"), temp: await vals("SEN-HLP-B-temp_de", "7d") }));
  assert.deepEqual(pick(r.inputs), [["SEN-HLP-B-vib_de", "7d", "wateros"], ["SEN-HLP-B-temp_de", "7d", "wateros"]]);
  assert.deepEqual(r.evidence, { tags: ["HLP-B"], sensors: ["SEN-HLP-B-vib_de", "SEN-HLP-B-temp_de"] });
  assert.match(r.verdict, /^Failure risk \d+%/);
  const w = await assess("failure_risk", deps(tech), "AST-85704", "24h");
  assert.deepEqual(w.numbers, failureRisk({ vib: await vals("SEN-HLP-B-vib_de", "24h"), temp: await vals("SEN-HLP-B-temp_de", "24h") }));
});
test("anomaly is anomaly over one sensor's window", async () => {
  const r = await assess("anomaly", deps(tech), "SEN-HLP-B-vib_de", "4h");
  assert.deepEqual(r.numbers, anomaly(await vals("SEN-HLP-B-vib_de", "4h")));
  assert.deepEqual(pick(r.inputs), [["SEN-HLP-B-vib_de", "4h", "wateros"]]);
  assert.deepEqual(r.evidence, { tags: ["HLP-B"], sensors: ["SEN-HLP-B-vib_de"] });
});
test("breakthrough_risk is breakthroughRisk over a filter's turbidity and head loss", async () => {
  const r = await assess("breakthrough_risk", deps(tech), "AST-FLT-F01");
  assert.deepEqual(r.numbers, breakthroughRisk({ turbidity: await vals("SEN-F01-turb", "4h"), headloss: await vals("SEN-F01-headloss", "4h") }));
  assert.deepEqual(pick(r.inputs), [["SEN-F01-turb", "4h", "wateros"], ["SEN-F01-headloss", "4h", "wateros"]]);
  await assert.rejects(assess("breakthrough_risk", deps(tech), "AST-85704"), /is not a filter/);
});
test("consequence is consequence from redundancy, storage hours and compliance, as Maintenance Triage counts them", async () => {
  const r = await assess("consequence", deps(tech), "AST-85704"), { tel } = sys;
  const stored = ["AST-RES-1", "AST-RES-2"].reduce((s, id) => s + (tel.latest(sys.ont.get(id).levelSensor).value / 100) * sys.ont.get(id).capacityMl, 0);
  const hours = storageHours({ levelPct: 100, capacityMl: stored, demandMlPerH: tel.latest("SEN-OUT-flow").value / 24 });
  const redundancy = sys.ont.list("Asset", (a) => a.template === "centrifugal_pump" && a.id !== "AST-85704" && sys.ont.get(a.positionId)?.stage === "pumping" && a.state === "standby").length;
  assert.deepEqual(r.numbers, { ...consequence({ redundancy, storageHours: hours, compliance: true }), storageHours: hours, redundancy });
  assert.deepEqual(pick(r.inputs).map(([id, w]) => [id, w]), [["SEN-RES-1-level", "latest"], ["SEN-RES-2-level", "latest"], ["SEN-OUT-flow", "latest"]]);
});
test("band_check names each spec it has no reading for, then checks the latest reading with bandCheck", async () => {
  const none = await assess("band_check", deps(tech), "AST-85704");
  assert.equal(none.verdict, "not enough data");
  assert.ok(none.lacking.includes("a reading of Sleeve OD"), none.lacking.join("; "));
  for (const value of [64.99, 64.9]) assert.equal(sys.actions.invoke({ action: "record_reading", params: { targetId: "PRT-HLP-B-09", measure: "Sleeve OD", value, unit: "mm" }, actor: tech }).status, "done");
  const r = await assess("band_check", deps(tech), "AST-85704");
  const sleeve = r.numbers.checks.find((c) => c.measure === "Sleeve OD");
  assert.deepEqual({ inBand: sleeve.inBand, side: sleeve.side, by: sleeve.by, finding: sleeve.finding }, bandCheck({ band: { lo: 64.97, hi: 65, measure: "Sleeve OD", unit: "mm" } }, 64.9));
  assert.equal(r.numbers.outside, 1);
  assert.ok(r.lacking.includes("a reading of DE bore diameter"));
});
test("missing inputs give not enough data with what was lacking, never a guess", async () => {
  const r = await assess("failure_risk", deps(tech), "AST-FLT-F01");
  assert.deepEqual([r.verdict, r.numbers], ["not enough data", {}]);
  assert.match(r.lacking.join(" "), /vibration/);
  const c = await assess("consequence", deps({ id: "P-005", kind: "person", clearance: "operator" }), "AST-74253");
  assert.ok(c.verdict === "not enough data" || Number.isFinite(c.numbers.score));
});

test("POST /api/boards/:id/assess lands a server-made card with inputs, source, who and when", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const r = await post(`/api/boards/${b.id}/assess`, { kind: "failure_risk", subjectId: "AST-85704", window: "24h" }, "P-001");
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const card = r.json.cards.at(-1), res = card.opts.result;
  assert.equal(r.json.cardId, card.id, "the reply names the card it made");
  assert.deepEqual([card.kind, card.ref.ids, res.kind, res.subjectId, res.by, res.at], ["assessment", ["AST-85704"], "failure_risk", "AST-85704", "P-001", sys.tel.now()]);
  assert.deepEqual(res.numbers, failureRisk({ vib: await vals("SEN-HLP-B-vib_de", "24h"), temp: await vals("SEN-HLP-B-temp_de", "24h") }));
  assert.deepEqual(pick(res.inputs)[0], ["SEN-HLP-B-vib_de", "24h", "wateros"]);
  assert.equal((await post(`/api/boards/${b.id}/assess`, { kind: "magic", subjectId: "AST-85704" }, "P-001")).status, 400);
  assert.equal((await post(`/api/boards/${b.id}/assess`, { kind: "anomaly", subjectId: "SEN-HLP-B-vib_de", window: "1y" }, "P-001")).status, 400);
});
test("an RCA leaves a Draft at the board's level and the card holds its id", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const r = await post(`/api/boards/${b.id}/assess`, { kind: "rca", subjectId: "AST-85704" }, "P-001");
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const res = r.json.cards.at(-1).opts.result, d = sys.ont.get(res.draftId);
  assert.deepEqual([d.type, d.kind, d.minClearance], ["Draft", "rca", "technician"]);
  assert.equal((await call(`/api/rca/${d.id}`, { as: "P-028" })).status, 200);
  assert.equal(res.numbers.causes, d.data.causes.length);
  assert.ok(res.evidence.tags.includes("HLP-B") && res.evidence.sensors.includes(d.data.symptom.sensorId));
});
test("an RCA with the Root Cause module absent gives a plain reason instead of throwing", async () => {
  const r = await assess("rca", { ...deps(tech), runtime: { spec: () => null, run: () => { throw new Error("unknown agent Root Cause"); } } }, "AST-85704");
  assert.deepEqual([r.kind, r.verdict, r.lacking], ["rca", "not enough data", ["the root-cause module is not loaded"]]);
});
test("a manager on a technician board gets a result built only from technician-visible inputs", async () => {
  // a supervisor-only work order on HLP-B and a supervisor-only standby peer: a manager running uncapped would cite them
  sys.ont.upsert({ id: "WO-ZZSUP", type: "WorkOrder", assetId: "AST-85704", minClearance: "supervisor", title: "ZZSECRET seal work", state: "closed", kind: "CM" });
  sys.ont.upsert({ id: "AST-ZZHID", type: "Asset", minClearance: "supervisor", template: "centrifugal_pump", positionId: "POS-HLP-A", positionTag: "ZZHID", state: "standby", zoneId: "Z07" });
  const mgr = { id: "P-001", kind: "person", clearance: "manager" };
  const up = await assess("rca", deps(mgr), "AST-85704"), raw = JSON.stringify([up, sys.ont.get(up.draftId), await assess("consequence", deps(mgr), "AST-85704")]);
  assert.ok(raw.includes("ZZHID") && raw.includes("WO-ZZSUP"), "uncapped, the fixtures are cited");
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  assert.equal(b.minClearance, "technician");
  for (const [kind, subjectId] of [["rca", "AST-85704"], ["consequence", "AST-85704"], ["failure_risk", "AST-85704"], ["band_check", "AST-85704"], ["anomaly", "SEN-HLP-B-vib_de"], ["breakthrough_risk", "AST-FLT-F01"]]) {
    const r = await post(`/api/boards/${b.id}/assess`, { kind, subjectId }, "P-001");
    assert.equal(r.status, 200, `${kind}: ${JSON.stringify(r.json)}`);
    const res = r.json.cards.at(-1).opts.result, text = JSON.stringify(res) + JSON.stringify(res.draftId ? sys.ont.get(res.draftId) : null);
    assert.ok(!/ZZ|CHL-A|AST-50676|Z06/.test(text), `${kind} names something above technician: ${text.slice(0, 300)}`);
  }
  assert.equal((await post(`/api/boards/${b.id}/assess`, { kind: "consequence", subjectId: "AST-50676" }, "P-001")).status, 404, "a subject above the board is no object");
});
test("a closed board is 409; a hidden board is 404; a client can't forge an assessment card", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  await post(`/api/boards/${b.id}/close`, { conclusion: "Done" }, "P-028");
  const drafts = sys.ont.list("Draft").length;
  assert.equal((await post(`/api/boards/${b.id}/assess`, { kind: "rca", subjectId: "AST-85704" }, "P-028")).status, 409);
  assert.equal(sys.ont.list("Draft").length, drafts, "a refused RCA leaves no Draft");
  const s = (await post("/api/boards", { originId: "AST-50676" }, "P-008")).json;
  assert.equal((await post(`/api/boards/${s.id}/assess`, { kind: "consequence", subjectId: "AST-50676" }, "P-028")).status, 404);
  const t = (await post("/api/boards", {}, "P-028")).json, forged = { kind: "assessment", ref: { ids: ["AST-85704"] }, opts: { result: { verdict: "fine" } } };
  assert.equal((await post(`/api/boards/${t.id}/ops`, { op: "add_card", card: forged, version: 1 }, "P-028")).status, 400);
  assert.equal((await post("/api/actions/update_board", { params: { boardId: t.id, version: 1, op: { op: "add_card", card: forged }, serverMade: true } }, "P-028")).status, 400);
});
test("SSE and audit: the assess's decision is levelled with the board and keeps no result", async () => {
  const s = (await post("/api/boards", { originId: "AST-85704" }, "P-001")).json;
  await post(`/api/boards/${s.id}/ops`, { op: "set_level", level: "manager", version: 1 }, "P-001");
  const ctl = new AbortController(), res = await fetch(`${base}/api/events?as=P-008`, { signal: ctl.signal });
  const reader = res.body.getReader(), dec = new TextDecoder();
  let text = "";
  const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); } } catch {} })();
  await new Promise((r) => setTimeout(r, 50));
  const r = await post(`/api/boards/${s.id}/assess`, { kind: "consequence", subjectId: "AST-85704" }, "P-001");
  await new Promise((r) => setTimeout(r, 100));
  ctl.abort();
  await pump;
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(!text.includes(s.id) && !text.includes("Consequence"), "a supervisor hears nothing of a manager board's assessment");
  const d = sys.ont.list("Decision", (x) => x.action === "update_board" && x.params.boardId === s.id && x.params.op === "add_card").at(-1);
  assert.deepEqual([d.params, d.minClearance], [{ boardId: s.id, originId: null, op: "add_card", id: r.json.cards.at(-1).id }, "manager"]);
  const verdict = r.json.cards.at(-1).opts.result.verdict;
  assert.ok(!JSON.stringify(sys.audit.all()).includes(verdict), "the audit chain keeps no result");
  assert.ok(JSON.stringify((await call("/api/audit", { as: "P-001" })).json.entries).includes(s.id));
  assert.ok(!JSON.stringify((await call("/api/audit", { as: "P-008" })).json.entries).includes(s.id));
});
test("a Historian series that drops repeated values gives the horizon of the full series", async () => {
  // vibration rising 2.0 -> 3.0 mm/s over a day, logged every minute at 0.05 resolution; a Historian keeps only changes
  // the rate comes from the kept points' own first and last timestamps (minute i of the window)
  const t0 = Date.parse("2026-10-13T06:00:00.000Z"), iso = (i) => new Date(t0 + i * 60000).toISOString();
  const kept = (v) => v.map((x, i) => [x, i]).filter(([x], i) => i === 0 || x !== v[i - 1]);
  const full = Array.from({ length: 1441 }, (_, i) => Math.round((2 + i / 1440) * 20) / 20), thin = kept(full);
  const at = (pts) => ({ ...deps(tech), read: async (id, window) => ({ source: "historian", from: iso(0), to: iso(1440), first: iso(pts[0][1]), last: iso(pts.at(-1)[1]), values: /vib/.test(id) ? pts.map(([x]) => x) : [], window }) });
  const a = await assess("failure_risk", at(full.map((x, i) => [x, i])), "AST-85704", "24h"), b = await assess("failure_risk", at(thin), "AST-85704", "24h");
  assert.ok(a.numbers.horizonDays > 3, JSON.stringify(a.numbers));
  assert.ok(Math.abs(a.numbers.horizonDays - b.numbers.horizonDays) <= 0.15, `${a.numbers.horizonDays} vs ${b.numbers.horizonDays}`);
  const turb = Array.from({ length: 241 }, (_, i) => Math.round((0.2 + i / 480) * 100) / 100);
  const tt = (pts) => ({ ...deps(tech), read: async (id) => ({ source: "historian", from: iso(0), to: iso(240), first: iso(pts[0][1]), last: iso(pts.at(-1)[1]), values: /turb/.test(id) ? pts.map(([x]) => x) : [] }) });
  const c = await assess("breakthrough_risk", tt(turb.map((x, i) => [x, i])), "AST-FLT-F01"), d = await assess("breakthrough_risk", tt(kept(turb)), "AST-FLT-F01");
  assert.ok(Math.abs(c.numbers.hoursToLimit - d.numbers.hoursToLimit) <= 0.15, `${c.numbers.hoursToLimit} vs ${d.numbers.hoursToLimit}`);
});
