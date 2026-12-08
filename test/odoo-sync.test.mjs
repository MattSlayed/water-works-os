// WaterOS <-> Odoo (plan phase A2): the one-way sync, the connector reads, the boot switch and the write-back, against
// the Riverbend emulator (seed 11) on port 0 and createSystem({ seed: 7 }).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { syncFromOdoo, odooWriteBack } from "../src/odoo-sync.mjs";
import { createSystem } from "../src/system.mjs";
import { odooFor } from "@novatek/server/server.mjs";

const servers = [];
after(() => servers.forEach((s) => s.close()));
async function emulator() {
  const data = generateOdoo(), srv = createOdooServer(data);
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  servers.push(srv);
  const url = `http://127.0.0.1:${srv.address().port}`;
  const odoo = connectOdoo({ url, db: "riverbend", login: "admin", key: apiKey("admin") });
  return { data, url, odoo, rec: (model, pred) => data.models[model].records.find(pred), recs: (model) => data.models[model].records };
}
const person = (sys, id) => ({ kind: "person", id, clearance: sys.ont.get(id).clearance, role: sys.ont.get(id).role });
const odooMade = (o) => o.prov?.source === "ODOO";

// one synced system shared by the read-only tests
let shared;
const synced = async () => {
  if (shared) return shared;
  const emu = await emulator(), sys = createSystem({ seed: 7 }), logs = [];
  const result = await syncFromOdoo(sys, emu.odoo, { log: (l) => logs.push(l) });
  return (shared = { emu, sys, result, logs });
};

test("work orders: the 44 seeded ones keep their ids and are only filled in; the rest arrive as WO-MR-…", async () => {
  const { sys, emu } = await synced(), o = sys.ont;
  const wo = o.get("WO-26042");
  assert.equal(wo.failureCode, "SEAL-LEAK");
  assert.match(wo.rootCause, /flush line partly blocked/i);
  assert.equal(wo.title, "HLP-B: replaced mechanical seal");
  assert.equal(wo.prov.source, "SYNTH-ERP"); // a filled seed object keeps its seed provenance
  assert.equal(o.list("WorkOrder", (w) => /^WO-260\d\d$/.test(w.id)).length, 44);
  const mr = o.get("WO-MR-2025-0001"), src = emu.rec("maintenance.request", (r) => r.name === "MR/2025/0001");
  assert.equal(mr.type, "WorkOrder");
  assert.deepEqual([mr.kind, mr.state, mr.assetId, mr.title, mr.planned], ["PM", "closed", "AST-30819", src.x_subject, "2025-04-18"]);
  assert.equal(mr.prov.source, "ODOO");
  assert.equal(mr.prov.source_uri, "odoo://maintenance.request/1");
  assert.match(mr.prov.source_version, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/); // the record's write_date
  assert.ok(o.links(mr.id, { rel: "TARGETS", dir: "out" }).some((l) => l.to === "AST-30819"));
  assert.equal(o.list("WorkOrder", odooMade).length, 318 - 44);
  // the retired millwright is not a WaterOS person: his name is withheld from every imported text
  const johan = o.list("WorkOrder", (w) => /Nobody wrote down how/.test(w.notes || ""))[0];
  assert.match(johan.notes, /\[withheld\] always did these/);
  assert.ok(!o.list(null, odooMade).some((x) => /Johan/.test(JSON.stringify(x))));
});

test("as-found readings arrive as unnamed AsFound summaries", async () => {
  const { sys } = await synced(), o = sys.ont;
  const af = o.get("AF-WO-26005");
  assert.equal(af.type, "AsFound");
  assert.deepEqual([af.workOrderId, af.assetId, af.failureCode], ["WO-26005", "AST-85704", "VIB-HIGH"]);
  assert.deepEqual(af.readings.find((r) => r.key === "diametral-clearance"), { key: "diametral-clearance", value: 0.484, specId: "SPC-HLP-B-diametral-clearance" });
  assert.ok(o.links(af.id, { rel: "FOR", dir: "out" }).some((l) => l.to === "WO-26005"));
  const json = JSON.stringify(af);
  for (const p of o.list("Person")) assert.ok(!json.includes(p.id) && !json.includes(p.name), `${p.id} in ${af.id}`);
  assert.ok(o.list("AsFound").length > 200);
});

