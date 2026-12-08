// Agent catalogue and runtime (PRD §7.7, FR-AGT-001..011). Agents are data (specs) plus a logic function that may
// only use the context tools: reads through the acting user's view, function tools, and typed actions under the dial.
// shortcut: agent logic is deterministic code over the ontology; with ANTHROPIC_API_KEY the Copilot and Ask answers use
// Claude (src/llm.mjs). Upgrade path: run each spec through the Claude Agent SDK with the same tool wrapper.
import { LEVELS, ACTIONS, catalogueAllows, runningJobOf } from "./actions.mjs";
import * as F from "./functions.mjs";
import { baseline } from "./scenes.mjs";
import { specFor, demoteIfNeeded, objectTime, APPROVER_ROLES } from "./harness.mjs";
import { rootCause, rcaSummary } from "./rca.mjs";
import { TEMPLATES } from "./templates.mjs";
import { manifestFromSpec } from "./studio.mjs";
import { signalsFor } from "./recommend.mjs";
import { matchAssets, readValue, authorityOf, rank, decide } from "./specs.mjs";
import { correctionsFor, jobBrief, readingNeed, pastJobs, specsWithLatest, notesReaching, noteScopeText, verifiedLive, roleOf } from "./brief.mjs";
import { paramOf, releasedFor, SETTINGS, V1_SKILL, REASON_LABELS, casesFor, searchSettings, skillFor, STALE_SUGGESTION, roleLabel } from "./agent-release.mjs";
import { unnamer } from "./kg/tools.mjs";
import { neededLevel, procedureLevel } from "./boards.mjs";
import { rank as clearanceRank } from "@novatek/core/ontology.mjs";
import { WORKS_MAILBOX, DOSE_SHEET } from "./connectors/engineering.mjs";
import { safetyPack } from "./safety.mjs";
import { dream } from "./dream.mjs";

const v = (s) => ({ version: "1.0.0", owner: "P-002", ...s }); // P-002, a reliability engineer, owns the default agents (agents design §4.1)
// a capability card (floor story design §2): delegable specs name the scope keys they take and, in one sentence, when to use them
export const AGENT_SPECS = [
  v({ name: "Shift Handover", purpose: "Draft the shift handover: process, alerts, filters, assets out of service, permits, chemicals, incoming crew", trigger: { kind: "schedule", every: "30 min before shift" }, tools: ["draft_document"], autonomy: { draft_document: "act" } }),
  v({ name: "Process Watch", scopeKeys: [], whenToUse: "Use it to check the filters, dosing and disinfection across the plant right now.", purpose: "Watch filters, dosing and disinfection; alert on breakthrough risk and dose loss; propose backwash", trigger: { kind: "schedule", every: "5 min" }, tools: ["raise_alert", "request_setpoint_change"], autonomy: { raise_alert: "act", request_setpoint_change: "propose" } }),
  v({ name: "Asset Watch", delegable: true, scopeKeys: ["assetId"], whenToUse: "Use it to ask how likely a rotating asset is to fail and why.", purpose: "Run failure-risk models on rotating assets and raise alerts", trigger: { kind: "schedule", every: "15 min" }, tools: ["raise_alert"], autonomy: { raise_alert: "act" } }),
  v({ name: "Maintenance Triage", purpose: "Price the consequence of an alert (supply, storage, compliance) and rank it", trigger: { kind: "event", on: "Alert raised" }, tools: ["rank_alert"], autonomy: { rank_alert: "act" } }),
  v({ name: "Work Pack", purpose: "Request a corrective work order and draft its work pack from the SOP, history and findings", trigger: { kind: "event", on: "Alert ranked" }, tools: ["create_work_order", "draft_document"], autonomy: { create_work_order: "act", draft_document: "act" } }),
  v({ name: "Parts Readiness", delegable: true, scopeKeys: ["workOrderId"], whenToUse: "Use it to ask which parts a work order needs and whether they are in stock.", purpose: "Reserve likely parts for a work order; requisition what is out of stock; watch chemical reorder points", trigger: { kind: "event", on: "Work order requested" }, tools: ["reserve_parts", "raise_purchase_requisition"], autonomy: { reserve_parts: "act", raise_purchase_requisition: "propose" } }),
  v({ name: "Scheduler", delegable: true, scopeKeys: ["workOrderId"], whenToUse: "Use it to ask who is competent and free to do a work order, and when.", purpose: "Propose the best competent, available technician and a window", trigger: { kind: "event", on: "Work order requested" }, tools: ["schedule_work"], autonomy: { schedule_work: "propose" } }),
  v({ name: "Technician Copilot", delegable: true, scopeKeys: ["assetId"], whenToUse: "Use it for on-scene insight and troubleshooting steps at one asset.", purpose: "On-scene situational insight and guided troubleshooting at an asset or part", trigger: { kind: "event", on: "Part tagged or selected" }, tools: ["record_reading", "tag_part", "raise_deviation", "reserve_parts"], autonomy: { record_reading: "act", tag_part: "act", raise_deviation: "propose", reserve_parts: "propose" } }),
  v({ name: "Debrief", purpose: "Ask targeted close-out questions and capture findings", trigger: { kind: "event", on: "Work order closing" }, tools: ["draft_document"], autonomy: { draft_document: "act" } }),
  v({ name: "Shift Cover", purpose: "Check Reg. 3630 process-controller class and lapsing competence for the next shift", trigger: { kind: "schedule", every: "daily and on roster change" }, tools: ["draft_document", "notify", "raise_alert"], autonomy: { draft_document: "act", notify: "act", raise_alert: "act" } }),
  v({ name: "Permit Guard", scopeKeys: [], whenToUse: "Use it to check who is in a hazardous zone without the competence or permit for it.", purpose: "Check people in hazardous zones against competence and permits", trigger: { kind: "event", on: "Presence or permit change" }, tools: ["raise_alert", "notify"], autonomy: { raise_alert: "act", notify: "act" } }),
  v({ name: "Drop Pack", purpose: "Keep the Blue Drop evidence pack current and list gaps", trigger: { kind: "schedule", every: "daily" }, tools: ["draft_document"], autonomy: { draft_document: "act" } }),
  // the plant's front door (floor story design §1): assisted, never delegated to; its Claude loop is src/site-agent.mjs.
  // Its one tool is quality mode's private draft (an NCR, CAPA or report kept as a draft for the asker).
  v({ name: "Site Agent", purpose: "Answer questions about the works from the ontology; for a quality question, keep an NCR, CAPA or report as a draft for the asker", trigger: { kind: "manual" }, tools: ["draft_document"], autonomy: { draft_document: "draft" }, mode: "assisted", delegable: false }),
  v({ name: "Chat Intake", purpose: "Turn a message on the works number into job steps, readings, issues, field notes and progress claims, and reply once", trigger: { kind: "event", on: "Inbound message" }, tools: ["start_execution", "complete_step", "raise_issue", "add_knowledge_note", "record_progress_claim", "send_message", "raise_deviation"], autonomy: { start_execution: "act", complete_step: "act", raise_issue: "act", add_knowledge_note: "act", record_progress_claim: "act", send_message: "act", raise_deviation: "propose" } }),
  v({ name: "Scribe", purpose: "Write the paperwork from what happened: job cards, issue close-outs and weekly project reports; submit only with consent", trigger: { kind: "event", on: "Job finished, issue done, or weekly for a project" }, tools: ["draft_document", "submit_document", "send_message", "notify"], autonomy: { draft_document: "act", submit_document: "act", send_message: "act", notify: "act" } }),
  v({ name: "Project Watch", purpose: "Keep projects and contracts visible: flag quiet ones daily and post a weekly status to the project group", trigger: { kind: "schedule", every: "daily; Fridays from 15:00 for the weekly status" }, tools: ["send_message", "notify"], autonomy: { send_message: "act", notify: "act" } }),
  v({ name: "Procedure Steward", purpose: "Point engineers at procedure steps that run long or collect notes and issues, and put each verified note's step change to the SOP authors", trigger: { kind: "schedule", every: "weekly" }, tools: ["notify", "record_suggestion"], autonomy: { notify: "act", record_suggestion: "act" } }),
  v({ name: "Geo Watch", purpose: "Watch the dam and catchment in each new scene; raise and triage index anomalies and extent changes; ask for a raw-water sample", trigger: { kind: "event", on: "Scene ingested" }, tools: ["record_detection", "raise_alert", "propose_dose_change", "start_sampling_round", "notify"], autonomy: { record_detection: "act", raise_alert: "act", propose_dose_change: "propose", start_sampling_round: "propose", notify: "act" } }),
  v({ name: "Root Cause", delegable: true, scopeKeys: ["targetId", "alertId"], whenToUse: "Use it to explain why an alert fired or an asset misbehaves, with ranked causes and their evidence.", purpose: "Explain an alert: rank the local and upstream causes from the process graph, the region and history, with their evidence and the hypotheses rejected", trigger: { kind: "event", on: "Alert ranked high" }, tools: ["draft_document"], autonomy: { draft_document: "act" } }),
  v({ name: "Tag Matcher", delegable: true, scopeKeys: ["targetId"], whenToUse: "Use it to find historian tags that do not match their plant positions.", purpose: "Match historian tags to positions and report unmatched keys", trigger: { kind: "event", on: "Connector import" }, tools: ["draft_document"], autonomy: { draft_document: "act" } }),
  v({ name: "Recommender", purpose: "Suggest agents from how each person works, shown only to that person, with the evidence", trigger: { kind: "schedule", every: "each plant day" }, tools: ["record_suggestion"], autonomy: { record_suggestion: "act" } }),
  v({ name: "Spec Triage", purpose: "Read mail, files, sheets, drawings and chat for asset specs; propose one answer for the site manager to confirm", trigger: { kind: "schedule", every: "each plant day" },
    tools: ["record_spec_candidates", "update_spec", "withdraw_spec_change"], autonomy: { record_spec_candidates: "act", update_spec: "propose", withdraw_spec_change: "act" }, approver: "P-001",
    reads: [{ source: "connector:m365.mail" }, { source: "connector:m365.files" }, { source: "connector:google.sheets" }] }),
  v({ name: "Agent Steward", purpose: "Find repeated overrides and draft a reviewed change to the agent's settings or skill text", trigger: { kind: "schedule", every: "day" }, tools: ["record_suggestion", "notify"], autonomy: { record_suggestion: "act", notify: "act" } }),
  // the plant dream (floor story design §8): assisted, never delegated to; it earns autonomy per DreamReport category
  v({ name: "Plant Dream", purpose: "Each night, link and count what the day captured, merge duplicate candidate notes, and put contradictions, retirements and patterns to an engineer in one report", trigger: { kind: "schedule", every: "daily" },
    tools: ["link_similar", "flag_stale", "merge_candidates", "write_dream_report", "resolve_dream_item", "record_suggestion"], autonomy: { link_similar: "act", flag_stale: "act", merge_candidates: "act", write_dream_report: "act", resolve_dream_item: "act", record_suggestion: "act" }, mode: "assisted", delegable: false }),
];

// What an agent run from Agents > Run needs to be pointed at; the page offers a picker from what the person can see (fix wave 2, U2)
export const RUN_SCOPE = { "Maintenance Triage": "alertId", "Work Pack": "alertId", "Root Cause": "alertId", Scheduler: "workOrderId", Debrief: "workOrderId" };

const { HAZARD_COMPETENCE } = F; // shared with the competence gate on assignment and start (G2 review round 2)

// A verified note appended to its step as a sentence of its own: one full stop between, whatever either ends with (Phase F re-run)
export const stepWithNote = (text, note) => {
  const said = note.trim().replace(/\.+$/, "");
  return `${text.trim().replace(/\.+$/, "")}. ${said[0].toUpperCase()}${said.slice(1)}.`;
};

// Situational insight for an asset or part, shared by the Copilot agent and src/copilot.mjs.
export function assetInsight(ctx, assetId, partId) {
  const asset = ctx.get(assetId);
  if (!asset) return null;
  const part = partId ? ctx.get(partId) : null;
  const sensors = ctx.sensorsFor(assetId).map((s) => {
    const l = ctx.latest(s.id);
    const h = ctx.history(s.id, 4320);
    return { id: s.id, name: s.name, unit: s.unit, value: l && l.value, alarmHi: s.alarmHi, trend: h.length > 1 ? Math.round((h[h.length - 1] - h[0]) * 100) / 100 : 0 };
  });
  const alerts = ctx.list("Alert", (a) => a.assetId === assetId && a.state === "active");
  const siblings = ctx.list("Asset", (a) => a.template && a.template === asset.template && a.id !== assetId).map((a) => a.id);
  const findings = ctx.list("Finding", (f) => f.verified && (f.assetId === assetId || siblings.includes(f.assetId)))
    .map((f) => ({ ...f, partName: f.partId && ctx.get(f.partId) ? ctx.get(f.partId).name : null }));
  const history = ctx.list("WorkOrder", (w) => w.assetId === assetId).sort((a, b) => String(b.planned).localeCompare(String(a.planned))).slice(0, 5);
  const deviations = ctx.list("Deviation", (d) => d.assetId === assetId && d.state !== "withdrawn");
  // the asset's open permit as assetIsolation reads it (sorted; a clash is reported, never the first silently)
  const iso = F.assetIsolation(ctx, assetId, ctx.now), isolated = iso.isolated, permit = iso.permit;
  // in words, for the Copilot and the asset page: applied but unverified waits for a second person (Phase G2 review)
  const isolation = isolated ? "applied and verified" : iso.clash ? `locked: ${iso.clash}` : permit &&!iso.missing.length && iso.unverified.length ? "applied, waiting for a second person's verification" : "not recorded";
  const zone = ctx.get(asset.zoneId);
  const proc = F.currentProcedure(ctx.list("Procedure"), asset.template);
  const steps = proc ? proc.steps : [];
  const procedure = part ? steps.filter((s) => s.partNames.includes(part.name)) : steps;
  const manual = ctx.list("Document", (d) => d.kind === "manual" && d.template === asset.template)[0] || null;
  const notes = notesReaching(ctx, asset); // its own, a sister's and a verified note's reach (Phase E ruling 6)
  return { asset, part, sensors, alerts, findings, notes, history, deviations, permit, isolated, isolation, hazards: zone ? zone.hazard : null, zone, procedure, allSteps: steps, manual };
}

