// Site Agent in the 3D plant twin: asked about an incident, it reads live data and documents through the KG tools,
// briefs the operator, and names the place so the camera can fly there. With Claude it runs a tool loop over the
// asker's tools; without it (or when the call fails) it briefs from the best-matching active alert.
// Inference is cross-border and disclosed under POPIA s72 (NVT-PROJ-BBR-ARC-001 §4); the people tool is never offered.
import { llmEnabled, llmModel, claudeClient, requestExtras } from "./llm.mjs";
import { toolsFor, PRIVATE, forClaude } from "./kg/tools.mjs";
import { currentPlantModel } from "./plant.mjs";
import { projectIndicators } from "./project-indicators.mjs";
import { projectsAsked } from "./agents.mjs";
import { writeSnapshot } from "./project-snapshot.mjs";
import { answerEvidence, writeAnswer, audienceOf } from "./answer-evidence.mjs";
import { ARTIFACT_KINDS } from "./boards.mjs";
import { ASSESS_KINDS } from "./assess.mjs";

const MAX_TURNS = 8;
const SEVERITY = { high: 3, medium: 2, low: 1 };
const ITEM_TYPES = new Set(["Structure", "MachinePlacement", "Valve"]);
// On a board (plan phase 4, ruling 32): the model proposes cards; the board agent checks and places them.
const PUT_ON_BOARD = { name: "put_on_board", description: "Put cards on this board with your reply: a document (doc), a trend of 1 to 4 sensors, a spec or figure of one asset, a 3D view of plant items, a record, a P&ID sheet or CAD drawing, or one assessment.",
  input_schema: { type: "object", required: ["cards"], additionalProperties: false, properties: { cards: { type: "array", items: { type: "object", required: ["kind"], additionalProperties: false, properties: {
    kind: { enum: ["doc", ...ARTIFACT_KINDS.filter((k) => k !== "answer")] }, ids: { type: "array", items: { type: "string" } }, window: { enum: ["4h", "24h", "7d"] },
    sheet: { type: "string" }, text: { type: "string" }, assess: { enum: ASSESS_KINDS.filter((k) => k !== "rca") } } } } } } };
// a proposal keeps only its six keys, each a string (ids a list of at most 20 strings)
const proposal = (c) => Object.fromEntries(["kind", "ids", "window", "sheet", "text", "assess"].flatMap((k) =>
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

export function createSiteAgent({ ont, tel, tools, client = null }) {
  const system = (propose) => `You are the Site Agent in the 3D twin of the Riverbend water treatment works. The plant clock is ${tel.now()}: "now" means that time, and due or late is judged against it.
Investigate the operator's question with the tools: find the alert or reading it concerns, check the live data around it, and read the relevant documents.${propose ? "" : "\nCall show_on_map once with the ids of the place it concerns (assets, positions, sensors or zones), so the 3D view flies there."}
Then brief the operator: what happened, where, what the readings show, and what to check first. At most six short sentences of plain prose, for maintenance answers and the alerts summary too: no headings, no bullet lists; name a permit, spares or safety gap only when it blocks the first check.
For any maintenance question about an asset (its job, specs, parts and stock, history, safety or procedure), call asset_context first with its tag or id; it holds the confirmed bands, stock, past as-found readings and the procedure's steps. For a past job, say what was found and who did it by role (asFound.by), never by name. For a permit, count the asset's own permit and every open zone or project permit that covers it (safety.zonePermits); a kind of plant ("the clarifier") means every asset of that kind. An open permit past its expiry (safety.expiredPermits) covers nothing: the work it was for waits until it is renewed or closed, but other work in its zone is not banned because of it.
To summarise today's alerts: call events for the alerts, rank the active ones by priority, read the live readings of the top one's sensors with readings, then brief in at most six sentences with no opening line: one sentence per active alert with its cite, at most four (with more, the fourth also says how many others), one sentence for the top alert's readings with their cites, and a last sentence on what to check first.
For a question about a maintenance project: call project_status and read its latest progress report with documents (aboutId = the project),${propose ? "" : " call show_on_map with the project's assets or zones,"} then brief: progress against milestones, each area that is not green, and what to check first. At most eight sentences.
Cite every fact in square brackets with the cite field of the tool item it came from, for example [SEN-RAW-turb], per factual sentence; a cite on a later sentence does not cover an earlier one. Put it at the end of the very sentence it supports: the opening sentence, a bullet's lead sentence and a computed estimate (a slope, a time to alarm: cite the readings or items it comes from) are facts too. Cite the plant time as [plant time ${String(tel.now()).slice(0, 16).replace("T", " ")}]. A "no record found" cites the object or asset that was searched. Cite only what the tools returned.
If a few searches find nothing, stop and say you cannot find it among what you can see; do not guess.
Boards are where people worked a problem together: documents also finds a board's conclusion [<boardId>#conclusion], its notes [<boardId>#<cardId>] and its comments [<commentId>]; a conclusion is what the people on that board decided, and anything marked archived is history (tried or dropped), not the current state.${propose ? "\nOn this board you may also call put_on_board when the person asks for a document, a chart or evidence on the canvas; keep your reply short and say what you put there. Only say you put something on the board if you proposed it with put_on_board in this turn; say what is already on the board as already there." : ""}`;

  async function claudeBrief(question, viewer, preface, propose, scrub) {
    // an injected client (tests) is first-party shaped; otherwise the configured provider's
    const c = client ? { client, model: llmModel(), provider: "anthropic" } : await claudeClient();
    if (!c) return null;
    const mine = toolsFor(tools, viewer).filter((t) => t.name !== "people" && t.name !== "cypher");
    // read: every record with an audience a tool handed Claude this turn, cited or not (G1a review, C1 and C2)
    let shown = [], project = null;
    const read = new Set();
    const proposals = [];
    const defs = [...mine.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema })),
      // a board has no flying 3D view: offering show_on_map there let Claude claim the view moved
      ...(propose ? [PUT_ON_BOARD] : [{ name: "show_on_map", description: "Fly the 3D view to these objects: ids of assets, positions, sensors, zones or plant items.", input_schema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"], additionalProperties: false } }])];
    const messages = [{ role: "user", content: scrub(preface ? `${preface}\n\nQuestion: ${question}` : question) }];
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      // the last turn must answer with what it has, never end on a tool call
      const last = turn === MAX_TURNS - 1;
      if (last) messages.at(-1).content.push({ type: "text", text: "No more tool calls are allowed. Write the brief now from what you have." });
      const r = await c.client.beta.messages.create({ model: c.model, max_tokens: 8000, ...requestExtras(c.provider), output_config: { effort: "low" }, system: system(propose), tools: defs, messages, ...(last ? { tool_choice: { type: "none" } } : {}) });
      if (r.stop_reason === "refusal") return null;
      messages.push({ role: "assistant", content: r.content });
      if (r.stop_reason !== "tool_use") {
        const answer = r.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
        if (!answer) return null;
        return { answer, citations: citationsIn(ont.view(viewer), answer), focus: shown.length || !project ? shown : projectFocus(ont, viewer, project), model: true, read: [...read], ...(project && { project }), ...(propose && { proposals }) };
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
  async function ask({ question, viewer, preface = null, record = true, propose = false, scrub = forClaude(ont, ont.view(viewer)) }) {
    let r = null;
    if (client || llmEnabled()) {
      try { r = await claudeBrief(question, viewer, preface, propose, scrub); }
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