test("stock: a StockItem per product, on-hand from the quants, parts matched through the equipment BOM", async () => {
  const { sys, emu } = await synced(), o = sys.ont;
  const prod = emu.rec("product.product", (p) => p.default_code === "STK-4112");
  const quants = emu.recs("stock.quant").filter((q) => q.product_id === prod.id);
  const si = o.get("STK-4112");
  assert.equal(si.type, "StockItem");
  assert.equal(si.onHand, quants.reduce((a, q) => a + q.quantity, 0));
  assert.equal(si.reserved, quants.reduce((a, q) => a + q.reserved_quantity, 0));
  assert.deepEqual([si.bin, si.leadDays, si.supplierName], ["WH/Stores/A-03-1", 35, "Hydrava (Pty) Ltd"]);
  assert.equal(o.get("STK-4102").supplierId, "SUP-01"); // Vaal Pump & Valve is the ERP's SUP-01
  assert.equal(o.list("StockItem").length, 34);
  assert.equal(o.get("PRT-HLP-B-13").stockItemId, "STK-4112");
  // the old codes collide across families: a blower part listed as STK-4108 is the relief valve, not the pump sleeve
  assert.deepEqual([o.get("PRT-BLW-A-09").erpNo, o.get("PRT-BLW-A-09").stockItemId], ["STK-4108", "STK-4208"]);
  assert.deepEqual([o.get("PRT-DP-1-09").erpNo, o.get("PRT-DP-1-09").stockItemId], ["STK-4108", "STK-4308"]);
  assert.equal(o.get("PRT-HLP-B-09").stockItemId, "STK-4108");
  assert.equal(o.get("PRT-HLP-B-01").stockItemId, undefined); // a baseplate is not a stocked spare
});

test("valves: 48 Assets bound to their Valve plant items, in the valve's zone", async () => {
  const { sys } = await synced(), o = sys.ont;
  const valves = o.list("Asset", (a) => a.id.startsWith("AST-VLV-"));
  assert.equal(valves.length, 48);
  for (const v of valves) {
    const item = o.get(v.positionId);
    assert.equal(item?.type, "Valve", v.id);
    assert.equal(v.zoneId, item.zoneId);
    assert.equal(v.positionTag, item.tag);
  }
  const outlet = o.get("AST-VLV-15AA01-outlet");
  assert.deepEqual([outlet.template, outlet.positionId], ["valve_control", "PM-RB-A:VLV-15AA01-outlet"]);
});

test("documents are chunked into the KG, SOP rev D is put to the c-author holders and isolation points come per equipment", async () => {
  const { sys } = await synced(), o = sys.ont;
  const docs = o.list("Document", odooMade);
  assert.equal(docs.length, 112);
  const sopD = docs.find((d) => d.kind === "SOP" && d.revision === "D");
  assert.equal(sopD.template, "centrifugal_pump");
  const chunks = o.links(sopD.id, { rel: "HAS_CHUNK", dir: "out" }).map((l) => o.get(l.to));
  assert.ok(chunks.length >= 1 && chunks.every((c) => c.type === "Chunk" && c.documentId === sopD.id));
  assert.match(chunks.map((c) => c.text).join(" "), /upper casing/);
  assert.equal(docs.find((d) => d.kind === "SOP" && d.revision === "C").status, "superseded");
  // the sync proposes nothing itself: each c-author holder is asked to (ruling 13; the adoption is in test/odoo-review-1)
  assert.ok(!o.get("PRC-CENTRIFUGAL_PUMP-v4"));
  assert.equal(o.get("PRC-CENTRIFUGAL_PUMP-v3").state, "released");
  assert.deepEqual(o.list("Suggestion", (s) => s.signal === "odoo-sop").map((s) => [s.personId, s.evidence[0]]).sort(), [["P-002", sopD.id], ["P-003", sopD.id]]);
  const isp = o.list("IsolationPoint", (p) => p.assetId === "AST-85704").sort((a, b) => a.order - b.order);
  assert.ok(isp.length >= 6);
  assert.equal(isp[0].id, "ISP-HLP-B-01");
  assert.ok(isp.some((p) => /seal-flush/i.test(p.point)));
  assert.equal(o.list("IsolationPoint").length, 353);
});