// Who approves a proposal, as a role (fix wave 1, T3): its named approver's, else the role its action is for, else the
// clearance its action needs. And what a process proposal asks for: its target and setpoint or dose, never a job's inputs.
export const approverRole = (ont, p) => (typeof p.approver === "string" && roleOf(ont, p.approver)) || APPROVER_ROLES[p.action] || `${ACTIONS[p.action]?.minClearance || "technician"} clearance or above`;
const ASKS = { request_setpoint_change: ["targetId", "setpoint", "value", "unit"], propose_dose_change: ["chemicalId", "change"] };
export const proposalAsks = (p) => (ASKS[p.action] ? Object.fromEntries(ASKS[p.action].filter((k) => p.params?.[k] != null).map((k) => [k, p.params[k]])) : null);

// One asset's whole job at a viewer's view (plan Phase B, rulings 1-3), for the asset_context tool and the Copilot's
// Claude context: specs, stock, issues, sourced notes and findings, past as-found readings, safety, the open job's brief
// and the procedure. Fields are picked, never spread, so no person id rides along, and the brief is built without the
// confirmer's name (review 1, M2); Executions only as pastJobs summaries and step medians. null when the viewer cannot
// see the asset.
// jobs: false leaves past jobs out (asFound, step medians, the brief's "last time"): an outside assistant whose role's work doesn't read them
export function assetContext(ont, viewer, assetId, { now = null, jobs: withJobs = true } = {}) {
  const view = ont.view(viewer), asset = view.get(assetId);
  if (!asset || asset.type !== "Asset") return null;
  // sensors are the readings tool's: none are read here
  const ins = assetInsight({ get: view.get, list: view.list, sensorsFor: () => [], now }, asset.id);
  const tagOf = (id) => (view.get(id) || {}).positionTag || id;
  const stock = (p) => {
    const s = p.stockItemId && view.get(p.stockItemId);
    // onHand is physical stock, reserved held for a job, free the rest; a Part's stock is already net of its reservations (fix wave 1, T3, B-7)
    return s ? { source: "StockItem", stockItemId: s.id, onHand: s.onHand, reserved: s.reserved, free: Math.max(0, (s.onHand ?? 0) - (s.reserved ?? 0)), bin: s.bin, leadDays: s.leadDays }
      : { source: "Part", onHand: (p.stock ?? 0) + (p.reserved ?? 0), reserved: p.reserved ?? 0, free: p.stock ?? 0 };
  };
  // the job to brief (review 1, I1): the one under way, then scheduled or open, then requested; the earlier planned breaks a tie
  const rank = (w) => ({ in_progress: 0, scheduled: 1, open: 1, requested: 2 })[w.state] ?? 3;
  const openWork = view.list("WorkOrder", (w) => w.assetId === asset.id && !["closed", "cancelled"].includes(w.state)).sort((a, b) => rank(a) - rank(b) || String(a.planned).localeCompare(String(b.planned)));
  const open = openWork[0], jobs = withJobs ? pastJobs(ont, view, asset.id) : [], brief = open && jobBrief(view, open.id, { now, jobs, names: false, readings: withJobs });
  const proc = F.currentProcedure(view.list("Procedure"), asset.template);
  // medians over the done runs on assets and work orders the viewer sees (as pastJobs); performanceFor names no person for a procedure scope
  const perf = proc && withJobs && F.performanceFor({ procedureId: proc.id }, ont.list("Execution", (e) => !!view.get(e.assetId) && !!view.get(e.workOrderId)), [proc], [], []);
  const { permit, zone } = ins;
  const isoOut = (i) => ({ isoId: i.isoId ?? null, point: i.point, kind: i.kind || null, state: i.state, verified: F.verifiedIso(i) });
  // an asset with no Spec (a filter) gets its sensors' alarm bands as its bands (fix wave 1, T3, B-3); values are the readings tool's
  const specs = specsWithLatest(view, asset.id, { jobs: withJobs });
  const bands = specs.length ? [] : view.list("Sensor", (x) => x.assetId === asset.id && (x.alarmLo != null || x.alarmHi != null))
    .map((x) => ({ id: x.id, source: "sensor alarm", sensorTag: x.tag || null, measure: x.name, unit: x.unit || null, lo: x.alarmLo ?? null, hi: x.alarmHi ?? null, cite: x.id }));
  return {
    asset: { id: asset.id, tag: asset.positionTag, name: asset.name, template: asset.template || null, make: asset.make || null, model: asset.model || null, positionId: asset.positionId || null, zoneId: asset.zoneId || null, state: asset.state || null, criticality: asset.criticality || null,
      ...(asset.runHoursSinceBackwash != null && { runHoursSinceBackwash: asset.runHoursSinceBackwash }) },
    specs: [...specs.map((x) => ({ id: x.id, partName: x.partName, step: x.step, measure: x.measure, unit: x.unit, lo: x.lo, hi: x.hi, target: x.target, condition: x.condition, version: x.version, state: x.state, latest: x.latest, cite: x.id })), ...bands],
    parts: view.list("Part", (p) => p.assetId === asset.id).map((p) => ({ id: p.id, name: p.name, erpNo: p.erpNo || null, band: p.band || null, stock: stock(p) })),
    openIssues: view.list("Issue", (i) => i.assetId === asset.id && !["done", "dropped"].includes(i.state)).map((i) => ({ id: i.id, title: i.title, state: i.state, at: i.at, cite: i.id })),
    // the asset's active alerts at the viewer's view, each to cite (fix wave 3, V2, C-2)
    alerts: ins.alerts.map((a) => ({ id: a.id, title: a.title, severity: a.severity || null, score: a.score ?? null, at: a.at || null, evidence: a.evidence || [], cite: a.id })),
    // the author is a person: the agents get the role as a label, never a name or id (Phase E ruling 6)
    notes: ins.notes.map((n) => ({ id: n.id, sourceTag: tagOf(n.assetId), step: n.step ?? null, text: n.text, at: n.at, verified: !!n.verified, scope: n.scope || null, by: ont.get(n.authorId)?.role?.replace(/_/g, " ") || n.authorLabel || null })),
    // verified, and who verified and wrote it, as roles (fix wave 1, T3, B-8): verifiedBy is a person id or a role word
    findings: ins.findings.map((f) => ({ id: f.id, sourceTag: tagOf(f.assetId), partName: f.partName, text: f.text, at: f.at, workOrderId: f.workOrderId || null, verified: !!f.verified,
      verifiedBy: roleOf(ont, f.verifiedBy) || (f.verifiedBy && !ont.get(f.verifiedBy) ? String(f.verifiedBy).replace(/_/g, " ") : null), by: roleOf(ont, f.authorId) || f.authorRole?.replace(/_/g, " ") || null, cite: f.id })),
    asFound: jobs,
    // deviations are past jobs' (R2): only with jobs (fix wave 1, T3, B-4)
    ...(withJobs && { deviations: ins.deviations.map((d) => ({ id: d.id, targetId: d.targetId || null, finding: d.finding || null, disposition: d.disposition || null, state: d.state, at: d.at || null, cite: d.id })) }),
    safety: {
      zone: zone ? { id: zone.id, name: zone.name } : null, hazard: ins.hazards,
      permit: permit ? { id: permit.id, kind: permit.kind || null, state: permit.state, isolations: (permit.isolations || []).map(isoOut) } : null,
      // every open zone-bound or project permit that covers the asset (fix wave 1, T3, C-4)
      zonePermits: F.coveringPermits(view, asset, now).map(({ p, covers }) => ({ id: p.id, kind: p.kind || null, state: p.state, covers, projectId: p.projectId || null, zoneId: p.zoneId || null, opened: p.opened || null, expires: p.expires || null, isolations: (p.isolations || []).map(isoOut), cite: p.id })),
      // open permits past their expiry, on the asset or covering it: flagged, never cover (fix wave 2, U0)
      expiredPermits: now ? F.expiredPermits(view, asset, now).map(({ p, covers }) => ({ id: p.id, kind: p.kind || null, state: p.state, expired: true, covers, projectId: p.projectId || null, zoneId: p.zoneId || null, opened: p.opened || null, expires: p.expires, cite: p.id })) : [],
      isolated: ins.isolated,
      isolationPoints: view.list("IsolationPoint", (x) => x.assetId === asset.id).sort((a, b) => a.order - b.order).map((x) => ({ id: x.id, order: x.order, point: x.point, kind: x.kind })),
      pack: safetyPack(view, asset, { workOrderId: open?.id ?? null, ...(now ? { today: String(now).slice(0, 10), now } : {}) }) // Phase C ruling 1
    },
    // the make and model's OEM chapters, to read and cite (Phase C ruling 11)
    manual: view.list("Document", (d) => d.kind === "OEM" && !!asset.template && d.template === asset.template && (!d.assetId || d.assetId === asset.id)).sort((x, y) => String(x.title).localeCompare(String(y.title)))
      .flatMap((d) => view.list("Chunk", (c) => c.documentId === d.id).sort((x, y) => x.order - y.order).map((c) => ({ heading: c.heading, cite: c.id }))),
    brief: open ? { workOrderId: open.id, lines: brief ? brief.lines : [] } : null,
    openWork: openWork.map((w) => ({ id: w.id, title: w.title || null, state: w.state, planned: w.planned || null, cite: w.id })),
    // what waits on a person for this asset: what each asks for and who approves it (fix wave 1, T3, B-9)
    // and the work order and window it schedules, never who (fix wave 3, V2, C-1); scrub keeps a role without job history to PLAIN fields
    openProposals: view.list("Proposal", (p) => p.assetId === asset.id && p.state === "open").map((p) => ({ id: p.id, action: p.action, state: p.state, created: p.created || null, asks: proposalAsks(p), approverRole: approverRole(ont, p),
      workOrderId: p.params?.workOrderId ?? null, window: p.params?.window ?? null, risk: p.risk || null, cite: p.id })),
    // the work order a job is under way on, whoever runs it, so the card offers no Start (review 2, M-2); no person, no Execution
    underWay: (() => { const ex = ont.list("Execution", (e) => e.assetId === asset.id && e.state === "running" && !["closed", "cancelled"].includes(ont.get(e.workOrderId)?.state))[0];
      return ex ? (view.get(ex.workOrderId) ? ex.workOrderId : "another work order") : null; })(),
    procedure: proc ? {
      id: proc.id, title: proc.title, version: proc.version, documentId: proc.documentId || null,
      steps: proc.steps.map((st) => ({ id: st.id, step: st.step, text: st.text, hazard: st.hazard || null, intrusive: !!st.intrusive, requires: st.requires || null, expectedMinutes: st.expectedMinutes ?? null, partNames: st.partNames || [], cite: `${proc.id}#${st.id}` })),
      medians: !perf ? [] : perf.steps.map((x) => ({ step: x.step, expectedMinutes: x.expected, medianMinutes: x.median }))
    } : null
  };
}

const ASSET_TAG = /\b(HLP|RWP|BWP|SLP|DP|CL|BLW|CHL|GEN)-?([A-D]|\d{1,2})\b/i;
const tagIn = (text) => { const m = String(text || "").match(ASSET_TAG); return m ? `${m[1].toUpperCase()}-${m[2].toUpperCase()}` : null; };
// The part a message names, by the last word of the part's name ("the sleeve is scored" -> Shaft sleeve).
const partIn = (ctx, text, assetId) => {
  const t = String(text || "").toLowerCase();
  return ctx.list("Part", (p) => p.assetId === assetId).find((p) => { const w = p.name.toLowerCase().split(/[\s-]+/).pop(); return w.length >= 4 && new RegExp(`\\b${w}`).test(t); }) || null;
};

// Monday-based week number, for once-a-week agents (1970-01-01 was a Thursday).
const weekOf = (iso) => Math.floor((Date.parse(String(iso).slice(0, 10)) / 86400000 + 3) / 7);
const statusText = (p, st) => `${p.title}: ${st.milestones.claimed} of ${st.milestones.total} milestones claimed, ${st.milestones.confirmed} confirmed. Contract end ${p.end}. ${st.openIssues} open issue(s). Last contractor report ${st.lastReportAt ? `${st.daysSinceReport} days ago (${st.lastReportAt.slice(0, 10)})` : "none"}.${st.overdue.length ? ` Overdue: ${st.overdue.map((id) => (p.milestones.find((m) => m.id === id) || {}).title || id).join(", ")}.` : ""}`;

const PROJECT_WORDS = /\b(project|contract|contractor|refurb\w*|milestones?|progress)\b/i;
export const projectsAsked = (ctx, q) => {
  const words = String(q).toLowerCase().match(/[a-z]{5,}/g) || [];
  return ctx.list("Project", (p) => String(q).includes(p.id) || (PROJECT_WORDS.test(q) && words.some((w) => p.title.toLowerCase().includes(w))));
};
const projectAnswer = (ctx, projects) => {
  const claims = ctx.list("ProgressClaim"), issues = ctx.list("Issue");
  return { text: projects.map((p) => statusText(p, ctx.fn("projectStatus", p, claims, issues, ctx.now))).join("\n"), cites: [...projects.map((p) => p.id), ...claims.filter((c) => projects.some((p) => p.id === c.projectId)).map((c) => c.id)] };
};

