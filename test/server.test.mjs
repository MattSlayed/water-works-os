import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { projectIndicators } from "../src/project-indicators.mjs";
import { writeSnapshot } from "../src/project-snapshot.mjs";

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
const techId = () => sys.ont.list("Person", (p) => p.clearance === "technician")[0].id;

test("missing or unknown acting user is 401", async () => {
  assert.equal((await call("/api/me", { as: null })).status, 401);
  assert.equal((await call("/api/me", { as: "P-999" })).status, 401);
});

test("unknown object is 404", async () => {
  assert.equal((await call("/api/objects/NOPE")).status, 404);
});

test("technician cannot fetch a Z06 object; manager can", async () => {
  const chl = sys.ont.list("Asset", (a) => a.positionTag === "CHL-A")[0];
  assert.equal((await call(`/api/objects/${chl.id}`, { as: techId() })).status, 404);
  const r = await call(`/api/objects/${chl.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.object.id, chl.id);
});

test("technician map has no Z06", async () => {
  const r = await call("/api/map", { as: techId() });
  assert.ok(!r.json.zones.some((z) => z.id === "Z06"));
  assert.ok(r.json.zones.some((z) => z.id === "Z07"));
});

test("console payload has train, alerts, proposals, people and runs", async () => {
  const r = await call("/api/console");
  for (const k of ["clock", "train", "alerts", "proposals", "people", "runs", "chemicals"]) assert.ok(k in r.json, k);
  assert.equal(r.json.train.length, 10);
});

test("asset model returns parts with geometry", async () => {
  const hlpb = sys.ont.list("Asset", (a) => a.positionTag === "HLP-B")[0];
  const r = await call(`/api/assets/${hlpb.id}/model`);
  assert.equal(r.status, 200);
  assert.ok(r.json.parts.length >= 12);
  assert.ok(r.json.parts[0].geom);
  assert.match(r.json.figure.page, /^\/figures\/hlp-b-split-case-pump\//, "the Workbench gets the figure from the same route");
  assert.equal(r.json.figure.parts["motor"], "PRT-HLP-B-02");
});

test("running an agent returns its run; unknown agent is 404", async () => {
  const r = await call("/api/agents/Asset%20Watch/run", { method: "POST", body: {} });
  assert.equal(r.status, 200);
  assert.match(r.json.id, /^RUN-/);
  assert.equal((await call("/api/agents/Nobody/run", { method: "POST", body: {} })).status, 404);
});

test("resolving a proposal twice gives 409 on the second", async () => {
  const p = sys.ont.list("Proposal", (x) => x.state === "open")[0];
  assert.ok(p, "chain left an open proposal");
  const a = await call(`/api/proposals/${p.id}/resolve`, { method: "POST", as: "P-008", body: { verdict: "approve", reason: "ok" } }); // the shift supervisor answers a dose change (fix wave 2, U1)
  assert.equal(a.status, 200);
  const b = await call(`/api/proposals/${p.id}/resolve`, { method: "POST", as: "P-008", body: { verdict: "approve" } });
  assert.equal(b.status, 409);
});

test("autonomy change needs engineer clearance", async () => {
  const body = { action: "reserve_parts", level: "propose" };
  assert.equal((await call("/api/agents/Parts%20Readiness/autonomy", { method: "PUT", as: techId(), body })).status, 403);
  assert.equal((await call("/api/agents/Parts%20Readiness/autonomy", { method: "PUT", as: "P-002", body })).status, 200);
});

test("copilot open, ask and tag over HTTP", async () => {
  const hlpb = sys.ont.list("Asset", (a) => a.positionTag === "HLP-B")[0];
  const o = await call("/api/copilot/open", { method: "POST", as: techId(), body: { assetId: hlpb.id, partId: "PRT-HLP-B-05" } });
  assert.equal(o.status, 200);
  const a = await call(`/api/copilot/${o.json.id}/ask`, { method: "POST", as: techId(), body: { question: "what should I check next?" } });
  assert.ok(a.json.checks.length > 0);
  const t = await call(`/api/copilot/${o.json.id}/tag`, { method: "POST", as: techId(), body: { partId: "PRT-HLP-B-05", note: "fretting" } });
  assert.equal(t.json.type, "Finding");
});

test("malformed JSON body is 400", async () => {
  const res = await fetch(`${base}/api/agents/Site%20Agent/run`, { method: "POST", headers: { "x-acting-user": "P-001", "content-type": "application/json" }, body: "{not json" });
  assert.equal(res.status, 400);
});

test("compliance, knowledge, evals and audit endpoints respond", async () => {
  assert.equal((await call("/api/compliance")).json.items.length, 5);
  assert.ok(Array.isArray((await call("/api/knowledge")).json.findings));
  assert.equal((await call("/api/evals/Site%20Agent")).json.total, 4);
  assert.equal((await call("/api/audit")).json.verified, true);
});

test("static index is served", async () => {
  const res = await fetch(base + "/");
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<html/i);
});

// ---- Phase 2: workforce routes ----
const send = async (channel, sender, text) => {
  const res = await fetch(`${base}/api/channels/${channel}/inbound`, { method: "POST", headers: { "content-type": "application/json", ...(sender ? { "x-channel-sender": sender } : {}) }, body: JSON.stringify({ text }) });
  return { status: res.status, json: await res.json() };
};

test("inbound chat: a member gets one reply; a non-member, a missing sender or an unknown channel is refused", async () => {
  const survey = sys.ont.list("WorkOrder", (w) => w.title === "HLP-B: 6-monthly inspection and overhaul")[0].id;
  const r = await send("CHN-P-028", "P-028", `start ${survey}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.replies.length, 1);
  assert.match(r.json.replies[0].text, /Before you start:/);
  assert.match((await send("CHN-P-028", "P-028", "start step 1")).json.replies[0].text, /Step 1\/11/);
  assert.equal((await send("CHN-P-028", "P-029", "start")).status, 403);
  assert.equal((await send("CHN-P-028", null, "start")).status, 401);
  assert.equal((await send("CHN-NOPE", "P-028", "start")).status, 404);
  assert.equal((await send("CHN-GRP-CL4", "PAR-001", "Bearings out and slewing ring replaced")).status, 200);
});