test("permits, HSE events and competencies; clearance holds for a technician", async () => {
  const { sys, emu } = await synced(), o = sys.ont;
  const p = o.get("PTW-1001");
  assert.deepEqual([p.type, p.state], ["Permit", "closed"]);
  // the applier is kept as a WaterOS person id (or null), never an Odoo employee id, so a second person verifies (Phase G2 review)
  assert.ok(p.isolations.length && p.isolations.every((i) => i.appliedBy === null || o.get(i.appliedBy)?.type === "Person"));
  assert.ok(!("issuerId" in p));
  assert.deepEqual([o.get("PTW-0412").state, o.get("PTW-0412").holderId], ["open", "P-031"]);
  assert.equal(o.list("HseEvent").length, 13);
  const hse = o.get("HSE-2026-001");
  assert.equal(hse.minClearance, "supervisor");
  assert.ok(!/P-0\d\d/.test(JSON.stringify(hse)));
  const tech = o.view({ id: "P-028", clearance: "technician" }), sup = o.view({ id: "P-008", clearance: "supervisor" });
  assert.equal(tech.list("HseEvent").length, 0);
  assert.ok(sup.list("HseEvent").length > 0);
  const inv = o.list("Document", (d) => d.kind === "INVESTIGATION");
  assert.equal(inv.length, 3);
  assert.equal(tech.list("Document", (d) => d.kind === "INVESTIGATION").length, 0);
  assert.equal(tech.list("Chunk", (c) => inv.some((d) => d.id === c.documentId)).length, 0);
  assert.equal(tech.search("HSE-2026").length, 0);
  // HR is the system of record for expiries: every matched competency carries Odoo's
  const person = new Map(emu.recs("hr.employee").map((e) => [e.id, e.x_wwos_person]));
  const key = new Map(emu.recs("hr.skill").map((s) => [s.id, s.x_key]));
  let matched = 0;
  for (const s of emu.recs("hr.employee.skill")) {
    const c = o.list("Competency", (c) => c.personId === person.get(s.employee_id) && c.competency === key.get(s.skill_id))[0];
    if (c) { matched++; assert.equal(c.validTo, s.x_expiry, c.id); }
  }
  assert.ok(matched > 50);
});

test("idempotent: a second sync changes nothing, and sync writes are not saved state", async () => {
  const { sys, emu, result } = await synced();
  assert.ok(result.changed > 1000);
  let events = 0;
  sys.ont.on(() => events++);
  const again = await syncFromOdoo(sys, emu.odoo);
  assert.equal(again.changed, 0);
  assert.equal(events, 0);
  const saved = sys.changes();
  assert.ok(!saved.objects.some((x) => odooMade(x) && x.type !== "Suggestion"));
  assert.ok(!saved.objects.some((x) => x.id === "WO-26042" || x.id === "STK-4112"));
  // the suggestions are saved, for people to answer, with Odoo's provenance (review round 2, M8)
  assert.equal(saved.objects.filter((x) => x.signal === "odoo-sop" && odooMade(x)).length, 2);
});

