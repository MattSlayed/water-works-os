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
import { ZONES } from "@novatek/pack-water/layout.mjs";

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
  act(s, "P-028", "complete_step", { executionId: ex, step: 1 }); // the running readings need no isolation (fix wave 3, V1)
  const step = () => s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: 2 }, actor: as(s, "P-028") });
  assert.match(step().reason, /Step 2 needs the isolation verified by a second person first/);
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
  act(s, "P-028", "complete_step", { executionId: ex, step: 1 }); // the running readings need no isolation (fix wave 3, V1)
  const step = () => s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: 2 }, actor: as(s, "P-028") });
  assert.match(step().reason, /Step 2 needs every isolation verified by a second person first: 8 of 8 not verified/);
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
  // by text only the latest application is a target (review round 3, M-1): the older one is not verified behind it
  assert.match(refused(s, "P-009", "verify_isolation", { permitId: pt, point: "X" }), /already verified/);
  assert.equal(s.actions.reverse(d.id, as(s, "P-008")).status, "done");
  assert.deepEqual(o.get(pt).isolations.map((i) => i.verifiedBy ?? null), [null, null]);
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
  act(s, "P-028", "complete_step", { executionId: ex, step: 1 }); // the running readings need no isolation (fix wave 3, V1)
  const step = () => s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: 2 }, actor: as(s, "P-028") });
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
  // a contractor: Z06 is above technician, which an assignment may lift (review round 3), but no chlorine competence
  const why = refused(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-041" });
  assert.match(why, /the assignee needs gas-safety:chlorine/);
  noName(s, why);
  assert.match(refused(s, "P-009", "start_execution", { workOrderId: wo, personId: "P-041" }), /the person needs gas-safety:chlorine/);
  // the work order's own level is never lifted: then the person can't see it, whoever assigns
  const high = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "high" }).objects[0];
  o.upsert({ id: high, type: "WorkOrder", minClearance: "supervisor" });
  const blind = refused(s, "P-009", "schedule_work", { workOrderId: high, assigneeId: "P-033" });
  assert.match(blind, new RegExp(`the assignee can't see ${high}`));
  noName(s, blind);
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

// ---- review round 3: "assignment grants sight" (product owner ruling for Z06 and Z10) ----
const CHLA = "AST-50676", CHLB = "AST-98512";
const sight = (s, pid) => s.ont.view({ id: pid, clearance: s.ont.get(pid).clearance });

test("G2 review 3, I-2: a supervisor's assignment grants a qualified fitter sight of that job, its asset and permit, and nothing else", async () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "diaphragm" }).objects[0];
  const other = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "another job" }).objects[0];
  assert.equal(sight(s, "P-033").get(wo), null, "Z06 is above a technician");
  const d = act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-033" });
  assert.ok(d.params.grantedSight?.includes(wo), "the decision records the grant");
  const v = sight(s, "P-033");
  for (const id of [wo, CHLA, "Z06"]) assert.ok(v.get(id), `${id} is granted`);
  for (const id of [other, CHLB]) assert.equal(v.get(id), null, `${id} is not`);
  assert.ok(!v.list("Sensor").some((x) => x.zoneId === "Z06") && !v.list("Part").some((x) => x.assetId === CHLA), "no trends or parts");
  // nobody else: another fitter, and the board agent (no id)
  assert.equal(sight(s, "P-032").get(wo), null);
  assert.equal(o.view({ id: null, clearance: "technician" }).get(wo), null);
  // the permit and its isolations come with the asset; the job starts and its isolation step ticks once verified
  const pt = act(s, "P-009", "open_permit", { assetId: CHLA, kind: "chemical", holderId: "P-033" }).objects[0];
  assert.ok(sight(s, "P-033").get(pt));
  act(s, "P-009", "record_isolation", { permitId: pt, point: "Chlorinator isolation valve" });
  act(s, "P-008", "verify_isolation", { permitId: pt, point: "Chlorinator isolation valve" });
  const ex = act(s, "P-033", "start_execution", { workOrderId: wo, personId: "P-033" }).objects[0];
  assert.equal(s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: 1 }, actor: as(s, "P-033") }).status, "done");
  // the grantee's Claude reads the granted job through the KG tools, people only as labels, and nothing else of Z06
  const { createKgTools } = await import("../src/kg/tools.mjs"), { createMemoryBackend } = await import("@novatek/core/kg/backend-memory.mjs");
  const tools = createKgTools({ backend: createMemoryBackend(s), ont: o, tel: s.tel }), get = (id) => tools.find((t) => t.name === "get").run({ id }, { id: "P-033", clearance: "technician" });
  const got = await get(wo);
  assert.notEqual(got.found, false);
  noName(s, JSON.stringify(got));
  assert.deepEqual(await get(CHLB), { found: false });
  // the close ends the grant; their own job stays theirs
  act(s, "P-009", "update_work_order", { workOrderId: wo, patch: { state: "closed" } });
  const after = sight(s, "P-033");
  for (const id of [wo, CHLA, pt]) assert.equal(after.get(id), null, `${id} after the close`);
  assert.ok(after.get(ex), "the Execution stays visible to its person");
});

