// Plan 2026-11-20 Phase C (G1, G6, G7, G8, G9), test-first. Synced systems run the Odoo emulator in-process.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { syncFromOdoo } from "../src/odoo-sync.mjs";
import { createSystem } from "../src/system.mjs";
import { prefill, checkCard } from "../src/boards.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const srv = createOdooServer(generateOdoo());
const up = new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
after(() => srv.close());
const synced = async () => {
  await up;
  const sys = createSystem({ seed: 7 });
  await syncFromOdoo(sys, connectOdoo({ url: `http://127.0.0.1:${srv.address().port}`, db: "riverbend", login: "admin", key: apiKey("admin") }));
  return sys;
};
const as = (s, id, clearance = s.ont.get(id).clearance) => ({ kind: "person", id, clearance });
const act = (s, who, action, params) => { const r = s.actions.invoke({ action, params, actor: as(s, who) }); assert.equal(r.status, "done", `${action}: ${r.reason}`); return r.decision; };

const VALVE = "AST-VLV-15AA01-inlet";

test("C1 (G9): a synced valve's board pre-fills its filter's sheet, its 3D view, the chamber's trends and its history", async () => {
  const s = await synced(), o = s.ont, view = o.view({ id: "P-028", clearance: "technician" });
  const pre = prefill(view, o, s.tel, VALVE), valve = o.get(VALVE).positionId;
  const of = (kind) => pre.cards.filter((c) => c.kind === kind);
  assert.deepEqual(of("sheet").map((c) => [c.ref.ids, c.ref.sheet]), [[[valve], "RB-PID-05"]]);
  assert.deepEqual(of("model3d").map((c) => c.ref.ids), [[valve]]);
  assert.deepEqual(of("trend").map((c) => c.ref.ids[0]).sort(), ["SEN-F01-headloss", "SEN-F01-turb"]);
  assert.ok(of("record").some((c) => c.ref.ids.length === 3 && c.ref.ids.every((id) => o.get(id).state === "closed")));
  for (const c of pre.cards) assert.equal(checkCard(o, { minClearance: "technician" }, c), null, `${c.kind} ${c.ref.ids}`);
  const b = o.get(act(s, "P-028", "create_board", { originId: VALVE }).objects[0]);
  assert.equal(b.cards.length, pre.cards.length);
  // a pump keeps its own sensors, not a filter's
  assert.ok(prefill(view, o, s.tel, "AST-85704").cards.filter((c) => c.kind === "trend").every((c) => c.ref.ids[0].startsWith("SEN-HLP-B")));
});

test("C1 (G9 carry-over): closing a work order sets its closed date, and the undo restores it", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const wo = o.list("WorkOrder", (w) => !["closed", "cancelled"].includes(w.state) && !w.closed)[0];
  const d = act(s, "P-009", "update_work_order", { workOrderId: wo.id, patch: { state: "closed" } });
  assert.equal(o.get(wo.id).closed, s.tel.now().slice(0, 10));
  assert.equal(s.actions.reverse(d.id, as(s, "P-009")).status, "done");
  assert.equal(o.get(wo.id).closed ?? null, null);
  assert.equal(o.get(wo.id).state, wo.state);
  // a close date given is kept
  act(s, "P-009", "update_work_order", { workOrderId: wo.id, patch: { state: "closed", closed: "2026-10-01" } });
  assert.equal(o.get(wo.id).closed, "2026-10-01");
});

// ---- C2 (G1): the isolation gate and the safety pack ----
const HLPB = "AST-85704";
const noPerson = (s, x) => { const t = JSON.stringify(x); for (const p of s.ont.list("Person")) { assert.ok(!t.includes(p.name), p.name); assert.ok(!new RegExp(`\\b${p.id}\\b`).test(t), p.id); } };

