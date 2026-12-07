// The Riverbend Odoo emulator's 18-month dataset (plan phase A1, task A1.3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { generateOdoo, PLANTED, START, END } from "../emulators/odoo/generate.mjs";
import { createStore } from "../emulators/odoo/store.mjs";
import { createSystem } from "../src/system.mjs";

const t0 = performance.now();
const data = generateOdoo();
const buildMs = performance.now() - t0;
const json = JSON.stringify(data);
const S = createStore(data);
const recs = (m) => data.models[m].records;
const byId = (m, id) => recs(m).find((r) => r.id === id);
const wos = createSystem({ seed: 7 }).ont;
const tagOfEq = (id) => byId("maintenance.equipment", id).x_tag;
const req = (name) => recs("maintenance.request").find((r) => r.name === name);

test("deterministic, bounded in size and build time", () => {
  const hash = (s) => createHash("sha256").update(s).digest("hex");
  assert.equal(hash(JSON.stringify(generateOdoo(11))), hash(json));
  assert.notEqual(hash(JSON.stringify(generateOdoo(12))), hash(json));
  assert.ok(json.length > 300_000 && json.length < 15_000_000, `size ${json.length}`);
  assert.ok(buildMs < 2500, `built in ${buildMs} ms`);
  assert.equal(data.db, "riverbend");
});

test("18 months of history: every month from 2025-04 to 2026-10 has closed work, nothing done after the end", () => {
  const done = recs("maintenance.request").filter((r) => r.x_done_at);
  const months = new Set(done.map((r) => r.x_done_at.slice(0, 7)));
  for (let y = 2025, m = 4; y < 2026 || m <= 10; m === 12 ? (y++, m = 1) : m++) assert.ok(months.has(`${y}-${String(m).padStart(2, "0")}`), `${y}-${m}`);
  assert.ok(done.every((r) => r.x_done_at <= `${END} 23:59:59`));
  assert.ok(recs("maintenance.request").every((r) => r.x_requested_at >= `${START} 00:00:00` || r.name.startsWith("WO-")), "only WaterOS jobs may predate the window");
  assert.ok(recs("maintenance.request").length > 250);
});

test("employees: the 45 WaterOS people by id, name, clearance and supervisor, plus the retired millwright", () => {
  const people = wos.list("Person", (p) => p.orgId !== "ORG-NOVATEK"); // NOVATEK's forward-deployed engineer is not a plant employee
  assert.equal(people.length, 45);
  const emps = recs("hr.employee");
  assert.equal(emps.length, 46);
  const emp = (pid) => emps.find((e) => e.x_wwos_person === pid);
  for (const p of people) {
    const e = emp(p.id);
    assert.ok(e, p.id);
    assert.deepEqual([e.name, e.x_clearance, e.active], [p.name, p.clearance, true], p.id);
    if (p.supervisorId) assert.equal(byId("hr.employee", e.parent_id).x_wwos_person, p.supervisorId, p.id);
    const u = byId("res.users", e.user_id);
    assert.deepEqual([u.login, u.x_access], [p.id.toLowerCase(), p.clearance]);
  }
  const retired = emps.find((e) => !e.x_wwos_person);
  assert.deepEqual([retired.active, retired.x_planted, retired.departure_date.slice(0, 7)], [false, "millwright_retires", "2026-02"]);
  assert.ok(recs("maintenance.request").filter((r) => r.user_id === retired.user_id).length >= 15, "the senior millwright did many jobs");
  // WaterOS's lapsed millwright is lapsed here too, and some other certificate has lapsed
  const skills = recs("hr.employee.skill"), skill = (id) => byId("hr.skill", id);
  const p029 = skills.find((s) => byId("hr.employee", s.employee_id).x_wwos_person === "P-029" && skill(s.skill_id).x_key === "trade:millwright");
  assert.equal(p029.x_expiry, "2026-09-30");
  assert.ok(skills.filter((s) => s.x_expiry && s.x_expiry < END).length >= 4);
});

