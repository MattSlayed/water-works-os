// Plan 2026-11-20 Phase G2 (safety gaps), test-first: the isolation verifier, the competence check on a direct
// assignment, the lifting register and the Z07 hazard. Synced systems run the Odoo emulator in-process.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo, END } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { syncFromOdoo } from "../src/odoo-sync.mjs";
import { createSystem } from "../src/system.mjs";
import { safetyPack } from "../src/safety.mjs";
import { ZONES } from "../src/layout.mjs";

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
const refused = (s, who, action, params) => { const r = s.actions.invoke({ action, params, actor: as(s, who) }); assert.equal(r.status, "refused", `${action} was not refused`); return r.reason; };
const HLPB = "AST-85704", BWPA = "AST-68842", SLPA = "AST-44323";
const tech = (s) => s.ont.view({ id: "P-028", clearance: "technician" });

// ---- 1. the isolation verifier ----
test("G2.1: an applied isolation unlocks nothing until a second supervisor verifies it; the applier and a technician can't", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const wo = act(s, "P-009", "create_work_order", { assetId: HLPB, title: "rings" }).objects[0];
  const pt = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  act(s, "P-009", "record_isolation", { permitId: pt, point: "MCC-2 feeder 4", verifiedBy: "P-009" });
  const iso = o.get(pt).isolations[0];
  assert.deepEqual([iso.appliedBy, iso.verifiedBy ?? null], ["P-009", null], "verifiedBy is never taken from the params");
  const ex = act(s, "P-028", "start_execution", { workOrderId: wo, personId: "P-028" }).objects[0];
  const step = () => s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: 1 }, actor: as(s, "P-028") });
  assert.match(step().reason, /Step 1 needs the isolation verified by a second person first/);
  assert.match(refused(s, "P-009", "verify_isolation", { permitId: pt, isoId: iso.isoId }), /the person who applied it can't verify it/);
  assert.match(refused(s, "P-028", "verify_isolation", { permitId: pt, isoId: iso.isoId }), /needs supervisor clearance/);
  const d = act(s, "P-008", "verify_isolation", { permitId: pt, isoId: iso.isoId });
  assert.deepEqual([o.get(pt).isolations[0].verifiedBy, o.get(pt).isolations[0].verified], ["P-008", true]);
  assert.match(refused(s, "P-010", "verify_isolation", { permitId: pt, isoId: iso.isoId }), /already verified/);
  // undo takes the verification back, and the step locks again
  assert.equal(s.actions.reverse(d.id, as(s, "P-008")).status, "done");
  assert.deepEqual([o.get(pt).isolations[0].verifiedBy ?? null, !!o.get(pt).isolations[0].verified], [null, false]);
  assert.match(step().reason, /verified by a second person/);
  act(s, "P-008", "verify_isolation", { permitId: pt, isoId: iso.isoId });
  assert.equal(step().status, "done");
  assert.match(refused(s, "P-008", "verify_isolation", { permitId: pt, isoId: "ISO-99999" }), /no such isolation on/);
});

test("G2.1: after a sync every listed point must be applied and verified; the pack shows both, complete only when all are verified", async () => {
  const s = await synced(), o = s.ont;
  const wo = act(s, "P-009", "create_work_order", { assetId: HLPB, title: "rings" }).objects[0];
  const pt = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  const points = o.list("IsolationPoint", (x) => x.assetId === HLPB);
  for (const x of points) act(s, "P-009", "record_isolation", { permitId: pt, point: "-", isolationPointId: x.id });
  const ex = act(s, "P-028", "start_execution", { workOrderId: wo, personId: "P-028" }).objects[0];
  const step = () => s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: 1 }, actor: as(s, "P-028") });
  assert.match(step().reason, /Step 1 needs every isolation verified by a second person first: 8 of 8 not verified/);
  const sup = o.view({ id: "P-009", clearance: "supervisor" });
  let pack = safetyPack(sup, o.get(HLPB));
  assert.ok(pack.isolation.every((x) => x.applied && !x.verified));
  assert.deepEqual([pack.gaps, pack.complete], [["8 of 8 isolations not verified"], false]);
  // a point verified by its id
  for (const x of points.slice(0, 7)) act(s, "P-008", "verify_isolation", { permitId: pt, isolationPointId: x.id });
  assert.match(step().reason, /1 of 8 not verified/);
  pack = safetyPack(sup, o.get(HLPB));
  assert.deepEqual(pack.isolation.map((x) => x.verified), [true, true, true, true, true, true, true, false]);
  assert.deepEqual(pack.gaps, ["1 of 8 isolations not verified"]);
  act(s, "P-008", "verify_isolation", { permitId: pt, isolationPointId: points[7].id });
  pack = safetyPack(sup, o.get(HLPB));
  assert.deepEqual([pack.gaps, pack.complete], [[], true]);
  assert.equal(step().status, "done");
  // the pack names no person: the applier and verifier stay on the permit
  assert.ok(!/P-00[89]/.test(JSON.stringify(pack)));
});

