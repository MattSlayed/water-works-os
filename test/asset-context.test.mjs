// Plan Phase B, task B1: asset_context, and tags in events and documents (rulings 1-5), on the seed alone and synced.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { syncFromOdoo } from "../src/odoo-sync.mjs";
import { createCopilot } from "../src/copilot.mjs";
import { assetContext } from "../src/agents.mjs";
import { createSiteAgent } from "../src/site-agent.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const kit = (sys) => {
  const tools = createKgTools({ backend: createMemoryBackend(sys), ont: sys.ont, tel: sys.tel });
  return { tools, run: (name, input, viewer) => tools.find((t) => t.name === name).run(input, viewer) };
};
const seed = createSystem({ seed: 7 }), { tools, run } = kit(seed);
const NOMSA = { id: "P-028", clearance: "technician" }, BOARD = { id: null, clearance: "technician" };

const servers = [];
after(() => servers.forEach((s) => s.close()));
let synced;
const sync = async () => {
  if (synced) return synced;
  const srv = createOdooServer(generateOdoo());
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  servers.push(srv);
  const sys = createSystem({ seed: 7 });
  await syncFromOdoo(sys, connectOdoo({ url: `http://127.0.0.1:${srv.address().port}`, db: "riverbend", login: "admin", key: apiKey("admin") }));
  return (synced = { sys, ...kit(sys) });
};

test("asset_context: a tag, a position id and an asset id give the same installed asset; unknown or unseen is found:false", async () => {
  for (const asset of ["HLP-B", "POS-HLP-B", "AST-85704"]) {
    const r = await run("asset_context", { asset }, NOMSA);
    assert.equal(r.found, true, asset);
    assert.equal(r.asset.id, "AST-85704");
    assert.equal(r.asset.tag, "HLP-B");
  }
  assert.deepEqual(await run("asset_context", { asset: "NOPE" }, NOMSA), { found: false });
  assert.deepEqual(await run("asset_context", { asset: "CHL-A" }, NOMSA), { found: false }, "Z06 is above a technician");
  assert.equal((await run("asset_context", { asset: "CHL-A" }, { id: "P-004", clearance: "supervisor" })).found, true);
});

test("asset_context on the seed: specs, parts held on the part, sourced notes and findings, as-found, safety, brief and procedure", async () => {
  const r = await run("asset_context", { asset: "HLP-B" }, NOMSA);
  const sleeve = r.specs.find((s) => s.measure === "Sleeve OD");
  assert.deepEqual([sleeve.lo, sleeve.hi, sleeve.unit, sleeve.version, sleeve.step], [64.97, 65, "mm", 1, 8]);
  assert.ok("latest" in sleeve);
  assert.deepEqual(r.parts.find((p) => p.name === "Wear ring").stock, { source: "Part", onHand: 2, reserved: 0, free: 2 });
  assert.equal(r.notes.find((n) => n.id === "KN-H03").sourceTag, "HLP-C");
  assert.equal(r.findings.find((f) => f.id === "FND-002").sourceTag, "HLP-B");
  assert.equal(r.findings.find((f) => f.id === "FND-001").sourceTag, "HLP-A");
  // the job Nomsa's view cannot see as an Execution still reaches her as a person-free summary
  assert.deepEqual(r.asFound.find((j) => j.workOrderId === "WO-26005"), { date: "2026-07-18", workOrderId: "WO-26005", from: "Execution", by: "fitter", cite: "WO-26005", readings: [
    { step: 7, measure: "DE bore diameter", value: 110.018, unit: "mm", inBand: true },
    { step: 8, measure: "Sleeve OD", value: 64.979, unit: "mm", inBand: true },
    { step: 10, measure: "Diametral clearance", value: 0.484, unit: "mm", inBand: true }] });
  assert.deepEqual(r.asFound.map((j) => j.date), [...r.asFound.map((j) => j.date)].sort().reverse(), "newest first");
  assert.equal(r.safety.hazard, "heavy lifts, rotating plant, pressurised delivery mains"); // Z07 (Phase G2)
  assert.equal(r.safety.permit, null);
  assert.deepEqual(r.safety.isolationPoints, []);
  assert.equal(r.brief.workOrderId, "WO-26043");
  assert.ok(r.brief.lines.length > 0);
  const s1 = r.procedure.steps[1]; // running readings first, then the LOTO step (fix wave 3, V1)
  assert.equal(r.procedure.id, "PRC-CENTRIFUGAL_PUMP-v3");
  assert.deepEqual([s1.hazard, s1.requires.permit, s1.requires.isolation, s1.expectedMinutes], ["LOTO", true, true, 10]);
  assert.ok(r.procedure.medians.every((m) => "step" in m && "expectedMinutes" in m && "medianMinutes" in m));
  assert.ok(Number.isFinite(r.procedure.medians[0].medianMinutes));
  assert.equal(r.cite, "AST-85704");
});