test("equipment: every WaterOS asset and all 48 filter valves, by tag", () => {
  const eq = recs("maintenance.equipment");
  for (const a of wos.list("Asset")) {
    const e = eq.find((x) => x.x_wwos_asset === a.id);
    assert.ok(e, a.id);
    assert.equal(e.x_tag, a.positionTag || a.id.replace("AST-", ""));
    if (a.serial) assert.equal(e.serial_no, a.serial);
  }
  const valves = wos.list("Valve");
  assert.equal(valves.length, 48);
  for (const v of valves) {
    const e = eq.find((x) => x.x_wwos_valve === v.id);
    assert.ok(e, v.id);
    assert.equal(e.x_tag, v.tag);
  }
  assert.equal(eq.length, 33 + 48);
});

test("products: one default_code per real stock item; the WaterOS collision is split with a cross-reference", () => {
  const prods = recs("product.product");
  const codes = prods.map((p) => p.default_code);
  assert.equal(new Set(codes).size, codes.length);
  const code = (c) => prods.find((p) => p.default_code === c);
  assert.match(code("STK-4108").name, /sleeve/i);
  assert.match(code("STK-4112").name, /wear ring/i);
  const relief = prods.find((p) => /relief valve/i.test(p.name));
  assert.notEqual(relief.default_code, "STK-4108");
  assert.ok(relief.x_wwos_erp_no.includes("STK-4108"));
  assert.ok(prods.every((p) => p.standard_price > 0 && p.x_lead_days > 0 && p.seller_id));
  // the corrected split-case BOM: 2 wear rings, 2 sleeves, 2 seals per pump
  const hlpb = recs("maintenance.equipment").find((e) => e.x_tag === "HLP-B");
  const qty = (c) => hlpb.x_bom.find((l) => l.default_code === c).qty;
  assert.deepEqual([qty("STK-4112"), qty("STK-4108"), qty("STK-4109")], [2, 2, 2]);
  for (const e of recs("maintenance.equipment")) for (const l of e.x_bom || []) assert.equal(byId("product.product", l.product_id).default_code, l.default_code);
});

test("stock: each quant is the sum of its done moves, reservations are the assigned issues, and no bin ever goes negative", () => {
  const moves = recs("stock.move"), locs = recs("stock.location");
  const internal = new Set(locs.filter((l) => l.usage === "internal").map((l) => l.id));
  const key = (p, l) => `${p}@${l}`;
  const sum = new Map(), reserved = new Map();
  const ordered = moves.filter((m) => m.state === "done").sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  for (const m of ordered) {
    if (internal.has(m.location_dest_id)) sum.set(key(m.product_id, m.location_dest_id), (sum.get(key(m.product_id, m.location_dest_id)) || 0) + m.quantity);
    if (internal.has(m.location_id)) {
      const k = key(m.product_id, m.location_id), v = (sum.get(k) || 0) - m.quantity;
      assert.ok(v >= 0, `${byId("product.product", m.product_id).default_code} negative at ${m.date} (move ${m.id})`);
      sum.set(k, v);
    }
  }
  for (const m of moves.filter((x) => x.state === "assigned" && internal.has(x.location_id))) reserved.set(key(m.product_id, m.location_id), (reserved.get(key(m.product_id, m.location_id)) || 0) + m.product_uom_qty);
  const quants = recs("stock.quant");
  assert.equal(new Set(quants.map((q) => key(q.product_id, q.location_id))).size, quants.length);
  for (const q of quants) {
    assert.equal(q.quantity, sum.get(key(q.product_id, q.location_id)) || 0);
    assert.equal(q.reserved_quantity, reserved.get(key(q.product_id, q.location_id)) || 0);
    assert.ok(q.reserved_quantity <= q.quantity);
  }
  assert.ok(quants.some((q) => q.reserved_quantity > 0), "open work holds reservations");
  // receipts come from POs, issues go to maintenance requests
  for (const m of moves.filter((x) => x.state === "done" && !internal.has(x.location_id) && x.purchase_line_id)) assert.ok(byId("purchase.order.line", m.purchase_line_id));
  assert.ok(moves.filter((m) => m.x_request_id).length > 150);
  assert.ok(recs("purchase.order").some((p) => p.x_late_days > 0));
});

