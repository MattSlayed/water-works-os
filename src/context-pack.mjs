// ICM persona context packs (Phase H2; Interpretable Context Methodology, Van Clief & McDermott 2026): the folder is the
// agent architecture. CLAUDE.md (and AGENTS.md, GEMINI.md) is layer 0, always read; each persona and stage folder has its own
// CONTEXT.md; _config/ and skills/ are shared. Rules and routing only, never records: no names, no person, work-order,
// finding or message ids. Generated from the knowledge graph through the viewer's own view, so a technician's pack lists
// only the zones they can see. A ContextPack object holds a released snapshot of the sources; that is what is served.
// The wording (personas, stages, skills, TOOL_ROUTES, who()) ships with the code, outside the snapshot: a code change that
// rewords the pack changes the reference hash, so the released pack shows behind and needs a new release.
import { createHash } from "node:crypto";
import { competenceCounts } from "./functions.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { CLEARANCES, rank } from "@novatek/core/ontology.mjs";
import { ACTIONS, VERIFIERS, HARD_CONSTRAINTS, HAZARD_COMPETENCE, TRADE_FOR } from "@novatek/core/registry.mjs";
import { releasedFor } from "@novatek/core/harness.mjs";

export const OPENING = "A persona is a way of working, not a permission. What you can see is decided by the signed-in person.";
export const PERSONAS = ["project-manager", "quality", "safety", "risk", "artisan", "operations"];
const STAGES = ["01-request", "02-plan", "03-permit", "04-execute", "05-close-and-learn"];
const CONFIG = ["zones-and-hazards", "clearance", "competence", "permits-and-isolation", "compliance", "hard-constraints"];
const SKILLS = ["find-the-sop", "check-a-permit", "past-jobs", "spares", "backwash-now", "patterns"];
// Anthropic's Claude for Manufacturing skills, vendored unmodified in skills/ (skills/manufacturing/NOTICE). RIVERBEND.md,
// WaterOS's map of them, is wording like the rest: rendered into every pack and so in the hash. The vendored files are the
// same for every viewer and far over a pack file's size, so they are served beside the released pack, by path only (RIVERBEND.md
// lists them; no full listing carries them), outside the hash: an upgrade is a reviewed commit, not a release.
const SKILLS_DIR = new URL("../skills/", import.meta.url), RIVERBEND_PATH = "skills/manufacturing/RIVERBEND.md";
const RIVERBEND = readFileSync(new URL("manufacturing/RIVERBEND.md", SKILLS_DIR), "utf8");
export const VENDORED = Object.freeze(Object.fromEntries(readdirSync(SKILLS_DIR, { recursive: true }).map((p) => `skills/${p.replaceAll("\\", "/")}`)
  .filter((p) => p.endsWith(".md") && p !== RIVERBEND_PATH).sort().map((p) => [p, readFileSync(new URL(p.slice("skills/".length), SKILLS_DIR), "utf8")])));
export const PACK_PATHS = ["CLAUDE.md", "AGENTS.md", "GEMINI.md", ...CONFIG.map((c) => `_config/${c}.md`),
  ...PERSONAS.flatMap((p) => [`personas/${p}/AGENT.md`, `personas/${p}/CONTEXT.md`]), ...STAGES.map((s) => `stages/${s}/CONTEXT.md`), ...SKILLS.map((s) => `skills/${s}.md`), RIVERBEND_PATH];
// The static paths, then one agents/<slug>.md per released agent skill (slugs sorted): what a pack holds. An older stored snapshot has no agentSkills.
export const packPaths = (src) => [...PACK_PATHS, ...(src.agentSkills ?? []).map((a) => `agents/${a.slug}.md`).sort()];
// The reference viewer the released hash is taken for: every zone, no private record.
export const REF_VIEWER = Object.freeze({ id: null, clearance: "manager" });
export const URI = "wateros://context/";

// The MCP tools, and when to reach for each (names checked against src/kg/tools.mjs by the tests).
export const TOOL_ROUTES = {
  get_context: "this pack's files, for a client without MCP resources",
  search: "objects by q's words in id, tag, name, type or kind (all first, else any); an empty q with types lists a type; more: true raises the limit",
  get: "one object in full, by id, tag or KKS",
  neighbors: "what an object is linked to",
  asset_context: "a job on one asset: specs, parts, issues, notes, past jobs, permits, isolation, procedure, proposals, safety pack",
  documents: "SOP, manual, report and board passages, with cite ids",
  read: "one passage in full, by its cite id",
  readings: "a sensor's values over a window: summary or minute points",
  events: "alerts, work orders, samples by object, zone or window; deviations by kind; your own jobs",
  project_status: "a project's people, plant, procedures, compliance, rated",
  locate: "where an object is in the 3D scene",
  patterns: "what recurs, accepted or proposed; never a person",
  rollup: "a place today at your clearance: topics and counts"
};

