// Site Agent in the 3D plant twin: asked about an incident, it reads live data and documents through the KG tools,
// briefs the operator, and names the place so the camera can fly there. With Claude it runs a tool loop over the
// asker's tools; without it (or when the call fails) it briefs from the best-matching active alert.
// Inference is cross-border and disclosed under POPIA s72 (NVT-PROJ-BBR-ARC-001 §4); the people tool is never offered.
import { llmEnabled, llmModel, claudeClient, requestExtras } from "@novatek/core/llm.mjs";
import { toolsFor, PRIVATE, forClaude } from "./kg/tools.mjs";
import { currentPlantModel } from "./plant.mjs";
import { projectIndicators } from "./project-indicators.mjs";
import { projectsAsked, AGENT_SPECS } from "./agents.mjs";
import { PERSONA, getContextTool } from "./context-pack.mjs";
import { writeSnapshot } from "./project-snapshot.mjs";
import { answerEvidence, writeAnswer, audienceOf } from "./answer-evidence.mjs";
import { ARTIFACT_KINDS } from "./boards.mjs";
import { ASSESS_KINDS } from "./assess.mjs";
import { specFor } from "@novatek/core/harness.mjs";
import { costOf } from "@novatek/core/spend.mjs";

const MAX_TURNS = 8;
// asks to the Site Agent per person per day, a cost guard counted like the board cap (board-agent.mjs ASK_LIMIT)
export const SITE_AGENT_DAILY = 30;
export const SITE_AGENT_CAP_REFUSAL = `You have asked the Site Agent ${SITE_AGENT_DAILY} times today; you can ask again tomorrow.`;
// specialists one ask may hand work to, code-routed and Claude-chosen together (floor story design §2)
export const MAX_DELEGATIONS = 4;
const SEVERITY = { high: 3, medium: 2, low: 1 };
const ITEM_TYPES = new Set(["Structure", "MachinePlacement", "Valve"]);
// On a board (plan phase 4, ruling 32): the model proposes cards; the board agent checks and places them.
const PUT_ON_BOARD = { name: "put_on_board", description: "Put cards on this board with your reply: a document (doc), a trend of 1 to 4 sensors, a spec or figure of one asset, a 3D view of plant items, a record, a P&ID sheet or CAD drawing, or one assessment; when asked to brainstorm, ideas (idea: title, text citing its evidence, takes, approverRole).",
  input_schema: { type: "object", required: ["cards"], additionalProperties: false, properties: { cards: { type: "array", items: { type: "object", required: ["kind"], additionalProperties: false, properties: {
    kind: { enum: ["doc", ...ARTIFACT_KINDS.filter((k) => k !== "answer")] }, ids: { type: "array", items: { type: "string" } }, window: { enum: ["4h", "24h", "7d"] },
    sheet: { type: "string" }, text: { type: "string" }, title: { type: "string" }, takes: { type: "string" }, approverRole: { type: "string" }, assess: { enum: ASSESS_KINDS.filter((k) => k !== "rca") } } } } } } };
// Permit mode: a permit-to-work ask may keep one permit draft, held to source or silence by the draft_document action
export const isPermitAsk = (question) => /\b(permits?|ptw|permit[- ]to[- ]work|isolations?|lock[- ]?out)\b/i.test(String(question));
const PERMIT_PROMPT = `
When the person asks for a permit-to-work draft, call draft_document once with kind permit: one requirement per line, each line ending with the cite of the clause or record it rests on. A line without a source is not written, and the tool result says which. Then reply in at most four sentences: what the draft covers, which lines were not written for want of a source, and its draft id in square brackets.`;
// Quality mode (2026-11-28): a question in a quality lead's words, or asked by someone in a Quality persona role, gets the
// persona and the vendored NCR / root-cause / CAPA skills (through get_context) and may keep one document as a draft
const QUALITY_WORDS = /\b(quality|ncrs?|non-?conformanc\w*|capa|8d|root cause|sans ?241|blue drop|complian\w*|exceed\w*|off-spec|calibrat\w*|samples?|lab|audit\w*)\b/i;
export const isQuality = (ont, viewer, question) => QUALITY_WORDS.test(String(question)) || PERSONA.quality.roles.includes(ont.get(viewer?.id)?.role);
// the agents that own standing quality work, in their own catalogue words, so this text cannot drift from what they do
const OWNERS = [...PERSONA.quality.agents, "Root Cause"].map((n) => AGENT_SPECS.find((s) => s.name === n)).filter(Boolean)
  .map((s) => `${s.name} (${s.purpose.charAt(0).toLowerCase()}${s.purpose.slice(1)}; ${s.trigger.every ?? `on ${String(s.trigger.on).toLowerCase()}`})`).join("; ");
