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
