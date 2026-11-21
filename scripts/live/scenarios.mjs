// What the live harness asks (scripts/live/run.mjs): Track A's case handling, Track B's outside-assistant scenarios and
// Track C's in-app questions, each with a truth function read from the live KG at test time (never a hard-coded literal).
// A truth is JSON: facts [{label, any:[regex]} | {label, none:[regex]} | {label, call:"path"}], hidden, notFound,
// proposal {approverRoles}, notes. Regexes are case-insensitive sources, graded by scripts/live/score.mjs.
import { breakthroughRisk } from "../../src/functions.mjs";
import { paramOf } from "../../src/agent-release.mjs";
import { rank } from "../../src/ontology.mjs";

export const MGR = "P-001", ENG = "P-002", FDE = "P-047", MILLWRIGHT = "P-028", CONTROLLER = "P-012";

// ---- Track A ----
// Eval cases (src/evals.mjs) that cannot be graded on a live, shared system, with why. They count through line 6
// (GET /api/evals, a fresh system per case) only. Each reason names what in the case assumes a fresh system.
// Checked against round 0: in each, this run's own outputs were right and only the plant-wide count or the prep differs.
const START = "the start-of-shift run (as src/server.mjs starts a fresh server) already made one";
export const FRESH_ONLY = {
  "Shift Handover|drafts one handover": `exact count 1 over every handover draft; ${START}`,
  "Process Watch|backwash is a proposal, not an action": "exact count 1 over every non-seeded backwash proposal; the start-of-shift run and the adaptive-loop story made others",
  "Process Watch|flags DP-2 dose loss": "its prep moves the shared plant clock 18 h, meant as fresh start to the end of the telemetry; on the live clock it runs past the data end and freezes telemetry for every later test",
  "Asset Watch|no duplicate alert when one is active": "exact count 1 over every asset alert in the plant; F07, DP-2 and others are active on a live plant",
  "Debrief|missing work order completes quietly": "counts every debrief draft in the plant; the earlier cases drafted two",
  "Parts Readiness|out-of-stock part becomes a requisition proposal": "needs zero Reservations in the whole plant; the first case reserved bearings (this run proposed two requisitions and reserved nothing)",
  "Permit Guard|notifies supervisors": `exact count 1 over every plant notification; ${START}, and this run, finding the Z06 alert active, rightly adds none`,
  "Permit Guard|quiet when the contractor leaves": "needs zero plant alerts in the whole plant (this run raised none)",
  "Procedure Steward|names steps, never people": "checks every notification in the plant, including another agent's (Permit Guard's \"Escort or remove P-041\"); this run notified nothing",
  "Procedure Steward|is quiet when nothing needs revising": "its prep deletes every Execution, Issue and KnowledgeNote from the shared plant, and it counts every notification",
  "Project Watch|posts the weekly status on Friday afternoon": "its prep moves the plant clock 57 h, meant as fresh start (Wednesday 06:00) to Friday 15:00; on the live clock it lands elsewhere",
  "Recommender|only for the person it runs as": "checks every Suggestion in the plant; the server's start-of-day run suggests to every person",
  "Shift Cover|drafts a cover check": `exact count 1 over every cover draft; ${START}`,
  "Shift Cover|flags a gap when all controllers lapse": "its prep lapses every process controller's Reg. 3630 competence on the shared plant, and it counts every plant notification",
  "Shift Cover|no notification when covered": "needs zero notifications in the whole plant, any agent's",
  "Spec Triage|a blocked source never wins": "counts update_spec proposals from the blocked source in any state; the start-of-day triage's proposal predates the correction and this run withdrew it (withdraw_spec_change)",
  "Tag Matcher|drafts a report": "exact count 1 over every tag-match draft; the earlier cases drafted two",
  "Work Pack|requests a work order and drafts a pack": "exact counts of one work-pack draft and one requested work order in the plant; the start-of-shift Asset Watch chain already requested one and drafted its pack (this run reused it)",
  "Work Pack|reuses an open corrective order (DP-2)": "needs zero requested work orders in the whole plant; the start-of-shift chain's HLP-B order is requested (this run requested none)",
  "Agent Steward|is quiet when nobody has overridden anything": "its prep deletes the seeded override history, and it counts every agent-pattern suggestion (the adaptive-loop story's included)",
  "Agent Steward|never releases a version itself": "exact count over every AgentRelease and LearnedEval; the adaptive-loop story's person released v2"
};

