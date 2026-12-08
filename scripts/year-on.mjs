// Phase F year-on report: the 18 months of Odoo data (seed 11) measured, and each planted event and pattern mapped to the
// WaterOS capability that would have prevented or shortened it. A simulation on synthetic data. Names no one: roles only.
// Run: node scripts/year-on.mjs > docs/superpowers/reports/2026-11-20-year-on.md
import { fileURLToPath } from "node:url";
import { generateOdoo, PLANTED, START, END } from "../emulators/odoo/generate.mjs";
import { LESSON } from "../src/odoo-sync.mjs";

// Every number below that is not read from the data is one of these.
export const ASSUMPTIONS = {
  labourZarPerH: { value: 450, label: "Labour cost, R per booked hour", basis: "Assumed loaded artisan rate. The Odoo data holds no wage rates." },
  downtimeZarPerH: { value: { A: 1000, B: 250, C: 0 }, label: "Downtime cost, R per hour, by asset criticality", basis: "Assumed. The works has standby units, so downtime is mostly lost redundancy (standby running, exposure if a second unit fails), not lost supply. The data holds no production loss." },
  repeatWindowDays: { value: 90, label: "Repeat failure window, days", basis: "Same failure code on the same equipment within this many days counts as a repeat." },
  share: { value: { high: [0.75, 1], medium: [0.5, 0.9], low: [0.25, 0.6] }, label: "Share of an event's loss avoided, [conservative, likely], by confidence", basis: "Assumed. WaterOS surfaces and gates; people still decide, so no event is credited in full at the conservative end." },
  permitWaitShare: { value: [0.1, 0.25], label: "Share of other permit waits avoided, [conservative, likely]", basis: "Assumed. request_permit calls the issuer before the crew arrives; the issuer still has to walk out. The artisan story estimated permit time 30-90 min falling to 15-45 min." },
  repeatShare: { value: [0, 0.15], label: "Share of other repeat failures avoided, [conservative, likely]", basis: "Assumed. The generator draws these at random, so they have no planted cause to find; history and Debrief may catch a few." }
};

const DAY = 864e5;
const r1 = (x) => Math.round(x * 10) / 10, zar = (x) => Math.round(x);
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
const ms = (s) => Date.parse(`${s.replace(" ", "T")}Z`);
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const LIFT = /^pump_(overhaul|seal|ring2|ringfail)$/; // the generator's casing lifts: rigging needed
const fmtR = (x) => `R${Math.round(x).toLocaleString("en-ZA").replace(/ /g, " ")}`;