// ---- 2. the competence check on a direct assignment ----
test("G2.2: schedule_work refuses an assignee without a valid competence for the job, naming the competence and no person", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const wo = act(s, "P-009", "create_work_order", { assetId: HLPB, title: "rings", priority: "P2" }).objects[0];
  const names = o.list("Person").flatMap((p) => [p.name, p.id]);
  const check = (who, re) => { const why = refused(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: who }); assert.match(why, re); for (const n of names) assert.ok(!why.includes(n), `${n} in "${why}"`); };
  check("P-032", /needs trade:millwright: no trade:millwright competence on record/); // a fitter on a pump
  check("P-029", /needs trade:millwright: trade:millwright lapsed on 2026-09-30/);
  assert.equal(o.get(wo).assigneeId ?? null, null);
  act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-030" });
  // a P1 job needs level 3, as the Scheduler asks
  const p1 = act(s, "P-009", "create_work_order", { assetId: HLPB, title: "seal", priority: "P1" }).objects[0];
  assert.match(refused(s, "P-009", "schedule_work", { workOrderId: p1, assigneeId: "P-030" }), /needs trade:millwright: level 2 below required 3/);
  act(s, "P-009", "schedule_work", { workOrderId: p1, assigneeId: "P-028" });
});

// ---- 3. the lifting register ----
test("G2.3: the emulator holds a lifting register on its own stream: the pump-house beams in date, a chain block expired", () => {
  const data = generateOdoo(), recs = data.models["x_lifting.equipment"].records;
  const beam = recs.find((r) => r.x_zone === "Z07" && r.x_kind === "beam");
  assert.ok(beam && beam.x_swl_t === 2 && beam.x_cert_no && beam.x_cert_expiry > END, "HLP pump-house beam, SWL 2 t, in date");
  assert.ok(recs.some((r) => r.x_zone === "Z01" && r.x_kind === "beam" && r.x_cert_expiry > END));
  assert.ok(recs.some((r) => r.x_cert_expiry && r.x_cert_expiry < END), "an expired certificate");
  assert.deepEqual(generateOdoo().models["x_lifting.equipment"], data.models["x_lifting.equipment"]);
});

test("G2.3: the sync makes LiftingEquipment bound to its zone or asset; the pack shows the beam and fails on an expired or missing certificate", async () => {
  const s = await synced(), o = s.ont;
  const lifts = o.list("LiftingEquipment");
  assert.ok(lifts.length >= 4);
  for (const l of lifts) {
    assert.equal(l.prov.source, "ODOO");
    assert.match(l.prov.source_uri, /^odoo:\/\/x_lifting\.equipment\/\d+$/);
    assert.ok(l.zoneId && o.get(l.zoneId)?.type === "Zone");
  }
  const pack = safetyPack(tech(s), o.get(HLPB));
  const beam = pack.lifting.equipment.find((x) => x.kind === "beam");
  assert.ok(beam && beam.swlT === 2 && beam.certificate && beam.expires > END && beam.expired === false);
  assert.ok(!pack.gaps.some((g) => /lift|certificate/.test(g)), pack.gaps.join("; "));
  // the backwash pumps' chain block is out of date
  const bwp = safetyPack(tech(s), o.get(BWPA));
  assert.ok(bwp.lifting.equipment.some((x) => x.expired));
  assert.ok(bwp.gaps.some((g) => /chain block certificate expired on 2026-\d\d-\d\d/.test(g)), bwp.gaps.join("; "));
  // the sludge pump's sling has no certificate on record
  const slp = safetyPack(o.view({ id: "P-009", clearance: "supervisor" }), o.get(SLPA));
  assert.ok(slp.gaps.some((g) => /sling has no certificate on record/.test(g)), slp.gaps.join("; "));
  // and a technician who can't see the zone sees none of it
  assert.ok(o.view({ id: "P-028", clearance: "technician" }).list("LiftingEquipment").every((l) => !["Z06", "Z10"].includes(l.zoneId)));
});

