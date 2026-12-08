// Typed ontology actions, shared by people and agents (PRD §6.3, AD-02), and the action service that applies the
// autonomy dial (BR-04, BR-05, FR-AGT-004) and writes Decisions, Proposals and Feedback (FR-GOV-002).
import { rank, PEOPLE } from "@novatek/core/ontology.mjs";
import { currentProcedure, procedureFor, stepLock, isolationOf, bandCheck, partNamesIn, stepRequires, staleAfter, reviewEvent, isStale, stepNamed, verifiedIso, jobIsolation, pointIso, qualifies, grantable } from "./functions.mjs";
import { packageHash, currentPlantModel, writePlant } from "./plant.mjs";
import { specFor, specId, promotionGap, dreamPromotion, DREAM_NEVER, MODES, checkWrite, approvalTerms, expectedEffect, shadowId, APPROVER_ROLES, answersFor } from "./harness.mjs";
import { REASON_CODES, SETTINGS, V1_SKILL, releaseHash, releasedFor, casesFor, replayCases, skillFor, searchSettings, STALE_SUGGESTION, roleLabel } from "./agent-release.mjs";
import { unnamer } from "./kg/tools.mjs";
import { digestDoc } from "./digest.mjs";
import { jobBrief, readingNeed, pastJobs, noteScopeText, roleOf } from "./brief.mjs";
import { validateStatement, replay } from "./studio.mjs";
import { TEMPLATES } from "./templates.mjs";
import { applyOp, prefill, neededLevel, procedureLevel, refIds, aboutIds } from "./boards.mjs";
import { subjectHash, policyId } from "./mcp-auth.mjs";
import { packSources, renderPack, packHash, REF_VIEWER, draftHash } from "./context-pack.mjs";
import { transcriptChunk } from "./capture.mjs";
import { buildRollups } from "./rollup.mjs";

export const LEVELS = ["read", "draft", "notify", "propose", "act"];
const lv = (l) => LEVELS.indexOf(l);

let seq = 0;
const nextId = (p) => `${p}-${String(++seq).padStart(5, "0")}`;
// A restored state carries the counter, so a new id never lands on a saved object (src/state.mjs).
export const actionIds = { get: () => seq, reserve: (n) => { seq = Math.max(seq, n); } };
const wallClock = () => new Date().toISOString();

// needs: the level an actor must hold to apply the action directly. ceiling: the most an agent may ever hold
// for it ("human" = never an agent). minClearance: the least clearance of the actor (or the person an agent acts for).
const def = (needs, ceiling, required, apply, minClearance = "technician") => ({ needs, ceiling, required, apply, minClearance });

// The revert is relative (agents design §4.6): it restores only the fields that still hold what the patch wrote, so a
// later edit by someone else is kept; it returns { kept: [fields] }.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const setProps = (ont, id, patch) => {
  const prev = ont.get(id);
  if (!prev) throw new Error(`not found: ${id}`);
  const old = Object.fromEntries(Object.keys(patch).map((k) => [k, prev[k]]));
  ont.upsert({ id, type: prev.type, ...patch });
  return () => {
    const cur = ont.get(id), kept = Object.keys(patch).filter((k) => !same(cur[k], patch[k]));
    ont.upsert({ id, type: prev.type, ...Object.fromEntries(Object.entries(old).filter(([k]) => !kept.includes(k))) });
    return { kept };
  };
};
// a withdrawn note takes the Finding its verify made with it, so nothing passes its words on (Phase E review 2, I-a);
// the returned undo brings both back
const withdrawNote = (ont, id) => {
  const undos = [setProps(ont, id, { state: "withdrawn", status: "deprecated" }), ...ont.list("Finding", (f) => f.fromNoteId === id).map((f) => setProps(ont, f.id, { verified: false, state: "withdrawn" }))];
  // and the notifications its verify sent, which quote it (review 3, M3)
  const told = ont.list("Notification", (n) => n.aboutId === id);
  told.forEach((n) => ont.remove(n.id));
  return () => { undos.forEach((u) => u()); told.forEach((n) => ont.upsert(n)); };
};
// a replay refusal names five failed cases and says how many more, so the count and the list agree (fix wave 3, V4, D-3)
const failedIds = (f) => `${f.slice(0, 5).join(", ")}${f.length > 5 ? ` and ${f.length - 5} more` : ""}`;
// a person's reason inside a sentence: cut, and its own full stop dropped, so the sentence ends with one
const stopped = (t) => String(t ?? "").slice(0, 300).replace(/[.\s]+$/, "");
// The plant dream's merge (floor story design §8): into takes every contributor and the strictest level of what it took
// in; the others are kept, "merged" and linked MERGED_INTO. premerge holds what into had, so unmerge works from the data
// after a restart; the returned undo is the in-memory reverse.
const creditOf = (n) => n.contributorIds || [n.contributorId || n.authorId].filter(Boolean);
// a photo-only capture whose only text is capture_knowledge's placeholder: alike in words, so never merged or compared
export const awaitingTranscript = (n) => String(n?.text ?? "").startsWith("Needs a transcript (");
const mergeable = (n) => n?.type === "KnowledgeNote" && n.status === "candidate" && !n.verified && !["withdrawn", "merged"].includes(n.state) && !awaitingTranscript(n);
const mergeNotes = (ont, into, froms, at) => {
  const level = [into, ...froms].map((n) => n.minClearance ?? null).reduce((a, c) => (rank(c) > rank(a) ? c : a), null);
  const undos = [setProps(ont, into.id, { contributorIds: [...new Set([into, ...froms].flatMap(creditOf))], minClearance: level, mergedFrom: [...(into.mergedFrom || []), ...froms.map((n) => n.id)],
    premerge: into.premerge || { contributorIds: into.contributorIds ?? null, minClearance: into.minClearance ?? null } })];
  for (const n of froms) { undos.push(setProps(ont, n.id, { state: "merged", mergedInto: into.id, mergedAt: at })); ont.link(n.id, "MERGED_INTO", into.id); }
  return () => { undos.forEach((u) => u()); froms.forEach((n) => ont.unlink(n.id, "MERGED_INTO", into.id)); };
};
// What accepting a DreamReport item does, by its proposal; each only on what the item cites. Returns {objects, revert,
// undo} or null; undo is the data that puts back what it changed ([{id, ...props}]), kept on an item the dream accepted
// itself, so a person undoes it after a restart (undo_dream_item; Review Focus 3).
const citedPattern = (ont, q, it) => {
  const x = it.cites.includes(q.patternId) ? ont.get(q.patternId) : null;
  if (x?.type !== "Pattern") throw new Error(`${q.patternId} is not a pattern this item cites`);
  return x;
};
const DREAM_APPLY = {
  none: () => null,
  archive: (ont, q, it) => {
    const n = it.cites.includes(q.noteId) ? ont.get(q.noteId) : null;
    if (n?.type !== "KnowledgeNote" || n.state === "withdrawn") throw new Error(`${q.noteId} is not a live note this item cites`);
    // shortcut: the notifications withdrawNote removes are not in undo; they went out when the note was verified
    const undo = [{ id: n.id, state: n.state ?? null, status: n.status ?? null }, ...ont.list("Finding", (f) => f.fromNoteId === n.id).map((f) => ({ id: f.id, verified: f.verified ?? null, state: f.state ?? null }))];
    return { objects: [n.id], revert: withdrawNote(ont, n.id), undo };
  },
  // a candidate repeating a verified note goes to verify_knowledge_note, an engineer's act (never promoted: DREAM_NEVER)
  verify: (ont, q, it, ctx) => {
    const n = it.cites.includes(q.noteId) ? ont.get(q.noteId) : null;
    if (!mergeable(n)) throw new Error(`${q.noteId} is not an unverified candidate this item cites`);
    return ACTIONS.verify_knowledge_note.apply(ont, { noteId: n.id, scope: q.scope }, ctx);
  },
  accept_pattern: (ont, q, it, ctx) => {
    const x = citedPattern(ont, q, it);
    return { objects: [x.id], revert: setProps(ont, x.id, { status: "accepted", acceptedAt: ctx.now() }), undo: [{ id: x.id, status: x.status ?? null, acceptedAt: x.acceptedAt ?? null }] };
  },
  // the pattern to the stewards who own the change, through record_suggestion as the dream's (its allowlist): SOP authors
  // for a fault, every c-author holder otherwise; each holder cleared for the pattern, once
  suggest: (ont, q, it, ctx) => {
    const x = citedPattern(ont, q, it), today = ctx.now().slice(0, 10), level = neededLevel(ont, x.id);
    const to = [...new Set(ont.list("Competency", (c) => c.competency === "c-author" && c.validTo >= today).map((c) => c.personId))]
      .filter((id) => (x.kind !== "fault" || ont.get(id)?.orgId !== "ORG-NOVATEK") && rank(ont.get(id)?.clearance) >= rank(level)
        && !ont.list("Suggestion", (s) => s.signal === "dream-pattern" && s.key === x.id && s.personId === id).length);
    if (!to.length) throw new Error(`no steward left to put ${x.id} to`);
    const as = { ...ctx, actor: { kind: "agent", id: "Plant Dream", clearance: ctx.actor.clearance } };
    const done = to.map((personId) => ACTIONS.record_suggestion.apply(ont, { personId, signal: "dream-pattern", key: x.id, title: `${x.text}: review it`, evidence: x.cites, basis: x.text, proposal: { patternId: x.id } }, as));
    const ids = done.flatMap((d) => d.objects);
    return { objects: [x.id, ...ids], revert: () => done.forEach((d) => d.revert()), undo: ids.map((id) => ({ id, state: "withdrawn" })) };
  }
};
export const DREAM_CATEGORIES = ["contradiction", "retire", "verify-merge", "pattern", "steward"];
// a new id never lands on an object already there (an id Odoo holds from an earlier boot, A2 review 2): refuse, never merge
const create = (ont, obj, linksTo = []) => {
  if (ont.get(obj.id)) throw new Error(`${obj.id} already exists`);
  const o = ont.upsert(obj);
  for (const [rel, to] of linksTo) if (to && ont.get(to)) ont.link(o.id, rel, to);
  return o;
};
// A board is ABOUT its origin and every live or archived card ref (plan phase 4, ruling 12), so neighbors finds it by
// its cards and a deleted card leaves no link. Duplicates go too.
const syncAbout = (ont, boardId, want = aboutIds(ont.get(boardId))) => {
  const keep = new Set(want.filter((id) => ont.get(id)));
  for (const l of ont.links(boardId, { rel: "ABOUT", dir: "out" })) if (!keep.delete(l.to)) ont.unlink(boardId, "ABOUT", l.to);
  for (const to of keep) ont.link(boardId, "ABOUT", to);
};