export function yearOn(data = generateOdoo(11), A = ASSUMPTIONS) {
  const M = (m) => data.models[m].records;
  const L = A.labourZarPerH.value, DT = A.downtimeZarPerH.value;
  const mr = M("maintenance.request"), done = mr.filter((r) => r.x_done_at);
  const byName = Object.fromEntries(mr.map((r) => [r.name, r]));
  const eq = Object.fromEntries(M("maintenance.equipment").map((e) => [e.id, e]));
  const cat = Object.fromEntries(M("maintenance.equipment.category").map((c) => [c.id, c]));
  const prod = Object.fromEntries(M("product.product").map((p) => [p.id, p]));
  const rate = (eqId) => DT[eq[eqId]?.x_criticality] ?? 0;
  const tagOf = (r) => eq[r.equipment_id]?.x_tag;
  const issues = M("stock.move").filter((m) => m.state === "done" && m.x_request_id);
  const partsOf = (r, exclude = []) => sum(issues.filter((m) => m.x_request_id === r.id && !exclude.includes(prod[m.product_id].default_code)), (m) => m.product_uom_qty * m.price_unit);
  const premiumOf = (po) => sum(M("purchase.order.line").filter((l) => l.order_id === po.id), (l) => (l.price_unit - prod[l.product_id].standard_price) * l.product_qty);
  const planted = (key) => mr.filter((r) => r.x_planted === key).sort((a, b) => a.x_started_at.localeCompare(b.x_started_at));
  const permits = M("x_permit"), hse = M("x_hse.event"), pos = M("purchase.order");

  const loss = (o) => {
    const l = { rule: "none", jobs: [], hours: 0, downtimeH: 0, downtimeZar: 0, partsZar: 0, premiumZar: 0, ...o };
    for (const k of ["hours", "downtimeH"]) l[k] = r1(l[k]);
    for (const k of ["downtimeZar", "partsZar", "premiumZar"]) l[k] = zar(l[k]);
    return { ...l, zar: zar(l.hours * L + l.downtimeZar + l.partsZar + l.premiumZar) };
  };
  const jobsLoss = (rs, exclude) => loss({ rule: "jobs", jobs: rs.map((r) => r.name), hours: sum(rs, (r) => r.duration), downtimeH: sum(rs, (r) => r.x_downtime_h),
    downtimeZar: sum(rs, (r) => r.x_downtime_h * rate(r.equipment_id)), partsZar: sum(rs, (r) => partsOf(r, exclude)) });
  const avoided = (l, share) => Object.fromEntries(["conservative", "likely"].map((k, i) => [k, { hours: r1(l.hours * share[i]), downtimeH: r1(l.downtimeH * share[i]), zar: zar(l.zar * share[i]) }]));

  // ---- (a) baseline ----
  const corrective = done.filter((r) => r.maintenance_type === "corrective");
  const klass = (r) => { const t = cat[r.category_id].x_template; return t.startsWith("valve_") ? "valve" : t; };
  const mttr = {};
  for (const r of corrective) (mttr[klass(r)] ??= []).push(r);
  for (const [k, rs] of Object.entries(mttr)) mttr[k] = { jobs: rs.length, requestToDoneH: r1(sum(rs, (r) => (ms(r.x_done_at) - ms(r.x_requested_at)) / 36e5) / rs.length), bookedH: r1(sum(rs, (r) => r.duration) / rs.length), downtimeH: r1(sum(rs, (r) => r.x_downtime_h) / rs.length) };

  const W = A.repeatWindowDays.value * DAY, groups = {}, repeats = [];
  for (const r of corrective.filter((x) => x.x_failure_code).sort((a, b) => a.x_started_at.localeCompare(b.x_started_at))) {
    const g = (groups[`${r.equipment_id}|${r.x_failure_code}`] ??= []), prev = g.at(-1);
    if (prev && ms(r.x_started_at) - ms(prev.x_started_at) <= W) repeats.push({ r, prev });
    g.push(r);
  }

  const waits = done.filter((r) => r.x_parts_wait_h > 0), emergency = pos.filter((p) => p.x_emergency);
  const hseBy = {};
  for (const e of hse) { const c = (hseBy[e.category] ??= { count: 0, high: 0, medium: 0, low: 0 }); c.count++; c[e.severity]++; }

  const emp = M("hr.employee"), retired = emp.find((e) => e.departure_reason === "retired");
  const theirs = mr.filter((r) => r.user_id === retired.user_id && r.x_done_at);
  const linesOf = (rs) => rs.flatMap((r) => (r.x_tech_notes || "").split("\n").map((x) => x.trim()).filter(Boolean));
  const others = new Set(linesOf(done.filter((r) => r.user_id !== retired.user_id)));
  const knowHow = [...new Set(linesOf(theirs))].filter((x) => LESSON.test(x) && !others.has(x));
  const firstSeen = (re) => theirs.filter((r) => re.test(r.x_tech_notes || "")).map((r) => r.x_started_at.slice(0, 10)).sort()[0] || null;
  const types = {};
  for (const r of done) (types[r.x_job_type] ??= new Set()).add(r.user_id);
  const overhauls = done.filter((r) => r.x_job_type === "pump_overhaul");

  const skill = Object.fromEntries(M("hr.skill").map((s) => [s.id, s]));
  const skills = M("hr.employee.skill"), empOfUser = Object.fromEntries(emp.map((e) => [e.user_id, e]));
  const lapsedIn = skills.filter((s) => s.x_expiry >= START && s.x_expiry <= END && s.employee_id !== retired.id);
  const jobsAfterLapse = [];
  for (const r of done) {
    const e = empOfUser[r.user_id], day = r.x_started_at.slice(0, 10);
    const need = (k) => k.startsWith("trade:") || (k === "loto" && r.x_permit_id) || (k === "rigging" && LIFT.test(r.x_job_type));
    for (const s of skills.filter((x) => x.employee_id === e?.id && need(skill[x.skill_id].x_key) && x.x_expiry < day)) jobsAfterLapse.push({ job: r.name, competency: skill[s.skill_id].name, expired: s.x_expiry });
  }

  const totalH = sum(done, (r) => r.duration), corrH = sum(corrective, (r) => r.duration);
  const baseline = {
    span: { from: START, to: END, years: r1((Date.parse(END) - Date.parse(START) + DAY) / (365.25 * DAY)) },
    counts: { requests: mr.length, done: done.length, corrective: corrective.length, asFound: mr.filter((r) => r.x_as_found).length, permits: permits.length, hse: hse.length, pos: pos.length, stockMoves: M("stock.move").length, documents: M("documents.document").length, products: M("product.product").length, employees: emp.length },
    mttr,
    repeats: { windowDays: A.repeatWindowDays.value, count: repeats.length, jobs: repeats.map(({ r }) => r.name) },
    stockouts: { jobs: waits.map((r) => r.name), partsWaitH: r1(sum(waits, (r) => r.x_parts_wait_h)), emergencyPos: emergency.length, emergencyZar: zar(sum(emergency, (p) => p.amount_untaxed)), premiumZar: zar(sum(emergency, premiumOf)) },
    permits: { count: permits.length, waitH: r1(sum(permits, (p) => p.x_wait_h)), meanH: r1(sum(permits, (p) => p.x_wait_h) / permits.length), over2h: permits.filter((p) => p.x_wait_h > 2).length, issuerOffSite: permits.filter((p) => p.x_issuer_on_site === false).length },
    hse: hseBy,
    formerStaff: { role: "former staff (retired senior millwright)", jobs: theirs.length, overhauls: theirs.filter((r) => r.x_job_type === "pump_overhaul").length, allOverhauls: overhauls.length, knowHowLines: knowHow.length, knowHow,
      singlePersonJobTypes: Object.entries(types).filter(([, s]) => s.size === 1).map(([t]) => ({ type: t, jobs: done.filter((r) => r.x_job_type === t).length })) },
    competency: { lapsedInWindow: lapsedIn.length, jobsAfterLapse },
    totals: { hours: r1(totalH), correctiveH: r1(corrH), downtimeH: r1(sum(done, (r) => r.x_downtime_h)), correctiveDowntimeH: r1(sum(corrective, (r) => r.x_downtime_h)),
      labourZar: zar(totalH * L), correctiveLabourZar: zar(corrH * L), partsZar: zar(sum(done, (r) => partsOf(r))), poZar: zar(sum(pos, (p) => p.amount_untaxed)),
      correctiveDowntimeZar: zar(sum(corrective, (r) => r.x_downtime_h * rate(r.equipment_id))) }
  };

  // ---- (b) the planted events ----
  const share = A.share.value;
  const ev = (o) => ({ risk: false, ...o, avoided: avoided(o.loss, share[o.confidence]) });
  const hseOf = (key) => hse.filter((e) => e.x_planted === key).map((e) => e.name);
  const permitOf = (key) => permits.filter((p) => p.x_planted === key);
  const poOf = (key) => pos.filter((p) => p.x_planted === key);
  const seal = planted("repeat_seal_blocked_flush"), ring = planted("wrong_wear_ring_qty"), band = planted("over_band_ring_left");
  const loto = planted("loto_near_miss_flush")[0], lotoPermit = permits.find((p) => p.id === loto.x_permit_id);
  const isoList = M("documents.document").find((d) => d.x_kind === "ISOLATION" && d.equipment_id === loto.equipment_id).x_points.map((p) => p.point);
  const missing = isoList.filter((p) => !lotoPermit.isolations.some((i) => i.point === p));
  const ret = planted("millwright_retires")[0], otherSeals = done.filter((r) => r.x_job_type === "pump_seal" && r !== ret);
  const lift = planted("lifting_near_miss")[0];
  const valve = planted("valve_actuator_no_spare")[0], sleeve = planted("sleeve_stockout_midstrip")[0];
  const late = planted("competency_lapse_late"), pw = permitOf("permit_waits"), pwJobs = pw.map((p) => mr.find((r) => r.id === p.request_id));
  const actuator = M("product.product").find((p) => p.default_code === "STK-4501");
  const refs = {
    note: ["src/actions-legacy.mjs", "verify_knowledge_note"], mined: ["src/odoo-sync.mjs", "mined as candidate notes"], debrief: ["src/agents-legacy.mjs", 'name: "Debrief"'],
    ctx: ["src/kg/tools.mjs", "asset_context"], stock: ["src/odoo-sync.mjs", "StockItem"], parts: ["src/agents-legacy.mjs", 'name: "Parts Readiness"'], reserve: ["packages/core/base-ops/actions.mjs", "reserve_parts"],
    req: ["packages/core/base-ops/actions.mjs", "raise_purchase_requisition"], band: ["src/functions.mjs", "export function bandCheck"], dev: ["src/agents-legacy.mjs", "raise_deviation"],
    lock: ["src/functions.mjs", "export function stepLock"], iso: ["packages/core/base-ops/functions.mjs", "export function isolationOf"], pack: ["src/safety.mjs", "export function safetyPack"],
    guard: ["packages/core/base-ops/agents.mjs", '"Permit Guard"(ctx)'], steward: ["src/agents-legacy.mjs", 'name: "Procedure Steward"'], release: ["src/actions-legacy.mjs", "propose_procedure_version"],
    comp: ["packages/core/base-ops/functions.mjs", "export function competenceCheck"], cover: ["packages/packs/water/agents.mjs", 'name: "Shift Cover"'], sched: ["src/agents-legacy.mjs", "Scheduler(ctx)"], permit: ["packages/core/base-ops/actions.mjs", "request_permit"]
  };
  const events = [
    ev({ key: "repeat_seal_blocked_flush", title: "Repeat seal failure from a blocked flush", records: seal.map((r) => r.name),
      what: `${tagOf(seal[0])} had ${seal.length} SEAL-LEAK jobs (${seal.map((r) => `${r.name} ${r.x_started_at.slice(0, 10)}`).join(", ")}). The first two put it down to wear or dry running; only ${seal.at(-1).name} found the partly blocked seal-flush line.`,
      capability: { name: "Verified know-how notes (Phase E: Odoo notes mined, verify_knowledge_note, pushed to briefs) with the repeat history in asset_context and the Debrief root-cause question", refs: [refs.mined, refs.note, refs.ctx, refs.debrief] },
      mechanism: `The former staff's note "rod the seal-flush orifice every seal job" was in the records from ${firstSeen(/seal-flush orifice/)}; verified for the pump family, it reaches the next seal job's brief, and the history shows the earlier SEAL-LEAK on the same pump (${Math.round((ms(seal[1].x_started_at) - ms(seal[0].x_started_at)) / DAY)} days before; outside the ${A.repeatWindowDays.value}-day repeat count).`,
      loss: jobsLoss(seal.slice(1)), confidence: "medium", reason: "The note existed before the first failure, but a technician still has to act on it at the job; the loss counted is the second and third seal jobs only." }),
    ev({ key: "wrong_wear_ring_qty", title: "Wrong wear-ring quantity ordered", records: [...ring.map((r) => r.name), ...poOf("wrong_wear_ring_qty").map((p) => p.name)],
      what: `${tagOf(ring[0])} overhaul ${ring[0].name} found both rings over the limit, but the kit came from BOM rev 2 (1 ring per pump). One ring was fitted; PO ${poOf("wrong_wear_ring_qty").map((p) => p.name).join(", ")} bought the other, and ${ring[1].name} took a second outage to fit it.`,
      capability: { name: "StockItem spares from the corrected Odoo BOM (2 per pump) in asset_context (Phase A/B, G5/G7), with the verified note", refs: [refs.stock, refs.ctx, refs.mined, refs.note] },
      mechanism: `The job's spares list shows 2 wear rings per double-suction pump, and the former staff's "both wear rings, always" note (in the records from ${firstSeen(/Both wear rings/)}) is in the brief.`,
      loss: jobsLoss(ring.slice(1)), confidence: "medium", reason: "The BOM fix itself was a data correction (G7); WaterOS makes it and the note visible at kitting, but kitting is still a person's act." }),
    ev({ key: "over_band_ring_left", title: "Over-band wear ring left in service", records: band.map((r) => r.name),
      what: `${tagOf(band[0])} overhaul ${band[0].name} found ring clearance ${band[0].x_as_found["diametral-clearance"]} mm against the 0.60 limit; no rings were reserved and it was boxed up. ${band[1].name} (${band[1].x_started_at.slice(0, 10)}) followed: rings wiped, impeller eye rubbed, insurance impeller fitted.`,
      capability: { name: "Spec bands on as-found readings: bandCheck and a proposed raise_deviation for the engineer (Technician Copilot), with Parts Readiness", refs: [refs.band, refs.dev, refs.parts] },
      mechanism: "The out-of-band reading becomes a recorded deviation an engineer must disposition, rather than a supervisor's verbal call; the earlier as-found trend tells planning to kit rings.",
      loss: jobsLoss(band.slice(1), ["STK-4112"]), confidence: "medium", reason: "WaterOS records and escalates the breach but does not forbid running on; the 2 wear rings are excluded because they were needed either way." }),
    ev({ key: "loto_near_miss_flush", title: "LOTO near-miss: seal flush not isolated", risk: true, records: [loto.name, lotoPermit.name, ...hseOf("loto_near_miss_flush")],
      what: `On ${tagOf(loto)} seal job ${loto.name}, permit ${lotoPermit.name} listed ${lotoPermit.isolations.length} of the ${isoList.length} points on the equipment isolation list; missing: ${missing.join("; ")}. Flush water at line pressure sprayed the fitter's face shield (${hseOf("loto_near_miss_flush").join(", ")}, high).`,
      capability: { name: "Isolation gate (Phase C ruling 5): stepLock and isolationOf against the Odoo isolation list, and Permit Guard's safety-pack check", refs: [refs.lock, refs.iso, refs.pack, refs.guard] },
      mechanism: `The intrusive step stays locked until every point on the list is applied; the permit had ${missing.length} not applied.`,
      loss: loss({}), confidence: "medium", reason: "The missing point is on the equipment's own list and the gate locks the intrusive step, but isolations are self-recorded with no second-person verifier, so a point ticked but not actually applied would pass." }),
    ev({ key: "millwright_retires", title: "Senior millwright retires with undocumented know-how", records: [ret.name],
      what: `${baseline.formerStaff.role} left on ${retired.departure_date} with no handover. ${tagOf(ret)} seal job ${ret.name} booked ${ret.duration} h against a median of ${median(otherSeals.map((r) => r.duration))} h for the other seal jobs; the note records 3 hours re-measuring an oval sleeve.`,
      capability: { name: "Tribal knowledge capture (Phase E): technician notes mined, verify_knowledge_note by an engineer, Procedure Steward's SOP change, Debrief at close", refs: [refs.mined, refs.note, refs.steward, refs.debrief] },
      mechanism: `"Measure the sleeve OD at 3 points" was in the former staff's notes from ${firstSeen(/sleeve OD at 3 points/)}; mined, verified and pushed to the family, it is in the brief before the strip.`,
      loss: loss({ rule: "excess over the median seal job", jobs: [ret.name], hours: ret.duration - median(otherSeals.map((r) => r.duration)), downtimeH: ret.x_downtime_h - median(otherSeals.map((r) => r.x_downtime_h)),
        downtimeZar: (ret.x_downtime_h - median(otherSeals.map((r) => r.x_downtime_h))) * rate(ret.equipment_id) }),
      confidence: "medium", reason: "The note was in the records; whether a mined note is verified and read in time is people's work. Excess is measured against only 5 other seal jobs." }),
    ev({ key: "lifting_near_miss", title: "Lifting near-miss at step 6", risk: true, records: [lift.name, ...hseOf("lifting_near_miss")],
      what: `During ${tagOf(lift)} overhaul ${lift.name} the upper casing swung toward the guard rail: the beam was rigged over the pump end, as SOP rev C step 6 gave no rigging order (${hseOf("lifting_near_miss").join(", ")}, high).`,
      capability: { name: "Safety pack lifting section, SOP v4 released through propose_procedure_version, and the verified rigging note", refs: [refs.pack, refs.release, refs.note] },
      mechanism: `"Rig the beam over the motor end first" was in the former staff's notes from ${firstSeen(/motor end first/)}; verified, it is on the step and in the pack, and Procedure Steward puts it to the SOP authors.`,
      loss: loss({}), confidence: "medium", reason: "The pack lists the lift steps and masses but has no lifting-equipment register (certificate is null in safety.mjs); the rigging order relies on the verified note or SOP rev D." }),
    ev({ key: "valve_actuator_no_spare", title: "Valve actuator failed with no spare", records: [valve.name, ...poOf("valve_actuator_no_spare").map((p) => p.name)],
      what: `${tagOf(valve)} (${valve.name}) actuator burnt out. The actuator is stocked at min ${actuator.x_reorder_min} / max ${actuator.x_reorder_max}, so emergency PO ${poOf("valve_actuator_no_spare").map((p) => `${p.name} (${p.x_lead_days} d lead + ${p.x_late_days} d late)`).join(", ")} was raised; the job waited ${valve.x_parts_wait_h} h with the filter's outlet on the handwheel.`,
      capability: { name: "Valve boards with StockItem stock (Phase C G9, Phase A G5), and Parts Readiness' purchase requisition", refs: [refs.stock, refs.parts, refs.req] },
      mechanism: "The 48 filter valves share one actuator model with zero stock; the valve board and spares view show it, prompting an insurance spare.",
      loss: loss({ rule: "parts wait as downtime, plus the emergency premium", jobs: [valve.name], downtimeH: valve.x_parts_wait_h, downtimeZar: valve.x_parts_wait_h * rate(valve.equipment_id), premiumZar: sum(poOf("valve_actuator_no_spare"), premiumOf) }),
      confidence: "low", reason: "WaterOS shows the zero stock but has no critical-spares rule; holding a spare is a stocking decision a person must make." }),
    ev({ key: "sleeve_stockout_midstrip", title: "Sleeve stock-out found mid-strip", records: [sleeve.name, ...poOf("sleeve_stockout_midstrip").map((p) => p.name)],
      what: `${tagOf(sleeve)} seal job ${sleeve.name}: the sleeve was scored, the system showed sleeves on the shelf, and the bin was empty. Emergency PO ${poOf("sleeve_stockout_midstrip").map((p) => p.name).join(", ")}; the pump stood stripped ${sleeve.x_parts_wait_h} h.`,
      capability: { name: "StockItem on-hand and bin, reserve_parts before the strip, and the \"check stock before you strip\" watch-out", refs: [refs.stock, refs.reserve, refs.parts] },
      mechanism: "A reservation and kit pick before isolation finds the empty bin while the pump is still whole.",
      loss: loss({ rule: "parts wait as downtime, plus the emergency premium", jobs: [sleeve.name], downtimeH: sleeve.x_parts_wait_h, downtimeZar: sleeve.x_parts_wait_h * rate(sleeve.equipment_id), premiumZar: sum(poOf("sleeve_stockout_midstrip"), premiumOf) }),
      confidence: "low", reason: "WaterOS reads the same wrong Odoo count; only a physical pick catches it, and Parts Readiness auto-reserves bearings only (agents-legacy.mjs), so the sleeve pick is a person's step." }),
    ev({ key: "competency_lapse_late", title: "Work signed off after a competency lapsed", risk: true, records: [...late.map((r) => r.name), ...hseOf("competency_lapse_late")],
      what: `${late.map((r) => `${tagOf(r)} ${r.name}`).join(" and ")} were done after the millwright's trade certificate expired on ${baseline.competency.jobsAfterLapse[0]?.expired}; found by a permit audit (${hseOf("competency_lapse_late").join(", ")}).`,
      capability: { name: "competenceCheck at assignment (Scheduler) and Shift Cover's 30-day lapsing list", refs: [refs.comp, refs.sched, refs.cover] },
      mechanism: "Shift Cover lists the certificate 30 days before it lapses, and the Scheduler agent leaves a lapsed holder out of its proposals (a direct assignment is not checked).",
      loss: loss({}), confidence: "medium", reason: "The expiry is in the HR record and Shift Cover lists it 30 days ahead, but only the Scheduler agent's proposal filters lapsed holders: a person assigning directly through schedule_work is not stopped." }),
    ev({ key: "permit_waits", title: "Repeated permit waits", records: [...pw.map((p) => p.name), ...pwJobs.map((r) => r.name)],
      what: `${pw.length} weekend call-outs (${pwJobs.map((r) => tagOf(r)).join(", ")}) waited ${r1(sum(pw, (p) => p.x_wait_h))} h in all (${Math.min(...pw.map((p) => p.x_wait_h))}-${Math.max(...pw.map((p) => p.x_wait_h))} h each) for an issuer who was not on site.`,
      capability: { name: "request_permit to the shift supervisor (Phase C G6), with Permit Guard", refs: [refs.permit, refs.guard] },
      mechanism: "The crew requests the permit from the breakdown call, so the issuer travels while the crew does; the isolation list is ready.",
      loss: loss({ rule: "permit wait: one person idle and the equipment down", jobs: pwJobs.map((r) => r.name), hours: sum(pw, (p) => p.x_wait_h), downtimeH: sum(pw, (p) => p.x_wait_h), downtimeZar: sum(pw, (p) => p.x_wait_h * rate(p.equipment_id)) }),
      confidence: "medium", reason: "The issuer still has to travel; only the overlap is saved." })
  ];

  // ---- (c) patterns beyond the planted ten ----
  const repeatOthers = repeats.filter(({ r }) => !r.x_planted).map(({ r }) => r);
  const otherPermits = permits.filter((p) => !p.x_planted && p.request_id && !repeatOthers.some((r) => r.id === p.request_id));
  const otherWaits = waits.filter((r) => !r.x_planted);
  const isoHse = hse.filter((e) => !e.x_planted && /depressuris|isolat/i.test(e.root_cause || ""));
  const pat = (o) => ({ risks: 0, ...o, avoided: avoided(o.loss, o.share) });
  const patterns = [
    pat({ key: "permit_waits_all", title: "Permit waits on every other job", records: otherPermits.map((p) => p.name),
      what: `${otherPermits.length} other permits waited ${r1(sum(otherPermits, (p) => p.x_wait_h))} h in all (mean ${r1(sum(otherPermits, (p) => p.x_wait_h) / otherPermits.length)} h); the issuer was on site for these.`,
      capability: "request_permit", share: A.permitWaitShare.value,
      loss: loss({ rule: "permit wait", hours: sum(otherPermits, (p) => p.x_wait_h), downtimeH: sum(otherPermits, (p) => p.x_wait_h), downtimeZar: sum(otherPermits, (p) => p.x_wait_h * rate(p.equipment_id)) }) }),
    pat({ key: "parts_wait_all", title: "Parts waits on every other job", records: otherWaits.map((r) => r.name),
      what: `${otherWaits.length} other jobs waited for parts (${r1(sum(otherWaits, (r) => r.x_parts_wait_h))} h). In this data every parts wait is a planted event: planned work is kitted ahead and breakdowns found stock.`,
      capability: "Parts Readiness", share: [0, 0], loss: loss({ rule: "parts wait", downtimeH: sum(otherWaits, (r) => r.x_parts_wait_h), downtimeZar: sum(otherWaits, (r) => r.x_parts_wait_h * rate(r.equipment_id)) }) }),
    pat({ key: "repeat_failures_all", title: `Other repeat failures within ${A.repeatWindowDays.value} days`, records: repeatOthers.map((r) => r.name),
      what: `${repeatOthers.length} corrective jobs repeated the same failure code on the same equipment within ${A.repeatWindowDays.value} days (${[...new Set(repeatOthers.map((r) => r.x_failure_code))].join(", ")}).`,
      capability: "asset_context history and Debrief", share: A.repeatShare.value, loss: jobsLoss(repeatOthers) }),
    pat({ key: "isolation_hse", title: "Other HSE events with an isolation root cause", records: isoHse.map((e) => e.name), risks: isoHse.length,
      what: `${isoHse.map((e) => `${e.name} (${e.category.replace("_", " ")}, ${tagOf(e) || "no tag"})`).join(", ")}: root cause "${isoHse.map((e) => e.root_cause.replace(/\.$/, "")).join("; ")}". The equipment isolation list carries the depressurise-and-flush point. The other ${hse.length - hse.filter((e) => e.x_planted).length - isoHse.length} unplanted events (housekeeping, tool lanyard, banksman, guard, barrier, two-person rule, drum gasket) are outside what WaterOS does.`,
      capability: "isolation gate (stepLock, isolationOf)", share: [0, 0], loss: loss({}) }),
    pat({ key: "single_person_knowledge", title: "Know-how held by one person", records: [],
      what: `${baseline.formerStaff.role} did ${theirs.length} jobs, ${baseline.formerStaff.overhauls} of the ${overhauls.length} pump overhauls, and wrote ${knowHow.length} distinct lessons no one else recorded. The Phase E miner reads every one of them as a candidate note.`,
      capability: "Phase E mining and verify_knowledge_note", share: [0, 0], loss: loss({}) }),
    pat({ key: "competency_lapses_all", title: "Competencies lapsing in the window", records: [],
      what: `${lapsedIn.length} certificates lapsed in the 18 months; ${jobsAfterLapse.length} jobs were done on a lapsed one (the planted event). Shift Cover lists each 30 days ahead.`,
      capability: "Shift Cover", share: [0, 0], loss: loss({}) })
  ];

  // ---- (d) totals ----
  const all = [...events, ...patterns];
  const tot = (k) => ({ hours: r1(sum(all, (e) => e.avoided[k].hours)), downtimeH: r1(sum(all, (e) => e.avoided[k].downtimeH)), zar: zar(sum(all, (e) => e.avoided[k].zar)) });
  const totals = {
    conservative: tot("conservative"), likely: tot("likely"),
    painPoints: [...events.map((e) => e.title), ...patterns.filter((p) => p.share[1] > 0 || p.key === "single_person_knowledge" || p.key === "competency_lapses_all").map((p) => p.title)],
    risksAvoided: [...events.filter((e) => e.risk).map((e) => ({ key: e.key, records: e.records.filter((x) => x.startsWith("HSE")), confidence: e.confidence })),
      ...isoHse.map((e) => ({ key: "isolation_hse", records: [e.name], confidence: "low" }))]
  };
  totals.perYear = Object.fromEntries(["conservative", "likely"].map((k) => [k, { hours: r1(totals[k].hours / baseline.span.years), zar: zar(totals[k].zar / baseline.span.years) }]));
  return { simulation: "Simulation on synthetic data: the Riverbend Odoo emulator, seed 11. Not measured at a real works.", assumptions: A, baseline, events, patterns, totals };
}