test("channels and messages are private to their members (and the manager)", async () => {
  const mine = await call("/api/channels", { as: "P-028" });
  assert.ok(mine.json.some((c) => c.id === "CHN-P-028"));
  assert.ok(!mine.json.some((c) => c.id === "CHN-P-029"));
  assert.equal((await call("/api/channels/CHN-P-028/messages", { as: "P-029" })).status, 404);
  const msgs = await call("/api/channels/CHN-P-028/messages", { as: "P-028" });
  assert.equal(msgs.status, 200);
  assert.ok(msgs.json.some((m) => m.direction === "out"));
  assert.equal((await call("/api/channels/CHN-P-028/messages", { as: "P-001" })).status, 200);
});

test("performance: the person, their supervisor, engineers and the manager; nobody else", async () => {
  for (const who of ["P-028", "P-009", "P-002", "P-001"]) assert.equal((await call("/api/performance/person/P-028", { as: who })).status, 200, who);
  for (const who of ["P-008", "P-029"]) assert.equal((await call("/api/performance/person/P-028", { as: who })).status, 403, who);
  assert.equal((await call("/api/performance/procedure/PRC-CENTRIFUGAL_PUMP-v3", { as: "P-028" })).status, 403);
  const proc = await call("/api/performance/procedure/PRC-CENTRIFUGAL_PUMP-v3", { as: "P-002" });
  assert.equal(proc.status, 200);
  assert.ok(proc.json.steps.length === 11);
  assert.equal((await call("/api/performance/crew", { as: "P-028" })).status, 403);
  const crew = await call("/api/performance/crew", { as: "P-008" });
  assert.equal(crew.status, 200);
  assert.ok(crew.json.procedures.length >= 3);
  assert.doesNotMatch(JSON.stringify(crew.json), /P-0\d\d/);
});