test("one way: WaterOS changes are never overwritten; Odoo changes to what the sync made are pulled", async () => {
  const emu = await emulator(), sys = createSystem({ seed: 7 });
  const planner = person(sys, "P-004");
  assert.equal(sys.actions.invoke({ action: "update_work_order", params: { workOrderId: "WO-26043", patch: { title: "Vibration survey, moved" } }, actor: planner }).status, "done");
  await syncFromOdoo(sys, emu.odoo);
  const w43 = sys.ont.get("WO-26043");
  assert.equal(w43.title, "Vibration survey, moved");
  assert.ok(!("notes" in w43) && !("requested" in w43)); // changed in WaterOS, so not even filled in
  assert.equal(sys.actions.invoke({ action: "update_work_order", params: { workOrderId: "WO-MR-2025-0001", patch: { title: "Ours now" } }, actor: planner }).status, "done");
  const id = (name) => emu.rec("maintenance.request", (r) => r.name === name).id;
  await emu.odoo.call("maintenance.request", "write", [[id("MR/2025/0001"), id("MR/2025/0002")], { x_failure_code: "BRG-WEAR" }]);
  const r = await syncFromOdoo(sys, emu.odoo);
  assert.equal(r.byType.WorkOrder, 1); // the two as-found summaries are Odoo's, so they follow too
  assert.ok(Object.keys(r.byType).every((t) => ["WorkOrder", "AsFound"].includes(t)));
  assert.equal(sys.ont.get("WO-MR-2025-0002").failureCode, "BRG-WEAR");
  assert.equal(sys.ont.get("WO-MR-2025-0001").title, "Ours now");
  assert.notEqual(sys.ont.get("WO-MR-2025-0001").failureCode, "BRG-WEAR");
});

test("every start-of-shift agent runs clean after a sync", async () => {
  const { sys } = await synced();
  const SYSTEM_USER = { id: "SYSTEM", kind: "person", clearance: "manager", role: "system" };
  for (const a of ["Shift Handover", "Process Watch", "Asset Watch", "Permit Guard", "Shift Cover", "Drop Pack", "Project Watch", "Procedure Steward"]) {
    const run = sys.runtime.run(a, { actingUser: SYSTEM_USER, trigger: { kind: "startup" } });
    assert.notEqual(run.status, "failed", `${a}: ${run.error}`);
  }
});

test("connector reads: erp.stockItems and cmms through the reader's view", async () => {
  const { sys } = await synced(), o = sys.ont;
  assert.equal(sys.connectors.erp.stockItems().find((s) => s.id === "STK-4112").onHand, o.get("STK-4112").onHand);
  const manager = sys.connectors.cmms(o.view({ id: "P-001", clearance: "manager" }));
  const tech = sys.connectors.cmms(o.view({ id: "P-028", clearance: "technician" }));
  const hist = tech.workHistory("AST-85704");
  assert.ok(hist.some((w) => w.id === "WO-26042" && w.failureCode === "SEAL-LEAK"));
  assert.ok(hist.every((w) => !("assigneeId" in w) && !("notes" in w)));
  assert.ok(tech.asFound("AST-85704").some((a) => a.id === "AF-WO-26005"));
  assert.equal(tech.documents("INVESTIGATION").length, 0);
  assert.equal(manager.documents("INVESTIGATION").length, 3);
  assert.ok(tech.documents("SOP", "centrifugal_pump").some((d) => d.revision === "D"));
});