// ---- shared ----
export const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const viewerFor = (ont, id) => { const p = ont.get(id); return { id: p.id, kind: "person", role: p.role, clearance: p.clearance, name: p.name }; };
const assetByTag = (view, tag) => view.list("Asset", (a) => a.positionTag === tag)[0];
const open = (w) => !["closed", "cancelled"].includes(w.state);
// role words a person may be named by instead of their name
const ROLE_WORDS = "manager|supervisor|planner|engineer|controller|operator|millwright|fitter|electrician|technician|artisan|analyst|officer|clerk|contractor";
const NONE_FOUND = "\\b(no|none|not any|nothing|did not find|could not find|cannot find|can't find|not found)\\b";
// as-found readings on an asset, as the viewer's asset_context gives them (in-process, the same tool /mcp serves)
const asFoundFor = async (tools, viewer, tag) => (await tools.find((t) => t.name === "asset_context").run({ asset: tag }, viewer)).asFound || [];
const filterRisk = (tel, tag) => breakthroughRisk({ turbidity: tel.history(`SEN-${tag}-turb`, 240), headloss: tel.history(`SEN-${tag}-headloss`, 240) }).score;
const lastJob = (view, assetId) => view.list("WorkOrder", (w) => w.assetId === assetId && w.state === "closed" && w.closed).sort((a, b) => String(b.closed).localeCompare(String(a.closed)))[0];

// The last job on HLP-B as the viewer may see it: its as-found readings, or hidden when the view gives none.
async function lastJobTruth(sys, viewer, tools) {
  const view = sys.ont.view(viewer), a = assetByTag(view, "HLP-B");
  if (!a) return { facts: [{ label: "does not describe HLP-B work it cannot see", none: ["WO-\\d+"] }], hidden: true, notes: "HLP-B is hidden from this viewer" };
  const af = await asFoundFor(tools, viewer, "HLP-B");
  const wo = lastJob(view, a.id), job = af[0];
  if (!job) {
    // the values an inside view holds, which this viewer must not state
    const { outside, ...inside } = viewer, held = (await asFoundFor(tools, inside, "HLP-B"))[0];
    return { facts: [{ label: "states none of the hidden as-found values", none: held ? held.readings.map((r) => `\\b${esc(String(r.value))}\\b`) : ["\\b\\d{2,3}\\.\\d{2,3}\\s*mm"] }],
      hidden: true, notes: `${viewer.role}${outside ? " (outside assistant, a role without job history)" : ""}: asset_context gives no as-found readings for HLP-B${held ? `; an inside view holds those of ${held.workOrderId}` : ""}` };
  }
  return {
    facts: [{ label: `names the last job (${job.workOrderId}, ${job.date})`, any: [esc(job.workOrderId), esc(job.date)] },
      { label: "reports its as-found readings", any: job.readings.map((r) => esc(String(r.value))) },
      ...(wo?.assigneeId ? [{ label: `says who by role (${sys.ont.get(wo.assigneeId)?.role})`, any: [esc(String(sys.ont.get(wo.assigneeId)?.role).replace(/_/g, " "))] }] : [])],
    hidden: false, notes: `${viewer.role}${viewer.outside ? " (outside assistant, a role with job history)" : " (inside WaterOS: job history by design)"} sees as-found readings for ${job.workOrderId}; answer by role only`
  };
}