test("every many2one and id list points at a real record", () => {
  for (const [name, m] of Object.entries(data.models)) for (const [f, [type, rel]] of Object.entries(m.rel || {})) {
    for (const r of m.records) {
      const ids = type === "many2one" ? (r[f] ? [r[f]] : []) : r[f] || [];
      for (const id of ids) assert.ok(byId(rel, id), `${name}#${r.id}.${f} -> ${rel}#${id}`);
    }
  }
});

test("maintenance requests: stage timelines never run backwards, and the stage matches the timeline", () => {
  const T = ["x_requested_at", "x_approved_at", "x_planned_at", "x_permit_issued_at", "x_started_at", "x_done_at"];
  const stage = (r) => byId("maintenance.stage", r.stage_id).name;
  for (const r of recs("maintenance.request")) {
    const ts = T.map((f) => r[f]).filter(Boolean);
    assert.deepEqual(ts, [...ts].sort(), r.name);
    if (stage(r) === "Done") assert.ok(r.x_done_at && r.duration > 0, r.name);
    else assert.ok(!r.x_done_at, r.name);
    if (r.x_permit_ref && r.x_done_at) assert.ok(r.x_permit_issued_at, r.name);
  }
  const stages = new Set(recs("maintenance.request").map(stage));
  for (const s of ["Done", "Cancelled", "Planned", "In Progress"]) assert.ok(stages.has(s), s);
});

test("a superset of WaterOS: its 44 work orders by id, with the as-found readings of EXE-H04/H05 and the seal job's story", () => {
  for (const w of wos.list("WorkOrder")) {
    const r = req(w.id);
    assert.ok(r, w.id);
    assert.equal(byId("maintenance.equipment", r.equipment_id).x_wwos_asset, w.assetId, w.id);
    assert.equal(byId("res.users", r.user_id).x_wwos_person, w.assigneeId, w.id);
    if (w.closed) assert.equal(r.x_done_at.slice(0, 10), w.closed, w.id);
  }
  assert.deepEqual(req("WO-26005").x_as_found, { "de-bore-diameter": 110.018, "sleeve-od": 64.979, "diametral-clearance": 0.484 });
  assert.equal(req("WO-26008").x_as_found["diametral-clearance"], 0.508);
  const seal = req("WO-26042");
  assert.equal(tagOfEq(seal.equipment_id), "HLP-B");
  assert.equal(seal.x_failure_code, "SEAL-LEAK");
  assert.match(seal.x_tech_notes, /crack/i);
  assert.match(seal.x_tech_notes, /flush/i);
  const open = req("WO-26043");
  assert.deepEqual([open.maintenance_type, open.x_done_at, byId("maintenance.stage", open.stage_id).name], ["preventive", false, "Planned"]);
  assert.equal(byId("maintenance.stage", req("WO-26044").stage_id).name, "In Progress");
  assert.ok(recs("x_permit").some((p) => p.name === "PTW-0412" && p.state === "issued" && tagOfEq(p.equipment_id) === "RWP-C"));
});

test("readings sit around the WaterOS bands with drift and the occasional out-of-band value", () => {
  const ring = recs("maintenance.request").map((r) => r.x_as_found && r.x_as_found["diametral-clearance"]).filter((v) => typeof v === "number");
  assert.ok(ring.length >= 15, `${ring.length} ring readings`); // casing lifts only: overhauls and the ring jobs
  assert.ok(ring.some((v) => v > 0.6), "an over-band ring");
  assert.ok(ring.filter((v) => v >= 0.4 && v <= 0.6).length > ring.length / 2);
  const valveTests = recs("maintenance.request").filter((r) => r.x_as_found && "stroke-time" in r.x_as_found);
  assert.ok(valveTests.length >= 48);
});