test("G2 review 3, I-2: reassigning moves the grant and undo takes it back; the unqualified are still refused", () => {
  const s = createSystem({ seed: 7 });
  const wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "diaphragm" }).objects[0];
  act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-033" });
  const re = act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-034" });
  assert.deepEqual([!!sight(s, "P-033").get(wo), !!sight(s, "P-034").get(wo)], [false, true]);
  assert.equal(s.actions.reverse(re.id, as(s, "P-009")).status, "done");
  assert.deepEqual([!!sight(s, "P-033").get(wo), !!sight(s, "P-034").get(wo)], [true, false]);
  // a contractor without chlorine competence, and a technician granting, are refused
  assert.match(refused(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-041" }), /the assignee needs gas-safety:chlorine/);
  const r = s.actions.invoke({ action: "start_execution", params: { workOrderId: wo, personId: "P-032" }, actor: as(s, "P-028") });
  assert.equal(r.status, "refused");
});

test("G2 review 3, I-2: the Scheduler proposes only whom the gate accepts, and its proposal for CHL-A is approvable", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "diaphragm" }).objects[0];
  s.runtime.run("Scheduler", { actingUser: { id: "P-009", clearance: "supervisor" }, scope: { workOrderId: wo }, chain: false });
  const prop = o.list("Proposal", (p) => p.action === "schedule_work" && p.params.workOrderId === wo)[0];
  assert.ok(prop, "a proposal");
  const r = s.actions.resolve(prop.id, { verdict: "approve", by: as(s, "P-009") });
  assert.equal(r.status, "done", r.reason);
  assert.ok(sight(s, prop.params.assigneeId).get(wo));
});