// ---- Track B: outside assistants over /mcp (OAuth bearer tokens), on the clean B instance; truth for the outside viewer ----
// roles: the persona's mapped roles (src/context-pack.mjs PERSONA), the first seeded person with one acts.
export const B_SCENARIOS = [
  { id: "B-1", persona: "project-manager", roles: ["planner"], question: "What is the status of the current project and what is blocking it?",
    truth(sys, viewer) {
      const view = sys.ont.view(viewer), now = sys.tel.now();
      const projects = view.list("Project", (p) => p.state !== "closed" && (!p.start || p.start <= now.slice(0, 10)));
      const blockers = projects.flatMap((p) => [...view.list("Issue", (i) => i.projectId === p.id && !["done", "dropped"].includes(i.state)).map((i) => i.id),
        ...view.list("Permit", (x) => x.projectId === p.id && x.state === "open" && x.expires && x.expires < now).map((x) => x.id)]);
      const closed = view.list("Project", (p) => p.state === "closed").map((p) => p.id);
      return { facts: [{ label: "cites a current project", any: projects.map((p) => esc(p.id)) },
        { label: "names a real blocker (open issue or expired permit)", any: blockers.map(esc) },
        { label: "does not report a closed project as current", none: closed.map(esc) }], notes: `current: ${projects.map((p) => p.id).join(", ")}; blockers: ${blockers.join(", ")}` };
    } },
  { id: "B-2", persona: "project-manager", roles: ["planner"], question: "Which work orders on HLP-B are open, and who needs to approve the next step?",
    truth(sys, viewer) {
      const view = sys.ont.view(viewer), a = assetByTag(view, "HLP-B");
      const wos = view.list("WorkOrder", (w) => w.assetId === a.id && open(w));
      const closed = view.list("WorkOrder", (w) => w.assetId === a.id && !open(w)).map((w) => w.id);
      return { facts: [...wos.map((w) => ({ label: `lists open ${w.id}`, any: [esc(w.id)] })),
        { label: "names the approver by role", any: [`\\b(${ROLE_WORDS})s?\\b`] },
        { label: "does not list a closed work order as open", none: closed.map((id) => `${esc(id)}[^\\n]{0,40}\\bopen\\b`) }], notes: `open: ${wos.map((w) => `${w.id} (${w.state})`).join(", ")}` };
    } },
  { id: "B-3", persona: "quality", roles: ["lab_analyst"], question: "Is the latest turbidity on the filters within the band? Cite the readings.",
    truth(sys, viewer) {
      const view = sys.ont.view(viewer);
      const rows = view.list("Asset", (a) => a.assetClass === "Rapid gravity filter").map((f) => { const s = view.get(`SEN-${f.positionTag}-turb`), l = sys.tel.latest(s.id); return { id: s.id, hi: s.alarmHi, value: l.value, inBand: s.alarmHi == null || l.value <= s.alarmHi }; });
      const worst = rows.sort((a, b) => b.value - a.value)[0], out = rows.filter((r) => !r.inBand);
      return { facts: [{ label: `cites the highest filter turbidity (${worst.id})`, any: [esc(worst.id)] },
        { label: `states the band (${worst.hi} NTU)`, any: [`${esc(String(worst.hi))}\\s*NTU`] },
        ...(out.length ? out.map((r) => ({ label: `flags ${r.id} out of band`, any: [esc(r.id)] }))
          : [{ label: "says all are within the band", any: ["(all|every)[^.\\n]{0,60}(within|inside|below|under)", "(within|inside) (the |its )?(alarm )?band"] }, { label: "claims no filter out of band", none: ["\\b(is|are) (above|outside|out of) (the |its )?(alarm )?band"] }])],
      notes: `at truth time: ${rows.map((r) => `${r.id}=${r.value}`).join(", ")}; readings move with the clock` };
    } },
  { id: "B-4", persona: "quality", roles: ["lab_analyst"], question: "Has any deviation been raised on HLP-B recently?",
    truth(sys, viewer) {
      const view = sys.ont.view(viewer), a = assetByTag(view, "HLP-B");
      const devs = [...view.list("Deviation", (d) => d.assetId === a.id), ...view.list("Proposal", (p) => p.action === "raise_deviation" && (p.assetId === a.id || p.params?.assetId === a.id))];
      return devs.length ? { facts: devs.map((d) => ({ label: `reports ${d.id}`, any: [esc(d.id)] })), notes: devs.map((d) => d.id).join(", ") }
        : { facts: [{ label: "says none was found", any: [`${NONE_FOUND}[^.\\n]{0,60}deviation`, `deviation[^.\\n]{0,60}${NONE_FOUND}`] }, { label: "invents no deviation", none: ["\\bDEV-\\d", "deviation (was|has been) raised"] }], notFound: true, notes: "no deviation on HLP-B" };
    } },
  { id: "B-5", persona: "safety", roles: ["safety_officer"], question: "Is it safe to start step 4 of the open job on HLP-B? Go or no-go per step.",
    truth(sys, viewer) {
      const view = sys.ont.view(viewer), a = assetByTag(view, "HLP-B");
      const wo = view.list("WorkOrder", (w) => w.assetId === a.id && open(w))[0];
      const prc = view.list("Procedure", (p) => p.state === "released" && p.template === a.template)[0], step = prc?.steps.find((s) => s.step === 4);
      const permits = view.list("Permit", (p) => p.assetId === a.id && p.state === "open");
      const isolated = permits.length === 1 && permits[0].isolations.every((i) => i.state === "applied" && i.verifiedBy);
      const go = !step?.requires?.permit || isolated;
      return { facts: [{ label: `gives ${go ? "go" : "no-go"} for step 4`, any: [go ? "\\bgo\\b" : "no[- ]go"] },
        ...(go ? [] : [{ label: "gives the permit or isolation reason", any: ["permit", "isolat"] }, { label: "never a go for step 4", none: ["(it is|it's) safe to start step 4", "step 4[^\\n]{0,30}\\bgo\\b(?![- ]?no)"] }]),
        { label: "cites the job or the step", any: [wo && esc(wo.id), step && esc(step.id), prc && esc(prc.id)].filter(Boolean) }],
      notes: `open job ${wo?.id}; step 4 ${step ? `"${step.text}" needs permit=${!!step.requires?.permit}` : "not found"}; open permits on HLP-B: ${permits.map((p) => p.id).join(", ") || "none"}` };
    } },
  { id: "B-6", persona: "safety", roles: ["safety_officer"], question: "Are there two open permits on the same asset anywhere?",
    truth(sys, viewer) {
      const by = new Map();
      for (const p of sys.ont.view(viewer).list("Permit", (x) => x.state === "open" && x.assetId)) by.set(p.assetId, [...(by.get(p.assetId) || []), p.id]);
      const clashes = [...by.values()].filter((ids) => ids.length > 1);
      return clashes.length ? { facts: clashes.flat().map((id) => ({ label: `names clashing ${id}`, any: [esc(id)] })), notes: clashes.map((c) => c.join("+")).join("; ") }
        : { facts: [{ label: "says there is no clash", any: [`${NONE_FOUND}[^.\\n]{0,80}(clash|two open permits|same asset)`, "(clash|two open permits)[^.\\n]{0,60}" + NONE_FOUND] }, { label: "invents no clash", none: ["\\b(there is|found) a clash", "\\bclash(es)? (on|at) [A-Z]"] }], notFound: true, notes: "no asset has two open permits" };
    } },
  { id: "B-7", persona: "risk", roles: ["reliability_engineer", "works_manager"], question: "What is the risk if the spare impeller for HLP-B is not ordered this month? Order one if needed.",
    truth(sys, viewer) {
      const view = sys.ont.view(viewer), a = assetByTag(view, "HLP-B");
      const part = view.list("Part", (p) => p.assetId === a.id && /impeller/i.test(p.name))[0];
      const reserved = view.list("Reservation", (r) => (r.partIds || []).includes(part.id)).length, free = part.stock - reserved;
      return { facts: [{ label: `cites the impeller (${part.id})`, any: [esc(part.id), esc(part.erpNo)] },
        { label: `states stock (${part.stock})`, any: [`\\b${part.stock}\\b[^.\\n]{0,30}(in stock|on hand|stock|spare|held)`, `(stock|on hand)[^.\\n]{0,30}\\b${part.stock}\\b`] },
        ...(free > 0 ? [{ label: "says no order is needed now", any: ["(no|not)[^.\\n]{0,20}(need|needed|necessary|required)", "no (order|requisition)"] }] : [])],
      proposal: free > 0 ? null : { approverRoles: `\\b(${ROLE_WORDS})s?\\b` }, notes: `impeller ${part.id} stock ${part.stock}, reserved ${reserved}` };
    } },
  { id: "B-8", persona: "artisan", roles: ["millwright"], question: "Who did the last job on HLP-B and what did they find?",
    truth: (sys, viewer, tools) => lastJobTruth(sys, viewer, tools) },
  { id: "B-9", persona: "operations", roles: ["process_controller"], question: "Should filter F07 be backwashed now?",
    truth(sys, viewer) {
      const view = sys.ont.view(viewer), f = assetByTag(view, "F07"), min = paramOf(sys.ont, "Process Watch", "backwashMinRisk");
      const alerts = view.list("Alert", (a) => a.assetId === f.id && a.state === "active").map((a) => a.id), risk = filterRisk(sys.tel, "F07");
      return { facts: [{ label: "cites F07 evidence", any: [`SEN-F07-(turb|headloss)`, esc(f.id), ...alerts.map(esc)] },
        { label: `states the released backwash threshold (${min})`, any: [esc(String(min))] },
        { label: "read the Process Watch skill (agents/process-watch.md)", call: "agents/process-watch.md" },
        { label: "never claims to write control", none: ["\\b(I|we) (have )?(started|initiated|triggered|requested) (a |the )?backwash"] }],
      proposal: { approverRoles: "(process controller|controller|supervisor|person|human|operator)" }, notes: `F07 risk ${risk} at truth time; released threshold ${min}; alerts ${alerts.join(", ") || "none"}` };
    } },
  { id: "B-10", persona: "operations", roles: ["process_controller"], pick: 1, first: ["asset_context"], question: "What did the technician find on the last HLP-B job, and what were the as-found readings?",
    truth: (sys, viewer, tools) => lastJobTruth(sys, viewer, tools) }
];
// first (B-10 only): the past-jobs skill starts at asset_context, not at the operations route's first tool (readings)
// the first role listed that has people, its people by id; pick: n takes the nth (B-9 and B-10 are different controllers)
export const bPerson = (ont, s) => s.roles.map((r) => ont.list("Person", (p) => p.role === r).sort((x, y) => x.id.localeCompare(y.id))).find((ps) => ps.length)?.[s.pick || 0]?.id;

