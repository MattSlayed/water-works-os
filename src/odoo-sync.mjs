// WaterOS <-> Odoo (plan phase A2). syncFromOdoo pulls the CMMS/ERP one way into the ontology, in the atlas-sync diff
// pattern turned round: Odoo is the source of truth for what it holds, and never overwrites what WaterOS changed
// (rulings 3-17). odooWriteBack sends Odoo only what WaterOS made: new work orders, their close, reservations (ruling 19).
import { createHash } from "node:crypto";
import { chunkByHeading } from "@novatek/core/kg/chunks.mjs";
import { currentProcedure, procedureOnAsset, stepNamed, assetIsolation, competenceCounts } from "./functions.mjs";
import { actionIds, reconcileGrants } from "./actions.mjs";

// every model read names its fields (a default read would fetch an employee's private fields too)
const FIELDS = {
  "res.users": ["x_wwos_person"],
  "hr.employee": ["name", "x_wwos_person"],
  "hr.skill": ["x_key"],
  "hr.employee.skill": ["employee_id", "skill_id", "x_expiry"],
  "maintenance.stage": ["name", "done"],
  "maintenance.equipment.category": ["name", "x_template"],
  "maintenance.equipment": ["name", "x_tag", "x_wwos_asset", "x_wwos_valve", "category_id", "serial_no", "model", "x_make", "effective_date", "x_zone", "x_criticality", "x_state", "x_bom"],
  "product.product": ["name", "default_code", "standard_price", "x_lead_days", "seller_id", "x_bin", "x_wwos_erp_no"],
  "stock.location": ["usage"],
  "stock.quant": ["product_id", "location_id", "quantity", "reserved_quantity"],
  "maintenance.request": ["name", "x_subject", "maintenance_type", "equipment_id", "stage_id", "priority", "user_id", "schedule_date", "close_date", "duration", "x_requested_at", "x_started_at",
    "x_as_found", "x_failure_code", "x_root_cause", "x_tech_notes", "x_permit_ref", "x_downtime_h", "x_parts_wait_h", "x_done_at"],
  "x_permit": ["name", "kind", "equipment_id", "request_id", "issued_at", "closed_at", "x_requested_at", "state", "receiver_id", "x_wait_h", "isolations", "x_note"],
  "x_lifting.equipment": ["name", "x_tag", "x_kind", "x_swl_t", "x_zone", "equipment_id", "x_cert_no", "x_cert_expiry"],
  "x_hse.event": ["name", "state", "equipment_id", "request_id", "date", "category", "severity", "description", "root_cause", "corrective_action"],
  "documents.document": ["name", "x_kind", "x_equipment_category", "equipment_id", "x_revision", "x_status", "x_effective_date", "x_body", "x_steps", "x_points", "x_min_access"]
};
const STATE = { "New Request": "requested", Approved: "open", Planned: "scheduled", Permit: "scheduled", "In Progress": "in_progress", Done: "closed", Cancelled: "cancelled" };
// a stage's name says (a Cancelled stage flagged done is still a cancel); a renamed stage Odoo flags done is a close
// (Phase G1b review M5, review 2 M-e)
const stateOf = (s) => STATE[s?.name] ?? (s?.done ? "closed" : null);
const PRIORITY = { 3: "P1", 2: "P2", 1: "P3", 0: "P4" };
const sha = (s) => createHash("sha256").update(s).digest("hex");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const val = (v) => (v === false || v === undefined ? null : v); // Odoo reads an empty value as false
const m2o = (v) => (Array.isArray(v) ? v[0] : val(v));
const iso = (t) => (t ? `${t.replace(" ", "T")}Z` : null);
const dt = (isoStr) => String(isoStr).slice(0, 19).replace("T", " ");
const woIdOf = (name) => (name.startsWith("WO-") ? name : `WO-${name.replace(/\//g, "-")}`);

// one read per model, of the wanted fields it has (write_date too where it exists: an Odoo emulator may have none)
async function pull(odoo) {
  const out = {};
  await Promise.all(Object.entries(FIELDS).map(async ([model, wanted]) => {
    const has = await odoo.call(model, "fields_get", [], { attributes: ["type"] });
    const fields = [...wanted, "write_date"].filter((f) => f in has);
    out[model] = await odoo.searchRead(model, [], fields, model === "hr.employee" ? { context: { active_test: false } } : {});
  }));
  return out;
}

// A person WaterOS does not hold (the retired millwright) is named in no imported text: not by full name, first name or
// surname alone (ruling 8).
function cleaner(d) {
  const strangers = d["hr.employee"].filter((e) => !e.x_wwos_person).flatMap((e) => [e.name, e.name.split(" ")[0], e.name.split(" ").at(-1)]).filter(Boolean).sort((a, b) => b.length - a.length);
  const named = strangers.length ? new RegExp(`(?<![\\w-])(?:${strangers.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\w-])`, "gi") : null;
  return (s) => (s ? (named ? String(s).replace(named, "[withheld]") : String(s)) : null);
}

// A technician-note line that gives advice (Phase E ruling 7): a sentence or clause starting with one of these verbs, or
// "always." or "never". shortcut: the verbs the Riverbend notes use; widen them from a real site's notes.
export const LESSON = /(?:^|[.:;]\s+)(?:measure|rig|rod|break|torque|check|order|clear)\s+(?:the|it|at|stock|both|\d)\b|\balways[.!]|\bnever\b/i;

// An Odoo permit's isolations, each with a stable id and its applier (a person WaterOS holds, else null), so a second
// person verifies it (Phase G2 review). Odoo's own applier id, line id and applied time are kept too: they tell one
// application from another, even between two people WaterOS does not hold (G1b reviews 4, 5). Shared by the sync and
// the poll.
const isolationsOf = (p, clean, applier) => (p.isolations || []).map((i, k) => ({ isoId: `${p.name}/${k + 1}`, point: clean(i.point), kind: clean(i.type), lockNo: clean(i.lock_no),
  state: "applied", appliedBy: applier(i.applied_by_id), odooApplier: m2o(i.applied_by_id) ?? null, verified: !!i.verified, verifiedBy: i.verified ? "ODOO" : null,
  ...(i.id ? { odooLine: i.id } : {}), ...(i.applied_at ? { appliedAt: i.applied_at } : {}) }));