test("G2 review 3 minors: verify by text targets the latest application only; the wait notices; Z08 asks confined-space; the two-permit alert", async () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const pt = act(s, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0];
  // M-1: the latest "Q" is the verifier's own, so it is refused, not the older one verified behind it
  act(s, "P-008", "record_isolation", { permitId: pt, point: "Q" });
  act(s, "P-009", "record_isolation", { permitId: pt, point: "Q" });
  assert.match(refused(s, "P-009", "verify_isolation", { permitId: pt, point: "Q" }), /the person who applied it can't verify it/);
  // M-2: undoing a verify adds its isolation back to the notice that waits now, never a stale copy
  const pa = act(s, "P-009", "open_permit", { assetId: "AST-80576", kind: "general", holderId: "P-028" }).objects[0];
  act(s, "P-009", "record_isolation", { permitId: pa, point: "A" });
  const isoA = o.get(pa).isolations.at(-1).isoId;
  const v = act(s, "P-010", "verify_isolation", { permitId: pa, isoId: isoA });
  const mine = () => o.list("Notification", (n) => n.verifyFor === pa && n.to.includes("P-010"));
  assert.equal(mine().length, 0, "nothing waits");
  act(s, "P-009", "record_isolation", { permitId: pa, point: "B" });
  assert.equal(s.actions.reverse(v.id, as(s, "P-010")).status, "done");
  assert.equal(mine().length, 1, "one notice, not the old one back beside the new");
  assert.deepEqual(mine()[0].isoIds.length, 2);
  // and a closed permit leaves nothing waiting
  act(s, "P-009", "close_permit", { permitId: pt });
  assert.equal(o.list("Notification", (n) => n.verifyFor === pt).length, 0);
  // M-3: the sludge pump (Z08) asks confined-space
  for (const c of o.list("Competency", (c) => c.personId === "P-030" && c.competency === "confined-space")) o.upsert({ ...c, validTo: "2026-01-01" });
  const slp = act(s, "P-009", "create_work_order", { assetId: SLPA, title: "seal" }).objects[0];
  assert.match(refused(s, "P-009", "schedule_work", { workOrderId: slp, assigneeId: "P-030" }), /needs confined-space: confined-space lapsed on 2026-01-01/);
  // M-5: the sync's two-permit alert is Odoo's, and goes when a permit closes
  let mine2;
  const t = await syncWith(({ permit, eq, emp }) => permit({ name: "PTW-9004", equipment_id: eq("HLP-B"), isolations: [{ point: "MCC-2 feeder 27", type: "electrical", lock_no: "L-904", applied_by_id: emp("P-009"), verified: true }] }),
    (x) => { mine2 = act(x, "P-009", "open_permit", { assetId: HLPB, kind: "general", holderId: "P-028" }).objects[0]; });
  try {
    const al = t.o.list("Alert", (a) => a.assetId === HLPB && /open permits on HLP-B/.test(a.title))[0];
    assert.equal(al.prov.source, "ODOO");
    act(t.s, "P-009", "close_permit", { permitId: mine2 });
    assert.equal(t.o.get(al.id).state, "resolved");
  } finally { t.close(); }
});

// ---- review round 4: a grant lives only with a live assignment or a running job, in its own private record ----
const sees = (s, pid, id) => !!sight(s, pid).get(id);

test("G2 review 4, I-1: undoing a reassignment after the close grants nothing; a closed work order can't be scheduled", () => {
  const s = createSystem({ seed: 7 });
  const wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "diaphragm" }).objects[0];
  act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-033" });
  const re = act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-034" });
  act(s, "P-009", "update_work_order", { workOrderId: wo, patch: { state: "closed" } });
  assert.equal(s.actions.reverse(re.id, as(s, "P-009")).status, "done");
  assert.equal(s.ont.get(wo).state, "closed");
  for (const pid of ["P-033", "P-034"]) for (const id of [wo, CHLA, "Z06"]) assert.equal(sees(s, pid, id), false, `${pid} sees ${id}`);
  // M-3: a closed work order is not scheduled (that reopened it, repro B)
  assert.match(refused(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-032" }), new RegExp(`${wo} is closed`));
  // and the undo of a close brings back only the live assignee's sight
  const w2 = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "second" }).objects[0];
  act(s, "P-009", "schedule_work", { workOrderId: w2, assigneeId: "P-033" });
  const cl = act(s, "P-009", "update_work_order", { workOrderId: w2, patch: { state: "closed" } });
  assert.equal(sees(s, "P-033", w2), false);
  assert.equal(s.actions.reverse(cl.id, as(s, "P-009")).status, "done");
  assert.equal(sees(s, "P-033", w2), true);
});