// Spec Triage's sources, one line each: the works mailbox, the Engineering folders, the dose sheet and the works chat.
function specSourceLines(ctx, people) {
  const out = [];
  for (const m of ctx.connector("m365.mail").list(WORKS_MAILBOX)) {
    const from = m.from.emailAddress.address, author = people.find((p) => `${p.name.toLowerCase().split(/\s+/).join(".")}@riverbend.example` === from.toLowerCase());
    String((m.body || {}).content || "").split(/\n/).forEach((line, lineNo) => out.push({ line, source: { kind: "m365.mail", id: m.id, lineNo, at: m.receivedDateTime, authorId: author ? author.id : null, title: m.subject, from } }));
  }
  for (const f of ctx.connector("m365.files").list("Engineering")) {
    const a = f.attachmentId && ctx.attachment(f.attachmentId);
    if (!a || !a.textLayer) continue;
    const path = f.parentReference.path.replace("/drive/root:/", ""), dated = (a.textLayer.match(/^Date: (\S+)/m) || [])[1];
    a.textLayer.split("\n").forEach((line, lineNo) => out.push({ line, source: { kind: "m365.files", id: a.id, lineNo, at: dated || f.createdDateTime, authorId: null, title: f.name, path, text: a.textLayer } }));
  }
  const rows = ctx.connector("google.sheets").values(DOSE_SHEET).values || [];
  const head = rows[0] || [], col = head.findIndex((h) => /delivery/i.test(h)), when = head.findIndex((h) => /updated/i.test(h));
  if (col >= 0) rows.slice(1).forEach((row, i) => out.push({ line: row[0], cell: row[col], unit: (head[col].match(/\b(L\/h|mL\/min)\b/) || [])[1] || null,
    source: { kind: "google.sheets", id: `${DOSE_SHEET}#${i + 2}`, at: row[when] || null, authorId: null, title: `${DOSE_SHEET.split("!")[0]}, row ${row[0]}` } }));
  for (const m of ctx.list("Message", (x) => x.direction === "in" && x.text)) out.push({ line: m.text, source: { kind: "chat", id: m.id, at: m.at, authorId: m.from, title: `chat from the ${roleOf(ctx, m.from) || "works chat"}`, from: m.from } }); // a role, never a name (fix wave 2, U1)
  return out;
}

// Process Watch alerts at this breakthrough risk; a backwash waits for the released backwashMinRisk
const ALERT_RISK = 0.35;
// Did the filter's risk fall below the alert line at any minute since `since`? Then a rise is a new episode (fix wave 1, T4).
// shortcut: replays the 1-minute historian, about one breakthroughRisk per minute since the alert; fine for a day's backlog
function fellBelow(ctx, tag, since) {
  const m = Math.max(0, Math.round((Date.parse(ctx.now) - Date.parse(since)) / 60000));
  const t = ctx.history(`SEN-${tag}-turb`, 240 + m), h = ctx.history(`SEN-${tag}-headloss`, 240 + m);
  const win = (a, back) => a.slice(Math.max(0, a.length - back - 240), a.length - back);
  for (let back = 1; back < m && back < t.length; back++) if (F.breakthroughRisk({ turbidity: win(t, back), headloss: win(h, back) }).score < ALERT_RISK) return true;
  return false;
}