test("C2 (G1): after a sync an isolation step needs every point on the asset's list applied", async () => {
  const s = await synced(), o = s.ont;
  const wo = act(s, "P-009", "create_work_order", { assetId: HLPB, title: "rings" }).objects[0];
  const pt = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  act(s, "P-009", "record_isolation", { permitId: pt, point: "MCC" });
  const ex = act(s, "P-028", "start_execution", { workOrderId: wo, personId: "P-028" }).objects[0];
  const step = (n) => s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: n }, actor: as(s, "P-028") });
  assert.equal(step(1).status, "done", "the running readings come before the isolation (fix wave 3, V1)");
  assert.match(step(2).reason, /Step 2 needs every isolation on the list applied first: 8 of 8 not applied/);
  // a point of another asset is refused; the list's own points by id unlock it
  assert.match(s.actions.invoke({ action: "record_isolation", params: { permitId: pt, point: "x", isolationPointId: "ISP-HLP-A-01" }, actor: as(s, "P-009") }).reason, /ISP-HLP-A-01 is not on HLP-B's isolation list/);
  const points = o.list("IsolationPoint", (x) => x.assetId === HLPB);
  for (const x of points.slice(0, 7)) act(s, "P-009", "record_isolation", { permitId: pt, point: "ignored", isolationPointId: x.id });
  assert.match(step(2).reason, /1 of 8 not applied/);
  assert.equal(o.get(pt).isolations.at(-1).point, points[6].point);
  // a synced permit's text matches the list as well
  act(s, "P-009", "record_isolation", { permitId: pt, point: points[7].point });
  // and verified by a second supervisor (Phase G2)
  assert.match(step(2).reason, /8 of 8 not verified/);
  for (const x of points) act(s, "P-008", "verify_isolation", { permitId: pt, isolationPointId: x.id });
  assert.equal(step(2).status, "done");
});

test("C2 (G1): HLP-B's pack holds the list, step hazards, JSA and PPE, lifting and MSDS, cited, with its gaps and no person", async () => {
  const s = await synced(), o = s.ont;
  const { safetyPack } = await import("../src/safety.mjs");
  const view = o.view({ id: "P-028", clearance: "technician" }), pack = safetyPack(view, o.get(HLPB), { workOrderId: "WO-26043" });
  assert.equal(pack.workOrderId, "WO-26043");
  assert.deepEqual(pack.isolation.map((x) => [x.order, x.applied]), [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, false]));
  assert.ok(pack.hazards.some((h) => h.hazard === "Heavy lift") && pack.hazards.some((h) => h.hazard === "LOTO"));
  assert.equal(pack.jsa.title, "JSA template: Split-case pump HSC 350-500");
  assert.equal(pack.jsa.hazards.length, 5);
  assert.match(pack.ppe.text, /Safety boots/);
  assert.ok(pack.lifting.lifts.some((l) => l.step === 6));
  assert.ok(pack.lifting.masses.some((m) => /upper casing 410 kg/.test(m.text) && o.get(m.cite)?.type === "Chunk"));
  assert.ok(pack.lifting.swl.some((m) => /SWL 2 t/.test(m.text)));
  // the register's beam replaces "certificate: null" (Phase G2)
  assert.ok(pack.lifting.equipment.some((g) => g.kind === "beam" && g.swlT === 2 && !g.expired));
  assert.equal(pack.msds.length, 4);
  assert.ok(pack.msds.every((m) => o.get(m.cite)?.type === "Chunk"));
  assert.deepEqual(pack.pid, []);
  // Z07 holds the reservoir project's zone-bound permit: reported, never "no open permit" (fix wave 1, T3, C-4)
  assert.deepEqual(pack.gaps, ["only a zone or project permit is open here (PTW-PRJ-2): a job on HLP-B needs its own"]);
  assert.equal(pack.complete, false);
  noPerson(s, pack);
  // asset_context carries it, for both agents
  const { assetContext } = await import("../src/agents.mjs");
  assert.deepEqual(assetContext(o, { id: "P-028", clearance: "technician" }, HLPB).safety.pack.isolation.length, 8);
  // a point above the reader stays out of the pack, but still locks the step
  o.upsert({ id: "ISP-HLP-B-08", type: "IsolationPoint", minClearance: "supervisor" });
  assert.equal(safetyPack(o.view({ id: "P-028", clearance: "technician" }), o.get(HLPB)).isolation.length, 7);
  assert.equal(safetyPack(o.view({ id: "P-009", clearance: "supervisor" }), o.get(HLPB)).isolation.length, 8);
  // with a permit and every point applied and verified (Phase G2), the pack is complete
  const pt = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  for (const x of o.list("IsolationPoint", (y) => y.assetId === HLPB)) act(s, "P-009", "record_isolation", { permitId: pt, point: "-", isolationPointId: x.id });
  for (const x of o.list("IsolationPoint", (y) => y.assetId === HLPB)) act(s, "P-008", "verify_isolation", { permitId: pt, isolationPointId: x.id });
  const full = safetyPack(o.view({ id: "P-009", clearance: "supervisor" }), o.get(HLPB));
  assert.deepEqual([full.gaps, full.complete, full.permit.id], [[], true, pt]);
  noPerson(s, full);
});