test("asset_context names no person, no Execution and no person's words, to a technician or to a board read as nobody", async () => {
  const names = seed.ont.list("Person").map((p) => p.name);
  for (const viewer of [NOMSA, BOARD, { id: null, clearance: "manager" }]) {
    const text = JSON.stringify(await run("asset_context", { asset: "HLP-B" }, viewer));
    assert.doesNotMatch(text, /\bP-\d{3}\b/, JSON.stringify(viewer));
    assert.doesNotMatch(text, /EXE-/);
    assert.ok(!names.some((n) => text.includes(n)), names.find((n) => text.includes(n)));
  }
});

test("asset_context reads at the caller's level: an engineer-only note on HLP-B is not given to a technician", async () => {
  const s = createSystem({ seed: 7 }), k = kit(s);
  s.ont.upsert({ id: "KN-T-ENG", type: "KnowledgeNote", assetId: "AST-85704", procedureId: "PRC-CENTRIFUGAL_PUMP-v3", step: 8, text: "Engineer only", at: "2026-10-01T00:00:00Z", minClearance: "engineer" });
  assert.ok(!(await k.run("asset_context", { asset: "HLP-B" }, NOMSA)).notes.some((n) => n.id === "KN-T-ENG"));
  assert.ok((await k.run("asset_context", { asset: "HLP-B" }, { id: "P-002", clearance: "engineer" })).notes.some((n) => n.id === "KN-T-ENG"));
});

test("asset_context after the Odoo sync: stock from the stock item, isolation points and synced as-found", async () => {
  const { run: r } = await sync(), c = await r("asset_context", { asset: "HLP-B" }, NOMSA);
  assert.deepEqual(c.parts.find((p) => p.name === "Wear ring").stock, { source: "StockItem", stockItemId: "STK-4112", onHand: 6, reserved: 0, free: 6, bin: "WH/Stores/A-03-1", leadDays: 35 });
  assert.equal(c.parts.find((p) => p.name === "Baseplate").stock.source, "Part", "a part with no stock item keeps its own count");
  assert.equal(c.safety.isolationPoints.length, 8);
  assert.match(c.safety.isolationPoints[0].point, /MCC-2 feeder 27/);
  const seal = c.asFound.find((j) => j.workOrderId === "WO-26042");
  assert.equal(seal.date, "2026-03-03");
  assert.deepEqual(seal.readings.find((x) => x.measure === "Sleeve OD"), { step: 8, measure: "Sleeve OD", value: 64.98, unit: "mm", inBand: true });
  assert.equal(c.asFound.filter((j) => j.workOrderId === "WO-26005").length, 1, "one summary per job");
  assert.doesNotMatch(JSON.stringify(c), /\bP-\d{3}\b|EXE-/);
});

test("events and documents take a tag; documents follows GOVERNS; procedure steps carry hazard, requires and minutes", async () => {
  assert.ok((await run("events", { scope: "HLP-B" }, NOMSA)).items.some((i) => i.id === "WO-26042"));
  for (const aboutId of ["HLP-B", "AST-85704"]) {
    const steps = (await run("documents", { aboutId }, NOMSA)).items.filter((i) => i.type === "ProcedureStep");
    const s1 = steps.find((i) => i.step === 2 && i.id === "PRC-CENTRIFUGAL_PUMP-v3");
    assert.ok(s1, aboutId);
    assert.deepEqual([s1.hazard, s1.requires.permit, s1.expectedMinutes], ["LOTO", true, 10]);
  }
  const r = await run("read", { chunkId: "PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S02" }, NOMSA);
  assert.deepEqual([r.hazard, r.requires.isolation, r.expectedMinutes], ["LOTO", true, 10]);
  const { run: rs } = await sync();
  assert.ok((await rs("documents", { aboutId: "HLP-B" }, NOMSA)).items.some((i) => i.documentId === "DOC-ODOO-48"), "the asset's own isolation document");
});

test("both agents get asset_context: the site agent's prompt says to call it first, and a board reads it as nobody", async () => {
  const calls = [];
  const client = { beta: { messages: { create: async (req) => { calls.push(req); return { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }; } } } };
  await createSiteAgent({ ont: seed.ont, tel: seed.tel, tools, client }).ask({ question: "HLP-B wear ring?", viewer: BOARD, propose: true, record: false });
  assert.ok(calls[0].tools.some((t) => t.name === "asset_context"));
  assert.match(calls[0].system, /asset_context first/);
});

test("the Copilot's Claude context carries the procedure steps, the specs and the stock", async () => {
  const calls = [], sys = createSystem({ seed: 7 });
  const cop = createCopilot({ ont: sys.ont, tel: sys.tel, actions: sys.actions, runtime: sys.runtime, llm: async (a) => { calls.push(a); return null; } });
  await cop.open({ assetId: "AST-85704", user: { id: "P-028", clearance: "technician", role: "millwright" } }).ask("what is the SOP?");
  const c = calls[0].context;
  assert.equal(c.procedure.steps[1].hazard, "LOTO");
  assert.equal(c.procedure.steps[1].expectedMinutes, 10);
  assert.ok(c.specs.some((s) => s.measure === "Diametral clearance"));
  assert.deepEqual(c.parts.find((p) => p.name === "Wear ring").stock, { source: "Part", onHand: 2, reserved: 0, free: 2 });
});

