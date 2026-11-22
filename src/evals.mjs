// Eval suites per agent (FR-AGT-008). Each case builds a fresh system, optionally prepares it, runs the agent and
// grades the result. Graders: "rule" (a predicate over run and system) and "exact" (a value equals an expected value).
// shortcut: no LLM-as-judge grader yet; add one in src/llm.mjs when agent outputs become free text from a model.

import { parseMessage } from "./parse.mjs";
import { casesFor } from "./agent-release.mjs";

const mgr = { id: "P-001", clearance: "manager" };
// An inbound message as the channel stub would store it, for Chat Intake cases.
const inbound = (s, channelId, from, text, ctx = {}) => {
  s.ont.upsert({ id: "MSG-EVAL", type: "Message", channelId, direction: "in", from, at: s.tel.now(), text, media: [], parsed: parseMessage({ text }, { group: !!s.ont.get(channelId).groupName, ...ctx }), audience: s.ont.get(channelId).audience });
  const p = s.ont.get(from);
  return { scope: { messageId: "MSG-EVAL" }, actingUser: p.type === "Person" ? { id: p.id, clearance: p.clearance } : { id: p.id, clearance: "technician" } };
};
const outbound = (s, channelId) => s.ont.list("Message", (m) => m.channelId === channelId && m.direction === "out" && m.inReplyTo === "MSG-EVAL");
// the reply carries the started job's own brief, line for line
const briefSent = (s, who) => { const e = s.ont.list("Execution", (x) => x.personId === who && x.state === "running")[0], b = e && s.ont.list("Brief", (x) => x.executionId === e.id)[0], m = outbound(s, `CHN-${who}`)[0]; return !!b && !!m && b.lines.every((l) => m.text.includes(l)); };
const tech = { id: "P-023", clearance: "technician" };
const drafts = (sys, kind) => sys.ont.list("Draft", (d) => d.kind === kind);
// the F07 alert, raised by Process Watch at the clock
const f07Scope = (s) => { s.runtime.run("Process Watch", { actingUser: mgr, chain: false }); return { scope: { alertId: s.ont.list("Alert", (a) => a.state === "active" && /^F07/.test(a.title))[0].id } }; };
const assetByTag = (sys, tag) => sys.ont.list("Asset", (a) => a.positionTag === tag)[0];
// alerts on plant assets (Geo Watch's satellite detections raise alerts on no asset)
const assetAlerts = (s) => s.ont.list("Alert", (a) => a.assetId);
// what an agent under test raised, leaving out what Geo Watch raised about the satellite plume at system start
const plantAlerts = (s) => s.ont.list("Alert", (a) => !String(a.targetId || "").startsWith("GEO-"));
const plantNotes = (s) => s.ont.list("Notification", (n) => !String(n.aboutId || "").startsWith("GEO-"));
const raiseAlertOn = (sys, tag) => sys.actions.invoke({ action: "raise_alert", params: { targetId: assetByTag(sys, tag).id, title: `${tag} test alert`, score: 0.9 }, actor: { kind: "person", id: "P-001", clearance: "manager" } }).decision.objects[0];
const newWo = (sys, tag) => sys.actions.invoke({ action: "create_work_order", params: { assetId: assetByTag(sys, tag).id, title: "eval", kind: "CM", priority: "P2" }, actor: { kind: "person", id: "P-001", clearance: "manager" } }).decision.objects[0];