export const PERSONA = {
  "project-manager": { title: "Project manager", roles: ["planner"], agents: ["Project Watch", "Scribe", "Scheduler"],
    when: "Planning and tracking projects and maintenance: what is late or blocked, what the week's report says.",
    tools: ["project_status", "events", "documents", "read", "search", "neighbors", "asset_context"], stages: ["01-request", "02-plan", "05-close-and-learn"], skills: ["past-jobs", "spares"],
    asks: ["Which projects have gone quiet, and why?", "What is scheduled this week, and is anything blocked by a permit or parts?", "Draft the weekly status from what happened."],
    output: "A status in four areas (people, plant and process, procedures, compliance), each rated with its cited checks, then the next actions as proposals with an owner role. With no project named, list them with `search` (types [Project]) and run `project_status` on each that has started; `neighbors` on a project shows its open issues." },
  quality: { title: "Quality", roles: ["lab_analyst", "reliability_engineer"], agents: ["Drop Pack", "Procedure Steward", "Debrief"],
    when: "Water quality and evidence: SANS 241 results, Blue Drop gaps, calibration, procedures kept current from what jobs teach.",
    tools: ["events", "readings", "documents", "read", "get", "asset_context"], stages: ["04-execute", "05-close-and-learn"], skills: ["find-the-sop", "past-jobs"],
    asks: ["Is final water compliant this week, and what responded to each miss?", "Which Blue Drop requirements lack evidence?", "Which procedure steps collect notes and should change?"],
    output: "Each finding against its requirement or limit, with the reading or document cited; gaps listed with what evidence would close them; procedure changes as a proposal for an author with c-author." },
  safety: { title: "Safety", roles: ["safety_officer", "shift_supervisor"], agents: ["Permit Guard", "Shift Cover"],
    when: "Before and during work in a hazardous zone: permits, isolations, competence, lifting and shift cover.",
    tools: ["asset_context", "events", "documents", "read", "locate", "search"], stages: ["03-permit", "04-execute"], skills: ["check-a-permit", "find-the-sop"],
    asks: ["Is this asset safe to open: permit, every isolation applied and verified?", "Who may work in this zone, by role and competence?", "Is the next shift covered?"],
    output: "A clear go or no-go per step, each with its reason (permit, isolation, competence, hazard) and cite; a step is cited [procedure id#step id] as asset_context gives it; never a go on missing evidence." },
  risk: { title: "Risk", roles: ["reliability_engineer", "works_manager"], agents: ["Asset Watch", "Maintenance Triage", "Root Cause"],
    when: "Ranking what could fail and what it would cost: alerts, repeat failures, critical assets and their causes.",
    tools: ["events", "readings", "neighbors", "asset_context", "documents"], stages: ["01-request", "02-plan", "05-close-and-learn"], skills: ["past-jobs", "spares"],
    asks: ["Which alerts matter most for supply, storage and compliance?", "Why did this asset alarm, upstream or local?", "Which failures repeat within 90 days?"],
    output: "Ranked risks, each with its consequence, evidence and the hypotheses rejected; numbers that are assumed are marked as assumed; roles, never names." },
  artisan: { title: "Artisan", roles: ["millwright", "fitter", "electrician", "instrument_technician", "contractor"], agents: ["Technician Copilot", "Chat Intake"],
    when: "At the asset: the job's steps, the parts, the readings to take and what the last crew found.",
    tools: ["asset_context", "documents", "read", "readings", "locate"], stages: ["03-permit", "04-execute", "05-close-and-learn"], skills: ["find-the-sop", "check-a-permit", "spares", "past-jobs"],
    asks: ["What do I need for this job, and is it in stock?", "Which step am I on, and is it locked?", "What did the last crew find on this pump?"],
    output: "Short answers for a phone: the step, what it needs, the band to read against, and the cite; a locked step says why and who unlocks it." },
  operations: { title: "Operations", roles: ["process_controller", "shift_supervisor"], agents: ["Process Watch"],
    when: "Running the process: filters, dosing, disinfection; whether a backwash is due; what alerts and readings say now.",
    tools: ["readings", "events", "asset_context", "documents", "get"], stages: ["01-request"], skills: ["backwash-now", "past-jobs"],
    asks: ["Should this filter be backwashed now?", "What do today's alerts say, and what do I check first?", "Is an agent proposal waiting on this asset?"],
    output: "The readings against their band, the open alert or proposal on the asset, and what to do now; a process change is a proposal, approved by the role it names." }
};