const RISK_LABEL = { loto_near_miss_flush: "LOTO near-miss, seal flush", lifting_near_miss: "lifting near-miss", competency_lapse_late: "work done on a lapsed competency", isolation_hse: "isolation event" };
const COUNT_LABEL = { asFound: "as-found readings", hse: "HSE events", pos: "purchase orders", stockMoves: "stock moves" };
const riskLabel = (k) => RISK_LABEL[k] ?? k.replace(/_/g, " ");
const JOB_LABEL = { pump_ring2: "second wear-ring fit", res_pm: "reservoir inspection", gen_cm: "generator repair", pump_ringfail: "wear-ring failure repair", pump_coupling: "pump coupling repair" };
export const jobLabel = (k) => JOB_LABEL[k] ?? k.replace(/_/g, " ");
const valueText = (v) => typeof v !== "object" ? v : Array.isArray(v) ? v.map((x) => `${x * 100}%`).join(" to ")
  : Object.entries(v).map(([k, x]) => `${k} ${Array.isArray(x) ? x.map((y) => `${y * 100}%`).join("-") : `R${x}`}`).join(", ");

export function toMarkdown(R) {
  const B = R.baseline, T = R.totals, out = [];
  const p = (...l) => out.push(...l);
  const rng = (e, f, fmt = (x) => x) => `${fmt(e.avoided.conservative[f])}-${fmt(e.avoided.likely[f])}`;
  const top = [...R.events].sort((a, b) => b.avoided.likely.zar - a.avoided.likely.zar);
  p("# WaterOS year-on report: pain points solved and risks avoided", "",
    `> **${R.simulation}** Every figure comes from the emulator's ${B.span.years}-year Odoo history (${B.span.from} to ${B.span.to}) or from a labelled assumption below. Roles only: no person is named.`, "");
  p("## Executive summary", "",
    `- **Question:** if the system runs for over a year with all data collected, which pain points does it solve, and which risks or incidents does it avoid?`,
    `- **Baseline (18 months, synthetic):** ${B.counts.done} jobs closed, ${B.totals.hours} booked hours (${B.totals.correctiveH} corrective), ${B.totals.correctiveDowntimeH} h of corrective downtime, ${B.repeats.count} repeat failures, ${B.permits.waitH} h of permit waits, ${B.stockouts.partsWaitH} h of parts waits, ${B.stockouts.emergencyPos} emergency POs and ${B.counts.hse} HSE events (${Object.values(B.hse).reduce((s, c) => s + c.high, 0)} high).`,
    `- **Avoided over the 18 months:** ${T.conservative.hours}-${T.likely.hours} labour hours, ${T.conservative.downtimeH}-${T.likely.downtimeH} downtime hours and ${fmtR(T.conservative.zar)}-${fmtR(T.likely.zar)} (conservative-likely). Per year: ${fmtR(T.perYear.conservative.zar)}-${fmtR(T.perYear.likely.zar)}.`,
    `- **Risks avoided:** ${T.risksAvoided.length}: ${T.risksAvoided.map((r) => `${r.records.join(", ")} (${riskLabel(r.key)}, ${r.confidence} confidence)`).join("; ")}. Their value is not put in rand.`,
    `- **Pain points solved:** ${T.painPoints.length}, all 10 planted events and ${T.painPoints.length - 10} wider patterns.`,
    `- **Top 5 by likely value:** ${top.slice(0, 5).map((e) => `${e.title} (${fmtR(e.avoided.likely.zar)}, ${e.confidence})`).join("; ")}.`,
    `- **Read with care:** most of the rand is downtime priced by assumption, and ${top.slice(0, 3).filter((e) => e.confidence === "low").length} of the three largest items are low-confidence. With the downtime rate at zero the likely total falls to ${fmtR(R.events.concat(R.patterns).reduce((s, e) => s + (e.loss.hours * R.assumptions.labourZarPerH.value + e.loss.partsZar + e.loss.premiumZar) * (e.share ?? R.assumptions.share.value[e.confidence])[1], 0))}.`, "");

  p("## Assumptions", "", "| Assumption | Value | Basis |", "|---|---|---|");
  for (const a of Object.values(R.assumptions)) p(`| ${a.label} | ${valueText(a.value)} | ${a.basis} |`);
  p("", "Rand figures exclude VAT. Parts are valued at the stock move's unit price; the emergency premium is the PO price over the product's standard price.", "");

  p("## Baseline: 18 months as the data shows them", "",
    `Records: ${Object.entries(B.counts).map(([k, v]) => `${v} ${COUNT_LABEL[k] ?? k}`).join(", ")}.`, "",
    "**Corrective jobs by asset class (MTTR)**", "", "| Class | Jobs | Request to done, mean h | Booked h, mean | Downtime h, mean |", "|---|---|---|---|---|");
  for (const [k, m] of Object.entries(B.mttr).sort()) p(`| ${k.replace(/_/g, " ")} | ${m.jobs} | ${m.requestToDoneH} | ${m.bookedH} | ${m.downtimeH} |`);
  p("", `- **Repeat failures:** ${B.repeats.count} corrective jobs repeated the same failure code on the same equipment within ${B.repeats.windowDays} days.`,
    `- **Stock-outs:** ${B.stockouts.jobs.length} jobs waited ${B.stockouts.partsWaitH} h for parts (${B.stockouts.jobs.join(", ")}); ${B.stockouts.emergencyPos} emergency POs worth ${fmtR(B.stockouts.emergencyZar)}, of which ${fmtR(B.stockouts.premiumZar)} was the emergency premium.`,
    `- **Permits:** ${B.permits.count} permits, ${B.permits.waitH} h of waiting (mean ${B.permits.meanH} h); ${B.permits.over2h} waited over 2 h, ${B.permits.issuerOffSite} with the issuer off site.`,
    `- **HSE events:** ${Object.entries(B.hse).map(([c, v]) => `${c.replace("_", " ")} ${v.count} (high ${v.high}, medium ${v.medium}, low ${v.low})`).join("; ")}.`,
    `- **Knowledge held by one person:** ${B.formerStaff.role} did ${B.formerStaff.jobs} jobs, ${B.formerStaff.overhauls} of ${B.formerStaff.allOverhauls} pump overhauls, and holds ${B.formerStaff.knowHowLines} lessons found in no one else's notes. Job types only one person ever did: ${B.formerStaff.singlePersonJobTypes.map((t) => `${jobLabel(t.type)} (${t.jobs})`).join(", ")}.`,
    `- **Competency:** ${B.competency.lapsedInWindow} certificates lapsed in the window; ${B.competency.jobsAfterLapse.length} jobs were done on a lapsed one (${B.competency.jobsAfterLapse.map((j) => `${j.job}, ${j.competency}`).join("; ")}).`,
    `- **Cost:** ${B.totals.hours} booked hours (${fmtR(B.totals.labourZar)} at the assumed rate; corrective ${fmtR(B.totals.correctiveLabourZar)}), parts issued ${fmtR(B.totals.partsZar)}, PO spend ${fmtR(B.totals.poZar)}, downtime ${B.totals.downtimeH} h of which ${B.totals.correctiveDowntimeH} h corrective (${fmtR(B.totals.correctiveDowntimeZar)} at the assumed rates).`, "");

  p("## The ten planted events", "", "| Event | WaterOS capability | Confidence | Hours avoided | Downtime h avoided | Rand avoided |", "|---|---|---|---|---|---|");
  for (const e of R.events) p(`| ${e.title} | ${e.capability.name} | ${e.confidence} | ${rng(e, "hours")} | ${rng(e, "downtimeH")} | ${rng(e, "zar", fmtR)} |`);
  p("");
  for (const e of R.events) {
    p(`### ${e.title}`, "", `- **What happened:** ${e.what}`, `- **Capability:** ${e.capability.name} (${e.capability.refs.map(([f, n]) => `\`${n}\` in ${f}`).join(", ")}).`,
      `- **Mechanism:** ${e.mechanism}`,
      `- **Loss counted:** ${e.loss.rule === "none" ? "none in hours or rand: this is a risk avoided" : `${e.loss.rule}: ${e.loss.hours} h labour, ${e.loss.downtimeH} h downtime, parts ${fmtR(e.loss.partsZar)}, premium ${fmtR(e.loss.premiumZar)}, total ${fmtR(e.loss.zar)}`}.`,
      `- **Avoided (conservative-likely):** ${rng(e, "hours")} h, ${rng(e, "downtimeH")} h downtime, ${rng(e, "zar", fmtR)}.`,
      `- **Confidence:** ${e.confidence}. ${e.reason}`, `- **Records:** ${e.records.join(", ")}.`, "");
  }

  p("## Patterns beyond the planted ten", "", "| Pattern | What the data shows | WaterOS | Share addressed | Rand avoided |", "|---|---|---|---|---|");
  for (const x of R.patterns) p(`| ${x.title} | ${x.what} | ${x.capability} | ${x.share[1] ? `${x.share[0] * 100}-${x.share[1] * 100}%` : "not priced"} | ${rng(x, "zar", fmtR)} |`);
  p("");

  p("## Totals", "", "| | Conservative | Likely |", "|---|---|---|",
    `| Labour hours avoided | ${T.conservative.hours} | ${T.likely.hours} |`, `| Downtime hours avoided | ${T.conservative.downtimeH} | ${T.likely.downtimeH} |`,
    `| Rand avoided, 18 months | ${fmtR(T.conservative.zar)} | ${fmtR(T.likely.zar)} |`, `| Rand avoided, per year | ${fmtR(T.perYear.conservative.zar)} | ${fmtR(T.perYear.likely.zar)} |`, "",
    `**Pain points solved (${T.painPoints.length}):** ${T.painPoints.join("; ")}.`, "",
    `**Risks or incidents avoided (${T.risksAvoided.length}):** ${T.risksAvoided.map((r) => `${r.records.join(", ")} ${riskLabel(r.key)} (${r.confidence})`).join("; ")}.`, "");

  p("## Simulated versus measured", "",
    "- **From the data:** every count, hour, downtime hour, parts value, PO value and premium, and the dates the lessons first appear in the notes.",
    "- **Assumed:** the labour rate, the downtime rates, the repeat window and every share avoided (the Assumptions table).",
    "- **Simulated:** the whole history. It is synthetic, with the ten events planted on purpose, so it shows what WaterOS's rules would catch in a plausible year, not what a real works will save.",
    "- **Not counted:** the value of an injury avoided, regulatory exposure, and the preparation time per job in the artisan story (about 2.6-10.25 h falling to 0.5-1.7 h, estimated as the sum of each sub-task's range in the re-run report), which would add labour hours on every job if it holds.", "");
  return out.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.stdout.write(toMarkdown(yearOn()));