test("projects carry their status and claims; executions, issues and procedures list through the viewer", async () => {
  const p = await call("/api/projects/PRJ-CL4", { as: "P-004" });
  assert.equal(p.status, 200);
  assert.equal(p.json.status.daysSinceReport, 0); // the contractor post in the inbound test above resets the quiet clock
  assert.equal(p.json.status.milestones.claimed, 3);
  assert.ok(p.json.claims.length >= 4);
  assert.ok((await call("/api/projects", { as: "P-004" })).json[0].status);
  assert.ok((await call("/api/issues", { as: "P-028" })).json.length >= 6);
  const procs = await call("/api/procedures", { as: "P-028" });
  assert.ok(procs.json.some((x) => x.id === "PRC-CENTRIFUGAL_PUMP-v3" && x.state === "released"));
  const one = await call("/api/procedures/PRC-CENTRIFUGAL_PUMP-v3", { as: "P-028" });
  assert.equal(one.json.notes.filter((n) => n.step === 8).length, 3);
  assert.equal(one.json.perf, null);
  assert.ok((await call("/api/procedures/PRC-CENTRIFUGAL_PUMP-v3", { as: "P-002" })).json.perf.steps.length === 11);
  const ex = await call("/api/executions?personId=P-028", { as: "P-029" });
  assert.equal(ex.json.length, 0);
});

test("moving an issue to done drafts its close-out; a person can turn on agent submission for themselves only", async () => {
  const r = await call("/api/actions/update_issue", { as: "P-009", method: "POST", body: { params: { issueId: "ISS-H01", patch: { state: "done" } } } });
  assert.equal(r.status, 200);
  assert.ok(sys.ont.list("Draft", (d) => d.kind === "issue-closeout" && d.aboutId === "ISS-H01").length === 1);
  const c = await call("/api/me/consent", { as: "P-031", method: "PUT", body: { autoSubmit: true } });
  assert.equal(c.status, 200);
  assert.equal(sys.ont.get("P-031").autoSubmit, true);
  assert.equal((await call("/api/me/consent", { as: "P-031", method: "PUT", body: { autoSubmit: "yes" } })).status, 400);
});

// ---------- Plant API (Phase 3 project 1) ----------
const Z06 = () => sys.ont.get("Z06").rect;
const strictlyIn = ([x, y], [zx, zy, w, h]) => x > zx && x < zx + w && y > zy && y < zy + h;

test("Review Focus 3: a technician's plant has nothing inside Z06, lines cut at its edge", async () => {
  const r = await call("/api/plant", { as: techId() });
  assert.equal(r.status, 200);
  assert.match(r.json.model.disclosure, /^Generated from plant model rev A \(drawing set RB-DS rev A\)\. Template geometry, not survey or CAD\. Synthetic works\.$/);
  assert.ok(r.json.structures.length > 25 && !r.json.structures.some((s) => s.zoneId === "Z06"));
  assert.ok(!r.json.machines.some((m) => m.zoneId === "Z06" || /CHL/.test(m.tag)));
  for (const l of r.json.lines) for (const part of l.parts) for (const p of part) assert.ok(!strictlyIn(p, Z06()), `${l.lineNumber} has ${p} inside Z06`);
  const l511 = r.json.lines.find((l) => l.lineNumber === "RB-L-511");
  assert.ok(l511 && l511.parts.length >= 1, "the chlorine line is shown from the zone edge");
  assert.equal(l511.from, null); // its Z06 end, the chlorine house, is withheld
  assert.ok(!JSON.stringify(r.json).includes("16UHC01") && !JSON.stringify(r.json).includes('"Z06"'));
  assert.ok(r.json.bounds.length === 4);
});

test("manager's plant includes Z06, machine states and sample points", async () => {
  const r = await call("/api/plant");
  assert.ok(r.json.structures.some((s) => s.tag === "16UHC01"));
  const hlpB = r.json.machines.find((m) => m.tag === "HLP-B");
  assert.ok(hlpB.assetId && hlpB.state);
  assert.ok(r.json.samplePoints.length > 10 && r.json.valves.length === 48);
  assert.ok(r.json.lines.find((l) => l.lineNumber === "RB-L-511"));
});