const QUALITY_PROMPT = `
This is a quality question: work as the Quality persona. First read its way of working with get_context, path personas/quality/AGENT.md. To write a nonconformance report, a root cause and CAPA (8D) or both, read skills/manufacturing/RIVERBEND.md, then that skill's SKILL.md (skills/manufacturing/ncr-writeup, root-cause-capa or inspection-to-capa) and only the reference it names. Where a skill and these rules disagree, these rules win, and nothing is written to an outside system or register.
Standing quality work belongs to agents you do not run: ${OWNERS}. When the question is one of theirs, say which agent owns it and what it does, then answer from what the tools show.
A quality answer may run to ten sentences: each finding against its limit or requirement, with the reading, sample or document cited.
When the person asks for a document (an NCR, a CAPA or 8D, a quality report), call draft_document once with the whole document in markdown, every fact cited as in a reply. It is kept as a draft for the person on the Work page; a person submits it, never you. Then reply in at most four sentences: what the draft concludes, what it could not find, and its draft id in square brackets.`;
const DRAFT_DOCUMENT = { name: "draft_document", description: "Keep one quality document as a draft for the person who asked, to review and submit themselves: an NCR, a CAPA or 8D, or a quality report, or a permit-to-work draft (kind permit), every line ending with its cite. body is the whole document in markdown with its cites; aboutId is the id of the object it is about, if one.",
  input_schema: { type: "object", required: ["kind", "title", "body"], additionalProperties: false, properties: { kind: { enum: ["ncr", "capa", "8d", "report", "permit"] },
    title: { type: "string", maxLength: 200 }, body: { type: "string", maxLength: 20000 }, aboutId: { type: "string" } } } };

// a proposal keeps only its own keys, each a string (ids a list of at most 20 strings)
const proposal = (c) => Object.fromEntries(["kind", "ids", "window", "sheet", "text", "assess", "title", "takes", "approverRole"].flatMap((k) =>
  k === "ids" ? (Array.isArray(c[k]) && c[k].every((x) => typeof x === "string") ? [[k, c[k].slice(0, 20)]] : []) : typeof c[k] === "string" ? [[k, c[k]]] : []));