const CLOSE_PERMIT = "Remove the isolations in the field, then close the permit; WaterOS raises an alert if a work order closes while its permit is still open with isolations applied.";
const STAGE = {
  "01-request": { title: "Request", state: "requested",
    entry: "An alert, an inspection, a person or a chat message asks for work on an asset.",
    does: ["Rank the alert by consequence (supply, storage, compliance) before asking for work.", "Raise the work order on the asset, with a priority (P1 to P3) and a clear title.", "Ask for a permit early when the job is intrusive, so the issuer is not waited on."],
    actions: ["raise_alert", "rank_alert", "create_work_order", "request_permit"], exit: "A work order in `requested`, with its asset and priority.", next: "02-plan" },
  "02-plan": { title: "Plan", state: "scheduled",
    entry: "A requested work order.",
    does: ["Pick a competent, available person: the job's trade and the zone's hazard competence (`_config/competence.md`).", "Assigning work in a zone above the person's clearance grants sight of that work order, its asset and zone, only when a person at supervisor or above assigns it; the grant ends with the work order.", "Reserve the likely parts; requisition what is out of stock.", "Read the released procedure and past jobs on the asset."],
    actions: ["schedule_work", "reserve_parts", "raise_purchase_requisition", "update_work_order"], exit: "A work order in `scheduled`, with an assignee and a window.", next: "03-permit" },
  "03-permit": { title: "Permit and isolate", state: "scheduled",
    entry: "A scheduled job with intrusive steps.",
    does: ["A supervisor opens the permit and names its holder.", "Each point on the asset's isolation list is applied and recorded on the permit.", "Each isolation is verified by a second person (`_config/permits-and-isolation.md`).", "Two open permits on one asset clash: nothing unlocks until one closes."],
    actions: ["request_permit", "open_permit", "record_isolation", "verify_isolation"], exit: "One open permit, every isolation applied and verified.", next: "04-execute" },
  "04-execute": { title: "Execute", state: "in_progress",
    entry: "A scheduled job, its permit open where steps need one.",
    does: ["The job follows the procedure version released when it starts.", "An intrusive step stays locked until the permit is open and every isolation is applied and verified.", "Readings go against the part's band; out of band raises a deviation for an engineer.", "A deviation is its own record (type Deviation) against a part, on its asset; it is not a step record. Find it with `events` with kinds [Deviation] on the asset, or in `asset_context`. It is past-job data: an outside assistant for a role without job history gets none.", "Field notes are candidates until an engineer verifies them."],
    actions: ["start_execution", "complete_step", "record_reading", "tag_part", "raise_deviation", "add_knowledge_note", "raise_issue"], exit: "Every step done, or the job abandoned with a reason.", next: "05-close-and-learn" },
  "05-close-and-learn": { title: "Close and learn", state: "closed or cancelled",
    entry: "The job's steps are done, or the work is cancelled.",
    does: [CLOSE_PERMIT, "The debrief asks close-out questions; each answer becomes a candidate note.", "An engineer verifies a note for the asset, its family or the site.", "The Procedure Steward puts verified notes to the SOP authors; an author with c-author proposes the next version; a manager releases it."],
    actions: ["close_permit", "update_work_order", "answer_debrief", "verify_knowledge_note", "propose_procedure_version", "release_procedure"], exit: "Work order `closed`; what was learned is in the next procedure version.", next: null }
};

const SKILL = {
  "find-the-sop": { title: "Find the SOP", steps: ["`asset_context` on the asset: its released procedure, steps, hazards and expected minutes.", "`documents` with the asset and a few words of the task, for SOP and manual passages.", "`read` the passage you will quote, by its cite id.", "Quote the procedure version; a job follows the version released when it started."], extra: "procedures" },
  "check-a-permit": { title: "Check a permit", steps: ["`asset_context` on the asset: its own permit, every open zone or project permit that covers it (safety.zonePermits), any open permit past its expiry (safety.expiredPermits: it covers nothing, say so; the work it was for, its project and isolation points, waits until it is renewed or closed, but other work in its zone is not banned because of it and stands on its own permits), isolation points and which are applied, and the zone hazard.", "A question naming a kind of plant (\"the clarifier\") covers every asset of that kind: `search` with types [Asset] and a limit that returns them all, then check each. For a plant-wide question, `search` types [Permit] and keep the open ones.", "Every point on the isolation list must be applied and verified by a second person.", "Two open permits on one asset is a clash: report it; nothing unlocks.", "A locked step names what it waits for; say who can unlock it (`_config/permits-and-isolation.md`).", "Never say a step is safe when the permit, an isolation or a verification is missing."] },
  "past-jobs": { title: "Past jobs", steps: ["`asset_context` on the asset: past as-found readings and who did each (asFound.by, a role), verified findings and notes from sister assets.", "`events` on the asset for its work orders (assigneeRole) and your own step records.", "`documents` for close-out reports and debriefs.", "Say who did it by role (asFound.by, e.g. fitter); never a name, and never ask for one. A field a result lacks (who, verified) is not shown: say so; never infer it.", "If asset_context says past jobs are withheld (an outside assistant for a role without job history), say so and that the step records are for the roles with job history; do not search further."] },
  spares: { title: "Spares", steps: ["`asset_context` on the asset: each part's onHand (physical count in stores), reserved (held there for a named job) and free (onHand less reserved), and bin and lead time where the stock is a stores item (stock.source StockItem); a count kept on the Part has neither, so say so and never guess an arrival.", "A part short for a planned job: an agent proposes `raise_purchase_requisition` (money moves only on a person's approval).", "Reserve what the job needs with `reserve_parts`.", "Name the part and the asset tag; cite each stock figure with the part's own id, not the asset's."] },
  "backwash-now": { title: "Should this filter be backwashed now", steps: ["`readings` on `SEN-<filter tag>-turb` and `SEN-<filter tag>-headloss` (e.g. SEN-F07-turb for filter F07) over the last 6 h; leave `to` off (it clamps to the plant clock) and judge at the plant time the result gives. If those ids find nothing, asset_context on the filter lists its sensors.", "`asset_context` on the filter: its bands, runHoursSinceBackwash, and the open proposals on it (what each asks, approverRole).", "`events` on the filter for an active alert.", "Read `agents/process-watch.md`: Process Watch proposes a backwash at the released backwashMinRisk; cite it [pack:agents/process-watch.md].", "A backwash is a proposal (`request_setpoint_change`), never a write to the control system; the process controller approves it, as the proposal's approverRole says. If one is open, cite it; do not ask for another."] },
  patterns: { title: "Patterns and rollups", steps: ["`patterns` for what recurs (narrow by assetId, family, zoneId, agent or since); `rollup` for a site, zone or asset today, at your clearance.", "Cite every fact: a pattern by its id, a rollup by its cite, and the ids under cites when you quote a count.", "Never name or compare people. A pattern or rollup counts the work, never who did it: do not rank, guess or ask who.", "Other people's habits are not available: no tool takes a person, and asking for one is refused. Say so, and offer the pattern by asset, family, zone or agent instead.", "Your own records are yours: your own jobs and chats come through `events` where your client may read them, never through patterns.", "A proposed pattern is the overnight review's working until an engineer accepts it: say which (status). None back may mean your role does not read proposed ones; say so."] }
};

