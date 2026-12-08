// Plan 4 Task 5: the job brief (job brief design §6, §7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { jobBrief, pastJobs } from "../src/brief.mjs";

const SM = { id: "P-001", kind: "person", clearance: "manager", role: "works_manager" };
const P032 = { id: "P-032", kind: "person", clearance: "technician", role: "fitter" };
const triage = (s) => s.runtime.run("Spec Triage", { actingUser: SM, chain: false });
const brief = (s, wo = "WO-26044") => jobBrief(s.ont.view(P032), wo, { now: s.tel.now() });
const EIGHT = [
  "WO-26044 DP-2 losing prime intermittently. Before you start:",
  "Target: delivery at 60% stroke 114–126 L/h (owner spec rev B, confirmed by the works manager). A newer value, 135 L/h, waits for the site manager.",
  "Same model: check delivery by draw-down, never from the DM 400 table (40 Hz drives).",
  "Synthetic Contractor sheets give mL/min: ×0.06 for L/h.",
  // Phase B ruling 6: DP-1's finding is not DP-2's last job, so it is not attached to it (DP-1's note is a sourced watch-out now)
  'Last time: WO-26013 "Planned inspection: Coagulant dosing pump 2" in May, no readings.',
  "Open: ISS-H04, DP-2 suction line has no air-release valve.",
  "Step 2: air collects at the high point of the suction line; bleed it there (KN-H08).",
  "Reply \"brief\" for the full brief, \"start step 1\" to begin."
];

test("J30: the DP-2 brief before confirmation is exactly the spec's eight lines", () => {
  const s = createSystem();
  triage(s);
  assert.deepEqual(brief(s).lines, EIGHT);
});

test("without a pending change the target line has no waiting clause", () => {
  assert.equal(brief(createSystem()).lines[1], "Target: delivery at 60% stroke 114–126 L/h (owner spec rev B, confirmed by the works manager).");
});

test("the brief records the spec versions and corrections it showed", () => {
  const b = brief(createSystem());
  assert.deepEqual(b.specVersions, [{ specId: "SPC-DP-2-delivery", version: 2 }]);
  assert.deepEqual(b.correctionIds, ["COR-H01", "COR-H02"]);
});

// each test file defines its own triage(s) helper, as in Task 4
test("the full brief holds all sections and refs, and caps corrections at three plus a count", () => {
  const s = createSystem();
  for (let i = 1; i <= 3; i++) s.ont.upsert({ id: `COR-T${i}`, type: "Correction", line: `extra ${i}`, text: `extra ${i}`, scope: { template: "dosing_pump" }, wrongValue: null, by: "P-001", at: `2026-01-0${i}T00:00:00Z` });
  const f = brief(s).full;
  assert.deepEqual(f.corrections.map((c) => c.text), ["extra 3", "extra 2", "extra 1", "and 2 more"]);
  assert.ok(f.target[0].refs.includes("SPC-DP-2-delivery"));
  assert.ok(f.open.some((x) => x.refs.includes("ISS-H04")));
  assert.ok(f.watchOuts.some((x) => x.refs.includes("KN-H08")));
  // FND-003 is no longer said in DP-2's last time, so DP-1's note on it is a watch-out, named by its source
  assert.ok(f.watchOuts.some((x) => x.refs.includes("KN-H07") && /^On DP-1, step 2: loss of prime/.test(x.text)));
  assert.ok(f.lastTime[0].refs.includes("WO-26013"));
});

test("after a confirmation the full brief lists what changed since the last job", () => {
  const s = createSystem();
  triage(s);
  const p = s.ont.list("Proposal", (x) => x.action === "update_spec" && x.state === "open")[0];
  s.actions.resolve(p.id, { verdict: "approve", by: SM });
  const b = brief(s);
  assert.ok(b.full.changed.some((x) => x.refs.includes("SPC-DP-2-delivery") && /v3/.test(x.text)));
  assert.match(b.lines[1], /^Target: delivery at 60% stroke 128\.25–141\.75 L\/h \(Coag dosing after the storm, confirmed by the works manager\)/);
});

test("an asset with nothing to say gives an empty brief", () => {
  const s = createSystem(), f01 = s.ont.list("Asset").find((a) => a.positionTag === "F01");
  s.ont.upsert({ id: "WO-T1", type: "WorkOrder", kind: "CM", assetId: f01.id, title: "Check the F01 nozzles", state: "open", assigneeId: "P-032" });
  assert.deepEqual(jobBrief(s.ont.view(P032), "WO-T1", {}).lines, []);
});

test("a technician's brief never holds source text", () => {
  const s = createSystem();
  triage(s);
  const b = brief(s);
  assert.ok(!JSON.stringify(b).includes("Team, run DP-2"));
  assert.ok(!JSON.stringify(b).includes("delivering 125"));
});

test("a work order the viewer cannot see gives no brief", () => {
  const s = createSystem();
  assert.equal(jobBrief(s.ont.view(P032), "WO-NOPE", {}), null);
});

// Phase B ruling 6: a finding folds into "last time" only when it is that job's; here FND-003 is moved onto DP-2's last job
test("walk: a correction's line is a whole sentence on its own; a finding on the last job folds it after the asset tag", () => {
  const s = createSystem();
  assert.equal(s.ont.get("COR-H03").line, "Loss of prime was the suction ball. Check it first.");
  s.ont.upsert({ id: "FND-003", type: "Finding", workOrderId: "WO-26013", assetId: s.ont.list("Asset").find((a) => a.positionTag === "DP-2").id });
  assert.match(brief(s).lines[4], /On DP-2, loss of prime was the suction ball\. Check it first\.$/);
});