// The ontology objects (and links) an Odoo pull stands for. Pure: it reads the ontology, writes nothing.
function mapAll(ont, d, { suppliers }) {
  const byId = (model) => new Map(d[model].map((r) => [r.id, r]));
  const userPerson = new Map(d["res.users"].map((u) => [u.id, val(u.x_wwos_person)]));
  const empPerson = new Map(d["hr.employee"].map((e) => [e.id, val(e.x_wwos_person)]));
  const person = (id) => (id && ont.get(id)?.type === "Person" ? id : null);
  const clean = cleaner(d);
  const cats = byId("maintenance.equipment.category"), stages = byId("maintenance.stage"), products = byId("product.product");
  // equipment -> its WaterOS asset: a seeded asset by x_wwos_asset, or the valve asset the sync makes
  const equip = new Map(d["maintenance.equipment"].map((e) => [e.id, { rec: e, assetId: val(e.x_wwos_asset) || (e.x_wwos_valve ? `AST-VLV-${e.x_tag}` : null), tag: e.x_tag }]));
  const assetOf = (eqId) => equip.get(m2o(eqId))?.assetId ?? null;
  const reqs = byId("maintenance.request");
  const woOf = (reqId) => (m2o(reqId) && reqs.get(m2o(reqId)) ? woIdOf(reqs.get(m2o(reqId)).name) : null);
  const items = [];
  // mode: "own" (Odoo's object), "fill" (WaterOS's seed object, only filled in), override: fields Odoo wins on even then
  const add = (model, rec, obj, links = [], override = []) => items.push({ obj, model, rec, links, override });

  for (const { rec: e, assetId } of equip.values()) {
    if (!e.x_wwos_valve || !assetId) continue;
    const valve = ont.get(e.x_wwos_valve), cat = cats.get(m2o(e.category_id));
    add("maintenance.equipment", e, { id: assetId, type: "Asset", name: e.name, positionTag: e.x_tag, positionId: valve ? valve.id : null, zoneId: valve?.zoneId ?? val(e.x_zone),
      template: val(cat?.x_template), assetClass: val(cat?.name), make: val(e.x_make), model: val(e.model), serial: val(e.serial_no), hero: false,
      criticality: val(e.x_criticality), state: val(e.x_state), installed: val(e.effective_date) });
  }

  const internal = new Set(d["stock.location"].filter((l) => l.usage === "internal").map((l) => l.id));
  const sum = (pid, f) => d["stock.quant"].filter((q) => m2o(q.product_id) === pid && internal.has(m2o(q.location_id))).reduce((a, q) => a + (q[f] || 0), 0);
  for (const p of products.values()) {
    if (!p.default_code) continue;
    const supplierName = Array.isArray(p.seller_id) ? p.seller_id[1] : null;
    add("product.product", p, { id: p.default_code, type: "StockItem", code: p.default_code, name: p.name, onHand: sum(p.id, "quantity"), reserved: sum(p.id, "reserved_quantity"),
      bin: val(p.x_bin), leadDays: val(p.x_lead_days), supplierId: suppliers.find((s) => s.name === supplierName)?.id ?? null, supplierName, unitPrice: val(p.standard_price) });
  }
  // a part's old code names its stock item only among its own equipment's BOM: the old codes collide across families
  for (const { rec: e, assetId } of equip.values()) {
    if (!assetId || !Array.isArray(e.x_bom)) continue;
    const bom = e.x_bom.map((l) => products.get(l.product_id)).filter(Boolean);
    for (const part of ont.list("Part", (x) => x.assetId === assetId && x.erpNo)) {
      const p = bom.find((b) => (b.x_wwos_erp_no || []).includes(part.erpNo));
      if (p) add("product.product", p, { id: part.id, type: "Part", stockItemId: p.default_code });
    }
  }

  for (const r of reqs.values()) {
    const id = woIdOf(r.name), assetId = assetOf(r.equipment_id), assigneeId = person(userPerson.get(m2o(r.user_id)));
    add("maintenance.request", r, { id, type: "WorkOrder", kind: r.maintenance_type === "preventive" ? "PM" : "CM", assetId, title: clean(r.x_subject) || r.name, state: stateOf(stages.get(m2o(r.stage_id))),
      priority: PRIORITY[r.priority] ?? null, assigneeId, requested: iso(val(r.x_requested_at)), planned: val(r.schedule_date)?.slice(0, 10) ?? null, closed: val(r.close_date), hours: val(r.duration) || null,
      failureCode: val(r.x_failure_code), rootCause: clean(val(r.x_root_cause)), notes: clean(val(r.x_tech_notes)), downtimeH: val(r.x_downtime_h), partsWaitH: val(r.x_parts_wait_h), permitId: val(r.x_permit_ref) },
    [["TARGETS", assetId], ["ASSIGNED_TO", assigneeId]]);
    if (!r.x_as_found) continue;
    const tag = equip.get(m2o(r.equipment_id))?.tag;
    const readings = Object.entries(r.x_as_found).map(([key, value]) => ({ key, value, specId: ont.get(`SPC-${tag}-${key}`) ? `SPC-${tag}-${key}` : null }));
    add("maintenance.request", r, { id: `AF-${id}`, type: "AsFound", workOrderId: id, assetId, at: iso(val(r.x_started_at)) || iso(val(r.schedule_date)), readings, failureCode: val(r.x_failure_code), rootCause: clean(val(r.x_root_cause)) }, [["FOR", id]]);
  }

  // the technician notes' advice, mined as candidate notes: one per wording and family, on its newest job's asset, by
  // that job's assignee (a person WaterOS does not hold is no author: a label), every job a source (Phase E ruling 7)
  const lessons = new Map();
  // a person WaterOS holds is named by role in a mined note, never by name: notes reach Claude (review 1, C2)
  // shortcut: full names only; a bare first name or surname is left to the Claude paths' unnamer
  const roles = new Map(ont.list("Person", (p) => p.name).map((p) => [p.name.toLowerCase(), String(p.role ?? "colleague").replace(/_/g, " ")]));
  const heldRe = roles.size ? new RegExp(`(?<![\\w-])(?:${[...roles.keys()].sort((a, b) => b.length - a.length).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\w-])`, "gi") : null;
  const byRole = (s) => (heldRe ? s.replace(heldRe, (m) => { const r = roles.get(m.toLowerCase()); return `${/^[aeiou]/.test(r) ? "an" : "a"} ${r}`; }) : s);
  for (const r of reqs.values()) {
    const asset = ont.get(assetOf(r.equipment_id) ?? ""), at = val(r.close_date) || val(r.schedule_date)?.slice(0, 10);
    if (!asset || !at) continue;
    (clean(val(r.x_tech_notes)) || "").split("\n").forEach((line, i) => {
      if (!LESSON.test(line)) return;
      const key = `${asset.template || asset.id}|${line.trim().toLowerCase()}`, l = lessons.get(key), job = woIdOf(r.name);
      // the id is the first job's, so a newer job repeating a lesson (verified or not) is no second note (review 1)
      const first = !l || at < l.firstAt ? { firstAt: at, firstId: `KN-ODOO-${r.id}-${i + 1}` } : { firstAt: l.firstAt, firstId: l.firstId };
      if (!l || at > l.at) lessons.set(key, { r, line: line.trim(), asset, at, jobs: [...(l?.jobs || []), job], ...first });
      else Object.assign(l, first).jobs.push(job);
    });
  }
  // a lesson already held under another id (state saved before the first-job id, review 2) is no second note; the source
  // uri is no test, since one job's notes can hold two lessons
  const lessonKey = (a, text) => `${a?.template || a?.id}|${String(text).trim().toLowerCase()}`;
  const held = new Set(ont.list("KnowledgeNote").map((n) => lessonKey(ont.get(n.assetId ?? ""), n.text)));
  for (const { r, line, asset, at, jobs, firstId } of lessons.values()) {
    if (!ont.get(firstId) && held.has(lessonKey(asset, byRole(line)))) continue;
    const proc = asset.template ? procedureOnAsset(ont.list("Procedure"), asset.id, asset.template) : null, authorId = person(userPerson.get(m2o(r.user_id)));
    const { partId, step } = stepNamed(proc, ont.list("Part", (p) => p.assetId === asset.id), line);
    add("maintenance.request", r, { id: firstId, type: "KnowledgeNote", text: byRole(line), authorId, authorLabel: authorId ? null : "former staff, from Odoo", assetId: asset.id, partId,
      procedureId: proc?.id ?? null, step, executionId: null, messageId: null, workOrderId: woIdOf(r.name), status: "candidate", at: `${at}T00:00:00.000Z`,
      sources: jobs.sort().map((w) => ({ id: "odoo", resource: w, title: "Odoo technician notes" })) }, [["ABOUT", partId || asset.id], ["ON", proc?.id]]);
  }

  // a seeded finding with no job is filled in with the one Odoo closed on its part's asset the day it was found (FND-002);
  // two such jobs that day: neither (ruling 3 only fills in)
  for (const f of ont.list("Finding", (x) => !x.workOrderId && x.at)) {
    const assetId = ont.get(f.partId)?.assetId ?? f.assetId, day = String(f.at).slice(0, 10);
    const hits = [...reqs.values()].filter((r) => assetOf(r.equipment_id) === assetId && String(val(r.close_date)).slice(0, 10) === day);
    if (assetId && hits.length === 1) add("maintenance.request", hits[0], { id: f.id, type: "Finding", workOrderId: woIdOf(hits[0].name) });
  }

  for (const p of d["x_permit"]) {
    const assetId = assetOf(p.equipment_id);
    add("x_permit", p, { id: p.name, type: "Permit", kind: val(p.kind), state: p.state === "issued" ? "open" : val(p.state), assetId, zoneId: (assetId && ont.get(assetId)?.zoneId) || equip.get(m2o(p.equipment_id))?.rec.x_zone || null,
      holderId: person(empPerson.get(m2o(p.receiver_id))), odooIsoAt: val(p.write_date) ?? null, workOrderId: woOf(p.request_id), opened: iso(val(p.issued_at)) || iso(val(p.x_requested_at)), closed: iso(val(p.closed_at)), waitH: val(p.x_wait_h), note: clean(val(p.x_note)),
      // each keeps a stable id and its applier (a person WaterOS holds, else null), so a second person verifies it (Phase G2 review)
      isolations: isolationsOf(p, clean, (id) => person(empPerson.get(m2o(id)))) }, [["COVERS", assetId]]);
  }
  // the lifting register (Phase G2): bound to its equipment's asset when it has one, else to its zone
  for (const l of d["x_lifting.equipment"]) {
    const assetId = assetOf(l.equipment_id), zoneId = (assetId && ont.get(assetId)?.zoneId) || val(l.x_zone);
    add("x_lifting.equipment", l, { id: `LFT-${l.x_tag || l.id}`, type: "LiftingEquipment", name: l.name, tag: val(l.x_tag), kind: val(l.x_kind), swlT: val(l.x_swl_t), zoneId, assetId,
      certificate: val(l.x_cert_no), certificateExpiry: val(l.x_cert_expiry) }, [["LOCATED_IN", zoneId], ["SERVES", assetId]]);
  }
  for (const h of d["x_hse.event"]) {
    add("x_hse.event", h, { id: h.name, type: "HseEvent", minClearance: "supervisor", category: val(h.category), severity: val(h.severity), state: val(h.state), at: iso(val(h.date)), assetId: assetOf(h.equipment_id),
      workOrderId: woOf(h.request_id), description: clean(val(h.description)), rootCause: clean(val(h.root_cause)), correctiveAction: clean(val(h.corrective_action)) });
  }
  for (const doc of d["documents.document"]) {
    const id = `DOC-ODOO-${doc.id}`, eq = equip.get(m2o(doc.equipment_id)), minClearance = val(doc.x_min_access), body = clean(val(doc.x_body)) || "";
    add("documents.document", doc, { id, type: "Document", kind: val(doc.x_kind), title: clean(doc.name), revision: val(doc.x_revision), status: val(doc.x_status), effective: val(doc.x_effective_date),
      template: val(cats.get(m2o(doc.x_equipment_category))?.x_template), assetId: eq?.assetId ?? null, body, minClearance });
    // a chunk sits where its document does, so a zone hides both (a view hides by assetId, not by documentId)
    for (const c of chunkByHeading(id, `## ${clean(doc.name)}\n\n${body}`)) add("documents.document", doc, { ...c, minClearance, assetId: eq?.assetId ?? null }, [["HAS_CHUNK", c.id, id]]);
    if (doc.x_kind === "ISOLATION" && eq?.assetId) (doc.x_points || []).forEach((pt, i) => {
      add("documents.document", doc, { id: `ISP-${eq.tag}-${String(i + 1).padStart(2, "0")}`, type: "IsolationPoint", assetId: eq.assetId, documentId: id, order: i + 1, point: clean(pt.point), kind: pt.type ?? null });
    });
  }

  // HR is the system of record for expiries: a matching WaterOS competency takes Odoo's (ruling 17); a record with proofs is renewed only by confirm_competence, so Odoo never extends it (R2)
  const skillKey = new Map(d["hr.skill"].map((s) => [s.id, s.x_key]));
  for (const s of d["hr.employee.skill"]) {
    const personId = empPerson.get(m2o(s.employee_id)), key = skillKey.get(m2o(s.skill_id));
    if (!s.x_expiry || !personId) continue;
    for (const c of ont.list("Competency", (c) => c.personId === personId && c.competency === key && (!c.proofs || s.x_expiry <= c.validTo))) add("hr.employee.skill", s, { id: c.id, type: "Competency", validTo: s.x_expiry }, [], ["validTo"]);
  }
  return items;
}