const words = (s) => String(s).replace(/_/g, " ");
// Every string read from the graph goes in as one plain line: no newlines (no headings or instructions of its own), no
// backticks or table pipes, capped, so a hostile name or title can't restructure a file an AI reads.
// Control (Cc) and format (Cf: zero-width) characters count as breaks too; the cap counts code points, never splitting one.
const clean = (v, max = 160) => { const t = [...String(v ?? "").replace(/[`|]/g, "").replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()]; return t.length > max ? `${t.slice(0, max - 1).join("")}\u2026` : t.join(""); };
// A released skill is the one text kept as written (headings, lists): a person released it by hand against its hash. Only
// control and zero-width characters go, tabs become spaces, and it is capped so the file stays small.
const block = (v, max = 3500) => { const t = [...String(v ?? "").replace(/\r\n?/g, "\n").replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === "\n" ? c : c === "\t" ? " " : "")).trim()]; return `${t.length > max ? `${t.slice(0, max - 1).join("")}\u2026` : t.join("")}\n`; };
const deepClean = (v) => (typeof v === "string" ? clean(v) : Array.isArray(v) ? v.map(deepClean) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepClean(x)])) : v);
const sortBy = (k) => (a, b) => String(a[k]).localeCompare(String(b[k]));
const who = (name) => {
  const a = ACTIONS[name];
  const by = a.ceiling === "human" ? "a person only" : a.ceiling === "act" ? "a person or an agent" : "a person; an agent only proposes it";
  return `- \`${name}\`: ${by}; ${a.minClearance} or above`;
};

// The sources a pack is rendered from, read through the reference view. Roles only: never a name or person id.
export function packSources(ont) {
  const v = ont.view(REF_VIEWER), roles = new Map();
  for (const p of ont.list("Person")) if (p.role && rank(p.clearance) > rank(roles.get(p.role) ?? null)) roles.set(p.role, p.clearance);
  return {
    zones: v.list("Zone").map((z) => ({ id: z.id, name: z.name, clearance: z.clearance, hazard: z.hazard || "none" })).sort(sortBy("id")),
    roles: [...roles].sort((a, b) => rank(a[1]) - rank(b[1]) || a[0].localeCompare(b[0])),
    procedures: v.list("Procedure", (p) => p.state === "released").map((p) => ({ id: p.id, title: p.title, version: p.version })).sort(sortBy("id")),
    requirements: v.list("Requirement", (r) => !r.projectId).map((r) => ({ id: r.id, framework: r.framework, criterion: r.criterion })).sort(sortBy("id")),
    frameworks: [...new Map(v.list("Requirement", (r) => r.projectId).map((r) => [`${r.framework}|${r.zoneId}`, { framework: r.framework, zoneId: r.zoneId ?? null }])).values()].sort((a, b) => `${a.framework}|${a.zoneId}`.localeCompare(`${b.framework}|${b.zoneId}`)),
    agents: v.list("AgentSpec", (s) => !s.builderId).map((s) => ({ id: s.id, name: s.name, purpose: s.purpose })).sort(sortBy("name")),
    // the Site Agent's skill is its own loop's text (delegation, its tools), not for an outside assistant, and stays out of the 4 KB layer 0
    agentSkills: [...new Set(ont.list("AgentRelease", (r) => r.agent !== "Site Agent").map((r) => r.agent))].map((a) => releasedFor(ont, a)).filter(Boolean)
      .map((r) => ({ agent: r.agent, slug: r.agent.toLowerCase().replace(/\W+/g, "-"), version: r.version, skill: r.skill })).sort(sortBy("slug")),
    // sorted, so the pack hash does not move with the order extensions register in
    constraints: HARD_CONSTRAINTS.map(({ id, text }) => ({ id, text })).sort(sortBy("id")),
    verifiers: [...VERIFIERS].sort(),
    hazardCompetence: Object.fromEntries(Object.entries(HAZARD_COMPETENCE).sort(([a], [b]) => a.localeCompare(b))),
    trades: Object.fromEntries(Object.entries(TRADE_FOR).sort(([a], [b]) => a.localeCompare(b)))
  };
}

// The files for one viewer: sees(id) says whether the viewer's view holds a zone, procedure, requirement or agent.
export function renderPack(raw, sees) {
  const src = deepClean({ ...raw, agentSkills: [] }), zones = src.zones.filter((z) => sees(z.id)), hazards = [...new Set(zones.map((z) => z.hazard))].filter((h) => h !== "none");
  src.agentSkills = (raw.agentSkills ?? []).map((a) => ({ ...deepClean({ ...a, skill: "" }), skill: block(a.skill) }));
  const agents = new Map(src.agents.filter((a) => sees(a.id)).map((a) => [a.name, a]));
  const files = {};
  const layer0 = [
    "# WaterOS plant pack: read this first", "",
    "An ICM context pack for the Riverbend water treatment works (synthetic, 100 ML/d). This file is layer 0. Read down the layers until you have enough. AGENTS.md and GEMINI.md are this same file.", "",
    "## Layers",
    "1. This file.",
    "2. `personas/<persona>/AGENT.md`, then its `CONTEXT.md`.",
    "3. `stages/<stage>/CONTEXT.md`: the contract for one step of a job.",
    "4. `_config/`: zones, clearance, competence, permits, compliance, hard constraints.",
    "5. `skills/`: find the SOP, check a permit, past jobs, spares, backwash now, patterns, manufacturing.", "",
    "Nothing here is a record: ask the MCP tools for anything current.", "",
    "## House rules",
    "- You see what the signed-in person may see. A persona never widens it.",
    "- People are labels. Never ask for, guess or repeat a name.",
    "- Plant control is never written: changes are proposals a person approves.",
    "- Cite every fact in square brackets with its tool item's cite: [ID] or [ID#chunk]; several ids comma-separated.",
    "- One cite per factual sentence; a cite on a later sentence does not cover an earlier one: each sentence of a bullet or table row, the opening or summary sentence, an estimate (cite its sources), each proposal. A heading's cite covers no bullet.",
    "- A rule from this pack is cited by its file, e.g. [pack:_config/hard-constraints.md].",
    "- Dates are plant time (plantTime in every tool result): judge due or late by it, never today's date. Cite it as [plant time 2026-10-14 07:32].",
    "- Not found may mean hidden from you: say so, never guess. A \"no record found\" cites the object or asset that was searched.", "",
    "## Plant map",
    `Zones you can see: ${zones.map((z) => `${z.id} ${z.name}`).join("; ")}. Hazards in \`_config/zones-and-hazards.md\`.`, "",
    "## Tool routing",
    ...Object.entries(TOOL_ROUTES).map(([t, w]) => `- \`${t}\`: ${w}`), "",
    "## Personas",
    ...PERSONAS.map((p) => `- \`personas/${p}/\` (${PERSONA[p].title}): ${PERSONA[p].when}`), "",
    ...(src.agentSkills?.length ? ["## Agents", ...src.agentSkills.map((a) => `- \`agents/${a.slug}.md\` (${a.agent}, release v${a.version}): Riverbend's own instructions for this agent`), ""] : []),
    "## Stages",
    STAGES.map((s) => `\`${s}\``).join(" > "), ""
  ].join("\n");
  files["CLAUDE.md"] = files["AGENTS.md"] = files["GEMINI.md"] = layer0;

  files["_config/zones-and-hazards.md"] = ["# Zones and hazards", "", "The zones you can see, the least clearance to see each, its hazard and the hazard competence it asks of anyone working there (level 1).", "",
    "| Zone | Name | Min clearance | Hazard | Competence |", "| --- | --- | --- | --- | --- |",
    ...zones.map((z) => `| ${z.id} | ${z.name} | ${z.clearance} | ${z.hazard} | ${src.hazardCompetence[z.hazard] || "none"} |`), "",
    "A zone above your clearance is not listed, and neither is anything in it. Assigned work there grants sight of that job only (`stages/02-plan/CONTEXT.md`).", ""].join("\n");

  files["_config/clearance.md"] = ["# Clearance", "", `Five levels, lowest first: ${CLEARANCES.join(", ")}. Each sees its own level and below.`, "",
    "| Role | Clearance |", "| --- | --- |", ...src.roles.map(([r, c]) => `| \`${r}\` | ${c} |`), "",
    "- An object in a zone above the viewer is not shown.",
    "- An object naming an audience is shown only to the people on it and to managers.",
    "- Assignment grants sight: a person given work in a zone above them sees that work order, its asset, the zone and the asset's open permit and isolation points, until the work order ends. Only a person at supervisor or above gives that grant.",
    "- A job's step records are seen by the person who did it and the managers, and also by their supervisor and the engineers for a work-order job, or by the project owner for a project job; a chat by its members and the managers.", ""].join("\n");

  files["_config/competence.md"] = ["# Competence", "",
    "A job asks two things of the person doing it, checked when the job is scheduled and when it starts:",
    "1. The trade of the asset, at level 2 (level 3 for a P1): `trade:<trade>`.",
    `2. The zone's hazard competence, at level 1:${hazards.filter((h) => src.hazardCompetence[h]).map((h) => ` ${h} needs \`${src.hazardCompetence[h]}\`;`).join("") || " none in your zones;"} other hazards ask for none beyond the trade.`, "",
    "| Asset family | Trade |", "| --- | --- |", ...Object.entries(src.trades).sort().map(([t, tr]) => `| ${words(t)} | ${tr} |`), "| raw-water sampling round | no trade |", "| any other | fitter |", "",
    `- Verifying an isolation: a second person, at supervisor or above, in one of these roles: ${src.verifiers.map((r) => `\`${r}\``).join(", ")}.`,
    "- Proposing a procedure or context pack version: an engineer holding `c-author`.",
    "- A refusal names the competence missing, never the person.", ""].join("\n");

  files["_config/permits-and-isolation.md"] = ["# Permits and isolation", "",
    "- Permit kinds: general, electrical, chemical, confined space.",
    "- One open permit per asset. Two open on one asset is a clash: no step unlocks until one closes.",
    "- An intrusive step is locked until the permit is open and every point on the asset's isolation list is applied and verified.",
    "- The person who applied an isolation never verifies it; a second person does.",
    `- Agents (\`permit-holder\`): ${src.constraints.find((c) => c.id === "permit-holder")?.text ?? ""}`,
    `- ${CLOSE_PERMIT}`, "",
    "## Who does what", ...["request_permit", "open_permit", "record_isolation", "verify_isolation", "close_permit"].map(who), ""].join("\n");

  const fw = [...new Set(src.frameworks.filter((f) => !f.zoneId || sees(f.zoneId)).map((f) => f.framework))];
  files["_config/compliance.md"] = ["# Compliance", "", "Site requirements (simplified Blue Drop, SANS 241 and Reg. 3630 criteria):", "",
    ...src.requirements.filter((r) => sees(r.id)).map((r) => `- ${r.id} (${r.framework}): ${r.criterion}`), "",
    fw.length ? `Project requirements also follow: ${fw.join(", ")}. Read them per project with \`project_status\`.` : "Read project requirements per project with `project_status`.", "",
    "- A requirement is met only with cited evidence: a sample, a certificate, a document.",
    "- Submitting a compliance pack is a manager's, by hand.", ""].join("\n");

  files["_config/hard-constraints.md"] = ["# Hard constraints", "", "Every agent inherits these; none can be removed. A persona answers to them too.", "",
    ...src.constraints.map((c) => `- \`${c.id}\`: ${c.text}`), "",
    "A write that breaks one is refused or capped to a proposal, and the breach is recorded against the agent.", ""].join("\n");

  for (const p of PERSONAS) {
    const d = PERSONA[p];
    files[`personas/${p}/AGENT.md`] = [OPENING, "", `# ${d.title}`, "", `Mapped roles: ${d.roles.map((r) => `\`${r}\``).join(", ")}.`, "", `When to use: ${d.when}`, "",
      "## Tools, in this order", ...d.tools.map((t, i) => `${i + 1}. \`${t}\`: ${TOOL_ROUTES[t]}`), "",
      "## Rules it answers to",
      `- Hard constraints (\`_config/hard-constraints.md\`): ${src.constraints.map((c) => `\`${c.id}\``).join(", ")}.`,
      "- Verifier rule: an isolation counts only when a second person has verified it (`_config/permits-and-isolation.md`).",
      "- Competence: trade and zone hazard competence for any job it plans or checks (`_config/competence.md`).",
      "- Clearance: it reads only what the signed-in person sees (`_config/clearance.md`).", "",
      "## Agents it mirrors", ...d.agents.filter((n) => agents.has(n)).map((n) => `- ${n}: ${agents.get(n).purpose}.`), "",
      "## Output contract", d.output, "Every fact carries its cite in [brackets], per factual sentence; a cite on a later sentence does not cover an earlier one: the opening or summary sentence, each sentence of a bullet or table row, a computed estimate and each proposal included. Changes are proposals for a person; say which role approves.", ""].join("\n");
    files[`personas/${p}/CONTEXT.md`] = [`# ${d.title}: context`, "", "## Questions it handles", ...d.asks.map((q) => `- ${q}`), "",
      "## Read on entry", ...d.stages.map((s) => `- \`stages/${s}/CONTEXT.md\`: ${STAGE[s].title.toLowerCase()}`), ...d.skills.map((s) => `- \`skills/${s}.md\``), "",
      "Stop reading when the question is answered; go to `_config/` only for the rule you need.", ""].join("\n");
  }

  STAGES.forEach((s, i) => {
    const d = STAGE[s], readers = PERSONAS.filter((p) => PERSONA[p].stages.includes(s));
    files[`stages/${s}/CONTEXT.md`] = [`# Stage ${i + 1}: ${d.title}`, "", `Work order state: ${d.state}. Lifecycle: requested > scheduled > in_progress > closed (or cancelled).`, "",
      `Entry: ${d.entry}`, "", "## What happens", ...d.does.map((x) => `- ${x}`), "", "## Actions", ...d.actions.map(who), "",
      `Exit: ${d.exit}`, d.next ? `Next: \`stages/${d.next}/CONTEXT.md\`.` : "This is the last stage.", "",
      `Read by: ${readers.map((p) => PERSONA[p].title.toLowerCase()).join(", ")}.`, ""].join("\n");
  });

  for (const s of SKILLS) {
    const d = SKILL[s];
    const procs = d.extra === "procedures" ? ["", "## Released procedures", ...src.procedures.filter((x) => sees(x.id)).map((x) => `- ${x.title}, v${x.version} (${x.id})`)] : [];
    files[`skills/${s}.md`] = [`# Skill: ${d.title}`, "", ...d.steps.map((x, i) => `${i + 1}. ${x}`), ...procs, ""].join("\n");
  }
  files[RIVERBEND_PATH] = RIVERBEND;
  // cited by its pack path: the AgentRelease behind it stays out of an outside role's view (OPEN_TYPES), the file does not
  for (const a of src.agentSkills ?? []) files[`agents/${a.slug}.md`] = `${a.agent}, release v${a.version} — Riverbend's own instructions for this agent. Cite as [pack:agents/${a.slug}.md].

${a.skill}`;
  return Object.fromEntries(packPaths(src).map((p) => [p, files[p]]));
}