test("G2.3: without Odoo there is no register, and a pack with a lift says so", () => {
  const s = createSystem({ seed: 7 }), pack = safetyPack(tech(s), s.ont.get(HLPB));
  assert.deepEqual(pack.lifting.equipment, []);
  assert.ok(pack.gaps.includes("no lifting register"));
  assert.equal(pack.complete, false);
});

// ---- 4. the Z07 hazard ----
test("G2.4: zone Z07 names its hazard, and the pack carries it", () => {
  const z = ZONES.find((x) => x[0] === "Z07");
  assert.match(z[7], /heavy lifts/i);
  const s = createSystem({ seed: 7 });
  assert.match(safetyPack(tech(s), s.ont.get(HLPB)).zoneHazard, /heavy lifts.*rotating plant/i);
});

// ---- review round 1 ----
const noName = (s, why) => { for (const p of s.ont.list("Person")) { assert.ok(!why.includes(p.name), `${p.name} in "${why}"`); assert.ok(!why.includes(p.id), `${p.id} in "${why}"`); } };

test("G2 review I-1: start_execution refuses a person without the job's competence, by a supervisor or by themselves", () => {
  const s = createSystem({ seed: 7 });
  const wo = act(s, "P-009", "create_work_order", { assetId: HLPB, title: "rings", priority: "P1" }).objects[0];
  const why = refused(s, "P-009", "start_execution", { workOrderId: wo, personId: "P-032" });
  assert.match(why, /the person needs trade:millwright: no trade:millwright competence on record/);
  noName(s, why);
  const bwp = act(s, "P-009", "create_work_order", { assetId: BWPA, title: "x", priority: "P1" }).objects[0];
  assert.match(refused(s, "P-032", "start_execution", { workOrderId: bwp, personId: "P-032" }), /needs trade:millwright/);
  assert.match(refused(s, "P-030", "start_execution", { workOrderId: bwp, personId: "P-030" }), /level 2 below required 3/);
  act(s, "P-028", "start_execution", { workOrderId: wo, personId: "P-028" });
  // the lab's sampling round asks for no trade
  const smp = act(s, "P-009", "create_work_order", { assetId: "AST-SMP-RAW", title: "raw sample" }).objects[0];
  const r = s.actions.invoke({ action: "start_execution", params: { workOrderId: smp, personId: "P-005" }, actor: as(s, "P-005") });
  assert.ok(!/needs trade/.test(r.reason || ""), r.reason);
});