const LOGIC = {
  // Job brief design §5: read every source, tie each line to an asset, rank the candidates for each spec, and propose
  // one answer when they differ from what is confirmed. It never writes a Spec; the site manager confirms.
  "Spec Triage": (ctx) => {
    const people = ctx.list("Person").map((p) => ({ id: p.id, name: p.name, role: p.role }));
    const specs = ctx.list("Spec", (x) => !ctx.scope.assetId || x.assetId === ctx.scope.assetId);
    const withSpec = new Set(specs.map((x) => x.assetId));
    const assets = ctx.list("Asset", (a) => a.positionTag).map((a) => ({ id: a.id, positionTag: a.positionTag, kks: (ctx.get(a.positionId) || {}).kks || null, name: a.name, template: a.template }));
    const cands = [];
    for (const src of specSourceLines(ctx, people)) {
      const hits = matchAssets(src.line, assets).filter((h) => withSpec.has(h.assetId));
      if (!hits.length) continue;
      const v = src.cell !== undefined ? readValue(src.cell, { measure: "delivery", unit: src.unit }) : readValue(src.line);
      if (!v) continue;
      const authority = authorityOf(src.source, people);
      for (const h of hits) {
        const a = assets.find((x) => x.id === h.assetId), sp = specs.find((x) => x.assetId === h.assetId && x.key === v.key);
        if (!sp) continue;
        cands.push({ id: `SCD-${src.source.id.replace(/[^\w-]+/g, "_")}-${a.positionTag}`, subject: a.id, specId: sp.id, key: v.key, lo: v.lo, hi: v.hi, target: v.target, unit: v.unit, condition: v.condition,
          source: { kind: src.source.kind, id: src.source.id, lineNo: src.source.lineNo ?? null, at: src.source.at, authorId: src.source.authorId, title: src.source.title },
          authority, grade: h.tie ? "AMBIGUOUS" : v.grade, matchedBy: h.matchedBy, verdict: null, reason: null });
      }
    }
    const proposals = [];
    for (const sp of specs) {
      const mine = cands.filter((c) => c.specId === sp.id);
      if (!mine.length) continue;
      const asset = assets.find((a) => a.id === sp.assetId);
      // what the site manager rejected, or edited to something else, is not proposed again from the same source
      const rejected = ctx.list("Proposal", (p) => p.action === "update_spec" && ["rejected", "edited"].includes(p.state) && p.params.specId === sp.id)
        .map((p) => ({ sourceId: p.params.sourceId, value: p.params.sourceValue ?? null, lo: p.params.lo, hi: p.params.hi }));
      const { winner, passedOver } = rank(mine, { corrections: correctionsFor(ctx, asset), rejected });
      for (const po of passedOver) Object.assign(mine.find((c) => c.id === po.candidateId), { verdict: "passed over", reason: po.reason });
      if (!winner) continue;
      const sensor = ctx.sensorsFor(sp.assetId).find((x) => x.unit === sp.unit && Array.isArray(x.range));
      const d = decide(winner, sp, { ratedRange: sensor ? sensor.range : null });
      if (d.kind === "agrees") { winner.verdict = "supports"; ctx.think(`${sp.id}: ${winner.source.title} agrees with v${sp.version}.`); continue; }
      // the confirmed spec is the site manager's own word as of its confirmation: an older source does not reopen it
      if (String(winner.source.at) <= String(sp.confirmedAt)) { winner.verdict = "passed over"; winner.reason = "older than the confirmed spec"; ctx.think(`${sp.id}: ${winner.source.title} is older than v${sp.version}.`); continue; }
      winner.verdict = "winner";
      proposals.push({ sp, winner, d, passedOver });
    }
    if (cands.length) ctx.act("record_spec_candidates", { candidates: cands });
    // a spec change the sources no longer support is withdrawn, so the brief and the queue never show a stale value
    for (const sp of specs) {
      const want = proposals.find((x) => x.sp.id === sp.id);
      for (const p of ctx.list("Proposal", (x) => x.action === "update_spec" && x.state === "open" && x.params.specId === sp.id))
        if (!want || p.params.lo !== want.d.lo || p.params.hi !== want.d.hi || p.params.fromVersion !== sp.version) ctx.act("withdraw_spec_change", { proposalId: p.id, reason: want ? "a newer source supersedes it" : "the sources no longer support it" });
    }
    for (const { sp, winner, d, passedOver } of proposals) {
      if (ctx.list("Proposal", (p) => p.action === "update_spec" && p.state === "open" && p.params.specId === sp.id && p.params.lo === d.lo && p.params.hi === d.hi).length) { ctx.think(`${sp.id}: already waiting for the site manager.`); continue; }
      const why = winner.authority === "manager" ? `The site manager's newest instruction: ${winner.source.title} (${String(winner.source.at).slice(0, 10)}).` : `The highest authority, newest: ${winner.source.title} (${String(winner.source.at).slice(0, 10)}).`;
      ctx.act("update_spec", { specId: sp.id, assetId: sp.assetId, lo: d.lo, hi: d.hi, target: d.target, unit: sp.unit, condition: winner.condition, candidateId: winner.id, sourceId: winner.source.id, sourceValue: winner.target ?? winner.lo, fromVersion: sp.version, why, flag: d.flag,
        passedOver: passedOver.map((po) => { const c = mine(po.candidateId); return { candidateId: po.candidateId, title: c.source.title, value: c.target ?? c.lo, reason: po.reason }; }) });
    }
    function mine(id) { return cands.find((c) => c.id === id); }
  },
  // One person's suggestions: never one already open or accepted, nor one they dismissed in the last 30 days.
  Recommender: (ctx) => {
    const month = Date.parse(ctx.now) - 30 * 86400000;
    for (const sg of ctx.signals()) {
      const prior = ctx.list("Suggestion", (x) => x.personId === ctx.who && x.key === sg.key && (x.state !== "dismissed" || Date.parse(x.dismissedAt) > month));
      if (prior.length) { ctx.think(`${sg.key}: already ${prior[0].state}.`); continue; }
      ctx.act("record_suggestion", { personId: ctx.who, signal: sg.signal, key: sg.key, title: sg.title, evidence: sg.evidence, statement: sg.statement, savedMinPerWeek: sg.savedMinPerWeek, basis: sg.basis, audience: sg.audience || [ctx.who] });
    }
  },
  // Groups: only progress and issues are written, and the bot stays quiet. One-to-one: one reply per message.
  "Chat Intake"(ctx) {
    const m = ctx.get(ctx.scope.messageId);
    if (!m) return ctx.think("The message is not visible to the sender's view.");
    const ch = ctx.get(m.channelId);
    const { kind, fields: f = {} } = m.parsed || {};
    const awaiting = (m.replyTo && (ctx.get(m.replyTo) || {}).awaiting) || null;
    const outcome = (o) => ctx.output({ kind: "outcome", outcome: o });
    const say = (text, wait) => ctx.act("send_message", { channelId: ch.id, text, inReplyTo: m.id, ...(wait ? { awaiting: wait } : {}) });
    ctx.think(`${m.id} from ${m.from} read as ${kind}.`);

    if (ch.groupName) {
      const prj = ch.projectId ? ctx.get(ch.projectId) : null;
      if (kind === "progress" && prj) {
        const ms = f.milestoneHint ? prj.milestones.find((x) => (x.keywords || []).includes(f.milestoneHint)) : null;
        ctx.act("record_progress_claim", { projectId: prj.id, milestoneId: ms ? ms.id : null, messageId: m.id, text: m.text, evidence: m.media });
        return outcome("recorded");
      }
      if (kind === "issue") {
        ctx.act("raise_issue", { title: f.title, projectId: prj ? prj.id : null, assetId: prj ? prj.assetId : null, evidence: m.media });
        return outcome("recorded");
      }
      return outcome("noted");
    }

    const me = m.from;
    const ex = runningJobOf(ctx, me);
    // the sender's project job (no work order or asset, seeded "in-progress"), seen when no work-order job runs (fix wave 3, V1)
    const pj = ex ? null : ctx.list("Execution", (e) => e.personId === me && e.projectId && !e.workOrderId && e.state === "in-progress" && e.steps.some((x) => x.state === "todo"))
      .sort((a, b) => String(a.id).localeCompare(String(b.id)))[0] || null;
    const lockOf = (e, st) => ctx.fn("stepLock", st, F.jobIsolation(ctx, e, ctx.now));
    const stepLine = (e) => {
      const pr = ctx.get(e.procedureId);
      const st = pr.steps.find((s) => s.step === e.steps.find((x) => x.state === "todo").step);
      const lock = lockOf(e, st);
      const r = readingNeed(ctx, e, st);
      return `Step ${st.step}/${pr.steps.length}: ${st.text}.${r ? ` Reply "done" with the ${r.measure} in ${r.unit}${r.lo != null ? ` (target ${r.lo}–${r.hi})` : ""}.` : ' Reply "done" when finished.'}${lock.locked ? ` Locked: ${lock.reason}` : ""}`;
    };
    const tagOf = (id) => { const o = ctx.get(id) || {}; return o.positionTag || o.name || id; }; // a sample point has a name, not a position tag
    const jobOn = (e) => (e.assetId ? tagOf(e.assetId) : `${(ctx.get(e.projectId) || {}).title || e.projectId} (${e.id})`);

    const card = awaiting && awaiting.kind === "note" ? [{ agent: "Scribe", scope: { executionId: awaiting.executionId } }] : null;
    const handled = (() => { switch (kind) {
      case "start": {
        if (ex) { say(`You are on ${ex.workOrderId}. ${stepLine(ex)}`); return outcome("asked"); }
        const wos = ctx.list("WorkOrder", (w) => w.assigneeId === me && !["closed", "cancelled"].includes(w.state) && (!f.workOrderId || w.id === f.workOrderId));
        if (!wos.length && pj && !f.workOrderId) { say(`You are on ${jobOn(pj)}. ${stepLine(pj)}`); return outcome("asked"); }
        if (!wos.length) { say(f.workOrderId ? `${f.workOrderId} is not an open job assigned to you.` : "No open job is assigned to you."); return outcome("asked"); }
        if (wos.length > 1) { say(`You have ${wos.length} open jobs: ${wos.map((w) => `${w.id} (${w.title})`).join("; ")}. Reply "start <WO id>".`); return outcome("asked"); }
        const r = ctx.act("start_execution", { workOrderId: wos[0].id, personId: me });
        if (r.status === "proposed") { say(`Starting ${wos[0].id} waits for a person's approval (${r.ref}).`); return outcome("asked"); }
        if (r.status !== "done") { say(`Could not start ${wos[0].id}: ${r.reason}`); return outcome("asked"); }
        const e = ctx.get(r.objects[0]);
        // the brief comes before step 1; "start step 1" (a start during the job) then gives the step
        const brief = r.objects.map((id) => ctx.get(id)).find((o) => o && o.type === "Brief");
        if (brief && brief.lines.length) { say(brief.lines.join("\n")); return outcome("recorded"); }
        say(`${wos[0].id} ${wos[0].title} (${tagOf(e.assetId)}), ${ctx.get(e.procedureId).title} v${e.procedureVersion}. ${stepLine(e)}`);
        return outcome("recorded");
      }
      case "brief": {
        if (!ex && pj) { say(`You are on ${jobOn(pj)}. ${stepLine(pj)}`); return outcome("asked"); }
        if (!ex) { say('No job is running. Reply "start" first.'); return outcome("asked"); }
        const b = jobBrief(ctx, ex.workOrderId, { execution: ex, now: ctx.now, jobs: ctx.pastJobs(ex.assetId) });
        say(b ? Object.values(b.full).flat().map((x) => x.text).join("\n") : "No brief for this job.");
        return outcome("asked");
      }
      case "done": {
        const job = ex || pj;
        if (!job) { say('No job is running. Reply "start" first.'); return outcome("asked"); }
        const next = job.steps.find((s) => s.state === "todo");
        if (f.step && f.step !== next.step) { say(`The next step is ${next.step}. ${stepLine(job)}`); return outcome("asked"); }
        // a locked step is not attempted: the person hears why, an expired permit by name (fix wave 3, V1)
        const lock = lockOf(job, ctx.get(job.procedureId).steps.find((s) => s.step === next.step));
        if (lock.locked) { say(`You are on ${jobOn(job)}. ${lock.reason}`); return outcome("asked"); }
        const r = ctx.act("complete_step", { executionId: job.id, step: next.step, value: f.value });
        if (r.status === "proposed") { say(`Step ${next.step} waits for a person's approval (${r.ref}).`); return outcome("asked"); }
        if (r.status !== "done") { say(r.reason || `Step ${next.step} was not recorded.`); return outcome("asked"); }
        const st = ctx.get(job.procedureId).steps.find((s) => s.step === next.step);
        const need = readingNeed(ctx, job, st);
        let lead = `Step ${next.step} done.`, out = "recorded";
        if (need) {
          const part = ctx.list("Part", (p) => p.assetId === job.assetId && p.name === need.partName)[0];
          const b = need.lo != null ? ctx.fn("bandCheck", { band: { lo: need.lo, hi: need.hi, measure: need.measure, unit: need.unit } }, f.value) : { inBand: true, finding: `${need.measure} ${f.value} ${need.unit} recorded` };
          if (b.inBand) lead += ` ${b.finding}.`;
          else {
            const d = ctx.act("raise_deviation", { targetId: part.id, finding: b.finding, disposition: part.band ? "repair or replace; engineer to decide" : "adjust and test again; engineer to decide", assetId: job.assetId });
            const ref = d.ref ? ` (${d.ref})` : "";
            // a worn part is not reused; a calibration off its spec is adjusted and tested again
            lead += part.band ? ` ${need.measure} is ${b.by} ${need.unit} ${b.side} the band. Do not reuse the ${part.name.toLowerCase()} as it is; I have proposed a deviation for the engineer${ref}.`
              : ` ${b.finding}. Adjust and test again; I have proposed a deviation for the engineer${ref}.`;
            out = "proposed";
          }
        }
        const after = ctx.get(job.id);
        const sn = after.specNotice;
        if (sn && sn.atStep === next.step) lead += ` The spec for ${sn.measure.toLowerCase()} changed to v${sn.to} after you started; this job keeps v${sn.from}.`;
        if (after.state === "done" && !job.assetId) say(`${lead} Job done on ${jobOn(job)}.`); // a project job has no asset to file a note on
        else if (after.state === "done") say(`${lead} Job done on ${tagOf(job.assetId)}. What would you tell the next person who does this job?`, { kind: "note", executionId: job.id });
        else say(`${lead} ${stepLine(after)}`);
        return outcome(out);
      }
      case "note": {
        const e = awaiting && awaiting.executionId ? ctx.get(awaiting.executionId) : null;
        if (!e) { say("Thanks."); return outcome("recorded"); }
        const pr = ctx.get(e.procedureId);
        const part = partIn(ctx, f.text, e.assetId);
        const step = (part && (pr.steps.find((s) => s.partNames.includes(part.name)) || {}).step) || pr.steps[pr.steps.length - 1].step;
        ctx.act("add_knowledge_note", { text: f.text, executionId: e.id, procedureId: e.procedureId, assetId: e.assetId, partId: part ? part.id : null, step, messageId: m.id });
        say(`Noted on ${tagOf(e.assetId)}${part ? ` (${part.name})` : ""}, step ${step} of the procedure. The next person will see it.`);
        return outcome("recorded");
      }
      case "observation":
      case "question": {
        const projects = kind === "question" ? projectsAsked(ctx, m.text) : [];
        if (projects.length) { say(projectAnswer(ctx, projects).text); return outcome("recorded"); }
        const assetId = ex ? ex.assetId : (ctx.list("Asset", (a) => a.positionTag === tagIn(m.text))[0] || {}).id;
        if (!assetId) { say("Which asset is that on? Send the tag, for example HLP-B."); return outcome("asked"); }
        const part = partIn(ctx, m.text, assetId);
        const step = ex ? ex.steps.find((s) => s.state === "todo").step : null;
        const ctxIds = { assetId, partId: part ? part.id : null, workOrderId: ex ? ex.workOrderId : null };
        ctx.output({ kind: "question", text: m.text, ...ctxIds, step, offerIssue: kind === "observation" ? { title: m.text, ...ctxIds, evidence: m.media } : null });
        return outcome("recorded");
      }
      case "yes": {
        if (awaiting && awaiting.kind === "issue") {
          const r = ctx.act("raise_issue", { title: awaiting.title, assetId: awaiting.assetId, partId: awaiting.partId, workOrderId: awaiting.workOrderId, evidence: awaiting.evidence });
          say(r.status === "done" ? `Raised ${r.objects[0]}. The planner sees it on the issues board.` : `Could not raise the issue: ${r.reason}`);
          return outcome("recorded");
        }
        if (awaiting && awaiting.kind === "submit") { ctx.output({ kind: "submit", draftId: awaiting.draftId }); return outcome("recorded"); }
        if (awaiting && awaiting.kind === "reading") { ctx.output({ kind: "question", text: "yes", assetId: awaiting.assetId, partId: awaiting.partId, workOrderId: awaiting.workOrderId, step: null, offerIssue: null }); return outcome("recorded"); }
        say("Noted.");
        return outcome("recorded");
      }
      case "no":
        say(awaiting && awaiting.kind === "submit" ? "Left as a draft. You can change it on the console." : awaiting && awaiting.kind === "note" ? "OK, no note." : "OK, nothing raised.");
        return outcome("recorded");
      case "issue": {
        const r = ctx.act("raise_issue", { title: f.title, assetId: ex ? ex.assetId : (ctx.list("Asset", (a) => a.positionTag === tagIn(f.title))[0] || {}).id || null, workOrderId: ex ? ex.workOrderId : null, evidence: m.media });
        say(r.status === "done" ? `Raised ${r.objects[0]}. The planner sees it on the issues board.` : `Could not raise the issue: ${r.reason}`);
        return outcome("recorded");
      }
      case "ask":
        say(f.question);
        return outcome("asked");
      default:
        return outcome("noted");
    } })();
    return card || handled;
  },

  "Shift Handover"(run) {
    // written for the shift supervisors it is handed to: from only what a supervisor reads, and levelled there so they open it.
    // Run by someone below supervisor, it stays at their own level, as before (fix wave 3, V5)
    const sup = clearanceRank(run.clearance) >= clearanceRank("supervisor"), fits = (o) => !!o && (!sup || clearanceRank(run.levelOf(o.id)) <= clearanceRank("supervisor"));
    const ctx = { ...run, get: (id) => { const o = run.get(id); return fits(o) ? o : null; }, list: (type, pred) => run.list(type, pred).filter(fits) };
    const lines = [];
    const shifts = ctx.list("Shift").sort((a, b) => a.start.localeCompare(b.start));
    const next = shifts.find((s) => s.start >= ctx.now) || shifts[shifts.length - 1];
    lines.push(`Handover for shift ${next.id} (crew ${next.crew}), prepared ${ctx.now}.`);
    for (const id of ["SEN-RAW-flow", "SEN-FW-turb", "SEN-FIN-cl", "SEN-RES-1-level", "SEN-RES-2-level"]) {
      const s = ctx.get(id), l = ctx.latest(id);
      if (s && l) lines.push(`Process: ${s.name} ${l.value} ${s.unit}.`);
    }
    for (const f of ctx.list("Asset", (a) => a.assetClass === "Rapid gravity filter")) {
      const t = ctx.latest(`SEN-${f.positionTag}-turb`), h = ctx.latest(`SEN-${f.positionTag}-headloss`);
      if (t && h && (t.value > 0.3 || h.value > 2.1)) lines.push(`Filter ${f.positionTag}: turbidity ${t.value} NTU, head loss ${h.value} m. Consider an early backwash.`);
    }
    // one line per alert title, at its highest severity: two alerts on one filter are one thing to hand over (D-7)
    const sev = (a) => ["low", "medium", "high", "critical"].indexOf(a.severity), byTitle = new Map();
    for (const a of ctx.list("Alert", (x) => x.state === "active")) if (!byTitle.has(a.title) || sev(a) > sev(byTitle.get(a.title))) byTitle.set(a.title, a);
    for (const a of byTitle.values()) lines.push(`Alert: ${a.title} (${a.severity}).`);
    for (const a of ctx.list("Asset", (x) => x.state && !["running", "in service"].includes(x.state))) lines.push(`Asset ${a.positionTag || a.name} is ${a.state}.`);
    for (const p of ctx.list("Permit", (x) => x.state === "open")) lines.push(`Permit ${p.id} open on ${ctx.get(p.assetId) ? ctx.get(p.assetId).positionTag : p.assetId || (ctx.get(p.zoneId) || {}).name}.`);
    for (const c of ctx.list("Chemical", (x) => x.levelPct < x.reorderPct)) lines.push(`Chemical below reorder: ${c.name} at ${c.levelPct}%.`);
    const open = ctx.list("WorkOrder", (w) => !["closed", "cancelled"].includes(w.state));
    lines.push(`Open work orders: ${open.length}.`);
    // the notes verified since the last handover, else the last 24 hours (Phase E ruling 11)
    const since = ctx.list("Draft", (d) => d.kind === "handover").map((d) => String(d.created)).sort().at(-1) || new Date(Date.parse(ctx.now) - 864e5).toISOString();
    for (const n of ctx.list("KnowledgeNote", (x) => verifiedLive(x) && String(x.verifiedAt) > since)) lines.push(`Verified note ${n.id} for ${noteScopeText(ctx.get, n)}${n.assetId ? `, from ${(ctx.get(n.assetId) || {}).positionTag || n.assetId}` : ""}: ${n.text}`);
    ctx.think(`Collected ${lines.length} handover lines.`);
    ctx.act("draft_document", { kind: "handover", title: `Shift handover ${next.id}`, body: lines.join("\n"), aboutId: next.id, ...(sup && { minClearance: "supervisor" }) });
  },

  "Process Watch"(ctx) {
    // the alert and the backwash are checked apart, and every skip says why (fix wave 1, T4)
    const minRisk = ctx.param("backwashMinRisk");
    for (const f of ctx.list("Asset", (a) => a.assetClass === "Rapid gravity filter")) {
      const tag = f.positionTag, turb = ctx.history(`SEN-${tag}-turb`, 240), hl = ctx.history(`SEN-${tag}-headloss`, 240);
      const r = ctx.fn("breakthroughRisk", { turbidity: turb, headloss: hl });
      if (r.score < ALERT_RISK) continue;
      ctx.think(`${tag} breakthrough risk ${r.score}; hours to 1 NTU ${r.hoursToLimit}.`);
      const severity = r.score > 0.6 ? "high" : "medium";
      // the newest unresolved alert covers this episode, unless the risk has risen to high since or (once acknowledged) fell below the alert line
      const cur = ctx.list("Alert", (a) => a.assetId === f.id && ["active", "acknowledged"].includes(a.state)).sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1);
      const raise = !cur || (severity === "high" && cur.severity !== "high") || (cur.state === "acknowledged" && fellBelow(ctx, tag, cur.at));
      if (raise) ctx.act("raise_alert", { targetId: f.id, title: `${tag} filter breakthrough risk`, severity, score: r.score, evidence: [`SEN-${tag}-turb`, `SEN-${tag}-headloss`] });
      else ctx.think(`${tag}: alert ${cur.id} (${cur.state}) covers this episode, not re-raised.`);
      // an open backwash, or one rejected since this episode's alert, covers the backwash (fix wave 1, T4 fix round 1)
      const since = raise ? ctx.now : cur.at, bws = ctx.list("Proposal", (p) => p.action === "request_setpoint_change" && p.assetId === f.id);
      const open = bws.find((p) => p.state === "open"), rejected = bws.find((p) => p.state === "rejected" && p.resolvedAt && Date.parse(p.resolvedAt) >= Date.parse(since));
      if (r.score < minRisk) ctx.think(`${tag} backwash held: risk ${r.score} below the released backwashMinRisk ${minRisk}.`);
      else if (open) ctx.think(`${tag} backwash already proposed in ${open.id}, not proposed again.`);
      else if (rejected) ctx.think(`${tag} backwash rejected in ${rejected.id} this episode, not proposed again.`);
      else ctx.act("request_setpoint_change", { targetId: f.positionId, setpoint: "initiate backwash", value: "now", assetId: f.id }, { evidence: [`SEN-${tag}-turb`], risk: r, snapshot: { filter: tag, risk: r.score, hoursToLimit: r.hoursToLimit } });
    }
    for (const p of ctx.list("Asset", (a) => a.template === "dosing_pump" && a.state === "running")) {
      const flow = ctx.history(`SEN-${p.positionTag}-flow`, 240);
      if (!flow.length) continue;
      const sorted = [...flow].sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)];
      if (Math.min(...flow) < 0.5 * median) {
        const on = ctx.list("Alert", (a) => a.assetId === p.id && a.state === "active")[0];
        if (on) { ctx.think(`${p.positionTag}: alert ${on.id} already active, not re-raised.`); continue; }
        ctx.think(`${p.positionTag} dose flow dipped to ${Math.min(...flow).toFixed(0)} L/h against a median of ${median.toFixed(0)}.`);
        ctx.act("raise_alert", { targetId: p.id, title: `${p.positionTag} dose flow dropping intermittently`, severity: "medium", evidence: [`SEN-${p.positionTag}-flow`] });
      }
    }
    for (const id of ["SEN-FIN-cl", "SEN-FIN-ph"]) {
      const s = ctx.get(id), l = ctx.latest(id);
      if (s && l && ((s.alarmLo != null && l.value < s.alarmLo) || (s.alarmHi != null && l.value > s.alarmHi))) {
        const on = ctx.list("Alert", (a) => a.targetId === id && a.state === "active")[0];
        if (on) ctx.think(`${s.name}: alert ${on.id} already active, not re-raised.`);
        else ctx.act("raise_alert", { targetId: id, title: `${s.name} out of band: ${l.value} ${s.unit}`, severity: "high", evidence: [id] });
      }
    }
  },

  "Asset Watch"(ctx) {
    const next = [];
    for (const a of ctx.list("Asset", (x) => x.hero && x.state === "running")) {
      const vibS = ctx.sensorsFor(a.id).find((s) => s.key.startsWith("vib"));
      if (!vibS) continue;
      const tempS = ctx.sensorsFor(a.id).find((s) => s.key.startsWith("temp"));
      const r = ctx.fn("failureRisk", { vib: ctx.history(vibS.id, 4320), temp: tempS ? ctx.history(tempS.id, 4320) : [] });
      if (r.score < 0.5) continue;
      if (ctx.list("Alert", (x) => x.assetId === a.id && x.state === "active").length) continue;
      ctx.think(`${a.positionTag} failure risk ${r.score}, horizon ${r.horizonDays} days: ${r.drivers.join("; ")}.`);
      const res = ctx.act("raise_alert", { targetId: a.id, title: `${a.positionTag} failure risk ${Math.round(r.score * 100)}% within ${r.horizonDays ?? "?"} days`, severity: r.score > 0.75 ? "high" : "medium", score: r.score, evidence: [vibS.id, tempS && tempS.id].filter(Boolean) });
      if (res.status === "done") next.push({ agent: "Maintenance Triage", scope: { alertId: res.objects[0] } });
    }
    return next;
  },

  "Maintenance Triage"(ctx) {
    const alert = ctx.get(ctx.scope.alertId);
    if (!alert) return ctx.think("No alert in scope.");
    const asset = ctx.get(alert.assetId);
    const peers = ctx.list("Asset", (a) => a.template === asset.template && a.positionId && ctx.get(a.positionId) && ctx.get(a.positionId).stage === ctx.get(asset.positionId).stage && a.id !== asset.id);
    const redundancy = peers.filter((a) => a.state === "standby").length;
    const res = ctx.list("Asset", (a) => a.assetClass === "Reservoir");
    const stored = res.reduce((s, r) => s + ((ctx.latest(r.levelSensor) || { value: 0 }).value / 100) * r.capacityMl, 0);
    const out = (ctx.latest("SEN-OUT-flow") || { value: 100 }).value / 24;
    const hours = ctx.fn("storageHours", { levelPct: 100, capacityMl: stored, demandMlPerH: out });
    const c = ctx.fn("consequence", { redundancy, storageHours: hours, compliance: asset.criticality === "A" });
    const priority = c.label === "high" || (alert.score || 0) > 0.75 ? "P1" : c.label === "medium" ? "P2" : "P3";
    ctx.think(`${asset.positionTag}: ${c.supply}; ${hours} h of treated storage; consequence ${c.label}; priority ${priority}.`);
    ctx.act("rank_alert", { alertId: alert.id, consequence: { ...c, storageHours: hours, redundancy }, priority });
    // an alert ranked high is explained by the Root Cause agent (agents design §5)
    return [...(priority !== "P3" ? [{ agent: "Work Pack", scope: { alertId: alert.id } }] : []), ...(priority === "P1" ? [{ agent: "Root Cause", scope: { alertId: alert.id } }] : [])];
  },

  "Work Pack"(ctx) {
    const alert = ctx.get(ctx.scope.alertId);
    if (!alert) return ctx.think("No alert in scope.");
    const asset = ctx.get(alert.assetId);
    let wo = ctx.list("WorkOrder", (w) => w.assetId === asset.id && w.kind === "CM" && !["closed", "cancelled"].includes(w.state))[0];
    if (!wo) {
      const r = ctx.act("create_work_order", { assetId: asset.id, title: `${asset.positionTag}: ${alert.title}`, kind: "CM", priority: alert.priority || "P2", source: alert.id });
      if (r.status !== "done") return;
      wo = ctx.get(r.objects[0]);
    }
    // drafted at the order's (or its asset's) level from only what that level reads, so whoever does the job opens it and
    // it never says more than the order shows (fix wave 1, T1)
    const level = [ctx.levelOf(wo.id), ctx.levelOf(asset.id)].reduce((a, c) => (clearanceRank(c) > clearanceRank(a) ? c : a));
    const fits = (o) => !!o && clearanceRank(ctx.levelOf(o.id)) <= clearanceRank(level);
    const at = { ...ctx, get: (id) => { const o = ctx.get(id); return fits(o) ? o : null; }, list: (type, pred) => ctx.list(type, pred).filter(fits) };
    const ins = assetInsight(at, asset.id);
    const pack = safetyPack(at, asset, { workOrderId: wo.id, today: ctx.today, now: ctx.now }), applied = pack.isolation.filter((x) => x.applied).length;
    const faults = ins.manual && ins.manual.faultTree ? Object.entries(ins.manual.faultTree).map(([k, causes]) => `${k}: ${causes.join("; ")}`) : [];
    const body = [
      `Work order ${wo.id} for ${asset.name} (${asset.positionTag}, serial ${asset.serial}).`,
      `Why: ${fits(alert) ? alert.title : alert.id}.`,
      `Likely causes (OEM manual ${ins.manual ? ins.manual.id : "n/a"}): ${faults.join(" | ")}`,
      ...ins.findings.map((f) => `${f.assetId === asset.id ? "Earlier" : "Similar"} finding ${f.id} on ${at.get(f.assetId) ? at.get(f.assetId).positionTag : f.assetId}: ${f.text}`),
      "Steps:",
      ...ins.allSteps.map((s) => `${s.step}. ${s.text}${s.intrusive ? " [needs permit and isolation]" : ""}`),
      `Safety: ${pack.isolation.length ? `${pack.isolation.length} isolation points (${applied} applied)` : "no isolation list"}; JSA: ${pack.jsa ? pack.jsa.title : "none"}; gaps: ${pack.gaps.join("; ") || "none"}.`
    ].join("\n");
    ctx.act("draft_document", { kind: "work-pack", title: `Work pack ${wo.id}`, body, aboutId: wo.id, assetId: asset.id, minClearance: level, supersede: true, data: { safetyPack: pack } });
    return [{ agent: "Parts Readiness", scope: { workOrderId: wo.id } }, { agent: "Scheduler", scope: { workOrderId: wo.id } }];
  },

  "Parts Readiness"(ctx) {
    if (ctx.scope.workOrderId) {
      const wo = ctx.get(ctx.scope.workOrderId);
      if (!wo) return ctx.think("Work order not found.");
      const parts = ctx.list("Part", (p) => p.assetId === wo.assetId && /bearing/i.test(p.name) && !/housing/i.test(p.name));
      for (const p of parts) {
        if ((p.stock || 0) > 0) ctx.act("reserve_parts", { partIds: [p.id], workOrderId: wo.id, assetId: wo.assetId });
        else ctx.act("raise_purchase_requisition", { itemId: p.id, qty: 1, reason: `No stock for ${wo.id}`, assetId: wo.assetId });
      }
      return;
    }
    for (const c of ctx.list("Chemical", (x) => x.levelPct < x.reorderPct)) {
      ctx.act("raise_purchase_requisition", { itemId: c.id, qty: 1, reason: `${c.name} at ${c.levelPct}% (reorder at ${c.reorderPct}%)` });
    }
  },

  Scheduler(ctx) {
    const wo = ctx.get(ctx.scope.workOrderId);
    if (!wo) return ctx.think("Work order not found.");
    const asset = ctx.get(wo.assetId);
    const need = F.jobCompetence(asset, wo);
    if (!need) return ctx.think("This job asks for no trade; the lab rosters it.");
    const trade = need.type.slice("trade:".length);
    const comps = ctx.list("Competency");
    const load = (pid) => ctx.list("WorkOrder", (w) => w.assigneeId === pid && !["closed", "cancelled"].includes(w.state)).length;
    // the gate's own checks (G2 review round 3): the trade and the zone's hazard competence, and a work order their view
    // holds or an assignment may grant them sight of, so no proposal is one the gate refuses
    const zone = ctx.get(asset.zoneId), sight = (p) => F.grantable(p, wo) ? { ok: true, reasons: [] } : { ok: false, reasons: [`can't see ${wo.id}`] };
    const candidates = ctx.list("Person", (p) => p.trade === trade && p.role !== "contractor")
      .map((p) => { const q = ctx.fn("qualifies", p, comps, { asset, zone, wo }, ctx.today); return { p, chk: q.ok ? sight(p) : q, load: load(p.id) }; });
    for (const c of candidates) if (!c.chk.ok) ctx.think(`${c.p.id} excluded: ${c.chk.reasons.join("; ")}.`);
    const ok = candidates.filter((c) => c.chk.ok).sort((a, b) => a.load - b.load);
    if (!ok.length) return ctx.think(`No competent ${trade} available.`);
    const best = ok[0];
    const window = `${ctx.today} day shift (standby unit carries the load)`;
    ctx.think(`Chose ${best.p.id} (${trade}, ${best.load} open jobs).`);
    ctx.act("schedule_work", { workOrderId: wo.id, assigneeId: best.p.id, window, assetId: wo.assetId }, { evidence: [`competence ok for ${best.p.id}`] });
  },

  "Technician Copilot"(ctx) {
    const ins = assetInsight(ctx, ctx.scope.assetId, ctx.scope.partId);
    if (!ins) return ctx.think("Asset not visible or not found.");
    ctx.think(`${ins.alerts.length} active alerts, ${ins.findings.length} verified findings, permit ${ins.permit ? ins.permit.id : "none"}.`);
    ctx.output({ kind: "insight", assetId: ins.asset.id, partId: ins.part && ins.part.id, alerts: ins.alerts.map((a) => a.id), findings: ins.findings.map((f) => f.id), permit: ins.permit && ins.permit.id });
  },

  Debrief(ctx) {
    const wo = ctx.get(ctx.scope.workOrderId);
    if (!wo) return ctx.think("Work order not found.");
    const asset = ctx.get(wo.assetId);
    // at the work order's level, for the job's people, so the person who did it answers whoever closed it (review 1, I2)
    const level = ctx.levelOf(wo.id), audience = [...new Set([wo.assigneeId, ctx.who].filter(Boolean))];
    const manual = ctx.list("Document", (d) => d.kind === "manual" && d.template === asset.template && clearanceRank(ctx.levelOf(d.id)) <= clearanceRank(level))[0];
    const qs = ["What did you find, and on which part?", "What was the root cause, in your judgement?"];
    if (manual && manual.faultTree) qs.push(`Which of these did you rule out: ${Object.values(manual.faultTree)[0].join("; ")}?`);
    qs.push("Should the procedure change? If so, which step?");
    ctx.act("draft_document", { kind: "debrief", title: `Debrief ${wo.id}`, body: qs.join("\n"), aboutId: wo.id, assetId: asset.id, minClearance: level, audience });
  },

  "Shift Cover"(ctx) {
    const shifts = ctx.list("Shift").sort((a, b) => a.start.localeCompare(b.start));
    const next = shifts.find((s) => s.start >= ctx.now) || shifts[shifts.length - 1];
    const crew = ctx.list("Person", (p) => p.shift === next.crew && ["process_controller", "shift_supervisor"].includes(p.role));
    const comps = ctx.list("Competency", (c) => c.competency === "reg3630:process-controller");
    // a competence covers the shift only if it holds to the day the shift ends: one lapsing mid-shift is no cover (fix wave 3, V5)
    const end = String(next.end || next.start).slice(0, 10);
    const valid = (p) => comps.filter((c) => c.personId === p.id && c.validTo >= ctx.today && c.validTo >= end).map((c) => c.regClass || 0);
    const best = Math.max(0, ...crew.flatMap(valid));
    const lines = [`Shift ${next.id} crew ${next.crew}: highest valid process-controller class ${best}; works minimum ${next.minClass}.`];
    // the crew's own Reg. 3630 competences: lapsing within 30 days, or already lapsed (fix wave 1, T4)
    for (const c of comps.filter((c) => crew.some((p) => p.id === c.personId)).sort((a, b) => a.validTo.localeCompare(b.validTo))) {
      const renewed = comps.some((x) => x.personId === c.personId && x.validTo >= ctx.today && (x.regClass || 0) >= (c.regClass || 0));
      if (c.validTo < ctx.today && !renewed) lines.push(`${c.competency} class ${c.regClass || 0} for ${c.personId} lapsed on ${c.validTo}.`);
      else if (c.validTo >= ctx.today && c.validTo <= addDays(ctx.today, 30)) lines.push(`${c.competency} class ${c.regClass || 0} for ${c.personId} lapses on ${c.validTo}.`);
    }
    const gap = best < next.minClass;
    if (gap) {
      lines.push("GAP: minimum class not covered.");
      const sups = ctx.list("Person", (p) => p.role === "shift_supervisor").map((p) => p.id);
      // the shift's active alert covers the gap: a rerun neither raises a second nor notifies again (fix wave 3, V5)
      const on = ctx.list("Alert", (a) => a.targetId === next.id && a.state === "active")[0];
      if (on) ctx.think(`Shift ${next.id}: alert ${on.id} already active, not re-raised.`);
      else {
        ctx.act("raise_alert", { targetId: next.id, title: `Shift ${next.id} below minimum process-controller class`, severity: "high" });
        ctx.act("notify", { to: sups, message: lines[0], aboutId: next.id });
      }
    }
    // at supervisor level, so the shift supervisors it is for open it (fix wave 1, T1); a rerun withdraws the draft before it
    ctx.act("draft_document", { kind: "cover", title: `Cover check ${next.id}`, body: lines.join("\n"), aboutId: next.id, minClearance: "supervisor", supersede: true, data: { shiftId: next.id, best, min: next.minClass, gap } });
  },

  "Permit Guard"(ctx) {
    const comps = ctx.list("Competency");
    // a presence that starts after plant now is not yet anyone in the zone (fix wave 1, T4)
    for (const pr of ctx.list("Presence", (p) => !p.since || Date.parse(p.since) <= Date.parse(ctx.now))) {
      const zone = ctx.get(pr.zoneId);
      const needed = zone && HAZARD_COMPETENCE[zone.hazard];
      if (!needed) continue;
      const chk = ctx.fn("competenceCheck", { id: pr.personId }, comps, { type: needed, level: 1 }, ctx.today);
      if (chk.ok) continue;
      if (ctx.list("Alert", (a) => a.targetId === pr.id && a.state === "active").length) continue;
      ctx.think(`${pr.personId} in ${zone.id} (${zone.hazard}) without ${needed}: ${chk.reasons.join("; ")}.`);
      ctx.act("raise_alert", { targetId: pr.id, title: `${pr.personId} in ${zone.name} without ${needed}`, severity: "high", evidence: [pr.id] });
      const hosts = ctx.list("Person", (p) => p.role === "shift_supervisor" || p.role === "safety_officer").map((p) => p.id);
      ctx.act("notify", { to: hosts, message: `Escort or remove ${pr.personId} from ${zone.name}.`, aboutId: pr.id });
    }
    // an open permit past its expiry covers no work: flagged once, not again while its alert is active or acknowledged (fix wave 2, U0)
    for (const pt of ctx.list("Permit", (p) => p.state === "open" && ctx.fn("permitExpired", p, ctx.now))) {
      if (ctx.list("Alert", (a) => a.targetId === pt.id && ["active", "acknowledged"].includes(a.state)).length) continue;
      const title = `${pt.id} expired ${pt.expires.slice(0, 10)} and is still open: it covers no work until it is renewed or closed`;
      ctx.think(title);
      ctx.act("raise_alert", { targetId: pt.id, title, severity: "high", evidence: [pt.id] });
    }
    // a running job whose next step takes the isolation needs a complete safety pack (Phase C ruling 6); no person is named
    const sups = ctx.list("Person", (p) => p.role === "shift_supervisor").map((p) => p.id);
    for (const ex of ctx.list("Execution", (e) => e.state === "running")) {
      const wo = ctx.get(ex.workOrderId), asset = ctx.get(ex.assetId), pr = ctx.get(ex.procedureId);
      const todo = (ex.steps || []).find((s) => s.state === "todo"), st = todo && pr && pr.steps.find((s) => s.step === todo.step);
      if (!wo || !asset || ["closed", "cancelled"].includes(wo.state) || !st?.requires?.isolation) continue;
      const pack = safetyPack(ctx, asset, { workOrderId: wo.id, today: ctx.today, now: ctx.now });
      if (!pack.gaps.length || ctx.list("Alert", (a) => a.targetId === wo.id && a.state === "active" && /safety pack/.test(a.title)).length) continue;
      const title = `${pack.tag} ${wo.id}: safety pack incomplete before step ${st.step}: ${pack.gaps.join("; ")}`;
      ctx.think(title);
      ctx.act("raise_alert", { targetId: wo.id, title, severity: "high", evidence: [wo.id] });
      if (sups.length) ctx.act("notify", { to: sups, message: title, aboutId: wo.id });
    }
  },

  "Drop Pack"(ctx) {
    const items = dropPackEvidence(ctx);
    const body = items.map((i) => `${i.status.toUpperCase()} ${i.requirementId}: ${i.detail}`).join("\n");
    ctx.act("draft_document", { kind: "drop-pack", title: "Blue Drop evidence pack", body, data: { items } });
  },

  // the Site Agent's deterministic answer, for its evals and a manual run (an ask goes through src/site-agent.mjs)
  "Site Agent"(ctx) {
    const q = String(ctx.mission || "");
    const projects = projectsAsked(ctx, q);
    if (projects.length) {
      ctx.output({ kind: "answer", ...projectAnswer(ctx, projects) });
      return;
    }
    const tokens = q.match(/[A-Z]{1,4}-?[A-Z0-9]{1,3}\b|F\d\d/g) || [];
    const objs = [...new Set(tokens)].flatMap((t) => ctx.search(t, 3)).filter((o) => o.type === "Asset" || o.type === "Position");
    const lines = objs.map((o) => {
      const a = o.type === "Position" ? ctx.list("Asset", (x) => x.positionId === o.id)[0] : o;
      if (!a) return `${o.tag}: no unit installed.`;
      const vals = ctx.sensorsFor(a.id).map((s) => `${s.name} ${(ctx.latest(s.id) || {}).value} ${s.unit}`).join(", ");
      const alerts = ctx.list("Alert", (x) => x.assetId === a.id && x.state === "active").map((x) => x.title);
      return `${a.positionTag} ${a.name} is ${a.state}. ${vals}.${alerts.length ? ` Active alerts: ${alerts.join("; ")}.` : ""}`;
    });
    ctx.output({ kind: "answer", text: lines.length ? lines.join("\n") : "I could not find an asset or tag in the question.", cites: objs.map((o) => o.id) });
  },

  "Scribe"(ctx) {
    const sc = ctx.scope;
    if (sc.executionId) {
      const e = ctx.get(sc.executionId);
      if (!e) return ctx.think("The job is not visible.");
      const pr = ctx.get(e.procedureId), wo = ctx.get(e.workOrderId), who = ctx.get(e.personId), a = ctx.get(e.assetId);
      // levelled as Work Pack is, from only what that level reads, so the person who did the job opens it (fix wave 2, U0)
      const level = [ctx.levelOf(e.workOrderId), ctx.levelOf(e.assetId)].filter(Boolean).reduce((x, c) => (clearanceRank(c) > clearanceRank(x) ? c : x), "technician");
      const fits = (o) => !!o && clearanceRank(ctx.levelOf(o.id)) <= clearanceRank(level);
      const issues = ctx.list("Issue", (i) => i.workOrderId === e.workOrderId).filter(fits);
      const notes = ctx.list("KnowledgeNote", (n) => n.executionId === e.id).filter(fits), prf = fits(pr) ? pr : null;
      const total = e.steps.reduce((s, x) => s + (x.minutes || 0), 0);
      const body = [
        `Job card: ${wo ? `${wo.id} ${wo.title}` : e.workOrderId} on ${a ? a.positionTag : e.assetId}.`,
        `Done by the ${(who && roleOf(ctx, who.id)) || "person"} (${e.personId}) to ${prf ? prf.title : e.procedureId} v${e.procedureVersion}, ${e.startedAt} to ${e.finishedAt || "open"}, ${total} min.`,
        ...e.steps.map((s) => {
          const st = (prf ? prf.steps : []).find((x) => x.step === s.step) || {};
          const r = st.requires && st.requires.reading;
          return `Step ${s.step}.${st.text ? ` ${st.text}:` : ""} ${s.state}${s.minutes != null ? `, ${s.minutes} min` : ""}${s.value != null && r ? `, ${r.measure} ${s.value} ${r.unit}${s.inBand === false ? " (out of band)" : ""}` : ""}`;
        }),
        ...(issues.length ? [`Issues: ${issues.map((i) => `${i.id} ${i.title} (${i.state})`).join("; ")}`] : []),
        ...(notes.length ? [`Field notes: ${notes.map((n) => `${n.id} ${n.text}`).join(" | ")}`] : [])
      ].join("\n");
      const d = ctx.act("draft_document", { kind: "job-card", title: `Job card ${e.workOrderId}`, body, aboutId: e.workOrderId, assetId: e.assetId, minClearance: level, audience: e.audience, data: { onBehalfOf: e.personId, executionId: e.id } });
      if (d.status !== "done") return;
      const draftId = d.objects[0];
      const ch = ctx.list("Channel", (c) => c.personId === e.personId)[0];
      if (who && who.autoSubmit) {
        const s = ctx.act("submit_document", { documentId: draftId, onBehalfOf: e.personId });
        if (ch) ctx.act("send_message", { channelId: ch.id, text: s.status === "done" ? `Job card ${draftId} for ${e.workOrderId} submitted under your name (you turned on agent submission).` : `Job card ${draftId} is ready but was not submitted: ${s.reason}` });
      } else if (ch) {
        ctx.act("send_message", { channelId: ch.id, text: `Job card ${draftId} for ${e.workOrderId} is ready: ${e.steps.filter((s) => s.state === "done").length} steps, ${total} min${issues.length ? `, ${issues.length} issue(s)` : ""}. Submit as is? (yes/no)`, awaiting: { kind: "submit", draftId } });
      }
      return;
    }
    if (sc.issueId) {
      const i = ctx.get(sc.issueId);
      if (!i) return ctx.think("The issue is not visible.");
      const body = [`Issue ${i.id}: ${i.title}.`, `Raised ${i.at} by ${i.raisedBy}; now ${i.state}.`, i.assetId ? `Asset: ${(ctx.get(i.assetId) || {}).positionTag || i.assetId}.` : null,
        i.procedureId ? `Procedure ${i.procedureId}, step ${i.step}.` : null, (i.evidence || []).length ? `Evidence: ${i.evidence.join(", ")}.` : null].filter(Boolean).join("\n");
      ctx.act("draft_document", { kind: "issue-closeout", title: `Close-out ${i.id}`, body, aboutId: i.id, assetId: i.assetId });
      return;
    }
    if (sc.projectId) {
      const p = ctx.get(sc.projectId);
      if (!p) return ctx.think("The project is not visible.");
      const claims = ctx.list("ProgressClaim", (c) => c.projectId === p.id);
      const st = ctx.fn("projectStatus", p, claims, ctx.list("Issue"), ctx.now);
      const body = [statusText(p, st), ...p.milestones.map((m) => `${m.id} ${m.title} (due ${m.due}): ${m.confirmedAt ? `confirmed ${m.confirmedAt.slice(0, 10)}` : m.claimedAt ? `claimed ${m.claimedAt.slice(0, 10)}, not confirmed` : "open"}`),
        ...claims.slice(-5).map((c) => `Claim ${c.id} (${c.at.slice(0, 10)}): ${c.text}`)].join("\n");
      const d = ctx.act("draft_document", { kind: "weekly-report", title: `Weekly report ${p.id} ${ctx.today}`, body, aboutId: p.id, assetId: p.assetId });
      if (d.status !== "done") return;
      if (p.autoSubmit) ctx.act("submit_document", { documentId: d.objects[0], onBehalfOf: p.id });
      else ctx.act("notify", { to: [p.ownerId], message: `Weekly report ${d.objects[0]} for ${p.title} is ready for you to check and submit.`, aboutId: d.objects[0] });
    }
  },

  "Project Watch"(ctx) {
    const chain = [];
    const managers = ctx.list("Person", (p) => p.clearance === "manager").map((p) => p.id);
    const now = new Date(ctx.now);
    for (const p of ctx.list("Project")) {
      const st = ctx.fn("projectStatus", p, ctx.list("ProgressClaim"), ctx.list("Issue"), ctx.now);
      if (st.quiet && !ctx.list("Notification", (n) => n.aboutId === p.id && /quiet/.test(n.message) && n.at.slice(0, 10) === ctx.today).length) {
        ctx.act("notify", { to: [...new Set([p.ownerId, ...managers])], message: `${p.title} has been quiet for ${st.daysSinceReport} days: no contractor report since ${st.lastReportAt.slice(0, 10)}.`, aboutId: p.id });
      }
      const posted = ctx.list("Message", (m) => m.channelId === p.channelId && m.direction === "out" && m.sentBy === "Project Watch" && weekOf(m.at) === weekOf(ctx.now)).length;
      if (p.channelId && now.getUTCDay() === 5 && now.getUTCHours() >= 15 && !posted) {
        ctx.act("send_message", { channelId: p.channelId, text: `Weekly status. ${statusText(p, st)}` });
        chain.push({ agent: "Scribe", scope: { projectId: p.id } });
      }
    }
    return chain;
  },

  "Procedure Steward"(ctx) {
    const engineers = ctx.list("Person", (p) => p.role === "reliability_engineer").map((p) => p.id);
    const all = { executions: ctx.list("Execution"), procedures: ctx.list("Procedure"), issues: ctx.list("Issue"), notes: ctx.list("KnowledgeNote") };
    for (const pr of all.procedures.filter((p) => p.state === "released")) {
      const perf = ctx.fn("performanceFor", { procedureId: pr.id }, all.executions, all.procedures, all.issues, all.notes);
      const long = (s) => s.ratio != null && s.ratio >= 1.5, talked = (s) => s.notes + s.issues >= 3;
      const flagged = perf.steps.filter((s) => long(s) || talked(s));
      const overdue = F.isStale(pr, ctx.now), due = all.notes.filter((n) => n.procedureId === pr.id && verifiedLive(n) && F.isStale(n, ctx.now)); // Phase E ruling 10
      if ((!flagged.length && !overdue && !due.length) || ctx.list("Notification", (n) => n.aboutId === pr.id && weekOf(n.at) === weekOf(ctx.now)).length) continue;
      const lines = [...(overdue ? [`past its review date (${pr.stale_after.slice(0, 10)})`] : []), ...flagged.map((s) => `step ${s.step} (${s.text}): ${[long(s) ? `median ${s.median} min against ${s.expected} expected (${s.ratio}x)` : null, talked(s) ? `${s.notes} field note(s) and ${s.issues} issue(s)` : null].filter(Boolean).join("; ")}`),
        ...(due.length ? [`${due.length} verified note(s) past their review date (${due.map((n) => n.id).join(", ")}): verify them again in the Knowledge Hub`] : [])];
      ctx.act("notify", { to: engineers, message: `${pr.title} v${pr.version} may need revising: ${lines.join(" · ")}.`, aboutId: pr.id });
    }
    // a verified family or site note on a released step is put to each SOP author as that step's change; the author's
    // own propose_procedure_version is the decision, never the agent's (Phase E ruling 9)
    // NOVATEK's forward-deployed engineer holds c-author to propose agent versions, but is not a plant SOP author
    const authors = [...new Set(ctx.list("Competency", (c) => c.competency === "c-author" && c.validTo >= ctx.today).map((c) => c.personId))].filter((id) => ctx.get(id)?.orgId !== "ORG-NOVATEK");
    for (const pr of all.procedures.filter((p) => p.state === "released")) {
      for (const n of all.notes.filter((x) => x.procedureId === pr.id && verifiedLive(x) && x.step != null && ["family", "site"].includes(x.scope) && pr.steps.some((s) => s.step === x.step))) {
        if (all.procedures.some((p) => String(p.reason || "").includes(n.id))) continue; // already proposed
        // a note above the level the procedure is read at never goes into it, nor to an author below it (review 1, C1)
        const level = clearanceRank(ctx.levelOf(n.id));
        if (level > clearanceRank(ctx.levelOf(pr.id))) continue;
        const next = Math.max(...all.procedures.filter((x) => x.template === pr.template).map((x) => x.version)) + 1;
        const steps = pr.steps.map((s) => ({ text: s.step === n.step ? stepWithNote(s.text, n.text) : s.text, intrusive: s.intrusive, hazard: s.hazard, expectedMinutes: s.expectedMinutes, requires: s.requires }));
        for (const personId of authors.filter((pid) => clearanceRank(ctx.get(pid)?.clearance) >= level && !ctx.list("Suggestion", (x) => x.signal === "verified-note" && x.key === n.id && x.personId === pid).length)) {
          ctx.act("record_suggestion", { personId, signal: "verified-note", key: n.id, title: `Verified note ${n.id} changes step ${n.step} of ${pr.title}: review it and propose v${next}`, evidence: [n.id, pr.id], basis: n.text,
            proposal: { procedureId: pr.id, steps, reason: `Verified field note ${n.id}: ${n.text}` } });
        }
      }
    }
  },
  // Repeated overrides of an agent's proposals become one reviewed change for each c-author holder (the NOVATEK forward-deployed
  // engineer included: adapting agents is the role). It only suggests; a person's propose_agent_release is the decision.
  "Agent Steward"(ctx) {
    const norm = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const un = unnamer(ctx); // operators' free text may name a person; evidence names roles only
    const said = (c) => un(String(c.reason || REASON_LABELS[c.reasonCode] || c.reasonCode || "no reason given").trim());
    const holders = [...new Set(ctx.list("Competency", (c) => c.competency === "c-author" && c.validTo >= ctx.today).map((c) => c.personId))];
    for (const agent of Object.keys(SETTINGS)) {
      const rel = releasedFor(ctx, agent), key = `${agent}|${rel?.id ?? "default"}`;
      const all = casesFor(ctx, agent, { sinceReleaseId: rel?.id }).cases;
      const holds = all.filter((c) => c.expect === "hold" && c.at && Date.parse(ctx.now) - Date.parse(c.at) <= 14 * 86400000);
      const groups = new Map();
      for (const c of holds) { const g = c.reasonCode || norm(c.reason); if (g) groups.set(g, [...(groups.get(g) || []), c]); }
      const top = [...groups.values()].sort((a, b) => b.length - a.length)[0] || [];
      if (top.length < 3 && holds.length < 5) continue;
      const current = Object.fromEntries(Object.keys(SETTINGS[agent]).map((n) => [n, paramOf(ctx, agent, n)]));
      const found = searchSettings(all, agent, current);
      if (found && !Object.keys(found.change).length) continue; // today's setting already gets every case right
      if (!found) {
        if (!ctx.list("Notification", (n) => n.aboutId === (rel?.id ?? agent) && /needs a person/.test(n.message) && weekOf(n.at) === weekOf(ctx.now)).length) {
          ctx.act("notify", { to: holders, message: `${agent}: ${holds.length} proposals were held in the last 14 days and no setting satisfies every past decision. The pattern needs a person: a skill or connector change, not a setting.`, aboutId: rel?.id ?? agent });
        }
        continue;
      }
      const v = found.params.backwashMinRisk, topSaid = said(top.find((c) => c.reason) || top[0] || holds[0]).replace(/[.!?\s]+$/, "");
      const skill = skillFor(agent, rel?.skill ?? V1_SKILL[agent], found.params, topSaid);
      // every replayed decision is accounted for: the recent holds one by one, the rest in one line (fix wave 3, V4, D-1)
      const rest = all.length - holds.length;
      const basis = [...holds.map((c) => `${roleLabel(c.role || "operator")}, ${c.at.slice(0, 10)}, ${said(c)}: risk ${c.snapshot.risk} would hold at ${v}`),
        ...(rest ? [`And ${rest} other past decision${rest === 1 ? "" : "s"} (approved, or held more than 14 days ago) that ${v} still gets right`] : [])].join("\n");
      // no replay count in the words: the draft's own replay, run when it is proposed, is the count (fix wave 2, U2)
      const reason = `${holds.length} held proposals in 14 days; ${v} would have held them and keeps every past decision right.`;
      // one suggestion per release for each holder; one a later decision broke (STALE_SUGGESTION) makes way for a fresh one
      for (const personId of holders.filter((pid) => !ctx.list("Suggestion", (x) => x.signal === "agent-pattern" && x.key === key && x.personId === pid && x.dismissReason !== STALE_SUGGESTION).length)) {
        ctx.act("record_suggestion", { personId, signal: "agent-pattern", key, title: `${agent}: operators keep holding its backwash proposals; review a change to ${v}`, evidence: all.map((c) => c.id), basis,
          proposal: { action: "propose_agent_release", params: { agent, params: found.params, skill, reason } } });
      }
    }
  },
  // Region design §5.4: each scene in the telemetry window, once it is processed (3 h after acquisition). A detection is
  // suggested, never confirmed here; a person confirms it with a raw-water sample.
  "Geo Watch"(ctx) {
    const scenes = ctx.list("Scene").sort((a, b) => a.acquiredAt.localeCompare(b.acquiredAt));
    const due = scenes.filter((s) => s.inWindow && Date.parse(s.acquiredAt) + 3 * 3600000 <= Date.parse(ctx.now));
    const supervisors = ctx.list("Person", (p) => p.role === "shift_supervisor").map((p) => p.id);
    const LABEL = { plume: "Turbid plume", bloom: "Possible algal bloom", extent_change: "Water extent change" };
    for (const s of due) {
      for (const aoi of Object.keys(s.stats)) {
        if (!s.usable[aoi]) { ctx.think(`${s.id} ${aoi}: ${s.cloudPct}% cloud, not usable; no reading of clear water`); continue; }
        const found = [];
        if (s.mission === "S2") for (const [index, kind] of [["ndti", "plume"], ["ndci", "bloom"]]) {
          const b = baseline(scenes, aoi, index, s.acquiredAt);
          if (b && b.std && (s.stats[aoi][index].mean - b.mean) / b.std >= 2) found.push({ kind, index, z: (s.stats[aoi][index].mean - b.mean) / b.std });
        }
        if (s.mission === "S1" && s.stats[aoi].waterAreaKm2) {
          const prior = scenes.filter((x) => x.mission === "S1" && x.acquiredAt < s.acquiredAt && Date.parse(x.acquiredAt) >= Date.parse(s.acquiredAt) - 90 * 86400000 && x.stats[aoi] && x.stats[aoi].waterAreaKm2).map((x) => x.stats[aoi].waterAreaKm2);
          const m = prior.reduce((a, b) => a + b, 0) / (prior.length || 1), ch = prior.length >= 3 ? (s.stats[aoi].waterAreaKm2 - m) / m : 0;
          if (Math.abs(ch) >= 0.05) found.push({ kind: "extent_change", index: "waterAreaKm2", z: Math.round(ch * 1000) / 10 });
        }
        for (const f of found) {
          if (ctx.list("GeoDetection", (d) => d.sceneId === s.id && d.aoiId === aoi && d.kind === f.kind).length) continue;
          if (ctx.list("Proposal", (p) => p.action === "record_detection" && p.state === "open" && p.params.sceneId === s.id && p.params.aoiId === aoi && p.params.kind === f.kind).length) continue;
          const z = Math.round(f.z * 10) / 10, confidence = Math.round(Math.min(0.95, f.kind === "extent_change" ? 0.6 : 0.5 + 0.15 * (f.z - 2)) * (s.cloudPct > 30 ? 0.9 : 1) * 100) / 100;
          const d = ctx.act("record_detection", { sceneId: s.id, aoiId: aoi, kind: f.kind, index: f.index, z, confidence, cloudPct: s.cloudPct });
          if (d.status !== "done") continue;
          const id = d.objects[0], where = (ctx.get(aoi) || {}).name || aoi, evidence = [s.id, aoi];
          ctx.think(`${s.id} ${where}: ${f.index} ${f.kind === "extent_change" ? `${z}% change` : `z ${z}`} against the 90-day baseline; cloud ${s.cloudPct ?? "n/a"}%`);
          ctx.act("raise_alert", { targetId: id, title: `${LABEL[f.kind]} in the ${where.toLowerCase()} (${f.index.toUpperCase()} ${f.kind === "extent_change" ? `${z}%` : `z ${z}`}; index, not calibrated; suggested)`, severity: "medium", evidence });
          if (f.kind === "plume") ctx.act("propose_dose_change", { chemicalId: "CHEM-COAG", change: "Raise the coagulant dose ahead of turbid raw water reaching the intake", reason: `Suggested plume ${id}`, detectionId: id }, { evidence });
          ctx.act("start_sampling_round", { detectionId: id }, { evidence });
          ctx.act("notify", { to: supervisors, message: `${LABEL[f.kind]} suggested in the ${where.toLowerCase()} on ${s.id}. A raw-water sampling round is waiting for approval.`, aboutId: id });
        }
      }
    }
  },

  "Plant Dream"(ctx) { dream(ctx); },

  "Root Cause"(ctx) {
    const targetId = ctx.scope.alertId || ctx.scope.targetId, t = targetId && ctx.get(targetId);
    if (!t) return ctx.think("Nothing in scope to explain.");
    const r = rootCause(ctx, { targetId, at: ctx.scope.at });
    ctx.think(`${r.verdict}: ${r.causes.map((c) => `${c.label} (${c.kind})`).join(", ") || r.why}.`);
    // levelled by what it cites, as Work Pack is, so the engineers it is for read it (fix wave 3, V1); never below any cite
    const cited = [targetId, r.symptom?.id, r.symptom?.sensorId, ...r.causes.flatMap((c) => [c.id, ...(c.evidence || []).map((e) => e.id)]), ...r.rejected.flatMap((x) => [x.id, ...(x.peers || [])])];
    const level = cited.map((id) => id && ctx.levelOf(id)).filter(Boolean).reduce((a, c) => (clearanceRank(c) > clearanceRank(a) ? c : a), "technician");
    ctx.act("draft_document", { kind: "rca", title: `Root cause: ${t.title || t.name || targetId}`, body: rcaSummary(r), aboutId: targetId, assetId: r.symptom ? r.symptom.id : null, minClearance: level, data: r });
  },

  "Tag Matcher"(ctx) {
    const unmatched = [];
    for (const s of ctx.list("Sensor", (x) => x.assetId)) {
      const a = ctx.get(s.assetId), pos = a && ctx.get(a.positionId);
      if (!pos || !s.historianTag.startsWith(pos.kks)) unmatched.push(s.id);
    }
    ctx.act("draft_document", { kind: "tag-match", title: "Historian tag match report", body: `${unmatched.length} unmatched historian tags.${unmatched.length ? " " + unmatched.join(", ") : ""}`, data: { unmatched } });
  }
};