const seer = (ont, viewer) => { const v = ont.view(viewer); return (id) => !!v.get(id); };
export const buildPack = (ont, viewer) => renderPack(packSources(ont), seer(ont, viewer));
export const packHash = (files) => createHash("sha256").update(JSON.stringify(files)).digest("hex");
const released = (ont) => ont.list("ContextPack", (p) => p.state === "released")[0] || null;

// The pack every works starts with, released as seeded procedures are: built from the seed's sources, at a fixed time and
// id, with no random draw, so no other seed id moves. Laid down once, after changes are tracked, so the saved state keeps
// the hash it was released with and a later wording change shows it behind (src/system.mjs).
export function seedContextPack(ont) {
  const sources = packSources(ont), at = "2025-02-01T00:00:00Z";
  ont.upsert({ id: "CTX-v1", type: "ContextPack", version: 1, hash: packHash(renderPack(sources, seer(ont, REF_VIEWER))), state: "released", minClearance: "engineer", sources, basedOn: null, proposedBy: null,
    releasedBy: "P-001", releasedAt: at, reason: "Initial pack", created: at, prov: { source: "CONFIG", source_uri: "synth://config/CTX-v1", source_version: "v1", extracted_at: at, confidence: 1 } });
}

const narrow = (files, persona, path) => {
  if (persona && !PERSONAS.includes(persona)) throw Object.assign(new Error(`persona is one of ${PERSONAS.join(", ")}`), { status: 400 });
  let out = persona ? Object.fromEntries(Object.entries(files).filter(([p]) => !p.startsWith("personas/") || p.startsWith(`personas/${persona}/`))) : files;
  if (path != null) {
    if (!Object.hasOwn(out, path)) throw Object.assign(new Error(`${String(path).slice(0, 80)} not found`), { status: 404, code: -32002 });
    out = { [path]: out[path] };
  }
  return out;
};