test("G2 review I-2: an Odoo isolation keeps its applier, who can't verify it; a second supervisor can", async () => {
  const data = generateOdoo(), m = data.models, emp = (pid) => m["hr.employee"].records.find((e) => e.x_wwos_person === pid).id;
  const eqId = m["maintenance.equipment"].records.find((e) => e.x_tag === "HLP-B").id, id = Math.max(...m.x_permit.records.map((r) => r.id)) + 1;
  m.x_permit.records.push({ id, name: "PTW-9001", kind: "general", equipment_id: eqId, request_id: false, x_requested_at: "2026-10-14 06:00:00", issued_at: "2026-10-14 06:30:00", closed_at: false, state: "issued",
    issuer_id: emp("P-009"), receiver_id: emp("P-028"), x_wait_h: 0.5, isolations: [{ point: "MCC-2 feeder 27", type: "electrical", lock_no: "L-901", applied_by_id: emp("P-009"), verified: false }],
    x_note: false, create_date: "2026-10-14 06:00:00", write_date: "2026-10-14 06:30:00" });
  const srv2 = createOdooServer(data);
  await new Promise((ok) => srv2.listen(0, "127.0.0.1", ok));
  try {
    const s = createSystem({ seed: 7 }), o = s.ont;
    await syncFromOdoo(s, connectOdoo({ url: `http://127.0.0.1:${srv2.address().port}`, db: "riverbend", login: "admin", key: apiKey("admin") }));
    const iso = o.get("PTW-9001").isolations[0];
    assert.deepEqual([iso.appliedBy, iso.verified, !!iso.isoId], ["P-009", false, true]);
    // a closed Odoo permit's isolations name their applier too, or no one
    assert.ok(o.get("PTW-1001").isolations.every((i) => i.appliedBy === null || o.get(i.appliedBy)?.type === "Person"));
    assert.match(refused(s, "P-009", "verify_isolation", { permitId: "PTW-9001", isoId: iso.isoId }), /the person who applied it can't verify it/);
    act(s, "P-008", "verify_isolation", { permitId: "PTW-9001", isoId: iso.isoId });
    assert.equal(o.get("PTW-9001").isolations[0].verifiedBy, "P-008");
  } finally { srv2.close(); }
});

test("G2 review minors: verify picks another's isolation, keys one without an isoId, and checks the point's asset", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const pt = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  act(s, "P-008", "record_isolation", { permitId: pt, point: "MCC" });
  act(s, "P-009", "record_isolation", { permitId: pt, point: "MCC" });
  // (a) by its text, P-008 verifies the one P-009 applied, not their own
  act(s, "P-008", "verify_isolation", { permitId: pt, point: "MCC" });
  assert.deepEqual(o.get(pt).isolations.map((i) => i.verifiedBy ?? null), [null, "P-008"]);
  // (b) two isolations with the same text and no isoId: one verify marks one (the latest, which is the one that counts,
  // review round 2), and its undo takes back that one
  o.upsert({ id: pt, type: "Permit", isolations: [{ point: "X", state: "applied", appliedBy: "P-010" }, { point: "X", state: "applied", appliedBy: "P-010" }] });
  const d = act(s, "P-008", "verify_isolation", { permitId: pt, point: "X" });
  assert.deepEqual(o.get(pt).isolations.map((i) => !!i.verified), [false, true]);
  act(s, "P-009", "verify_isolation", { permitId: pt, point: "X" });
  assert.equal(s.actions.reverse(d.id, as(s, "P-008")).status, "done");
  assert.deepEqual(o.get(pt).isolations.map((i) => i.verifiedBy ?? null), ["P-009", null]);
  // (c) a point of another asset is refused
  o.upsert({ id: "ISP-T-01", type: "IsolationPoint", assetId: "AST-80576", order: 1, point: "X" });
  assert.match(refused(s, "P-008", "verify_isolation", { permitId: pt, isolationPointId: "ISP-T-01" }), /ISP-T-01 is not on HLP-B's isolation list/);
});

test("G2 review minors: an applied isolation tells the other shift supervisors it waits; the Copilot says so; undo takes the notice", async () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const pt = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  const d = act(s, "P-009", "record_isolation", { permitId: pt, point: "MCC-2 feeder 4" });
  const told = () => o.list("Notification", (n) => n.aboutId === pt && /verif/.test(n.message));
  assert.ok(told().length > 0);
  assert.ok(told().every((n) => n.to.every((id) => id !== "P-009" && o.get(id).role === "shift_supervisor")));
  noName(s, told().map((n) => n.message).join(" "));
  const tech28 = { id: "P-028", clearance: "technician", kind: "person" };
  const a = await s.copilot.open({ assetId: HLPB, user: tech28 }).ask("is it safe to work, is the isolation in?");
  assert.match(a.answer, /Isolation: applied, waiting for a second person's verification/);
  assert.equal(s.actions.reverse(d.id, as(s, "P-009")).status, "done");
  assert.equal(told().length, 0);
});

test("G2 review: a second open permit on an asset, and an isolation on a closed permit, are refused", () => {
  const s = createSystem({ seed: 7 });
  const pt = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  assert.match(refused(s, "P-008", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }), new RegExp(`HLP-B already has an open permit, ${pt}`));
  act(s, "P-009", "close_permit", { permitId: pt });
  assert.match(refused(s, "P-009", "record_isolation", { permitId: pt, point: "MCC" }), new RegExp(`${pt} is closed`));
});