const addDays = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

export function dropPackEvidence(ctx) {
  const items = [];
  const samples = ctx.list("Sample", (s) => s.point === "Final water"); // raw-water samples (Geo Watch) are not compliance results
  const bad = samples.filter((s) => !s.compliant);
  const pct = samples.length ? Math.round(((samples.length - bad.length) / samples.length) * 1000) / 10 : 0;
  items.push({ requirementId: "REQ-BD-QUAL", status: pct >= 97 ? "met" : "gap", detail: `${pct}% of ${samples.length} final-water results within SANS 241 limits.`, refs: bad.map((s) => s.id) });
  const noResponse = bad.filter((s) => !s.response);
  items.push({ requirementId: "REQ-BD-INC", status: noResponse.length ? "gap" : "met", detail: noResponse.length ? `${noResponse.length} non-compliance(s) without a documented response.` : "Every non-compliance has a response.", refs: noResponse.map((s) => s.id) });
  const analysers = ctx.list("Sensor", F.isAnalyser);
  const certs = ctx.list("Document", (d) => d.kind === "certificate");
  const missing = analysers.filter((s) => !certs.some((c) => c.sensorId === s.id && c.validTo >= ctx.today));
  items.push({ requirementId: "REQ-BD-CAL", status: missing.length ? "gap" : "met", detail: missing.length ? `No current calibration certificate for: ${missing.map((s) => s.name).join(", ")}.` : "All analysers calibrated.", refs: missing.map((s) => s.id) });
  const shifts = ctx.list("Shift");
  const comps = ctx.list("Competency", (c) => c.competency === "reg3630:process-controller" && c.validTo >= ctx.today);
  const uncovered = shifts.filter((sh) => {
    const crew = ctx.list("Person", (p) => p.shift === sh.crew);
    return Math.max(0, ...comps.filter((c) => crew.some((p) => p.id === c.personId)).map((c) => c.regClass)) < sh.minClass;
  });
  items.push({ requirementId: "REQ-BD-PROC", status: uncovered.length ? "gap" : "met", detail: uncovered.length ? `Shifts below minimum class: ${uncovered.map((s) => s.id).join(", ")}.` : `All ${shifts.length} shifts covered at the minimum class.`, refs: uncovered.map((s) => s.id) });
  const pms = ctx.list("WorkOrder", (w) => w.kind === "PM");
  const done = pms.filter((w) => w.state === "closed");
  items.push({ requirementId: "REQ-BD-AM", status: pms.length && done.length / pms.length >= 0.9 ? "met" : "gap", detail: `${done.length} of ${pms.length} planned maintenance orders closed.`, refs: [] });
  return items;
}

