// Plan phase A2, review round 1: each finding reproduced against the Riverbend emulator (seed 11) on port 0 and
// createSystem({ seed: 7 }), then held.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { syncFromOdoo, odooWriteBack } from "../src/odoo-sync.mjs";
import { createSystem } from "../src/system.mjs";
import { createServer, odooFor } from "@novatek/server/server.mjs";
import { saveState, loadState } from "../src/state.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { specId } from "@novatek/core/harness.mjs";

const servers = [];
after(() => servers.forEach((s) => s.close()));
async function emulator(prep = () => {}, fetchFn) {
  const data = generateOdoo();
  prep(data);
  const srv = createOdooServer(data);
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  servers.push(srv);
  const url = `http://127.0.0.1:${srv.address().port}`;
  const odoo = connectOdoo({ url, db: "riverbend", login: "admin", key: apiKey("admin"), ...(fetchFn ? { fetch: fetchFn } : {}) });
  return { data, url, odoo, rec: (model, pred) => data.models[model].records.find(pred), recs: (model) => data.models[model].records };
}
const person = (sys, id) => ({ kind: "person", id, clearance: sys.ont.get(id).clearance, role: sys.ont.get(id).role });
const synced = async (prep) => { const emu = await emulator(prep), sys = createSystem({ seed: 7 }); await syncFromOdoo(sys, emu.odoo); return { emu, sys }; };

