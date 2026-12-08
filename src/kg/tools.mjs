// The agents' read-only knowledge-graph tools, over a memory or an Atlas backend. WaterOS is the clearance authority:
// Atlas answers every zone to any token, so every item passes ont.view(viewer).get(item.id) or is dropped.
// Events, documents, geometry and people are WaterOS-only data and are read through ont.view(viewer), never the backend.
import { rank, PEOPLE } from "@novatek/core/ontology.mjs";
import { graphFrom, upstreamOf, downstreamOf, processPaths, travelWindow, verifiedIso } from "../functions.mjs";
import { currentPlantModel } from "../plant.mjs";
import { lintCypher } from "@novatek/core/kg/cypher-lint.mjs";
import { labelOf, sameRel } from "./backend-memory.mjs";
import { projectIndicators } from "../project-indicators.mjs";
import { aboutIds } from "../boards.mjs";
import { assetContext, approverRole, proposalAsks } from "../agents.mjs";
import { readingNeed } from "../brief.mjs";
import { localEmbedder, cosine } from "@novatek/core/kg/embed.mjs";

const EVENT_KINDS = ["Alert", "WorkOrder", "Sample"], RECORD_KINDS = ["Execution", "Message"];
// asked for by name only, never by default: a deviation is a past job's (R2), so sees() drops it for a role without job history (fix wave 1, T3, B-4)
const ASKED_KINDS = ["Deviation"];
// G1a (product owner, 2026-11-20): a chat, its messages and a job are KG records for a viewer whose own view holds them
// (their audience, as the UI reads them; a manager with an id holds all, the board agent none), shaped by record() below
const READABLE = new Set(["Channel", "Message", "Execution"]);
// POPIA: the other people data is reachable only through the people tool; no other tool returns these types or names their ids
export { PEOPLE };
// a notification is one person's mail (a mention carries the comment's words): no Claude path reads it (Phase D review 1);
// a Migration is the sync's own bookkeeping (G1b review 4), never a record;
// an outside assistant's binding and its client's policy are WaterOS's own access records (Phase H1): no tool reads them
export const PRIVATE = new Set([...PEOPLE, "Notification", "Migration", "McpBinding", "McpClientPolicy"].filter((t) => !READABLE.has(t)));
// A chat, message or job with no audience array fails closed: it reads as audience [], a manager with an id only
// (review 2, M-c). The viewer comes from the view, registered by viewFor; any other view counts as no manager.
const viewers = new WeakMap();
export const viewFor = (ont, viewer) => { const v = ont.view(viewer); viewers.set(v, viewer); return v; };
const allAudiences = (view) => { const v = viewers.get(view); return v?.id != null && rank(v.clearance) >= rank("manager"); };
// An outside assistant (a token-authenticated MCP client, Phase H1) reads chats and jobs only when its client's policy and
// its token's scope both allow them (viewer.outside.private, set by the server)
// The roles whose work reads past jobs on an asset (as-found readings, step medians): an outside assistant acting for anyone
// else gets the briefing without them (product owner, 2026-11-21: RBAC by role and the information the work needs).
// Inside WaterOS, unchanged.
export const JOB_HISTORY_ROLES = new Set(["works_manager", "reliability_engineer", "forward_deployed_engineer", "planner", "shift_supervisor", "lab_analyst", "millwright", "fitter", "electrician", "instrument_technician", "contractor"]);
const shut = (view) => { const v = viewers.get(view); return !!v?.outside && !v.outside.private; };
// the client's policy would let it read chats and jobs, but its token lacks the scope: the client must step up. Decided by
// what was asked (an id's prefix, a kind), never by whether such a record exists or is visible (live run 2026-11-21 D3)
const RECORD_ID = /^\s*(MSG|EXE|CHN)-/i;
const stepUp = (viewer, asks) => { if (viewer?.outside?.stepUp && asks) throw Object.assign(new Error("insufficient_scope"), { scope: "wateros.read wateros.private" }); };
// Past jobs, which an outside assistant whose role's work doesn't read them gets none of, by any tool (review 2026-11-21):
// as-found records and deviations, and ANY object linked to a job that no engineer has verified, whatever its type (a
// reading, a finding tagged on it, a note mined from its tech notes or Debrief, an issue raised on it, a proposal), so a
// type added later is covered too (review rounds 1-5 found one type at a time). A work order and a permit are the jobs
// themselves: they show plain fields instead (PLAIN). Verified knowledge stays shared: the engineer's verify is what makes
// a job's lesson plant knowledge (Phase E).
const fromJob = (o) => !!(o.workOrderId || o.executionId || o.debriefId || o.params?.workOrderId || o.params?.executionId);
// a sample (water quality, a sampling round's included) and an HSE event are plant and safety records, not a job's results
// (review round 7: process controllers and the safety officer lost them)
const NOT_JOB = new Set(["WorkOrder", "Permit", "PermitRequest", "Sample", "HseEvent"]);
// verified and still standing: a withdrawn note keeps its verified record, but it is no longer plant knowledge (round 8)
export const verifiedNow = (o) => !!o.verified && o.state !== "withdrawn" && o.status !== "deprecated";
// a reading on a part: a dimension against the part's band needs a strip-down, so it is a job's, linked or not (round 10)
const partReading = (o, view) => o.type === "Reading" && view.get(o.targetId)?.type === "Part";
const pastJob = (o, view) => o.type === "AsFound" || o.type === "Deviation" || partReading(o, view)
  || (!NOT_JOB.has(o.type) && !verifiedNow(o) && (fromJob(o) || (o.type === "KnowledgeNote" && o.status === "candidate")))
  // a capture's transcript passage goes with its note: plant knowledge only once an engineer verifies it (floor story §3)
  || (o.type === "Chunk" && !!o.noteId && !verifiedNow(view.get(o.noteId) || {}))
  || (o.type === "Proposal" && o.action === "raise_deviation");
// a work order copies its job's results onto itself (failure code, root cause, tech notes, hours: odoo-sync): to a viewer
// without job history it shows only these plain fields, so a field added later stays out by default (review round 3)
const COMMON = ["id", "type", "kind", "assetId", "state", "cite", "label", "score", "rel", "dir"];
// a permit stays visible (a process controller must know a pump is under permit) without the job's wait hours or notes
const PLAIN = { WorkOrder: new Set([...COMMON, "title", "priority", "requested", "planned", "closed", "permitId", "source"]),
  Permit: new Set([...COMMON, "zoneId", "workOrderId", "projectId", "opened", "closed", "expires", "isolations", "covers"]),
  PermitRequest: new Set([...COMMON, "zoneId", "workOrderId", "permitId", "at", "issuedAt"]),
  // an audit record or a proposal carries its action's inputs (a reading, a note, hours): without them by default (round 5)
  Decision: new Set([...COMMON, "action", "at", "actorKind", "objects", "reversed", "reversedBy"]),
  // what a setpoint or dose proposal asks for and who approves it are not a job's inputs (fix wave 1, T3, B-9)
  Proposal: new Set([...COMMON, "action", "actorKind", "created", "resolvedAt", "asks", "approverRole"]) };