// Odoo is the system of primary record (Phase G1b): WaterOS follows a work order's state there both ways, even on one
// WaterOS changed. Its Done or Cancelled wins over any WaterOS state; its reopen (a live stage) of a work order WaterOS
// holds ended is followed, unless WaterOS's own end has not reached Odoo yet (odooStagePending). A live stage never
// overrides a live work order. The caller has already skipped a stage WaterOS itself wrote (ours). Only the state and
// close date come over, through update_work_order's own handler as the system ODOO, so an end cancels the running job,
// dates the close and flags a permit left open; a reopen clears the date and tells the job's people; each decision is
// final, audited and saved.
const ENDED = ["closed", "cancelled"];
// set while WaterOS applies Odoo's own state, so the write-back does not echo it to Odoo (where it may have moved on)
let fromOdoo = 0;
const asOdoo = (sys, action, params) => { fromOdoo++; try { sys.actions.asSystem(action, params, "ODOO"); } finally { fromOdoo--; } };
function odooFollows(sys, woId, state, closed, log) {
  const w = sys.ont.get(woId);
  if (!w || !state || w.state === state) return 0;
  const reopen = !ENDED.includes(state);
  if (reopen && (!ENDED.includes(w.state) || w.odooStagePending)) return 0;
  try {
    asOdoo(sys, "update_work_order", { workOrderId: woId, patch: reopen ? { state, closed: null } : { state, ...(closed ? { closed } : {}) } });
    return 1;
  } catch (e) { log(`Odoo ${state} on ${woId} not applied: ${String(e?.message).slice(0, 200)}`); return 0; }
}
// A permit Odoo closed is closed in WaterOS too, through close_permit as ODOO (final, audited), so a stale open permit
// never keeps intrusive steps unlocked or blocks a new one. Never reopened from Odoo: a reopen is a fresh permit.
const PERMIT_ENDED = ["closed", "cancelled"];
function odooClosesPermit(sys, ptId, closed, log) {
  const pt = sys.ont.get(ptId);
  if (pt?.type !== "Permit" || pt.state !== "open") return 0;
  try {
    asOdoo(sys, "close_permit", { permitId: ptId, ...(closed ? { closed } : {}) });
    return 1;
  } catch (e) { log(`Odoo close of ${ptId} not applied: ${String(e?.message).slice(0, 200)}`); return 0; }
}