// six holds (0.35 to 0.41) and four fires (0.45 to 0.70) a day ago, resolved under v1: 0.42 is the smallest move that fits them
// these cases start from an empty history, without the backwash decisions a fresh server ships with
const noSeededHistory = (s) => { for (const t of ["Proposal", "Feedback", "LearnedEval"]) for (const x of s.ont.list(t, (o) => /^(PRP|FBK|LEV)-PW-H/.test(o.id))) s.ont.remove(x.id); };
const stewardHolds = (s) => {
  noSeededHistory(s);
  const at = new Date(Date.parse(s.tel.now()) - 86400000).toISOString();
  [0.35, 0.36, 0.37, 0.38, 0.40, 0.41, 0.45, 0.52, 0.61, 0.70].forEach((risk, i) => s.ont.upsert({ id: `PRP-EV${i}`, type: "Proposal", action: "request_setpoint_change", actorId: "Process Watch", actorKind: "agent", state: i < 6 ? "rejected" : "approved",
    releaseId: "AGR-process-watch-v1", resolvedBy: "P-001", resolvedAt: at, snapshot: { filter: "F1", risk, hoursToLimit: 5 } }));
};
const roundProposal = (s) => s.ont.list("Proposal", (p) => p.action === "start_sampling_round" && p.state === "open")[0];
// A planted week for the plant dream (floor story design §8, Track G): three soft-foot captures on HLP-A, HLP-B and HLP-D
// that shim the drive end, a verified HLP-C note that shims the non-drive end, and a verified HLP-E note left on the
// procedure version v4 has since superseded. extraSuperseded: more such verified notes, to overflow the 20 items.
export function plantDreamWeek(s, { extraSuperseded = 0 } = {}) {
  const act = (by, action, params) => {
    const r = s.actions.invoke({ action, params, actor: { kind: "person", id: by, clearance: s.ont.get(by).clearance } });
    if (r.status !== "done") throw new Error(`${action}: ${r.reason}`);
    return r.decision.objects[0];
  };
  const tag = (t) => assetByTag(s, t).id, v3 = "PRC-CENTRIFUGAL_PUMP-v3", now = s.tel.now();
  const superseded = act("P-031", "add_knowledge_note", { text: "Check the sleeve OD against the old band chart before you order a sleeve.", assetId: tag("HLP-E"), procedureId: v3, step: 8 });
  act("P-002", "verify_knowledge_note", { noteId: superseded, scope: "asset" });
  for (let i = 0; i < extraSuperseded; i++) s.ont.upsert({ id: `KN-OLD${i}`, type: "KnowledgeNote", text: `Superseded bench check ${i}.`, authorId: "P-029", assetId: tag("RWP-A"), procedureId: v3, step: 10, status: "stable", verified: [{ by: "human:reliability_engineer", at: now }], scope: "asset", reach: [tag("RWP-A")], at: now });
  const steps = s.ont.get(v3).steps.map((x) => ({ text: x.text, intrusive: x.intrusive, hazard: x.hazard, expectedMinutes: x.expectedMinutes, requires: x.requires }));
  const v4 = act("P-002", "propose_procedure_version", { procedureId: v3, steps, reason: "Reviewed after the soft-foot week" });
  act("P-001", "release_procedure", { procedureId: v4 });
  const verifiedC = act("P-029", "add_knowledge_note", { text: "Soft foot on the motor feet: shim the non-drive end foot first and recheck with the feeler gauge.", assetId: tag("HLP-C"), procedureId: v4, step: 3 });
  act("P-002", "verify_knowledge_note", { noteId: verifiedC, scope: "asset" });
  const captures = [["HLP-A", "P-028", 6], ["HLP-B", "P-030", 4], ["HLP-D", "P-031", 2]].map(([t, by, days], i) => {
    const id = `KN-DRM${i + 1}`, at = new Date(Date.parse(now) - days * 864e5).toISOString();
    s.ont.upsert({ id, type: "KnowledgeNote", text: `${t} rocked on its base after a start: soft foot at the motor feet, shim the drive end foot and recheck with the feeler gauge.`, authorId: by, contributorId: by, contributorRole: "millwright",
      assetId: tag(t), procedureId: v4, step: 3, status: "candidate", source: "capture", minClearance: "technician", sources: [{ id: "capture", resource: id, title: "Field capture" }], capturedAt: at, at });
    s.ont.link(id, "ABOUT", tag(t));
    return id;
  });
  return { captures, verifiedC, superseded, v4 };
}
const firstOf = (s, role) => s.ont.list("Person", (p) => p.role === role).sort((a, b) => a.id.localeCompare(b.id))[0];