// The latest draft, as its reviewer reads it before release: its own stored sources (never the live graph), through the
// reader's view, every file headed as a draft. Engineers and above see a draft; never served to assistants.
export const DRAFT_HEAD = "# DRAFT \u2014 not released";
// a draft older than the released version can't be released, so it is not offered
const latestDraft = (ont, viewer) => { const v = released(ont)?.version ?? 0; return ont.view(viewer).list("ContextPack", (p) => p.state === "draft" && p.version > v).sort((a, b) => b.version - a.version)[0] || null; };
export function draftView(ont, viewer, { persona = null, path = null } = {}) {
  const d = latestDraft(ont, viewer);
  if (!d) throw Object.assign(new Error("no draft context pack"), { status: 404 });
  const head = `${DRAFT_HEAD}\n\nContext pack v${d.version} as proposed, for review before release. Assistants are not served it.\n\n`;
  const files = Object.fromEntries(Object.entries(narrow(renderPack(d.sources, seer(ont, viewer)), persona, path)).map(([p, t]) => [p, head + t]));
  return { id: d.id, version: d.version, state: d.state, hash: draftHash(ont, d), files };
}
export const draftPack = (ont, viewer, opts) => draftView(ont, viewer, opts).files;
// What a release must match: the draft rendered for the reference viewer with today's wording.
export const draftHash = (ont, d) => packHash(renderPack(d.sources, seer(ont, REF_VIEWER)));