// A permit's isolations as Odoo lists them (G2 round 3, I-1). A WaterOS person's verify of one is carried over only while
// Odoo has not written the permit since WaterOS last read it (its write_date, kept as odooIsoAt: WaterOS never writes a
// permit to Odoo, so a moved write_date is always an Odoo edit), and only to the very same isolation, unverified there:
// the same id, point, kind, lock number, applier (Odoo's id too), line id and applied time (G1b reviews 4, 5). So a lock
// lifted and put back between two reads, even by the same person, is not the verified one. Odoo's own verify, withdrawn,
// is not carried. Anything else fails safe: unverified, steps lock, and a supervisor verifies again. The isolations
// WaterOS recorded itself (ISO-…) stay.
const SAME_ISO = ["point", "kind", "lockNo", "appliedBy", "odooApplier", "odooLine", "appliedAt"];
// How many WaterOS verifies on Odoo's isolations the merged list no longer holds (review 6), and the permit's shift
// supervisors told so once per Odoo edit (its write_date): no person is named.
const clearedVerifies = (cur, isolations) => (cur.isolations || []).filter((i) => String(i.isoId).startsWith(`${cur.id}/`) && i.verifiedBy && i.verifiedBy !== "ODOO"
  && !isolations.some((x) => x.isoId === i.isoId && x.verifiedBy === i.verifiedBy)).length;
function tellCleared(sys, ptId, at, n) {
  const { ont } = sys, message = `${ptId} changed in Odoo: ${n} isolation verification(s) cleared; verify again before intrusive steps`;
  for (const x of ont.list("Person", (y) => y.role === "shift_supervisor" && ont.view({ id: y.id, clearance: y.clearance }).get(ptId))) {
    const id = `NTF-ISOCLR-${ptId}-${String(at).replace(/\W/g, "")}-${x.id}`;
    if (!ont.get(id)) ont.upsert({ id, type: "Notification", to: [x.id], audience: [x.id], minClearance: null, message, aboutId: ptId, at: sys.tel.now() });
  }
}
function odooIsolations(cur, obj) {
  const was = new Map((cur.isolations || []).map((i) => [i.isoId, i])), unedited = cur.odooIsoAt != null && cur.odooIsoAt === obj.odooIsoAt;
  const fromOdoo = obj.isolations.map((i) => {
    const c = was.get(i.isoId), carry = unedited && !i.verified && c && SAME_ISO.every((k) => (c[k] ?? null) === (i[k] ?? null)) && c.verifiedBy && c.verifiedBy !== "ODOO";
    return carry ? { ...i, verified: true, verifiedBy: c.verifiedBy, verifiedAt: c.verifiedAt ?? null } : i;
  });
  return [...fromOdoo, ...(cur.isolations || []).filter((i) => !String(i.isoId).startsWith(`${obj.id}/`))];
}

// Applies the mapped objects: new ones are created, Odoo's own are updated field by field, WaterOS's seed objects are only
// filled in, and anything WaterOS changed after the seed is left alone (ruling 3), but for a work order's state Odoo
// moves (ends, for odooFollows) and a permit Odoo closes (ends, for odooClosesPermit). Returns what changed, by type.
function apply(ont, changes, items, ends, cleared = []) {
  const byType = {};
  const bump = (t) => { byType[t] = (byType[t] || 0) + 1; };
  const at = new Date().toISOString();
  for (const { obj, model, rec, links, override } of items) {
    const prov = { source: "ODOO", source_uri: `odoo://${model}/${rec.id}`, source_version: rec.write_date || sha(JSON.stringify(rec)).slice(0, 12), extracted_at: at, confidence: 1 };
    const cur = ont.get(obj.id);
    if (!cur && changes.has(obj.id)) continue; // WaterOS removed it: it stays removed (ruling 3)
    // every end or reopen Odoo gives a work order WaterOS holds goes through odooFollows, and every close of a permit
    // through odooClosesPermit, so it is decided, flagged and saved; that state and close date are not patched here
    // (Phase G1b review 2, M-c). A stage WaterOS itself set is not Odoo's.
    const ending = cur && ((obj.type === "WorkOrder" && cur.state !== obj.state && !ours(cur, rec) && (ENDED.includes(obj.state) || (ENDED.includes(cur.state) && !cur.odooStagePending)))
      || (obj.type === "Permit" && PERMIT_ENDED.includes(obj.state) && cur.state === "open"));
    if (ending) ends.push(obj);
    // a permit's isolations are Odoo's even on a permit WaterOS changed (a verify): what Odoo lifts or un-verifies goes
    if (cur && changes.has(obj.id) && obj.type === "Permit" && Array.isArray(obj.isolations)) {
      // only a permit staying open asks for a verify again; one Odoo closes is closed (review 7)
      const isolations = odooIsolations(cur, obj), n = cur.state === "open" && !ending ? clearedVerifies(cur, isolations) : 0;
      if (n) cleared.push({ id: obj.id, at: obj.odooIsoAt, n });
      if (!same(isolations, cur.isolations) || cur.odooIsoAt !== obj.odooIsoAt) { ont.upsert({ id: obj.id, type: "Permit", isolations, odooIsoAt: obj.odooIsoAt }); bump("Permit (isolations from Odoo)"); }
    }
    if (!cur) { ont.upsert({ ...obj, prov }); bump(obj.type); }
    else if (!changes.has(obj.id)) { // a WaterOS-changed object keeps its fields, but still gets the sync's links below
      const own = cur.prov?.source === "ODOO";
      const patch = Object.fromEntries(Object.entries(obj).filter(([k, v]) => k !== "id" && k !== "type" && !(ending && ["state", "closed"].includes(k)) && (own || override.includes(k) ? !same(cur[k], v) : cur[k] === undefined && v != null)));
      if (Object.keys(patch).length) { ont.upsert({ id: obj.id, type: cur.type, ...patch, ...(own ? { prov } : {}) }); bump(obj.type); }
    }
    for (const [rel, to, from = obj.id] of links) {
      if (!to || !ont.get(to) || !ont.get(from) || ont.links(from, { rel, dir: "out" }).some((l) => l.to === to)) continue;
      ont.link(from, rel, to, undefined, prov);
      bump(`link:${rel}`);
    }
  }
  return byType;
}