// ---- Phase B, task B2: the last job is told truly (rulings 6, 7) ----
const NOMSA = { id: "P-028", kind: "person", clearance: "technician", role: "millwright" };
const hlpB = (s) => jobBrief(s.ont.view(NOMSA), "WO-26043", { now: s.tel.now(), jobs: pastJobs(s.ont, s.ont.view(NOMSA), "AST-85704") });
const lastLine = (b) => b.full.lastTime[0].text;

test("B2: last time is the newest closed job, its readings counted from the person-free summary, no person named", () => {
  const s = createSystem(), b = hlpB(s);
  assert.equal(lastLine(b), 'Last time: WO-26005 "Corrective: High-lift pump B" in July, 3 readings, first time right.');
  assert.ok(b.full.lastTime[0].refs.includes("WO-26005"));
  assert.ok(!b.full.lastTime[0].refs.some((r) => /^EXE-/.test(r)));
});

test("B2: an unlinked finding is attached to no job; a finding on the last job's work order is", () => {
  const s = createSystem();
  assert.doesNotMatch(lastLine(hlpB(s)), /seal faces/i, "FND-002 has no work order: not WO-26005's");
  s.ont.upsert({ id: "FND-002", type: "Finding", workOrderId: "WO-26042" });
  assert.doesNotMatch(lastLine(hlpB(s)), /seal faces/i, "FND-002 is WO-26042's, not the last job's");
  s.ont.upsert({ id: "FND-T", type: "Finding", assetId: "AST-85704", partId: "PRT-HLP-B-13", workOrderId: "WO-26005", verified: true, text: "Wear ring clearance near the top of the band.", at: "2026-07-18" });
  assert.match(lastLine(hlpB(s)), /first time right\. On HLP-B, wear ring clearance near the top of the band\.$/);
});

test("B2: a newer closed job wins over an older one with readings; a synced as-found counts its readings; the title is whole", () => {
  const s = createSystem();
  s.ont.upsert({ id: "WO-T-NEW", type: "WorkOrder", kind: "CM", assetId: "AST-85704", title: "HLP-B: sleeve check: DE side", state: "closed", planned: "2026-09-01", closed: "2026-09-02" });
  assert.equal(lastLine(hlpB(s)), 'Last time: WO-T-NEW "HLP-B: sleeve check: DE side" in September, no readings.');
  s.ont.upsert({ id: "AF-WO-T-NEW", type: "AsFound", workOrderId: "WO-T-NEW", assetId: "AST-85704", at: "2026-09-02T08:00:00Z", readings: [{ key: "sleeve-od", value: 64.95, specId: "SPC-HLP-B-sleeve-od" }] });
  // review 1, M3: as-found readings are what was found, not the job's result: counted and banded, never "first time right"
  assert.equal(lastLine(hlpB(s)), 'Last time: WO-T-NEW "HLP-B: sleeve check: DE side" in September, 1 as-found reading, 1 outside band.');
});

test("review 1, M6: the last job's month carries its year when it is not this year's", () => {
  const s = createSystem(), b = (now) => lastLine(jobBrief(s.ont.view(NOMSA), "WO-26043", { now, jobs: pastJobs(s.ont, s.ont.view(NOMSA), "AST-85704") }));
  assert.match(b("2026-10-14T06:00:00.000Z"), / in July, 3 readings, first time right\.$/);
  assert.match(b("2027-01-10T06:00:00.000Z"), / in July 2026, 3 readings, first time right\.$/);
});

test("B2: watch-outs from a sister asset name it; this asset's own keep 'Step n'", () => {
  const s = createSystem(), w = hlpB(s).full.watchOuts.map((x) => x.text);
  assert.ok(w.includes("On HLP-C, step 8: no spare sleeve in stores. Check stock before you strip the pump (KN-H03)."), w.join("\n"));
  assert.ok(w.some((x) => /^On RWP-A, step 6: rig the lifting beam/.test(x)));
  assert.ok(brief(s).full.watchOuts.some((x) => x.text === "Step 2: air collects at the high point of the suction line; bleed it there (KN-H08)."));
});

test("B2: the Brief tab counts the readings of a job the technician cannot see as an Execution", async () => {
  const { createServer } = await import("@novatek/server/server.mjs");
  const srv = createServer(createSystem());
  await new Promise((r) => srv.listen(0, r));
  try {
    const b = await fetch(`http://127.0.0.1:${srv.address().port}/api/workorders/WO-26043/brief`, { headers: { "x-acting-user": "P-028" } }).then((x) => x.json());
    assert.equal(b.full.lastTime[0].text, 'Last time: WO-26005 "Corrective: High-lift pump B" in July, 3 readings, first time right.');
  } finally { srv.close(); }
});

test("Phase B review: the Target line keeps a measure's acronym (DE bore diameter), lowering only a capitalised word", () => {
  const s = createSystem();
  assert.equal(brief(s, "WO-26043").lines.find((l) => l.startsWith("Target:")), "Target: DE bore diameter 110–110.035 mm (SOP revision C, confirmed by the works manager).");
  assert.match(brief(s).lines[1], /^Target: delivery at 60% stroke/); // "Delivery …" still reads lower case mid-sentence
});