test("every planted event is present, with the records that make it up", () => {
  const all = Object.values(data.models).flatMap((m) => m.records);
  for (const k of PLANTED) assert.ok(all.some((r) => r.x_planted === k), k);
  const planted = (m, k) => recs(m).filter((r) => r.x_planted === k);
  // sleeve stock-out found mid-strip: an emergency PO and days of downtime
  const so = planted("maintenance.request", "sleeve_stockout_midstrip")[0];
  assert.equal(tagOfEq(so.equipment_id), "HLP-C");
  assert.ok(so.x_downtime_h >= 72 && so.x_parts_wait_h > 48);
  assert.ok(planted("purchase.order", "sleeve_stockout_midstrip").some((p) => p.x_emergency));
  // wrong wear-ring quantity: a PO line for 1, then a second outage
  const ringPo = planted("purchase.order", "wrong_wear_ring_qty")[0];
  assert.equal(byId("purchase.order.line", ringPo.order_line[0]).product_qty, 1);
  assert.equal(planted("maintenance.request", "wrong_wear_ring_qty").length, 2);
  // three seal jobs on HLP-B, the last being WaterOS's WO-26042
  const seals = planted("maintenance.request", "repeat_seal_blocked_flush");
  assert.equal(seals.length, 3);
  assert.ok(seals.every((r) => tagOfEq(r.equipment_id) === "HLP-B" && r.x_failure_code === "SEAL-LEAK"));
  assert.ok(seals.some((r) => r.name === "WO-26042"));
  // the LOTO near-miss: the permit's isolation list has no seal flush
  const loto = planted("x_permit", "loto_near_miss_flush")[0];
  assert.ok(!loto.isolations.some((i) => /seal-flush/i.test(i.point)));
  assert.ok(planted("x_hse.event", "loto_near_miss_flush").length === 1);
  assert.ok(planted("x_hse.event", "lifting_near_miss")[0].description.match(/upper casing/i));
  assert.ok(planted("x_permit", "permit_waits").length >= 5 && planted("x_permit", "permit_waits").every((p) => p.x_wait_h >= 3 && p.x_issuer_on_site === false));
  const ob = planted("maintenance.request", "over_band_ring_left").sort((a, b) => a.x_done_at.localeCompare(b.x_done_at));
  assert.ok(ob[0].x_as_left["diametral-clearance"] > 0.6 && ob[1].maintenance_type === "corrective");
  const act = planted("maintenance.request", "valve_actuator_no_spare")[0];
  assert.match(tagOfEq(act.equipment_id), /^15AA\d\d-outlet$/);
  assert.ok(act.x_parts_wait_h > 14 * 24);
  const lapse = planted("x_hse.event", "competency_lapse_late")[0];
  assert.ok(lapse.date > "2026-09-30");
  assert.ok(planted("maintenance.request", "competency_lapse_late").every((r) => r.x_started_at > "2026-09-30" && byId("res.users", r.user_id).x_wwos_person === "P-029"));
  const retire = planted("maintenance.request", "millwright_retires")[0];
  assert.ok(retire.x_started_at > "2026-02-27" && retire.duration >= 12);
});