test("C1: an Odoo document's chunks are hidden wherever the document is (HTTP, KG read, search)", async () => {
  const { sys } = await synced(), o = sys.ont, tech = { id: "P-028", clearance: "technician" }, tv = o.view(tech);
  const chunks = o.list("Chunk", (c) => c.prov?.source === "ODOO");
  assert.ok(chunks.length >= 112);
  for (const c of chunks) if (tv.get(c.id)) assert.ok(tv.get(c.documentId), `${c.id} is seen without ${c.documentId}`);
  const named = ["DOC-ODOO-45#c01", "DOC-ODOO-46#c01", "DOC-ODOO-53#c01"]; // the CHL-A, CHL-B and GEN-1 isolation lists
  const srv = createServer(sys);
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  servers.push(srv);
  const read = createKgTools({ backend: createMemoryBackend(sys), ont: o, tel: sys.tel, crosswalk: {} }).find((t) => t.name === "read");
  for (const id of named) {
    assert.ok(o.get(id) && !tv.get(o.get(id).documentId), id);
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/objects/${encodeURIComponent(id)}`, { headers: { "x-acting-user": "P-028" } });
    assert.notEqual(res.status, 200, `${id} over HTTP`);
    assert.notEqual((await read.run({ chunkId: id }, tech)).found, true, `${id} through read`);
    assert.deepEqual(tv.search(id), [], `${id} through search`);
  }
});

test("I1: links people made to synced objects survive two restarts with saved state", async () => {
  const emu = await emulator(), dir = mkdtempSync(path.join(tmpdir(), "wwos-odoo-")), file = path.join(dir, "state.json");
  try {
    let sys = createSystem({ seed: 7 });
    await syncFromOdoo(sys, emu.odoo);
    const planner = person(sys, "P-004"), valve = "AST-VLV-15AA01-inlet";
    assert.equal(sys.actions.invoke({ action: "update_work_order", params: { workOrderId: "WO-MR-2025-0001", patch: { title: "Ours now" } }, actor: planner }).status, "done");
    const wo = sys.actions.invoke({ action: "create_work_order", params: { assetId: valve, title: "valve job" }, actor: planner }).decision.objects[0];
    const draft = sys.actions.invoke({ action: "draft_document", params: { kind: "note", title: "about a synced work order", body: "x", aboutId: "WO-MR-2025-0002" }, actor: planner }).decision.objects[0];
    const out = (s, id, rel) => s.ont.links(id, { rel, dir: "out" }).map((l) => l.to);
    for (const n of [1, 2]) {
      saveState(file, sys);
      sys = createSystem({ seed: 7, state: loadState(file, 7) });
      await syncFromOdoo(sys, emu.odoo);
      assert.deepEqual(out(sys, wo, "TARGETS"), [valve], `restart ${n}: the new work order's TARGETS`);
      assert.deepEqual(out(sys, draft, "ABOUT"), ["WO-MR-2025-0002"], `restart ${n}: the draft's ABOUT`);
      assert.deepEqual(out(sys, "WO-MR-2025-0001", "TARGETS"), ["AST-30819"], `restart ${n}: a changed synced work order keeps the sync's TARGETS`);
      assert.equal(sys.ont.get("WO-MR-2025-0001").title, "Ours now");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("I2: a loopback URL with no key and no emulator shipped logs one line and starts as today", async () => {
  const sys = createSystem({ seed: 7 }), logs = [];
  const missing = () => import("../emulators/odoo/not-shipped.mjs"); // the image has no emulators/ folder
  const r = await odooFor(sys, { WWOS_ODOO_URL: "http://localhost:8069" }, { log: (l) => logs.push(String(l)), emulator: missing });
  assert.equal(r, null);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /Odoo sync failed.*Cannot find module/);
});

test("I3: undo, cancel and reopen of what WaterOS made reach Odoo; a seed work order's close does too (G1b)", async () => {
  const { emu, sys } = await synced(), logs = [];
  const wb = odooWriteBack(sys, emu.odoo, { log: (l) => logs.push(String(l)) });
  const planner = person(sys, "P-004"), stage = (n) => emu.rec("maintenance.stage", (s) => s.name === n).id;
  const req = (name) => emu.rec("maintenance.request", (r) => r.name === name);
  // undo a create: the request is cancelled
  const mk = sys.actions.invoke({ action: "create_work_order", params: { assetId: "AST-85704", title: "Undo me" }, actor: planner });
  const undone = mk.decision.objects[0];
  await wb.pending();
  assert.equal(req(undone).stage_id, stage("New Request"));
  assert.equal(sys.actions.reverse(mk.decision.id, planner).status, "done");
  await wb.pending();
  assert.equal(req(undone).stage_id, stage("Cancelled"));
  // a reverted close moves the stage back
  const woId = sys.actions.invoke({ action: "create_work_order", params: { assetId: "AST-85704", title: "Close and reopen" }, actor: planner }).decision.objects[0];
  const close = sys.actions.invoke({ action: "update_work_order", params: { workOrderId: woId, patch: { state: "closed" } }, actor: planner });
  await wb.pending();
  assert.equal(req(woId).stage_id, stage("Done"));
  assert.equal(sys.actions.reverse(close.decision.id, planner).status, "done");
  await wb.pending();
  assert.equal(req(woId).stage_id, stage("New Request"));
  // a released reservation cancels its moves, so the quants unreserve
  const part = sys.ont.list("Part", (p) => p.assetId === "AST-85704" && p.stockItemId && p.stock > 0)[0];
  const prod = emu.rec("product.product", (p) => p.default_code === part.stockItemId);
  const reserved = () => emu.recs("stock.quant").filter((q) => q.product_id === prod.id).reduce((a, q) => a + q.reserved_quantity, 0);
  const r0 = reserved();
  const rs = sys.actions.invoke({ action: "reserve_parts", params: { partIds: [part.id], workOrderId: woId }, actor: planner });
  await wb.pending();
  assert.equal(reserved(), r0 + 1);
  assert.equal(sys.actions.reverse(rs.decision.id, planner).status, "done");
  await wb.pending();
  assert.deepEqual(emu.recs("stock.move").filter((m) => m.reference === `WWOS/${rs.decision.objects[0]}`).map((m) => m.state), ["cancel"]);
  assert.equal(reserved(), r0);
  // a seed work order (WO-260xx) is linked to Odoo's request of its name: closing it here sets Done there (Phase G1b review I3)
  const seed = sys.ont.list("WorkOrder", (w) => /^WO-260\d\d$/.test(w.id) && !["closed", "cancelled"].includes(w.state))[0];
  assert.notEqual(req(seed.id).stage_id, stage("Done"));
  assert.equal(sys.actions.invoke({ action: "update_work_order", params: { workOrderId: seed.id, patch: { state: "closed" } }, actor: planner }).status, "done");
  await wb.pending();
  assert.equal(req(seed.id).stage_id, stage("Done"));
  assert.deepEqual(logs, []);
});

test("write-back: a create lost while Odoo is down is sent at the next start, and never twice", async () => {
  const emu = await emulator(), sys = createSystem({ seed: 7 }), logs = [];
  const down = odooWriteBack(sys, connectOdoo({ url: "http://127.0.0.1:9", db: "riverbend", login: "admin", key: apiKey("admin"), timeoutMs: 500 }), { log: (l) => logs.push(String(l)) });
  const woId = sys.actions.invoke({ action: "create_work_order", params: { assetId: "AST-85704", title: "Made while Odoo was down" }, actor: person(sys, "P-004") }).decision.objects[0];
  await down.pending();
  assert.equal(logs.length, 1);
  assert.equal(emu.rec("maintenance.request", (r) => r.name === woId), undefined);
  const up = odooWriteBack(sys, emu.odoo, { log: (l) => logs.push(String(l)) });
  up.catchUp();
  await up.pending();
  up.catchUp(); // a request with that name exists: skipped
  await up.pending();
  assert.equal(emu.recs("maintenance.request").filter((r) => r.name === woId).length, 1);
  assert.equal(logs.length, 1);
});

test("I4: SOP rev D becomes one open suggestion per c-author holder; the holder proposes v4 as themselves", async () => {
  const { emu, sys } = await synced(), o = sys.ont;
  assert.ok(!o.get("PRC-CENTRIFUGAL_PUMP-v4"));
  assert.ok(!o.list("Decision", (d) => d.actorId === "P-002" || d.action === "propose_procedure_version").length);
  const holders = [...new Set(o.list("Competency", (c) => c.competency === "c-author" && c.validTo >= sys.tel.now().slice(0, 10)).map((c) => c.personId))].filter((id) => o.get(id).orgId !== "ORG-NOVATEK"); // the plant's authors
  assert.deepEqual(holders.sort(), ["P-002", "P-003"]);
  const open = (id) => o.list("Suggestion", (s) => s.personId === id && s.state === "open" && s.signal === "odoo-sop");
  const sopD = o.list("Document", (d) => d.prov?.source === "ODOO" && d.kind === "SOP" && d.revision === "D")[0];
  for (const id of holders) {
    assert.equal(open(id).length, 1, id);
    const s = open(id)[0];
    assert.equal(s.title, "SOP rev D for the centrifugal pump is in the CMMS; review it and propose v4");
    assert.deepEqual(s.evidence, [sopD.id]);
    assert.deepEqual(s.audience, [id]);
    assert.equal(s.proposal.procedureId, "PRC-CENTRIFUGAL_PUMP-v3");
    assert.equal(s.proposal.steps.length, 15);
  }
  const made = sys.audit.all().filter((e) => e.action === "suggest_procedure_review");
  assert.deepEqual(made.map((e) => [e.actor, e.actorKind]), [["ODOO", "system"]]);
  // a resync makes no second suggestion
  await syncFromOdoo(sys, emu.odoo);
  for (const id of holders) assert.equal(o.list("Suggestion", (s) => s.personId === id && s.signal === "odoo-sop").length, 1);
  // the holder adopts it: the proposal is theirs, signed in as they are
  const s = open("P-002")[0], who = { ...person(sys, "P-002"), signedIn: "p002@riverbend.example" };
  const r = sys.actions.invoke({ action: "propose_procedure_version", params: s.proposal, actor: who });
  assert.equal(r.status, "done", r.reason);
  assert.deepEqual([r.decision.actorId, r.decision.actorKind], ["P-002", "person"]);
  assert.equal(sys.audit.all().find((e) => e.ref === r.decision.id).signedIn, "p002@riverbend.example");
  assert.equal(sys.actions.invoke({ action: "accept_suggestion", params: { suggestionId: s.id }, actor: who }).status, "done");
  const v4 = o.get("PRC-CENTRIFUGAL_PUMP-v4");
  assert.deepEqual([v4.state, v4.proposedBy, v4.steps.length], ["draft", "P-002", 15]);
  assert.match(v4.reason, /odoo:\/\/documents\.document\/\d+/);
  assert.equal(v4.steps[1].requires.permit, false); // rev D: readings with the pump running, before the permit
  assert.equal(v4.steps[2].requires.permit, true);
  assert.equal(o.get("PRC-CENTRIFUGAL_PUMP-v3").state, "released");
  // once proposed, a resync suggests nothing more
  await syncFromOdoo(sys, emu.odoo);
  assert.equal(o.list("Suggestion", (x) => x.signal === "odoo-sop").length, 2);
});

test("minor: one authenticate per connection", async () => {
  let auths = 0;
  const emu = await emulator(undefined, (u, init) => { if (JSON.parse(init.body).params.service === "common") auths++; return fetch(u, init); });
  await syncFromOdoo(createSystem({ seed: 7 }), emu.odoo);
  assert.equal(auths, 1);
});

test("minor: every imported free text is scrubbed, a retired person's surname alone too", async () => {
  const { sys } = await synced((data) => {
    const recs = (m) => data.models[m].records;
    Object.assign(recs("maintenance.request").find((r) => r.name === "MR/2025/0001"), { x_subject: "Ask Johan Coetzee how he set the seal" });
    Object.assign(recs("maintenance.request").find((r) => r.name === "MR/2025/0002"), { x_subject: "Coetzee's old trick on the coupling" });
    const sop = recs("documents.document").find((d) => d.x_kind === "SOP" && d.x_status === "current" && Array.isArray(d.x_steps) && d.x_steps.length);
    sop.x_steps[0] = { ...sop.x_steps[0], text: `${sop.x_steps[0].text} (as Johan showed us)` };
  });
  const o = sys.ont;
  assert.equal(o.get("WO-MR-2025-0001").title, "Ask [withheld] how he set the seal");
  assert.equal(o.get("WO-MR-2025-0002").title, "[withheld]'s old trick on the coupling");
  const sug = o.list("Suggestion", (s) => s.signal === "odoo-sop");
  assert.ok(sug.length && sug.every((s) => !/Johan|Coetzee/.test(JSON.stringify(s)) && /\[withheld\]/.test(s.proposal.steps[0].text)));
});

test("minor: a URL's user and password are in no log line", async () => {
  const sys = createSystem({ seed: 7 }), logs = [];
  await odooFor(sys, { WWOS_ODOO_URL: "http://ops:hunter2@127.0.0.1:9", WWOS_ODOO_KEY: "k" }, { log: (l) => logs.push(String(l)) });
  assert.equal(logs.length, 1);
  assert.ok(!logs.some((l) => /hunter2|ops:/.test(l)), logs[0]);
});

test("minor: an agent run reads connector:cmms through its own view", async () => {
  const { sys } = await synced(), seen = {};
  sys.runtime.register({ name: "CMMS Reader", version: 1, tools: [], autonomy: {} }, (ctx) => { seen[ctx.who] = ctx.connector("cmms").documents("INVESTIGATION").length; });
  sys.ont.upsert({ id: specId("CMMS Reader"), type: "AgentSpec", name: "CMMS Reader", reads: [{ source: "connector:cmms" }] });
  for (const id of ["P-028", "P-001"]) {
    const run = sys.runtime.run("CMMS Reader", { actingUser: person(sys, id) });
    assert.equal(run.status, "completed", run.error);
    assert.ok(run.sources.some((s) => s.id === "connector:cmms"));
  }
  assert.deepEqual(seen, { "P-028": 0, "P-001": 3 });
});