test("graph routes run over the viewer's pruned model", async () => {
  const up = await call(`/api/plant/graph/upstream/${encodeURIComponent("POS-F07")}`);
  assert.equal(up.status, 200);
  assert.equal(up.json.items.filter((x) => /STR-14UGE0\d$/.test(x.id)).length, 4);
  assert.deepEqual(up.json.sources, ["PM-RB-A:STR-10UPA01"]);
  assert.equal((await call(`/api/plant/graph/upstream/${encodeURIComponent("PM-RB-A:STR-16UHC01")}`, { as: techId() })).status, 404);
  const w = await call(`/api/plant/graph/window?from=${encodeURIComponent("PM-RB-A:STR-10UPA01")}&to=POS-F07&flow=120`);
  assert.equal(w.status, 200);
  assert.ok(w.json.window.meanH > 3 && w.json.path.length > 5);
  assert.deepEqual([w.json.flowMlD, w.json.measured], [120, false]);
  const wm = await call(`/api/plant/graph/window?from=${encodeURIComponent("PM-RB-A:STR-10UPA01")}&to=POS-F07`);
  assert.equal(wm.json.measured, true);
  assert.ok(wm.json.flowMlD > 0 && wm.json.window.basis.includes(`Q=${wm.json.flowMlD} ML/d`));
  const p = await call(`/api/plant/graph/paths?from=${encodeURIComponent("PM-RB-A:STR-11UGA01")}&to=POS-F07`);
  assert.equal(p.json.paths.length, 4);
  assert.ok((await call("/api/plant/graph/downstream/POS-DP-2")).json.items.some((x) => x.id.endsWith("STR-11UGA01")));
});

test("a technician's graph keeps the treatment train: intake upstream of F07, both filtered inflows to 20UBA02", async () => {
  const m = (await call("/api/plant")).json.model.id;
  const up = await call(`/api/plant/graph/upstream/${encodeURIComponent("POS-F07")}`, { as: techId() });
  assert.equal(up.status, 200);
  assert.deepEqual(up.json.sources, [`${m}:STR-10UPA01`]);
  const res = await call(`/api/plant/graph/upstream/${encodeURIComponent(`${m}:STR-20UBA02`)}`, { as: techId() });
  for (const t of ["16UGH01", "16UGH02"]) assert.ok(res.json.items.some((x) => x.id === `${m}:STR-${t}`), t);
});

test("plant models: list, one with cells; technicians do not get Z06 cells", async () => {
  const list = await call("/api/plant/models");
  assert.deepEqual(list.json.map((m) => [m.id, m.status]), [["PM-RB-A", "released"]]);
  const one = await call("/api/plant/models/PM-RB-A", { as: techId() });
  assert.equal(one.status, 200);
  assert.ok(one.json.cells.length > 500 && !one.json.cells.some((c) => c.key.startsWith("16UHC01|") || c.key.startsWith("RB-L-511|")));
  assert.equal((await call("/api/plant/models/NOPE")).status, 404);
});

test("ingest needs engineer; ingest, review and release over HTTP move the plant to rev B", async () => {
  const ids = sys.ont.list("Drawing", (d) => d.rev === "B").map((d) => d.id);
  assert.equal((await call("/api/plant/ingest", { as: techId(), method: "POST", body: { drawingIds: ids } })).status, 403);
  const ing = await call("/api/plant/ingest", { as: "P-002", method: "POST", body: { drawingIds: ids } });
  assert.equal(ing.status, 200, JSON.stringify(ing.json));
  assert.equal(ing.json.id, "PM-RB-B");
  assert.equal((await call("/api/plant/ingest", { as: "P-002", method: "POST", body: { drawingIds: ids } })).status, 409);
  const act = (name, params, as) => call(`/api/actions/${name}`, { as, method: "POST", body: { params } });
  const model = () => sys.ont.get("PM-RB-B");
  for (const sheet of new Set(model().cells.map((c) => c.sheet))) assert.equal((await act("review_cells", { modelId: "PM-RB-B", accept: "EXTRACTED", sheet }, "P-002")).status, 200);
  assert.equal((await act("review_cells", { modelId: "PM-RB-B", marks: model().cells.filter((c) => !c.reviewed).map((c) => ({ key: c.key })) }, "P-002")).status, 200);
  const rel = await act("release_plant_model", { modelId: "PM-RB-B", hash: model().packageHash }, "P-001");
  assert.equal(rel.status, 200, JSON.stringify(rel.json));
  const r = await call("/api/plant");
  assert.equal(r.json.model.rev, "B");
  assert.match(r.json.model.disclosure, /rev B \(drawing set RB-DS rev B\)/);
  assert.ok(r.json.lines.some((l) => l.lineNumber === "RB-L-601"));
});