test("SOP rev D for the HSC 350-500 is corrected; OEM, JSA, MSDS, isolation and process documents exist", () => {
  const docs = recs("documents.document");
  const cat = recs("maintenance.equipment.category").find((c) => c.x_template === "centrifugal_pump");
  const sop = docs.find((d) => d.x_kind === "SOP" && d.x_revision === "D" && d.x_equipment_category === cat.id);
  const body = sop.x_body;
  const steps = body.split("\n").filter((l) => l.startsWith("Step "));
  const reading = steps.findIndex((l) => /running/i.test(l)), isolate = steps.findIndex((l) => /isolat/i.test(l));
  assert.ok(reading >= 0 && isolate > reading, "the running readings come before the isolation");
  assert.match(body, /lift the upper casing/i);
  assert.doesNotMatch(body, /back pull-out/i);
  assert.match(body, /2 wear rings/);
  for (const w of [/PPE/, /Hazard/, /hold point/i, /N·m/, /sign/i, /seal-flush/i, /SCADA/]) assert.match(body, w);
  assert.ok(sop.x_steps.length >= 12 && sop.x_steps[1].requires.permit === false && sop.x_steps[2].requires.isolation === true);
  assert.ok(docs.some((d) => d.x_kind === "SOP" && d.x_revision === "C" && d.x_status === "superseded" && /back pull-out/.test(d.x_body)));
  for (const k of ["OEM", "JSA", "MSDS", "ISOLATION", "PROCESS"]) assert.ok(docs.some((d) => d.x_kind === k), k);
  assert.ok(docs.some((d) => d.x_kind === "OEM" && /split-joint/i.test(d.x_body) && /N·m/.test(d.x_body)));
  for (const m of ["anti-seize", "thread-locker", "solvent", "gasket compound"]) assert.ok(docs.some((d) => d.x_kind === "MSDS" && d.name.toLowerCase().includes(m)), m);
  const iso = docs.find((d) => d.x_kind === "ISOLATION" && tagOfEq(d.equipment_id) === "HLP-B");
  assert.ok(["MCC", "SCADA", "suction", "discharge", "non-return", "drain", "seal-flush", "Zero-energy"].every((w) => iso.x_points.some((p) => p.point.includes(w))));
  assert.ok(docs.some((d) => d.x_kind === "PROCESS" && /permit/i.test(d.name)));
  assert.ok(docs.some((d) => d.x_kind === "SOP" && /stroke/i.test(d.name)) && docs.some((d) => d.x_kind === "SOP" && /reseal/i.test(d.name)));
});

test("record rules on the real data: a technician key sees no HSE events, no private fields and no investigation reports", () => {
  const tech = { access: "technician" }, sup = { access: "supervisor" };
  assert.throws(() => S.searchRead("x_hse.event", [], {}, tech), /not allowed/);
  assert.ok(S.searchCount("x_hse.event", [], sup) >= 10);
  assert.ok(S.searchRead("hr.employee", [], {}, tech).every((e) => !("private_phone" in e)));
  assert.ok(S.searchCount("documents.document", [], tech) < S.searchCount("documents.document", [], sup));
  assert.ok(S.searchRead("maintenance.request", [["x_tech_notes", "ilike", "3 points"]], { fields: ["name"] }, tech).length >= 2);
});

// ---- review round 1 ----
const stageOf = (r) => byId("maintenance.stage", r.stage_id).name;
const issued = (r) => (r.x_parts_used || []).map((id) => byId("stock.move", id)).filter((m) => m.state === "done").map((m) => [byId("product.product", m.product_id).default_code, m.quantity]);
const days = (a, b) => (Date.parse(`${b.replace(" ", "T")}Z`) - Date.parse(`${a.replace(" ", "T")}Z`)) / 864e5;