// Which version is served, and whether the KG has moved on since (a zone hazard, a procedure release): behind.
export function packStatus(ont) {
  const r = released(ont);
  if (!r) return { id: null, version: 0, state: "none", behind: null };
  return { id: r.id, version: r.version, state: r.state, behind: packHash(buildPack(ont, REF_VIEWER)) !== r.hash };
}

// What a viewer is served: only ever the released pack, rendered through their view (these files instruct an AI, so the
// release gate holds on every surface). persona narrows to layer 0, _config, stages, skills and that persona; path picks one file,
// a vendored manufacturing file too (only by path: they are long).
export function servedPack(ont, viewer, { persona = null, path = null } = {}) {
  if (persona && !PERSONAS.includes(persona)) throw Object.assign(new Error(`persona is one of ${PERSONAS.join(", ")}`), { status: 400 });
  const r = released(ont), st = packStatus(ont);
  if (!r) throw Object.assign(new Error("no context pack is released"), { status: 404, code: -32002 });
  const files = renderPack(r.sources, seer(ont, viewer));
  return { version: st.version, state: st.state, behind: st.behind, files: narrow(path == null ? files : { ...files, ...VENDORED }, persona, path) };
}

// The Agents panel's controls: the draft waiting for release (engineer and above see it) with what it changes against
// the released pack and the hash a release must match, whether this person may propose (engineer with a current c-author)
// and release (manager, by hand, with a draft waiting).
export function packControls(ont, viewer, now) {
  const d = latestDraft(ont, viewer), r = released(ont);
  const may = (a) => rank(viewer?.clearance) >= rank(ACTIONS[a].minClearance);
  const author = !!viewer?.id && ont.list("Competency", (c) => c.personId === viewer.id && c.competency === "c-author" && competenceCounts(c, String(now).slice(0, 10))).length > 0;
  const diff = () => {
    const a = r ? renderPack(r.sources, seer(ont, viewer)) : {}, b = renderPack(d.sources, seer(ont, viewer));
    return { changed: Object.keys(b).filter((p) => p in a && a[p] !== b[p]), added: Object.keys(b).filter((p) => !(p in a)), removed: Object.keys(a).filter((p) => !(p in b)) };
  };
  return { draft: d ? { id: d.id, version: d.version, reason: d.reason, hash: draftHash(ont, d), ...diff() } : null, mayPropose: may("propose_context_pack") && author, mayRelease: may("release_context_pack") && !!d };
}