// ---- Phase B review round 1 ----
const P032 = { id: "P-032", kind: "person", clearance: "technician" };
const DP2 = (s) => s.ont.list("Asset", (a) => a.positionTag === "DP-2")[0].id;

test("review 1, I1: the open job is chosen by state (in progress, then scheduled or open, then requested), the planned date only breaks ties", async () => {
  const { sys } = await sync(), c = assetContext(sys.ont, P032, DP2(sys), { now: sys.tel.now() });
  assert.deepEqual(c.openWork.map((w) => [w.id, w.state]), [["WO-26044", "in_progress"], ["WO-MR-2026-0274", "requested"]]);
  assert.equal(c.brief.workOrderId, "WO-26044", "the job in progress, not the newer requested one");
  const h = assetContext(seed.ont, NOMSA, "AST-85704", { now: seed.tel.now() });
  assert.deepEqual([h.brief.workOrderId, h.openWork.map((w) => w.id)], ["WO-26043", ["WO-26043"]]);
  // two of the same state: the earlier planned goes first
  const s = createSystem({ seed: 7 });
  s.ont.upsert({ id: "WO-T-EARLY", type: "WorkOrder", kind: "PM", assetId: "AST-85704", title: "HLP-B: early", state: "open", planned: "2026-10-01", assigneeId: "P-028" });
  assert.deepEqual(assetContext(s.ont, NOMSA, "AST-85704").openWork.map((w) => w.id), ["WO-T-EARLY", "WO-26043"]);
});

test("review 1, I1 ruling: one running job per asset; a second start on the same pump is refused", () => {
  const s = createSystem({ seed: 7 }), a = DP2(s), actor = P032;
  s.ont.upsert({ id: "WO-T-REQ", type: "WorkOrder", kind: "PM", assetId: a, title: "DP-2: monthly", state: "requested", planned: "2026-11-01", assigneeId: "P-032" });
  const start = (wo) => s.actions.invoke({ action: "start_execution", params: { workOrderId: wo, personId: "P-032" }, actor });
  assert.equal(start("WO-26044").status, "done");
  const r = start("WO-T-REQ");
  assert.notEqual(r.status, "done");
  assert.match(r.reason, /DP-2 already has a running job; one job runs on an asset at a time/);
  assert.equal(s.ont.list("Execution", (e) => e.assetId === a && e.state === "running").length, 1);
});

test("review 1, M1: step medians leave out runs on work orders the viewer cannot open", () => {
  const s = createSystem({ seed: 7 }), med = () => assetContext(s.ont, NOMSA, "AST-85704").procedure.medians;
  const before = JSON.stringify(med()), proc = s.ont.get("PRC-CENTRIFUGAL_PUMP-v3");
  s.ont.upsert({ id: "WO-T-ENG", type: "WorkOrder", kind: "CM", assetId: "AST-85704", title: "engineer only", state: "closed", planned: "2026-09-01", closed: "2026-09-02", minClearance: "engineer" });
  s.ont.upsert({ id: "EXE-T-ENG", type: "Execution", workOrderId: "WO-T-ENG", assetId: "AST-85704", personId: "P-002", procedureId: proc.id, state: "done", finishedAt: "2026-09-02T10:00:00Z",
    steps: proc.steps.map((st) => ({ step: st.step, state: "done", minutes: 999, value: null })) });
  assert.equal(JSON.stringify(med()), before);
});

test("review 1, M2: the raw builder's brief names no person", () => {
  const c = assetContext(seed.ont, NOMSA, "AST-85704", { now: seed.tel.now() }), text = JSON.stringify(c);
  for (const p of seed.ont.list("Person")) assert.ok(!text.includes(p.name), p.name);
  assert.ok(c.brief.lines.some((l) => /^Target: .*\(SOP revision C, confirmed\)\.$/.test(l)), c.brief.lines.join("\n"));
});

test("review 1, M5: the Copilot still answers when its asset has left the asker's view", async () => {
  const sys = createSystem({ seed: 7 });
  const cop = createCopilot({ ont: sys.ont, tel: sys.tel, actions: sys.actions, runtime: sys.runtime, llm: async () => null });
  const sess = cop.open({ assetId: "AST-85704", user: { id: "P-028", clearance: "technician", role: "millwright" } });
  sys.ont.upsert({ id: "AST-85704", type: "Asset", minClearance: "engineer" });
  assert.equal((await sess.ask("what is the SOP?")).answer, "AST-85704 is no longer visible to you.");
});