// A reading an SOP step asks for, as the Procedure step shape holds it: a spec's part and measure for that key, else
// shortcut: the one running reading rev D asks for (no spec bands it); another key with no spec is logged and left out.
const RUNNING = { "de-vibration": { partName: "Drive-end bearing", measure: "DE vibration" } };

// An Odoo SOP carrying steps is put to each person holding a current c-author competence as one Suggestion: review it and
// propose the next version yourself (ruling 13). The sync never acts as a person: the integration is in the audit, and the
// holder's own propose_procedure_version (prefilled from suggestion.proposal) is the decision. Tracked, made once each.
function suggestSops(sys, d, log) {
  const { ont } = sys, today = sys.tel.now().slice(0, 10), cats = new Map(d["maintenance.equipment.category"].map((c) => [c.id, c])), clean = cleaner(d);
  const made = [];
  for (const doc of d["documents.document"]) {
    if (doc.x_kind !== "SOP" || doc.x_status !== "current" || !Array.isArray(doc.x_steps) || !doc.x_steps.length) continue;
    const uri = `odoo://documents.document/${doc.id}`, template = cats.get(m2o(doc.x_equipment_category))?.x_template;
    const cur = template && currentProcedure(ont.list("Procedure"), template);
    if (!cur || ont.list("Procedure", (p) => p.template === template && String(p.reason || "").includes(uri)).length) continue;
    const holders = [...new Set(ont.list("Competency", (c) => c.competency === "c-author" && competenceCounts(c, today)).map((c) => c.personId))].filter((id) => ont.get(id)?.orgId !== "ORG-NOVATEK"); // not NOVATEK's FDE: a vendor, not a plant SOP author
    if (!holders.length) { log(`Odoo sync: ${doc.name} not put to anyone: nobody holds c-author`); continue; }
    const next = Math.max(...ont.list("Procedure", (p) => p.template === template).map((p) => p.version)) + 1;
    // all of each step the shape can carry: its permit, isolation and reading as rev D gives them, and its PPE and hold
    // point in the text the runner shows (the PPE for all steps on the first)
    const assets = new Set(ont.list("Asset", (a) => a.template === template).map((a) => a.id));
    const reading = (r) => {
      if (!r) return null;
      const spec = ont.list("Spec", (x) => x.key === r.key && assets.has(x.assetId))[0], m = spec ? { partName: spec.partName, measure: spec.measure } : RUNNING[r.key];
      if (!m) log(`Odoo sync: ${doc.name} asks for a reading ${r.key} no part carries; left out`);
      return m ? { ...m, unit: r.unit } : null;
    };
    const allPpe = /^PPE \(all steps\):.*$/m.exec(doc.x_body || "")?.[0];
    const steps = doc.x_steps.map((s, i) => ({ text: clean([i === 0 && allPpe, s.text, s.ppe && `PPE: ${s.ppe}.`, s.holdPoint && `${s.holdPoint}.`].filter(Boolean).join(" ")),
      intrusive: !!(s.requires?.permit || s.requires?.isolation), hazard: clean(s.hazard), expectedMinutes: s.expectedMinutes,
      requires: { permit: !!s.requires?.permit, isolation: !!s.requires?.isolation, reading: reading(s.requires?.reading) } }));
    const prov = { source: "ODOO", source_uri: uri, source_version: doc.write_date || sha(JSON.stringify(doc)).slice(0, 12), extracted_at: new Date().toISOString(), confidence: 1 };
    const proposal = { procedureId: cur.id, steps, reason: `${clean(doc.name)}, from Odoo (${uri})` };
    for (const personId of holders) {
      const id = `SUG-ODOO-${doc.id}-${personId}`;
      if (ont.get(id)) continue;
      ont.upsert({ id, type: "Suggestion", personId, signal: "odoo-sop", key: uri, title: `SOP rev ${doc.x_revision} for the ${template.replace(/_/g, " ")} is in the CMMS; review it and propose v${next}`,
        evidence: [`DOC-ODOO-${doc.id}`], statement: null, savedMinPerWeek: 0, basis: `${clean(doc.name)}, from Odoo.`, proposal, state: "open", audience: [personId], at: sys.tel.now(), prov });
      made.push(id);
    }
  }
  if (made.length) sys.audit.append({ actor: "ODOO", actorKind: "system", action: "suggest_procedure_review", outcome: "done", objects: made });
  return made.length;
}

// Odoo issuing a permit on an asset WaterOS already holds one open for keeps both, fail safe: assetIsolation locks every
// intrusive step until one is closed. The shift supervisors who can see the asset are told once per set of permits, by an
// alert the sync raises as ODOO (G2 review round 2). Returns how many it raised.
function twoPermitsAlert(sys) {
  const { ont } = sys, made = [], at = sys.tel.now();
  const byAsset = Map.groupBy(ont.list("Permit", (p) => p.state === "open" && !!p.assetId), (p) => p.assetId);
  // a clash that has ended (one permit closed, in Odoo or WaterOS) resolves its alert (review round 3, M-5)
  for (const a of ont.list("Alert", (x) => x.id.startsWith("ALT-2PTW-") && x.state === "active" && (byAsset.get(x.assetId) || []).length < 2)) ont.upsert({ id: a.id, type: "Alert", state: "resolved", resolvedAt: at });
  for (const [assetId, ps] of byAsset) {
    const id = `ALT-2PTW-${assetId}`, evidence = ps.map((p) => p.id).sort();
    if (ps.length < 2 || same(ont.get(id)?.evidence, evidence)) continue;
    const title = `${assetIsolation(ont, assetId).clash}; intrusive steps stay locked until then`;
    const prov = { source: "ODOO", source_uri: `odoo://x_permit/${evidence.filter((x) => ont.get(x)?.prov?.source === "ODOO").join(",")}`, source_version: at, extracted_at: at, confidence: 1 };
    ont.upsert({ id, type: "Alert", targetId: assetId, assetId, zoneId: ont.get(assetId)?.zoneId ?? null, title, severity: "high", evidence, score: null, state: "active", at, prov });
    for (const x of ont.list("Person", (y) => y.role === "shift_supervisor" && ont.view({ id: y.id, clearance: y.clearance }).get(assetId)))
      ont.upsert({ id: `NTF-2PTW-${assetId}-${x.id}`, type: "Notification", to: [x.id], audience: [x.id], minClearance: null, message: title, aboutId: id, at });
    made.push(id);
  }
  if (made.length) sys.audit.append({ actor: "ODOO", actorKind: "system", action: "raise_alert", outcome: "done", objects: made });
  return made.length;
}