test("plant payload carries sample readings with alarm limits and machine alert counts", async () => {
  const r = await call("/api/plant");
  const sp = r.json.samplePoints.find((s) => s.tag === "SP-15CQ07");
  assert.equal(sp.reading.id, "SEN-F07-turb");
  assert.equal(typeof sp.reading.value, "number");
  assert.equal(sp.reading.alarmHi, 0.5);
  assert.ok(r.json.machines.every((m) => !m.assetId || Number.isInteger(m.alerts)));
});

// ---------- final review fixes ----------
test("final: a technician gets no PlantModel cells or items through the generic object routes", async () => {
  const list = await call("/api/objects?type=PlantModel", { as: techId() });
  assert.equal(list.status, 200);
  assert.ok(list.json.length >= 1);
  for (const m of list.json) assert.ok(!Array.isArray(m.cells) && !m.items && !m.bindings, `${m.id} carries raw cells`);
  const one = await call(`/api/objects/${encodeURIComponent(list.json[0].id)}`, { as: techId() });
  assert.equal(one.status, 200);
  assert.ok(!JSON.stringify(one.json).includes("16UHC01"));
  const search = await call("/api/objects?q=PM-RB", { as: techId() });
  assert.ok(!JSON.stringify(search.json).includes("16UHC01"));
});

test("final: filter-outlet sample points (Z05) are visible to a technician; after-dose points in Z06 are not", async () => {
  const r = await call("/api/plant", { as: techId() });
  const tags = r.json.samplePoints.map((s) => s.tag);
  assert.ok(tags.includes("SP-15CQ07"), tags.join(","));
  // the canonical plant has no sample point in Z06 (the contact tank moved to Z05), so the Z06 example is a fixture
  const m = (await call("/api/plant")).json.model.id, sp = sys.ont.list("SamplePoint", (s) => s.modelId === m && s.tag === "SP-16CQ01")[0];
  sys.ont.upsert({ ...sp, id: `${m}:SPT-SP-Z06-PROBE`, tag: "SP-Z06-PROBE", zoneId: "Z06" });
  try {
    assert.ok((await call("/api/plant")).json.samplePoints.some((s) => s.tag === "SP-Z06-PROBE"), "a manager sees it");
    assert.ok(!(await call("/api/plant", { as: techId() })).json.samplePoints.some((s) => s.tag === "SP-Z06-PROBE"));
  } finally { sys.ont.remove(`${m}:SPT-SP-Z06-PROBE`); }
});

test("final: Show upstream works for a machine by its plant id", async () => {
  const m = (await call("/api/plant")).json.model.id;
  const r = await call(`/api/plant/graph/upstream/${encodeURIComponent(`${m}:MCH-HLP-B`)}`);
  assert.equal(r.status, 200);
  assert.ok(r.json.items.some((x) => x.id.endsWith("STR-20UBA01")), JSON.stringify(r.json.items.slice(0, 5)));
});