// Deny by default (review round 6: six rounds each found job data copied onto one more type): a role without job history
// reads only these plant, operations, safety, compliance and finance types, with the job-linked and unverified ones still
// out; WaterOS's own workflow records (learned cases, shadow actions, drafts...; decisions and proposals since round 10 with PLAIN fields) and any type added
// later are not listed, so they stay out until someone lists them on purpose.
const OPEN_TYPES = new Set(["Site", "Zone", "Region", "RemoteSite", "ProcessUnit", "Structure", "Position", "Asset", "Part", "Line", "Valve",
  "Sensor", "SamplePoint", "Sample", "Chemical", "DoseChange", "Spec", "Document", "Chunk", "Drawing", "Procedure", "ProcedureStep", "PlantModel",
  "MachinePlacement", "GeometryRef", "Scene", "Feature", "Alert", "IsolationPoint", "LiftingEquipment", "Permit", "WorkOrder", "Requirement",
  "StockItem", "Project", "ProgressClaim", "Organisation", "Tracker", "HseEvent", "GeoDetection", "Correction", "KnowledgeNote", "Finding", "Issue", "Reading", "Shift", "AgentSpec",
  // round 9: the records those roles work with (a controller's setpoint requests, permit requests, requisitions, compliance packs, fleet geofences)
  "SetpointRequest", "PermitRequest", "PurchaseRequisition", "Submission", "GeofenceEvent",
  // round 10: proposals and decisions with their plain fields (PLAIN, no inputs); job-linked ones stay out through pastJob
  "Proposal", "Decision",
  // round 11: boards, but only a project's (a safety or engineering review); an asset's or a job's is where a job is talked through
  "Board", "BoardComment",
  // floor story: a rollup is topics and counts by place, never people or job inputs; a pattern is a recurrence, never who
  // (one an engineer has not accepted is the dream's working, so job history: openToAll; a DreamReport is not listed at all)
  "Rollup", "Pattern"]);
// what a role's own work adds (product owner: by role and the information the work needs): the IT admin's connectors (round 8)
const ROLE_TYPES = { it_admin: new Set(["Connector"]),
  // round 11: invoice matching is the clerk's and the finance officer's own work (the intake's audience still limits it)
  accounts_clerk: new Set(["DocumentIntake"]), finance_officer: new Set(["DocumentIntake"]) };
const projectBoard = (o, view) => { const b = o.type === "BoardComment" ? view.get(o.boardId) : o; return b?.origin?.type === "Project"; };
const openToAll = (o, role, view) => (OPEN_TYPES.has(o.type) || !!ROLE_TYPES[role]?.has(o.type)) && !pastJob(o, view) && (!["Board", "BoardComment"].includes(o.type) || projectBoard(o, view)) && !(["KnowledgeNote", "Finding"].includes(o.type) && !verifiedNow(o)) && !(o.type === "Pattern" && o.status !== "accepted");
const noJobs = (view) => { const v = viewers.get(view); return !!v?.outside && !JOB_HISTORY_ROLES.has(v.role); };
const sees = (view, id) => { const o = typeof id === "string" && view.get(id); return !!o && !PRIVATE.has(o.type) && !(noJobs(view) && !openToAll(o, viewers.get(view)?.role, view)) && (!READABLE.has(o.type) || !shut(view) && (Array.isArray(o.audience) || allAudiences(view))); };
const kept = (view, items) => items.filter((i) => sees(view, i.id));
const ID = /\b[A-Z][A-Z0-9]*(?:-[A-Za-z0-9]+)+\b/g;
const names = (o) => [o.tag, o.positionTag, o.name, o.title].filter((x) => typeof x === "string" && x.length >= 3).map((x) => x.toLowerCase());
const escape = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Free text as the view may read it: each id naming an object the view can't see, or a person, becomes [withheld], and so
// does such an object's tag, position tag, name or title, as a whole token in any case (so "Chlorinator A" goes, not
// "Chlorinators"). A term under 3 characters, or one an object the view sees also carries, is left alone: it tells nothing.
// With { members: level }, a person at or above that level counts as seen: the board-side copy of a question keeps the
// name or id of anyone who can see the board (product owner, 2026-11-20); what Claude reads still withholds everyone.
export function withholder(ont, view, { members = null } = {}) {
  const ok = (o) => sees(view, o.id) || (members != null && o.type === "Person" && rank(o.clearance) >= rank(members));
  const all = ont.list(null), shown = new Set(all.filter(ok).flatMap(names));
  const terms = [...new Set(all.filter((o) => !ok(o)).flatMap(names))].filter((t) => !shown.has(t)).sort((a, b) => b.length - a.length);
  const named = terms.length ? new RegExp(`(?<![\\w-])(?:${terms.map(escape).join("|")})(?![\\w-])`, "gi") : null;
  // invisible characters go first, so one inside a hidden tag, name or id can't hide it from the match (Phase E review 7)
  return (s0) => { const s = String(s0).replace(INVISIBLE, ""), t = s.replace(ID, (id) => { const o = ont.get(id); return o && !ok(o) ? "[withheld]" : id; }); return named ? t.replace(named, "[withheld]") : t; };
}
export const withholdIds = (ont, view, text) => withholder(ont, view)(String(text));
// What Claude reads also drops each person's bare first name and surname, whole tokens in any case ("ask Werner"); the
// withholder already takes full names and ids. The screen and the stored question keep them.
// shortcut: a name that is also a plant word goes too (none collide in the seed); check when the people are real
// A name (each word, the surname with its particle in any spacing, and any known-as name in Person.aliases) goes wherever
// it is a whole token. A token edge is a non-letter, a lower-to-upper change ("uZanele", "noSipho", "ZaneleZulu", "LeRoux")
// or an upper before upper-lower ("UZanele", "OZanele": a capitalised isiZulu prefix). The match is case-blind by letter
// classes (no i flag, so the case edges hold), on a copy with accents folded off, and invisible characters (NUL,
// zero-width, soft hyphen) are dropped first, so they can't split a name. A person id goes in any spelling ("p-030",
// "P30", "P#030", "P‑030"), never a priority (P1–P4) or a plant id (Phase E reviews 3–5).
// shortcut: initials, all-caps joins ("ZANELEZULU") and unlisted nicknames pass; real staff data needs aliases filled in
const PARTICLES = new Set(["van", "von", "de", "du", "da", "der", "den", "le", "la", "di"]);
// dropped before matching: NUL, soft hyphen, zero-width and direction marks, CGJ, Mongolian vowel separator, variation
// selectors, and any combining mark (a decomposed accent, "Zanéle") (Phase E review 6)
const INVISIBLE = /[\u0000­͏᠎​-‏⁠︀-️﻿]|\p{M}/gu;
// same length, accents off, curly apostrophes straight; a character whose fold changes length is kept as it is
const fold = (s) => [...s].map((ch) => { if (ch === "’" || ch === "‘") return "'"; const f = ch.normalize("NFD").match(/^./su)?.[0] ?? ch; return f.length === ch.length ? f : ch; }).join("");
const LEFT = "(?:(?<!\\p{L})|(?<=\\p{Ll})(?=\\p{Lu})|(?<=\\p{Lu})(?=\\p{Lu}\\p{Ll}))", RIGHT = "(?:(?!\\p{L})|(?<=\\p{Ll})(?=\\p{Lu}))";
// A person id: P, up to eight non-alphanumerics of any kind, then 2–6 digits in any script, on a copy with each character
// NFKC-folded on its own (𝐏 ℙ Ⓟ Ｐ to P; ① ³ ０ to digits). P starts a token, or follows a lower-case letter ("callP-031");
// after a capital or a digit (10PAC10AP001), or with one digit (P1–P4), it is not a person (reviews I1, round 2 M-a).
const PID = /(?:(?<![\p{L}\p{N}])[pP]|(?<=\p{Ll})P)([^\p{L}\p{N}]{0,8})(\p{Nd}{2,6})(?!\p{N})/gu;
// A plant reading is not a person (review 2, I-1): unpadded digits followed by a decimal or a unit ("P 12 bar", "P 12.5",
// "P-20 kPa"), or after a comparison ("P > 25", "P=40"). Ids are zero-padded, so "P-031" and "P=031" still go.
// shortcut: "P 12" alone, or with a unit not listed here, still reads as P-012; add units when real notes show them
const UNIT = /^\s*(?:[.,]\d|(?:bar[ag]?|k?pa|mpa|psi[ag]?|m(?:wc|h2o)?|mm|cm|%|°|l\/[sh]|m3\/h|m³\/h|ml\/d|kw|hz|rpm|mg\/l|ntu)(?!\p{L}))/iu;
// each character NFKC-folded alone when it folds to one character; at[i] is where folded unit i starts in the text
const nfkc = (s) => { let f = "", i = 0; const at = []; for (const ch of s) { const n = ch.normalize("NFKC"), c = [...n].length === 1 ? n : ch; for (let k = 0; k < c.length; k++) at.push(i); f += c; i += ch.length; } at.push(i); return { f, at }; };
// keep: upper-case tags of plant objects the reader sees, so a tag such as "P-12" stays a tag
export const unnamer = (ont, { keep = null } = {}) => {
  const people = ont.list("Person"), esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // a space in a name may be any spacing or none ("van Wyk", "Vanwyk", "hendrik.vanwyk@") (Phase E review 6)
  const blind = (w) => [...w].map((ch) => (ch === " " ? "\\s*" : /\p{L}/u.test(ch) && ch.toLowerCase().length === 1 && ch.toUpperCase().length === 1 ? `[${esc(ch.toLowerCase())}${esc(ch.toUpperCase())}]` : esc(ch))).join("");
  const words = (n) => { const w = fold(String(n ?? "")).split(/\s+/).filter(Boolean); return [w.join(" "), w.slice(1).join(" "), ...w]; };
  const t = [...new Set(people.flatMap((p) => [...words(p.name), ...(Array.isArray(p.aliases) ? p.aliases.flatMap(words) : [])]))]
    .filter((x) => x.length >= 3 && !PARTICLES.has(x.toLowerCase())).sort((a, b) => b.length - a.length).map(blind);
  const re = t.length ? new RegExp(`${LEFT}(?:${t.join("|")})${RIGHT}`, "gu") : null;
  const ids = new Set(people.map((p) => p.id.toUpperCase()));
  // a decimal digit of any script as its value: digit runs sit in aligned blocks of ten ("０" to "９" too)
  const digit = (ch) => { const c = ch.codePointAt(0); let z = c; while (/\p{Nd}/u.test(String.fromCodePoint(z - 1))) z--; return (c - z) % 10; };
  const person = (all, sep, d, tail) => {
    const n = [...d].map(digit).join("");
    if (!ids.has(`P-${String(Number(n)).padStart(3, "0")}`) || keep?.has(all.toUpperCase())) return false;
    return n[0] === "0" || !(UNIT.test(tail) || /[=<>≤≥≈~]/.test(sep));
  };
  return (s0) => {
    const s = s0.replace(INVISIBLE, ""), f = fold(s);
    let out = "", at = 0;
    if (re) for (const m of f.matchAll(re)) { out += `${s.slice(at, m.index)}[withheld]`; at = m.index + m[0].length; }
    out += s.slice(at);
    const n = nfkc(out);
    let res = "", from = 0;
    for (const m of n.f.matchAll(PID)) {
      const end = m.index + m[0].length;
      if (!person(m[0], m[1], m[2], n.f.slice(end))) continue;
      res += `${out.slice(from, n.at[m.index])}[withheld]`;
      from = n.at[end];
    }
    return res + out.slice(from);
  };
};
// Free text as Claude may read it at this view: through the withholder, then the unnamer
const claudeText = (ont, view) => {
  const keep = new Set(view.list(null, (o) => o.tag || o.positionTag).flatMap((o) => [o.tag, o.positionTag]).filter((x) => typeof x === "string").map((x) => x.toUpperCase()));
  const w = withholder(ont, view), un = unnamer(ont, { keep });
  return (s) => un(w(s));
};
// Any value as Claude may read it at this view: every string in it, at any depth, through the withholder and the unnamer
// (the Copilot's context, Phase E review 1, C2; the Site Agent's own text, review 2, K1)
export const forClaude = (ont, view) => {
  const t = claudeText(ont, view);
  const go = (v) => (typeof v === "string" ? t(v) : Array.isArray(v) ? v.map(go) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [t(k), go(x)])) : v); // keys too (review 8)
  return go;
};
// A board's passages the view may read (spec §6.7 "Memory"): a closed board's conclusion, its notes live or archived, and
// its comments live or archived. Answer cards are not passages, so the agent never cites itself.
function passagesOf(view, b) {
  const head = { boardId: b.id, heading: b.title };
  const notes = [...b.cards.map((c) => [c, false, b.updatedAt]), ...b.archived.map((a) => [a.item, true, a.at])].filter(([c]) => c.kind === "note");
  return [
    ...(b.status === "archived" && b.conclusion?.text ? [{ id: b.id, type: "BoardConclusion", ...head, text: b.conclusion.text, archived: false, at: b.conclusion.at, cite: `${b.id}#conclusion` }] : []),
    ...notes.map(([c, archived, at]) => ({ id: b.id, type: "BoardNote", ...head, text: String(c.opts?.text ?? ""), archived, at, cite: `${b.id}#${c.id}` })),
    ...view.list("BoardComment", (c) => c.boardId === b.id).map((c) => ({ id: c.id, type: "BoardComment", ...head, text: c.text, archived: !!c.archived, at: c.at, cite: c.id }))
  ];
}
// a PlantModel's cells describe every zone, so like the generic routes the tools give its summary only
const strip = ({ prov, ...o }) => (o.type === "PlantModel" ? (({ items, cells, sources, ...s }) => s)(o) : o);
// a board's header only: its notes, comments and conclusion are passages, so a quote of one carries its exact cite and a
// raise or delete finds it; its chat turns and docs are not handed out at all (plan phase 4, ruling 11)
const boardHead = (b) => ({ id: b.id, type: "Board", title: b.title, level: b.minClearance, status: b.status, origin: b.origin, aboutIds: aboutIds(b), cite: b.id,
  passages: "Its notes, comments and conclusion are passages: find them with documents (aboutId = this board) and read each by its cite." });