test("G2 review 4, I-2: a start's grant ends with its job (abandon) and a reassignment ends the old assignee's; the abandon's undo re-grants", () => {
  const s = createSystem({ seed: 7 });
  const wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "diaphragm" }).objects[0];
  act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-033" });
  const ex = act(s, "P-009", "start_execution", { workOrderId: wo, personId: "P-034" }).objects[0];
  assert.equal(sees(s, "P-034", wo), true);
  const ab = act(s, "P-008", "abandon_execution", { executionId: ex, reason: "wrong fitter" });
  assert.equal(sees(s, "P-034", wo), false, "the job is over, so is its sight");
  assert.equal(sees(s, "P-034", ex), true, "their own job stays theirs");
  // M-2: the abandon's undo runs the job again, so it grants again
  assert.equal(s.actions.reverse(ab.id, as(s, "P-008")).status, "done");
  assert.equal(sees(s, "P-034", wo), true);
  act(s, "P-008", "abandon_execution", { executionId: ex, reason: "again" });
  act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-032" });
  assert.deepEqual(["P-032", "P-033", "P-034"].map((pid) => sees(s, pid, CHLA)), [true, false, false]);
});

test("G2 review 4, I-3: grants are private records, never on the plant objects other people read", async () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const w1 = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "one" }).objects[0];
  const w2 = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "two" }).objects[0];
  act(s, "P-009", "schedule_work", { workOrderId: w1, assigneeId: "P-033" });
  act(s, "P-009", "schedule_work", { workOrderId: w2, assigneeId: "P-034" });
  assert.deepEqual(o.list(null, (x) => "grants" in x).map((x) => x.id), [], "no plant object carries grants");
  const mine = sight(s, "P-033").list("Grant");
  assert.ok(mine.length && mine.every((g) => g.to === "P-033"), "a grantee reads only their own grants");
  assert.equal(sees(s, "P-033", w2), false);
  // M-1: the grantee reads the notice that scheduled them
  assert.ok(sight(s, "P-033").list("Notification", (n) => n.aboutId === w1).length > 0);
  const { createServer } = await import("@novatek/server/server.mjs");
  const srv = createServer(s);
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  try {
    for (const path of ["/api/objects/Z06", `/api/assets/${CHLA}/model`, "/api/objects?q=CHL"]) {
      const body = await (await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { headers: { "x-acting-user": "P-033" } })).text();
      assert.ok(!body.includes("P-034") && !body.includes(w2), `${path} names another grant`);
    }
  } finally { srv.close(); }
});

// ---- review round 5: a grant is made only through the gate, and stands only on a live, unreversed reason ----
const lapse = (s, pid) => { for (const c of s.ont.list("Competency", (c) => c.personId === pid)) s.ont.upsert({ id: c.id, type: "Competency", validTo: "2020-01-01" }); };

test("G2 review 5, I-1: an undo that brings an assignee back runs the gate with the reverser, and records why the grant stands", () => {
  // (a) the earlier assignee has lapsed: the undo is refused, naming the competence, not the person
  let s = createSystem({ seed: 7 });
  let wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "lapse" }).objects[0];
  const d1 = act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-034" });
  assert.deepEqual(s.ont.get(`GRT-${wo}-P-034`).by.map((e) => e.dec), [d1.id], "the grant names the decision that made it");
  const d2 = act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-033" });
  lapse(s, "P-034");
  const r = s.actions.reverse(d2.id, as(s, "P-009"));
  assert.equal(r.status, "refused");
  assert.match(r.reason, /the assignee needs trade:fitter: trade:fitter lapsed on 2020-01-01/);
  noName(s, r.reason.replace(/^.*?: /, ""));
  assert.deepEqual([s.ont.get(wo).assigneeId, sees(s, "P-034", wo)], ["P-033", false]);
  // (b) a reversed decision is no reason: undoing D2 then D3 brings P-034 back through the gate, granted by the reverser
  s = createSystem({ seed: 7 });
  wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "chain" }).objects[0];
  act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-033" });
  const b2 = act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-034" });
  const b3 = act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-033" });
  assert.equal(s.actions.reverse(b2.id, as(s, "P-009")).status, "done");
  assert.equal(sees(s, "P-034", wo), false);
  assert.equal(s.actions.reverse(b3.id, as(s, "P-008")).status, "done");
  assert.deepEqual([s.ont.get(wo).assigneeId, sees(s, "P-034", wo)], ["P-034", true]);
  const why = s.ont.get(`GRT-${wo}-P-034`).by;
  assert.ok(why.some((e) => !e.dec && e.by === "P-008" && e.kind === "assign"), JSON.stringify(why));
  assert.ok(!why.some((e) => e.dec === b2.id), "the reversed decision is not kept as a reason");
  // and with P-034 lapsed, that undo is refused too
  const s3 = createSystem({ seed: 7 });
  const w3 = act(s3, "P-009", "create_work_order", { assetId: CHLA, title: "chain" }).objects[0];
  act(s3, "P-009", "schedule_work", { workOrderId: w3, assigneeId: "P-033" });
  act(s3, "P-009", "schedule_work", { workOrderId: w3, assigneeId: "P-034" });
  const c3 = act(s3, "P-009", "schedule_work", { workOrderId: w3, assigneeId: "P-033" });
  lapse(s3, "P-034");
  assert.equal(s3.actions.reverse(c3.id, as(s3, "P-009")).status, "refused");
});