// Parameters that name an object: the type it must be. Every named object must also be visible to the actor.
const TARGET_TYPES = { sceneId: ["Scene"], aoiId: ["Region"], detectionId: ["GeoDetection"], chemicalId: ["Chemical"], modelId: ["PlantModel"], channelId: ["Channel"], messageId: ["Message"], documentId: ["Draft"], onBehalfOf: ["Person", "Project"], procedureId: ["Procedure"], executionId: ["Execution"], issueId: ["Issue"], noteId: ["KnowledgeNote"], personId: ["Person"], projectId: ["Project"], workOrderId: ["WorkOrder"], assetId: ["Asset"], partIds: ["Part"], partId: ["Part"], alertId: ["Alert"], permitId: ["Permit"], isolationPointId: ["IsolationPoint"], assigneeId: ["Person"], holderId: ["Person"], intakeId: ["DocumentIntake"], suggestionId: ["Suggestion"], itemId: ["Part", "Chemical"], targetId: null, boardId: ["Board"], originId: null, commentId: ["BoardComment"], reportId: ["DreamReport"], intoId: ["KnowledgeNote"] };
const PATCHABLE = ["title", "priority", "state", "planned", "hours", "closed"];
const ISSUE_STATES = ["open", "triaged", "in_work", "done", "dropped"];
const PERMIT_KINDS = ["general", "electrical", "chemical", "confined_space"]; // the CMMS's permit kinds
// The person an action is done by or for: an agent acts for the person who launched it.
const actorId = (ctx) => ctx.actor.onBehalfOf || ctx.actor.id;
// A stored Answer or ProjectSnapshot quotes a board when it cites the board or one of its comments (plan phase 4, ruling 15).
// hit(citedId) says whether a cited id names what is being raised or deleted.
const named = (ids) => (id) => ids.has(String(id).split(/[@#]/)[0]);
const cites = (o, hit) => (o?.citations || []).some((c) => hit(String(c?.id)));
// A stored one quoting it is quoted in turn by its own id (a turn citing a snapshot, a snapshot citing an answer), so
// the hit grows by their ids to a fixed point (review round 3): the stored quotes, and a hit that names them too.
const boardQuotes = (ont, hit) => {
  const found = new Map(), all = (id) => hit(id) || found.has(String(id).split(/[@#]/)[0]);
  for (let more = true; more;) {
    more = false;
    for (const o of [...ont.list("Answer"), ...ont.list("ProjectSnapshot")]) if (!found.has(o.id) && cites(o, all)) { found.set(o.id, o); more = true; }
  }
  return { quotes: [...found.values()], hit: all };
};
// Ruling 15 on boards: chat turns and answer cards that quote it go, whole, from every board below keep (from every board
// when keep is null), live or archived, with their arrows; the cited id leaves the source line of any card a turn made.
// A doc a removed turn made goes with it, cited or not, since it restates the turn; its other cards stay. A doc of an
// @agent comment's turn goes with that comment (ruling 29). A card of any kind holding a quoting Answer or Snapshot goes
// too, since its id would be left above the board (review round 4), and so does an origin naming one, or a person's data,
// set before such origins were refused (review round 5). Each touched board takes a new version.
const unquote = (ont, at, hit, { keep = null, commentId = null } = {}) => {
  // a brainstorm turn quotes the boards its "already tried" list names; an idea card quotes its own cites (floor story Task 9)
  const quotes = (x) => (commentId != null && x.commentId === commentId) || cites(x, hit) || (x.tried || []).some((t) => hit(t.boardId)) || (x.cites || []).some((c) => hit(String(c?.id)));
  for (const b of ont.list("Board", (o) => o.status !== "deleted" && (keep == null || rank(o.minClearance) < rank(keep)))) {
    const made = new Set([...b.cards, ...b.archived.map((a) => a.item)].flatMap((k) => (k.kind === "chat" ? k.opts.turns.filter(quotes).flatMap((t) => t.made || []) : [])));
    const fix = (k) => {
      if ((k.kind === "answer" && (made.has(k.id) || quotes(k.opts))) || (k.kind === "idea" && quotes(k.opts)) || refIds(k).some(hit)) return null;
      const n = k.kind === "chat" && k.opts.turns.some(quotes) ? { ...k, opts: { turns: k.opts.turns.filter((t) => !quotes(t)) } } : k, from = n.opts?.agent?.from;
      return from?.some(hit) ? { ...n, opts: { ...n.opts, agent: { ...n.opts.agent, from: from.filter((id) => !hit(id)) } } } : n;
    };
    const cards = b.cards.map(fix), archived = b.archived.map((a) => ({ ...a, item: fix(a.item) }));
    const origin = b.origin && (hit(b.origin.id) || PEOPLE.has(b.origin.type)) ? null : b.origin ?? null;
    if (origin === (b.origin ?? null) && cards.every((k, i) => k === b.cards[i]) && archived.every((a, i) => a.item === b.archived[i].item)) continue;
    const gone = new Set([...b.cards.filter((k, i) => !cards[i]), ...b.archived.filter((a, i) => !archived[i].item).map((a) => a.item)].map((k) => k.id));
    const ends = (x) => !gone.has(x.from) && !gone.has(x.to);
    ont.upsert({ id: b.id, type: "Board", cards: cards.filter(Boolean), arrows: (b.arrows || []).filter(ends), archived: archived.filter((a) => a.item && ends(a.item)), origin, version: b.version + 1, updatedAt: at });
    syncAbout(ont, b.id);
  }
};
const boardTitle = (t) => { if (typeof t !== "string" || !t.length || t.length > 120) throw new Error("a title is 1 to 120 characters"); return t; };
// a card id only (the server's own for a new card): free text here would outlive a delete
const boardRedact = (p, res) => { const id = res?.cardId ?? res?.arrowId ?? p.op?.id; return { boardId: p.boardId ?? null, originId: p.originId ?? null, op: typeof p.op?.op === "string" ? p.op.op.slice(0, 20) : null, id: /^[ca]\d{1,6}$/.test(id) ? id : null }; };
// a comment's text and mentions are content that goes with a delete, so its decision keeps only which board, comment and card
const keep = (v, re) => (typeof v === "string" && re.test(v) ? v : null);
const commentRedact = (p, res) => ({ boardId: keep(p.boardId, /^BRD-\d+$/), commentId: keep(res?.commentId ?? p.commentId, /^BCM-\d+$/), cardId: keep(p.cardId, /^c\d{1,6}$/) });
// The board a notification is about: the board itself, or a comment's board (ruling 8), else null.
const boardAbout = (ont, id) => { const o = typeof id === "string" ? ont.get(id) : null; return o?.type === "Board" ? o : o?.type === "BoardComment" ? ont.get(o.boardId) : null; };
// Only people at or above the board's level may be told about it (spec §6.4).
const mayHear = (ont, board, id) => {
  const who = ont.get(id);
  if (who?.type !== "Person") throw new Error(`${id} is not a person`);
  if (rank(who.clearance) < rank(board.minClearance)) throw new Error(`${who.name} can't see this board; it is ${board.minClearance}`);
};
const commentOn = (ont, p) => { const c = ont.get(p.commentId); if (c.boardId !== p.boardId) throw new Error(`commentId ${p.commentId} not found`); return c; };
// a removed comment takes its notifications with it: its mentions, and any notify about it
const dropNotes = (ont, ids) => { for (const n of ont.list("Notification", (x) => ids.has(x.commentId) || ids.has(x.aboutId))) ont.remove(n.id); };
const atLeast = (ctx, c) => rank(ctx.actor.clearance) >= rank(c);
// The assets a verified note reaches (Phase E rulings 2-3): every asset in its scope, above the note's own level too. The
// knowledge is about the asset, so each person's own access decides what they see of it, quietly (product owner,
// 2026-11-21); the object routes show each viewer only the reach they may see.
const NOTE_SCOPES = ["asset", "family", "site"];
const noteReach = (ont, n, scope) => {
  const src = n.assetId ? ont.get(n.assetId) : null;
  if (scope === "site") return ont.list("Asset").map((a) => a.id);
  if (!src) throw new Error(`${n.id} is on no asset; verify it for the site`);
  if (scope === "asset") return [src.id];
  if (!src.template) throw new Error(`${src.positionTag || src.id} has no family; verify it for the asset or the site`);
  return ont.list("Asset", (a) => a.template === src.template).map((a) => a.id);
};
// Each assignee of open or upcoming work in a verified note's reach is told once, if their own view holds the note and
// the work (Phase E ruling 4). Returns the notification ids.
const tellReach = (ont, n, ctx) => {
  const reach = new Set(n.reach), level = neededLevel(ont, n.id), tag = (id) => ont.get(id)?.positionTag || id;
  const by = ont.get(actorId(ctx))?.name || actorId(ctx), text = n.text.length > 300 ? `${n.text.slice(0, 300)}…` : n.text;
  const wos = Map.groupBy(ont.list("WorkOrder", (w) => reach.has(w.assetId) && w.assigneeId && !["closed", "cancelled"].includes(w.state)), (w) => w.assigneeId);
  return [...wos].flatMap(([pid, ws]) => {
    const who = ont.get(pid), v = who?.type === "Person" ? ont.view({ id: who.id, clearance: who.clearance }) : null, mine = v ? ws.filter((w) => v.get(w.id)) : [];
    if (!mine.length || !v.get(n.id)) return [];
    const message = `${by} verified a field note for ${noteScopeText(ont.get, n)}: "${text}" (${n.id}${n.assetId ? `, from ${tag(n.assetId)}` : ""}). It applies to your ${mine.map((w) => `${w.id} on ${tag(w.assetId)}`).join(", ")}.`;
    return [create(ont, { id: nextId("NTF"), type: "Notification", to: [pid], audience: [pid], minClearance: level, message, aboutId: n.id, at: ctx.now() }).id];
  });
};
// The person holds the job's competence (Phase G2): schedule_work, start_execution and an abandon's undo, as the Scheduler
// asks, plus the zone's hazard competence, and their own view holds the work order (G2 review round 2). The refusal names
// the competence or the work order, never the person.
// Assignment grants sight (product owner ruling, G2 review round 3): a person who can't see the work order only because
// of its zone may still be given it, by a human at supervisor clearance or above (the actor, or the approver of an
// agent's proposal), or by the reverser of an undo that brings them back (review round 5). A person already holding a
// grant on it (a supervisor assigned them) needs no new human to start their own job. Returns whether the person needs a
// grant (they don't see the work order by right); the caller adds its reason.
const byRight = (ont, wo, pid) => { const x = ont.get(pid); return x?.type === "Person" && !!ont.view({ id: x.id, clearance: x.clearance }, { grants: false }).get(wo.id); };
// selfStart: the person starting their own job; only then does a grant they already hold stand in for a supervisor. A
// grant-holder never authorises sight for an assignment, theirs or anyone's (G2 review round 6).
const competent = (ont, wo, personId, ctx, who, { selfStart = false } = {}) => {
  const person = ont.get(personId);
  if (person?.type !== "Person") throw new Error(`${who} can't see ${wo.id}`);
  const right = byRight(ont, wo, person.id), held = selfStart && !ctx.reverser && actorId(ctx) === person.id && !!ont.get(`GRT-${wo.id}-${person.id}`);
  const human = ont.get(ctx.reverser ? ctx.reverser.id : ctx.actor.kind === "person" ? actorId(ctx) : ctx.approvedBy ?? "");
  if (!right && !(grantable(person, wo) && (held || (human?.type === "Person" && rank(human.clearance) >= rank("supervisor"))))) throw new Error(`${who} can't see ${wo.id}`);
  const asset = ont.get(wo.assetId), q = qualifies(person, ont.list("Competency"), { asset, zone: ont.get(asset?.zoneId ?? ""), wo }, ctx.now().slice(0, 10));
  if (!q.ok) throw new Error(`${who} needs ${q.need.type}: ${q.reasons.join("; ")}`);
  return !right;
};
// Grants are private Grant records (people data, audience: the grantee), never fields on plant objects (G2 review round
// 4). A job grant gives the person a work order, its asset, the asset's zone (for its hazard) and their Briefs on it; the
// view derives the asset's open permits and isolation points from it. An own grant keeps only their Execution (round 5).
// A job grant stands on its reasons (round 5): an assignment ("assign") while the person is the assignee, a job ("job")
// while that Execution runs. A reason made by an action names its Decision (`dec`, filled in by apply) and falls when that
// decision is reversed; one an undo made names the reverser who passed the gate (`by`, no `dec`). Made only through the gate.
const PENDING = "PENDING";
const addReason = (ont, wo, pid, reason, ctx, extra = []) => {
  const id = `GRT-${wo.id}-${pid}`, cur = ont.get(id);
  const human = ctx.reverser ? ctx.reverser.id : ctx.actor.kind === "person" ? actorId(ctx) : ctx.approvedBy ?? null;
  const objects = [...new Set([...(cur?.objects || [wo.id, wo.assetId, ont.get(wo.assetId)?.zoneId].filter((x) => x && ont.get(x))), ...extra])];
  ont.upsert({ ...(cur || { id, type: "Grant", kind: "job", to: pid, wo: wo.id, audience: [pid], minClearance: null, at: ctx.now() }), objects,
    by: [...(cur?.by || []), { kind: reason.kind, ...(reason.ex ? { ex: reason.ex } : {}), dec: ctx.reverser ? null : PENDING, by: human, at: ctx.now() }] });
  return id;
};
// Keep each job grant's standing reasons, and drop a grant with none or on an ended work order. Run after every action and
// inside every undo (apply wraps both; reversing: the decision being undone), and after an Odoo sync. Never adds a grant.
export const reconcileGrants = (ont, reversing = null) => {
  for (const g of ont.list("Grant", (x) => x.kind === "job")) {
    const wo = ont.get(g.wo), live = !!wo && !["closed", "cancelled"].includes(wo.state);
    const decided = (r) => !r.dec || r.dec === PENDING || (r.dec !== reversing && ont.get(r.dec)?.type === "Decision" && !ont.get(r.dec).reversed);
    const stands = (r) => decided(r) && (r.kind === "assign" ? wo.assigneeId === g.to : ont.get(r.ex)?.state === "running");
    const keep = live ? (g.by || []).filter(stands) : [];
    if (!keep.length) ont.remove(g.id);
    else if (keep.length < (g.by || []).length) ont.upsert({ id: g.id, type: "Grant", by: keep });
  }
};
// An undo that makes people need sight again (an assignee back, a job running again) runs the gate for each, with the
// reverser as the human, before it changes anything (it throws to refuse); returns what adds their reasons afterwards.
const regate = (ont, wo, needs, ctx, by) => {
  if (!by) return () => {}; // no reverser named: nothing is granted (the safe direction)
  const rc ={ ...ctx, actor: by, approvedBy: null, reverser: by };
  const ok = needs.filter((n, i) => n.pid && !byRight(ont, wo, n.pid) && needs.findIndex((m) => m.pid === n.pid && m.kind === n.kind && m.ex === n.ex) === i && competent(ont, wo, n.pid, rc, n.kind === "assign" ? "the assignee" : "the person"));
  return () => ok.forEach((n) => addReason(ont, ont.get(wo.id), n.pid, n, rc));
};
// a notice to one person about a work order they see (by right or a grant), at no level above their own: the audience limits it
const noticeLevel = (ont, woId, person) => (rank(neededLevel(ont, woId)) > rank(person.clearance) ? person.clearance : neededLevel(ont, woId));
// who may verify an isolation (G2 review round 2), beside supervisor clearance
const VERIFIERS = ["shift_supervisor", "safety_officer", "reliability_engineer", "works_manager"];
// An isolation no longer waits: it leaves the "waits for verification" notices of its permit, and one left waiting on
// nothing goes. Returns the undo.
const unwait = (ont, ptId, isoId) => {
  const was = ont.list("Notification", (n) => n.verifyFor === ptId && (n.isoIds || []).includes(isoId)).map((n) => ({ ...n }));
  for (const n of was) { const left = n.isoIds.filter((i) => i !== isoId); if (left.length) ont.upsert({ id: n.id, type: "Notification", isoIds: left }); else ont.remove(n.id); }
  // the undo adds only this isolation back: to the notice that waits now for that person, else a fresh copy of the old one
  return () => { for (const n of was) {
    const cur = ont.get(n.id) || ont.list("Notification", (m) => m.verifyFor === ptId && m.to.includes(n.to[0]))[0];
    ont.upsert(cur ? { id: cur.id, type: "Notification", isoIds: [...new Set([...(cur.isoIds || []), isoId])] } : { ...n, isoIds: [isoId] });
  } };
};
// the shift supervisor(s) to tell about an object: the actor's own, if a shift supervisor who can see it, else every one who can
// (Phase C ruling 7)
const supervisorsFor = (ont, ctx, ...ids) => {
  const sees = (x) => { const v = ont.view({ id: x.id, clearance: x.clearance }); return ids.every((id) => v.get(id)); }, own = ont.get(ont.get(actorId(ctx))?.supervisorId ?? "");
  return own?.role === "shift_supervisor" && sees(own) ? [own] : ont.list("Person", (x) => x.role === "shift_supervisor" && sees(x));
};
// the systems of record a system actor names (Phase G1b), and the actions they may run as themselves
const SYSTEMS = { ODOO: "Odoo" }, SYSTEM_ACTIONS = ["update_work_order", "close_permit"];
// A work order closed (or cancelled) while an open permit on its asset still has isolations applied: an Alert on the work order, and its
// shift supervisors who can see both are told to hand the permit back (Phase F re-run). Nothing is blocked. Returns the undo.
// Only a permit that is this work order's (or no work order's), and never while another work order's job runs on the asset
// under it (Phase G1b review 2, I-C).
const LEFT_OPEN = /still open: hand back the permit/;
// The open-permit alerts on a work order (or naming a permit) that no longer apply: resolved, not removed (G1b review 3).
const resolveLeftOpen = (ont, pred, ctx) => {
  const undo = ont.list("Alert", (x) => x.state === "active" && LEFT_OPEN.test(x.title) && pred(x)).map((a) => [a, setProps(ont, a.id, { state: "resolved", resolvedAt: ctx.now() })]);
  // the undo raises an alert again only while its work order is still ended (one reopened since needs none: G1b review 4)
  return () => undo.forEach(([a, f]) => { if (ont.get(a.targetId)?.type !== "WorkOrder" || ["closed", "cancelled"].includes(ont.get(a.targetId).state)) f(); });
};
// A system of record closing a permit (Odoo, G1b review 3): whoever works under it and its holder are told, and with
// isolations still applied an alert goes on the permit and its shift supervisors are told. The job is not cancelled:
// its intrusive steps lock, the safe direction.
const permitClosedBySystem = (ont, pt, ctx) => {
  const level = neededLevel(ont, pt.id), by = SYSTEMS[ctx.actor.id] ?? ctx.actor.id, tag = ont.get(pt.assetId)?.positionTag || pt.assetId;
  const sees = (id) => { const x = ont.get(id); return x?.type === "Person" && !!ont.view({ id, clearance: x.clearance }).get(pt.id); };
  const tell = (id, message) => create(ont, { id: nextId("NTF"), type: "Notification", to: [id], audience: [id], minClearance: level, message, aboutId: pt.id, at: ctx.now() });
  const applied = (pt.isolations || []).filter((i) => i.state === "applied").length;
  const workers = ont.list("Execution", (e) => e.assetId === pt.assetId && e.state === "running" && !woOver(ont, e)).map((e) => e.personId);
  for (const id of new Set([...workers, pt.holderId].filter(sees))) tell(id, `${by} closed permit ${pt.id} (${tag}): intrusive steps are locked until a new permit is open${applied ? `; ${applied} isolation(s) still applied` : ""}`);
  if (!applied) return;
  const title = `${pt.id} closed in ${by} with isolations still applied: remove them, or open a new permit for the work under way`;
  create(ont, { id: nextId("ALT"), type: "Alert", minClearance: level, targetId: pt.id, assetId: pt.assetId, zoneId: pt.zoneId ?? ont.get(pt.assetId)?.zoneId ?? null, title, severity: "high", evidence: [pt.id], score: null, state: "active", at: ctx.now() }, [["ON", pt.id]]);
  for (const x of supervisorsFor(ont, ctx, pt.id)) tell(x.id, title);
};
const permitLeftOpen = (ont, woId, ctx) => {
  const wo = ont.get(woId), pt = ont.list("Permit", (x) => x.assetId === wo.assetId && x.state === "open" && (!x.workOrderId || x.workOrderId === wo.id) && (x.isolations || []).some((i) => i.state === "applied"))[0];
  if (!pt || ont.list("Execution", (e) => e.assetId === wo.assetId && e.state === "running" && e.workOrderId !== wo.id && !woOver(ont, e)).length) return () => {};
  // one alert per work order and permit: a close after a reopen raises the resolved one again, telling no one twice (G1b review 3)
  const had = ont.list("Alert", (a) => a.targetId === wo.id && (a.evidence || []).includes(pt.id) && LEFT_OPEN.test(a.title))[0];
  if (had) return had.state === "active" ? () => {} : setProps(ont, had.id, { state: "active", resolvedAt: null });
  const title = `${wo.id} ${wo.state} with ${pt.id} still open: hand back the permit and remove the isolations, then close it (close_permit)`;
  const level = [neededLevel(ont, wo.id), neededLevel(ont, pt.id)].sort((x, y) => rank(y) - rank(x))[0];
  const ids = [create(ont, { id: nextId("ALT"), type: "Alert", minClearance: level, targetId: wo.id, assetId: wo.assetId, zoneId: ont.get(wo.assetId)?.zoneId ?? null, title, severity: "high", evidence: [wo.id, pt.id], score: null, state: "active", at: ctx.now() }, [["ON", wo.id]]).id,
    ...supervisorsFor(ont, ctx, wo.id, pt.id).map((x) => create(ont, { id: nextId("NTF"), type: "Notification", to: [x.id], audience: [x.id], minClearance: level, message: title, aboutId: wo.id, at: ctx.now() }).id)];
  return () => { for (const id of ids) if (ont.get(id)) ont.remove(id); };
};

const agentSpec = (ont, name) => { const s = specFor(ont, name); if (!s) throw new Error(`unknown agent ${name}`); return s; };
// Withdraw an agent's open proposals (all of them, or one tool's); returns the undos.
const withdrawFor = (ont, agent, action, ctx, reason) => ont.list("Proposal", (p) => p.actorId === agent && p.state === "open" && (!action || p.action === action))
  .map((p) => setProps(ont, p.id, { state: "withdrawn", withdrawnAt: ctx.now(), withdrawnReason: reason }));

// IT's connector catalogue (agents design §7): may this role use this connector operation, at this level?
// locked: the line needs an IT sign-off for the role and does not have one yet.
export const connectorId = (kind) => `CON-${String(kind).replace(".", "-")}`;
export function catalogueAllows(ont, { kind, op, role, level }) {
  const con = ont.get(connectorId(kind)), line = con && con.lines.find((l) => l.op === op);
  if (!line) return { ok: false, reason: `${kind} ${op} is not in the catalogue`, locked: false, maxLevel: null };
  if (!line.roles.includes("*") && !line.roles.includes(role)) return { ok: false, reason: `${kind} ${op} is not allowed for ${role || "this role"}`, locked: false, maxLevel: line.maxLevel };
  if (level && lv(level) > lv(line.maxLevel)) return { ok: false, reason: `${kind} ${op} for ${role}: ${level} is above ${line.maxLevel}`, locked: false, maxLevel: line.maxLevel };
  return { ok: true, reason: null, locked: !!line.itSignOff && !(line.signedOff || {})[role], maxLevel: line.maxLevel };
}
// The catalogue line an action is bound to (file_document is m365.files write), or null.
export const catalogueLine = (ont, action) => {
  for (const con of ont.list("Connector")) { const l = con.lines.find((x) => x.action === action); if (l) return { kind: con.kind, op: l.op }; }
  return null;
};
const itOnly = (ont, ctx) => { if (!(ont.get(actorId(ctx)) || {}).itAdmin) throw new Error("IT administrators only"); };
const lineOf = (ont, kind, op) => {
  const con = ont.get(connectorId(kind));
  if (!con) throw new Error(`no connector ${kind}`);
  const i = con.lines.findIndex((l) => l.op === op);
  return { con, i };
};

// The digester's documents (agents design §8): who built the agent and who approves for it see the intake.
const digestParties = (ont, ctx) => {
  const spec = ctx.actor.kind === "agent" ? specFor(ont, ctx.actor.id) : null, builder = (spec && spec.builderId) || actorId(ctx);
  const approver = spec && typeof spec.approver === "string" ? spec.approver : (ont.get(builder) || {}).supervisorId || null;
  return { builder, approver };
};
const intakeOf = (ont, p) => {
  const d = p.intakeId ? ont.get(p.intakeId) : ont.list("DocumentIntake", (x) => x.attachmentId === p.attachmentId && x.state !== "withdrawn").at(-1);
  if (!d) throw new Error(`${p.attachmentId} has not been digested`);
  if (d.attachmentId !== p.attachmentId) throw new Error(`${d.id} is not ${p.attachmentId}`);
  return d;
};
const seenOf = (ont, d0) => ont.list("DocumentIntake", (d) => d.state !== "withdrawn" && d.attachmentId !== d0.attachmentId && d.receivedAt < d0.receivedAt)
  .map((d) => ({ id: d.id, supplierId: d.fields.supplierId, number: d.fields.invoiceNo, total: d.fields.total, sourceId: d.attachmentId, receivedAt: d.receivedAt }));
// May this person (the builder, for an agent) read the document from the source it names? (agents design §7)
const SOURCE_READ = { "m365.mail": "m365.mail", "m365.files": "m365.files" };
function canReadSource(ont, c, builderId, source, attachmentId) {
  const who = ont.get(builderId) || {}, kind = SOURCE_READ[source && source.kind];
  for (const k of [kind, "erp"].filter(Boolean)) { const ok = catalogueAllows(ont, { kind: k, op: "read", role: who.role }); if (!ok.ok) throw new Error(ok.reason); }
  const there = source.kind === "m365.mail" ? c.m365.mail.list(source.mailbox).some((m) => m.attachments.some((a) => a.id === attachmentId))
    : source.kind === "m365.files" ? c.m365.files.moves().some((m) => m.sourceId === attachmentId)
    : source.kind === "chat" ? ont.view(who).list("Message", (m) => m.channelId === source.channelId && (m.media || []).includes(attachmentId)).length > 0 : false;
  if (!there) throw new Error(`${attachmentId} is not in ${source.kind}${source.mailbox ? ` ${source.mailbox}` : source.channelId ? ` ${source.channelId}` : ""} for ${builderId}`);
}
const notFile = (d) => { if (d.verdict !== "file") throw new Error(d.verdict === "person" ? `${d.id} goes to a person` : `${d.id} needs review`); };

// One job runs on an asset at a time (Phase B ruling 13); a job left running on a closed or cancelled work order holds nothing (review 2, I-1).
const woOver = (src, e) => ["closed", "cancelled"].includes(src.get(e.workOrderId)?.state);
function oneJob(ont, asset) {
  const live = (e) => e.assetId === asset.id && e.state === "running" && !woOver(ont, e);
  if (ont.list("Execution", live).length) throw new Error(`${asset.positionTag || asset.id} already has a running job; one job runs on an asset at a time`);
}
// Cancelling or closing a work order cancels its running job, steps left as they are; returns the undo, which is refused
// while another job holds the asset (review 3, I-1).
function cancelJobs(ont, woId) {
  const exs = ont.list("Execution", (e) => e.workOrderId === woId && e.state === "running");
  const undo = exs.map((e) => setProps(ont, e.id, { state: "cancelled" }));
  return () => { exs.forEach((e) => oneJob(ont, ont.get(e.assetId) || { id: e.assetId })); undo.forEach((f) => f()); };
}
// The person's running job, the latest started first, so chat intake picks the same one every time (review 2, M-1).
export const runningJobOf = (src, personId) => src.list("Execution", (e) => e.personId === personId && e.state === "running" && !woOver(src, e))
  .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)) || String(b.id).localeCompare(String(a.id)))[0] || null;
// A job follows the procedure version released when it starts; shared by start_execution and the sampling round.
function openExecution(ont, wo, personId, proc, at) {
  // performance data: the person, their own supervisor and the plant's engineers (the manager sees everything); never
  // NOVATEK's forward-deployed engineer: individual usage is visible to adapters only with consent
  const audience = [...new Set([personId, ont.get(personId).supervisorId, ...ont.list("Person", (x) => x.clearance === "engineer" && x.orgId !== "ORG-NOVATEK").map((x) => x.id)].filter(Boolean))];
  const ex = create(ont, { id: nextId("EXE"), type: "Execution", workOrderId: wo.id, assetId: wo.assetId, personId, procedureId: proc.id, procedureVersion: proc.version, startedAt: at, finishedAt: null, state: "running", audience,
    steps: proc.steps.map((s) => ({ step: s.step, state: "todo", at: null, minutes: null, value: null, readingId: null, note: null })) }, [["FOR", wo.id], ["FOLLOWS", proc.id], ["BY", personId]]);
  const undoWo = setProps(ont, wo.id, { state: "in_progress" });
  return { ex, revert: () => { const st = ont.get(ex.id).state; if (st !== "running") throw new Error(`${ex.id} is ${st}`); setProps(ont, ex.id, { state: "cancelled" }); undoWo(); } };
}
// The lab analyst who takes raw-water samples: lab analysts work days, so the first on the roster.
const samplerOf = (ont) => ont.list("Person", (x) => x.role === "lab_analyst").sort((a, b) => a.id.localeCompare(b.id))[0];

export const ACTIONS = {
  // The harness's switches (agents design §4.2, §4.6): people only, engineers and above.
  // Promotion is the second pair of eyes: an engineer, or the agent's named approver (a supervisor or above), never its builder.
  promote_agent: def("act", "human", ["agent", "to"], (ont, p, ctx) => {
    const spec = agentSpec(ont, p.agent);
    if (actorId(ctx) === spec.owner || actorId(ctx) === spec.builderId) throw new Error("the builder cannot promote their own agent");
    if (!atLeast(ctx, "engineer") && !(spec.approver === actorId(ctx) && atLeast(ctx, "supervisor"))) throw new Error("promoting needs engineer clearance or the agent's approver");
    // the plant dream is promoted one DreamReport category at a time, to bounded for that category only (floor story §8)
    if (p.category != null) {
      if (spec.name !== "Plant Dream" || p.to !== "bounded") throw new Error("a category is promoted to bounded on the Plant Dream only");
      const gap = dreamPromotion(ont, String(p.category)), had = spec.promoted || [];
      if (gap) throw new Error(`not yet: ${gap}`);
      if (had.includes(p.category)) throw new Error(`${p.category} is already promoted`);
      return { objects: [spec.id], revert: setProps(ont, spec.id, { promoted: [...had, String(p.category)] }) };
    }
    const next = MODES[MODES.indexOf(spec.mode) + 1];
    if (!next) throw new Error(`${spec.name} is already ${spec.mode}`);
    if (p.to !== next) throw new Error(`promotion is one step at a time: ${spec.name} is ${spec.mode}, so the next step is ${next}`);
    const gap = promotionGap(ont, spec);
    if (gap) throw new Error(`not yet: ${gap}`);
    return { objects: [spec.id], revert: setProps(ont, spec.id, { mode: p.to }) };
  }),
  // A person starts an agent for their own work (agents design §6.1 step 5): checked, and always in shadow.
  create_studio_agent: def("act", "human", ["spec"], (ont, p, ctx) => {
    const s = p.spec && typeof p.spec === "object" ? p.spec : {};
    if (s.builderId !== actorId(ctx)) throw new Error("a studio agent is built for your own work: its builder must be you");
    if (!s.name || s.id !== specId(s.name)) throw new Error("the statement needs a name and its id");
    const v = validateStatement(s, { ont });
    if (!v.ok) throw new Error(v.problems.join("; "));
    if (ont.get(s.id) && ont.get(s.id).state !== "retired") throw new Error(`${s.name} already exists`);
    if (!s.trigger || !["schedule", "manual"].includes(s.trigger.kind)) throw new Error("a studio agent runs on a schedule or when its builder starts it");
    const keep = ["id", "name", "version", "purpose", "template", "params", "trigger", "reads", "tools", "approver", "backup", "escalateAfterMin", "onTimeout", "exclusions", "builderId", "constraints"];
    const stored = ont.upsert({ ...Object.fromEntries(keep.filter((k) => k in s).map((k) => [k, structuredClone(s[k])])), type: "AgentSpec", owner: s.builderId, mode: "shadow", state: "live",
      promotion: { ...(TEMPLATES[s.template].promotion || { minCases: 20, minAgreePct: 90, maxBreaches: 0, maxStalePct: 5 }) }, breaches: 0, killedAt: null, killedBy: null, createdAt: ctx.now() });
    // its record starts as the replay of exactly the statement it starts with (agents design §6.1 step 4)
    if (s.template === "digester") replay({ ont, connectors: ctx.connectors, now: ctx.now() }, stored, { record: true });
    return { objects: [s.id], revert: () => setProps(ont, s.id, { state: "retired", killedAt: ctx.now(), killedBy: actorId(ctx) }) };
  }),
  // stepping down needs no second pair of eyes: it only narrows what the agent may do
  demote_agent: def("act", "human", ["agent", "to"], (ont, p, ctx) => {
    const spec = agentSpec(ont, p.agent);
    const down = MODES[MODES.indexOf(spec.mode) - 1];
    if (!down) throw new Error(`${spec.name} is already ${spec.mode}`);
    if (p.to !== down) throw new Error(`demotion is one step down: ${spec.name} is ${spec.mode}, so the next step down is ${down}`);
    return { objects: [spec.id], revert: setProps(ont, spec.id, { mode: p.to }) };
  }, "engineer"),
  set_agent_state: def("act", "human", ["agent", "state"], (ont, p, ctx) => {
    const spec = agentSpec(ont, p.agent);
    if (!["live", "paused", "retired"].includes(p.state)) throw new Error("state must be live, paused or retired");
    const off = p.state !== "live";
    const undo = [setProps(ont, spec.id, { state: p.state, killedAt: off ? ctx.now() : null, killedBy: off ? actorId(ctx) : null })];
    if (off) undo.push(...withdrawFor(ont, spec.name, null, ctx, `${spec.name} ${p.state}`), ...ont.list("ShadowAction", (x) => x.agent === spec.name && x.status === "pending").map((x) => setProps(ont, x.id, { status: "dropped" })));
    return { objects: [spec.id], revert: () => undo.reverse().forEach((f) => f()) };
  }, "engineer"),
  set_tool_enabled: def("act", "human", ["agent", "action", "enabled"], (ont, p, ctx) => {
    const spec = agentSpec(ont, p.agent);
    if (!spec.tools.some((t) => t.action === p.action)) throw new Error(`${p.action} is not one of ${spec.name}'s tools`);
    const on = p.enabled === true || p.enabled === "true";
    const undo = [setProps(ont, spec.id, { tools: spec.tools.map((t) => (t.action === p.action ? { ...t, enabled: on } : t)) })];
    if (!on) undo.push(...withdrawFor(ont, spec.name, p.action, ctx, `${p.action} turned off`));
    return { objects: [spec.id], revert: () => undo.reverse().forEach((f) => f()) };
  }, "engineer"),
  // IT's catalogue: one IT administrator edits a line or signs it off for a role (agents design §7, §14 call 7)
  set_catalogue_line: def("act", "human", ["kind", "op", "patch"], (ont, p, ctx) => {
    itOnly(ont, ctx);
    const keys = Object.keys(p.patch || {});
    if (!keys.length || keys.some((k) => !["action", "roles", "maxLevel", "itSignOff"].includes(k))) throw new Error("patch may only change: action, roles, maxLevel, itSignOff");
    if (p.patch.roles !== undefined && (!Array.isArray(p.patch.roles) || p.patch.roles.some((r) => typeof r !== "string"))) throw new Error("roles must be a list of roles");
    if (p.patch.maxLevel !== undefined && !LEVELS.includes(p.patch.maxLevel)) throw new Error(`maxLevel must be one of ${LEVELS.join(", ")}`);
    const { con, i } = lineOf(ont, p.kind, p.op);
    const base = i >= 0 ? con.lines[i] : { op: p.op, action: null, roles: [], maxLevel: "read", itSignOff: false, signedOff: {} };
    const lines = i >= 0 ? con.lines.map((l, j) => (j === i ? { ...base, ...p.patch } : l)) : [...con.lines, { ...base, ...p.patch }];
    return { objects: [con.id], revert: setProps(ont, con.id, { lines }) };
  }),
  sign_off_catalogue_line: def("act", "human", ["kind", "op", "role"], (ont, p, ctx) => {
    itOnly(ont, ctx);
    const { con, i } = lineOf(ont, p.kind, p.op);
    if (i < 0) throw new Error(`${p.kind} ${p.op} is not in the catalogue`);
    const l = con.lines[i];
    if (!l.itSignOff) throw new Error(`${p.kind} ${p.op} needs no sign-off`);
    if (!l.roles.includes(p.role)) throw new Error(`${p.kind} ${p.op} is not allowed for ${p.role}`);
    if ((l.signedOff || {})[p.role]) throw new Error(`${p.kind} ${p.op} is already signed off for ${p.role}`);
    const mark = { by: actorId(ctx), at: ctx.now() };
    ont.upsert({ id: con.id, type: "Connector", lines: con.lines.map((x, j) => (j === i ? { ...x, signedOff: { ...x.signedOff, [p.role]: mark } } : x)) });
    // the revert removes only this role's sign-off, so a later edit to the line is kept
    const revert = () => {
      const cur = ont.get(con.id);
      ont.upsert({ id: con.id, type: "Connector", lines: cur.lines.map((x) => (x.op !== p.op ? x : { ...x, signedOff: Object.fromEntries(Object.entries(x.signedOff || {}).filter(([r, m]) => !(r === p.role && same(m, mark)))) })) });
    };
    return { objects: [con.id], revert };
  }),
  // The document digester (agents design §8): digest into graded cells, file, post the match (money: propose at most), review
  digest_document: def("draft", "act", ["attachmentId", "source"], (ont, p, ctx) => {
    const c = ctx.connectors, att = c && c.attachment(p.attachmentId);
    if (!att) throw new Error(`attachment not found: ${p.attachmentId}`);
    const who = digestParties(ont, ctx), at = p.receivedAt || ctx.now(), tol = Number(p.tolerancePct) || 2;
    canReadSource(ont, c, who.builder, p.source, att.id);
    if (ont.list("DocumentIntake", (d) => d.attachmentId === att.id && d.builderId === who.builder && d.state !== "withdrawn").length) throw new Error(`${att.id} is already digested`);
    const r = digestDoc(att, { erp: c.erp, moves: c.m365.files.moves(), seen: seenOf(ont, { attachmentId: att.id, receivedAt: at }), at, asOf: ctx.now(), tolerancePct: tol, cells: Array.isArray(p.cells) ? p.cells : null });
    const d = create(ont, { id: nextId("DIN"), type: "DocumentIntake", attachmentId: att.id, name: att.name, messageId: p.fromMessage || null, source: p.source, receivedAt: at, tolerancePct: tol, ...r,
      builderId: who.builder, approverId: who.approver, audience: [...new Set([who.builder, who.approver].filter(Boolean))], reviews: [], state: "digested", at: ctx.now() }, [["FROM", p.fromMessage]]);
    return { objects: [d.id], audience: d.audience, revert: () => setProps(ont, d.id, { state: "withdrawn" }) };
  }),
  file_document: def("act", "act", ["attachmentId", "path"], (ont, p, ctx) => {
    const d = intakeOf(ont, p);
    notFile(d);
    if (d.state === "filed") throw new Error(`${d.id} is already filed`);
    const item = ctx.connectors.m365.files.copy(d.attachmentId, String(p.path), { by: actorId(ctx), at: ctx.now() });
    const undo = setProps(ont, d.id, { state: "filed", filedItemId: item.id, filedPath: String(p.path) });
    return { objects: [d.id], revert: () => { ctx.connectors.m365.files.remove(item.id); return undo(); } };
  }),
  post_invoice_match: { ...def("act", "propose", ["attachmentId", "poId"], (ont, p, ctx) => {
    const d = intakeOf(ont, p);
    notFile(d);
    if (d.postedInvoiceId) throw new Error(`${d.id} is already posted as ${d.postedInvoiceId}`);
    const inv = ctx.connectors.erp.postMatch({ invoice: { ...d.fields, sourceId: d.attachmentId, receivedAt: d.receivedAt }, poId: String(p.poId), by: actorId(ctx), at: ctx.now() });
    const undo = setProps(ont, d.id, { postedInvoiceId: inv.id });
    return { objects: [d.id], revert: () => { ctx.connectors.erp.unpost(inv.id); return undo(); } };
  }), money: true },
  review_intake_cells: def("act", "human", ["intakeId", "marks"], (ont, p, ctx) => {
    const d = ont.get(p.intakeId);
    if (d.state !== "digested") throw new Error(`${d.id} is ${d.state}`);
    if (!Array.isArray(p.marks) || !p.marks.length) throw new Error("marks must be a non-empty list of {key, verdict, value?}");
    for (const m of p.marks) {
      const c = d.cells.find((x) => x.key === (m && m.key));
      if (!c) throw new Error(`no cell ${m && m.key} in ${d.id}`);
      if (!["accept", "correct"].includes(m.verdict)) throw new Error("verdict must be accept or correct");
      if (m.verdict === "correct" && m.value === undefined) throw new Error(`correcting ${c.key} needs a value`);
      if (m.verdict === "correct" && ["total", "vat"].includes(c.key) && !(m.value !== null && m.value !== "" && Number.isFinite(Number(m.value)))) throw new Error(`${c.key} needs an amount, such as 1234.50`);
      if (m.verdict === "accept" && c.grade === "AMBIGUOUS" && (c.value == null || /\?/.test(String(c.value)))) throw new Error(`${c.key} cannot be read: correct it with a value`);
    }
    const mark = { by: actorId(ctx), at: ctx.now() }, hit = new Map(p.marks.map((m) => [m.key, m]));
    const cells = d.cells.map((c) => { const m = hit.get(c.key); return !m ? c : { ...c, ...(m.verdict === "correct" ? { value: m.value, reasoning: `${c.reasoning} — corrected by ${mark.by} from ${JSON.stringify(c.value)}` } : {}), reviewed: mark }; });
    const k = ctx.connectors, r = digestDoc(k.attachment(d.attachmentId), { erp: k.erp, moves: k.m365.files.moves(), seen: seenOf(ont, d), at: d.receivedAt, asOf: ctx.now(), tolerancePct: d.tolerancePct, cells });
    return { objects: [d.id], revert: setProps(ont, d.id, { cells: r.cells, fields: r.fields, match: r.match, verdict: r.verdict, destination: r.destination, reviews: [...(d.reviews || []), { ...mark, cells: hit.size }] }) };
  }),
  // Suggestions (agents design §9): made only for the person whose work they read; only that person answers them.
  // ---- Spec triage and corrections (job brief design §4–§5): only the site manager confirms a spec or records a correction ----
  record_spec_candidates: def("draft", "act", ["candidates"], (ont, p, ctx) => {
    if (ctx.actor.kind !== "agent" || ctx.actor.id !== "Spec Triage") throw new Error("only Spec Triage records spec candidates");
    if (!Array.isArray(p.candidates)) throw new Error("candidates must be a list");
    for (const c of p.candidates) {
      const prev = ont.get(c.id);
      if (!/^SCD-/.test(String(c.id)) || (prev && prev.type !== "SpecCandidate")) throw new Error(`${c.id} is not a spec candidate`);
    }
    const made = [];
    for (const c of p.candidates) {
      const prev = ont.get(c.id);
      // a re-read keeps what a person decided about the candidate
      ont.upsert({ ...c, type: "SpecCandidate", minClearance: "engineer", status: prev && prev.status !== "suggested" ? prev.status : "suggested" });
      if (!prev) made.push(c.id);
    }
    return { objects: p.candidates.map((c) => c.id), revert: () => made.forEach((id) => ont.remove(id)) };
  }),
  update_spec: def("act", "propose", ["specId", "lo", "hi"], (ont, p, ctx) => {
    const who = ctx.approvedBy || actorId(ctx), person = ont.get(who);
    if (!person || person.role !== "works_manager") throw new Error("only the site manager confirms a spec");
    const sp = ont.get(p.specId);
    if (!sp || sp.type !== "Spec") throw new Error(`no spec ${p.specId}`);
    if (p.fromVersion != null && Number(p.fromVersion) !== sp.version) throw new Error(`${sp.id} has changed since this was proposed (it is now v${sp.version}); triage will look again`);
    const lo = Number(p.lo), hi = Number(p.hi);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) throw new Error("the band needs a low and a high, low first");
    const cand = p.candidateId ? ont.get(p.candidateId) : null;
    const prev = { version: sp.version, lo: sp.lo, hi: sp.hi, target: sp.target, condition: sp.condition, sourceRefs: sp.sourceRefs, confirmedBy: sp.confirmedBy, confirmedAt: sp.confirmedAt, reason: sp.reason };
    const ref = cand ? { kind: cand.source.kind, id: cand.source.id, title: cand.source.title, at: cand.source.at, authorId: cand.source.authorId || null } : { kind: "Person", id: who, title: "the site manager's own value", at: ctx.now(), authorId: who };
    ont.upsert({ id: sp.id, type: "Spec", version: sp.version + 1, lo, hi, target: p.target == null ? null : Number(p.target), condition: p.condition || null, sourceRefs: [ref],
      confirmedBy: who, confirmedAt: ctx.now(), reason: p.why ? String(p.why) : "Confirmed by the site manager", history: [...(sp.history || []), prev] });
    const undoCand = cand ? setProps(ont, cand.id, { status: "approved" }) : null;
    const mine = sp.version + 1;
    // reversing writes a new version with the previous band, so history and version numbers only ever grow; only the
    // latest confirmation can be reversed
    const revert = () => {
      const cur = ont.get(sp.id);
      if (cur.version !== mine) throw new Error(`reverse the later confirmations of ${sp.id} first (it is at v${cur.version})`);
      const snap = { version: cur.version, lo: cur.lo, hi: cur.hi, target: cur.target, condition: cur.condition, sourceRefs: cur.sourceRefs, confirmedBy: cur.confirmedBy, confirmedAt: cur.confirmedAt, reason: cur.reason };
      ont.upsert({ id: sp.id, type: "Spec", version: cur.version + 1, lo: prev.lo, hi: prev.hi, target: prev.target, condition: prev.condition, sourceRefs: prev.sourceRefs,
        confirmedBy: prev.confirmedBy, confirmedAt: ctx.now(), reason: `Reversed: back to v${prev.version}'s band`, history: [...(cur.history || []), snap] });
      if (undoCand) undoCand();
    };
    return { objects: [sp.id], revert };
  }, "manager"),
  withdraw_spec_change: def("draft", "act", ["proposalId"], (ont, p, ctx) => {
    if (ctx.actor.kind !== "agent" || ctx.actor.id !== "Spec Triage") throw new Error("only Spec Triage withdraws its spec changes");
    const prp = ont.get(p.proposalId);
    if (!prp || prp.type !== "Proposal" || prp.action !== "update_spec" || prp.state !== "open") throw new Error(`${p.proposalId} is not an open spec change`);
    return { objects: [prp.id], revert: setProps(ont, prp.id, { state: "withdrawn", withdrawnReason: p.reason ? String(p.reason) : null }) };
  }),
  record_correction: def("act", "human", ["line", "scope"], (ont, p, ctx) => {
    const person = ont.get(actorId(ctx));
    if (!person || person.role !== "works_manager") throw new Error("only the site manager records a correction");
    const sc = p.scope || {}, keys = ["assetId", "template", "orgId"].filter((k) => sc[k]);
    if (keys.length !== 1) throw new Error("a correction needs one scope: an asset, a make and model, or an organisation");
    const line = String(p.line).trim();
    if (!line || line.length > 100) throw new Error("the line must be 1 to 100 characters");
    const c = create(ont, { id: nextId("COR"), type: "Correction", line, text: p.text ? String(p.text) : line, wrongSourceRef: p.wrongSourceRef || null,
      wrongValue: p.wrongValue == null ? null : Number(p.wrongValue), rightValue: p.rightValue == null ? null : p.rightValue, scope: { [keys[0]]: sc[keys[0]] }, fromId: p.fromId || null, by: person.id, at: ctx.now() },
      [["FROM", p.fromId]]);
    return { objects: [c.id], revert: () => ont.remove(c.id) };
  }, "manager"),
  record_suggestion: def("draft", "act", ["personId", "signal", "key", "title"], (ont, p, ctx) => {
    // the exceptions: the Procedure Steward puts a verified note's SOP change to a c-author holder (Phase E ruling 9), and the
    // Agent Steward puts a repeated-override change to an agent's settings to one
    const holder = ont.list("Competency", (c) => c.personId === p.personId && c.competency === "c-author" && c.validTo >= ctx.now().slice(0, 10)).length > 0;
    const by = ctx.actor.kind === "agent" ? ctx.actor.id : null;
    const steward = holder && ((by === "Procedure Steward" && p.signal === "verified-note" && rank(ont.get(p.personId)?.clearance) >= rank(ont.get(p.key) ? neededLevel(ont, p.key) : "technician")) // never a note above the holder (review 1, C1)
      || (by === "Agent Steward" && p.signal === "agent-pattern")
      || (by === "Plant Dream" && p.signal === "dream-pattern" && rank(ont.get(p.personId)?.clearance) >= rank(ont.get(p.key) ? neededLevel(ont, p.key) : "technician"))); // a recurrence to the steward who owns the change (floor story §8)
    if (actorId(ctx) !== p.personId && !steward) throw new Error("a suggestion is only made for the person whose work it reads");
    // once per note and person, whoever the Steward runs for (it may not see another person's suggestions)
    // one that a later decision broke (STALE_SUGGESTION) makes way for a fresh one (fix wave 2, U2)
    if (steward && ont.list("Suggestion", (x) => x.signal === p.signal && x.key === p.key && x.personId === p.personId && x.dismissReason !== STALE_SUGGESTION).length) throw new Error("already suggested");
    const audience = Array.isArray(p.audience) && p.audience.includes(p.personId) ? p.audience.map(String) : [p.personId];
    const s = create(ont, { id: nextId("SUG"), type: "Suggestion", personId: p.personId, signal: p.signal, key: p.key, title: String(p.title), evidence: Array.isArray(p.evidence) ? p.evidence.map(String) : [],
      statement: p.statement || null, savedMinPerWeek: Number(p.savedMinPerWeek) || 0, basis: p.basis || null, ...(steward && p.proposal ? { proposal: p.proposal } : {}), state: "open", audience, at: ctx.now() });
    return { objects: [s.id], audience: s.audience, revert: () => setProps(ont, s.id, { state: "withdrawn" }) };
  }),
  accept_suggestion: def("act", "human", ["suggestionId"], (ont, p, ctx) => {
    const s = ont.get(p.suggestionId);
    if (s.personId !== actorId(ctx)) throw new Error("only the person it was made for answers a suggestion");
    if (s.state !== "open") throw new Error(`${s.id} is ${s.state}`);
    const undo = [setProps(ont, s.id, { state: "accepted", acceptedAt: ctx.now() })];
    // a CMMS SOP is adopted once: the other holders' copies close (plan A2, ruling 13)
    const others = s.signal === "odoo-sop" ? ont.list("Suggestion", (x) => x.signal === s.signal && x.key === s.key && x.id !== s.id && x.state === "open") : [];
    for (const x of others) undo.push(setProps(ont, x.id, { state: "dismissed", dismissedAt: ctx.now(), dismissReason: "adopted by a colleague" }));
    return { objects: [s.id, ...others.map((x) => x.id)], revert: () => undo.map((f) => f())[0] };
  }),
  dismiss_suggestion: def("act", "human", ["suggestionId"], (ont, p, ctx) => {
    const s = ont.get(p.suggestionId);
    if (s.personId !== actorId(ctx)) throw new Error("only the person it was made for answers a suggestion");
    if (s.state !== "open") throw new Error(`${s.id} is ${s.state}`);
    return { objects: [s.id], revert: setProps(ont, s.id, { state: "dismissed", dismissedAt: ctx.now(), dismissReason: p.reason ? String(p.reason) : null }) };
  }),
  create_work_order: def("act", "act", ["assetId", "title"], (ont, p, ctx) => {
    const wo = create(ont, { id: nextId("WO-N"), type: "WorkOrder", assetId: p.assetId, title: p.title, kind: p.kind || "CM", priority: p.priority || "P3", state: "requested", requested: ctx.now(), source: p.source || null }, [["TARGETS", p.assetId]]);
    return { objects: [wo.id], revert: () => { setProps(ont, wo.id, { state: "cancelled" }); cancelJobs(ont, wo.id); } };
  }),
  update_work_order: def("act", "propose", ["workOrderId", "patch"], (ont, p, ctx) => {
    const keys = Object.keys(p.patch || {});
    if (!keys.length || keys.some((k) => !PATCHABLE.includes(k))) throw new Error(`patch may only change: ${PATCHABLE.join(", ")}`);
    if (keys.some((k) => p.patch[k] !== null && !["string", "number"].includes(typeof p.patch[k]))) throw new Error("patch values must be text or numbers");
    const was = ont.get(p.workOrderId)?.state, ends = ["cancelled", "closed"].includes(p.patch.state), system = ctx.actor.kind === "system";
    // a system of record's end is final: only that system changes the state again (Phase G1b review 2, M-b)
    const by = ont.get(p.workOrderId)?.endedBy;
    if (by && !system && p.patch.state !== undefined && p.patch.state !== was) throw new Error(`${p.workOrderId} was ${was} in ${SYSTEMS[by] ?? by}, its system of record; change its state there`);
    const jobs = ends ? ont.list("Execution", (e) => e.workOrderId === p.workOrderId && e.state === "running") : [], ended = jobs.length; // only a close or cancel ends a job (review 6)
    const undoJobs = ends ? cancelJobs(ont, p.workOrderId) : () => {};
    // a close sets its date when none is given, and the undo restores what was there (Phase C ruling 13)
    // a system's end marks the work order as its; the same system's reopen clears the mark (Odoo is followed both ways)
    const reopens = system && p.patch.state !== undefined && !ends && ["closed", "cancelled"].includes(was);
    const patch = { ...p.patch, ...(p.patch.state === "closed" && p.patch.closed === undefined && was !== "closed" ? { closed: ctx.now().slice(0, 10) } : {}),
      ...(system && ends ? { endedBy: ctx.actor.id } : {}), ...(reopens ? { endedBy: null } : {}) };
    const undo = setProps(ont, p.workOrderId, patch); // its end ends the sight it granted: apply's reconcileGrants (G2 review round 4)
    // a close or cancel from a live state can leave a permit open (Phase G1b review M6), flagged once (review 2, M-d)
    const undoLeft = ends && !["closed", "cancelled"].includes(was) ? permitLeftOpen(ont, p.workOrderId, ctx) : () => {};
    // a system of record ending a job tells the job's person, who did not end it (Phase G1b review M2); a system's decision is final
    if (system) for (const e of jobs) create(ont, { id: nextId("NTF"), type: "Notification", to: [e.personId], audience: [e.personId], minClearance: noticeLevel(ont, p.workOrderId, ont.get(e.personId) || { clearance: "manager" }),
      message: `${SYSTEMS[ctx.actor.id] ?? ctx.actor.id} ${p.patch.state} ${p.workOrderId}: your job ${e.id} on it has ended`, aboutId: p.workOrderId, at: ctx.now() });
    // its reopen resolves the open-permit alert its end raised, and tells the assignee and whoever had a job on it (who can
    // see the work order); an ended job stays ended, a new one is started
    if (reopens) resolveLeftOpen(ont, (a) => a.targetId === p.workOrderId, ctx);
    const sees = (id) => { const x = ont.get(id); return x?.type === "Person" && !!ont.view({ id, clearance: x.clearance }).get(p.workOrderId); };
    if (reopens) for (const id of new Set([ont.get(p.workOrderId).assigneeId, ...ont.list("Execution", (e) => e.workOrderId === p.workOrderId).map((e) => e.personId)].filter(sees))) {
      create(ont, { id: nextId("NTF"), type: "Notification", to: [id], audience: [id], minClearance: neededLevel(ont, p.workOrderId),
        message: `${SYSTEMS[ctx.actor.id] ?? ctx.actor.id} reopened ${p.workOrderId} (${String(p.patch.state).replace(/_/g, " ")}); start a new job to work it`, aboutId: p.workOrderId, at: ctx.now() });
    }
    return { objects: [p.workOrderId], revert: (rev) => {
      // a job started since the reopen would be left running on a closed work order (review 5, I-2)
      if (p.patch.state && ["cancelled", "closed"].includes(was) && ont.list("Execution", (e) => e.workOrderId === p.workOrderId && e.state === "running").length) throw new Error(`a job is running on ${p.workOrderId}; end it first`);
      // the jobs the close or cancel ended come back only with the work order's old state (setProps keeps a state changed since)
      if (ended && ont.get(p.workOrderId)?.state !== p.patch.state) throw new Error(`${p.workOrderId} has changed since; its job stays ended`);
      // the work order lives again: its assignee and the people of the jobs that come back need sight, through the gate (G2 round 5)
      const regrant = ends && !["closed", "cancelled"].includes(was) && ont.get(p.workOrderId)?.state === p.patch.state
        ? regate(ont, ont.get(p.workOrderId), [{ pid: ont.get(p.workOrderId).assigneeId, kind: "assign" }, ...jobs.map((e) => ({ pid: e.personId, kind: "job", ex: e.id }))], ctx, rev) : () => {};
      undoJobs();
      // the close's unanswered Debrief goes with it; the next close drafts a new one (Phase E review 1)
      if (p.patch.state === "closed" && was !== "closed") for (const d of ont.list("Draft", (x) => x.kind === "debrief" && x.aboutId === p.workOrderId && x.state === "draft")) setProps(ont, d.id, { state: "withdrawn" });
      undoLeft();
      const out = undo(); // undo() reports the fields kept
      regrant();
      return out;
    } };
  }),
  draft_document: def("draft", "act", ["kind", "title", "body"], (ont, p, ctx) => {
    // an agent's draft sits at its own level, or at one it names: never above its own, nor below what it is about (review 1, I2)
    const own = ctx.actor.kind === "agent" ? ctx.actor.clearance : null, level = own && p.minClearance != null ? p.minClearance : own;
    // a level it names needs something it is about that resolves (review 2)
    if (level !== own && (rank(level) < 0 || rank(level) > rank(own) || !p.aboutId || [p.aboutId, p.assetId].some((id) => id && (!ont.get(id) || rank(level) < rank(neededLevel(ont, id)))))) throw new Error("a draft's level lies between what it is about and the agent's own");
    // supersede: the open drafts of its kind about the same object, that the actor sees, are withdrawn, so a re-run leaves
    // one draft, and come back with the undo (fix wave 1, T1)
    const old = p.supersede === true && p.aboutId ? ont.view({ id: actorId(ctx), clearance: ctx.actor.clearance }).list("Draft", (x) => x.kind === p.kind && x.aboutId === p.aboutId && x.state === "draft") : [];
    const d = create(ont, { id: nextId("DRF"), type: "Draft", minClearance: level, audience: Array.isArray(p.audience) ? p.audience.map(String) : null, kind: p.kind, title: p.title, body: p.body, data: p.data || null, aboutId: p.aboutId || null, assetId: p.assetId || null, ...(old.length ? { supersedes: old.map((x) => x.id) } : {}), created: ctx.now(), state: "draft" }, [["ABOUT", p.aboutId]]);
    const undoOld = old.map((x) => setProps(ont, x.id, { state: "withdrawn", supersededBy: d.id }));
    return { objects: [d.id], revert: () => { setProps(ont, d.id, { state: "withdrawn" }); undoOld.forEach((f) => f()); } };
  }),
  reserve_parts: def("act", "act", ["partIds"], (ont, p, ctx) => {
    // check every part before changing any, so a refusal leaves stock untouched; reverts are relative
    for (const id of p.partIds) if ((ont.get(id).stock || 0) < 1) throw new Error(`no stock for ${id}`);
    for (const id of p.partIds) { const part = ont.get(id); ont.upsert({ id, type: "Part", stock: part.stock - 1, reserved: (part.reserved || 0) + 1 }); }
    const reverts = p.partIds.map((id) => () => { const part = ont.get(id); ont.upsert({ id, type: "Part", stock: (part.stock || 0) + 1, reserved: Math.max(0, (part.reserved || 0) - 1) }); });
    const r = create(ont, { id: nextId("RSV"), type: "Reservation", partIds: p.partIds, workOrderId: p.workOrderId || null, assetId: ont.get(p.partIds[0]).assetId, at: ctx.now() }, [["FOR", p.workOrderId]]);
    return { objects: [r.id, ...p.partIds], revert: () => { reverts.forEach((f) => f()); setProps(ont, r.id, { state: "released" }); } };
  }),
  raise_purchase_requisition: def("act", "propose", ["itemId", "qty"], (ont, p, ctx) => {
    const pr = create(ont, { id: nextId("PR"), type: "PurchaseRequisition", itemId: p.itemId, qty: p.qty, reason: p.reason || null, state: "raised", at: ctx.now() });
    return { objects: [pr.id], revert: () => setProps(ont, pr.id, { state: "cancelled" }) };
  }),
  schedule_work: def("act", "propose", ["workOrderId", "assigneeId"], (ont, p, ctx) => {
    // the assignee holds the job's competence, as the Scheduler asks (Phase G2); the refusal names the competence, not the person
    const before = ont.get(p.workOrderId);
    // an ended work order (closed, cancelled, or ended by Odoo) is not scheduled: that reopened it (G2 review round 4, M-3)
    if (["closed", "cancelled"].includes(before.state)) throw new Error(`${before.id} is ${before.state}`);
    // assignment grants sight (review round 3), with the assignment as its reason (round 5)
    const gid = competent(ont, before, p.assigneeId, ctx, "the assignee") ? addReason(ont, before, p.assigneeId, { kind: "assign" }, ctx) : null;
    const undo = setProps(ont, p.workOrderId, { assigneeId: p.assigneeId, planned: p.window || null, state: "scheduled" });
    // the replaced assignee's grant goes before the link to the new one is made, so its event never reaches them (round 5, M-a)
    reconcileGrants(ont);
    ont.link(p.workOrderId, "ASSIGNED_TO", p.assigneeId);
    // the assignee is told, only if their own view holds the work order; the tag only if it holds the asset (Phase F re-run)
    const wo = ont.get(p.workOrderId), who = ont.get(p.assigneeId), v = who?.type === "Person" ? ont.view({ id: who.id, clearance: who.clearance }) : null;
    const tag = v?.get(wo.assetId) ? ont.get(wo.assetId).positionTag || wo.assetId : null, by = ont.get(actorId(ctx))?.name || actorId(ctx);
    // levelled at no more than the assignee's own clearance, so a grantee reads it (review round 4, M-1)
    const note = v?.get(wo.id) ? create(ont, { id: nextId("NTF"), type: "Notification", to: [who.id], audience: [who.id], minClearance: noticeLevel(ont, wo.id, who), message: `${by} scheduled you on ${wo.id}: ${wo.title}${tag ? ` (${tag})` : ""}${p.window ? `, ${p.window}` : ""}`, aboutId: wo.id, at: ctx.now() }).id : null;
    // the decision records the grant. Its undo never deletes a grant (apply's wrapper drops what no reason holds); an undo
    // that brings the earlier assignee back runs the gate for them first, with the reverser as the human (round 5, I-1)
    return { objects: [p.workOrderId], ...(gid ? { params: { ...p, grantedSight: ont.get(gid).objects } } : {}), revert: (rev) => {
      const back = before.assigneeId && ont.get(p.workOrderId).assigneeId === p.assigneeId ? before.assigneeId : null;
      const regrant = back ? regate(ont, ont.get(p.workOrderId), [{ pid: back, kind: "assign" }], ctx, rev) : () => {};
      if (note && ont.get(note)) ont.remove(note);
      const out = undo();
      regrant();
      return out;
    } };
  }),
  // A technician asks for a permit (Phase C ruling 7): a request, and the shift supervisor who can see the asset is told
  request_permit: def("act", "propose", ["assetId"], (ont, p, ctx) => {
    const a = ont.get(p.assetId), tag = a.positionTag || a.id, kind = p.kind ?? "general", by = actorId(ctx);
    if (!PERMIT_KINDS.includes(kind)) throw new Error(`kind is one of ${PERMIT_KINDS.join(", ")}`);
    if (p.workOrderId != null && ont.get(p.workOrderId).assetId !== a.id) throw new Error(`${p.workOrderId} is not on ${tag}`);
    if (ont.list("PermitRequest", (r) => r.assetId === a.id && r.state === "requested" && (r.workOrderId ?? null) === (p.workOrderId ?? null)).length) throw new Error(`${tag} already has an open permit request${p.workOrderId ? ` for ${p.workOrderId}` : ""}`);
    const to = supervisorsFor(ont, ctx, a.id);
    if (!to.length) throw new Error(`no shift supervisor can see ${tag}`);
    const rq = create(ont, { id: nextId("PRQ"), type: "PermitRequest", assetId: a.id, zoneId: a.zoneId || null, workOrderId: p.workOrderId || null, kind, note: p.note ? (String(p.note).length > 500 ? (() => { throw new Error("a note is at most 500 characters"); })() : String(p.note)) : null, requestedBy: by, state: "requested", at: ctx.now() }, [["COVERS", a.id], ["FOR", p.workOrderId]]);
    const message = `${ont.get(by)?.name || by} requests a permit to work on ${tag}${rq.workOrderId ? ` for ${rq.workOrderId}` : ""}${rq.note ? `: ${rq.note}` : ""}`;
    const notes = to.map((x) => create(ont, { id: nextId("NTF"), type: "Notification", to: [x.id], audience: [x.id], minClearance: null, message, aboutId: a.id, requestId: rq.id, at: ctx.now() }).id);
    return { objects: [rq.id, ...notes], revert: () => {
      if (ont.get(rq.id).state !== "requested") throw new Error(`${rq.id} is ${ont.get(rq.id).state}`);
      setProps(ont, rq.id, { state: "withdrawn" });
      for (const id of notes) if (ont.get(id)) ont.remove(id);
    } };
  }),
  open_permit: def("act", "human", ["assetId", "kind", "holderId"], (ont, p, ctx) => {
    const a = ont.get(p.assetId);
    if (p.workOrderId != null && ont.get(p.workOrderId).assetId !== p.assetId) throw new Error(`${p.workOrderId} is not on ${a.positionTag || a.id}`);
    // one open permit per asset: the step lock and the pack read the asset's open permit (Phase G2 review)
    const already = ont.list("Permit", (x) => x.assetId === p.assetId && x.state === "open")[0];
    if (already) throw new Error(`${a.positionTag || a.id} already has an open permit, ${already.id}`);
    const pt = create(ont, { id: nextId("PTW"), type: "Permit", kind: p.kind, state: "open", assetId: p.assetId, zoneId: a && a.zoneId, holderId: p.holderId, workOrderId: p.workOrderId || null, opened: ctx.now(), isolations: [] }, [["COVERS", p.assetId]]);
    // the asset's open permit requests are issued with it, and come back with its undo (Phase C ruling 7)
    const issued = ont.list("PermitRequest", (r) => r.assetId === p.assetId && r.state === "requested").map((r) => setProps(ont, r.id, { state: "issued", permitId: pt.id, issuedAt: ctx.now() }));
    return { objects: [pt.id], revert: () => { setProps(ont, pt.id, { state: "cancelled" }); issued.forEach((f) => f()); } };
  }, "supervisor"),
  // a system of record closes a permit at its own close time (Phase G1b: Odoo's close wins)
  close_permit: def("act", "human", ["permitId"], (ont, p, ctx) => {
    const undo = setProps(ont, p.permitId, { state: "closed", closed: (ctx.actor.kind === "system" && typeof p.closed === "string" && p.closed) || ctx.now() });
    // a handed-back permit settles the open-permit alerts naming it (G1b review 3); a system's close tells its people
    const undoAlerts = resolveLeftOpen(ont, (a) => (a.evidence || []).includes(p.permitId), ctx);
    if (ctx.actor.kind === "system") permitClosedBySystem(ont, ont.get(p.permitId), ctx);
    // a closed permit leaves nothing waiting for verification, and ends a two-permit clash it was in (G2 review round 3)
    const waits = ont.list("Notification", (n) => n.verifyFor === p.permitId);
    waits.forEach((n) => ont.remove(n.id));
    const assetId = ont.get(p.permitId).assetId, clash = assetId && ont.get(`ALT-2PTW-${assetId}`);
    const undoClash = clash?.state === "active" && ont.list("Permit", (x) => x.assetId === assetId && x.state === "open").length < 2 ? setProps(ont, clash.id, { state: "resolved", resolvedAt: ctx.now() }) : () => {};
    // a reopen never makes a second open permit on the asset (G2 review round 2)
    return { objects: [p.permitId], revert: () => {
      const pt = ont.get(p.permitId), other = pt.assetId && ont.list("Permit", (x) => x.assetId === pt.assetId && x.state === "open" && x.id !== pt.id)[0];
      if (other) throw new Error(`${ont.get(pt.assetId)?.positionTag || pt.assetId} has another open permit, ${other.id}; close it first`);
      waits.forEach((n) => { if (!ont.get(n.id)) ont.upsert(n); });
      undoClash();
      undoAlerts();
      return undo();
    } };
  }, "supervisor"),
  record_isolation: def("act", "human", ["permitId", "point"], (ont, p, ctx) => {
    const pt = ont.get(p.permitId);
    if (!pt) throw new Error(`permit not found: ${p.permitId}`);
    // a point on the asset's isolation list is recorded by its id and its own text (Phase C ruling 5)
    const isp = p.isolationPointId == null ? null : ont.get(p.isolationPointId);
    if (p.isolationPointId != null && (isp?.type !== "IsolationPoint" || isp.assetId !== pt.assetId)) throw new Error(`${p.isolationPointId} is not on ${ont.get(pt.assetId)?.positionTag || pt.assetId}'s isolation list`);
    if (pt.state !== "open") throw new Error(`${pt.id} is ${pt.state}`);
    const isoId = nextId("ISO"), by = actorId(ctx);
    ont.upsert({ id: pt.id, type: "Permit", isolations: [...(pt.isolations || []), { isoId, point: isp ? isp.point : p.point, ...(isp ? { pointId: isp.id } : {}), state: "applied", appliedBy: by, verifiedBy: null }] });
    // the other shift supervisors who can see the permit are told it waits for their verification: one notice per permit
    // each, naming the isolations it waits on (Phase G2 review, round 2)
    const tag = ont.get(pt.assetId)?.positionTag || pt.assetId || pt.zoneId;
    for (const x of supervisorsFor(ont, ctx, pt.id).filter((y) => y.id !== by)) {
      const n = ont.list("Notification", (m) => m.verifyFor === pt.id && m.to.includes(x.id))[0];
      if (n) ont.upsert({ id: n.id, type: "Notification", isoIds: [...(n.isoIds || []), isoId] });
      else create(ont, { id: nextId("NTF"), type: "Notification", to: [x.id], audience: [x.id], minClearance: neededLevel(ont, pt.id),
        message: `Isolation applied on ${pt.id} (${tag}): it waits for a second supervisor's verification before intrusive steps`, aboutId: pt.id, verifyFor: pt.id, isoIds: [isoId], at: ctx.now() });
    }
    // relative: the revert removes this isolation only, whatever was recorded after it, and only its part of the notices
    return { objects: [p.permitId], revert: () => { ont.upsert({ id: pt.id, type: "Permit", isolations: (ont.get(pt.id).isolations || []).filter((i) => i.isoId !== isoId) }); unwait(ont, pt.id, isoId); } };
  }, "supervisor"),
  // The second pair of eyes on an isolation (Phase G2): a supervisor or above who did not apply it, by its isoId, its
  // isolation point or its text. Only a verified isolation unlocks a step (isolationOf). The undo takes back only this verify.
  verify_isolation: def("act", "human", ["permitId"], (ont, p, ctx) => {
    const pt = ont.get(p.permitId), by = actorId(ctx);
    // clearance is not enough: a planner or the finance officer is no verifier (G2 review round 2)
    if (!VERIFIERS.includes(ont.get(by)?.role)) throw new Error("verifying an isolation needs a shift supervisor, the safety officer, an engineer or the works manager");
    if (pt.state !== "open") throw new Error(`${pt.id} is ${pt.state}`);
    // a point is matched by its id or its text, as isolationOf matches it; a point of another asset is refused, as record_isolation does
    const isp = p.isolationPointId != null ? ont.get(p.isolationPointId) : null;
    if (isp && isp.assetId !== pt.assetId) throw new Error(`${isp.id} is not on ${ont.get(pt.assetId)?.positionTag || pt.assetId}'s isolation list`);
    // by its point or text, only the latest application (the one that counts, pointIso) is a target (review round 3, M-1)
    const i = p.isoId != null ? (pt.isolations || []).find((x) => x.state === "applied" && x.isoId === p.isoId) : pointIso(pt, isp ? { id: isp.id, point: isp.point } : { id: null, point: p.point });
    if (!i) throw new Error(`no such isolation on ${pt.id}`);
    if (verifiedIso(i)) throw new Error(`${i.point} is already verified`);
    if (i.appliedBy === by) throw new Error("the person who applied it can't verify it; a second supervisor does");
    // one without an isoId (a seeded or older permit's) gets one now, picked by identity, so the verify and its undo touch only it
    const key = i.isoId ?? nextId("ISO");
    ont.upsert({ id: pt.id, type: "Permit", isolations: pt.isolations.map((x) => (x === i ? { ...x, isoId: key, verified: true, verifiedBy: by, verifiedAt: ctx.now() } : x)) });
    const rewait = unwait(ont, pt.id, key); // nothing waits on it now
    return { objects: [pt.id], revert: () => { ont.upsert({ id: pt.id, type: "Permit", isolations: (ont.get(pt.id).isolations || []).map((x) => (x.isoId === key && x.verifiedBy === by ? { ...x, verified: false, verifiedBy: null, verifiedAt: null } : x)) }); rewait(); } };
  }, "supervisor"),
  raise_alert: def("act", "act", ["targetId", "title"], (ont, p, ctx) => {
    const t = ont.get(p.targetId);
    // levelled like its target: zone, level and audience (fix wave 2, U0)
    const al = create(ont, { id: nextId("ALT"), type: "Alert", targetId: p.targetId, assetId: t && t.type === "Asset" ? t.id : t && t.assetId, zoneId: t && t.zoneId, minClearance: t?.minClearance ?? null, audience: t?.audience ?? null, title: p.title, severity: p.severity || "medium", evidence: p.evidence || [], score: p.score ?? null, state: "active", at: ctx.now() }, [["ON", p.targetId]]);
    return { objects: [al.id], revert: () => setProps(ont, al.id, { state: "withdrawn" }) };
  }),
  rank_alert: def("act", "act", ["alertId", "consequence"], (ont, p, ctx) => ({ objects: [p.alertId], revert: setProps(ont, p.alertId, { consequence: p.consequence, priority: p.priority || null, rankedAt: ctx.now() }) })),
  acknowledge_alert: def("act", "act", ["alertId"], (ont, p, ctx) => ({ objects: [p.alertId], revert: setProps(ont, p.alertId, { state: "acknowledged" }) })),
  notify: def("notify", "act", ["to", "message"], (ont, p, ctx) => {
    const to = [].concat(p.to).map(String), board = boardAbout(ont, p.aboutId);
    // about a board: levelled like it, told only to people who may open it, and its decision keeps no message (ruling 8)
    if (board) for (const id of to) mayHear(ont, board, id);
    const n = create(ont, { id: nextId("NTF"), type: "Notification", audience: to.length ? to : null, minClearance: board ? board.minClearance : !to.length && ctx.actor.kind === "agent" ? ctx.actor.clearance : null, to, message: p.message, aboutId: p.aboutId || null, at: ctx.now() });
    // its decision repeats the message, so it is seen by the recipients and the actor (and approver) only (fix wave 2, U0)
    return { objects: [n.id], ...(to.length ? { audience: [...new Set([...to, actorId(ctx)])] } : {}), ...(board ? { minClearance: board.minClearance, params: { aboutId: p.aboutId } } : {}) };
  }),
  record_reading: def("act", "act", ["targetId", "measure", "value"], (ont, p, ctx) => {
    const t = ont.get(p.targetId);
    const r = create(ont, { id: nextId("RDG"), type: "Reading", targetId: p.targetId, assetId: t && (t.assetId || t.id), measure: p.measure, value: p.value, unit: p.unit || null, workOrderId: p.workOrderId || null, at: ctx.now(), source: "field", by: actorId(ctx) }, [["OF", p.targetId]]);
    return { objects: [r.id] };
  }),
  tag_part: def("act", "act", ["partId", "note"], (ont, p, ctx) => {
    const part = ont.get(p.partId);
    if (!part) throw new Error(`part not found: ${p.partId}`);
    const f = create(ont, { id: nextId("FND"), type: "Finding", partId: p.partId, assetId: part.assetId, workOrderId: p.workOrderId || null, text: p.note, reading: p.reading ?? null, photo: p.photo || null, point: p.point || null, authorId: p.authorId || null, verified: false, at: ctx.now() }, [["ABOUT", p.partId], ["ON", p.workOrderId]]);
    return { objects: [f.id] };
  }),
  raise_deviation: def("act", "propose", ["targetId", "finding"], (ont, p, ctx) => {
    const t = ont.get(p.targetId);
    const dv = create(ont, { id: nextId("DEV"), type: "Deviation", targetId: p.targetId, assetId: t && (t.assetId || t.id), finding: p.finding, disposition: p.disposition || "engineer to decide", state: "raised", at: ctx.now() }, [["AGAINST", p.targetId]]);
    return { objects: [dv.id], revert: () => setProps(ont, dv.id, { state: "withdrawn" }) };
  }),
  change_asset_state: def("act", "propose", ["assetId", "state"], (ont, p, ctx) => ({ objects: [p.assetId], revert: setProps(ont, p.assetId, { state: p.state }) })),
  // A recorded request for the process controller. Nothing is written to a control system (BR-06).
  request_setpoint_change: def("act", "propose", ["targetId", "setpoint", "value"], (ont, p, ctx) => {
    const r = create(ont, { id: nextId("SPR"), type: "SetpointRequest", targetId: p.targetId, setpoint: p.setpoint, value: p.value, unit: p.unit || null, state: "requested", at: ctx.now() });
    return { objects: [r.id], revert: () => setProps(ont, r.id, { state: "withdrawn" }) };
  }),
  submit_compliance_pack: def("act", "human", ["framework"], (ont, p, ctx) => {
    const s = create(ont, { id: nextId("SUB"), type: "Submission", framework: p.framework, state: "submitted", at: ctx.now() });
    return { objects: [s.id] };
  }, "manager"),
  // Living SOPs: an author with the c-author competence drafts the next version; the manager releases it.
  propose_procedure_version: def("act", "human", ["procedureId", "steps", "reason"], (ont, p, ctx) => {
    const today = ctx.now().slice(0, 10);
    if (!ont.list("Competency", (c) => c.personId === ctx.actor.id && c.competency === "c-author" && c.validTo >= today).length) throw new Error("needs the c-author competence");
    const cur = ont.get(p.procedureId);
    if (!Array.isArray(p.steps) || !p.steps.length || p.steps.some((s) => !s || typeof s.text !== "string" || !s.text.trim())) throw new Error("steps must be a non-empty list with text");
    // no note above the level the procedure is read at goes into its words, whoever drafted them (Phase E review 1, C1)
    // shortcut: a note's words as written; a paraphrase passes, so the Steward checks the level before it suggests
    // Only a live note the proposer can see is checked: one they can't see they can't have copied, and a refusal over it
    // would tell them it exists. A copy is a run of the note's whole words, at least 5 words or 25 characters, in any
    // case, spacing or punctuation, in any string of a step or the reason (Phase E review 2, I-b)
    const words = (s) => String(s ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [], readers = rank(procedureLevel(ont, cur)), mine = ont.view(ctx.actor);
    const held = ont.list("KnowledgeNote", (n) => n.state !== "withdrawn" && mine.get(n.id) && rank(neededLevel(ont, n.id)) > readers).map((n) => words(n.text));
    // a note of three words and 15 characters or more, copied whole, is a copy too ("check the pump" is not) (review 3, M2)
    const copies = (w, t) => { if (w.length >= 3 && w.join(" ").length >= 15 && t.includes(` ${w.join(" ")} `)) return true; for (let i = 0; i < w.length; i++) for (let j = i + 1; j <= w.length; j++) { const run = w.slice(i, j).join(" "); if (j - i >= 5 || run.length >= 25) { if (t.includes(` ${run} `)) return true; break; } } return false; };
    const strings = (v) => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
    const above = (v) => strings(v).some((s) => { const t = ` ${words(s).join(" ")} `; return held.some((w) => copies(w, t)); });
    const carried = p.steps.findIndex(above);
    if (carried >= 0) throw new Error(`step ${carried + 1} carries a note above the level this procedure is read at`);
    if (above(p.reason)) throw new Error("the reason carries a note above the level this procedure is read at");
    const version = Math.max(...ont.list("Procedure", (x) => x.template === cur.template).map((x) => x.version)) + 1;
    const id = `PRC-${cur.template.toUpperCase()}-v${version}`;
    const assets = new Set(ont.list("Asset", (a) => a.template === cur.template).map((a) => a.id));
    const bands = new Map(ont.list("Part", (x) => assets.has(x.assetId)).map((x) => [x.name, x.band]));
    const bandOf = (n) => bands.get(n) || null;
    const steps = p.steps.map((s, i) => {
      const text = String(s.text).trim();
      const same = cur.steps.find((x) => x.text === text);
      // a new or reworded step is treated as intrusive (locked until permit and isolation) unless its author says intrusive: false
      const partNames = same ? same.partNames : partNamesIn(text, [...bands.keys()]);
      const base = same || { intrusive: s.intrusive !== false, hazard: typeof s.hazard === "string" ? s.hazard : null, expectedMinutes: Number(s.expectedMinutes) > 0 ? Number(s.expectedMinutes) : 25 };
      // a step may state what it requires (an SOP from the CMMS does): a reading names a part of these machines
      const r = s.requires && typeof s.requires === "object" ? s.requires : null;
      if (r?.reading && !(bands.has(r.reading.partName) && typeof r.reading.measure === "string" && typeof r.reading.unit === "string")) throw new Error(`step ${i + 1}: a reading on ${r.reading.partName}, which is no part of a ${cur.template}`);
      const requires = r ? { permit: !!r.permit, isolation: !!r.isolation, reading: r.reading ? { partName: r.reading.partName, measure: r.reading.measure, unit: r.reading.unit } : null } : stepRequires(text, base.intrusive, partNames, bandOf);
      return { ...base, text, partNames, documentId: cur.documentId, requires, id: `${id}-S${String(i + 1).padStart(2, "0")}`, step: i + 1 };
    });
    const pr = create(ont, { id, type: "Procedure", template: cur.template, documentId: cur.documentId, title: cur.title, version, state: "draft", status: "draft", sources: [...(cur.sources || []), { id: `v${cur.version}`, resource: cur.id, title: String(p.reason) }], steps, basedOn: cur.id, proposedBy: ctx.actor.id, reason: p.reason, created: ctx.now() }, [["PART_OF", cur.documentId], ["REVISES", cur.id]]);
    // the works managers release it, so they are told (Phase C ruling 10); the undo takes the notice with the draft
    const message = `${ont.get(ctx.actor.id)?.name || ctx.actor.id} proposed ${cur.title} v${version}: ${String(p.reason).slice(0, 300)}. Release it from Work, Procedures.`;
    const notes = ont.list("Person", (x) => x.role === "works_manager").map((x) => create(ont, { id: nextId("NTF"), type: "Notification", to: [x.id], audience: [x.id], minClearance: null, message, aboutId: pr.id, at: ctx.now() }).id);
    return { objects: [pr.id, ...notes], revert: () => { setProps(ont, pr.id, { state: "withdrawn", status: "deprecated" }); for (const n of notes) if (ont.get(n)) ont.remove(n); } };
  }, "engineer"),
  release_procedure: def("act", "human", ["procedureId"], (ont, p, ctx) => {
    const next = ont.get(p.procedureId);
    if (next.state !== "draft") throw new Error(`${next.id} is ${next.state}, not a draft`);
    const prev = ont.list("Procedure", (x) => x.template === next.template && x.state === "released")[0];
    const undo = [setProps(ont, next.id, { state: "released", status: "stable", verified: [...(next.verified || []), reviewEvent(ont.get(ctx.actor.id), ctx.now())], stale_after: staleAfter(ctx.now()), releasedBy: ctx.actor.id, releasedAt: ctx.now() })];
    if (prev) undo.push(setProps(ont, prev.id, { state: "superseded", status: "deprecated" }));
    if (ont.get(next.documentId)) undo.push(setProps(ont, next.documentId, { sourceBehind: true }));
    return { objects: [next.id, ...(prev ? [prev.id] : [])], revert: () => undo.forEach((f) => f()) };
  }, "manager"),
  // Digitised work: a job follows the procedure version released when it starts.
  start_execution: def("act", "act", ["workOrderId", "personId"], (ont, p, ctx) => {
    if (actorId(ctx) !== p.personId && !atLeast(ctx, "supervisor")) throw new Error("only the person or a supervisor starts their job");
    const wo = ont.get(p.workOrderId), asset = ont.get(wo.assetId);
    if (["closed", "cancelled"].includes(wo.state)) throw new Error(`${wo.id} is ${wo.state}`);
    if (wo.assigneeId && wo.assigneeId !== p.personId && !atLeast(ctx, "supervisor")) throw new Error(`${wo.id} is assigned to ${wo.assigneeId}`);
    // whoever starts it, the one doing it holds the job's competence (Phase G2 review), and a supervisor starting it for
    // them grants sight as an assignment does (review round 3)
    const grant = competent(ont, wo, p.personId, ctx, "the person", { selfStart: true });
    // one job runs on an asset at a time, whichever work order it is on: a pump is not overhauled twice at once (Phase B review 1)
    oneJob(ont, asset || { id: wo.assetId });
    const proc = procedureFor(ont.list("Procedure"), wo, asset && asset.template);
    if (!proc) throw new Error(`no released procedure fits ${wo.id} "${wo.title}"`);
    const { ex, revert } = openExecution(ont, wo, p.personId, proc, ctx.now());
    // the running job is its own reason for the grant (round 5, I-2): an undo of the schedule leaves it while the job runs
    const gid = grant ? addReason(ont, wo, p.personId, { kind: "job", ex: ex.id }, ctx) : null;
    // the job is held to the specs confirmed when it starts; a later change never moves it (job brief design §6)
    // a new version may reword the step (rev D did): then the step that takes this part's measure holds the spec (A2 review round 3)
    const byReading = (x) => proc.steps.find((st) => st.requires?.reading?.partName === x.partName && st.requires.reading.measure === x.measure);
    const stepOf = (x) => (x.stepText ? proc.steps.find((st) => st.text === x.stepText) : proc.steps.find((st) => st.step === x.step)) || byReading(x);
    const specPins = ont.list("Spec", (x) => x.assetId === wo.assetId && x.step != null && stepOf(x))
      .map((x) => ({ specId: x.id, version: x.version, step: stepOf(x).step, partName: x.partName, measure: x.measure, unit: x.unit, lo: x.lo, hi: x.hi }));
    ont.upsert({ id: ex.id, type: "Execution", specPins });
    // what the person was told before step 1, so root cause can later ask (design §4.6)
    const person = ont.get(p.personId), sm = ont.list("Person", (x) => x.role === "works_manager")[0];
    const pv = ont.view({ id: person.id, clearance: person.clearance }), b = jobBrief(pv, wo.id, { now: ctx.now(), jobs: pastJobs(ont, pv, wo.assetId) });
    const br = b && create(ont, { id: nextId("BRF"), type: "Brief", executionId: ex.id, workOrderId: wo.id, assetId: wo.assetId, personId: person.id, at: ctx.now(),
      specVersions: b.specVersions, correctionIds: b.correctionIds, lines: b.lines, audience: [...new Set([person.id, person.supervisorId, sm && sm.id].filter(Boolean))] }, [["FOR", ex.id]]);
    // the Brief carries the asset's content, so it follows the job grant and ends with it; the person keeps only their own
    // Execution, by an own grant (round 5, M-b product decision)
    if (gid && br) ont.upsert({ id: gid, type: "Grant", objects: [...new Set([...ont.get(gid).objects, br.id])] });
    const own = gid ? create(ont, { id: `GRT-${ex.id}`, type: "Grant", kind: "own", to: person.id, wo: wo.id, objects: [ex.id], audience: [person.id], minClearance: null, at: ctx.now() }).id : null;
    // the undo never deletes the job grant: apply's wrapper drops it when no reason holds it any more
    // its decision names the job, so it is seen as the job is, and by whoever started it (fix wave 1, T1)
    return { objects: [ex.id, wo.id, ...(br ? [br.id] : [])], audience: [...new Set([...ex.audience, actorId(ctx)])], ...(gid ? { params: { ...p, grantedSight: ont.get(gid).objects } } : {}), revert: () => { revert(); if (br) ont.remove(br.id); if (own && ont.get(own)) ont.remove(own); } };
  }),
  // a job left running (after a restart its start can no longer be undone) is cancelled by a supervisor, with a reason (review 2, I-1)
  abandon_execution: def("act", "human", ["executionId", "reason"], (ont, p, ctx) => {
    const ex = ont.get(p.executionId);
    if (ex.state !== "running") throw new Error(`${ex.id} is ${ex.state}`);
    if (typeof p.reason !== "string" || !p.reason.trim()) throw new Error("say why the job is abandoned");
    const undo = setProps(ont, ex.id, { state: "cancelled" });
    // the job comes back only to someone still competent for it (G2 review round 2)
    return { objects: [ex.id], revert: (rev) => { if (woOver(ont, ex)) throw new Error(`${ex.workOrderId} is ${ont.get(ex.workOrderId).state}`); oneJob(ont, ont.get(ex.assetId) || { id: ex.assetId });
      // the job runs again, so its person must see it again: through the gate with the reverser, or refused (review rounds 4-5)
      const wo = ont.get(ex.workOrderId);
      const regrant = wo ? regate(ont, wo, [{ pid: ex.personId, kind: "job", ex: ex.id }], ctx, rev) : () => {};
      if (wo && byRight(ont, wo, ex.personId)) competent(ont, wo, ex.personId, ctx, "the person");
      const out = undo();
      regrant();
      return out; } };
  }, "supervisor"),
  complete_step: def("act", "act", ["executionId", "step"], (ont, p, ctx) => {
    const ex = ont.get(p.executionId);
    if (actorId(ctx) !== ex.personId && !atLeast(ctx, "supervisor")) throw new Error("only the person on the job or a supervisor completes its steps");
    // a project job (no work order, no asset) is seeded "in-progress"; it runs under its project's permit (fix wave 3, V1)
    if (ex.state !== "running" && !(ex.projectId && ex.state === "in-progress")) throw new Error(`${ex.id} is ${ex.state}`);
    if (woOver(ont, ex)) throw new Error(`${ex.workOrderId} was ${ont.get(ex.workOrderId).state}`);
    const next = ex.steps.find((s) => s.state === "todo");
    if (Number(p.step) !== next.step) throw new Error(`the next step is ${next.step}`);
    const spec = ont.get(ex.procedureId).steps.find((s) => s.step === next.step);
    const lock = stepLock(spec, jobIsolation(ont, ex, ctx.now())); // an expired permit unlocks nothing (fix wave 2, U0)
    if (lock.locked) throw new Error(lock.reason);
    const need = readingNeed(ont, ex, spec);
    const value = p.value === undefined || p.value === null || p.value === "" ? null : Number(p.value);
    if (value !== null && !Number.isFinite(value)) throw new Error("the reading must be a number");
    if (need && value === null) throw new Error(`Step ${next.step} needs a reading: ${need.measure} in ${need.unit}`);
    let readingId = null, inBand = null;
    if (need) {
      const part = ont.list("Part", (x) => x.assetId === ex.assetId && x.name === need.partName)[0];
      if (need.lo != null) inBand = bandCheck({ band: { lo: need.lo, hi: need.hi, measure: need.measure, unit: need.unit } }, value).inBand;
      readingId = create(ont, { id: nextId("RDG"), type: "Reading", targetId: part.id, assetId: ex.assetId, measure: need.measure, value, unit: need.unit, workOrderId: ex.workOrderId, executionId: ex.id, at: ctx.now(), source: "field" }, [["OF", part.id]]).id;
    }
    // a reading on a sampling round for a satellite detection is also the Sample that confirms or rejects it (Region design §5.4)
    const wo = ont.get(ex.workOrderId), det = need && wo && String(wo.source || "").startsWith("GEO-") ? ont.get(wo.source) : null;
    const sampleId = det ? create(ont, { id: nextId("SMP-G"), type: "Sample", point: "Raw water", processUnitId: "PU-intake", zoneId: "Z01", analyte: need.measure, value, limit: null, unit: need.unit, takenAt: ctx.now(), compliant: null, response: null, detectionId: det.id, executionId: ex.id }, [["FOR", det.id]]).id : null;
    const undoDet = sampleId ? setProps(ont, det.id, { sampleIds: [...(det.sampleIds || []), sampleId] }) : null;
    const prevAt = [...ex.steps].reverse().find((s) => s.at)?.at || ex.startedAt;
    const minutes = Math.round((Date.parse(ctx.now()) - Date.parse(prevAt)) / 60000);
    const steps = ex.steps.map((s) => (s.step === next.step ? { ...s, state: "done", at: ctx.now(), minutes, value, inBand, readingId, specId: need ? need.specId : null, specVersion: need ? need.specVersion : null, note: p.note ? String(p.note) : null } : s));
    const last = steps.every((s) => s.state === "done");
    // say once that a pinned spec changed after the job started
    const moved = !ex.specNotice && (ex.specPins || []).map((pin) => ({ pin, cur: ont.get(pin.specId) })).find((x) => x.cur && x.cur.version > x.pin.version);
    const specNotice = moved ? { specId: moved.pin.specId, measure: moved.pin.measure, from: moved.pin.version, to: moved.cur.version, atStep: next.step } : ex.specNotice || null;
    ont.upsert({ id: ex.id, type: "Execution", steps, specNotice, ...(last ? { state: "done", finishedAt: ctx.now() } : {}) });
    const undoWo = last && ex.workOrderId ? setProps(ont, ex.workOrderId, { state: "closed", closed: ctx.now().slice(0, 10) }) : null;
    const undoLeft = undoWo ? permitLeftOpen(ont, ex.workOrderId, ctx) : null;
    const revert = (rev) => {
      const now = ont.get(ex.id), doneSteps = now.steps.filter((s) => s.state === "done");
      if (doneSteps[doneSteps.length - 1].step !== next.step) throw new Error(`reverse the later steps of ${ex.id} first`);
      if (![ex.state, "done"].includes(now.state)) throw new Error(`${ex.id} is ${now.state}`);
      // the work order's close is undone only if it is still closed; a job never runs again on a cancelled one
      if (last && ont.get(ex.workOrderId)?.state === "cancelled") throw new Error(`${ex.workOrderId} is cancelled`);
      if (sampleId && ont.get(det.id).status !== "suggested") throw new Error(`${det.id} has been reviewed with this sample; reverse the review first`);
      if (last && ex.assetId) oneJob(ont, ont.get(ex.assetId) || { id: ex.assetId }); // the job runs again (review 4, I-1)
      // the job runs again on a live work order: its person and the assignee need sight, through the gate (G2 round 5)
      const wo = ont.get(ex.workOrderId), regrant = last && wo ? regate(ont, wo, [{ pid: ex.personId, kind: "job", ex: ex.id }, { pid: wo.assigneeId, kind: "assign" }], ctx, rev) : () => {};
      ont.upsert({ id: ex.id, type: "Execution", state: ex.state, finishedAt: null, steps: now.steps.map((s) => (s.step === next.step ? { ...s, state: "todo", at: null, minutes: null, value: null, inBand: null, readingId: null, specId: null, specVersion: null, note: null } : s)), specNotice: moved ? null : now.specNotice || null });
      if (readingId) setProps(ont, readingId, { state: "withdrawn" });
      if (sampleId) {
        setProps(ont, sampleId, { state: "withdrawn" });
        undoDet();
      }
      if (undoWo) { undoWo(); undoLeft(); }
      regrant();
    };
    return { objects: [ex.id, ...(readingId ? [readingId] : []), ...(sampleId ? [sampleId] : []), ...(undoWo ? [ex.workOrderId] : [])], revert };
  }),
  raise_issue: def("act", "act", ["title"], (ont, p, ctx) => {
    const assetId = p.assetId || (p.partId && ont.get(p.partId).assetId) || null;
    const iss = create(ont, { id: nextId("ISS"), type: "Issue", title: String(p.title), state: "open", raisedBy: actorId(ctx), assetId, partId: p.partId || null, workOrderId: p.workOrderId || null, projectId: p.projectId || null, procedureId: p.procedureId || null, step: p.step ?? null, evidence: Array.isArray(p.evidence) ? p.evidence.map(String) : [], assigneeId: p.assigneeId || null, audience: Array.isArray(p.audience) && p.audience.length ? p.audience.map(String) : null, at: ctx.now() }, [["ON", assetId], ["ABOUT", p.partId], ["FOR", p.workOrderId], ["IN", p.projectId]]);
    return { objects: [iss.id], revert: () => setProps(ont, iss.id, { state: "dropped" }) };
  }),
  update_issue: def("act", "act", ["issueId", "patch"], (ont, p, ctx) => {
    const iss = ont.get(p.issueId);
    const patch = p.patch || {};
    const keys = Object.keys(patch);
    if (!keys.length || keys.some((k) => !["state", "assigneeId", "title"].includes(k))) throw new Error("patch may only change: state, assigneeId, title");
    if (patch.state !== undefined && !ISSUE_STATES.includes(patch.state)) throw new Error(`state must be one of ${ISSUE_STATES.join(", ")}`);
    if (patch.assigneeId != null && (ont.get(patch.assigneeId) || {}).type !== "Person") throw new Error("assigneeId must be a person");
    if (patch.title !== undefined && (typeof patch.title !== "string" || !patch.title.trim())) throw new Error("title must be text");
    if (iss.raisedBy !== actorId(ctx) && !atLeast(ctx, "supervisor")) throw new Error("only the raiser or a supervisor moves an issue");
    return { objects: [iss.id], revert: setProps(ont, iss.id, { ...patch, updatedAt: ctx.now() }) };
  }),
  add_knowledge_note: def("act", "act", ["text"], (ont, p, ctx) => {
    const part = p.partId ? ont.get(p.partId) : null;
    const kn = create(ont, { id: nextId("KN"), type: "KnowledgeNote", text: String(p.text), authorId: actorId(ctx), partId: p.partId || null, assetId: p.assetId || (part && part.assetId) || null, procedureId: p.procedureId || null, step: p.step ?? null, executionId: p.executionId || null, messageId: p.messageId || null, status: "draft", stale_after: staleAfter(ctx.now()), sources: [{ id: "field", resource: p.executionId || p.messageId || p.partId || p.assetId || "field report", title: "Field observation" }], at: ctx.now() }, [["ABOUT", p.partId || p.assetId], ["ON", p.procedureId]]);
    return { objects: [kn.id], revert: () => withdrawNote(ont, kn.id) };
  }),
  // A field capture (floor story design §3): one or more of the sender's own media and what perception read of them become
  // one candidate note, never fact until an engineer verifies it. Its asset comes from the asset named, the tags perception
  // read or the words said, as the sender's view holds them; its step from the words (as a debrief's). No revert: the
  // sender withdraws it with withdraw_capture, which needs nothing kept in memory.
  capture_knowledge: { ...def("act", "act", ["mediaIds", "contributorId"], (ont, p, ctx) => {
    const by = actorId(ctx);
    if (p.contributorId !== by) throw new Error("a capture is the sender's own");
    if (!Array.isArray(p.mediaIds) || !p.mediaIds.length || p.mediaIds.length > 10) throw new Error("mediaIds is a list of 1 to 10 media");
    const media = [...new Set(p.mediaIds.map(String))].map((id) => [id, ont.get(id)]).map(([id, m]) => {
      if (m?.type !== "Media" || m.contributorId !== by || m.state !== "live") throw new Error(`media ${id} not found`);
      if (m.noteId) throw new Error(`${m.id} is already shared as ${m.noteId}`);
      return m;
    });
    const seen = p.perception && typeof p.perception === "object" ? p.perception : null;
    const text = typeof p.text === "string" ? p.text.trim().slice(0, 2000) : "";
    const transcript = typeof seen?.transcript === "string" && seen.transcript.trim() ? seen.transcript.trim() : null;
    const view = ont.view({ id: by, clearance: ctx.actor.clearance });
    const tags = new Set([...(Array.isArray(seen?.assetTags) ? seen.assetTags : []), ...(`${text} ${transcript || ""}`.match(/\b[A-Z]{1,6}-[A-Z0-9]{1,6}\b/gi) || [])].map((t) => String(t).toUpperCase()));
    const asset = (p.assetId && view.get(p.assetId)) || view.list("Asset", (a) => tags.has(String(a.positionTag).toUpperCase()))[0] || null;
    const proc = p.procedureId ? ont.get(p.procedureId) : asset?.template ? currentProcedure(ont.list("Procedure"), asset.template) : null;
    const named = !p.procedureId && proc ? stepNamed(proc, ont.list("Part", (x) => x.assetId === asset.id), `${text}\n${transcript || ""}`) : { partId: null, step: null };
    const step = p.procedureId ? p.step ?? null : named.step, who = ont.get(by);
    // the note and its Chunk keep the contributor's level, as the Media does: a capture never widens it (the asset's zone can only narrow)
    const kn = create(ont, { id: nextId("KN"), type: "KnowledgeNote", text: text || transcript || `Needs a transcript (${media[0].contentType})`, authorId: by, partId: p.partId || named.partId, assetId: asset?.id ?? null,
      procedureId: step != null ? proc?.id ?? null : null, step, executionId: null, messageId: p.messageId || null, status: "candidate", source: "capture", minClearance: who?.clearance ?? ctx.actor.clearance, mediaIds: media.map((m) => m.id), transcript, needsTranscript: !transcript,
      perception: seen ? { model: seen.model ?? null, language: seen.language ?? null, uncertain: Array.isArray(seen.uncertain) ? seen.uncertain.map(String) : [] } : null,
      contributorId: by, contributorRole: who?.role ?? null, capturedAt: ctx.now(), stale_after: staleAfter(ctx.now()), sources: [{ id: "capture", resource: media[0].id, title: "Field capture" }], at: ctx.now() },
    [["ABOUT", asset?.id], ...media.map((m) => ["FROM", m.id])]);
    for (const m of media) ont.upsert({ id: m.id, type: "Media", noteId: kn.id, assetId: kn.assetId });
    const chunk = transcript ? create(ont, transcriptChunk(kn)) : null;
    return { objects: [kn.id, ...(chunk ? [chunk.id] : [])], noteId: kn.id };
  }), redact: (p, res) => ({ mediaIds: Array.isArray(p.mediaIds) ? p.mediaIds.map(String).slice(0, 10) : null, contributorId: p.contributorId ?? null, noteId: res?.noteId ?? null }) },
  // The sender takes a capture back until an engineer verifies it (product owner ruling 2). Archive (the default) keeps the
  // note, withdrawn, with its transcript, and archives its media; Delete leaves no content, bytes included. Data-driven, so
  // it works after a restart (the in-memory reverts do not).
  withdraw_capture: def("act", "human", ["noteId"], (ont, p, ctx) => {
    const n = ont.get(p.noteId), mode = p.mode ?? "archive";
    if (!["archive", "delete"].includes(mode)) throw new Error("mode is archive or delete");
    if (n.source !== "capture") throw new Error(`${n.id} is not a capture`);
    if (n.contributorId !== actorId(ctx)) throw new Error("only the person who shared a capture withdraws it");
    if (n.verified) throw new Error(`${n.id} is verified; an engineer retires it now`);
    if (mode === "archive" && n.state === "withdrawn") throw new Error(`${n.id} is already withdrawn`);
    const media = (n.mediaIds || []).map((id) => ont.get(id)).filter((m) => m?.type === "Media");
    for (const c of ont.list("Chunk", (x) => x.noteId === n.id)) ont.remove(c.id);
    if (mode === "archive") {
      ont.upsert({ id: n.id, type: n.type, state: "withdrawn", status: "deprecated", withdrawnAt: ctx.now() });
      for (const m of media) ont.upsert({ id: m.id, type: "Media", state: "archived", archivedAt: ctx.now() });
      return { objects: [n.id, ...media.map((m) => m.id)] };
    }
    for (const m of media) {
      ont.remove(m.id);
      if (!ont.list("Media", (x) => x.sha === m.sha).length) ctx.media?.remove(m.sha); // the same file shared twice stays for the other
    }
    ont.upsert({ id: n.id, type: n.type, text: "", transcript: null, perception: null }); // blanked first, as delete_comment does
    ont.remove(n.id);
    return { objects: [n.id] };
  }),
  // A Debrief's answers, each a candidate note by the person answering, at the step it names (Phase E ruling 8)
  answer_debrief: def("act", "human", ["documentId", "answers"], (ont, p, ctx) => {
    const d = ont.get(p.documentId), wo = ont.get(d.aboutId ?? ""), by = actorId(ctx);
    if (d.kind !== "debrief" || d.state !== "draft" || wo?.type !== "WorkOrder") throw new Error(`${d.id} is not an open debrief`);
    if (wo.assigneeId !== by && !atLeast(ctx, "supervisor")) throw new Error("the person who did the job, or a supervisor, answers its debrief");
    if (!Array.isArray(p.answers) || p.answers.some((a) => typeof a !== "string" || a.length > 2000)) throw new Error("answers are a list of text, each up to 2000 characters");
    const asset = ont.get(wo.assetId), proc = asset?.template ? currentProcedure(ont.list("Procedure"), asset.template) : null, parts = ont.list("Part", (x) => x.assetId === wo.assetId);
    const said = p.answers.map((a) => a.trim().replace(/^(yes|yeah)\b[,.:;]?\s*/i, "")).filter((a) => a && !/^(no|none|nothing|n\/?a|-)[.!]?$/i.test(a));
    const notes = said.map((a) => {
      const { partId, step } = stepNamed(proc, parts, a), text = a.replace(/^step \d+\s*[:,.-]\s*/i, "");
      return create(ont, { id: nextId("KN"), type: "KnowledgeNote", text, authorId: by, partId, assetId: wo.assetId, procedureId: proc?.id ?? null, step, executionId: null, messageId: null, workOrderId: wo.id, debriefId: d.id,
        status: "candidate", sources: [{ id: "debrief", resource: d.id, title: "Debrief answer" }], at: ctx.now() }, [["ABOUT", partId || wo.assetId], ["ON", proc?.id]]).id;
    });
    const undo = setProps(ont, d.id, { state: "answered", answers: p.answers, answeredBy: by, answeredAt: ctx.now() });
    return { objects: [d.id, ...notes], revert: () => { undo(); for (const id of notes) withdrawNote(ont, id); } };
  }),
  // verified for a scope, it reaches those assets and tells who has work on them (Phase E rulings 2-5); a verified note
  // comes up again once past its review date
  verify_knowledge_note: def("act", "human", ["noteId"], (ont, p, ctx) => {
    const n = ont.get(p.noteId), scope = p.scope ?? "family", again = !!n.verified;
    if (!NOTE_SCOPES.includes(scope)) throw new Error(`scope is one of ${NOTE_SCOPES.join(", ")}`);
    if (n.state === "withdrawn") throw new Error(`${n.id} is withdrawn`); // review 1, I1
    if (again && !isStale(n, ctx.now())) throw new Error(`${n.id} is already verified`);
    const reach = noteReach(ont, n, scope), author = ont.get(n.authorId);
    const f = again ? null : create(ont, { id: nextId("FND"), type: "Finding", partId: n.partId, assetId: n.assetId, text: n.text, authorId: n.authorId, authorRole: author ? author.role : null, verified: true, verifiedBy: ctx.actor.id, fromNoteId: n.id, at: ctx.now().slice(0, 10) }, [["ABOUT", n.partId || n.assetId]]);
    const undo = setProps(ont, n.id, { verified: [...(again ? n.verified : []), reviewEvent(ont.get(ctx.actor.id), ctx.now())], status: "stable", stale_after: staleAfter(ctx.now()), verifiedBy: ctx.actor.id, verifiedAt: ctx.now(), scope, reach, ...(f ? { promotedTo: f.id } : {}) });
    const told = tellReach(ont, ont.get(n.id), ctx);
    return { objects: [n.id, ...(f ? [f.id] : [])], revert: () => { undo(); if (f) setProps(ont, f.id, { verified: false }); for (const id of told) if (ont.get(id)) ont.remove(id); } };
  }, "engineer"),
  // The plant dream (floor story design §8). Tier 1, derived: a similarity link (each pair once, from the lower id) and a
  // "possibly stale" flag, never on a verified note. Tier 2: merging unverified candidates. "draft" so the dream applies
  // them while assisted; its proposals to people are DreamReport items, answered by resolve_dream_item.
  link_similar: def("draft", "act", ["a", "b", "score"], (ont, p, ctx) => {
    const view = ont.view({ id: actorId(ctx), clearance: ctx.actor.clearance });
    const [a, b] = [p.a, p.b].map(String).sort().map((id) => { const n = view.get(id); if (n?.type !== "KnowledgeNote") throw new Error(`note ${id} not found`); return n; });
    const score = Number(p.score);
    if (a.id === b.id) throw new Error("a note is not similar to itself");
    if (!(score >= 0 && score <= 1)) throw new Error("score is between 0 and 1");
    if (ont.links(a.id, { rel: "SIMILAR_TO", dir: "out" }).some((l) => l.to === b.id)) throw new Error("already linked");
    ont.link(a.id, "SIMILAR_TO", b.id, { score });
    return { objects: [a.id, b.id], revert: () => ont.unlink(a.id, "SIMILAR_TO", b.id) };
  }, "engineer"),
  flag_stale: def("draft", "act", ["noteId", "why"], (ont, p, ctx) => {
    const n = ont.get(p.noteId);
    if (n.verified) throw new Error(`${n.id} is verified; the dream proposes its retirement instead`);
    if (n.possiblyStale) throw new Error(`${n.id} is already flagged`);
    return { objects: [n.id], revert: setProps(ont, n.id, { possiblyStale: { why: String(p.why).slice(0, 300), at: ctx.now() } }) };
  }, "engineer"),
  merge_candidates: def("draft", "act", ["intoId", "fromIds"], (ont, p, ctx) => {
    if (!Array.isArray(p.fromIds) || !p.fromIds.length || p.fromIds.length > 20) throw new Error("fromIds is a list of 1 to 20 notes");
    const ids = [p.intoId, ...p.fromIds.map(String)], view = ont.view({ id: actorId(ctx), clearance: ctx.actor.clearance });
    if (new Set(ids).size !== ids.length) throw new Error("a note merges once");
    const [into, ...froms] = ids.map((id) => view.get(id) && ont.get(id));
    const bad = ids.find((id, i) => !mergeable([into, ...froms][i]));
    if (bad) throw new Error(`${bad} is not an unverified candidate: only candidates merge`);
    return { objects: ids, revert: mergeNotes(ont, into, froms, ctx.now()) };
  }, "engineer"),
  // the inverse, from the data alone, so it works after a restart (Review Focus 3); a person's
  unmerge: def("act", "human", ["intoId"], (ont, p, ctx) => {
    const into = ont.get(p.intoId);
    if (!into.mergedFrom?.length) throw new Error(`${into.id} has nothing merged into it`);
    const froms = into.mergedFrom.map((id) => ont.get(id)).filter((n) => n?.mergedInto === into.id);
    for (const n of froms) {
      ont.unlink(n.id, "MERGED_INTO", into.id);
      ont.upsert({ id: n.id, type: n.type, mergedInto: null, mergedAt: null, ...(n.state === "merged" ? { state: null } : {}) }); // one withdrawn since stays withdrawn
    }
    ont.upsert({ id: into.id, type: into.type, ...into.premerge, mergedFrom: null, premerge: null });
    return { objects: [into.id, ...froms.map((n) => n.id)] };
  }, "engineer"),
  // One report a night (DRM-<plant date>), at most 20 items; a second run that night adds to it and recounts dropped. It writes the night's Patterns (a person's
  // accept kept) and rebuilds the day's rollups. Each item is levelled at the strictest of what it cites, the report at the
  // strictest of engineer and its items: it never widens what a reader sees.
  write_dream_report: def("draft", "act", ["items"], (ont, p, ctx) => {
    if (!Array.isArray(p.items)) throw new Error("items is a list");
    const view = ont.view({ id: actorId(ctx), clearance: ctx.actor.clearance }), at = ctx.now(), id = `DRM-${at.slice(0, 10)}`, prev = ont.get(id);
    if ((prev?.items?.length || 0) + p.items.length > 20) throw new Error(`${id} holds at most 20 items`);
    const strictest = (ids, base) => ids.map((x) => neededLevel(ont, x)).reduce((a, c) => (rank(c) > rank(a) ? c : a), base);
    const ids = (v) => (Array.isArray(v) ? v.map(String) : []);
    const pats = (Array.isArray(p.patterns) ? p.patterns : []).map((x) => {
      if (!/^PAT-[0-9a-f]{12}$/.test(x?.id) || !["fault", "rejection", "question"].includes(x.kind)) throw new Error("a pattern needs a PAT id and a kind");
      const cites = ids(x.cites).filter((c) => view.get(c));
      return ont.upsert({ id: x.id, type: "Pattern", kind: x.kind, subject: Object.fromEntries(Object.entries(x.subject || {}).filter(([k]) => ["assetFamily", "assetId", "agent", "zoneId"].includes(k)).map(([k, v]) => [k, String(v)])),
        key: String(x.key ?? ""), count: Number.isInteger(x.count) && x.count >= cites.length ? x.count : cites.length, since: String(x.since ?? ""), cites, text: String(x.text ?? "").slice(0, 400), status: ont.get(x.id)?.status ?? "proposed", minClearance: strictest(cites, null), at }).id;
    });
    const taken = new Set((prev?.items || []).map((i) => i.id));
    const items = p.items.map((it) => {
      const cites = ids(it?.cites);
      if (!DREAM_CATEGORIES.includes(it?.category)) throw new Error(`an item's category is one of ${DREAM_CATEGORIES.join(", ")}`);
      if (!cites.length || cites.some((c) => !view.get(c))) throw new Error("an item cites only what its author sees");
      if (!it.proposal || !Object.hasOwn(DREAM_APPLY, it.proposal.action)) throw new Error(`a proposal is one of ${Object.keys(DREAM_APPLY).join(", ")}`);
      if (taken.has(String(it.id))) throw new Error(`item ${it.id} is already in ${id}`);
      taken.add(String(it.id));
      return { id: String(it.id), category: it.category, subject: String(it.subject), why: String(it.why ?? "").slice(0, 600), cites, proposal: { action: it.proposal.action, params: { ...it.proposal.params } }, key: String(it.key ?? ""), state: "open", minClearance: strictest(cites, null) };
    });
    const rolls = buildRollups(ont, { at });
    const all = [...(prev?.items || []), ...items];
    ont.upsert({ id, type: "DreamReport", at, written: [...new Set([...(prev?.written || []), ...ids(p.written), ...rolls])],
      merged: [...(prev?.merged || []), ...(Array.isArray(p.merged) ? p.merged : []).map((m) => ({ intoId: String(m.intoId), fromIds: ids(m.fromIds) }))], items: all,
      dropped: Number(p.dropped) || 0, minClearance: all.map((i) => i.minClearance).reduce((a, c) => (rank(c) > rank(a) ? c : a), "engineer") });
    return { objects: [id, ...pats] };
  }, "engineer"),
  // An engineer's answer to one item: accept applies its proposal, edit applies it with the engineer's changes (only to
  // what the item cites), dismiss applies nothing. The dream itself may accept only in a category a person has promoted
  // on its spec, and never a contradiction.
  resolve_dream_item: def("draft", "act", ["reportId", "itemId", "verdict"], (ont, p, ctx) => {
    const r = ont.get(p.reportId), it = (r.items || []).find((i) => i.id === p.itemId);
    if (!it) throw new Error(`item ${p.itemId} not found`);
    if (it.state !== "open") throw new Error(`${it.id} is ${it.state}`);
    if (!["accept", "edit", "dismiss"].includes(p.verdict)) throw new Error("verdict is accept, edit or dismiss");
    const auto = ctx.actor.kind !== "person";
    if (auto && (ctx.actor.id !== "Plant Dream" || p.verdict !== "accept" || DREAM_NEVER.includes(it.category) || !(specFor(ont, "Plant Dream")?.promoted || []).includes(it.category))) throw new Error(`${it.category} is not promoted; a person answers it`);
    const edit = p.verdict === "edit" && p.edit && typeof p.edit === "object" ? Object.fromEntries(Object.entries(p.edit).filter(([k]) => Object.hasOwn(it.proposal.params, k))) : {};
    const params = { ...it.proposal.params, ...edit };
    const done = p.verdict === "dismiss" ? null : DREAM_APPLY[it.proposal.action](ont, params, it, ctx);
    const setItem = (patch) => ont.upsert({ id: r.id, type: "DreamReport", items: ont.get(r.id).items.map((i) => (i.id === it.id ? { ...i, ...patch } : i)) });
    setItem({ state: { accept: "accepted", edit: "edited", dismiss: "dismissed" }[p.verdict], resolvedAt: ctx.now(), ...(auto ? { auto: true, undo: done?.undo ?? null } : {}), ...(p.verdict === "edit" ? { edited: params } : {}) });
    return { objects: [r.id, ...(done?.objects || [])], revert: () => { done?.revert?.(); setItem({ state: "open", resolvedAt: null, auto: null, undo: null, edited: null }); } };
  }, "engineer"),
  // The undo item of an accept the dream made itself in a promoted category: puts back what it changed from the data kept
  // on the item, so it works after a restart (Review Focus 3), and the item is open again for a person.
  undo_dream_item: def("act", "human", ["reportId", "itemId"], (ont, p, ctx) => {
    const r = ont.get(p.reportId), it = (r.items || []).find((i) => i.id === p.itemId);
    if (!it) throw new Error(`item ${p.itemId} not found`);
    if (!it.auto || !Array.isArray(it.undo)) throw new Error(`${it.id} was not applied by the dream; nothing to undo here`);
    for (const u of it.undo) { const o = ont.get(u.id); if (o) ont.upsert({ ...u, id: o.id, type: o.type }); }
    ont.upsert({ id: r.id, type: "DreamReport", items: ont.get(r.id).items.map((i) => (i.id === it.id ? { ...i, state: "open", resolvedAt: null, auto: null, undo: null, undoneBy: actorId(ctx), undoneAt: ctx.now() } : i)) });
    return { objects: [r.id, ...it.undo.map((u) => u.id)] };
  }, "engineer"),
  // Projects: what a chat says is a claim until a supervisor confirms the milestone.
  record_progress_claim: def("act", "act", ["projectId", "messageId", "text"], (ont, p, ctx) => {
    const prj = ont.get(p.projectId);
    if (p.milestoneId != null && !prj.milestones.some((m) => m.id === p.milestoneId)) throw new Error(`no milestone ${p.milestoneId} on ${prj.id}`);
    const c = create(ont, { id: nextId("PCL"), type: "ProgressClaim", projectId: prj.id, milestoneId: p.milestoneId || null, messageId: p.messageId, by: actorId(ctx), at: ctx.now(), text: String(p.text), evidence: Array.isArray(p.evidence) ? p.evidence.map(String) : [], confirmed: false }, [["CLAIMS", prj.id], ["FROM", p.messageId]]);
    if (p.milestoneId && !prj.milestones.find((m) => m.id === p.milestoneId).claimedAt) ont.upsert({ id: prj.id, type: "Project", milestones: prj.milestones.map((m) => (m.id === p.milestoneId ? { ...m, claimedAt: ctx.now() } : m)) });
    // relative revert: withdraw this claim; the milestone's claimedAt becomes the earliest claim left
    const revert = () => {
      setProps(ont, c.id, { state: "withdrawn" });
      if (!p.milestoneId) return;
      const left = ont.list("ProgressClaim", (x) => x.projectId === prj.id && x.milestoneId === p.milestoneId && x.state !== "withdrawn").map((x) => x.at).sort();
      ont.upsert({ id: prj.id, type: "Project", milestones: ont.get(prj.id).milestones.map((m) => (m.id === p.milestoneId ? { ...m, claimedAt: left[0] || null } : m)) });
    };
    return { objects: [c.id, prj.id], revert };
  }),
  confirm_milestone: def("act", "human", ["projectId", "milestoneId"], (ont, p, ctx) => {
    const prj = ont.get(p.projectId);
    const m = prj.milestones.find((x) => x.id === p.milestoneId);
    if (!m) throw new Error(`no milestone ${p.milestoneId} on ${prj.id}`);
    if (m.confirmedAt) throw new Error(`${m.id} is already confirmed`);
    const setMs = (fields) => ont.upsert({ id: prj.id, type: "Project", milestones: ont.get(prj.id).milestones.map((x) => (x.id === m.id ? { ...x, ...fields } : x)) });
    setMs({ confirmedAt: ctx.now(), confirmedBy: ctx.actor.id });
    const claims = ont.list("ProgressClaim", (x) => x.projectId === prj.id && x.milestoneId === m.id && !x.confirmed).map((x) => x.id);
    for (const id of claims) ont.upsert({ id, type: "ProgressClaim", confirmed: true });
    return { objects: [prj.id], revert: () => { setMs({ confirmedAt: null, confirmedBy: null }); for (const id of claims) ont.upsert({ id, type: "ProgressClaim", confirmed: false }); } };
  }, "supervisor"),
  // The works number's outbound side. One reply per inbound message; only Project Watch posts to a group.
  // ---------- Geo Watch (Region design §5.4): detections stay suggested until a person confirms them with a sample ----------
  record_detection: def("act", "act", ["sceneId", "aoiId", "kind", "z"], (ont, p, ctx) => {
    if (!["plume", "bloom", "extent_change"].includes(p.kind)) throw new Error("kind must be plume, bloom or extent_change");
    if (!Number.isFinite(p.z)) throw new Error("z must be a number");
    if (ont.get(p.aoiId).kind !== "aoi") throw new Error(`${p.aoiId} is not an area of interest`);
    const d = create(ont, { id: nextId("GEO"), type: "GeoDetection", sceneId: p.sceneId, aoiId: p.aoiId, kind: p.kind, index: p.index || null, z: p.z, confidence: p.confidence ?? null, cloudPct: p.cloudPct ?? null,
      status: "suggested", reviewedBy: null, reviewedAt: null, sampleIds: [], zoneId: null, at: ctx.now(), note: "index, not calibrated" }, [["SEEN_IN", p.sceneId], ["IN", p.aoiId]]);
    return { objects: [d.id], revert: () => setProps(ont, d.id, { status: "withdrawn" }) };
  }),
  propose_dose_change: def("act", "propose", ["chemicalId", "change"], (ont, p, ctx) => {
    const r = create(ont, { id: nextId("DCH"), type: "DoseChange", chemicalId: p.chemicalId, change: String(p.change), reason: p.reason ? String(p.reason) : null, detectionId: p.detectionId || null, state: "requested", at: ctx.now() }, [["FOR", p.chemicalId]]);
    return { objects: [r.id], revert: () => setProps(ont, r.id, { state: "withdrawn" }) };
  }),
  start_sampling_round: def("act", "propose", ["detectionId"], (ont, p, ctx) => {
    const det = ont.get(p.detectionId), who = samplerOf(ont), point = ont.get("AST-SMP-RAW");
    if (det.status !== "suggested") throw new Error(`${det.id} is already ${det.status}; no sampling round needed`);
    const proc = currentProcedure(ont.list("Procedure"), point && point.template);
    if (!who || !proc) throw new Error("no lab analyst or no released sampling procedure");
    oneJob(ont, point); // a sampling point takes one round at a time, like any asset (review 2, M-1)
    const wo = create(ont, { id: nextId("WO-N"), type: "WorkOrder", assetId: point.id, title: `Raw-water grab sample for ${det.id}`, kind: "sampling", priority: "P2", state: "scheduled", requested: ctx.now(), assigneeId: who.id, source: det.id }, [["TARGETS", point.id], ["ASSIGNED_TO", who.id]]);
    const { ex, revert } = openExecution(ont, wo, who.id, proc, ctx.now());
    const st = proc.steps[0], area = ont.get(det.aoiId);
    const msg = ACTIONS.send_message.apply(ont, { channelId: `CHN-${who.id}`, text: `Sampling round ${wo.id}: satellite ${det.kind} suggested in the ${area ? area.name.toLowerCase() : det.aoiId} (${det.sceneId}, index not calibrated). Step 1/${proc.steps.length}: ${st.text}. Reply with the turbidity in NTU.` }, ctx);
    return { objects: [wo.id, ex.id, ...msg.objects], audience: [...new Set([...ex.audience, actorId(ctx)])], revert: () => { revert(); setProps(ont, wo.id, { state: "cancelled" }); cancelJobs(ont, wo.id); } };
  }, "supervisor"),
  review_detection: def("act", "human", ["detectionId", "verdict"], (ont, p, ctx) => {
    const d = ont.get(p.detectionId);
    if (!["confirmed", "rejected"].includes(p.verdict)) throw new Error("verdict must be confirmed or rejected");
    if (d.status !== "suggested") throw new Error(`${d.id} is already ${d.status}`);
    if (!(d.sampleIds || []).length) throw new Error(`${p.verdict === "confirmed" ? "confirm" : "reject"} a detection with a raw-water sample attached`);
    return { objects: [d.id], revert: setProps(ont, d.id, { status: p.verdict, reviewedBy: actorId(ctx), reviewedAt: ctx.now() }) };
  }, "operator"),
  send_message: def("notify", "act", ["channelId", "text"], (ont, p, ctx) => {
    const ch = ont.get(p.channelId);
    if (ch.groupName && ctx.actor.kind === "agent" && ctx.actor.id !== "Project Watch") throw new Error("only Project Watch posts to a group");
    if (p.inReplyTo && ont.list("Message", (m) => m.channelId === ch.id && m.direction === "out" && m.inReplyTo === p.inReplyTo).length) throw new Error(`one reply per message: ${p.inReplyTo} already has one`);
    const m = create(ont, { id: nextId("MSG"), type: "Message", channelId: ch.id, direction: "out", from: "WORKS", sentBy: ctx.actor.id, at: ctx.now(), text: String(p.text), media: [], awaiting: p.awaiting || null, inReplyTo: p.inReplyTo || null, audience: ch.audience || null }, [["IN", ch.id]]);
    return { objects: [m.id] };
  }),
  // Paperwork: an agent submits on someone's behalf only when that person (or the project) has consented.
  submit_document: def("act", "act", ["documentId", "onBehalfOf"], (ont, p, ctx) => {
    const d = ont.get(p.documentId), who = ont.get(p.onBehalfOf);
    if (d.state !== "draft") throw new Error(`${d.id} is ${d.state}`);
    if (ctx.actor.kind === "agent" && !who.autoSubmit) throw new Error(`no consent to submit on their behalf: ${who.id} has not turned on agent submission`);
    const owner = d.data && d.data.onBehalfOf;
    if (owner && owner !== who.id) throw new Error(`${d.id} belongs to ${owner}`);
    if (ctx.actor.kind !== "agent" && actorId(ctx) !== who.id && who.ownerId !== actorId(ctx)) throw new Error("a person submits their own paperwork");
    return { objects: [d.id], revert: setProps(ont, d.id, { state: "submitted", submittedBy: ctx.actor.id, submittedFor: who.id, submittedAt: ctx.now() }) };
  }),
  release_asset_model: def("act", "human", ["assetId", "revision"], (ont, p, ctx) => ({ objects: [p.assetId], revert: setProps(ont, p.assetId, { modelRevision: p.revision }) }), "engineer"),
  // Drawing review (design §4.3 step 4): bulk-accept one sheet's EXTRACTED cells, or mark cells by key, optionally correcting the value.
  review_cells: def("act", "human", ["modelId"], (ont, p, ctx) => {
    const m = ont.get(p.modelId);
    if (!["draft", "in_review"].includes(m.status)) throw new Error(`${m.id} is ${m.status}, not a draft`);
    let hit;
    if (p.accept !== undefined) {
      if (p.accept !== "EXTRACTED" || !p.sheet) throw new Error('bulk accept takes accept: "EXTRACTED" and a sheet');
      hit = new Map(m.cells.filter((c) => c.grade === "EXTRACTED" && c.sheet === p.sheet).map((c) => [c.key, {}]));
    } else {
      if (!Array.isArray(p.marks) || !p.marks.length || p.marks.some((k) => !k || typeof k.key !== "string")) throw new Error("marks must be a non-empty list of {key, value?}");
      const unknown = p.marks.find((k) => !m.cells.some((c) => c.key === k.key));
      if (unknown) throw new Error(`no cell ${unknown.key} in ${m.id}`);
      hit = new Map(p.marks.map((k) => [k.key, k]));
    }
    if (!hit.size) throw new Error(`nothing to review: no cells match on ${p.sheet || "the marks"}`);
    const mark = { by: actorId(ctx), at: ctx.now() }, fix = (c) => "value" in hit.get(c.key);
    const cells = m.cells.map((c) => (!hit.has(c.key) ? c : { ...c, ...(fix(c) ? { value: hit.get(c.key).value, reasoning: `${c.reasoning} — corrected by ${mark.by} from ${JSON.stringify(c.value)}` } : {}), reviewed: mark }));
    const items = m.items.map((it) => { const fixed = cells.filter((c) => c.key.startsWith(`${it.tag}|`) && hit.has(c.key) && fix(c)); return fixed.length ? { ...it, fields: { ...it.fields, ...Object.fromEntries(fixed.map((c) => [c.field, c.value])) } } : it; });
    const rid = `RV-${m.reviews.length + 1}-${mark.by}-${mark.at}`, reviews = [...m.reviews, { ...mark, id: rid, cells: hit.size }];
    ont.upsert({ id: m.id, type: "PlantModel", cells, items, reviews, status: "in_review", packageHash: packageHash({ ...m, cells, items }) });
    // Undo only this review: cells still as it left them go back; later reviews by others stay. A released model is final.
    const before = new Map(m.cells.filter((c) => hit.has(c.key)).map((c) => [c.key, c])), wrote = new Map(cells.filter((c) => hit.has(c.key)).map((c) => [c.key, JSON.stringify(c)]));
    const revert = () => {
      const cur = ont.get(m.id);
      if (!["draft", "in_review"].includes(cur.status)) throw new Error(`${m.id} is ${cur.status}; its reviews can no longer be undone`);
      const back = new Set([...wrote].filter(([k, json]) => JSON.stringify(cur.cells.find((c) => c.key === k)) === json).map(([k]) => k));
      const cells2 = cur.cells.map((c) => (back.has(c.key) ? before.get(c.key) : c));
      const items2 = cur.items.map((it) => { const f = cells2.filter((c) => back.has(c.key) && c.key.startsWith(`${it.tag}|`)); return f.length ? { ...it, fields: { ...it.fields, ...Object.fromEntries(f.map((c) => [c.field, c.value])) } } : it; });
      const reviews2 = cur.reviews.filter((r) => r.id !== rid);
      ont.upsert({ id: m.id, type: "PlantModel", cells: cells2, items: items2, reviews: reviews2, status: reviews2.length ? cur.status : "draft", packageHash: packageHash({ ...cur, cells: cells2, items: items2 }) });
    };
    return { objects: [m.id], revert };
  }, "engineer"),
  // Four-eyes release of a plant model (design §4.3 step 5). Writes revision-scoped objects; never rewrites existing records.
  release_plant_model: def("act", "human", ["modelId", "hash"], (ont, p, ctx) => {
    const m = ont.get(p.modelId), by = actorId(ctx), at = ctx.now();
    if (!["draft", "in_review"].includes(m.status)) throw new Error(`${m.id} is ${m.status}, not a draft`);
    const last = m.reviews[m.reviews.length - 1];
    if (!last) throw new Error(`${m.id} has no review; someone other than the releaser must review it first`);
    if (last.by === by) throw new Error(`${by} is the last reviewer; release needs a second person (four eyes)`);
    const open = m.cells.filter((c) => c.grade !== "EXTRACTED" && !c.reviewed);
    if (open.length) throw new Error(`${open.length} INFERRED or AMBIGUOUS cells unreviewed: ${open.slice(0, 3).map((c) => c.key).join(", ")}`);
    if (p.hash !== packageHash(m)) throw new Error("stale hash: the model changed since the releaser read it");
    if (!ont.list("Competency", (c) => c.personId === by && c.competency === "c-model" && c.validTo >= at.slice(0, 10)).length) throw new Error("needs the c-model competence");
    const prev = currentPlantModel(ont);
    if (prev) ont.upsert({ id: prev.id, type: "PlantModel", status: "superseded", governs: { ...prev.governs, to: at } });
    ont.upsert({ id: m.id, type: "PlantModel", status: "released", governs: { from: at, to: null }, release: { by, at, hash: p.hash } });
    writePlant(ont, ont.get(m.id));
    // An accepted disagreement with an existing record goes to that record's owner as an Issue (spec §4.3 step 3), once.
    const issues = [];
    for (const c of m.cells.filter((x) => x.grade === "AMBIGUOUS" && x.reviewed)) {
      const cites = [...new Set(c.reasoning.match(/\b[A-Z]{2,4}-[\w-]+/g) || [])].map((id) => ont.get(id)).filter((o) => o && !o.modelId && !["Drawing", "PlantModel"].includes(o.type));
      const title = `Drawing disagrees with record: ${c.key}`;
      // a disagreement the reviewer corrected is resolved; only an accepted one goes to the record's owner
      if (!cites.length || c.reasoning.includes(" — corrected by ") || ont.list("Issue", (i) => i.title === title).length) continue;
      const rec = cites[0];
      const iss = create(ont, { id: nextId("ISS"), type: "Issue", title, state: "open", raisedBy: by, assetId: rec.assetId || null, partId: null, workOrderId: null, projectId: null, procedureId: null, step: null, recordIds: cites.map((o) => o.id), evidence: [m.id, c.key, c.reasoning], assigneeId: rec.ownerId || null, at }, [["ON", rec.assetId], ["ABOUT", rec.id]]);
      issues.push(iss.id);
    }
    return { objects: [m.id, ...issues] };
  }, "engineer"),
  // Boards (Industrial Canvas spec §6.2, §6.4, §6.9). A board decision is levelled like the board and keeps no content.
  // Every board action is human-only (plan phase 4, ruling 1): a proposal would keep its text; the agent's answer lands
  // as the asker's own server-made update_board.
  create_board: { ...def("act", "human", [], (ont, p, ctx) => {
    const by = actorId(ctx), at = ctx.now();
    const pre = p.originId ? prefill(ont.view({ id: by, clearance: ctx.actor.clearance }), ont, ctx.tel, p.originId) : { origin: null, title: null, cards: [] };
    if (p.title != null) boardTitle(p.title);
    // the level its origin and pre-filled cards need; params like cards or minClearance are never read
    const level = [pre.origin?.id, ...pre.cards.flatMap(refIds)].filter(Boolean).map((id) => neededLevel(ont, id)).reduce((a, c) => (rank(c) > rank(a) ? c : a), "technician");
    const b = create(ont, { id: nextId("BRD"), type: "Board", title: p.title ?? pre.title ?? "Untitled board", minClearance: level, status: "open", conclusion: null, origin: pre.origin, createdBy: by, at, updatedAt: at, version: 1, cardSeq: pre.cards.length, cards: pre.cards, arrows: [], archived: [] });
    syncAbout(ont, b.id);
    return { objects: [b.id], minClearance: b.minClearance };
  }), redact: boardRedact },
  update_board: { ...def("act", "human", ["boardId", "version", "op"], (ont, p, ctx) => {
    const was = ont.get(p.boardId)?.minClearance;
    const next = ont.upsert(applyOp(ont, ont.get(p.boardId), p.op, { actor: { id: actorId(ctx), clearance: ctx.actor.clearance }, at: ctx.now(), version: Number(p.version), serverMade: ctx.serverMade === true }));
    syncAbout(ont, next.id);
    // the board's decisions and proposals carry its level, so a raise hides its history from the old level too
    // and so do its comments and every notification about it or them
    if (next.minClearance !== was) {
      const about = new Set([next.id, ...ont.list("BoardComment", (c) => c.boardId === next.id).map((c) => c.id)]);
      for (const d of [...ont.list("Decision"), ...ont.list("Proposal")]) if (d.params?.boardId === next.id || about.has(d.params?.aboutId) || d.objects?.includes(next.id)) ont.upsert({ ...d, minClearance: next.minClearance });
      for (const o of [...ont.list("BoardComment", (c) => c.boardId === next.id), ...ont.list("Notification", (n) => about.has(n.aboutId))]) ont.upsert({ ...o, minClearance: next.minClearance });
      // stored answers that quote it rise with it, and are never lowered below what they already need
      const { quotes, hit } = boardQuotes(ont, named(about));
      for (const o of quotes) if (rank(o.minClearance) < rank(next.minClearance)) ont.upsert({ ...o, minClearance: next.minClearance });
      // a quote on a board below can't rise with it: it goes
      unquote(ont, ctx.now(), hit, { keep: next.minClearance });
    }
    // a note deleted for good takes every quote of it (§6.9): stored answers, and turns and docs on any board
    if (p.op?.op === "delete_card") {
      const { quotes, hit } = boardQuotes(ont, (id) => id === `${next.id}#${p.op.id}`);
      for (const o of quotes) ont.remove(o.id);
      unquote(ont, ctx.now(), hit);
    }
    return { objects: [next.id], minClearance: next.minClearance, ...(p.op?.op === "add_card" ? { cardId: `c${next.cardSeq}` } : p.op?.op === "add_arrow" ? { arrowId: `a${next.arrowSeq}` } : {}) };
  }), redact: boardRedact },
  close_board: { ...def("act", "human", ["boardId", "conclusion"], (ont, p, ctx) => {
    const b = ont.get(p.boardId), at = ctx.now();
    if (b.status !== "open") throw new Error(`${b.id} is closed; reopen it to edit`);
    if (typeof p.conclusion !== "string" || !p.conclusion.trim() || p.conclusion.length > 4000) throw new Error("a conclusion is 1 to 4000 characters");
    ont.upsert({ id: b.id, type: "Board", status: "archived", conclusion: { text: p.conclusion, by: actorId(ctx), at }, version: b.version + 1, updatedAt: at });
    return { objects: [b.id], minClearance: b.minClearance };
  }), redact: boardRedact },
  reopen_board: { ...def("act", "human", ["boardId"], (ont, p, ctx) => {
    const b = ont.get(p.boardId), at = ctx.now();
    if (b.status === "open") throw new Error(`${b.id} is already open`);
    ont.upsert({ id: b.id, type: "Board", status: "open", version: b.version + 1, updatedAt: at });
    return { objects: [b.id], minClearance: b.minClearance };
  }), redact: boardRedact },
  // Delete leaves no content anywhere (§6.9). The tombstone first tells permitted SSE clients; then the board goes.
  delete_board: { ...def("act", "human", ["boardId"], (ont, p, ctx) => {
    const b = ont.get(p.boardId);
    if (b.createdBy !== actorId(ctx) && !atLeast(ctx, "supervisor")) throw new Error("only the board's creator or a supervisor deletes a board");
    syncAbout(ont, b.id, []);
    ont.upsert({ id: b.id, type: "Board", title: "", cards: [], archived: [], arrows: [], origin: null, conclusion: null, status: "deleted", minClearance: b.minClearance, updatedAt: ctx.now() });
    // its comments and every notification about it or them go too
    const comments = ont.list("BoardComment", (c) => c.boardId === b.id).map((c) => c.id);
    dropNotes(ont, new Set([b.id, ...comments]));
    // and so does every stored answer or snapshot quoting it, and every turn or doc on another board (ruling 15)
    const { quotes, hit } = boardQuotes(ont, named(new Set([b.id, ...comments])));
    for (const o of quotes) ont.remove(o.id);
    unquote(ont, ctx.now(), hit);
    for (const id of comments) ont.remove(id);
    ont.remove(b.id);
    return { objects: [b.id], minClearance: b.minClearance };
  }), redact: boardRedact },
  // Comments (plan phase 3, rulings 3-12): at the board's level, and human-only, since a proposal would keep the text.
  comment_on_board: { ...def("act", "human", ["boardId", "text"], (ont, p, ctx) => {
    const b = ont.get(p.boardId), by = actorId(ctx), at = ctx.now();
    if (b.status !== "open") throw new Error(`${b.id} is closed; reopen it to edit`);
    if (typeof p.text !== "string" || !p.text.trim() || p.text.length > 2000) throw new Error("a comment is 1 to 2000 characters");
    if (p.cardId != null && !b.cards.some((c) => c.id === p.cardId)) throw new Error(`no card ${p.cardId}`);
    if (ont.list("BoardComment", (c) => c.boardId === b.id).length >= 1000) throw new Error("a board holds at most 1000 comments");
    if (p.mentions != null && !Array.isArray(p.mentions)) throw new Error("mentions is a list of people");
    if ((p.mentions || []).length > 10) throw new Error("at most 10 mentions");
    // ids, never names parsed from the text; every check runs before anything is written
    const mentions = [...new Set((p.mentions || []).map(String))].filter((id) => id !== by);
    for (const id of mentions) mayHear(ont, b, id);
    // a reply joins its root's thread, on the root's card (Phase D ruling 3)
    const parent = p.replyTo == null ? null : ont.get(String(p.replyTo));
    if (p.replyTo != null && (parent?.type !== "BoardComment" || parent.boardId !== b.id || !parent.text)) throw new Error(`no comment ${p.replyTo} on this board`);
    if (parent?.archived) throw new Error(`${parent.id} is archived; reply to a live comment`);
    const root = parent ? (parent.replyTo && ont.get(parent.replyTo)) || parent : null;
    const c = create(ont, { id: nextId("BCM"), type: "BoardComment", boardId: b.id, cardId: root ? root.cardId : p.cardId ?? null, replyTo: root ? root.id : null, authorId: by, text: p.text, mentions, at, minClearance: b.minClearance, archived: null }, [["ON", b.id]]);
    // the words ride along at the board's level, and go with the comment (Phase D ruling 1)
    const words = p.text.length > 200 ? `${p.text.slice(0, 200)}…` : p.text;
    const message = `${ont.get(by)?.name || by} mentioned you on the board "${b.title}": "${words}"`;
    const notes = mentions.map((id) => create(ont, { id: nextId("NTF"), type: "Notification", to: [id], audience: [id], minClearance: b.minClearance, message, aboutId: b.id, commentId: c.id, cardId: c.cardId, at }).id);
    return { objects: [c.id, ...notes], commentId: c.id, minClearance: b.minClearance };
  }), redact: commentRedact },
  archive_comment: { ...def("act", "human", ["boardId", "commentId"], (ont, p, ctx) => {
    const b = ont.get(p.boardId), c = commentOn(ont, p);
    if (b.status !== "open") throw new Error(`${b.id} is closed; reopen it to edit`);
    if (c.archived) throw new Error(`${c.id} is already archived`);
    ont.upsert({ id: c.id, type: "BoardComment", archived: { by: actorId(ctx), at: ctx.now() } });
    return { objects: [c.id], minClearance: b.minClearance };
  }), redact: commentRedact },
  // Leaves only who, when and which id (§6.9). The tombstone first tells permitted SSE clients; then the comment goes.
  delete_comment: { ...def("act", "human", ["boardId", "commentId"], (ont, p, ctx) => {
    const b = ont.get(p.boardId), c = commentOn(ont, p), mine = c.authorId === actorId(ctx);
    if (!mine && !atLeast(ctx, "supervisor")) throw new Error("only the comment's author or a supervisor deletes a comment");
    // deleting your own words stays open on a closed board (ruling 5)
    if (!mine && b.status !== "open") throw new Error(`${b.id} is closed; reopen it to edit`);
    ont.upsert({ id: c.id, type: "BoardComment", text: "", mentions: [] });
    // an @agent turn asked with these words goes from its chat, reply too (it answers them, and may echo them), as a
    // deleted chat card's turns do, and so does the doc that turn made; so does any turn or doc quoting it (ruling 29)
    const { quotes, hit } = boardQuotes(ont, named(new Set([c.id])));
    unquote(ont, ctx.now(), hit, { commentId: c.id });
    dropNotes(ont, new Set([c.id]));
    for (const o of quotes) ont.remove(o.id); // a stored answer quoting it would outlive it
    ont.remove(c.id);
    return { objects: [c.id], minClearance: b.minClearance };
  }), redact: commentRedact },
  // Phase H1: outside assistants over MCP (src/mcp-auth.mjs). "My outside assistants act as me": the persona is the person
  // acting now, so behind IAP mayActAs has already held for it, and there the outside identity is the signed-in email
  // itself; locally (header mode) any subject may be named. Only its hash is stored, and the decision keeps only the
  // binding's id, so no email lands in the ontology or the audit chain. One identity has one persona: a new binding
  // revokes the old. Seen by its own person and managers (audience); no KG tool reads it (kg/tools.mjs PRIVATE).
  bind_mcp_persona: { ...def("act", "human", [], (ont, p, ctx) => {
    const signed = ctx.actor.signedIn, who = signed ?? p.subject;
    if (typeof who !== "string" || !who.trim() || who.length > 320) throw new Error("subject is the outside identity to bind: an email, or the identity provider's sub");
    if (signed && p.subject != null && String(p.subject).trim().toLowerCase() !== signed.toLowerCase()) throw new Error("signed in, you bind your own email only");
    const h = subjectHash(who), me = actorId(ctx), at = ctx.now();
    const old = ont.list("McpBinding", (b) => b.subjectHash === h && b.state === "active");
    for (const b of old) ont.upsert({ id: b.id, type: "McpBinding", state: "revoked", revokedAt: at, revokedBy: me });
    const b = create(ont, { id: nextId("MCB"), type: "McpBinding", subjectHash: h, personId: me, by: me, at, state: "active", audience: [me] });
    return { objects: [b.id, ...old.map((x) => x.id)], bindingId: b.id };
  }), redact: (p, res) => ({ bindingId: res?.bindingId ?? null }) },
  // its own person, or a manager, cuts an outside identity off at once (the carve-out within a minute)
  revoke_mcp_binding: { ...def("act", "human", ["bindingId"], (ont, p, ctx) => {
    const b = typeof p.bindingId === "string" ? ont.get(p.bindingId) : null;
    if (b?.type !== "McpBinding" || (b.personId !== actorId(ctx) && !atLeast(ctx, "manager"))) throw new Error("bindingId not found");
    if (b.state !== "active") throw new Error(`${b.id} is already revoked`);
    ont.upsert({ id: b.id, type: "McpBinding", state: "revoked", revokedAt: ctx.now(), revokedBy: actorId(ctx) });
    return { objects: [b.id] };
  }), redact: (p) => ({ bindingId: typeof p.bindingId === "string" ? p.bindingId.slice(0, 40) : null }) },
  // Whether one outside client (its token's azp or client_id) may read chats and jobs, for tokens that also carry
  // wateros.private. A manager's call, never an agent's.
  set_mcp_client_policy: def("act", "human", ["clientId", "privateRecords"], (ont, p, ctx) => {
    if (typeof p.clientId !== "string" || !p.clientId || p.clientId.length > 512) throw new Error("clientId is the outside client's id (its token's azp or client_id)");
    if (typeof p.privateRecords !== "boolean") throw new Error("privateRecords is true or false");
    const id = policyId(p.clientId);
    ont.upsert({ id, type: "McpClientPolicy", clientId: p.clientId, privateRecords: p.privateRecords, by: actorId(ctx), at: ctx.now() });
    return { objects: [id] };
  }, "manager")
};

// media: the capture media store (src/media.mjs), so a deleted capture takes its bytes with it
export function createActionService({ ont, audit, clock = wallClock, tel = null, connectors = null, media = null }) {
  const now = clock;
  const reverts = new Map();
  const log = (entry) => audit && audit.append(entry);
  // A board refusal can name what the board must not show (a record above its level), so the chain keeps only which board;
  // the reason still goes back to the person who tried.
  const refuse = (action, actor, reason, params) => {
    const r = ACTIONS[action]?.redact, ids = r && params ? [params.boardId, params.originId].filter((x) => typeof x === "string") : [];
    // a refused create_board is levelled at its origin's level, when the origin exists (plan phase 4, ruling 16)
    const level = (r && typeof params?.boardId === "string" ? ont.get(params.boardId) : boardAbout(ont, params?.aboutId))?.minClearance
      ?? (action === "create_board" && typeof params?.originId === "string" ? neededLevel(ont, params.originId) : null) ?? null;
    log({ actor: actor && actor.id, actorKind: actor && actor.kind, signedIn: actor?.signedIn ?? null, action, outcome: "refused", reason: r ? "refused" : reason, ...(ids.length ? { objects: ids } : {}), ...(level ? { level } : {}) });
    return { status: "refused", reason };
  };

  // Every object a parameter names must exist, be of the right type, and be visible to the actor.
  function validate(action, params, actor) {
    const view = ont.view({ id: actor.onBehalfOf || actor.id, clearance: actor.clearance });
    for (const [key, types] of Object.entries(TARGET_TYPES)) {
      if (params[key] === undefined || params[key] === null) continue;
      if (key === "itemId" && /_dream_item$/.test(action)) continue; // a DreamReport item's id, checked inside it, not a stock item
      if (key === "partIds" && (!Array.isArray(params[key]) || !params[key].length)) return `${key} must be a non-empty list`;
      // every other id is one string: a list would be stored as is, skip zoneOf and land in every view (phase 5 review round 1)
      if (key !== "partIds" && typeof params[key] !== "string") return `${key} must be one id`;
      for (const id of [].concat(params[key])) {
        const o = typeof id === "string" ? view.get(id) : null;
        if (!o) return `${key} ${id} not found`;
        if (types && !types.includes(o.type)) return `${key} ${id} is a ${o.type}, not a ${types.join(" or ")}`;
      }
    }
    // a notify about a board needs its actor to see the board (ruling 8), on every path: act, propose or approve;
    // aboutId is one id, or a list would skip that rule and store an unlevelled notice (phase 5 review round 2)
    if (params.aboutId != null && typeof params.aboutId !== "string") return "aboutId must be one id";
    if (boardAbout(ont, params.aboutId) && !view.get(params.aboutId)) return `aboutId ${params.aboutId} not found`;
    return null;
  }
  // The ids a decision or proposal is about; aboutId too, since its words (a notice's message) name it (T1 fix round 1).
  const targetsOf = (params) => [...Object.keys(TARGET_TYPES).flatMap((k) => (params[k] == null ? [] : [].concat(params[k]))), ...(typeof params.aboutId === "string" ? [params.aboutId] : [])];
  // The strictest clearance among these objects (and from), or null.
  const strictest = (ids, from = null) => ids.map((id) => (typeof id === "string" ? ont.get(id)?.minClearance : null)).reduce((a, c) => (rank(c) > rank(a) ? c : a), from);
  // The strictest zone among the objects a decision or proposal is about, so it is pruned like its targets.
  function zoneFor(params) {
    let best = null;
    for (const id of targetsOf(params)) {
      const z = typeof id === "string" ? ont.zoneOf(id) : null;
      if (z && ont.get(z) && (!best || rank(ont.get(z).clearance) > rank(ont.get(best).clearance))) best = z;
    }
    return best;
  }

  // A decision or proposal about an audience-limited object (a private chat, a person's job) is limited the same way.
  function audienceFor(params) {
    if (Array.isArray(params.audience) && params.audience.length) return params.audience.map(String);
    for (const id of targetsOf(params)) {
      const o = typeof id === "string" ? ont.get(id) : null;
      if (o && o.audience) return o.audience;
    }
    return null;
  }

  function apply(action, params, actor, extra = {}) {
    const res = ACTIONS[action].apply(ont, params, { actor, now, connectors, tel, media, approvedBy: extra.approvedBy || null, serverMade: extra.serverMade === true });
    // a grant stands only on a standing reason, after every action and inside every undo (G2 review rounds 4-5). The undo
    // restores no grant itself: an undo that brings someone back runs the gate (regate); this drops what no reason holds,
    // the decision being undone counting as reversed. rev: the person reversing, passed on to the action's revert.
    reconcileGrants(ont);
    let decId = null;
    const revert = res.revert;
    if (revert) res.revert = (rev) => { const out = revert(rev); reconcileGrants(ont, decId); return out; };
    // a decision carries what it acted on and produced (a draft's body, a notice's words), so it is never levelled below
    // them; an action whose output is private to some people names that audience (fix wave 1, T1)
    // the person who approved it sees it too: a proposal's actor is the agent (T1 fix round 1)
    const dec = ont.upsert({ zoneId: zoneFor(params), audience: res.audience ? [...new Set([...res.audience, extra.approvedBy].filter(Boolean))] : audienceFor(params),
      minClearance: strictest([...targetsOf(params), ...res.objects], res.minClearance ?? null), id: nextId("DEC"), type: "Decision", action, params: ACTIONS[action].redact ? ACTIONS[action].redact(params, res) : res.params ?? params, actorId: actor.id, actorKind: actor.kind, onBehalfOf: actor.onBehalfOf || null, autonomy: extra.autonomy || null,
      approvedBy: extra.approvedBy || null, proposalId: extra.proposalId || null, runId: extra.runId || null,
      constraintsChecked: extra.constraintsChecked || null, evidenceAges: extra.evidenceAges || null,
      assetId: params.assetId || null, objects: res.objects, reversible: !!res.revert && !extra.final, reversed: false, at: now()
    });
    decId = dec.id;
    // each grant reason this action made names its decision
    for (const g of ont.list("Grant", (x) => (x.by || []).some((r) => r.dec === PENDING))) ont.upsert({ id: g.id, type: "Grant", by: g.by.map((r) => (r.dec === PENDING ? { ...r, dec: dec.id } : r)) });
    if (res.revert && !extra.final) reverts.set(dec.id, res.revert);
    for (const id of res.objects) if (ont.get(id)) ont.link(dec.id, "PRODUCED", id);
    log({ actor: actor.id, actorKind: actor.kind, signedIn: actor.signedIn ?? extra.signedIn ?? null, action, outcome: "done", ref: dec.id, objects: res.objects, approvedBy: extra.approvedBy || null });
    return { status: "done", decision: dec };
  }

  // serverMade: set only by the server's own assess route, never from a request; it reaches a person's act alone
  // preview: an agent run's would-be write, graded like a real one but never applied, proposed or shadowed (floor story §2)
  function invoke({ action, params = {}, actor, autonomy, runId, evidence, risk, alternatives, snapshot, releaseId, serverMade = false, preview = false }) {
    const a = ACTIONS[action], no = (reason) => refuse(action, actor, reason, params);
    if (!a) return no(`unknown action ${action}`);
    if (!actor || !actor.id) return no("no actor");
    const missing = a.required.filter((k) => params[k] === undefined || params[k] === null || params[k] === "");
    if (missing.length) return no(`missing params: ${missing.join(", ")}`);
    if (rank(actor.clearance) < rank(a.minClearance)) return no(`${action} needs ${a.minClearance} clearance`);
    if (actor.kind !== "person" && a.ceiling === "human") return no(`${action} is human-only`);
    const bad = validate(action, params, actor);
    if (bad) return no(bad);
    try {
      if (actor.kind === "person") {
        // IT's catalogue binds people too: filing and posting through a connector need a role it allows (agents design §7)
        const pl = catalogueLine(ont, action), pc = pl && catalogueAllows(ont, { kind: pl.kind, op: pl.op, role: (ont.get(actor.id) || {}).role });
        if (pc && !pc.ok) return no(pc.reason);
        return apply(action, params, actor, { serverMade });
      }
      if (a.ceiling === "human") return no(`${action} is human-only`);
      // the harness: evidence freshness and the inherited hard constraints (agents design §4.3, §4.4)
      // the decision statement's switches and mode bind every agent call, from a run or not (agents design §4.2, §4.6)
      const spec = specFor(ont, actor.id), tool = spec && spec.tools.find((t) => t.action === action);
      if (spec && ["paused", "retired"].includes(spec.state)) return no(`${actor.id} is ${spec.state}`);
      if (tool && !tool.enabled) return no("tool turned off");
      // IT's catalogue binds what a studio agent does through a connector, by its builder's role (agents design §7)
      const line = spec && spec.builderId ? catalogueLine(ont, action) : null;
      const cat = line && catalogueAllows(ont, { kind: line.kind, op: line.op, role: (ont.get(spec.builderId) || {}).role });
      if (cat && !cat.ok) return no(cat.reason);
      if (spec && spec.mode === "shadow" && !preview) {
        // a studio agent's shadow actions are its builder's and approver's to see, like its documents
        const shAud = spec.builderId ? [spec.builderId, spec.approver].filter((x) => typeof x === "string") : audienceFor(params);
        const sha = ont.upsert({ id: shadowId(), type: "ShadowAction", agent: actor.id, specVersion: spec.version, runId: runId || null, action, params, at: now(), status: "pending", minClearance: actor.clearance, audience: shAud });
        log({ actor: actor.id, actorKind: actor.kind, signedIn: actor.signedIn ?? null, action, outcome: "shadowed", ref: sha.id });
        return { status: "shadowed", shadow: sha };
      }
      if (cat && cat.locked) return no(`needs IT sign-off: ${line.kind} ${line.op}`);
      // the telemetry an alert names in its own evidence is cited too
      const cited = [...[].concat(evidence || []), ...[].concat(params.evidence || []).filter((x) => typeof x === "string" && x.startsWith("SEN-"))];
      const chk = checkWrite({ ont, tel, actor, action, params, evidence: cited, spec, now: now() });
      let eff = LEVELS[Math.min(lv(autonomy || "propose"), lv(a.ceiling), spec && spec.mode === "assisted" ? lv("propose") : Infinity)];
      // a breach is a write a constraint refused; a cap doing its job (a proposal instead of an act) is not one
      const hits = chk.hits;
      if (chk.refuse) return { ...no(chk.refuse), hits };
      if (chk.level && lv(eff) > lv(chk.level)) eff = chk.level;
      if (cat && lv(eff) > lv(cat.maxLevel)) eff = cat.maxLevel;
      const stamp = { constraintsChecked: chk.checked, evidenceAges: chk.ages };
      if (preview) {
        // a preview returns here whatever the level, so a draft- or notify-level action never falls through to apply
        if (lv(eff) < Math.min(lv(a.needs), lv("propose"))) return no(`autonomy ${eff} is below what ${action} needs`);
        // a preview lists its caps with its hits: the run shows which constraints shaped the would-be (the run counts no breach)
        log({ actor: actor.id, actorKind: actor.kind, action, outcome: "previewed", ref: runId || null, ...(hits.length || chk.caps.length ? { constraints: [...hits, ...chk.caps] } : {}) });
        return { status: "would", wouldBe: { params, level: lv(eff) >= lv(a.needs) ? eff : "propose", caps: chk.caps }, hits: [...hits, ...chk.caps] };
      }
      if (lv(eff) >= lv(a.needs)) return { ...apply(action, params, actor, { autonomy: eff, runId, ...stamp }), hits };
      if (lv(eff) >= lv("propose")) {
        const prp = ont.upsert({
          zoneId: zoneFor(params), audience: audienceFor(params), minClearance: strictest(targetsOf(params)), id: nextId("PRP"), type: "Proposal", action, params, actorId: actor.id, actorKind: actor.kind, runId: runId || null,
          assetId: params.assetId || (params.partIds && ont.get(params.partIds[0]) && ont.get(params.partIds[0]).assetId) || null,
          evidence: evidence || [], risk: risk || null, snapshot: snapshot || null, releaseId: releaseId ?? (runId && ont.get(runId)?.releaseId) ?? null, state: "open", created: now(), ...stamp, ...approvalTerms(spec, now()),
          card: { evidence: chk.ages, constraintsChecked: chk.checked, expectedEffect: expectedEffect(action), alternatives: Array.isArray(alternatives) ? alternatives : [] }
        });
        log({ actor: actor.id, actorKind: actor.kind, action, outcome: "proposed", ref: prp.id, ...(hits.length ? { constraints: hits } : {}) });
        return { status: "proposed", proposal: prp, hits };
      }
      return no(`autonomy ${eff} is below what ${action} needs`);
    } catch (e) {
      return no(e.message);
    }
  }

  // Who may answer a proposal at all, whatever the verdict; the UI asks the same (fix wave 2, U1). null: they may.
  function whyNotResolve(p, by) {
    if (!by || by.kind !== "person") return "only a person resolves a proposal";
    if (rank(by.clearance) < rank(ACTIONS[p.action].minClearance)) return "insufficient clearance";
    // a named approver answers; the backup only once the escalation time has passed (agents design §4.5)
    const backupNow = p.backup && by.id === p.backup && p.escalateAt && Date.parse(now()) >= Date.parse(p.escalateAt);
    if (typeof p.approver === "string") return by.id !== p.approver && !backupNow ? `waiting for ${p.approver}${p.backup ? ` (${p.backup} may answer from ${p.escalateAt})` : ""}` : null;
    // else the role the action is for, by the person's record, not by clearance alone
    const role = APPROVER_ROLES[p.action];
    return role && !answersFor(role, roleOf(ont, by.id)) ? `a ${role} approves ${p.action}` : null;
  }

  // a decision the steward's open suggestion now gets wrong closes it, for every holder (fix wave 2, U2)
  function closeBrokenSuggestions(agent) {
    if (!SETTINGS[agent]) return;
    const { cases } = casesFor(ont, agent), cur = releasedFor(ont, agent)?.params;
    for (const x of ont.list("Suggestion", (x) => x.signal === "agent-pattern" && x.state === "open" && String(x.key).startsWith(`${agent}|`))) {
      if (replayCases(cases, agent, { ...cur, ...x.proposal?.params?.params }).failed.length) ont.upsert({ id: x.id, type: "Suggestion", state: "dismissed", dismissedAt: now(), dismissReason: STALE_SUGGESTION });
    }
  }

  function resolve(proposalId, { verdict, params, reason, reasonCode, by }) {
    const p = ont.get(proposalId);
    if (!p || p.type !== "Proposal") return refuse("resolve", by, "proposal not found");
    if (p.state !== "open") return refuse("resolve", by, `proposal already ${p.state}`);
    if (!by || by.kind !== "person") return refuse("resolve", by, "only a person resolves a proposal");
    if (!["approve", "edit", "reject"].includes(verdict)) return refuse("resolve", by, "verdict must be approve, edit or reject");
    if (verdict !== "approve" && !reason) return refuse("resolve", by, "a reason is required to edit or reject");
    if (reasonCode != null && !REASON_CODES.includes(reasonCode)) return refuse("resolve", by, `reasonCode must be one of ${REASON_CODES.join(", ")}`);
    const no = whyNotResolve(p, by);
    if (no) return refuse("resolve", by, no);
    const fb = (v) => {
      const f = ont.upsert({ id: nextId("FBK"), type: "Feedback", targetId: proposalId, runId: p.runId, verdict: v, comment: reason || null, reasonCode: reasonCode || null, authorId: by.id, at: now() });
      ont.link(f.id, "ON", proposalId);
      // an override with a reason becomes an eval case for the agent, linked to its proposal and at its level, as it
      // copies the proposal's params (fix wave 2, U3)
      if (reason && v !== "approve" && p.actorKind === "agent") {
        const lev = ont.upsert({ id: nextId("LEV"), type: "LearnedEval", zoneId: p.zoneId ?? null, audience: p.audience ?? null, minClearance: p.minClearance ?? null, agent: p.actorId, case: { action: p.action, params: p.params }, expect: `not ${p.action}`, reason, reasonCode: reasonCode || null, snapshot: p.snapshot || null, releaseId: p.releaseId || null, from: proposalId, at: now() });
        ont.link(lev.id, "LEARNED_FROM", proposalId);
      }
    };
    if (verdict === "reject") {
      ont.upsert({ id: proposalId, type: "Proposal", state: "rejected", resolvedBy: by.id, resolvedAt: now() });
      fb("reject");
      closeBrokenSuggestions(p.actorId);
      log({ actor: by.id, actorKind: "person", signedIn: by?.signedIn ?? null, action: "resolve", outcome: "rejected", ref: proposalId, reason });
      return { status: "rejected" };
    }
    const finalParams = verdict === "edit" ? { ...p.params, ...params } : p.params;
    const bad = validate(p.action, finalParams, by);
    if (bad) return refuse("resolve", by, bad);
    let res;
    try {
      res = apply(p.action, finalParams, { kind: p.actorKind, id: p.actorId }, { approvedBy: by.id, proposalId, runId: p.runId, signedIn: by.signedIn });
    } catch (e) {
      return refuse("resolve", by, e.message);
    }
    ont.upsert({ id: proposalId, type: "Proposal", state: verdict === "edit" ? "edited" : "approved", resolvedBy: by.id, resolvedAt: now() });
    ont.link(proposalId, "RESOLVED_BY", res.decision.id);
    if (reason || verdict === "edit") fb(verdict);
    closeBrokenSuggestions(p.actorId);
    return res;
  }

  // Who may reverse a decision; the object page asks the same before it offers Reverse (fix wave 2, U1). null: they may.
  function whyNotReverse(d, by) {
    if (!d || d.type !== "Decision") return "decision not found";
    if (d.reversed) return "already reversed";
    if (!by || by.kind !== "person" || !ont.view(by).get(d.id)) return "decision not found";
    if (rank(by.clearance) < rank(ACTIONS[d.action].minClearance)) return `reversing ${d.action} needs ${ACTIONS[d.action].minClearance} clearance`;
    if ((d.onBehalfOf || d.actorId) !== by.id && rank(by.clearance) < rank("supervisor")) return "only the person who did it or a supervisor reverses it";
    return reverts.has(d.id) ? null : "not reversible";
  }

  function reverse(decisionId, by) {
    const no = whyNotReverse(ont.get(decisionId), by);
    if (no) return refuse("reverse", by, no);
    const f = reverts.get(decisionId);
    let kept = [];
    try { kept = (f(by) || {}).kept || []; } catch (e) { return refuse("reverse", by, e.message); }
    reverts.delete(decisionId);
    ont.upsert({ id: decisionId, type: "Decision", reversed: true, reversedBy: by && by.id, reversedAt: now(), ...(kept.length ? { kept } : {}) });
    log({ actor: by && by.id, actorKind: by && by.kind, signedIn: by?.signedIn ?? null, action: "reverse", outcome: "done", ref: decisionId, ...(kept.length ? { kept } : {}) });
    return { status: "done", kept };
  }

  return {
    invoke, resolve, reverse, whyNotResolve,
    canResolve: (p, by) => !whyNotResolve(p, by), canReverse: (d, by) => !whyNotReverse(d, by),
    // A system of record whose word is final (Odoo's Done, Phase G1b) runs the action's own handler as itself: no proposal,
    // decided and audited under its name, and not reversible. In-process only: no route reaches it.
    asSystem: (action, params, id) => {
      if (!SYSTEM_ACTIONS.includes(action) || !SYSTEMS[id]) throw new Error(`a system runs only ${SYSTEM_ACTIONS.join(", ")}, as ${Object.keys(SYSTEMS).join(", ")}`);
      return apply(action, params, { kind: "system", id, clearance: "manager" }, { final: true });
    },
    proposals: (state) => ont.list("Proposal", (p) => !state || p.state === state),
    decisions: () => ont.list("Decision")
  };
}

// ICM context packs (Phase H2) follow the procedure lifecycle: an engineer with c-author proposes the pack as the knowledge
// graph holds it now (a snapshot of its sources, rendered per viewer when served); a manager releases it, by hand, and the
// released one before it is superseded. The snapshot holds every zone, so the pack object is kept at engineer and above.
export { VERIFIERS };
// An agent's open steward suggestions close for every holder once one is adopted (the adopter's own is accepted) or a new
// version is released (their key names the old one); returns the undos, so reversing the action reopens them.
const closeAgentSuggestions = (ont, agent, ctx, why, adoptedId = null) => ont.list("Suggestion", (x) => x.signal === "agent-pattern" && x.state === "open" && String(x.key).startsWith(`${agent}|`))
  .map((x) => x.id === adoptedId && x.personId === ctx.actor.id ? setProps(ont, x.id, { state: "accepted", acceptedAt: ctx.now() }) : setProps(ont, x.id, { state: "dismissed", dismissedAt: ctx.now(), dismissReason: why }));
Object.assign(ACTIONS, {
  propose_context_pack: def("act", "human", ["reason"], (ont, p, ctx) => {
    const today = ctx.now().slice(0, 10);
    if (!ont.list("Competency", (c) => c.personId === ctx.actor.id && c.competency === "c-author" && c.validTo >= today).length) throw new Error("needs the c-author competence");
    const packs = ont.list("ContextPack"), version = Math.max(0, ...packs.map((x) => x.version)) + 1, cur = packs.find((x) => x.state === "released");
    const sources = packSources(ont), ref = ont.view(REF_VIEWER), files = renderPack(sources, (id) => !!ref.get(id));
    const pk = create(ont, { id: `CTX-v${version}`, type: "ContextPack", version, hash: packHash(files), state: "draft", minClearance: "engineer", sources, basedOn: cur?.id ?? null, proposedBy: ctx.actor.id, releasedBy: null, reason: String(p.reason).slice(0, 500), created: ctx.now() }, [["REVISES", cur?.id]]);
    const message = `${roleLabel(ont.get(ctx.actor.id)?.role)} proposed context pack v${version}: ${stopped(p.reason)}. Release it in Agents, Connect an assistant.`;
    const notes = ont.list("Person", (x) => x.role === "works_manager").map((x) => create(ont, { id: nextId("NTF"), type: "Notification", to: [x.id], audience: [x.id], minClearance: null, message, aboutId: pk.id, at: ctx.now() }).id);
    return { objects: [pk.id, ...notes], revert: () => { setProps(ont, pk.id, { state: "withdrawn" }); for (const n of notes) if (ont.get(n)) ont.remove(n); } };
  }, "engineer"),
  release_context_pack: def("act", "human", ["packId", "hash"], (ont, p, ctx) => {
    const next = typeof p.packId === "string" ? ont.get(p.packId) : null;
    if (next?.type !== "ContextPack") throw new Error(`packId ${String(p.packId).slice(0, 40)} not found`);
    if (next.state !== "draft") throw new Error(`${next.id} is ${next.state}, not a draft`);
    const prev = ont.list("ContextPack", (x) => x.state === "released")[0];
    // no rollback by an old draft; and what is released is exactly what the releaser was shown, by its hash, which the
    // released pack keeps, so a freshly released pack is not behind
    if (prev && next.version < prev.version) throw new Error(`v${next.version} is older than the released v${prev.version}; propose a new version instead`);
    const hash = draftHash(ont, next);
    if (p.hash !== hash) throw new Error(`${next.id} changed since you read it; reload it before releasing`);
    const undo = [setProps(ont, next.id, { hash, state: "released", releasedBy: ctx.actor.id, releasedAt: ctx.now() })];
    if (prev) undo.push(setProps(ont, prev.id, { state: "superseded" }));
    return { objects: [next.id, ...(prev ? [prev.id] : [])], revert: () => undo.forEach((f) => f()) };
  }, "manager"),
  // Agent releases (adaptive fleet): an engineer with c-author proposes new settings for an agent, replayed first against
  // every resolved proposal the agent has; a manager releases the draft by hand. Rollback is a new version with the old values.
  propose_agent_release: def("act", "human", ["agent", "params", "reason"], (ont, p, ctx) => {
    const today = ctx.now().slice(0, 10), agent = p.agent, reg = SETTINGS[agent];
    if (!ont.list("Competency", (c) => c.personId === ctx.actor.id && c.competency === "c-author" && c.validTo >= today).length) throw new Error("needs the c-author competence");
    if (!reg) throw new Error(`${String(agent).slice(0, 40)} has no adjustable settings`);
    if (!p.params || typeof p.params !== "object" || Array.isArray(p.params)) throw new Error("params must be an object of setting values");
    for (const [k, v] of Object.entries(p.params)) {
      const s = reg[k];
      if (!s) throw new Error(`unknown setting ${k.slice(0, 40)} for ${agent}; its settings are ${Object.keys(reg).join(", ")}`);
      if (typeof v !== "number" || !Number.isFinite(v) || v < s.min || v > s.max) throw new Error(`${k} must be a number between ${s.min} and ${s.max} (${s.unit})`);
    }
    if (typeof p.skill === "string" && p.skill.length > 3500) throw new Error(`skill is ${p.skill.length} characters; the limit is 3500`);
    const all = ont.list("AgentRelease", (r) => r.agent === agent), cur = releasedFor(ont, agent);
    if (all.some((r) => r.state === "draft")) throw new Error(`${agent} already has an open draft; release or withdraw it first`);
    const base = cur?.params ?? Object.fromEntries(Object.entries(reg).map(([k, s]) => [k, s.default])), params = { ...base, ...p.params }, was = cur?.skill ?? V1_SKILL[agent];
    // an engineer's own text may name a person, and it reaches the pack and outside assistants; without one, the backwash line
    // is rebuilt from the new setting so the skill never says another number than the agent runs
    const skill = typeof p.skill === "string" ? unnamer(ont)(p.skill) : skillFor(agent, was, params);
    if (same(params, base) && (typeof p.skill !== "string" || skill === was)) throw new Error("no change from the released version");
    const { cases, unreplayable } = casesFor(ont, agent), rep = replayCases(cases, agent, params);
    if (rep.failed.length && !p.overrideReason) {
      // a steward suggestion accepted after later decisions broke it: say so, and name the setting that passes them all now
      const fresh = p.fromSuggestion ? searchSettings(cases, agent, base) : null, said = fresh && Object.entries(fresh.params).map(([k, v]) => `${reg[k].label} ${v}`).join(", ");
      if (p.fromSuggestion) throw new Error(`the Agent Steward's suggestion no longer passes: it fails ${rep.failed.length} of ${rep.total} past decisions (${failedIds(rep.failed)}). ${fresh ? `A fresh draft that passes all ${rep.total}: ${said}.` : "No setting passes every past decision now; this needs a person."} Propose that, or give an overrideReason`);
      throw new Error(`these settings fail ${rep.failed.length} of ${rep.total} past decisions (${failedIds(rep.failed)}); fix them or give an overrideReason`);
    }
    const version = Math.max(0, ...all.map((r) => r.version)) + 1;
    const d = create(ont, { id: `AGR-${agent.toLowerCase().replace(/\W+/g, "-")}-v${version}`, type: "AgentRelease", agent, version, state: "draft", skill, params, basedOn: cur?.id ?? null, proposedBy: ctx.actor.id, proposedRole: ont.get(ctx.actor.id)?.role ?? null,
      releasedBy: null, reason: String(p.reason).slice(0, 500), ...(p.overrideReason ? { overrideReason: String(p.overrideReason).slice(0, 500) } : {}), ...(p.fromSuggestion ? { fromSuggestion: String(p.fromSuggestion).slice(0, 80) } : {}),
      evidence: cases.map((c) => c.id), tests: { passed: rep.passed, total: rep.total, unreplayable, seeded: cases.filter((c) => ont.get(c.id)?.seeded).length }, hash: releaseHash({ agent, version, skill, params }), minClearance: "engineer", created: ctx.now() }, [["REVISES", cur?.id]]);
    const message = `${roleLabel(ont.get(ctx.actor.id)?.role)} proposed ${agent} v${version}: ${stopped(p.reason)}. Release it in Work, Approvals.`;
    const notes = ont.list("Person", (x) => x.role === "works_manager").map((x) => create(ont, { id: nextId("NTF"), type: "Notification", to: [x.id], audience: [x.id], minClearance: null, message, aboutId: d.id, at: ctx.now() }).id);
    const reopen = p.fromSuggestion ? closeAgentSuggestions(ont, agent, ctx, "adopted by a colleague", String(p.fromSuggestion)) : [];
    return { objects: [d.id, ...notes], revert: () => { if (ont.get(d.id).state !== "draft") throw new Error(`${d.id} is ${ont.get(d.id).state}; propose a new version to change it`); setProps(ont, d.id, { state: "withdrawn" }); for (const n of notes) if (ont.get(n)) ont.remove(n); reopen.forEach((f) => f()); } };
  }, "engineer"),
  release_agent_release: def("act", "human", ["releaseId", "hash"], (ont, p, ctx) => {
    const next = typeof p.releaseId === "string" ? ont.get(p.releaseId) : null;
    if (next?.type !== "AgentRelease") throw new Error(`releaseId ${String(p.releaseId).slice(0, 40)} not found`);
    if (next.state !== "draft") throw new Error(`${next.id} is ${next.state}, not a draft`);
    if (next.proposedBy === ctx.actor.id) throw new Error(`${ctx.actor.id} proposed ${next.id}; release needs a second person (four eyes)`);
    const prev = releasedFor(ont, next.agent);
    if (prev && next.version < prev.version) throw new Error(`v${next.version} is older than the released v${prev.version}; propose a new version instead`);
    if (p.hash !== releaseHash(next)) throw new Error(`${next.id} changed since you read it; reload it before releasing`);
    const undo = [setProps(ont, next.id, { state: "released", releasedBy: ctx.actor.id, releasedAt: ctx.now() })];
    if (prev) undo.push(setProps(ont, prev.id, { state: "superseded" }));
    undo.push(...closeAgentSuggestions(ont, next.agent, ctx, "a new version was released"));
    return { objects: [next.id, ...(prev ? [prev.id] : [])], revert: () => {
      // undoing an older release once a newer one stands would leave two versions released
      if (releasedFor(ont, next.agent)?.id !== next.id) throw new Error("a newer version is released; propose a new version to change it");
      undo.forEach((f) => f());
    } };
  }, "manager")
});