// ---- review round 2 ----
// an emulator with extra x_permit records (made by mutate), synced into a fresh seed system after before(s) runs
const syncWith = async (mutate, before = () => {}) => {
  const data = generateOdoo(), m = data.models, emp = (pid) => m["hr.employee"].records.find((e) => e.x_wwos_person === pid).id;
  const eq = (tag) => m["maintenance.equipment"].records.find((e) => e.x_tag === tag).id;
  let id = Math.max(...m.x_permit.records.map((r) => r.id));
  const permit = (o) => m.x_permit.records.push({ id: ++id, kind: "general", request_id: false, x_requested_at: "2026-10-14 06:00:00", issued_at: "2026-10-14 06:30:00", closed_at: false, state: "issued",
    issuer_id: emp("P-009"), receiver_id: emp("P-028"), x_wait_h: 0.5, x_note: false, create_date: "2026-10-14 06:00:00", write_date: "2026-10-14 06:30:00", ...o });
  mutate({ permit, emp, eq, data });
  const srv2 = createOdooServer(data);
  await new Promise((ok) => srv2.listen(0, "127.0.0.1", ok));
  const s = createSystem({ seed: 7 });
  before(s);
  const odoo = connectOdoo({ url: `http://127.0.0.1:${srv2.address().port}`, db: "riverbend", login: "admin", key: apiKey("admin") });
  await syncFromOdoo(s, odoo);
  return { s, o: s.ont, odoo, close: () => srv2.close() };
};

test("G2 review 2, I-2: undoing a close is refused while another permit is open; two open permits lock the steps and the pack", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const wo = act(s, "P-009", "create_work_order", { assetId: HLPB, title: "rings" }).objects[0];
  const p1 = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  act(s, "P-009", "record_isolation", { permitId: p1, point: "A" });
  act(s, "P-008", "verify_isolation", { permitId: p1, point: "A" });
  const cl = act(s, "P-009", "close_permit", { permitId: p1 });
  const p2 = act(s, "P-010", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  const ex = act(s, "P-028", "start_execution", { workOrderId: wo, personId: "P-028" }).objects[0];
  const step = () => s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: 1 }, actor: as(s, "P-028") });
  assert.equal(step().status, "refused");
  const r = s.actions.reverse(cl.id, as(s, "P-009"));
  assert.equal(r.status, "refused");
  assert.match(r.reason, new RegExp(`HLP-B has another open permit, ${p2}`));
  assert.equal(o.get(p1).state, "closed");
  // two open permits however they came (a sync, an old state): never read the first silently
  o.upsert({ id: p1, type: "Permit", state: "open" });
  assert.match(step().reason, new RegExp(`2 open permits on HLP-B \\(${p1}, ${p2}\\): close one`));
  assert.ok(safetyPack(tech(s), o.get(HLPB)).gaps.includes(`2 open permits on HLP-B (${p1}, ${p2}): close one`));
});

test("G2 review 2, I-2: Odoo issuing a permit on an asset WaterOS holds open keeps both, locked, and tells the supervisors once", async () => {
  let mine;
  const t = await syncWith(({ permit, eq, emp }) => permit({ name: "PTW-9002", equipment_id: eq("HLP-B"), isolations: [{ point: "MCC-2 feeder 27", type: "electrical", lock_no: "L-902", applied_by_id: emp("P-009"), verified: true }] }),
    (s) => { mine = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0]; });
  try {
    const open = t.o.list("Permit", (p) => p.assetId === HLPB && p.state === "open").map((p) => p.id).sort();
    assert.deepEqual(open, [mine, "PTW-9002"].sort());
    const alerts = () => t.o.list("Alert", (a) => a.assetId === HLPB && a.state === "active" && /open permits on HLP-B/.test(a.title));
    assert.equal(alerts().length, 1);
    const told = t.o.list("Notification", (n) => n.aboutId === alerts()[0].id);
    assert.ok(told.length && told.every((n) => n.to.every((id) => t.o.get(id).role === "shift_supervisor")));
    noName(t.s, alerts()[0].title);
    await syncFromOdoo(t.s, t.odoo);
    assert.equal(alerts().length, 1, "a second sync adds no second alert");
  } finally { t.close(); }
});