test("harness routes (J23, J24): a technician cannot pause an agent; the statement reads back; root cause runs for the viewer", async () => {
  assert.equal((await call("/api/actions/set_agent_state", { as: techId(), method: "POST", body: { params: { agent: "Process Watch", state: "paused" } } })).status, 403);
  const s = await call(`/api/agents/${encodeURIComponent("Process Watch")}/spec`);
  assert.equal(s.status, 200);
  assert.ok(s.json.sentences.length >= 4 && s.json.spec.mode === "bounded");
  assert.deepEqual(Object.keys(s.json.shadow), ["cases", "agreed", "differed", "missed", "agreePct"]);
  assert.match(s.json.promotion.gap, /minCases/);
  assert.equal((await call("/api/agents/Nobody/spec")).status, 404);
  sys.runtime.run("Process Watch", { actingUser: { id: "SYSTEM", kind: "person", clearance: "manager" }, chain: false });
  const alert = sys.ont.list("Alert", (a) => a.state === "active" && /^F07/.test(a.title))[0];
  const r = await call("/api/rca", { method: "POST", body: { targetId: alert.id } });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.kind, r.json.data.causes[0].kind], ["rca", "local"]);
  assert.equal((await call(`/api/rca/${r.json.id}`)).json.id, r.json.id);
  assert.equal((await call("/api/rca/NOPE")).status, 404);
  assert.equal((await call("/api/rca", { method: "POST", body: { targetId: "NOPE" } })).status, 404);
});

test("GET /api/projects/PRJ-CL4/indicators returns four areas; unknown is 404", async () => {
  const r = await call("/api/projects/PRJ-CL4/indicators");
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json.areas), ["people", "plant", "procedures", "compliance"]);
  assert.equal(r.json.id, "PRJ-CL4");
  assert.equal((await call("/api/projects/PRJ-NOPE/indicators")).status, 404);
});

test("GET /api/projects/PRJ-PS2/indicators as a technician cites nothing in Z15", async () => {
  const r = await call("/api/projects/PRJ-PS2/indicators", { as: "P-028" });
  assert.equal(r.status, 200);
  for (const i of Object.values(r.json.areas).flatMap((a) => a.items)) assert.notEqual(sys.ont.get(i.cite)?.zoneId, "Z15", i.text);
});

test("GET /api/projects/:id/snapshots lists newest first and hides a manager snapshot from a technician", async () => {
  const mgr = sys.ont.get("P-001"), tech = sys.ont.get("P-028");
  const ind = (v, at) => projectIndicators(sys.ont, sys.tel, v, "PRJ-SLG");
  const a = writeSnapshot(sys.ont, tech, ind(tech), { brief: "tech", citations: [], model: null, at: "2026-10-30T08:00:00Z" }).snapshot;
  const b = writeSnapshot(sys.ont, mgr, ind(mgr), { brief: "mgr", citations: [], model: null, at: "2026-10-31T08:00:00Z" }).snapshot;
  const asMgr = (await call("/api/projects/PRJ-SLG/snapshots")).json;
  assert.deepEqual(asMgr.map((s) => s.id), [b.id, a.id]);
  assert.deepEqual(Object.keys(asMgr[0].areas), ["people", "plant", "procedures", "compliance"]);
  assert.ok(!("brief" in asMgr[0]));
  assert.deepEqual(asMgr.map((s) => s.minClearance), [mgr.clearance, "technician"]);
  assert.deepEqual(asMgr.map((s) => s.changed), [[], []], "the manager row is not diffed against the technician's");
  const c = writeSnapshot(sys.ont, mgr, { ...ind(mgr), areas: { ...ind(mgr).areas, plant: { status: "red", summary: "x", items: [] } } }, { brief: "mgr2", citations: [], model: null, at: "2026-10-31T09:00:00Z" }).snapshot;
  const again = (await call("/api/projects/PRJ-SLG/snapshots")).json;
  assert.deepEqual(again.map((s) => s.id), [c.id, b.id, a.id]);
  assert.deepEqual(again[0].changed, [{ area: "plant", from: asMgr[0].areas.plant.status, to: "red" }]);
  assert.deepEqual((await call("/api/projects/PRJ-SLG/snapshots", { as: "P-028" })).json.map((s) => s.id), [a.id]);
  assert.equal((await call("/api/projects/PRJ-NOPE/snapshots")).status, 404);
});