export async function syncFromOdoo(sys, odoo, { log = () => {} } = {}) {
  const t0 = Date.now(), [d, moves] = await Promise.all([pull(odoo), odoo.searchRead("stock.move", [["reference", "=like", "WWOS/RSV-%"]], ["reference"])]);
  // an id WaterOS wrote back is never minted again, though a start without saved state (or after a crash between saves)
  // counts from where its state left off (review round 2, C1)
  const held = [...d["maintenance.request"].map((r) => r.name), ...moves.map((m) => m.reference)].map((s) => Number(/^(?:WO-N-|WWOS\/RSV-)(\d+)$/.exec(s)?.[1] || 0));
  actionIds.reserve(Math.max(0, ...held));
  markOldEnds(sys, d);
  const items = mapAll(sys.ont, d, { suppliers: sys.connectors.erp.suppliers() });
  const ends = [], cleared = [], byType = sys.changes.untracked(() => apply(sys.ont, sys.changes, items, ends, cleared));
  for (const c of cleared) tellCleared(sys, c.id, c.at, c.n); // tracked: people's notices
  sys.changes.relink(); // saved links to what the sync just made (tracked: they are people's)
  // tracked: saved like a person's close
  const ended = ends.reduce((n, o) => n + (o.type === "Permit" ? odooClosesPermit(sys, o.id, o.closed, log) : odooFollows(sys, o.id, o.state, o.closed, log)), 0);
  for (const { obj, rec } of items) if (obj.type === "WorkOrder") dropOurs(sys.ont, sys.ont.get(obj.id), rec, obj.state);
  if (ended) byType["WorkOrder or Permit (state from Odoo)"] = ended;
  const suggested = suggestSops(sys, d, log);
  if (suggested) byType["Suggestion (SOP review)"] = suggested;
  reconcileGrants(sys.ont); // an assignee or state Odoo changed ends a grant it no longer justifies (G2 review round 4)
  const clashes = twoPermitsAlert(sys);
  if (clashes) byType["Alert (two open permits)"] = clashes;
  return { changed: Object.values(byType).reduce((a, b) => a + b, 0), byType, ms: Date.now() - t0 };
}

// Write-back (ruling 19): after an action succeeds, in order, never blocking WaterOS; a failure is one log line. Creates and
// reservations only for what WaterOS made (APP provenance). A work order's stage for every one Odoo holds (Phase G1b):
// an Odoo-made one by its request id, WaterOS's own and a seed copy by name; so a close or cancel in WaterOS is Odoo's
// record too and no sync reopens it. One Odoo holds no request for is skipped.
const STAGE = { requested: "New Request", open: "Approved", scheduled: "Planned", in_progress: "In Progress", closed: "Done", cancelled: "Cancelled" };
const mine = (o) => o?.prov?.source === "APP";
const odooReqId = (o) => Number(/^odoo:\/\/maintenance\.request\/(\d+)$/.exec(o?.prov?.source_uri ?? "")?.[1]) || null;
// The request's stage is WaterOS's own while it still holds the stage WaterOS last set or agreed to (odooStage, saved on
// the work order, so it holds across a restart; Phase G1b review 2). By stage only, so an Odoo user's edit of another
// field leaves it WaterOS's (review 3). Once the poll, the sync or the write-back reads another stage, the mark goes, so
// a later return to that stage (an Odoo user's re-Done) is Odoo's. shortcut: a stage that leaves and returns between two
// reads is not seen; Odoo's mail.tracking.value would show it.
const ours = (w, r) => !!w?.odooStage && w.odooStage.id === m2o(r.stage_id);
// another stage meaning the same state (a second done stage, say) moves the mark there (agreed); any other drops it (review 4)
const dropOurs = (ont, w, r, theirs) => { if (w?.odooStage && !ours(w, r)) ont.upsert({ id: w.id, type: "WorkOrder", odooStage: theirs && theirs === w.state ? { id: m2o(r.stage_id) } : null }); };

// One-time migration (review 3, made once by a saved flag in review 4): a work order WaterOS itself ended before the
// stage write-back (or before its mark) has neither a stage mark nor a pending write, and the reopen rule would take Odoo's
// older live stage for a reopen. Each such end, held by an Odoo request, whose latest state decision was a person's (not
// the system's), is marked pending, so it is sent once: WaterOS's end stands. The flag is a hidden Migration object
// (manager-only, no audience, out of the KG tools), saved like any change.
const MIGRATION = "MIG-ODOO-STAGE-1";
function markOldEnds(sys, d) {
  if (sys.ont.get(MIGRATION)) return;
  // only a request that never held an end (no done time or close date): one that did got WaterOS's end, or ended itself,
  // and its live stage now is Odoo's later move, followed (review 4, r2)
  const unended = d["maintenance.request"].filter((r) => !val(r.x_done_at) && !val(r.close_date));
  const ids = new Set(unended.map((r) => r.id)), names = new Set(unended.map((r) => r.name));
  const states = sys.ont.list("Decision", (x) => (x.action === "update_work_order" ? x.params?.patch?.state !== undefined && !x.reversed : x.action === "complete_step" ? !x.reversed : x.action === "create_work_order" && x.reversed))
    .sort((a, b) => String(a.at).localeCompare(String(b.at)) || String(a.id).localeCompare(String(b.id)));
  const lastBy = new Map();
  for (const x of states) for (const id of x.objects || []) lastBy.set(id, x);
  const byPerson = (id) => { const x = lastBy.get(id); return !!x && x.actorKind !== "system" && (x.action !== "update_work_order" || ENDED.includes(x.params.patch.state)); };
  for (const w of sys.ont.list("WorkOrder", (x) => ENDED.includes(x.state) && sys.changes.has(x.id) && !x.odooStage && !x.odooStagePending && !x.endedBy && byPerson(x.id)
    && (ids.has(odooReqId(x)) || names.has(x.id)))) sys.ont.upsert({ id: w.id, type: "WorkOrder", odooStagePending: true });
  sys.ont.upsert({ id: MIGRATION, type: "Migration", minClearance: "manager", audience: [], what: "WaterOS's ends from before the stage write-back marked pending", at: sys.tel.now() });
}

