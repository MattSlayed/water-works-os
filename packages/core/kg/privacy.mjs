// The graph privacy block: what a viewer may read, by clearance, role and audience, and what Claude may read of it. Server-side
// pruning is the one rule every graph tool and every text sent to Claude passes through; nothing here is industry-specific.
import { rank, PEOPLE } from "../ontology.mjs";
import { UNITS } from "../registry.mjs";

export const EVENT_KINDS = ["Alert", "WorkOrder", "Sample"], RECORD_KINDS = ["Execution", "Message"];
// asked for by name only, never by default: a deviation is a past job's (R2), so sees() drops it for a role without job history (fix wave 1, T3, B-4)
export const ASKED_KINDS = ["Deviation"];
// G1a (product owner, 2026-11-20): a chat, its messages and a job are KG records for a viewer whose own view holds them
// (their audience, as the UI reads them; a manager with an id holds all, the board agent none), shaped by record() below
export const READABLE = new Set(["Channel", "Message", "Execution"]);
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
export const RECORD_ID = /^\s*(MSG|EXE|CHN)-/i;
export const stepUp = (viewer, asks) => { if (viewer?.outside?.stepUp && asks) throw Object.assign(new Error("insufficient_scope"), { scope: "wateros.read wateros.private" }); };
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
export const PLAIN = { WorkOrder: new Set([...COMMON, "title", "priority", "requested", "planned", "closed", "permitId", "source"]),
  Permit: new Set([...COMMON, "zoneId", "workOrderId", "projectId", "opened", "closed", "expires", "isolations", "covers"]),
  PermitRequest: new Set([...COMMON, "zoneId", "workOrderId", "permitId", "at", "issuedAt"]),
  // an audit record or a proposal carries its action's inputs (a reading, a note, hours): without them by default (round 5)
  Decision: new Set([...COMMON, "action", "at", "actorKind", "objects", "reversed", "reversedBy"]),
  // what a process proposal asks for and who approves it are not a job's inputs (fix wave 1, T3, B-9)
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
export const noJobs = (view) => { const v = viewers.get(view); return !!v?.outside && !JOB_HISTORY_ROLES.has(v.role); };
export const sees = (view, id) => { const o = typeof id === "string" && view.get(id); return !!o && !PRIVATE.has(o.type) && !(noJobs(view) && !openToAll(o, viewers.get(view)?.role, view)) && (!READABLE.has(o.type) || !shut(view) && (Array.isArray(o.audience) || allAudiences(view))); };
export const kept = (view, items) => items.filter((i) => sees(view, i.id));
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
// shortcut: "P 12" alone, or with a unit no extension registered, still reads as P-012; the pack lists its units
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
  // the reading units come from the registry (the core's own, plus each loaded pack's), so a unit nobody registered reads as an id
  const UNIT = new RegExp(String.raw`^\s*(?:[.,]\d|(?:${UNITS.join("|")})(?!\p{L}))`, "iu");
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
export const claudeText = (ont, view) => {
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
// an outside assistant never gets the people door or raw cypher (Phase H1)
const OUTSIDE_OFF = new Set(["people", "cypher"]);
export const toolsFor = (tools, viewer) => tools.filter((t) => (!t.minClearance || rank(viewer?.clearance) >= rank(t.minClearance)) && !(viewer?.outside && OUTSIDE_OFF.has(t.name)));