// On a board ask (read as nobody), a stored Answer or Snapshot that quotes a board, a comment or another such one gives
// no text: a quote of a quote is the hardest to follow on a raise or delete, and the passages are there to cite instead
// It gives none either when it cites a record with an audience (a chat, a job, an Issue): one stored before G1a's
// review, with no audience of its own, would otherwise hand a nobody reader that record's words (review C2)
const QUOTES_BOARD = "Its text quotes a board or a private record: read and cite the board's passages instead (documents).";
// A model output with no `audience` field at all was stored before the read check (review 2, M-d): it may hold what
// Claude read, so it gives none either.
const quotesBoard = (ont, viewer, o) => viewer?.id == null && ["Answer", "ProjectSnapshot"].includes(o.type) && (!!o.model && !("audience" in o) || (o.citations || []).some((c) => /^(BRD|BCM|PSN|ANS)-/i.test(String(c?.id)) || !!ont.get(String(c?.id).split(/[@#]/)[0])?.audience));
const str = { type: "string" };
const schema = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
// an outside assistant never gets the people door or raw cypher (Phase H1)
const OUTSIDE_OFF = new Set(["people", "cypher"]);
export const toolsFor = (tools, viewer) => tools.filter((t) => (!t.minClearance || rank(viewer?.clearance) >= rank(t.minClearance)) && !(viewer?.outside && OUTSIDE_OFF.has(t.name)));

const MIN = 60e3, RAW_CAP = 500;
// shortcut: a value unchanged for more than a day before `from` reads as no data until its next change; widen if that bites
const LOOKBACK = 86400e3;
// The value held at each minute of [from, to]. Historian stores changes only, so a row holds until the next one;
// a quality-0 row starts a gap (it is not held over); a 0001-01-01 row is an empty TVQ with no time, so it places nothing.
function minuteGrid(rows, fromMs, toMs) {
  const ev = rows.filter((p) => !String(p.t).startsWith("0001-01-01")).map((p) => ({ t: Date.parse(p.t), v: p.q === 0 ? null : p.v })).sort((a, b) => a.t - b.t);
  const out = [];
  let i = 0, cur = null;
  for (let m = Math.ceil(fromMs / MIN) * MIN; m <= toMs; m += MIN) {
    while (i < ev.length && ev[i].t <= m) cur = ev[i++].v;
    if (cur !== null) out.push({ t: new Date(m).toISOString(), v: cur });
  }
  return out;
}
// over the minute grid, so a held value counts for every minute it holds; slope is least squares, per hour
function summary(pts, alarmHi) {
  const n = pts.length, vs = pts.map((p) => p.v), h = pts.map((p) => (Date.parse(p.t) - Date.parse(pts[0].t)) / 3.6e6), r = (x) => Math.round(x * 1e4) / 1e4;
  const sum = (xs) => xs.reduce((a, b) => a + b, 0), hm = sum(h) / n, vm = sum(vs) / n;
  const sxx = sum(h.map((x) => (x - hm) ** 2)), sxy = sum(h.map((x, i) => (x - hm) * (vs[i] - vm)));
  return {
    n, min: vs.reduce((a, b) => Math.min(a, b)), max: vs.reduce((a, b) => Math.max(a, b)), mean: r(vm), first: vs[0], last: vs[n - 1],
    slopePerH: sxx ? r(sxy / sxx) : 0, ...alarmRun(pts, alarmHi)
  };
}
// the alarm exposure (fix wave 3, V2, C-1, C-6): the first crossing is not a continuous run, so also the minutes above,
// whether every minute with data was above, and the start of the run still above at the last point (a no-data gap breaks it)
function alarmRun(pts, alarmHi) {
  if (alarmHi == null) return { alarmHi: null, firstAboveAlarmAt: null, minutesAboveAlarm: null, stayedAboveAlarm: null, aboveAlarmSince: null };
  const above = pts.filter((p) => p.v > alarmHi).length;
  let i = pts.length - 1;
  while (i > 0 && pts[i - 1].v > alarmHi && Date.parse(pts[i].t) - Date.parse(pts[i - 1].t) === MIN) i--;
  return { alarmHi, firstAboveAlarmAt: pts.find((p) => p.v > alarmHi)?.t ?? null, minutesAboveAlarm: above, stayedAboveAlarm: above === pts.length, aboveAlarmSince: pts[pts.length - 1].v > alarmHi ? pts[i].t : null };
}

// a semantic hit below this similarity is not recall but noise
// shortcut: one floor for both embedders (hashEmbed's word overlap, EmbeddingGemma's cosine); tune on the real model's scores
const SEMANTIC_MIN = 0.3;

// index: the semantic index (src/kg/index.mjs); null keeps search lexical
export function createKgTools({ backend, ont, tel, crosswalk = {}, env = process.env, index = null, embed = env.WWOS_EMBED === "1" ? localEmbedder() : null }) {
  const renamed = new Map((crosswalk.renames || []).filter(([, n]) => n));
  const oldOf = new Map((crosswalk.assets || []).map((a) => [a.canonical, a.old]));
  // a released revision keeps the older revisions' plant objects with the same tags; a tag names the current one
  const current = (o) => !o.modelId || o.modelId === currentPlantModel(ont)?.id;
  const exact = (view, s) => s && view.search(s, 50).find((o) => !PEOPLE.has(o.type) && current(o) && [o.id, o.tag, o.positionTag, o.kks].some((x) => x && x.toLowerCase() === s.toLowerCase()));
  // an id, a renamed id, a tag or KKS, or a crosswalk canonical name, resolved only among what the viewer sees (never a person)
  const resolve = (view, id) => {
    const s = String(id ?? "").trim();
    const o = view.get(s) || view.get(renamed.get(s)) || exact(view, s) || exact(view, oldOf.get(s));
    return o && sees(view, o.id) ? o.id : null;
  };
  // the person in a private record as a label: their role, never a name or id (Phase E ruling 6); the works number is "works"
  const who = (id) => { const p = ont.get(id); return id === "WORKS" ? "works" : ["Person", "Participant"].includes(p?.type) ? String(p.role || p.label || p.type).replace(/_/g, " ") : null; };
  // a phone number in chat text or a step note (+27 60 000 1031, 060 000 1031) goes; readings and dates have no leading 0 or + (review M1)
  // shortcut: SA-shaped numbers only (a leading + or 0, 9 to 13 digits); widen if foreign numbers show up in chats
  const unphone = (s) => String(s).replace(/(?<![\p{L}\p{N}])(?:\+\d{1,3}|0)[\s-]?\(?\d{2,3}\)?(?:[\s-]?\d){6,8}(?!\p{N})/gu, "[withheld]");
  // fields derived for the tools (fix wave 1, T3): a work order's assignee as a role, only to a viewer allowed past jobs (R2),
  // since scrub drops the person id; a proposal's ask and its approver's role; an isolation's verified flag and its
  // verifier's role, a safety fact every viewer keeps once scrub drops the id (fix wave 3, V1, B-1)
  const derived = (view, o) => o.type === "WorkOrder" && o.assigneeId && !noJobs(view) ? { ...o, assigneeRole: who(o.assigneeId) }
    : o.type === "Proposal" ? { ...o, asks: proposalAsks(o), approverRole: approverRole(ont, o) }
    : o.type === "Permit" && Array.isArray(o.isolations) ? { ...o, isolations: o.isolations.map((i) => ({ ...i, verified: verifiedIso(i), verifiedByRole: who(i.verifiedBy) })) } : o;
  const inBand = (v, n) => (v == null || n?.lo == null || n?.hi == null ? null : v >= n.lo && v <= n.hi);
  // a job as its step records, a message as its text, a chat as its kind and members' roles: never an address, a person id
  // or the audience (G1a); scrub still runs over all of it
  const record = (view, o) => {
    const base = { id: o.id, type: o.type };
    if (o.type === "Execution") {
      const proc = view.get(o.procedureId);
      return { ...base, workOrderId: o.workOrderId ?? null, assetId: o.assetId ?? null, procedureId: o.procedureId ?? null, procedureVersion: o.procedureVersion ?? null, state: o.state, startedAt: o.startedAt ?? null, finishedAt: o.finishedAt ?? null, by: who(o.personId),
        steps: (o.steps || []).map((s) => { const st = (proc?.steps || []).find((x) => x.step === s.step), need = st && readingNeed(view, o, st);
          return { step: s.step, state: s.state ?? null, value: s.value ?? null, inBand: s.inBand ?? inBand(s.value, need), minutes: s.minutes ?? null, note: s.note == null ? null : unphone(s.note) }; }), cite: o.id };
    }
    if (o.type === "Message") return { ...base, channelId: o.channelId, direction: o.direction ?? null, at: o.at ?? null, from: who(o.from), text: unphone(o.text ?? ""), inReplyTo: o.inReplyTo ?? null, cite: o.id };
    return { ...base, kind: o.kind ?? null, group: o.groupName ?? null, projectId: o.projectId ?? null, with: (o.members || []).map(who).filter(Boolean), cite: o.id };
  };
  // an asset, its position, or a tag naming either: the Asset installed there (plan Phase B, ruling 1)
  const assetFor = (view, id) => {
    const o = view.get(resolve(view, id));
    return o?.type === "Asset" ? o : o?.type === "Position" ? view.list("Asset", (a) => a.positionId === o.id)[0] || null : null;
  };
  // a procedure step as the tools give it: what it needs and how long it takes, besides its text
  const stepFields = (st) => ({ hazard: st.hazard ?? null, requires: st.requires ?? null, expectedMinutes: st.expectedMinutes ?? null });
  // a string naming an ontology object the viewer may not see, or a person, is dropped at any depth (array entries too)
  const hidden = (view, v) => typeof v === "string" && !!ont.get(v) && !sees(view, v);
  // and inside free text (an alert title naming a person, say), each such id or name is withheld, not the whole string
  // dropped, and so is a person's bare first name or surname: every tool result reaches Claude (Phase E review 2, K1)
  const plainWo = (view, v) => { const keep = noJobs(view) && typeof v.id === "string" && PLAIN[ont.get(v.id)?.type]; return keep ? Object.fromEntries(Object.entries(v).filter(([k]) => keep.has(k))) : v; };
  // an object in a list whose own id the viewer can't see goes whole, not just its id (review round 4: its text stayed)
  const scrub = (view, v, w = claudeText(ont, view)) => Array.isArray(v) ? v.filter((x) => !hidden(view, x) && !(x && typeof x === "object" && hidden(view, x.id))).map((x) => scrub(view, x, w))
    // keys too: a plant model's bindings are keyed by tag (Phase E review 8, C1)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(plainWo(view, v)).filter(([k, x]) => !hidden(view, x) && !hidden(view, k)).map(([k, x]) => [w(k), scrub(view, x, w)]))
    : typeof v === "string" ? w(v) : v;

  // nodes, aliases and machine-in-structure edges from the viewer's released model, process edges from the backend:
  // pruned before the walk, so a hidden node is never walked through (the same graph as /api/plant/graph for that viewer)
  async function graphFor(view) {
    const m = currentPlantModel(ont);
    const g = graphFrom(view.list(null, (o) => m && o.modelId === m.id && (o.type === "Structure" || o.type === "MachinePlacement")));
    // the backend gives the topology; a lean Atlas edge carries only kind and lineId, so its line's share, mode, length
    // and the rest come from WaterOS by lineId (the backend's own values win where it has them)
    const lines = new Map([...graphFrom(view.list(null, (o) => m && o.modelId === m.id)).out.values()].flat().filter((e) => e.lineId).map((e) => [e.lineId, e]));
    for (const raw of await backend.flowEdges()) {
      const e = { ...lines.get(raw.lineId), ...Object.fromEntries(Object.entries(raw).filter(([, v]) => v != null)) };
      if (!g.nodes.has(e.from) || !g.nodes.has(e.to) || (e.lineId && !view.get(e.lineId))) continue;
      (g.out.get(e.from) || g.out.set(e.from, []).get(e.from)).push(e);
      (g.in.get(e.to) || g.in.set(e.to, []).get(e.to)).push(e);
    }
    return g;
  }
  const walkTool = (name, walk) => ({
    name,
    description: `What is ${name} of a plant object along the process flow, with each item's share of the water and its travel window (onset, mean, tail hours). Backwash lines are walked only in mode "backwash"; recycle items are marked and not crossed.`,
    inputSchema: schema({ id: str, mode: { enum: ["normal", "backwash"] }, flowMlD: { type: "number" } }, ["id"]),
    async run({ id, mode = "normal", flowMlD }, viewer) {
      const view = viewFor(ont, viewer), g = await graphFor(view), rid = resolve(view, id);
      // a name can resolve off the flow graph: RES-2 is an asset with no position, and by the crosswalk structure 20UBA02;
      // an installed asset walks from its position
      const onGraph = (x) => { const n = x && (g.alias.get(x) || x); return n && g.nodes.has(n) ? n : null; };
      const installedAt = (x) => x && ont.links(x, { rel: "INSTALLED_AT", dir: "out" }).map((l) => l.to)[0];
      const start = onGraph(rid) || onGraph(installedAt(rid)) || onGraph(resolve(view, oldOf.get(String(id ?? "").trim()) ?? oldOf.get(view.get(rid)?.positionTag)));
      if (!start) return { found: false, items: [] };
      const opts = flowMlD ? { flowMlD } : {};
      const items = walk(start, g, { mode }).map((x) => {
        const path = processPaths(name === "upstream" ? x.id : start, name === "upstream" ? start : x.id, g, { limit: 1, mode })[0];
        const { basis, ...window } = path ? travelWindow(path, g, opts) : {};
        return { ...x, window: path ? window : null, cite: x.id };
      });
      return { id: start, mode, items: kept(view, items), basis: travelWindow([], g, opts).basis };
    }
  });

  const tools = [
    {
      name: "search",
      description: "Find plant objects. q is split into words (common words such as the, of, and are dropped; a word over four letters loses a trailing s, es, ed or ing, so 'chemicals' finds Chemical), each matched case-blind as a substring of an object's id, tag, name, title, KKS, serial, type (for example Chemical, Permit, Project) or kind, or a document passage's text. Objects holding every word are returned; only when none does, objects holding any word, most words first. types keeps only those object types; an empty q with types lists every object of those types you may see. Semantic recall (semantic, default true) also returns knowledge notes, document passages, findings, rollups and documents close in meaning to q though they share few of its words, scored by their similarity to q (0 to 1), among only what you may see; semantic: false keeps word matching alone. limit defaults to 20 (max 100); more: true means there were more hits than limit, so raise limit or narrow q before treating the list as complete. Returns {items: [{id, type, label, score, cite}], more?}; score is 1 for an exact id or tag, 0.5 when every word hits, less for fewer words, or a semantic hit's similarity when higher.",
      inputSchema: schema({ q: str, types: { type: "array", items: str }, limit: { type: "integer", minimum: 1, maximum: 100 }, semantic: { type: "boolean" } }),
      async run({ q, types, limit = 20, semantic = true }, viewer) {
        stepUp(viewer, RECORD_ID.test(String(q ?? "")) || [].concat(types ?? []).some((t) => READABLE.has(t)));
        // shortcut: over-fetches 10x and then prunes, so a viewer behind many hidden hits can get fewer than limit; page if that bites
        const hits = await backend.search(q, types, limit * 10);
        // the backend ranks every zone with partial hits included; every-word or any-word is decided here, in the viewer's view
        const view = viewFor(ont, viewer), seen = kept(view, hits), full = seen.filter((h) => h.score >= 0.5), lexical = full.length ? full : seen;
        // semantic recall scores only what this viewer sees, of the types asked for: filtered first, ranked and counted after.
        // An embedder that is down leaves the lexical answer (floor story Review Focus 5)
        const want = [].concat(types ?? []), mine = { get: (id) => (sees(view, id) && (!want.length || want.includes(view.get(id).type)) ? view.get(id) : null) };
        // limit + 1: one hit past limit is what tells more apart from a complete list
        const near = index && semantic !== false && String(q ?? "").trim() ? await index.query(mine, q, limit + 1).catch(() => []) : [];
        const merged = new Map(lexical.map((h) => [h.id, h]));
        for (const n of near) {
          const h = merged.get(n.id), o = view.get(n.id);
          if (n.score >= SEMANTIC_MIN && !(h?.score >= n.score)) merged.set(n.id, { ...(h || { id: n.id, type: o.type, label: labelOf(o) }), score: n.score });
        }
        // stable: the lexical hits keep the backend's order among themselves
        const shown = [...merged.values()].sort((a, b) => b.score - a.score);
        return { items: shown.slice(0, limit).map((h) => ({ ...h, cite: h.id })), ...(shown.length > limit ? { more: true } : {}) };
      }
    },
    {
      name: "get",
      description: "One object by id, tag, KKS or canonical name. Retired ids say so, with the crosswalk entry. A work order names who it is assigned to as assigneeRole (a role, where your role reads past jobs); a proposal says what it asks for (asks) and the role that approves it (approverRole).",
      inputSchema: schema({ id: str }, ["id"]),
      async run({ id }, viewer) {
        stepUp(viewer, RECORD_ID.test(String(id ?? "")));
        const view = viewFor(ont, viewer), rid = resolve(view, id), mine = rid && view.get(rid);
        // a private record is WaterOS-only (never sent to Atlas): read through the view whichever backend answers
        if (mine && READABLE.has(mine.type)) return { found: true, item: record(view, mine) };
        const o = await backend.get(rid || id);
        if (o && sees(view, o.id)) return { found: true, item: o.type === "Board" ? scrub(view, boardHead(o)) : quotesBoard(ont, viewer, o) ? (({ brief, answer, ...s }) => ({ ...s, cite: o.id, text: QUOTES_BOARD }))(strip(o)) : { ...strip(derived(view, o)), cite: o.id } };
        const ids = (crosswalk.retired || []).filter((r) => r === id || r === `POS-${id}`);
        if (!ids.length) return { found: false };
        const canonical = (crosswalk.assets || []).find((a) => a.canonical === id || a.old === id);
        return { found: false, retired: true, ids, ...(canonical ? { canonical } : {}) };
      }
    },
    {
      name: "neighbors",
      description: "The objects linked to an object, with the relationship, its direction, and each one's type and label.",
      inputSchema: schema({ id: str, rel: str }, ["id"]),
      async run({ id, rel }, viewer) {
        stepUp(viewer, RECORD_ID.test(String(id ?? "")));
        const view = viewFor(ont, viewer), rid = resolve(view, id);
        if (!rid) return { found: false, items: [] };
        // boards stay out of Atlas (spec §6.7), so a board's ABOUT links come from WaterOS whichever backend answers
        const boards = rel && !sameRel("ABOUT", rel) ? [] : ont.links(rid, { rel: "ABOUT", dir: "in" }).filter((l) => ont.get(l.from)?.type === "Board").map((l) => ({ rel: l.rel, dir: "in", id: l.from }));
        const items = [...(await backend.neighbors(rid, rel)).filter((n) => ont.get(n.id)?.type !== "Board"), ...boards];
        // type and label from WaterOS, so a reader can draw the hop without a get per neighbour
        return { items: kept(view, items).map((n) => { const o = view.get(n.id); return { ...n, type: o.type, label: labelOf(o), cite: n.id }; }) };
      }
    },
    walkTool("upstream", upstreamOf),
    walkTool("downstream", downstreamOf),
    {
      name: "readings",
      description: `A sensor's value at each minute of [from, to] (to is clamped to the plant clock): a summary {n, min, max, mean, first, last, slopePerH, alarmHi, firstAboveAlarmAt (the first crossing in the window, not a continuous run), minutesAboveAlarm, stayedAboveAlarm (above at every minute with data), aboveAlarmSince (when the run still above alarm at the last point began, else null)} or the raw minute points (at most ${RAW_CAP}, evenly spaced, with truncated and count when cut). Stored values hold until they change; no-data minutes are left out, never read as zero. Defaults to the last 24 h of plant time.`,
      inputSchema: schema({ sensorId: str, from: str, to: str, agg: { enum: ["summary", "raw"] } }, ["sensorId"]),
      async run({ sensorId, from, to, agg = "summary" }, viewer) {
        const view = viewFor(ont, viewer), s = view.get(resolve(view, sensorId));
        if (s?.type !== "Sensor") return { found: false };
        const now = tel.now(), iso = (ms) => new Date(ms).toISOString();
        const empty = (why) => ({ id: s.id, points: [], note: `empty window: ${why}`, cite: `${s.id}@${from}..${to}` });
        if ([from, to].some((x) => x && Number.isNaN(Date.parse(x)))) return empty("from and to must be ISO times");
        if (!to || Date.parse(to) > Date.parse(now)) to = now; // never read past the plant clock, whichever backend answers
        from = from || iso(Date.parse(to) - 86400e3);
        // never before the telemetry window either, so no caller date can make the minute grid outrun it
        if (Date.parse(from) < Date.parse(tel.start)) from = tel.start;
        const cite = `${s.id}@${from}..${to}`, fromMs = Date.parse(from), toMs = Date.parse(to);
        if (!(fromMs <= toMs)) return empty(`from must be on or before to and the plant clock (${now})`);
        if (toMs - fromMs > Date.parse(tel.end) - Date.parse(tel.start)) return empty("longer than the telemetry window");
        // look back so the value held at `from` is known, then read every minute on the grid
        const grid = minuteGrid(await backend.readings(s, iso(fromMs - LOOKBACK), iso(toMs)), fromMs, toMs);
        if (!grid.length) return { id: s.id, points: [], note: "no data", cite };
        if (agg !== "raw") return { id: s.id, unit: s.unit, ...summary(grid, s.alarmHi), cite };
        if (grid.length <= RAW_CAP) return { id: s.id, unit: s.unit, points: grid, cite };
        const points = Array.from({ length: RAW_CAP }, (_, i) => grid[Math.round((i * (grid.length - 1)) / (RAW_CAP - 1))]);
        return { id: s.id, unit: s.unit, points, truncated: true, count: grid.length, cite };
      }
    },
    {
      name: "events",
      description: `Alerts, work orders and samples, optionally for one object, zone or project (its zones and assets) and a time window. kinds: ${EVENT_KINDS.join(", ")} (the default), ${ASKED_KINDS.join(", ")} (only when asked: the deviations raised on a part against its band, where your role reads past jobs), and ${RECORD_KINDS.join(" and ")}: the jobs (step records) and chat messages you are part of, people as role labels. A work order says who it is assigned to as assigneeRole, a role, where your role reads past jobs.`,
      inputSchema: schema({ scope: str, from: str, to: str, kinds: { type: "array", items: { enum: [...EVENT_KINDS, ...ASKED_KINDS, ...RECORD_KINDS] } } }),
      async run({ scope, from, to, kinds = EVENT_KINDS }, viewer) {
        stepUp(viewer, [].concat(kinds).some((k) => RECORD_KINDS.includes(k)));
        const view = viewFor(ont, viewer), sid = scope ? resolve(view, scope) : null, a = scope ? assetFor(view, scope) : null;
        if (scope && !sid) return { found: false, items: [] };
        // a project's scope is its zones, its assets and what it takes out of service (fix wave 2, U0, B-1)
        const prj = sid && view.get(sid)?.type === "Project" ? view.get(sid) : null;
        const ids = new Set([sid, a?.id, a?.positionId, ...(prj ? [...(prj.zoneIds || []), ...(prj.assetIds || []), ...(prj.takesOutOfService || []).map((t) => t.id)] : [])].filter(Boolean));
        const when = (o) => o.at || o.takenAt || o.planned || o.closed || o.startedAt || null;
        const inTime = (o) => { const t = Date.parse(when(o)); return (!from || t >= Date.parse(from)) && (!to || t <= Date.parse(to)); };
        const inScope = (o) => !sid || [o.zoneId, o.assetId, o.targetId, o.processUnitId, o.positionId, o.projectId].some((x) => ids.has(x)) || ids.has(view.zoneOf(o.id));
        const items = kinds.filter((k) => EVENT_KINDS.includes(k) || ASKED_KINDS.includes(k) || RECORD_KINDS.includes(k)).flatMap((k) => view.list(k, (o) => inScope(o) && inTime(o)))
          .map((o) => (READABLE.has(o.type) ? { ...record(view, o), at: when(o) } : { ...strip(derived(view, o)), at: when(o), cite: o.id })).sort((a, b) => String(a.at).localeCompare(String(b.at)));
        return { items: kept(view, items) };
      }
    },
    {
      name: "documents",
      description: "Document passages about an object and/or matching text, each cited by chunk id. Documents without chunks are searched through their procedure steps, cited <procedureId>#<stepId>. Boards are searched too: a closed board's conclusion (<boardId>#conclusion), its notes (<boardId>#<cardId>) and comments (<commentId>), each marked archived when it is history, not current. Text matches passages holding every word; when none does, the eight passages closest in meaning come back instead, marked match: \"semantic\" with a score, so check they answer the question.",
      inputSchema: schema({ aboutId: str, q: str }),
      async run({ aboutId, q }, viewer) {
        const view = viewFor(ont, viewer), a = aboutId ? assetFor(view, aboutId) : null, about = a ? a.id : aboutId ? resolve(view, aboutId) : null, s = String(q ?? "").toLowerCase();
        if (aboutId && !about) return { items: [] };
        // every word, not the exact phrase, each by its stem ("rating" finds "rated")
        // lexical AND with suffix stripping first (exact jargon such as "soft foot"); the semantic fallback below catches paraphrases
        const words = s.split(/\s+/).map((w) => w.replace(/^\W+|\W+$/g, "")).filter(Boolean).map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, "") : w));
        const has = (text) => words.every((w) => text.toLowerCase().includes(w));
        const near = new Set([about, view.get(about)?.positionId].filter(Boolean));
        // an asset's SOP and OEM manual GOVERN it; a synced document's chunks carry its asset
        const governs = new Set(a ? view.links(a.id, { rel: "GOVERNS", dir: "in" }).map((l) => l.from) : []);
        // and so do the documents of its make and model held on no other asset: OEM chapters, JSAs (Phase C ruling 11)
        if (a?.template) for (const d of view.list("Document", (x) => x.template === a.template && (!x.assetId || x.assetId === a.id))) governs.add(d.id);
        const isAbout = (c) => !about || c.documentId === about || governs.has(c.documentId) || near.has(c.assetId) || view.links(c.id, { rel: "ABOUT", dir: "out" }).some((l) => near.has(l.to));
        const all = view.list("Chunk"), chunked = new Set(all.map((c) => c.documentId)), heads = (c) => has(c.heading);
        const at = (c) => ont.get(c.documentId)?.at || "";
        // a snippet is cut after it is scrubbed, so no part of a hidden term is left at the cut (Phase E review 8, I1)
        const clean = claudeText(ont, view), snip = (s) => clean(String(s ?? "")).slice(0, 240);
        // every passage about the object that match() accepts; _text is the full passage, kept only for semantic ranking
        const pick = (match) => {
          const chunks = all.filter((c) => isAbout(c) && match(`${c.heading}\n${c.text}`))
            // dated documents (progress reports) about one object read newest first
            .sort((a, b) => (s ? heads(b) - heads(a) : 0) || (about ? at(b).localeCompare(at(a)) : 0) || a.order - b.order)
            .map((c) => ({ id: c.id, type: "Chunk", documentId: c.documentId, heading: c.heading, snippet: snip(c.text), cite: c.id, _text: `${c.heading}\n${c.text}` }));
          const steps = view.list("Procedure", (p) => !chunked.has(p.documentId) && (!about || about === p.id || about === p.documentId || governs.has(p.documentId))).flatMap((p) =>
            (p.steps || []).filter((st) => match(`${p.title}\n${st.text}`))
              .map((st) => ({ id: p.id, type: "ProcedureStep", documentId: p.documentId, step: st.step, snippet: st.text, ...stepFields(st), cite: `${p.id}#${st.id}`, _text: `${p.title}\n${st.text}` })));
          // a board is about itself and its aboutIds; conclusions first, then notes and comments, each newest first
          const boards = view.list("Board", (b) => !about || about === b.id || aboutIds(b).some((x) => near.has(x))).flatMap((b) => passagesOf(view, b))
            .filter((p) => match(`${p.heading}\n${p.text}`))
            .sort((a, b) => (b.type === "BoardConclusion") - (a.type === "BoardConclusion") || String(b.at ?? "").localeCompare(String(a.at ?? "")))
            .map(({ text, at, ...p }) => ({ ...p, snippet: snip(text), ...(p.type === "BoardNote" ? {} : { at }), _text: `${p.heading}\n${text}` }));
          return kept(view, [...chunks, ...steps, ...boards]);
        };
        let items = pick(has);
        // no passage has every word (a paraphrase, or a question asked whole): rank what the viewer may read by meaning instead
        if (!items.length && words.length && embed) {
          const pool = pick(() => true), [qv] = (await embed([s], "query")) ?? [], dv = qv && pool.length ? await embed(pool.map((i) => i._text), "document") : null;
          if (dv) items = pool.map((i, k) => ({ ...i, match: "semantic", score: +cosine(qv, dv[k]).toFixed(3) })).sort((a, b) => b.score - a.score).slice(0, 8);
        }
        return { items: items.map(({ _text, ...i }) => i) };
      }
    },
    {
      name: "project_status",
      description: "A project's four dashboard areas (people, plant and process, procedures, compliance), each with a status, summary and cited checks, rated for the viewer at the plant clock, and its open issues (header.openIssues, header.openIssueIds). projectId is an id, tag or exact title; progress reports are under documents.",
      inputSchema: schema({ projectId: str }, ["projectId"]),
      async run({ projectId }, viewer) {
        const view = viewFor(ont, viewer), t = String(projectId ?? "").trim().toLowerCase();
        const id = resolve(view, projectId) || view.list("Project", (p) => p.title?.toLowerCase() === t)[0]?.id;
        const r = id && projectIndicators(ont, tel, viewer, id);
        return r ? { found: true, ...r, cite: id } : { found: false };
      }
    },
    {
      name: "read",
      description: "One passage in full: a chunk id, a <procedureId>#<stepId> citation, or a board's <boardId>#conclusion, <boardId>#<cardId> (a note) or <commentId>.",
      inputSchema: schema({ chunkId: str }, ["chunkId"]),
      async run({ chunkId }, viewer) {
        // each passage only when its record passes sees(), as every other tool reads (review round 7: board passages didn't)
        const view = viewFor(ont, viewer), c = sees(view, chunkId) ? view.get(chunkId) : null;
        if (c?.type === "Chunk") return { found: true, id: c.id, documentId: c.documentId, heading: c.heading, text: c.text, cite: c.id };
        const [pid, sid] = String(chunkId).split("#"), p = sees(view, pid) ? view.get(pid) : null, st = p?.type === "Procedure" && (p.steps || []).find((x) => x.id === sid);
        const b = c?.type === "BoardComment" ? (sees(view, c.boardId) ? view.get(c.boardId) : null) : p?.type === "Board" ? p : null, bp = b && passagesOf(view, b).find((x) => x.cite === chunkId);
        if (bp) return { found: true, id: bp.id, boardId: bp.boardId, heading: bp.heading, text: bp.text, archived: bp.archived, cite: bp.cite };
        return st ? { found: true, id: p.id, documentId: p.documentId, step: st.step, text: st.text, ...stepFields(st), cite: chunkId } : { found: false };
      }
    },
    {
      name: "locate",
      description: "Where an object is in the 3D scene: its GeometryRefs (file, node, centroid, bbox), else its position's, else a sensor's anchor.",
      inputSchema: schema({ id: str }, ["id"]),
      async run({ id }, viewer) {
        const view = viewFor(ont, viewer), o = view.get(resolve(view, id));
        if (!o) return { items: [] };
        const geo = (x) => view.links(x, { rel: "HAS_GEOMETRY", dir: "out" }).map((l) => l.to);
        const holders = [o.positionId, ...view.links(o.id, { dir: "out" }).filter((l) => l.rel === "INSTALLED_AT" || l.rel === "CONTAINS").map((l) => l.to)].filter(Boolean);
        let ids = geo(o.id);
        if (!ids.length) ids = holders.flatMap(geo);
        if (!ids.length && o.anchor) ids = [o.anchor.geometryId];
        return { items: [...new Set(ids)].map((g) => view.get(g)).filter(Boolean).map((g) => ({ ...strip(g), cite: g.id })) };
      }
    },
    {
      name: "asset_context",
      description: "Everything about one asset for a maintenance job, at your level, in one call: specs (band, version, latest reading), parts with stock (onHand: physical count; reserved: held for a job; free: onHand less reserved), open issues (each with its cite), field notes and verified findings from it and its make-and-model sisters (each with sourceTag, verified, and its author's role as by), past jobs (asFound: as-found readings, and by: who did it, as a role) and deviations, the asset's own permit and every open zone or project permit that covers it (safety.zonePermits, covers: project or zone), any open permit past its expiry (safety.expiredPermits: it covers nothing), isolation points and zone hazard, the open work order's brief, open work, its active alerts (each with severity, score, evidence and its cite), the open proposals on the asset (what each asks for, approverRole, and the workOrderId and window it schedules), a filter's runHoursSinceBackwash and, with no specs, its sensors' alarm bands under specs, and the released procedure's steps (hazard, permit and isolation, expected minutes, each with its cite <procedureId>#<stepId> for read) with step medians, the safety pack (safety.pack: the isolation list and which points are applied, step hazards, JSA and PPE, lifting masses and beam SWL, MSDS, and its gaps, each document line cited by chunk id), and the OEM manual chapters to read and cite (manual). asset is an asset id, a position id or a tag such as HLP-B.",
      inputSchema: schema({ asset: str }, ["asset"]),
      async run({ asset }, viewer) {
        const jobs = !viewer?.outside || JOB_HISTORY_ROLES.has(viewer.role);
        const a = assetFor(viewFor(ont, viewer), asset), c = a && assetContext(ont, viewer, a.id, { now: tel.now(), jobs });
        return c ? { found: true, ...c, ...(!jobs && { withheld: `past jobs (as-found readings, who did them, step medians, deviations): not part of a ${String(viewer.role).replace(/_/g, " ")}'s work` }), cite: a.id } : { found: false };
      }
    },
    {
      name: "patterns",
      description: "What recurs at the plant, from the overnight review: faults by asset family and step, proposals turned down by agent and reason, assets asked about. Each pattern has its kind, subject, count since a date, status (accepted by an engineer, or proposed) and the ids it rests on (cites). Never about a person: no tool reads one person's habits. assetId (an id or tag) keeps the asset's own patterns and its family's; family, zoneId and agent narrow by subject; since keeps those written at or after it.",
      inputSchema: schema({ assetId: str, family: str, zoneId: str, agent: str, since: str }),
      async run({ assetId, family, zoneId, agent, since }, viewer) {
        const view = viewFor(ont, viewer), a = assetId ? assetFor(view, assetId) : null, z = zoneId ? resolve(view, zoneId) : null;
        if ((assetId && !a) || (zoneId && !z)) return { items: [] };
        const zoneOf = (s) => s.zoneId || (s.assetId && view.get(s.assetId)?.zoneId);
        const items = view.list("Pattern", (p) => { const s = p.subject || {};
          return (!a || s.assetId === a.id || (!!a.template && s.assetFamily === a.template)) && (!family || s.assetFamily === family) && (!z || zoneOf(s) === z) && (!agent || s.agent === agent) && (!since || String(p.at ?? "") >= since); })
          .sort((x, y) => (y.count ?? 0) - (x.count ?? 0) || x.id.localeCompare(y.id))
          .map((p) => ({ id: p.id, type: "Pattern", kind: p.kind, subject: p.subject, count: p.count, since: p.since, at: p.at, status: p.status, text: p.text, cites: p.cites || [], cite: p.id }));
        return { items: kept(view, items) };
      }
    },
    {
      name: "rollup",
      description: "A place today at your clearance: the site, a zone, or one asset (its line in the site's rollup), by asset: the topics captured and the counts of captures, verified notes and open cases, each with the ids it counts (cites). Topics only: never a person or a question's words. id is a site, zone or asset id or tag.",
      inputSchema: schema({ level: { enum: ["site", "zone", "asset"] }, id: str }, ["level", "id"]),
      async run({ level, id }, viewer) {
        // an asset's line comes from the site rollup (src/rollup.mjs builds the one site's, SITE-RB)
        const view = viewFor(ont, viewer), a = level === "asset" ? assetFor(view, id) : null, pid = level === "asset" ? (a && "SITE-RB") : resolve(view, id);
        // the strictest level this viewer sees, then the newest
        const r = pid && view.list("Rollup", (x) => x.place?.kind === (a ? "site" : level) && x.place?.id === pid && sees(view, x.id))
          .sort((x, y) => rank(y.level) - rank(x.level) || String(y.at).localeCompare(String(x.at)))[0];
        const items = r ? (r.items || []).filter((i) => !a || i.assetId === a.id) : [];
        if (!r || (a && !items.length)) return { found: false };
        return { found: true, type: "Rollup", place: a ? { kind: "asset", id: a.id } : r.place, level: r.level, at: r.at, title: a ? `${a.positionTag || a.id} today` : r.title, items, cite: r.id };
      }
    },
    {
      name: "people",
      description: "People {id, name, role} and where they are checked in {personId, zoneId, since}. WaterOS only; never sent to Atlas.",
      inputSchema: schema({ q: str, zoneId: str }),
      async run({ q, zoneId } = {}, viewer) {
        const view = viewFor(ont, viewer), s = String(q ?? "").toLowerCase();
        const people = view.list("Person", (p) => !s || [p.id, p.name, p.role].some((x) => x && x.toLowerCase().includes(s))).map((p) => ({ id: p.id, name: p.name, role: p.role, cite: p.id }));
        const who = new Set(people.map((p) => p.id));
        const presence = view.list("Presence", (x) => (!zoneId || x.zoneId === zoneId) && (!s || who.has(x.personId)))
          .map((x) => ({ id: x.id, personId: x.personId, zoneId: x.zoneId, since: x.since, cite: x.id }));
        return { people, presence };
      }
    }
  ];
  // every tool but people (the one door to people data) is scrubbed; cypher drops whole rows instead, below.
  // `read` (a Set, optional) collects each record with an audience the result handed over (a chat, a job, an Issue, a
  // stored answer), by the ids in the result before the scrub, whether or not Claude cites it: what the caller stores
  // from this turn keeps their audience (G1a review, C1 and C2). It also collects each record the viewer sees only by a
  // grant, audience or not, so a stored answer resting on one stays the asker's (U1 fix round 2)
  const audienced = (view, right, v, into) => { if (typeof v === "string") { const id = v.split(/[@#]/)[0], o = view.get(id); if (o?.audience || READABLE.has(o?.type) || (o && !right.get(id))) into.add(id); } else if (v && typeof v === "object") for (const x of Object.values(v)) audienced(view, right, x, into); };
  for (const t of tools) if (t.name !== "people") {
    const run = t.run;
    t.run = async (input = {}, viewer, read) => { const view = viewFor(ont, viewer), out = await run(input, viewer); if (read) audienced(view, ont.view(viewer, { grants: false }), out, read); return scrub(view, out); };
  }

  if (env.WWOS_KG_CYPHER === "1") tools.push({
    name: "cypher",
    description: "Read-only openCypher against the Atlas riverbend domain. Linted first: no writes, type tests in WHERE (never a label on a traversal's far end), no inline property maps.",
    minClearance: "manager",
    inputSchema: schema({ query: str, params: { type: "object" } }, ["query"]),
    async run({ query, params }, viewer) {
      if (rank(viewer?.clearance) < rank("manager")) return { ok: false, errors: ["cypher is manager only"] };
      const lint = lintCypher(query);
      if (!lint.ok) return lint;
      const view = viewFor(ont, viewer), r = await backend.cypher(query, params || {});
      // a row naming a WaterOS object the viewer may not see (or a person) is dropped whole, so columns stay aligned;
      // rows are tables, so the query is the citation
      const bad = (v) => (Array.isArray(v) ? v.some(bad) : hidden(view, v));
      const t = claudeText(ont, view), cell = (v) => (typeof v === "string" ? t(v) : Array.isArray(v) ? v.map(cell) : v); // names out too (review 3, M1)
      return { ok: true, columns: r.columns, rows: r.rows.filter((row) => !row.some(bad)).map((row) => row.map(cell)), cite: `cypher:${query}` };
    }
  });
  // The whole graph the backend holds, as the viewer may see it: for the console's graph view, not an agent tool (an
  // agent explores with search and neighbors). null when the backend cannot list its graph (memory: the view draws the
  // released model itself). A feeds edge on a line the viewer may not see is dropped like its hidden ends.
  tools.graph = async (viewer) => {
    if (!backend.graph) return null;
    const view = viewFor(ont, viewer), { nodes, edges } = await backend.graph();
    const shown = nodes.filter((n) => sees(view, n.id)).map((n) => { const o = view.get(n.id); return { id: n.id, type: o.type, label: n.label || labelOf(o) }; });
    const ids = new Set(shown.map((n) => n.id));
    return { nodes: shown, edges: edges.filter((e) => ids.has(e.from) && ids.has(e.to) && (!e.lineId || view.get(e.lineId))) };
  };
  // warm the model and the static passages at boot so the first paraphrase does not wait for them (boards embed on first use);
  // texts as documents' pick() builds them, so the cache hits; local only, nothing is sent anywhere
  tools.warm = !embed ? null : embed([...ont.list("Chunk").map((c) => `${c.heading}\n${c.text}`),
    ...ont.list("Procedure").flatMap((p) => (p.steps || []).map((st) => `${p.title}\n${st.text}`))], "document").catch(() => null);
  return tools;
}