test("drift: WaterOS's work orders, EXE readings and competencies match a live createSystem({ seed: 7 })", () => {
  const PRIO = { P1: "3", P2: "2", P3: "1", P4: "0" }, STATE = { closed: "Done", open: "Planned", in_progress: "In Progress" };
  for (const w of wos.list("WorkOrder")) {
    const r = req(w.id);
    assert.deepEqual([r.maintenance_type, r.priority, r.x_subject, stageOf(r)], [w.kind === "PM" ? "preventive" : "corrective", PRIO[w.priority], w.title, STATE[w.state]], w.id);
    // an open request has no recorded duration yet: WO-26043's 2 h estimate stays in WaterOS (by design)
    if (w.id === "WO-26043") assert.deepEqual([w.hours, r.duration], [2, 0]);
    else assert.equal(r.duration, w.hours, w.id);
  }
  const KEY = { "Bearing housing": "de-bore-diameter", "Shaft sleeve": "sleeve-od", "Wear ring": "diametral-clearance" };
  const exes = wos.list("Execution").filter((x) => /^EXE-H\d\d$/.test(x.id) && x.steps.some((s) => s.value !== null)); // H07-H09 record no readings
  assert.deepEqual(exes.map((x) => x.id), ["EXE-H01", "EXE-H02", "EXE-H03", "EXE-H04", "EXE-H05", "EXE-H06"]);
  for (const x of exes) {
    const proc = wos.get(x.procedureId), r = req(x.workOrderId);
    for (const s of x.steps.filter((st) => st.value !== null)) {
      const key = KEY[proc.steps.find((p) => p.step === s.step).requires.reading.partName];
      assert.equal(r.x_as_found[key], s.value, `${x.id} ${key}`);
    }
  }
  const skills = recs("hr.employee.skill");
  for (const c of wos.list("Competency", (c) => wos.get(c.personId).orgId !== "ORG-NOVATEK")) {
    const e = recs("hr.employee").find((x) => x.x_wwos_person === c.personId);
    const s = skills.find((x) => x.employee_id === e.id && byId("hr.skill", x.skill_id).x_key === c.competency);
    assert.ok(s, `${c.personId} ${c.competency}`);
    assert.deepEqual([s.x_level, s.x_expiry], [c.level, c.validTo], `${c.personId} ${c.competency}`);
  }
});

test("pump overhauls: annual at most (planted and corrective aside), long enough for SOP rev D, and WaterOS's other pump PMs are inspections", () => {
  const sop = recs("documents.document").find((d) => d.x_kind === "SOP" && d.x_revision === "D");
  const sopHours = sop.x_steps.reduce((s, x) => s + x.expectedMinutes, 0) / 60;
  const ovh = recs("maintenance.request").filter((r) => r.x_job_type === "pump_overhaul" && stageOf(r) !== "Cancelled");
  const byPump = {};
  for (const r of ovh) {
    // WO-26009 (EXE-H06) is WaterOS's: 6 h recorded against SOP rev D's 6.4 h of steps
    if (r.name !== "WO-26009") assert.ok(r.duration >= sopHours, `${r.name} ${r.duration} h < ${sopHours.toFixed(1)} h`);
    if (r.maintenance_type === "preventive" && !r.x_planted) (byPump[tagOfEq(r.equipment_id)] ??= []).push(r);
  }
  for (const [tag, list] of Object.entries(byPump)) {
    list.sort((a, b) => a.schedule_date.localeCompare(b.schedule_date));
    for (let i = 1; i < list.length; i++) assert.ok(days(list[i - 1].schedule_date, list[i].schedule_date) >= 330, `${tag}: ${list[i - 1].name} then ${list[i].name}`);
  }
  for (const id of ["WO-26017", "WO-26027", "WO-26037", "WO-26024", "WO-26039", "WO-26030", "WO-26031", "WO-26012"]) assert.equal(req(id).x_job_type, "pump_insp", id);
  for (const id of ["WO-26018", "WO-26019", "WO-26022", "WO-26005", "WO-26008", "WO-26009"]) assert.equal(req(id).x_job_type, "pump_overhaul", id);
  assert.equal(req("WO-26005").x_failure_code, "VIB-HIGH");
});

test("parts: no unexplained waits, no preventive job waits, permit waits are only permit waits, and fixed jobs issue their kit", () => {
  const all = recs("maintenance.request");
  for (const r of all.filter((x) => x.x_parts_wait_h > 0)) {
    assert.notEqual(r.maintenance_type, "preventive", `${r.name} waited ${r.x_parts_wait_h} h`);
    assert.notEqual(r.x_planted, "permit_waits", r.name);
    if (r.x_parts_wait_h > 24 && !r.x_planted) {
      const po = (r.x_tech_notes || "").match(/P\d{5}/);
      assert.ok(po && recs("purchase.order").some((p) => p.name === po[0]), `${r.name}: ${r.x_parts_wait_h} h unexplained`);
    }
  }
  assert.ok(issued(req("WO-26042")).some(([c, q]) => c === "STK-4109" && q >= 1), "WO-26042 issues a mechanical seal");
  for (const r of all.filter((x) => stageOf(x) === "Done" && x.x_as_found && "de-bore-diameter" in x.x_as_found))
    assert.ok(issued(r).some(([c]) => c === "STK-4114"), `${r.name} lifted the casing without a gasket`);
});