test("G2 review 5, I-2: undoing the schedule leaves a running job's sight; the job's own reason holds it", () => {
  const s = createSystem({ seed: 7 });
  const wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "s2b" }).objects[0];
  const d1 = act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-034" });
  const pt = act(s, "P-009", "open_permit", { assetId: CHLA, kind: "general", holderId: "P-034" }).objects[0];
  act(s, "P-009", "record_isolation", { permitId: pt, point: "chlorine supply valve" });
  act(s, "P-008", "verify_isolation", { permitId: pt, point: "chlorine supply valve" });
  const ex = act(s, "P-034", "start_execution", { workOrderId: wo, personId: "P-034" }).objects[0];
  assert.equal(s.actions.reverse(d1.id, as(s, "P-009")).status, "done");
  for (const id of [wo, CHLA, pt]) assert.equal(sees(s, "P-034", id), true, `${id} while the job runs`);
  assert.equal(s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: 1 }, actor: as(s, "P-034") }).status, "done");
});

test("G2 review 5 minors: the replaced assignee hears no link event; the Brief ends with the job; a saved legacy grants field is dropped", async () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "events" }).objects[0];
  act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-033" });
  // M-a: when the link to the new assignee is made, the old one no longer sees the work order
  let oldSaw = null;
  o.on((e) => { if (e.kind === "link" && e.rel === "ASSIGNED_TO" && e.id === wo) oldSaw = sees(s, "P-033", wo); });
  act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-034" });
  assert.equal(oldSaw, false);
  // M-b: after an abandon the person keeps their Execution, not the Brief (it carries the asset's content)
  const d = act(s, "P-009", "start_execution", { workOrderId: wo, personId: "P-032" });
  const ex = d.objects[0], br = d.objects.find((x) => x.startsWith("BRF"));
  assert.ok(br && sees(s, "P-032", br), "the Brief while the job runs");
  act(s, "P-008", "abandon_execution", { executionId: ex, reason: "x" });
  assert.deepEqual([sees(s, "P-032", ex), sees(s, "P-032", br)], [true, false]);
  // M-c: a saved state from before round 4 carries grants on plant objects; the restore drops them
  const { overlay } = await import("../src/state.mjs");
  overlay(o, { objects: [{ ...o.get(CHLA), grants: [{ to: "P-033", wo }] }], removed: [], links: [] });
  assert.equal("grants" in o.get(CHLA), false);
});

// ---- review round 6: only a supervisor's assignment grants; the undos of an end restore sight through the gate ----
test("G2 review 6, I-1: a person seeing a job only by a grant can't assign it to themselves", () => {
  const s = createSystem({ seed: 7 });
  const wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "self" }).objects[0];
  act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-033" });
  const ex = act(s, "P-009", "start_execution", { workOrderId: wo, personId: "P-034" }).objects[0];
  assert.match(refused(s, "P-034", "schedule_work", { workOrderId: wo, assigneeId: "P-034" }), new RegExp(`the assignee can't see ${wo}`));
  assert.deepEqual([s.ont.get(wo).assigneeId, sees(s, "P-033", wo)], ["P-033", true]);
  act(s, "P-008", "abandon_execution", { executionId: ex, reason: "x" });
  assert.equal(sees(s, "P-034", wo), false);
  // the assignee holding a supervisor's grant still starts their own job
  act(s, "P-033", "start_execution", { workOrderId: wo, personId: "P-033" });
});