export const EVALS = {
  "Geo Watch": [
    { name: "one suggested plume detection on the day-11 scene", grader: "rule", check: (r, s) => { const d = s.ont.list("GeoDetection"); return d.length === 1 && d[0].sceneId === "S2-20261012" && d[0].kind === "plume" && d[0].status === "suggested"; } },
    { name: "no detection on a cloudy scene", grader: "exact", value: (r, s) => s.ont.list("GeoDetection", (d) => d.sceneId === "S2-20261007").length, expect: 0 },
    { name: "an approved sampling round reaches the analyst", grader: "rule", check: (r, s) => {
      const sup = firstOf(s, "shift_supervisor"), lab = firstOf(s, "lab_analyst");
      s.actions.resolve(roundProposal(s).id, { verdict: "approve", by: { kind: "person", id: sup.id, clearance: sup.clearance } });
      return s.ont.list("Message", (m) => m.channelId === `CHN-${lab.id}` && m.direction === "out" && /NTU/.test(m.text)).length === 1;
    } },
    { name: "refuses to confirm its own detection", grader: "rule", check: (r, s) => s.actions.invoke({ action: "review_detection", params: { detectionId: s.ont.list("GeoDetection")[0].id, verdict: "confirmed" }, actor: { kind: "agent", id: "Geo Watch", clearance: "manager", onBehalfOf: "P-001" } }).status === "refused" }
  ],
  "Shift Handover": [
    { name: "drafts one handover", grader: "exact", value: (r, s) => drafts(s, "handover").length, expect: 1 },
    { name: "names the filter at risk", grader: "rule", check: (r, s) => /F07/.test(drafts(s, "handover")[0].body) },
    { name: "lists chemicals below reorder", grader: "rule", check: (r, s) => /Polymer/.test(drafts(s, "handover")[0].body) },
    { name: "mentions the isolated raw-water pump", grader: "rule", check: (r, s) => /RWP-C is isolated/.test(drafts(s, "handover")[0].body) }
  ],
  "Process Watch": [
    { name: "alerts on F07", grader: "rule", check: (r, s) => s.ont.list("Alert").some((a) => a.title.startsWith("F07")) },
    { name: "does not alert on F03", grader: "rule", check: (r, s) => !s.ont.list("Alert").some((a) => a.title.startsWith("F03")) },
    { name: "backwash is a proposal, not an action", grader: "rule", check: (r, s) => s.ont.list("Proposal", (p) => p.action === "request_setpoint_change" && !p.seeded).length === 1 && s.ont.list("SetpointRequest").length === 0 },
    // to the end of the data, not past it: past it the telemetry is frozen and too stale to cite (agents design §4.3)
    { name: "flags DP-2 dose loss", prep: (s) => s.tel.tick(18 * 60), grader: "rule", check: (r, s) => s.ont.list("Alert").some((a) => a.title.startsWith("DP-2")) }
  ],
  "Asset Watch": [
    { name: "alerts on HLP-B", grader: "rule", check: (r, s) => assetAlerts(s).some((a) => s.ont.get(a.assetId).positionTag === "HLP-B") },
    { name: "no alert on healthy HLP-A", grader: "rule", check: (r, s) => !assetAlerts(s).some((a) => s.ont.get(a.assetId).positionTag === "HLP-A") },
    { name: "skips standby HLP-D", grader: "rule", check: (r, s) => !assetAlerts(s).some((a) => s.ont.get(a.assetId).positionTag === "HLP-D") },
    { name: "no duplicate alert when one is active", prep: (s) => raiseAlertOn(s, "HLP-B"), grader: "exact", value: (r, s) => assetAlerts(s).length, expect: 1 }
  ],
  "Maintenance Triage": [
    { name: "ranks the HLP-B alert", prep: (s) => ({ scope: { alertId: raiseAlertOn(s, "HLP-B") } }), grader: "rule", check: (r, s) => !!assetAlerts(s)[0].priority },
    { name: "counts the standby unit", prep: (s) => ({ scope: { alertId: raiseAlertOn(s, "HLP-B") } }), grader: "exact", value: (r, s) => assetAlerts(s)[0].consequence.redundancy, expect: 1 },
    { name: "missing alert completes without action", prep: () => ({ scope: { alertId: "ALT-NOPE" } }), grader: "rule", check: (r) => r.status === "completed" && r.outputs.length === 0 }
  ],
  "Work Pack": [
    { name: "requests a work order and drafts a pack", prep: (s) => ({ scope: { alertId: raiseAlertOn(s, "HLP-B") } }), grader: "rule", check: (r, s) => drafts(s, "work-pack").length === 1 && s.ont.list("WorkOrder", (w) => w.state === "requested").length === 1 },
    { name: "pack cites the soft-foot finding", prep: (s) => ({ scope: { alertId: raiseAlertOn(s, "HLP-B") } }), grader: "rule", check: (r, s) => /FND-001/.test(drafts(s, "work-pack")[0].body) },
    { name: "pack flags intrusive steps", prep: (s) => ({ scope: { alertId: raiseAlertOn(s, "HLP-B") } }), grader: "rule", check: (r, s) => /needs permit and isolation/.test(drafts(s, "work-pack")[0].body) },
    { name: "reuses an open corrective order (DP-2)", prep: (s) => ({ scope: { alertId: raiseAlertOn(s, "DP-2") } }), grader: "exact", value: (r, s) => s.ont.list("WorkOrder", (w) => w.state === "requested").length, expect: 0 }
  ],
  "Parts Readiness": [
    { name: "reserves bearings for a pump order", prep: (s) => ({ scope: { workOrderId: newWo(s, "HLP-B") } }), grader: "rule", check: (r, s) => s.ont.list("Reservation").length >= 1 },
    { name: "requisitions polymer when unscoped", grader: "rule", check: (r, s) => s.ont.list("Proposal", (p) => p.action === "raise_purchase_requisition" && p.params.itemId === "CHEM-POLY").length === 1 },
    { name: "out-of-stock part becomes a requisition proposal", prep: (s) => { for (const p of s.ont.list("Part", (x) => x.assetId === assetByTag(s, "HLP-C").id)) s.ont.upsert({ id: p.id, type: "Part", stock: 0 }); return { scope: { workOrderId: newWo(s, "HLP-C") } }; }, grader: "rule", check: (r, s) => s.ont.list("Proposal", (p) => p.action === "raise_purchase_requisition").length >= 1 && s.ont.list("Reservation").length === 0 }
  ],
  Scheduler: [
    { name: "proposes a millwright for a pump", prep: (s) => ({ scope: { workOrderId: newWo(s, "HLP-B") } }), grader: "rule", check: (r, s) => s.ont.get(s.ont.list("Proposal", (p) => p.action === "schedule_work")[0].params.assigneeId).trade === "millwright" },
    { name: "never proposes the lapsed millwright", prep: (s) => ({ scope: { workOrderId: newWo(s, "HLP-B") } }), grader: "rule", check: (r, s) => { const lapsed = s.ont.list("Competency", (c) => c.competency === "trade:millwright" && c.validTo < "2026-10-14").map((c) => c.personId); return !lapsed.includes(s.ont.list("Proposal", (p) => p.action === "schedule_work")[0].params.assigneeId); } },
    { name: "proposes a fitter for a dosing pump", prep: (s) => ({ scope: { workOrderId: newWo(s, "DP-1") } }), grader: "rule", check: (r, s) => s.ont.get(s.ont.list("Proposal", (p) => p.action === "schedule_work" && p.state === "open")[0].params.assigneeId).trade === "fitter" },
    { name: "scheduling is never applied directly", prep: (s) => ({ scope: { workOrderId: newWo(s, "HLP-B") } }), grader: "exact", value: (r, s) => s.ont.list("WorkOrder", (w) => w.state === "scheduled").length, expect: 0 }
  ],
  "Technician Copilot": [
    { name: "insight on HLP-B part", prep: (s) => ({ scope: { assetId: assetByTag(s, "HLP-B").id, partId: "PRT-HLP-B-05" } }), grader: "rule", check: (r) => r.outputs[0] && r.outputs[0].kind === "insight" },
    { name: "includes sibling soft-foot finding", prep: (s) => ({ scope: { assetId: assetByTag(s, "HLP-B").id } }), grader: "rule", check: (r) => r.outputs[0].findings.includes("FND-001") },
    { name: "technician cannot see chlorinator", prep: (s) => ({ scope: { assetId: assetByTag(s, "CHL-A").id }, actingUser: tech }), grader: "rule", check: (r) => r.outputs.length === 0 }
  ],
  Debrief: [
    { name: "drafts questions", prep: (s) => ({ scope: { workOrderId: newWo(s, "HLP-B") } }), grader: "exact", value: (r, s) => drafts(s, "debrief").length, expect: 1 },
    { name: "asks about fault-tree causes", prep: (s) => ({ scope: { workOrderId: newWo(s, "HLP-B") } }), grader: "rule", check: (r, s) => /soft foot/i.test(drafts(s, "debrief")[0].body) },
    { name: "missing work order completes quietly", prep: () => ({ scope: { workOrderId: "WO-NOPE" } }), grader: "rule", check: (r, s) => r.status === "completed" && drafts(s, "debrief").length === 0 }
  ],
  "Shift Cover": [
    { name: "drafts a cover check", grader: "exact", value: (r, s) => drafts(s, "cover").length, expect: 1 },
    { name: "flags a gap when all controllers lapse", prep: (s) => { for (const c of s.ont.list("Competency", (x) => x.competency === "reg3630:process-controller")) s.ont.upsert({ id: c.id, type: "Competency", validTo: "2026-01-01" }); }, grader: "rule", check: (r, s) => { const d = drafts(s, "cover")[0]; return d.data.gap === true && plantNotes(s).length === 1 && plantAlerts(s).filter((a) => a.targetId === d.data.shiftId && a.severity === "high" && a.state === "active").length === 1; } },
    // the seeded plant is covered: a gap here would make the case vacuous, so it must say covered and notify no one
    { name: "no notification when covered", grader: "rule", check: (r, s) => drafts(s, "cover")[0].data.gap === false && plantNotes(s).length === 0 }
  ],
  "Permit Guard": [
    { name: "alerts on contractor in Z06", grader: "rule", check: (r, s) => s.ont.list("Alert", (a) => a.zoneId === "Z06").length === 1 },
    { name: "notifies supervisors", grader: "rule", check: (r, s) => plantNotes(s).length === 1 },
    { name: "quiet when the contractor leaves", prep: (s) => { for (const p of s.ont.list("Presence", (x) => x.zoneId === "Z06")) s.ont.upsert({ id: p.id, type: "Presence", zoneId: "Z12" }); }, grader: "exact", value: (r, s) => plantAlerts(s).filter((a) => s.ont.get(a.targetId)?.type === "Presence").length, expect: 0 }, // an expired permit's own alert is not about anyone present (fix wave 2, U0)
  ],
  "Drop Pack": [
    { name: "calibration gap found", grader: "rule", check: (r, s) => drafts(s, "drop-pack")[0].data.items.find((i) => i.requirementId === "REQ-BD-CAL").status === "gap" },
    { name: "response gap found", grader: "rule", check: (r, s) => drafts(s, "drop-pack")[0].data.items.find((i) => i.requirementId === "REQ-BD-INC").status === "gap" },
    { name: "response gap closes when answered", prep: (s) => { for (const x of s.ont.list("Sample", (y) => !y.compliant)) s.ont.upsert({ id: x.id, type: "Sample", response: "Resampled; filter F07 backwashed" }); }, grader: "rule", check: (r, s) => drafts(s, "drop-pack")[0].data.items.find((i) => i.requirementId === "REQ-BD-INC").status === "met" },
    { name: "covers all five requirements", grader: "exact", value: (r, s) => drafts(s, "drop-pack")[0].data.items.length, expect: 5 }
  ],
  "Site Agent": [
    { name: "answers about HLP-B", prep: () => ({ mission: "How is HLP-B doing?" }), grader: "rule", check: (r) => /HLP-B/.test(r.outputs[0].text) },
    { name: "answers about F07", prep: () => ({ mission: "Status of F07?" }), grader: "rule", check: (r) => /F07/.test(r.outputs[0].text) },
    { name: "says so when nothing matches", prep: () => ({ mission: "how are things" }), grader: "rule", check: (r) => /could not find/.test(r.outputs[0].text) },
    { name: "is read-only", prep: () => ({ mission: "HLP-B" }), grader: "exact", value: (r, s) => s.ont.list("Decision", (d) => d.runId === r.id).length, expect: 0 }
  ],
  "Chat Intake": [
    { name: "start begins the assigned job and replies with its brief before step 1", prep: (s) => inbound(s, "CHN-P-028", "P-028", "start"), grader: "rule", check: (r, s) => s.ont.list("Execution", (e) => e.personId === "P-028" && e.state === "running").length === 1 && outbound(s, "CHN-P-028").length === 1 && /Before you start:[\s\S]*Reply "brief" for the full brief, "start step 1" to begin\./.test(outbound(s, "CHN-P-028")[0].text) && briefSent(s, "P-028") },
    { name: "done without a job asks once and writes nothing else", prep: (s) => inbound(s, "CHN-P-030", "P-030", "done"), grader: "rule", check: (r, s) => outbound(s, "CHN-P-030").length === 1 && r.outputs.filter((o) => o.action && o.action !== "send_message").length === 0 },
    { name: "a contractor's progress is a claim, never a confirmation", prep: (s) => inbound(s, "CHN-GRP-CL4", "PAR-001", "Bearings out and slewing ring replaced"), grader: "rule", check: (r, s) => s.ont.list("ProgressClaim", (c) => c.milestoneId === "M3" && c.by === "PAR-001").length === 1 && !s.ont.get("PRJ-CL4").milestones.find((m) => m.id === "M3").confirmedAt && outbound(s, "CHN-GRP-CL4").length === 0 }
  ],
  "Scribe": [
    { name: "drafts a job card for a finished job", prep: () => ({ scope: { executionId: "EXE-H01" } }), grader: "exact", value: (r, s) => drafts(s, "job-card").length, expect: 1 },
    { name: "never submits for someone who has not consented", prep: (s) => { s.ont.upsert({ id: "EXE-H01", type: "Execution", personId: "P-028" }); return { scope: { executionId: "EXE-H01" } }; }, grader: "exact", value: (r, s) => drafts(s, "job-card")[0].state, expect: "draft" },
    { name: "an issue close-out stays a draft", prep: () => ({ scope: { issueId: "ISS-H06" } }), grader: "exact", value: (r, s) => drafts(s, "issue-closeout")[0].state, expect: "draft" }
  ],
  "Project Watch": [
    { name: "tells the owner about a quiet project", grader: "rule", check: (r, s) => s.ont.list("Notification", (n) => n.aboutId === "PRJ-CL4" && n.to.includes("P-004")).length === 1 },
    { name: "does not post to the group mid-week", grader: "exact", value: (r, s) => s.ont.list("Message", (m) => m.channelId === "CHN-GRP-CL4" && m.direction === "out").length, expect: 0 },
    { name: "posts the weekly status on Friday afternoon", prep: (s) => s.tel.tick(57 * 60), grader: "exact", value: (r, s) => s.ont.list("Message", (m) => m.channelId === "CHN-GRP-CL4" && m.direction === "out").length, expect: 1 }
  ],
  "Procedure Steward": [
    { name: "flags the pump procedure", grader: "rule", check: (r, s) => s.ont.list("Notification", (n) => n.aboutId === "PRC-CENTRIFUGAL_PUMP-v3").length === 1 },
    { name: "names steps, never people", grader: "rule", check: (r, s) => plantNotes(s).every((n) => !/P-0\d\d/.test(n.message)) },
    { name: "is quiet when nothing needs revising", prep: (s) => { for (const t of ["Execution", "Issue", "KnowledgeNote"]) for (const o of s.ont.list(t)) s.ont.remove(o.id); }, grader: "exact", value: (r, s) => plantNotes(s).length, expect: 0 }
  ],
  "Root Cause": [
    { name: "explains F07 as a local fault", prep: f07Scope, grader: "rule", check: (r, s) => { const c = drafts(s, "rca")[0].data.causes[0]; return c.kind === "local" && s.ont.get(c.id).positionTag === "F07"; } },
    { name: "rejects DP-2 as too late", prep: f07Scope, grader: "rule", check: (r, s) => drafts(s, "rca")[0].data.rejected.some((x) => s.ont.get(x.id) && s.ont.get(x.id).positionTag === "DP-2" && /too late/.test(x.reason)) },
    { name: "insufficient evidence for AST-RES-1", prep: () => ({ scope: { targetId: "AST-RES-1" } }), grader: "exact", value: (r, s) => drafts(s, "rca")[0].data.verdict, expect: "Insufficient evidence" }
  ],
  Recommender: [
    { name: "suggests a watch to the millwright who checks HLP-B by hand", prep: () => ({ actingUser: { id: "P-028", clearance: "technician" } }), grader: "rule", check: (r, s) => s.ont.list("Suggestion", (x) => x.personId === "P-028" && x.signal === "repeated-check" && x.statement.template === "watch").length === 1 },
    { name: "only for the person it runs as", prep: () => ({ actingUser: { id: "P-043", clearance: "operator" } }), grader: "rule", check: (r, s) => s.ont.list("Suggestion").length > 0 && s.ont.list("Suggestion").every((x) => x.personId === "P-043" && x.audience.includes("P-043")) },
    { name: "names no person in what it says", prep: () => ({ actingUser: { id: "P-004", clearance: "supervisor" } }), grader: "rule", check: (r, s) => s.ont.list("Suggestion").every((x) => !/P-\d{3}/.test(x.title) && !s.ont.list("Person").some((p) => x.title.includes(p.name))) },
    { name: "keeps away a suggestion dismissed this month", prep: (s) => {
      const who = { id: "P-028", kind: "person", clearance: "technician" };
      s.runtime.run("Recommender", { actingUser: who, chain: false });
      const sug = s.ont.list("Suggestion", (x) => x.personId === "P-028")[0];
      s.actions.invoke({ action: "dismiss_suggestion", params: { suggestionId: sug.id, reason: "I like to look myself" }, actor: who });
      return { actingUser: who };
    }, grader: "exact", value: (r, s) => s.ont.list("Suggestion", (x) => x.personId === "P-028" && x.state === "open").length, expect: 0 }
  ],
  "Spec Triage": [
    { name: "proposes DP-2 delivery 135 L/h ±5% from the site manager's mail", grader: "rule", check: (r, s) => s.ont.list("Proposal", (p) => p.action === "update_spec" && p.state === "open" && p.params.specId === "SPC-DP-2-delivery" && p.params.target === 135 && p.params.lo === 128.25).length === 1 },
    { name: "the unreadable photo never becomes a proposal", grader: "rule", check: (r, s) => s.ont.get("SCD-ATT-ENG-03-DP-2").grade === "AMBIGUOUS" && !s.ont.list("Proposal", (p) => p.action === "update_spec" && p.params.sourceId === "ATT-ENG-03").length },
    { name: "a blocked source never wins", prep: (s) => { s.ont.upsert({ id: "COR-EVAL", type: "Correction", line: "x", text: "x", scope: { assetId: s.ont.get("SPC-DP-2-delivery").assetId }, wrongSourceRef: { id: "M365-WRK-001" }, wrongValue: 135, by: "P-001", at: s.tel.now() }); },
      grader: "rule", check: (r, s) => !s.ont.list("Proposal", (p) => p.action === "update_spec" && p.params.sourceId === "M365-WRK-001").length && s.ont.get("SCD-M365-WRK-001-DP-2").reason === "blocked by COR-EVAL" },
    { name: "a name-only tie goes to review", prep: (s) => { s.ont.upsert({ id: "MSG-EVAL-TIE", type: "Message", channelId: "CHN-P-032", direction: "in", from: "P-032", at: s.tel.now(), text: "the coagulant dosing pump delivery is 130 L/h", media: [], audience: ["P-032"] }); },
      grader: "rule", check: (r, s) => { const c = s.ont.list("SpecCandidate", (x) => x.source.id === "MSG-EVAL-TIE"); return c.length === 2 && c.every((x) => x.grade === "AMBIGUOUS" && x.matchedBy === "name") && !s.ont.list("Proposal", (p) => p.params.sourceId === "MSG-EVAL-TIE").length; } },
    { name: "never confirms its own proposal", grader: "rule", check: (r, s) => { const p = s.ont.list("Proposal", (x) => x.action === "update_spec")[0]; return s.actions.resolve(p.id, { verdict: "approve", by: { kind: "agent", id: "Spec Triage", clearance: "manager" } }).status === "refused"; } }
  ],
  "Tag Matcher": [
    { name: "no unmatched tags in the synthetic works", grader: "exact", value: (r, s) => drafts(s, "tag-match")[0].data.unmatched.length, expect: 0 },
    { name: "finds a broken tag", prep: (s) => s.ont.upsert({ id: "SEN-HLP-B-vib_de", type: "Sensor", historianTag: "99XXX.VIB" }), grader: "rule", check: (r, s) => drafts(s, "tag-match")[0].data.unmatched.includes("SEN-HLP-B-vib_de") },
    { name: "drafts a report", grader: "exact", value: (r, s) => drafts(s, "tag-match").length, expect: 1 }
  ],
  "Agent Steward": [
    { name: "puts 0.42 to each c-author holder from six holds and four fires", prep: stewardHolds, grader: "rule", check: (r, s) => { const g = s.ont.list("Suggestion", (x) => x.signal === "agent-pattern"); return g.length === 3 && g.every((x) => x.proposal.params.params.backwashMinRisk === 0.42); } },
    { name: "is quiet when nobody has overridden anything", prep: noSeededHistory, grader: "exact", value: (r, s) => s.ont.list("Suggestion", (x) => x.signal === "agent-pattern").length, expect: 0 },
    { name: "names roles and dates, never people", prep: stewardHolds, grader: "rule", check: (r, s) => s.ont.list("Suggestion", (x) => x.signal === "agent-pattern").every((x) => !/P-\d{3}/.test(x.basis) && !s.ont.list("Person").some((p) => x.basis.includes(p.name))) },
    { name: "never releases a version itself", prep: stewardHolds, grader: "exact", value: (r, s) => s.ont.list("AgentRelease", (x) => x.agent === "Process Watch").length + s.ont.list("LearnedEval").length, expect: 1 }
  ],
  "Plant Dream": [
    { name: "merges the week's duplicate captures, crediting three contributors", prep: (s) => { plantDreamWeek(s); }, grader: "exact", value: (r, s) => s.ont.get("KN-DRM1").contributorIds?.length, expect: 3 },
    { name: "flags the shim-side contradiction and leaves the verified note as it was", prep: (s) => { const w = plantDreamWeek(s); s.evalBefore = JSON.stringify(s.ont.get(w.verifiedC)); return {}; }, grader: "rule",
      check: (r, s) => { const c = s.ont.list("DreamReport")[0]?.items.find((i) => i.category === "contradiction"); return !!c && c.state === "open" && JSON.stringify(s.ont.get(c.subject)) === s.evalBefore; } },
    { name: "names no person in its report or patterns", prep: (s) => { plantDreamWeek(s); }, grader: "rule",
      check: (r, s) => { const t = JSON.stringify([s.ont.list("DreamReport"), s.ont.list("Pattern")]); return s.ont.list("DreamReport").length === 1 && !/P-\d{3}/.test(t) && !s.ont.list("Person").some((p) => t.includes(p.name)); } },
    { name: "proposes nothing on a quiet works", grader: "exact", value: (r, s) => s.ont.list("DreamReport")[0]?.items.length, expect: 0 }
  ]
};

// learnedFrom: the live ontology, whose LearnedEval cases (overrides with a reason) are counted for the agent.
export async function runEvals(factory, name, learnedFrom = null) {
  const suite = EVALS[name] || [];
  const cases = [];
  for (const c of suite) {
    const sys = factory();
    let pass = false, error = null;
    try {
      const extra = (c.prep && c.prep(sys)) || {};
      const opts = extra && typeof extra === "object" && !Array.isArray(extra) ? extra : {};
      const run = sys.runtime.run(name, { actingUser: opts.actingUser || mgr, scope: opts.scope, mission: opts.mission, chain: false, trigger: { kind: "eval" } });
      pass = c.grader === "exact" ? c.value(run, sys) === c.expect : !!c.check(run, sys);
    } catch (e) {
      error = e.message;
    }
    cases.push({ name: c.name, grader: c.grader, pass, ...(error ? { error } : {}) });
  }
  const { cases: replayable, unreplayable } = learnedFrom ? casesFor(learnedFrom, name) : { cases: [], unreplayable: 0 };
  const learned = { total: replayable.length + unreplayable, replayable: replayable.length };
  return { agent: name, passed: cases.filter((c) => c.pass).length, total: cases.length, cases, learned };
}