// The read functions of each connector an agent may be given (never its writes: those go through typed actions).
const READS = { "m365.mail": ["list"], "m365.files": ["list", "moves"], "m365.teams": ["messages"], "google.mail": ["list"], "google.drive": ["list"], "google.sheets": ["values"],
  erp: ["suppliers", "purchaseOrders", "goodsReceipts", "invoices", "stockItems"], cmms: ["workHistory", "asFound", "documents"] };

// The run as an A2A task (floor story design §7): its state from its status, and its outputs as artifacts.
const runState = (r) => r.status === "failed" ? "FAILED" : r.status === "skipped" || (r.refusals.length && !r.outputs.length) ? "REJECTED" : r.status === "completed" ? "COMPLETED" : "WORKING";
// shortcut: an output without its own cites cites the run's first 20 sources; widen when a reader needs the full trace (it is on the run)
const artifactsOf = (r) => r.outputs.map((o) => ({ data: { action: o.action ?? o.kind ?? null, status: o.status ?? null, ref: o.ref ?? null }, text: o.text ?? (o.action ? `${o.action.replace(/_/g, " ")}: ${o.status}` : null),
  metadata: { cites: o.cites ?? [...new Set(r.sources.map((s) => s.id))].slice(0, 20) } }));

// state: what state() returned before a restart (src/state.mjs); the runs themselves come back from the ontology.
// index: the semantic index (src/kg/index.mjs), for similarity between two objects the run sees; null uses none
export function createRuntime({ ont, tel, actions, audit, connectors = null, state = null, index = null }) {
  const specs = new Map(AGENT_SPECS.map((s) => [s.name, structuredClone(s)]));
  const logic = new Map(Object.entries(LOGIC));
  const runs = state ? ont.list("AgentRun").sort((a, b) => (a.id < b.id ? -1 : 1)) : [];
  let n = state ? state.n : 0;
  if (state) for (const [name, a] of Object.entries(state.autonomy)) if (specs.has(name)) Object.assign(specs.get(name).autonomy, a);

  function makeCtx(spec, run, opts) {
    const view = ont.view(opts.actingUser);
    const seen = new Set();
    // every read records its source and the source's own time (agents design §4.3)
    const source = (id, sourceAt) => { if (run.sources.length < 500) run.sources.push({ id, sourceAt: sourceAt || null }); };
    const read = (o) => { if (o && !seen.has(o.id)) { seen.add(o.id); if (run.read.length < 500) run.read.push(o.id); source(o.id, o.type === "Sensor" ? (tel.latest(o.id) || {}).at : objectTime(o)); } return o; };
    const call = (tool, args, result) => { run.calls.push({ tool, args, result }); return result; };
    const now = tel.now(), statement = specFor(ont, spec.name) || {};
    const ctxApi = {
      spec, statement, params: statement.params || {}, param: (name) => paramOf(ont, spec.name, name), now, who: opts.actingUser.id, clearance: opts.actingUser.clearance,
      // the Recommender's signals, only ever for the person the run is for (agents design §9)
      signals: () => signalsFor(ont, connectors, opts.actingUser.id, now), today: now.slice(0, 10), mission: opts.mission || null, scope: opts.scope || {},
      get: (id) => read(view.get(id)),
      list: (type, pred) => view.list(type, pred).map(read),
      search: (q, k) => view.search(q, k).map(read),
      links: (id, o) => view.links(id, o),
      similarity: (a, b) => (index && view.get(a) && view.get(b) ? index.similarity(a, b) : null),
      // past jobs on an asset as person-free summaries: the one read of other people's Executions (plan Phase B, ruling 3)
      pastJobs: (assetId) => pastJobs(ont, view, assetId),
      // the least clearance that reads an object the run sees; a procedure's is the level it is read at (review 1, C1)
      levelOf: (id) => { const o = view.get(id); return !o ? null : o.type === "Procedure" ? procedureLevel(ont, o) : neededLevel(ont, id); },
      neighbors: (id, rel) => view.neighbors(id, rel).filter(Boolean).map(read),
      sensorsFor: (id) => tel.sensorsFor(id).filter((s) => view.get(s.id)).map(read),
      // telemetry is read like any object, so the run's read trail holds the series it judged (fix wave 3, V1)
      latest: (id) => (read(view.get(id)) ? tel.latest(id) : null),
      history: (id, k) => (read(view.get(id)) ? tel.history(id, k) : []),
      fn: (name, ...args) => {
        if (!F[name]) throw new Error(`unknown function ${name}`);
        // the trace names its inputs; a series is logged as its length, not its 4,320 points (they are in the historian)
        const brief = (a) => (a && a.id ? a.id : Array.isArray(a) ? `[${a.length}]` : a);
        const one = args[0], plain = args.length === 1 && one && typeof one === "object" && !one.id && !Array.isArray(one);
        return call(`fn:${name}`, plain ? Object.fromEntries(Object.entries(one).map(([k, v]) => [k, brief(v)])) : args.length === 1 ? args[0] : args.map(brief), F[name](...args));
      },
      act: (action, params, meta = {}) => {
        const no = (reason) => { run.refusals.push({ action, reason }); return call(action, params, { status: "refused", reason }); };
        if (!spec.tools.includes(action)) return no(`${action} not in manifest`);
        // the action service applies the decision statement's mode and switches (agents design §4.2, §4.6)
        const autonomy = spec.autonomy[action] || "propose";
        const r = actions.invoke({ action, params, actor: { kind: "agent", id: spec.name, clearance: opts.actingUser.clearance, onBehalfOf: opts.actingUser.id }, autonomy, runId: run.id, releaseId: run.releaseId, ...meta, preview: !!opts.preview }); // the AgentRun is saved only after the run ends, so its release rides along
        if (r.hits) run.constraintHits.push(...r.hits);
        if (r.status === "refused") run.refusals.push({ action, reason: r.reason });
        else if (r.status === "would") run.outputs.push({ action, status: "would", wouldBe: r.wouldBe, ref: null });
        else run.outputs.push({ action, status: r.status, ref: (r.decision || r.proposal || r.shadow).id });
        return call(action, params, { status: r.status, ref: (r.decision || r.proposal || r.shadow || {}).id || null, objects: r.decision ? r.decision.objects : [], reason: r.reason });
      },
      // a connector, only if the decision statement's evidence contract lists it and IT lets the person behind the run read it
      connector: (kind) => {
        if (!(statement.reads || []).some((x) => x.source === `connector:${kind}`)) throw new Error(`connector ${kind} is not in its evidence contract`);
        const ok = catalogueAllows(ont, { kind, op: "read", role: (ont.get(opts.actingUser.id) || {}).role || opts.actingUser.role });
        if (!ok.ok) throw new Error(ok.reason);
        const [app, store] = kind.split("."), c0 = connectors && (store ? connectors[app][store] : connectors[app]);
        const c = typeof c0 === "function" ? c0(view) : c0; // the CMMS reads the ontology, so through the run's view
        if (!c || !READS[kind]) throw new Error(`no connector ${kind}`);
        source(`connector:${kind}`, now);
        return Object.fromEntries(READS[kind].map((f) => [f, (...a) => c[f](...a)]));
      },
      // a document on a message in the run's view, or in a folder its evidence contract lets it read
      attachment: (id) => {
        const onChat = view.list("Message", (m) => (m.media || []).includes(id)).length;
        if (!onChat) ctxApi.connector("m365.files");
        const a = connectors && connectors.attachment(id);
        if (a) source(id, null);
        return a;
      },
      think: (t) => run.reasoning.push(t),
      output: (o) => run.outputs.push(o)
    };
    return ctxApi;
  }

  // A studio agent is its statement plus its template's logic, read afresh on every run (agents design §6).
  const studio = (name) => {
    const hs = specFor(ont, name);
    if (hs && hs.template && TEMPLATES[hs.template]) { specs.set(name, manifestFromSpec(hs)); logic.set(name, TEMPLATES[hs.template].run); }
  };

  // a new AgentRun, numbered from the one counter so open() and run() never collide
  function fresh(name, spec, opts, triggeredBy) {
    // the run names its release next to its spec's version, so a v2 run reads as v2 (fix wave 1, T4)
    const rel = releasedFor(ont, name), id = `RUN-${String(++n).padStart(5, "0")}`;
    return {
      id, contextId: opts.contextId || id, ...(opts.preview ? { preview: true } : {}), type: "AgentRun", agent: name, version: spec.version, releaseId: rel?.id ?? null, releaseVersion: rel?.version ?? null, trigger: opts.trigger || { kind: "manual" },
      mission: opts.mission || null, scope: opts.scope || {}, actingUserId: opts.actingUser.id, triggeredBy, startedAt: new Date().toISOString(), plantTime: tel.now(),
      read: [], sources: [], calls: [], reasoning: [], outputs: [], refusals: [], constraintHits: [], status: "running"
    };
  }

  // An async agent (the Site Agent) opens its run, does its work and closes it; the run is stored when it closes, as run() does.
  function open(name, opts = {}) {
    const spec = specs.get(name);
    if (!spec) throw new Error(`unknown agent ${name}`);
    if (!opts.actingUser) throw new Error("actingUser required");
    const r = { ...fresh(name, spec, opts, opts.actingUser.id), state: "WORKING", artifacts: [], minClearance: opts.actingUser.clearance, audience: opts.audience || null };
    // a paused or retired agent does no work, as in run(): the caller sees "skipped" and must not go on
    const hs = specFor(ont, name);
    if (hs && ["paused", "retired"].includes(hs.state)) { r.status = "skipped"; r.reasoning.push(`${name} is ${hs.state}.`); }
    runs.push(r);
    return r;
  }
  function close(r, { status = "completed", outputs = [], answerId = null } = {}) {
    Object.assign(r, { status, outputs, answerId, endedAt: new Date().toISOString() });
    r.state = runState(r);
    r.artifacts = artifactsOf(r);
    ont.upsert(r);
    return r;
  }

  function run(name, opts0 = {}, depth = 0) {
    studio(name);
    const spec = specs.get(name);
    if (!spec) throw new Error(`unknown agent ${name}`);
    if (!opts0.actingUser) throw new Error("actingUser required");
    if (String(opts0.actingUser.id).startsWith("BOARD:") && !opts0.preview) throw new Error("a board principal runs agents in preview only");
    // a studio agent runs as the person who built it, whoever starts it: it can never do more than its builder (agents design §6)
    const hs = specFor(ont, name), builder = hs && hs.builderId && ont.get(hs.builderId);
    // the builder swap would widen a board's clearance to the builder's (floor story §2: a board never widens)
    if (builder && String(opts0.actingUser.id).startsWith("BOARD:")) throw new Error("a board principal cannot run a studio agent");
    const opts = builder ? { ...opts0, actingUser: { id: builder.id, kind: "person", clearance: builder.clearance, role: builder.role } } : opts0;
    const r = fresh(name, spec, opts, opts0.actingUser.id);
    let next = [];
    if (hs && ["paused", "retired"].includes(hs.state)) { r.status = "skipped"; r.reasoning.push(`${name} is ${hs.state}.`); }
    else try {
      const chain = logic.get(name)(makeCtx(spec, r, opts));
      next = Array.isArray(chain) ? chain : []; // only a returned list chains; "return ctx.think(...)" is an early exit
      r.status = "completed";
    } catch (e) {
      r.status = "failed";
      r.error = e.message;
    }
    r.endedAt = new Date().toISOString();
    r.state = runState(r);
    r.artifacts = artifactsOf(r);
    let audience = opts.audience || (builder ? [builder.id, hs.approver].filter((x) => typeof x === "string") : null);
    for (const o of r.read.map((id) => ont.get(id)).filter((x) => x && x.audience)) audience = audience ? audience.filter((x) => o.audience.includes(x)) : [...o.audience];
    ont.upsert({ ...r, minClearance: opts.actingUser.clearance, audience });
    runs.push(r);
    if (opts.preview) return r; // a preview writes nothing but its AgentRun: no breach count, no demotion, no chain
    // the harness: a breach is counted, and a bounded agent that misbehaves drops to assisted (agents design §4.2)
    if (hs && r.constraintHits.length) ont.upsert({ id: hs.id, type: "AgentSpec", breaches: (hs.breaches || 0) + 1 });
    const why = demoteIfNeeded(ont, hs, r);
    if (why) {
      ont.upsert({ id: hs.id, type: "AgentSpec", mode: "assisted" });
      if (audit) audit.append({ actor: "harness", actorKind: "system", action: "demote_agent", outcome: "done", ref: hs.id, reason: why, runId: r.id });
    }
    if (opts.chain !== false && depth < 6) for (const x of next) run(x.agent, { ...opts, scope: x.scope, mission: null, trigger: { kind: "chain", from: r.id } }, depth + 1);
    return r;
  }

  return {
    specs: () => { for (const s of ont.list("AgentSpec", (x) => x.template)) studio(s.name); return [...specs.values()]; },
    spec: (name) => { studio(name); return specs.get(name) || null; },
    register(spec, fn) { specs.set(spec.name, spec); logic.set(spec.name, fn); },
    setAutonomy(name, action, level) {
      const s = specs.get(name);
      if (!s) throw new Error(`unknown agent ${name}`);
      if (!LEVELS.includes(level)) throw new Error(`unknown level ${level}`);
      if (!s.tools.includes(action)) throw new Error(`${action} not in ${name}'s manifest`);
      s.autonomy[action] = level;
      const hs = specFor(ont, name);
      if (hs) ont.upsert({ id: hs.id, type: "AgentSpec", tools: hs.tools.map((t) => (t.action === action ? { ...t, level } : t)) });
      return s;
    },
    run, open, close,
    // Debrief runs once when a work order closes, as the person whose action closed it (Phase E ruling 8); ids are the
    // objects a decision touched
    debriefClosed(ids, actingUser) {
      for (const id of ids) if (ont.get(id)?.type === "WorkOrder" && ont.get(id).state === "closed" && !ont.list("Draft", (d) => d.kind === "debrief" && d.aboutId === id && d.state !== "withdrawn").length) {
        run("Debrief", { actingUser, scope: { workOrderId: id }, chain: false, trigger: { kind: "event", on: "Work order closing" } });
      }
    },
    state: () => ({ n, autonomy: Object.fromEntries([...specs].map(([k, s]) => [k, s.autonomy])) }),
    runs: () => runs,
    getRun: (id) => runs.find((r) => r.id === id) || null
  };
}