// a CHL-A job assigned to P-033, its permit and isolation in place, run to its last step
const runToEnd = (s) => {
  const wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: "end" }).objects[0];
  act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-033" });
  const pt = act(s, "P-009", "open_permit", { assetId: CHLA, kind: "chemical", holderId: "P-033" }).objects[0];
  act(s, "P-009", "record_isolation", { permitId: pt, point: "chlorinator valve" });
  act(s, "P-008", "verify_isolation", { permitId: pt, point: "chlorinator valve" });
  const ex = act(s, "P-033", "start_execution", { workOrderId: wo, personId: "P-033" }).objects[0];
  let last;
  for (const st of s.ont.get(ex).steps) {
    let r = s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: st.step }, actor: as(s, "P-033") });
    if (/needs a reading/.test(r.reason || "")) r = s.actions.invoke({ action: "complete_step", params: { executionId: ex, step: st.step, value: 1 }, actor: as(s, "P-033") });
    assert.equal(r.status, "done", r.reason);
    last = r.decision;
  }
  return { wo, ex, last };
};

test("G2 review 6, M-1: undoing a close, a cancel or the last step brings the assignee's sight back through the gate, refused on a lapse", () => {
  for (const state of ["closed", "cancelled"]) {
    const s = createSystem({ seed: 7 });
    const wo = act(s, "P-009", "create_work_order", { assetId: CHLA, title: state }).objects[0];
    act(s, "P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-033" });
    const end = act(s, "P-009", "update_work_order", { workOrderId: wo, patch: { state } });
    assert.equal(sees(s, "P-033", wo), false);
    lapse(s, "P-033");
    const r = s.actions.reverse(end.id, as(s, "P-009"));
    assert.equal(r.status, "refused", state);
    assert.match(r.reason, /the assignee needs trade:fitter: trade:fitter lapsed on 2020-01-01/);
    assert.equal(s.ont.get(wo).state, state, "nothing half-undone");
    const t = createSystem({ seed: 7 });
    const w2 = act(t, "P-009", "create_work_order", { assetId: CHLA, title: state }).objects[0];
    act(t, "P-009", "schedule_work", { workOrderId: w2, assigneeId: "P-033" });
    const e2 = act(t, "P-009", "update_work_order", { workOrderId: w2, patch: { state } });
    assert.equal(t.actions.reverse(e2.id, as(t, "P-009")).status, "done");
    assert.equal(sees(t, "P-033", w2), true, `${state} undone`);
    assert.ok(t.ont.get(`GRT-${w2}-P-033`).by.some((x) => !x.dec && x.by === "P-009"), "granted by the reverser");
  }
  // the last step closes the work order; its undo runs the job again
  const s = createSystem({ seed: 7 }), a = runToEnd(s);
  assert.deepEqual([s.ont.get(a.wo).state, sees(s, "P-033", a.wo), sees(s, "P-033", a.ex)], ["closed", false, true]);
  lapse(s, "P-033");
  // the job's decision is the fitter's and their own shift supervisor's to see (its audience), so P-008 reverses it
  const r = s.actions.reverse(a.last.id, as(s, "P-008"));
  assert.equal(r.status, "refused");
  assert.match(r.reason, /needs trade:fitter/);
  assert.equal(s.ont.get(a.wo).state, "closed");
  const t = createSystem({ seed: 7 }), b = runToEnd(t);
  assert.equal(t.actions.reverse(b.last.id, as(t, "P-008")).status, "done");
  assert.deepEqual([t.ont.get(b.wo).state, t.ont.get(b.ex).state, sees(t, "P-033", b.wo)], ["in_progress", "running", true]);
});