test("C2 (G1): a valve's pack has its filter's valves from the P&ID, its JSA and the actuator lift; the seed's says what is missing", async () => {
  const s = await synced(), o = s.ont, { safetyPack } = await import("../src/safety.mjs");
  const pack = safetyPack(o.view({ id: "P-028", clearance: "technician" }), o.get(VALVE));
  assert.ok(pack.pid.length >= 3 && pack.pid.every((v) => v.tag.startsWith("15AA01-") && v.tag !== "15AA01-inlet"));
  assert.equal(pack.isolation.length, 4);
  assert.match(pack.jsa.title, /Butterfly valve/);
  assert.ok(pack.lifting.masses.some((m) => /28 kg/.test(m.text)));
  const seed = createSystem({ seed: 7 }), sp = safetyPack(seed.ont.view({ id: "P-028", clearance: "technician" }), seed.ont.get(HLPB));
  assert.deepEqual(sp.gaps, ["no isolation list for HLP-B", "no JSA for centrifugal pump", "only a zone or project permit is open here (PTW-PRJ-2): a job on HLP-B needs its own", "no lifting register"]);
  assert.ok(sp.hazards.length > 0);
});

test("C2 (G1): Permit Guard alerts once on a running job whose pack is incomplete before an isolation step", async () => {
  const s = await synced(), o = s.ont, mgr = { id: "P-001", clearance: "manager" };
  const wo = act(s, "P-009", "create_work_order", { assetId: HLPB, title: "rings" }).objects[0];
  const pt = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  act(s, "P-009", "record_isolation", { permitId: pt, point: "MCC" });
  const ex = act(s, "P-028", "start_execution", { workOrderId: wo, personId: "P-028" }).objects[0];
  act(s, "P-028", "complete_step", { executionId: ex, step: 1 }); // the running readings; step 2 takes the isolation (fix wave 3, V1)
  s.runtime.run("Permit Guard", { actingUser: mgr, chain: false });
  s.runtime.run("Permit Guard", { actingUser: mgr, chain: false });
  const alerts = o.list("Alert", (a) => a.targetId === wo);
  assert.equal(alerts.length, 1);
  // Z07's PTW-PRJ-2 expired 2026-10-13: flagged, and no cover (fix wave 2, U0)
  assert.match(alerts[0].title, /^HLP-B WO-N-\d+: safety pack incomplete before step 2: PTW-PRJ-2 expired 2026-10-13 and is still open: it covers no work on HLP-B until it is renewed or closed; 8 of 8 isolations not applied$/);
  const told = o.list("Notification", (n) => n.aboutId === wo);
  assert.equal(told.length, 1);
  assert.ok(told[0].to.every((id) => o.get(id).role === "shift_supervisor"));
  noPerson(s, alerts[0].title);
});

test("C2 (G1): the Work Pack draft carries the safety pack as data and a Safety section", async () => {
  const s = await synced(), o = s.ont, mgr = { id: "P-001", clearance: "manager" };
  const al = act(s, "P-001", "raise_alert", { targetId: HLPB, title: "HLP-B test alert", score: 0.9 }).objects[0];
  s.runtime.run("Work Pack", { actingUser: mgr, scope: { alertId: al }, chain: false });
  const d = o.list("Draft", (x) => x.kind === "work-pack")[0];
  assert.equal(d.data.safetyPack.isolation.length, 8);
  assert.equal(d.data.safetyPack.workOrderId, d.aboutId);
  assert.match(d.body, /\nSafety: 8 isolation points \(0 applied\); JSA: JSA template: Split-case pump HSC 350-500; gaps: PTW-PRJ-2 expired 2026-10-13 and is still open/); // fix wave 2, U0
});