test("G2 review 2, I-3: the gate asks the zone's hazard competence too, and refuses a person whose view lacks the work order", () => {
  const s = createSystem({ seed: 7 }), o = s.ont, CHLA = "AST-50676";
  const wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "diaphragm" }).objects[0];
  const blind = refused(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-041" }); // a contractor: Z06 is above technician
  assert.match(blind, new RegExp(`the assignee can't see ${wo}`));
  noName(s, blind);
  assert.match(refused(s, "P-009", "start_execution", { workOrderId: wo, personId: "P-041" }), new RegExp(`the person can't see ${wo}`));
  // the planner sees Z06 and is given the fitter trade, but holds no chlorine competence
  o.upsert({ id: "CMP-T-P-004", type: "Competency", personId: "P-004", competency: "trade:fitter", level: 3, validFrom: "2023-01-01", validTo: "2028-12-31" });
  assert.match(refused(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-004" }), /the assignee needs gas-safety:chlorine: no gas-safety:chlorine competence on record/);
  o.upsert({ id: "CMP-T-P-004-CL", type: "Competency", personId: "P-004", competency: "gas-safety:chlorine", level: 1, validFrom: "2023-01-01", validTo: "2028-12-31" });
  act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-004" });
});

test("G2 review 2 minors: a wait notice names its isolations; undo and verify take only theirs; only verifier roles verify", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const pt = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  const a = act(s, "P-009", "record_isolation", { permitId: pt, point: "A" });
  act(s, "P-009", "record_isolation", { permitId: pt, point: "B" });
  const told = () => o.list("Notification", (n) => n.verifyFor === pt && n.to.includes("P-008"));
  assert.equal(told().length, 1);
  assert.equal(s.actions.reverse(a.id, as(s, "P-009")).status, "done");
  assert.equal(told().length, 1, "B still waits");
  // (2) a planner and a finance officer hold supervisor clearance but are not verifiers
  for (const who of ["P-004", "P-044"]) assert.match(refused(s, who, "verify_isolation", { permitId: pt, point: "B" }), /verifying an isolation needs a shift supervisor, the safety officer, an engineer or the works manager/);
  const v = act(s, "P-040", "verify_isolation", { permitId: pt, point: "B" });
  assert.equal(told().length, 0, "nothing waits");
  assert.equal(s.actions.reverse(v.id, as(s, "P-040")).status, "done");
  assert.equal(told().length, 1, "the undo brings the notice back");
});

test("G2 review 2 minors: only a point's latest application counts; Odoo's verified isolations say so with no person", async () => {
  const { isolationOf } = await import("../src/functions.mjs");
  const twice = { isolations: [{ pointId: "P1", point: "p", state: "applied", verified: true }, { pointId: "P1", point: "p", state: "applied" }] };
  assert.deepEqual([isolationOf(twice, [{ id: "P1", point: "p" }]).isolated, isolationOf(twice, [{ id: "P1", point: "p" }]).unverified], [false, ["P1"]]);
  const POINT = "MCC-2 feeder 27 (HLP-B motor): lock and tag, rack out";
  const t = await syncWith(({ permit, eq, emp }) => permit({ name: "PTW-9003", equipment_id: eq("HLP-B"), isolations: [{ point: POINT, type: "electrical", lock_no: "L-903", applied_by_id: emp("P-009"), verified: true }] }));
  try {
    assert.equal(t.o.get("PTW-9003").isolations[0].verifiedBy, "ODOO");
    assert.ok(t.o.get("PTW-1001").isolations.every((i) => i.verifiedBy === "ODOO"));
    const pack = safetyPack(t.o.view({ id: "P-009", clearance: "supervisor" }), t.o.get(HLPB));
    assert.deepEqual([pack.isolation[0].verified, pack.isolation[0].verifiedIn], [true, "Odoo"]);
    assert.equal(pack.isolation[1].verifiedIn, null);
  } finally { t.close(); }
});

test("G2 review 2 minors: undoing an abandon re-checks the person's competence", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const wo = act(s, "P-009", "create_work_order", { assetId: HLPB, title: "rings" }).objects[0];
  const ex = act(s, "P-028", "start_execution", { workOrderId: wo, personId: "P-028" }).objects[0];
  const ab = act(s, "P-009", "abandon_execution", { executionId: ex, reason: "wrong pump" });
  for (const c of o.list("Competency", (c) => c.personId === "P-028" && c.competency === "trade:millwright")) o.upsert({ ...c, validTo: "2026-10-01" });
  const r = s.actions.reverse(ab.id, as(s, "P-009"));
  assert.equal(r.status, "refused");
  assert.match(r.reason, /the person needs trade:millwright: trade:millwright lapsed on 2026-10-01/);
  assert.equal(o.get(ex).state, "cancelled");
});