// MCP resources provider for packages/core/mcp-server.mjs: { list(viewer), read(uri, viewer) }.
export const contextResources = (ont) => ({
  list: (viewer) => (!released(ont) ? [] : Object.keys(servedPack(ont, viewer).files)).map((p) => ({ uri: `${URI}${p}`, name: p, mimeType: "text/markdown" })),
  read: (uri, viewer) => {
    const p = typeof uri === "string" && uri.startsWith(URI) ? uri.slice(URI.length) : null;
    if (p == null) throw Object.assign(new Error("resource not found"), { code: -32002 });
    return { contents: [{ uri, mimeType: "text/markdown", text: servedPack(ont, viewer, { path: p }).files[p] }] };
  }
});

// The same files as a KG tool, for clients that ignore MCP resources.
export const getContextTool = (ont) => ({
  name: "get_context",
  description: `This plant's context pack (ICM): CLAUDE.md is the map and house rules; personas/<persona>/AGENT.md says how a way of working runs; stages, _config and skills hold the rules. persona (${PERSONAS.join(", ")}) narrows the files; path returns one file. Rendered for you: it never widens what you can see.`,
  inputSchema: { type: "object", properties: { persona: { type: "string", enum: PERSONAS }, path: { type: "string" } }, required: [], additionalProperties: false },
  run: async (input, viewer) => servedPack(ont, viewer, { persona: input?.persona ?? null, path: input?.path ?? null })
});