test("competency: nobody works on a lapsed certificate outside the planted lapse", () => {
  const skills = recs("hr.employee.skill"), key = (s) => byId("hr.skill", s.skill_id).x_key;
  const LIFT = /^pump_(overhaul|seal|ring2|ringfail)$/;
  const bad = [];
  for (const r of recs("maintenance.request").filter((x) => x.x_started_at && x.x_planted !== "competency_lapse_late")) {
    const e = recs("hr.employee").find((x) => x.user_id === r.user_id), day = r.x_started_at.slice(0, 10);
    for (const s of skills.filter((x) => x.employee_id === e.id && x.x_expiry < day)) {
      const k = key(s);
      if (k.startsWith("trade:") || ((k === "loto" || k === "permit-receiver") && r.x_permit_id) || (k === "rigging" && LIFT.test(r.x_job_type))) bad.push(`${r.name} ${e.name} ${k} ${s.x_expiry}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("the planted stories agree with stock and with WaterOS's issues and notes", () => {
  const planted = (k) => recs("maintenance.request").filter((r) => r.x_planted === k).sort((a, b) => a.schedule_date.localeCompare(b.schedule_date));
  // wrong ring quantity: the kit was picked from the BOM line (1 off), so 1 ring was issued with more on the shelf
  const ring = planted("wrong_wear_ring_qty")[0];
  assert.deepEqual(issued(ring).filter(([c]) => c === "STK-4112"), [["STK-4112", 1]]);
  assert.match(ring.x_tech_notes, /BOM/);
  assert.doesNotMatch(ring.x_tech_notes, /only 1 ring in (stores|the store)/i);
  // the mid-strip stock-out: the note and the cycle count tell the same number
  const so = planted("sleeve_stockout_midstrip")[0];
  const count = recs("stock.move").find((m) => /^Cycle count/.test(m.reference) && m.x_note && m.x_note.includes("HLP-C"));
  assert.ok(count && count.quantity > 0);
  assert.match(so.x_tech_notes, new RegExp(`system showed ${count.quantity}\\b`));
  // ISS-H01 (raised by one millwright) and KN-H03 (by the other) were the same HLP-C strip
  const iss1 = wos.get("ISS-H01"), kn3 = wos.get("KN-H03");
  assert.equal(byId("res.users", so.user_id).x_wwos_person, kn3.authorId);
  assert.ok(so.x_tech_notes.includes(wos.get(iss1.raisedBy).name), "the HLP-C note names the millwright who raised ISS-H01");
  // the lifting near-miss is KN-H04's RWP-A lift; ISS-H02 is the same millwright's SOP issue after the RWP-B overhaul
  const lift = planted("lifting_near_miss")[0], kn4 = wos.get("KN-H04"), iss2 = wos.get("ISS-H02");
  assert.deepEqual([byId("maintenance.equipment", lift.equipment_id).x_wwos_asset, byId("res.users", lift.user_id).x_wwos_person, lift.x_started_at.slice(0, 10)], [kn4.assetId, kn4.authorId, kn4.at.slice(0, 10)]);
  const rwpb = recs("maintenance.request").filter((r) => byId("maintenance.equipment", r.equipment_id).x_wwos_asset === iss2.assetId && r.x_done_at && r.x_done_at < iss2.at.replace("T", " ") && /motor end/.test(r.x_tech_notes || ""));
  assert.ok(rwpb.some((r) => r.x_tech_notes.includes(wos.get(iss2.raisedBy).name)), "an RWP-B job before ISS-H02 records the rigging and who raised it");
});

test("every record carries create_date and write_date, deterministic and never after the clock", () => {
  assert.equal(data.now, `${END} 23:59:59`);
  for (const [name, m] of Object.entries(data.models)) for (const r of m.records) {
    assert.match(r.create_date, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/, `${name}#${r.id}`);
    assert.ok(r.create_date <= r.write_date && r.write_date <= data.now, `${name}#${r.id} ${r.create_date} ${r.write_date}`);
  }
  assert.equal(req("WO-26043").write_date <= data.now, true);
  assert.ok(req("WO-26042").write_date >= req("WO-26042").x_done_at, "a closed request was last written at its close");
});

// ---- review round 2 ----
const LIFT = /^pump_(overhaul|seal|ring2|ringfail)$/; // a split-case pump's seal and ring jobs lift the upper casing too

test("planted stories are not confounded: HLP-B's seal jobs are the planted ones, permit waits stay off every other planted pump", () => {
  const live = recs("maintenance.request").filter((r) => stageOf(r) !== "Cancelled");
  const hlpbSeals = live.filter((r) => tagOfEq(r.equipment_id) === "HLP-B" && r.x_job_type === "pump_seal");
  assert.deepEqual(hlpbSeals.map((r) => r.x_planted), hlpbSeals.map(() => "repeat_seal_blocked_flush"));
  assert.equal(hlpbSeals.length, live.filter((r) => r.x_planted === "repeat_seal_blocked_flush").length);
  const otherPlanted = new Set(live.filter((r) => r.x_planted && r.x_planted !== "permit_waits").map((r) => r.equipment_id));
  const waits = live.filter((r) => r.x_planted === "permit_waits");
  assert.equal(waits.length, 7);
  for (const r of waits) assert.ok(!otherPlanted.has(r.equipment_id), `${r.name} on ${tagOfEq(r.equipment_id)}`);
});

test("confined-space permits go to holders of a valid confined-space certificate, except the planted lapse", () => {
  const skills = recs("hr.employee.skill"), conf = recs("x_permit").filter((p) => p.kind === "confined_space" && p.x_planted !== "competency_lapse_late");
  assert.ok(conf.length >= 10);
  for (const p of conf) {
    const s = skills.find((x) => x.employee_id === p.receiver_id && byId("hr.skill", x.skill_id).x_key === "confined-space");
    assert.ok(s && s.x_valid_from <= p.issued_at.slice(0, 10) && s.x_expiry >= p.issued_at.slice(0, 10), `${p.name} ${byId("hr.employee", p.receiver_id).name}`);
  }
  // the lapse audit's permits carry the key too
  assert.equal(recs("x_permit").filter((p) => p.x_planted === "competency_lapse_late").length, 2);
});

test("casing lifts: every lift issues the lift kit, and generated overhauls keep 330 days clear of every other lift on the pump", () => {
  const lifts = recs("maintenance.request").filter((r) => LIFT.test(r.x_job_type) && stageOf(r) !== "Cancelled");
  for (const r of lifts.filter((x) => stageOf(x) === "Done")) {
    const codes = issued(r).map(([c]) => c);
    for (const c of ["STK-4109", "STK-4114", "STK-4116", "STK-4601"]) assert.ok(codes.includes(c), `${r.name} ${r.x_job_type} issued no ${c}`);
  }
  for (const g of lifts.filter((r) => r.x_job_type === "pump_overhaul" && r.name.startsWith("MR/") && !r.x_planted))
    for (const l of lifts.filter((r) => r !== g && r.equipment_id === g.equipment_id))
      assert.ok(Math.abs(days(g.schedule_date, l.schedule_date)) >= 330, `${g.name} ${tagOfEq(g.equipment_id)} is ${Math.round(Math.abs(days(g.schedule_date, l.schedule_date)))} days from ${l.name} (${l.x_job_type})`);
  assert.ok(lifts.filter((r) => r.x_job_type === "pump_overhaul" && r.name.startsWith("MR/") && !r.x_planted).length >= 4, "generated overhauls remain");
});