// ---- C3 (G1): the safety card and the chip ----
test("C3 (G1): safety is a card kind of one asset, levelled like a spec card, on the server and in the browser", async () => {
  const { applyOp, KINDS, SIZE } = await import("../src/boards.mjs");
  const { BADGE, SIZE: WEB_SIZE, specHit } = await import("../web/board.js");
  const s = createSystem({ seed: 7 }), o = s.ont, sup = { id: "P-008", clearance: "supervisor" };
  const B = (x = {}) => ({ id: "BRD-T", type: "Board", title: "t", minClearance: "technician", status: "open", version: 1, cardSeq: 0, cards: [], arrows: [], archived: [], origin: null, ...x });
  const add = (card, b = B()) => applyOp(o, b, { op: "add_card", card }, { actor: sup, at: "2026-10-14T06:00:00Z", version: b.version });
  assert.ok(KINDS.includes("safety"));
  assert.deepEqual(WEB_SIZE.safety, SIZE.safety);
  assert.equal(BADGE.safety, "safety");
  assert.equal(add({ kind: "safety", ref: { ids: [HLPB] } }).cards[0].kind, "safety");
  assert.throws(() => add({ kind: "safety", ref: { ids: [HLPB, "AST-30819"] } }), /a safety card is one asset/);
  assert.throws(() => add({ kind: "safety", ref: { ids: ["WO-26043"] } }), /WO-26043 is not an asset/);
  assert.throws(() => add({ kind: "safety", ref: { ids: ["AST-50676"] } }), /CHL-A needs supervisor; this board is technician/);
  // a permit or an isolation point of its asset refreshes it
  const card = { kind: "safety", ref: { ids: [HLPB] } };
  assert.ok(specHit({ type: "Permit", assetId: HLPB }, card) && specHit({ type: "IsolationPoint", assetId: HLPB }, card));
  assert.ok(!specHit({ type: "Permit", assetId: "AST-30819" }, card) && !specHit({ type: "Reading", assetId: HLPB }, card));
});

test("C3 (G1): the Safety pack chip is enabled; on a board it adds the safety card, in the Copilot it shows the pack", async () => {
  const { CHIPS, chipsHtml, chipCard, chipAnswer, chipSubject, safetyHtml } = await import("../web/board-agent.js");
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  assert.equal(CHIPS.find((c) => c.id === "safety").disabled, undefined);
  assert.ok(!/coming/.test(chipsHtml(esc)) && !/data-chip="safety"[^>]*disabled/.test(chipsHtml(esc)));
  const s = await synced(), { assetContext } = await import("../src/agents.mjs");
  const ctx = JSON.parse(JSON.stringify(assetContext(s.ont, { id: "P-028", clearance: "technician" }, HLPB)));
  assert.deepEqual(chipCard("safety", ctx), { kind: "safety", ref: { ids: [HLPB] } });
  assert.equal(chipSubject({ origin: null, cards: [{ kind: "safety", ref: { ids: [HLPB] } }] }), HLPB);
  const html = safetyHtml(ctx.safety.pack, esc);
  assert.match(html, /Not complete: only a zone or project permit is open here \(PTW-PRJ-2\)/);
  assert.match(html, /MCC-2 feeder 27/);
  assert.match(html, /JSA template: Split-case pump HSC 350-500/);
  assert.match(html, /upper casing 410 kg/);
  assert.match(html, /High-lift pump house lifting beam · SWL 2 t · certificate LEC-\d{4}-\d{4}, in date to 2027-03-31/); // the register (Phase G2)
  assert.match(html, /Anti-seize compound/);
  assert.equal(chipAnswer("safety", ctx, [], esc), html);
  // words, not colour alone, for each point's state
  assert.match(html, /not applied/);
});

// ---- C4 (G6): permit requests and linking ----
test("C4 (G6): a technician requests a permit; their shift supervisor is told; one open request per job; undo withdraws it", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const d = act(s, "P-028", "request_permit", { assetId: HLPB, workOrderId: "WO-26043", note: "wear ring and sleeve" });
  const rq = o.get(d.objects[0]);
  assert.deepEqual([rq.type, rq.state, rq.assetId, rq.workOrderId, rq.kind, rq.requestedBy], ["PermitRequest", "requested", HLPB, "WO-26043", "general", "P-028"]);
  const told = o.list("Notification", (n) => n.requestId === rq.id);
  assert.deepEqual(told.map((n) => n.to), [["P-009"]]); // P-028's own supervisor, a shift supervisor
  assert.match(told[0].message, /requests a permit to work on HLP-B for WO-26043: wear ring and sleeve/);
  assert.equal(told[0].aboutId, HLPB);
  const no = (who, params) => s.actions.invoke({ action: "request_permit", params, actor: as(s, who) }).reason;
  assert.match(no("P-028", { assetId: HLPB, workOrderId: "WO-26043" }), /HLP-B already has an open permit request for WO-26043/);
  assert.match(no("P-028", { assetId: HLPB, workOrderId: o.list("WorkOrder", (w) => w.assetId !== HLPB)[0].id }), /is not on HLP-B/);
  assert.match(no("P-028", { assetId: HLPB, kind: "hot work" }), /kind is one of general, electrical, chemical, confined_space/);
  // an agent only proposes it
  assert.equal(s.actions.invoke({ action: "request_permit", params: { assetId: "AST-30819" }, actor: { kind: "agent", id: "Scheduler", clearance: "manager" }, autonomy: "act" }).status, "proposed");
  assert.equal(s.actions.reverse(d.id, as(s, "P-028")).status, "done");
  assert.equal(o.get(rq.id).state, "withdrawn");
  assert.equal(o.list("Notification", (n) => n.requestId === rq.id).length, 0);
});