// Odoo's employees, read afresh in each poll that has a live Odoo permit (review 5: a cache let in a name added after the
// start, and kept a link Odoo had corrected): whom an isolation's applier is in WaterOS, and the cleaner that withholds
// the names WaterOS does not hold (ruling 8). One bounded read.
async function staffFor(odoo) {
  const emps = await odoo.searchRead("hr.employee", [], ["name", "x_wwos_person"], { context: { active_test: false } });
  return { person: new Map(emps.map((e) => [e.id, val(e.x_wwos_person)])), clean: cleaner({ "hr.employee": emps }) };
}

// The stage poll (Phase G1b): one read of the requests of WaterOS's open work orders and of those WaterOS changed and
// holds ended (so Odoo's reopen, or its Cancelled over a Done, is seen), one of the stages for their done flag, and one
// of the permits WaterOS holds open by name; each is applied as at the sync, unless it is the stage WaterOS itself set.
// Returns how many it changed. odooWriteBack's poll runs it after the pending writes, one at a time.
// shortcut: an ended work order is watched for 90 days after its close (a cancel, which has no date, always); a reopen
// after that waits for the next start's sync. Widen the window, or read by Odoo's write_date since the last poll, if needed.
const WATCH_DAYS = 90;
// a permit the sync made from Odoo, or one whose isolations carry Odoo's ids
const odooPermit = (pt) => pt?.type === "Permit" && (pt.prov?.source === "ODOO" || (pt.isolations || []).some((i) => String(i.isoId).startsWith(`${pt.id}/`)));
export async function pollOdooStages(sys, odoo, { log = console.error } = {}) {
  const since = new Date(Date.parse(sys.tel.now()) - WATCH_DAYS * 864e5).toISOString().slice(0, 10);
  const watched = sys.ont.list("WorkOrder", (w) => !ENDED.includes(w.state) || (sys.changes?.has(w.id) && (!w.closed || String(w.closed).slice(0, 10) >= since)));
  const openPermits = sys.ont.list("Permit", (p) => p.state === "open").map((p) => p.id);
  const byKey = new Map(watched.map((w) => [odooReqId(w) ? `id:${odooReqId(w)}` : `name:${w.id}`, w.id]));
  const [rows, stages, permits] = await Promise.all([
    watched.length ? odoo.searchRead("maintenance.request", ["|", ["id", "in", watched.map(odooReqId).filter(Boolean)], ["name", "in", watched.filter((w) => !odooReqId(w)).map((w) => w.id)]], ["name", "stage_id", "close_date", "write_date"]) : [],
    watched.length ? odoo.searchRead("maintenance.stage", [], ["name", "done"]) : [],
    openPermits.length ? odoo.searchRead("x_permit", [["name", "in", openPermits]], ["name", "state", "closed_at", "isolations", "write_date"]) : []]);
  const stageOf = new Map(stages.map((s) => [s.id, s]));
  let n = 0;
  for (const r of rows) {
    const woId = byKey.get(`id:${r.id}`) || byKey.get(`name:${r.name}`);
    const w = woId && sys.ont.get(woId);
    if (!w || ours(w, r)) continue;
    const theirs = stateOf(stageOf.get(m2o(r.stage_id)));
    dropOurs(sys.ont, w, r, theirs);
    n += odooFollows(sys, woId, theirs, val(r.close_date), log);
  }
  // an Odoo permit closed is closed; one still issued takes its isolations from Odoo, so a lift locks steps (review 4)
  const live = permits.filter((p) => !PERMIT_ENDED.includes(p.state) && odooPermit(sys.ont.get(p.name)));
  const staff = live.length ? await staffFor(odoo) : null;
  for (const p of permits) {
    if (PERMIT_ENDED.includes(p.state)) { n += odooClosesPermit(sys, p.name, iso(val(p.closed_at)), log); continue; }
    const cur = sys.ont.get(p.name);
    if (!live.includes(p) || cur?.state !== "open") continue;
    const odooIsoAt = val(p.write_date) ?? null;
    const isolations = odooIsolations(cur, { id: p.name, odooIsoAt, isolations: isolationsOf(p, staff.clean, (id) => { const x = staff.person.get(m2o(id)); return x && sys.ont.get(x)?.type === "Person" ? x : null; }) });
    // Odoo's own data, untracked as at the sync, so the permit stays Odoo's (review 6); a WaterOS verify is saved by its own action
    if (!same(isolations, cur.isolations) || cur.odooIsoAt !== odooIsoAt) {
      const lost = clearedVerifies(cur, isolations), put = () => sys.ont.upsert({ id: p.name, type: "Permit", isolations, odooIsoAt });
      if (sys.changes?.untracked) sys.changes.untracked(put); else put();
      if (lost) tellCleared(sys, p.name, odooIsoAt, lost);
      if (!same(isolations, cur.isolations)) n++;
    }
  }
  return n;
}