test("P&ID sheets: listed from the released model, drawn per viewer, chlorine house pruned for a technician", async () => {
  const list = await call("/api/plant/sheets");
  assert.deepEqual(list.json.map((s) => s.number), ["01", "02", "03", "04", "05", "06", "07", "08"].map((n) => `RB-PID-${n}`));
  const mgr = (await call("/api/plant/sheets/RB-PID-07")).json, tech = (await call("/api/plant/sheets/RB-PID-07", { as: techId() })).json;
  assert.match(mgr.svg, /data-tag="16UHC01"/);
  for (const t of ["16UHC01", "CHL-A", "CHL-B"]) assert.ok(!tech.svg.includes(t), `${t} reached a technician`);
  assert.match(tech.svg, /data-tag="16UGH01"/);
  assert.match((await call("/api/plant/sheets/RB-PID-05", { as: techId() })).json.svg, /data-tag="15HFA##"/, "the typical filter shows while its filters do");
  assert.equal((await call("/api/plant/sheets/..%2F..%2Fpackage.json")).status, 404);
  assert.equal((await call("/api/plant/sheets/RB-GA-001")).status, 404, "only P&IDs");
});

test("sheet tags map to 3D ids for what the viewer may see; walks carry tags and sheet numbers", async () => {
  const mid = (await call("/api/plant")).json.model.id;
  const s = (await call("/api/plant/sheets/RB-PID-01")).json;
  assert.equal(s.tags["10UPA01"], `${mid}:STR-10UPA01`);
  assert.equal(s.tags["RWP-A"], "POS-RWP-A");
  const t = (await call("/api/plant/sheets/RB-PID-07", { as: techId() })).json;
  assert.ok(!("16UHC01" in t.tags) && !("CHL-A" in t.tags), "hidden tags have no id for a technician");
  const f = (await call("/api/plant/sheets/RB-PID-05")).json;
  assert.equal(f.tags["15HFA##"], undefined, "a typical has no single 3D object");
  assert.equal(f.tags["16UGH01"], `${mid}:STR-16UGH01`, "an off-sheet connector still maps");
  const up = (await call(`/api/plant/graph/upstream/${encodeURIComponent(`${mid}:STR-14UGE04`)}`)).json;
  const pump = up.items.find((i) => i.id === `${mid}:STR-10UPA01`);
  assert.equal(pump.tag, "10UPA01");
  assert.equal(pump.sheet, "RB-PID-01");
  // a walk through hidden plant: the manager's names the chlorine house and dosing, the technician's names none of it
  const hidden = ["16UHC01", "CHL-A", "CHL-B", "12UHB01"], cw = `/api/plant/graph/upstream/${encodeURIComponent(`${mid}:STR-16UGH01`)}`;
  const mw = (await call(cw)).json, tw = (await call(cw, { as: techId() })).json;
  for (const t of ["16UHC01", "CHL-A", "12UHB01"]) assert.ok(mw.items.some((i) => i.tag === t), `manager's walk has ${t}`);
  assert.ok(!JSON.stringify(tw).match(new RegExp(hidden.join("|"))), "a technician's walk names nothing hidden, in id, tag or sheet");
  // a structure's own machines say they are inside it, and a machine is listed on its structure's sheet
  const own = (await call(`/api/plant/graph/upstream/${encodeURIComponent(`${mid}:STR-10UPA01`)}`)).json.items.find((i) => i.tag === "RWP-A");
  assert.equal(own.host, `${mid}:STR-10UPA01`);
  assert.equal(own.sheet, "RB-PID-01");
  // a walk from a machine names the machine's own host, so the drawer can leave out its siblings and its own building
  for (const dir of ["upstream", "downstream"]) assert.equal((await call(`/api/plant/graph/${dir}/POS-RWP-A`)).json.host, `${mid}:STR-10UPA01`, dir);
  assert.equal((await call(`/api/plant/graph/upstream/${encodeURIComponent(`${mid}:STR-10UPA01`)}`)).json.host, null, "a structure has no host");
});

test("the server, the plant and the scripts name no path under the pack's data: they read it through the manifest", () => {
  for (const f of ["../apps/server/server.mjs", "../src/plant.mjs", "../scripts/kg/eval-claude.mjs", "../scripts/live/run.mjs"]) assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), "utf8"), /packs\/water\/data|"packs", "water"/, f);
});