test("C4 (G6): opening a permit issues the asset's open requests and can name the work order; no supervisor who can see it, no request", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const rq = act(s, "P-028", "request_permit", { assetId: HLPB, workOrderId: "WO-26043" }).objects[0];
  const d = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028", workOrderId: "WO-26043" });
  const pt = d.objects[0];
  assert.deepEqual([o.get(rq).state, o.get(rq).permitId, o.get(pt).workOrderId], ["issued", pt, "WO-26043"]);
  assert.equal(s.actions.reverse(d.id, as(s, "P-009")).status, "done");
  assert.deepEqual([o.get(rq).state, o.get(rq).permitId ?? null], ["requested", null]);
  // an asset no shift supervisor may see: nobody to tell, so no request
  o.upsert({ id: "AST-30819", type: "Asset", minClearance: "engineer" });
  assert.match(s.actions.invoke({ action: "request_permit", params: { assetId: "AST-30819" }, actor: as(s, "P-002") }).reason, /no shift supervisor can see RWP-A/);
});

const withServer = async (s, fn) => {
  const { createServer } = await import("@novatek/server/server.mjs"), srv = createServer(s);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const call = async (path, { as = "P-028", method = "GET", body } = {}) => {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method, headers: { "x-acting-user": as, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  try { await fn(call); } finally { srv.close(); }
};

test("C4 (G6): a board raises an issue linked to a part and a work order, and requests a permit, both carded", async () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const board = act(s, "P-028", "create_board", { originId: HLPB }).objects[0];
  const part = o.list("Part", (p) => p.assetId === HLPB)[0].id;
  await withServer(s, async (call) => {
    const r = await call(`/api/boards/${board}/act`, { method: "POST", body: { action: "raise_issue", title: "sleeve scored", assetId: HLPB, partId: part, workOrderId: "WO-26043" } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual([o.get(r.json.made).partId, o.get(r.json.made).workOrderId], [part, "WO-26043"]);
    assert.ok(r.json.cards.some((c) => c.id === r.json.cardId && c.ref.ids[0] === r.json.made));
    const q = await call(`/api/boards/${board}/act`, { method: "POST", body: { action: "request_permit", title: "rings and sleeves", assetId: HLPB, workOrderId: "WO-26043" } });
    assert.equal(q.status, 200, JSON.stringify(q.json));
    assert.deepEqual([o.get(q.json.made).type, o.get(q.json.made).note], ["PermitRequest", "rings and sleeves"]);
    // a part or work order of another asset is refused
    const other = o.list("Part", (p) => p.assetId === "AST-30819")[0].id;
    const bad = await call(`/api/boards/${board}/act`, { method: "POST", body: { action: "raise_issue", title: "x", assetId: HLPB, partId: other } });
    assert.equal(bad.status, 400);
    assert.match(bad.json.error, /is not on this asset/);
    assert.equal((await call(`/api/boards/${board}/act`, { method: "POST", body: { action: "schedule_work", title: "x", assetId: HLPB } })).status, 400);
  });
});

test("C4 (G6): the Raise dialog offers Request permit, a part and a work order; a work-order card offers Assign", async () => {
  const { readFileSync } = await import("node:fs");
  const board = readFileSync(new URL("../web/board.js", import.meta.url), "utf8");
  const dlg = board.slice(board.indexOf('id="bact"'), board.indexOf('id="badd"'));
  assert.match(dlg, /<option value="request_permit">Request permit<\/option>/);
  assert.match(dlg, /name="part"/);
  assert.match(dlg, /name="wo"/);
  const act = board.slice(board.indexOf("async function openAct"), board.indexOf("function renderAssessment"));
  assert.match(act, /\/context\?level=/);
  assert.match(act, /partId: f\.part\.value \|\| null, workOrderId: f\.wo\.value \|\| null/);
  const { canAssign } = await import("../web/board.js");
  assert.equal(canAssign([{ object: { type: "WorkOrder", state: "open" } }]), true);
  assert.equal(canAssign([{ object: { type: "WorkOrder", state: "closed" } }]), false);
  assert.equal(canAssign([{ object: { type: "WorkOrder", state: "open" } }, { object: { type: "WorkOrder", state: "open" } }]), false);
  assert.match(board, /\/api\/actions\/schedule_work/);
});

// ---- C5 (G8): the OEM chapters are searchable and citable ----
test("C5 (G8): documents about an asset find its make and model's OEM chapters; a cite is labelled with the chapter", async () => {
  const s = await synced(), o = s.ont, tech = { id: "P-028", clearance: "technician" };
  const { createKgTools } = await import("../src/kg/tools.mjs"), { createMemoryBackend } = await import("@novatek/core/kg/backend-memory.mjs");
  const { citationsIn } = await import("../src/site-agent.mjs");
  const tools = createKgTools({ backend: createMemoryBackend(s), ont: o, tel: s.tel, crosswalk: {} }), run = (n, i) => tools.find((t) => t.name === n).run(i, tech);
  const torque = (await run("documents", { aboutId: "HLP-B", q: "torque split-joint" })).items;
  assert.ok(torque.some((x) => x.cite === "DOC-ODOO-6#c01" && /560 N·m/.test(x.snippet)), JSON.stringify(torque.map((x) => x.cite)));
  assert.ok((await run("documents", { aboutId: "HLP-B", q: "sleeve shaft fit" })).items.some((x) => x.cite === "DOC-ODOO-5#c01"));
  // another make and model's chapters are not about it
  assert.ok(!(await run("documents", { aboutId: VALVE, q: "torque" })).items.some((x) => x.documentId === "DOC-ODOO-6"));
  assert.equal((await run("read", { chunkId: "DOC-ODOO-6#c01" })).heading, "Hydrava HSC 350-500 manual, chapter 7: torque table");
  assert.deepEqual(citationsIn(o.view(tech), "Torque to 560 N·m [DOC-ODOO-6#c01]."), [{ id: "DOC-ODOO-6#c01", label: "Hydrava HSC 350-500 manual, chapter 7: torque table" }]);
  // asset_context names the chapters, so both agents know what to read
  const ctx = (await run("asset_context", { asset: "HLP-B" }));
  assert.deepEqual(ctx.manual.map((m) => m.cite), ["DOC-ODOO-3#c01", "DOC-ODOO-4#c01", "DOC-ODOO-5#c01", "DOC-ODOO-6#c01", "DOC-ODOO-7#c01"]);
});

test("C5 (G8): the Copilot answers torque and fit questions from the OEM chapter, cited and labelled, and gives Claude the chapter", async () => {
  const s = await synced(), { createCopilot } = await import("../src/copilot.mjs"), calls = [];
  const cop = createCopilot({ ont: s.ont, tel: s.tel, actions: s.actions, runtime: s.runtime, llm: async (a) => { calls.push(a); return null; } });
  const ses = cop.open({ assetId: HLPB, user: { id: "P-028", clearance: "technician" } });
  const r = await ses.ask("What torque for the casing split-joint nuts?");
  assert.match(r.answer, /560 N·m, three passes/);
  assert.deepEqual(r.citations, [{ id: "DOC-ODOO-6#c01", label: "Hydrava HSC 350-500 manual, chapter 7: torque table" }]);
  assert.ok(calls.at(-1).context.manual.some((m) => m.cite === "DOC-ODOO-6#c01" && /560 N·m/.test(m.text)));
  const fit = await ses.ask("What is the fit of the sleeve on the shaft?");
  assert.match(fit.answer, /H7\/g6/);
  assert.ok(fit.citations.some((c) => c.id === "DOC-ODOO-5#c01"));
});

// ---- C6 (G7): SOP v4 released in the app ----
test("C6 (G7): the holder adopts rev D, the works manager is told and releases v4, and the procedure card then shows v4", async () => {
  const s = await synced(), o = s.ont, mgr = o.list("Person", (p) => p.role === "works_manager")[0].id;
  const { applyOp } = await import("../src/boards.mjs");
  const board = o.get(act(s, "P-028", "create_board", { originId: HLPB }).objects[0]);
  const card = { kind: "procedure", ref: { ids: ["PRC-CENTRIFUGAL_PUMP-v3", HLPB] } };
  await withServer(s, async (call) => {
    const sug = (await call("/api/suggestions", { as: "P-002" })).json.find((x) => x.signal === "odoo-sop");
    const made = await call("/api/actions/propose_procedure_version", { as: "P-002", method: "POST", body: { params: sug.proposal } });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    const v4 = made.json.decision.objects[0];
    assert.equal((await call("/api/actions/accept_suggestion", { as: "P-002", method: "POST", body: { params: { suggestionId: sug.id } } })).status, 200);
    const told = (await call("/api/me/notifications", { as: mgr })).json.find((n) => n.aboutId === v4);
    assert.equal(told.aboutType, "Procedure");
    assert.match(told.message, /proposed .* v4: .*release it from Work, Procedures/i);
    assert.ok((await call("/api/procedures", { as: mgr })).json.some((p) => p.id === v4 && p.state === "draft"));
    assert.equal((await call("/api/actions/release_procedure", { as: "P-002", method: "POST", body: { params: { procedureId: v4 } } })).status, 403);
    assert.equal((await call("/api/actions/release_procedure", { as: mgr, method: "POST", body: { params: { procedureId: v4 } } })).status, 200);
    const ctx = (await call(`/api/assets/${HLPB}/context?level=technician`)).json;
    assert.deepEqual([ctx.procedure.id, ctx.procedure.version], [v4, 4]);
    assert.ok(ctx.procedure.steps.some((st) => /upper casing \(410 kg\)/.test(st.text)));
  });
  // a v3 card already on a board still fits and renders the current release (Phase B ruling 9)
  assert.equal(applyOp(o, board, { op: "add_card", card }, { actor: { id: "P-028", clearance: "technician" }, at: "2026-10-14T06:00:00Z", version: board.version }).cards.at(-1).kind, "procedure");
  const { chipCard } = await import("../web/board-agent.js"), { assetContext } = await import("../src/agents.mjs");
  assert.deepEqual(chipCard("sop", assetContext(o, { id: "P-028", clearance: "technician" }, HLPB)).ref.ids, ["PRC-CENTRIFUGAL_PUMP-v4", HLPB]);
  // a notification about a procedure or an asset opens its page
  const { notificationsHtml } = await import("../web/board-comments.js");
  const html = notificationsHtml([{ message: "m", aboutId: "PRC-CENTRIFUGAL_PUMP-v4", aboutType: "Procedure", at: "2026-10-14T06:00:00Z" }, { message: "n", aboutId: HLPB, aboutType: "Asset", at: "2026-10-14T06:00:00Z" }], (x) => String(x));
  assert.match(html, /href="#\/procedure\/PRC-CENTRIFUGAL_PUMP-v4"/);
  assert.match(html, new RegExp(`href="#/asset/${HLPB}"`));
});

// ---- review round 1 (Phase C) ----
test("C review 1, M-1: a board links no work order private to the actor; M-3: closing a closed work order keeps its date", async () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const board = act(s, "P-008", "create_board", { originId: HLPB }).objects[0];
  o.upsert({ id: "WO-PRIV", type: "WorkOrder", assetId: HLPB, title: "private", state: "open", audience: ["P-008"] });
  await withServer(s, async (call) => {
    const r = await call(`/api/boards/${board}/act`, { as: "P-008", method: "POST", body: { action: "raise_issue", title: "x", assetId: HLPB, workOrderId: "WO-PRIV" } });
    assert.equal(r.status, 400, JSON.stringify(r.json));
  });
  const done = o.list("WorkOrder", (w) => w.state === "closed" && w.closed)[0];
  act(s, "P-009", "update_work_order", { workOrderId: done.id, patch: { state: "closed" } });
  assert.equal(o.get(done.id).closed, done.closed);
});

test("C review 1, B2: the Copilot shows a citation's label with its id", async () => {
  const { readFileSync } = await import("node:fs");
  const app = readFileSync(new URL("../web/app.js", import.meta.url), "utf8");
  assert.match(app, /r\.citations\.map\(\(c\) => citeText\(c\)\)/);
});