export function odooWriteBack(sys, odoo, { log = console.error } = {}) {
  const { ont } = sys, seen = new Set(), last = new Map(ont.list("WorkOrder").map((w) => [w.id, w.state]));
  let queue = Promise.resolve(), polling = null;
  const later = (what, fn) => { queue = queue.then(fn).catch((e) => log(`Odoo write-back (${what}) failed: ${String(e?.message).slice(0, 200)}`)); };
  // one queued stage write per work order: it reads the work order when it runs
  const queued = new Set(), stageLater = (id) => { if (queued.has(id)) return; queued.add(id); later(`stage ${id}`, () => { queued.delete(id); return setStage(id); }); };
  const one = async (model, domain, fields = ["id"]) => (await odoo.call(model, "search_read", [domain], { fields, limit: 1 }))[0] || null;
  // a close goes to the stage named Done, else to one Odoo flags done (review 2, M-e)
  const stage = async (name) => (await one("maintenance.stage", [["name", "=", name]]))?.id || (name === STAGE.closed && (await one("maintenance.stage", [["done", "=", true]]))?.id) || null;
  const REQ = ["id", "stage_id", "close_date", "write_date"];
  const request = (woId) => one("maintenance.request", [["name", "=", woId]], REQ);
  // saved on the work order: the stage WaterOS last set or agreed to, and a stage write not yet sent
  const mark = (woId, patch) => { if (ont.get(woId)) ont.upsert({ id: woId, type: "WorkOrder", ...patch }); };
  const setOurs = (woId, stageId) => mark(woId, { odooStage: { id: stageId } });

  const done = (w) => ({ close_date: String(w.closed || sys.tel.now()).slice(0, 10), x_done_at: dt(sys.tel.now()) });
  // skipped if a request with that name exists; made at the work order's stage now (a catch-up can be late, and a closed
  // one is made at Done with its close date)
  const createRequest = async (woId) => {
    const w = ont.get(woId), a = w && ont.get(w.assetId);
    if (!w || await request(woId)) return;
    const eq = a && await one("maintenance.equipment", a.id.startsWith("AST-VLV-") ? [["x_tag", "=", a.positionTag]] : [["x_wwos_asset", "=", a.id]], ["id", "category_id", "maintenance_team_id"]);
    if (!eq) throw new Error(`${woId}: no Odoo equipment for ${w.assetId}`);
    const priority = { P1: "3", P2: "2", P3: "1", P4: "0" }[w.priority] ?? "1", stageId = await stage(STAGE[w.state] || "New Request");
    const id = await odoo.call("maintenance.request", "create", [{ name: w.id, x_subject: w.title, description: w.title, maintenance_type: w.kind === "PM" ? "preventive" : "corrective", equipment_id: eq.id,
      category_id: m2o(eq.category_id) || false, maintenance_team_id: m2o(eq.maintenance_team_id) || false, stage_id: stageId, priority, request_date: w.requested.slice(0, 10), x_requested_at: dt(w.requested), ...(w.state === "closed" ? done(w) : {}) }]);
    if (id) setOurs(woId, stageId);
  };
  // the request's stage follows the work order's state: a close, a cancel (an undone create) or a reopen (an undone close)
  // Odoo's own Done or Cancelled is never written over (Phase G1b review C1): WaterOS takes it instead, at once. The
  // pending mark goes only once this state is sent (a later change keeps it for its own write).
  const reqOf = async (w) => (odooReqId(w) ? one("maintenance.request", [["id", "=", odooReqId(w)]], REQ) : request(w.id));
  const setStage = async (woId, tries = 0) => {
    const w = ont.get(woId), r = w && await reqOf(w);
    if (!w) return;
    const st = w.state, sent = () => { if (ont.get(woId)?.state === st && ont.get(woId).odooStagePending) mark(woId, { odooStagePending: null }); };
    if (!r) return sent();
    const own = ours(w, r);
    const theirs = stateOf(await one("maintenance.stage", [["id", "=", m2o(r.stage_id)]], ["name", "done"]));
    dropOurs(ont, w, r, theirs);
    if (ENDED.includes(theirs) && w.state !== theirs && !own) { sent(); odooFollows(sys, woId, theirs, val(r.close_date), log); return; }
    // a stage already meaning this state (Odoo's Permit for scheduled, say) is left as Odoo has it, and agreed to
    if (theirs === w.state) { if (!own) setOurs(woId, m2o(r.stage_id)); return sent(); }
    const want = STAGE[w.state] && await stage(STAGE[w.state]);
    if (want && m2o(r.stage_id) !== want) {
      // read again just before the write: a stage an Odoo user moved meanwhile is decided afresh (narrows, not closes, the race)
      if (m2o((await reqOf(w))?.stage_id) !== m2o(r.stage_id) && tries < 2) return setStage(woId, tries + 1);
      const dates = w.state === "closed" ? done(w) : { close_date: false, x_done_at: false };
      await odoo.call("maintenance.request", "write", [[r.id], { stage_id: want, ...dates }]);
      setOurs(woId, want);
    }
    sent();
  };
  const reserve = async (rsvId) => {
    const rsv = ont.get(rsvId), ref = `WWOS/${rsvId}`;
    if (!rsv || await one("stock.move", [["reference", "=", ref]])) return;
    const qty = new Map();
    for (const id of rsv.partIds) { const s = ont.get(id)?.stockItemId; if (s) qty.set(s, (qty.get(s) || 0) + 1); }
    const req = rsv.workOrderId && await request(rsv.workOrderId), dest = await one("stock.location", [["usage", "=", "production"]]);
    for (const [code, n] of qty) {
      const p = await one("product.product", [["default_code", "=", code]], ["id", "name", "x_bin", "standard_price"]);
      const bin = p && await one("stock.location", [["complete_name", "=", p.x_bin]]);
      if (!p || !bin || !dest) throw new Error(`${rsvId}: no Odoo product or location for ${code}`);
      await odoo.call("stock.move", "create", [{ name: p.name, reference: ref, origin: rsv.workOrderId || false, product_id: p.id, product_uom_qty: n, quantity: 0, location_id: bin.id, location_dest_id: dest.id,
        date: dt(rsv.at), state: "assigned", x_request_id: req ? req.id : false, price_unit: p.standard_price }]);
    }
  };
  // a released reservation cancels its moves, so Odoo's quants unreserve; a move already issued (done) stays, as Odoo says
  const release = async (rsvId) => {
    const moves = await odoo.call("stock.move", "search_read", [[["reference", "=", `WWOS/${rsvId}`], ["state", "not in", ["cancel", "done"]]]], { fields: ["id"] });
    if (moves.length) await odoo.call("stock.move", "write", [moves.map((m) => m.id), { state: "cancel" }]);
  };

  ont.on((e) => {
    if (e.kind !== "upsert") return;
    if (e.type === "Decision" && !seen.has(e.id)) {
      seen.add(e.id);
      const dec = ont.get(e.id);
      if (dec.action === "create_work_order") later(`create ${dec.objects[0]}`, () => createRequest(dec.objects[0]));
      if (dec.action === "reserve_parts") later(`reserve ${dec.objects[0]}`, () => reserve(dec.objects[0]));
    }
    const o = ["WorkOrder", "Reservation"].includes(e.type) && ont.get(e.id);
    if (!o || (o.type === "Reservation" && !mine(o))) return;
    // a new one is made at its stage by the create; a later change of state moves the stage
    if (o.type === "WorkOrder" && last.get(o.id) !== o.state) {
      const known = last.has(o.id);
      last.set(o.id, o.state);
      if (known && !fromOdoo) { mark(o.id, { odooStagePending: true }); stageLater(o.id); }
    }
    if (o.type === "Reservation" && o.state === "released") later(`release ${o.id}`, () => release(o.id));
  });
  return {
    pending: async () => { let q; do { q = queue; await q; } while (q !== queue); },
    // at start: a create or reservation a failed write-back left behind is sent again (each skipped when Odoo has it), and
    // each stage write still marked pending (Phase G1b review I2, review 2 I-B): only those, so a later Odoo decision on
    // a request WaterOS once wrote is never written over; setStage leaves Odoo's own end alone.
    catchUp: () => {
      for (const w of ont.list("WorkOrder", (x) => mine(x) && x.state !== "cancelled")) later(`create ${w.id}`, () => createRequest(w.id));
      for (const r of ont.list("Reservation", mine)) later(`reserve ${r.id}`, () => (r.state === "released" ? release(r.id) : reserve(r.id)));
      for (const w of ont.list("WorkOrder", (x) => x.odooStagePending)) stageLater(w.id);
    },
    // the stage poll after the writes already queued (and any write still pending, sent again first: review 3), so it
    // reads Odoo as WaterOS left it; calls while one waits share it
    poll: () => (polling ??= new Promise((ok) => {
      for (const w of ont.list("WorkOrder", (x) => x.odooStagePending)) stageLater(w.id);
      later("stage poll", () => pollOdooStages(sys, odoo, { log }).then(ok, (e) => { ok(0); throw e; }).finally(() => { polling = null; }));
    }))
  };
}