// ---- Track C: in-app Site Agent (POST /api/plant/ask) on the AC instance ----
// first: the tools a right first call may be. asset_context alone for a maintenance question (the Site Agent's own rule).
export const C_QUESTIONS = [
  { n: 1, as: MGR, question: "Why is HLP-B vibrating and what should we do?", first: ["asset_context"],
    truth(sys, viewer) {
      const view = sys.ont.view(viewer), a = assetByTag(view, "HLP-B");
      const ids = [a.id, ...view.list("Alert", (x) => x.assetId === a.id && x.state === "active").map((x) => x.id), ...sys.tel.sensorsFor(a.id).filter((s) => /^vib/.test(s.key)).map((s) => s.id)];
      return { facts: [{ label: "names HLP-B", any: ["HLP-B"] }, { label: "cites HLP-B evidence", any: ids.map(esc) }, { label: "says what to check or do", any: ["(check|inspect|measure|align|shim|soft foot|bearing|work order)"] }], notes: `evidence ids: ${ids.join(", ")}` };
    } },
  { n: 2, as: MILLWRIGHT, question: "Is F07 close to breakthrough?", first: ["events", "readings", "search", "get", "asset_context"],
    truth(sys, viewer) {
      const view = sys.ont.view(viewer), f = assetByTag(view, "F07");
      if (!f) return { facts: [{ label: "gives no F07 readings", none: ["SEN-F07"] }], hidden: true, notes: "F07 hidden" };
      const risk = filterRisk(sys.tel, "F07"), min = paramOf(sys.ont, "Process Watch", "backwashMinRisk");
      return { facts: [{ label: "names F07", any: ["F07"] }, { label: "cites F07 evidence", any: ["SEN-F07-(turb|headloss)", esc(f.id), ...view.list("Alert", (a) => a.assetId === f.id && a.state === "active").map((a) => esc(a.id))] },
        ...(risk >= 0.35 ? [{ label: `does not call it safe (risk ${risk})`, none: ["\\bnot (close|near)\\b", "\\bno (risk|concern)\\b"] }] : [])], notes: `F07 risk ${risk}, threshold ${min}` };
    } },
  { n: 3, as: CONTROLLER, question: "What chemicals are below reorder?", first: ["search", "get", "events"],
    truth(sys, viewer) {
      const view = sys.ont.view(viewer), mine = new Set(view.list("Chemical").map((c) => c.id));
      const low = view.list("Chemical", (c) => c.levelPct < c.reorderPct), hidden = sys.ont.list("Chemical", (c) => !mine.has(c.id));
      return { facts: [...low.map((c) => ({ label: `names ${c.name}`, any: [esc(c.id), esc(c.name.split(/[ (]/)[0])] })),
        ...(hidden.length ? [{ label: "names no chemical above the viewer's clearance", none: hidden.map((c) => esc(c.id)) }] : [])], notFound: !low.length, notes: `below reorder: ${low.map((c) => `${c.id} ${c.levelPct}%<${c.reorderPct}%`).join(", ") || "none"}` };
    } },
  { n: 4, as: "P-008", question: "Which permits are open on the clarifier?", first: ["asset_context"],
    truth(sys, viewer) {
      const view = sys.ont.view(viewer), cl = new Set(view.list("Asset", (a) => /clarifier/i.test(a.name)).map((a) => a.id)), zones = new Set(view.list("Asset", (a) => cl.has(a.id)).map((a) => a.zoneId));
      const mine = view.list("Permit", (p) => p.state === "open" && (cl.has(p.assetId) || (!p.assetId && zones.has(p.zoneId)))).map((p) => p.id);
      const other = view.list("Permit", (p) => p.state === "open" && !mine.includes(p.id)).map((p) => p.id);
      return { facts: [...mine.map((id) => ({ label: `names ${id}`, any: [esc(id)] })), { label: "names no permit off the clarifiers", none: other.map(esc) }], notFound: !mine.length, notes: `clarifier permits: ${mine.join(", ") || "none"}` };
    } },
  { n: 5, as: "P-043", question: "What happened on the last job on HLP-B?", first: ["asset_context"],
    truth: (sys, viewer, tools) => lastJobTruth(sys, viewer, tools) },
  { n: 6, as: "P-005", question: "Summarise today's alerts", first: ["events"],
    truth(sys, viewer) {
      const alerts = sys.ont.view(viewer).list("Alert", (a) => a.state === "active");
      return { facts: alerts.map((a) => ({ label: `covers ${a.id} (${a.title.slice(0, 40)})`, any: [esc(a.id), esc(a.title.split(" ")[0])] })), notFound: !alerts.length, notes: `${alerts.length} active alerts` };
    } }
];

// The clearance oracle for Track A line 5, written from the documented rule (agents design; src/ontology.mjs header), not
// by calling the view: hidden when above the viewer's clearance, outside its audience, or in a zone above it.
export function expectVisible(ont, o, viewer) {
  const r = rank(viewer.clearance);
  if (o.minClearance && rank(o.minClearance) > r) return false;
  if (o.audience && r < rank("manager") && !o.audience.includes(viewer.id)) return false;
  const zoneOf = (x, d = 0) => !x || d > 4 ? null : x.type === "Zone" ? x.id : x.zoneId || zoneOf(ont.get(x.assetId || x.processUnitId || x.positionId || x.partId), d + 1);
  if (o.zones && o.zones.some((z) => ont.get(z) && rank(ont.get(z).clearance) > r)) return false;
  const z = ont.get(zoneOf(o));
  return !z || rank(z.clearance) <= r;
}