test("boot: no URL is today's behaviour; a remote URL needs a key; a loopback URL syncs and writes back", async () => {
  const emu = await emulator(), sys = createSystem({ seed: 7 }), logs = [];
  const log = (l) => logs.push(String(l));
  assert.equal(await odooFor(sys, {}, { log }), null);
  assert.equal(logs.length, 0);
  assert.equal(await odooFor(sys, { WWOS_ODOO_URL: "http://odoo.example:8069" }, { log }), null);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /WWOS_ODOO_KEY/);
  assert.equal(await odooFor(sys, { WWOS_ODOO_URL: "http://127.0.0.1:9" }, { log }), null); // nothing listening
  assert.equal(logs.length, 2);
  assert.match(logs[1], /Odoo sync failed/);
  assert.equal(sys.ont.list("StockItem").length, 0);

  const odoo = await odooFor(sys, { WWOS_ODOO_URL: emu.url }, { log });
  assert.ok(odoo);
  assert.equal(logs.length, 3);
  assert.match(logs[2], /Odoo sync from http:\/\/127\.0\.0\.1:\d+: \d+ changed/);
  assert.equal(sys.ont.list("StockItem").length, 34);

  // write-back: a work order WaterOS made goes to Odoo under its own id, then its close, then a reservation
  const planner = person(sys, "P-004");
  const made = sys.actions.invoke({ action: "create_work_order", params: { assetId: "AST-85704", title: "HLP-B: wear ring check" }, actor: planner });
  const woId = made.decision.objects[0];
  await odoo.writeBack.pending();
  const req = () => emu.rec("maintenance.request", (r) => r.name === woId);
  assert.ok(req(), "maintenance.request created");
  assert.deepEqual([req().x_subject, req().equipment_id, req().stage_id], ["HLP-B: wear ring check", emu.rec("maintenance.equipment", (e) => e.x_tag === "HLP-B").id, 1]);
  const part = sys.ont.list("Part", (p) => p.assetId === "AST-85704" && p.stockItemId && p.stock > 0)[0];
  assert.equal(sys.actions.invoke({ action: "reserve_parts", params: { partIds: [part.id], workOrderId: woId }, actor: planner }).status, "done");
  await odoo.writeBack.pending();
  const rsv = sys.ont.list("Reservation", (r) => r.workOrderId === woId)[0];
  const move = emu.rec("stock.move", (m) => m.reference === `WWOS/${rsv.id}`);
  assert.ok(move, "stock.move created");
  assert.deepEqual([move.product_id, move.product_uom_qty, move.state, move.x_request_id], [emu.rec("product.product", (p) => p.default_code === part.stockItemId).id, 1, "assigned", req().id]);
  assert.equal(sys.actions.invoke({ action: "update_work_order", params: { workOrderId: woId, patch: { state: "closed" } }, actor: planner }).status, "done");
  await odoo.writeBack.pending();
  assert.equal(req().stage_id, emu.rec("maintenance.stage", (s) => s.name === "Done").id);
  assert.ok(req().close_date);
  // an Odoo-made work order Odoo already holds at Done: closing it in WaterOS writes nothing (an open one is written: test/phase-g-odoo)
  const before = JSON.stringify(emu.rec("maintenance.request", (r) => r.name === "MR/2026/0188"));
  sys.actions.invoke({ action: "update_work_order", params: { workOrderId: "WO-MR-2026-0188", patch: { state: "closed" } }, actor: planner });
  await odoo.writeBack.pending();
  assert.equal(JSON.stringify(emu.rec("maintenance.request", (r) => r.name === "MR/2026/0188")), before);
  assert.equal(emu.recs("maintenance.request").filter((r) => r.name === woId).length, 1);
  assert.ok(!logs.some((l) => l.includes(apiKey("admin"))));
});

test("write-back failures are logged in one line and never block WaterOS", async () => {
  const sys = createSystem({ seed: 7 }), logs = [];
  const key = apiKey("admin");
  const odoo = connectOdoo({ url: "http://127.0.0.1:9", db: "riverbend", login: "admin", key, timeoutMs: 500 });
  const wb = odooWriteBack(sys, odoo, { log: (l) => logs.push(String(l)) });
  const r = sys.actions.invoke({ action: "create_work_order", params: { assetId: "AST-85704", title: "Offline job" }, actor: person(sys, "P-004") });
  assert.equal(r.status, "done");
  await wb.pending();
  assert.equal(logs.length, 1);
  assert.match(logs[0], /Odoo write-back/);
  assert.ok(!logs[0].includes(key));
});

test("Phase B review: a seeded finding gets the job Odoo closed on its asset that day (FND-002 -> WO-26042), so the Brief can attach it", async () => {
  assert.equal(createSystem({ seed: 7 }).ont.get("FND-002").workOrderId, undefined); // the seed alone doesn't link it
  const { sys } = await synced(), f = sys.ont.get("FND-002");
  assert.equal(f.workOrderId, "WO-26042");
  assert.equal(f.prov.source, "APP"); // only filled in: it keeps its seed provenance
  assert.equal(sys.ont.get("FND-001").workOrderId, createSystem({ seed: 7 }).ont.get("FND-001").workOrderId); // a seeded link stays
  // a finding WaterOS changed is never touched
  const emu = await emulator(), s2 = createSystem({ seed: 7 });
  s2.ont.upsert({ id: "FND-002", type: "Finding", text: "Seal faces cracked; flush line blocked." });
  await syncFromOdoo(s2, emu.odoo);
  assert.equal(s2.ont.get("FND-002").workOrderId, undefined);
});