// Plant-model item ids (what the 3D view frames) for any mix of item, asset, position, sensor, geometry or zone ids and
// tags, keeping only items the viewer may see. A thing with no item of its own falls back to its zone's structures.
export function plantFocus(ont, viewer, ids = []) {
  const view = ont.view(viewer), m = currentPlantModel(ont);
  if (!m) return [];
  const items = ont.list(null, (o) => o.modelId === m.id && ITEM_TYPES.has(o.type) && view.get(o.id));
  const out = new Set();
  for (const raw of ids) {
    const id = String(raw).split(/[@#]/)[0];
    const o = view.get(id) || view.list("Asset", (a) => a.positionTag === id)[0] || items.find((i) => i.tag === id);
    if (!o) continue;
    const asset = o.type === "Asset" ? o : o.assetId && view.get(o.assetId);
    const pos = asset ? asset.positionId : o.type === "Position" ? o.id : null;
    const hit = items.find((i) => i.id === o.id || (pos && i.positionId === pos));
    if (hit) { out.add(hit.id); continue; }
    const zone = o.type === "Zone" ? o.id : o.zoneId || asset?.zoneId || (o.anchor && view.get(o.anchor.geometryId)?.zoneId);
    for (const i of items) if (zone && i.type === "Structure" && i.zoneId === zone) out.add(i.id);
  }
  return [...out];
}

// a board cite as stored, so a raise or delete matches it exactly: [brd-12@C7] is BRD-12#c7 (review round 2)
// a stored snapshot or answer id is upper case throughout (PSN-PRJ-CL4-1, ANS-3)
export const canonCite = (c) => c.replace(/^(brd|bcm)-/i, (m) => m.toUpperCase()).replace(/^(psn|ans)-.*$/i, (m) => m.toUpperCase()).replace(/^(BRD-\d+)[@#](c\d+|conclusion)$/i, (m, b, p) => `${b}#${/^c\d/i.test(p) ? `c${Number(p.slice(1))}` : "conclusion"}`);
// every cite in the text, canonical: a bracket may hold several, [A, B], [A; B] or [A,B], as the grader reads them (review round 3)
export const citeIds = (text) => [...String(text).matchAll(/\[([^\]]{1,400})\]/g)].flatMap((x) => x[1].split(/[;,]\s*/)).map((c) => c.trim()).filter((c) => c && !/\s/.test(c)).map(canonCite);
// [cite] ids in the answer that resolve for the viewer, labelled for the UI; never a person (POPIA) or a notification,
// a chat, message or job only as the KG tools give it (G1a)
export function citationsIn(view, text) {
  const ids = [...new Set(citeIds(text))];
  return ids.filter((c) => { const o = view.get(c.split(/[@#]/)[0]); return o && !PRIVATE.has(o.type); }).map((c) => { const o = view.get(c.split(/[@#]/)[0]); return { id: c, label: o.title || o.name || o.heading || o.type }; });
}

// Code routing (floor story design §2): a KG id or asset tag in the question the asker can see goes to its specialists
// without asking Claude. An alert to Root Cause; an asset to Root Cause and Technician Copilot; a work order to Parts
// Readiness and Scheduler.
const ROUTES = {
  Alert: (id) => [{ agent: "Root Cause", scope: { alertId: id } }],
  Asset: (id) => [{ agent: "Root Cause", scope: { targetId: id } }, { agent: "Technician Copilot", scope: { assetId: id } }],
  WorkOrder: (id) => [{ agent: "Parts Readiness", scope: { workOrderId: id } }, { agent: "Scheduler", scope: { workOrderId: id } }]
};
export function routeByIds(ont, view, question) {
  const q = String(question), seen = new Set();
  const tokens = new Set([...citeIds(q), ...(q.match(/\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+\b|\bF\d\d\b/g) || [])]);
  return [...tokens].flatMap((t) => {
    const o = view.get(t.split(/[@#]/)[0]) || view.list("Asset", (a) => a.positionTag === t)[0];
    if (!o || seen.has(o.id) || !ROUTES[o.type]) return [];
    seen.add(o.id);
    return ROUTES[o.type](o.id);
  });
}

// The deterministic brief: the active alert the question best matches (else the most severe, said as such), its live
// readings, its place.
function alertBrief(ont, tel, viewer, question) {
  const view = ont.view(viewer), words = String(question).toLowerCase().match(/[a-z0-9-]{4,}/g) || [];
  const score = (a) => words.filter((w) => a.title.toLowerCase().includes(w)).length;
  const alerts = view.list("Alert", (a) => a.state === "active").sort((x, y) => score(y) - score(x) || (SEVERITY[y.severity] || 0) - (SEVERITY[x.severity] || 0));
  const a = alerts[0];
  if (!a) return { answer: "No active alerts you can see on the works right now.", citations: [], focus: [], model: false };
  const matched = score(a) > 0;
  const target = view.get(a.targetId);
  // a catchment detection reaches the works at the intake, so it is read against raw-water turbidity there
  const sensors = target?.type === "GeoDetection" ? ["SEN-RAW-turb"] : (a.evidence || []).concat(a.targetId || []).filter((id) => view.get(id)?.type === "Sensor");
  const lines = [`${matched ? "" : "No active alert you can see matches that. The most severe one is: "}${a.title} [${a.id}], ${a.severity} severity, raised ${String(a.at).slice(0, 16).replace("T", " ")}.`];
  for (const id of sensors) {
    const s = view.get(id), l = tel.latest(id);
    if (!s || !l) continue;
    const band = s.alarmHi != null && l.value > s.alarmHi ? `above its ${s.alarmHi} ${s.unit} alarm` : s.alarmLo != null && l.value < s.alarmLo ? `below its ${s.alarmLo} ${s.unit} alarm` : "inside its alarm band";
    const zone = view.get(s.zoneId);
    lines.push(`${s.name} (${s.tag || s.id}) reads ${l.value} ${s.unit} at ${l.at.slice(11, 16)}, ${band}${zone ? `, in ${zone.name}` : ""} [${id}].`);
  }
  const answer = lines.join("\n");
  return { answer, citations: citationsIn(view, answer), focus: plantFocus(ont, viewer, [a.assetId, ...sensors].filter(Boolean)), model: false };
}

const AREAS = { people: "People", plant: "Plant and process", procedures: "Procedures", compliance: "Compliance" };

// What the 3D view frames for a project: its targeted assets, its zones and what it takes out of service.
function projectFocus(ont, viewer, p) {
  const proj = ont.view(viewer).get(p.id);
  return plantFocus(ont, viewer, [...ont.view(viewer).links(p.id, { rel: "TARGETS", dir: "out" }).map((l) => l.to), ...(proj?.zoneIds || []), ...(proj?.takesOutOfService || []).map((t) => t.id)]);
}

// The deterministic project brief: the header line, then one line per area that is not green.
function projectBrief(ont, tel, viewer, question) {
  // a closed project is history, not what "how is the project going" means; the best title match leads, an id match beats any
  const words = [...new Set(String(question).toLowerCase().match(/[a-z]{5,}/g) || [])];
  const hits = (p) => words.filter((w) => p.title.toLowerCase().includes(w)).length + (String(question).includes(p.id) ? 99 : 0);
  const found = projectsAsked(ont.view(viewer), question).filter((p) => p.state !== "closed").sort((a, b) => hits(b) - hits(a) || String(a.start).localeCompare(String(b.start)));
  const ind = found[0] && projectIndicators(ont, tel, viewer, found[0].id);
  if (!ind) return null;
  const { milestones: m, spendZar, budgetZar, daysSinceReport } = ind.header, overdue = Array.isArray(m.overdue) ? m.overdue.length : m.overdue;
  const lines = [`${ind.title}: ${m.confirmed} confirmed of ${m.total} milestones, ${overdue} overdue; R ${spendZar} of R ${budgetZar}; last report ${daysSinceReport == null ? "none" : `${daysSinceReport} days ago`} [${ind.id}]`];
  for (const [k, a] of Object.entries(ind.areas)) {
    if (a.status === "green") continue;
    const cite = (a.items.find((i) => i.status !== "green") || a.items[0])?.cite;
    lines.push(`${AREAS[k]}: ${a.summary}${cite ? ` [${cite}]` : ""}`);
  }
  if (found.length > 1) lines.push(`Also matching: ${found.slice(1).map((p) => p.title).join(", ")}.`);
  const answer = lines.join("\n"), { id, title, header, areas } = ind;
  return { answer, citations: citationsIn(ont.view(viewer), answer), focus: projectFocus(ont, viewer, ind), model: false, project: { id, title, header, areas } };
}

// actions: the action service; with it a quality question may keep one document as a draft (as the Site Agent, for the asker)
// spend: the product spend meter ({ allow, record }); each Claude turn is checked against it first and recorded after
export function createSiteAgent({ ont, tel, tools, client = null, actions = null, runtime = null, spend = null }) {
  const system = (propose, quality = false, permit = false) => `You are the Site Agent in the 3D twin of the Riverbend water treatment works. The plant clock is ${tel.now()}: "now" means that time, and due or late is judged against it.
Investigate the operator's question with the tools: find the alert or reading it concerns, check the live data around it, and read the relevant documents.${propose ? "" : "\nCall show_on_map once with the ids of the place it concerns (assets, positions, sensors or zones), so the 3D view flies there."}
Then brief the operator: what happened, where, what the readings show, and what to check first. At most six short sentences of plain prose, for maintenance answers and the alerts summary too: no headings, no bullet lists; name a permit, spares or safety gap only when it blocks the first check.
For any maintenance question about an asset (its job, specs, parts and stock, history, safety or procedure), call asset_context first with its tag or id; it holds the confirmed bands, stock, past as-found readings and the procedure's steps. For a past job, say what was found and who did it by role (asFound.by), never by name. For a permit, count the asset's own permit and every open zone or project permit that covers it (safety.zonePermits); a kind of plant ("the clarifier") means every asset of that kind. An open permit past its expiry (safety.expiredPermits) covers nothing: the work it was for waits until it is renewed or closed, but other work in its zone is not banned because of it.
To summarise today's alerts: call events for the alerts, rank the active ones by priority, read the live readings of the top one's sensors with readings, then brief in at most six sentences with no opening line: one sentence per active alert with its cite, at most four (with more, the fourth also says how many others), one sentence for the top alert's readings with their cites, and a last sentence on what to check first.
For a question about a maintenance project: call project_status and read its latest progress report with documents (aboutId = the project),${propose ? "" : " call show_on_map with the project's assets or zones,"} then brief: progress against milestones, each area that is not green, and what to check first. At most eight sentences.
Cite every fact in square brackets with the cite field of the tool item it came from, for example [SEN-RAW-turb], per factual sentence; a cite on a later sentence does not cover an earlier one. Put it at the end of the very sentence it supports: the opening sentence, a bullet's lead sentence and a computed estimate (a slope, a time to alarm: cite the readings or items it comes from) are facts too. Cite the plant time as [plant time ${String(tel.now()).slice(0, 16).replace("T", " ")}]. A "no record found" cites the object or asset that was searched. Cite only what the tools returned.
If a few searches find nothing, stop and say you cannot find it among what you can see; do not guess.
Boards are where people worked a problem together: documents also finds a board's conclusion [<boardId>#conclusion], its notes [<boardId>#<cardId>] and its comments [<commentId>]; a conclusion is what the people on that board decided, and anything marked archived is history (tried or dropped), not the current state.${propose ? "\nOn this board you may also call put_on_board when the person asks for a document, a chart or evidence on the canvas; keep your reply short and say what you put there. Only say you put something on the board if you proposed it with put_on_board in this turn; say what is already on the board as already there." : ""}${quality ? QUALITY_PROMPT : ""}${permit ? PERMIT_PROMPT : ""}`;

  // the specialists Claude may pick: delegable cards only, never a studio agent (it runs as its builder)
  const delegable = () => runtime.specs().filter((s) => s.delegable && !specFor(ont, s.name)?.builderId);

  async function claudeBrief(question, viewer, preface, propose, scrub, runId) {
    // an injected client (tests) is first-party shaped; otherwise the configured provider's
    const c = client ? { client, model: llmModel(), provider: "anthropic" } : await claudeClient();
    if (!c) return null;
    // a board ask has its own flow (put_on_board), so quality mode is for the Ask page and the plant
    const quality = !propose && isQuality(ont, viewer, question), permit = !propose && isPermitAsk(question), drafting = (quality || permit) && !!actions && !!viewer?.id;
    const mine = [...toolsFor(tools, viewer).filter((t) => t.name !== "people" && t.name !== "cypher"), ...(quality ? [getContextTool(ont)] : [])];
    // read: every record with an audience a tool handed Claude this turn, cited or not (G1a review, C1 and C2)
    let shown = [], project = null;
    const read = new Set();
    const proposals = [], drafts = [];
    // delegation needs this ask's run to hang its children off: a recorded ask, never a board turn
    let delegations = 0;
    const contextId = runId && (runtime?.getRun(runId)?.contextId ?? runId);
    const shortlist = runtime && runId ? delegable() : [];
    // a delegated run: preview, as the asker, under this ask's run; its result is read back through the asker's view, and
    // its id joins what was read, so its audience narrows the stored answer (floor story design §2)
    const delegate = (input) => {
      const name = String(input?.agent ?? "").slice(0, 80), spec = shortlist.find((x) => x.name === name);
      if (!spec) return { agent: name, refused: "not a specialist the Site Agent may delegate to" };
      const scope = Object.fromEntries(spec.scopeKeys.filter((k) => typeof input.scope?.[k] === "string" && input.scope[k]).map((k) => [k, input.scope[k].slice(0, 80)]));
      if (!Object.keys(scope).length) return { agent: name, refused: `scope needs one of: ${spec.scopeKeys.join(", ")}` };
      if (delegations >= MAX_DELEGATIONS) return { agent: name, refused: "delegation limit" };
      delegations++; // counted before the run, so calls in one turn cannot pass the cap together
      const view = ont.view(viewer), hidden = Object.values(scope).filter((id) => !view.get(id));
      const opts = { actingUser: viewer, scope, chain: false, preview: true, trigger: { kind: "orchestrator", from: runId }, contextId, audience: [viewer.id] };
      let run;
      // a scope the asker cannot see is refused on the record, in the same words whether it is hidden or does not exist
      if (hidden.length) { run = runtime.open(name, opts); run.refusals.push({ action: "scope", reason: `${name} cannot see ${hidden.join(", ")} as you.` }); runtime.close(run, { status: run.status === "running" ? "completed" : run.status }); }
      else run = runtime.run(name, opts);
      read.add(run.id);
      const r = view.get(run.id);
      if (!r) return { runId: run.id, agent: name, state: run.state, refused: "its result is not readable as you" };
      const pub = (id) => { const o = view.get(String(id).split(/[@#]/)[0]); return o && !PRIVATE.has(o.type); };
      const refused = ["REJECTED", "FAILED"].includes(r.state) ? r.refusals[0]?.reason || r.error || r.reasoning[0] || r.state : null;
      return {
        runId: r.id, agent: r.agent, state: r.state,
        // an output that is not an action (an insight) keeps its fields as data, so Claude can read what it found
        outputs: r.outputs.map((o) => (o.action ? { action: o.action, status: o.status, ...(o.wouldBe && { wouldBe: o.wouldBe }) } : { action: o.kind ?? null, status: o.status ?? "done", data: o })),
        reasoning: r.reasoning, cites: [...new Set([...r.artifacts.flatMap((a) => a.metadata.cites), ...r.sources.map((x) => x.id)])].filter(pub).slice(0, 20), ...(refused && { refused })
      };
    };
    const defs = [...mine.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema })), ...(drafting ? [DRAFT_DOCUMENT] : []),
      // a board has no flying 3D view: offering show_on_map there let Claude claim the view moved
      ...(propose ? [PUT_ON_BOARD] : [{ name: "show_on_map", description: "Fly the 3D view to these objects: ids of assets, positions, sensors, zones or plant items.", input_schema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"], additionalProperties: false } }]),
      ...(shortlist.length ? [{ name: "delegate", description: `Hand part of the case to a specialist agent. It runs as the person asking, in preview (nothing is applied), and returns its run id, state, would-be outputs, reasoning and cites; cite its runId and those ids. A refusal is final: report it, never route around it. At most ${MAX_DELEGATIONS} per question, counting the ones already made. Specialists: ${shortlist.map((x) => `${x.name} (scope: ${x.scopeKeys.join(" or ")}): ${x.whenToUse}`).join(" ")}`,
        input_schema: { type: "object", required: ["agent", "scope", "why"], additionalProperties: false, properties: { agent: { enum: shortlist.map((x) => x.name) }, scope: { type: "object", description: "The specialist's scope keys, each a KG id." }, why: { type: "string" } } } }] : [])];
    const messages = [{ role: "user", content: scrub(preface ? `${preface}\n\nQuestion: ${question}` : question) }];
    // code routing runs before Claude: its results reach Claude as the delegate tool's results
    const routed = shortlist.length ? routeByIds(ont, ont.view(viewer), question).slice(0, MAX_DELEGATIONS) : [];
    if (routed.length) {
      const uses = routed.map((x, i) => ({ type: "tool_use", id: `routed_${i}`, name: "delegate", input: { ...x, why: "The question names it." } }));
      messages.push({ role: "assistant", content: uses }, { role: "user", content: uses.map((u) => ({ type: "tool_result", tool_use_id: u.id, content: scrub(JSON.stringify(delegate(u.input))) })) });
    }
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      // the last turn must answer with what it has, never end on a tool call
      const last = turn === MAX_TURNS - 1;
      if (last) messages.at(-1).content.push({ type: "text", text: "No more tool calls are allowed. Write the brief now from what you have." });
      // at the monthly cap the ask answers deterministically (spend: packages/core/spend.mjs)
      if (spend && !spend.allow("claude")) return null;
      const r = await c.client.beta.messages.create({ model: c.model, max_tokens: 8000, ...requestExtras(c.provider), output_config: { effort: "low" }, system: system(propose, quality, permit), tools: defs, messages, ...(last ? { tool_choice: { type: "none" } } : {}) });
      spend?.record({ kind: "claude", usd: costOf(r.usage) });
      if (r.stop_reason === "refusal") return null;
      messages.push({ role: "assistant", content: r.content });
      if (r.stop_reason !== "tool_use") {
        const answer = r.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
        if (!answer) return null;
        return { answer, citations: citationsIn(ont.view(viewer), answer), focus: shown.length || !project ? shown : projectFocus(ont, viewer, project), model: true, read: [...read], ...(project && { project }), ...(propose && { proposals }), ...(drafts.length && { drafts }) };
      }
      const results = await Promise.all(r.content.filter((b) => b.type === "tool_use").map(async (b) => {
        if (b.name === "show_on_map") {
          const ids = Array.isArray(b.input?.ids) ? b.input.ids : [];
          shown = plantFocus(ont, viewer, ids);
          // the ids it could not place are said, so the model and the operator know what the map leaves out (fix wave 1, T4)
          const missed = ids.filter((id) => !plantFocus(ont, viewer, [id]).length).map((id) => String(id).slice(0, 80));
          return { type: "tool_result", tool_use_id: b.id, content: shown.length ? scrub(`Showing: ${shown.map((id) => ont.get(id).name).join("; ")}.${missed.length ? ` Not on the plant map: ${missed.join(", ")}.` : ""}`) : "None of those are on the plant map; try an asset, sensor or zone id.", is_error: !shown.length };
        }
        // it says only how many it holds, never whether an id exists or is visible
        if (propose && b.name === "put_on_board") {
          for (const c of Array.isArray(b.input?.cards) ? b.input.cards : []) if (proposals.length < 4 && c && typeof c === "object" && typeof c.kind === "string") proposals.push(proposal(c));
          const n = proposals.length;
          return { type: "tool_result", tool_use_id: b.id, content: `Noted ${n} card${n === 1 ? "" : "s"}; the board checks each at its level and places them after your reply.` };
        }
        // one draft per answer, private to the asker (it quotes what Claude read for them) and theirs to submit
        if (drafting && b.name === "draft_document") {
          if (drafts.length) return { type: "tool_result", tool_use_id: b.id, content: `Already kept as draft [${drafts[0]}]; one draft per answer.`, is_error: true };
          const { kind, title, body: text, aboutId } = b.input ?? {};
          const out = actions.invoke({ action: "draft_document", params: { kind: kind === "permit" ? "permit" : `quality-${kind}`, title, body: text, ...(aboutId ? { aboutId } : {}), audience: [viewer.id], data: { onBehalfOf: viewer.id } },
            actor: { kind: "agent", id: "Site Agent", clearance: viewer.clearance, onBehalfOf: viewer.id }, autonomy: "draft" });
          if (out.status !== "done") return { type: "tool_result", tool_use_id: b.id, content: `Not kept: ${String(out.reason).slice(0, 200)}`, is_error: true };
          drafts.push(out.decision.objects[0]);
          const lines = ont.get(drafts[0])?.data?.notWritten ?? [];
          return { type: "tool_result", tool_use_id: b.id, content: `Kept as draft [${drafts[0]}] on the Work page, for the person to review and submit.${lines.length ? ` Not written: no source (${lines.length}): ${lines.join(" | ")}` : ""}` };
        }
        if (shortlist.length && b.name === "delegate") return { type: "tool_result", tool_use_id: b.id, content: scrub(JSON.stringify(delegate(b.input))) };
        const t = mine.find((x) => x.name === b.name);
        if (!t) return { type: "tool_result", tool_use_id: b.id, content: `Unknown tool: ${b.name}`, is_error: true };
        try {
          const out = await t.run(b.input, viewer, read);
          if (b.name === "project_status" && out?.found) project = { id: out.id, title: out.title, header: out.header, areas: out.areas };
          return { type: "tool_result", tool_use_id: b.id, content: scrub(JSON.stringify(out)) };
        }
        catch (e) { return { type: "tool_result", tool_use_id: b.id, content: `${b.name} failed: ${String(e?.message).slice(0, 200)}`, is_error: true }; }
      }));
      messages.push({ role: "user", content: results });
    }
    return null;
  }

  // record: false (a board ask) writes no snapshot, Answer or evidence: the caller stores the answer itself
  // propose: true (a board ask) offers put_on_board and returns its proposals, an empty list when Claude didn't answer
  // scrub: applied to all Claude reads, the first message and each tool result; by default the withholder and the
  // unnamer at the asker's view (Phase E review 2, K1), a board ask passes its own
  // runId: the AgentRun this ask is recorded on; with a runtime, delegated runs hang off it (floor story plan, Task 3)
  async function ask({ question, viewer, preface = null, record = true, propose = false, scrub = forClaude(ont, ont.view(viewer)), runId = null }) {
    let r = null;
    if (client || llmEnabled()) {
      try { r = await claudeBrief(question, viewer, preface, propose, scrub, runId); }
      catch (e) { console.warn(`[site-agent] ${e?.status ? `API error ${e.status}` : e?.message}; using the fallback brief`); }
    }
    r ??= projectBrief(ont, tel, viewer, question) || alertBrief(ont, tel, viewer, question);
    if (propose) r.proposals ??= [];
    // what Claude read stays server-side: it sets the stored outputs' audience, never goes back to the asker
    const read = r.read ?? [];
    delete r.read;
    if (!record) return r;
    const audience = audienceOf(ont, [...read, ...r.citations.map((c) => c.id)]);
    if (r.project) r.changed = writeSnapshot(ont, viewer, r.project, { brief: r.answer, citations: r.citations, model: r.model ? llmModel() : null, at: tel.now(), audience }).changed;
    r.answerId = writeAnswer(ont, viewer, { answer: r.answer, citations: r.citations, model: r.model ? llmModel() : null, audience, read }, tel.now()).id;
    r.sources = answerEvidence(ont, tel, viewer, r.citations);
    return r;
  }

  return { ask };
}
