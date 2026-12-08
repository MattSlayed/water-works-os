// The base layer's write helpers (platform design §6.3a): the one id counter, relative reverts, and what alerts, work
// orders, permits and the competence gate share. Every action, core, pack or legacy, takes its ids from this one seq.
import { rank } from "../ontology.mjs";
import { neededLevel } from "../roles.mjs";
import { qualifies, grantable } from "./functions.mjs";
import { SYSTEMS } from "../registry.mjs";

export let seq = 0;
export const nextId = (p) => `${p}-${String(++seq).padStart(5, "0")}`;
// A restored state carries the counter, so a new id never lands on a saved object (src/state.mjs).
export const actionIds = { get: () => seq, reserve: (n) => { seq = Math.max(seq, n); } };
// The revert is relative (agents design §4.6): it restores only the fields that still hold what the patch wrote, so a
// later edit by someone else is kept; it returns { kept: [fields] }.
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const setProps = (ont, id, patch) => {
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
// a new id never lands on an object already there (an id a system of record holds from an earlier boot, A2 review 2): refuse, never merge
export const create = (ont, obj, linksTo = []) => {
  if (ont.get(obj.id)) throw new Error(`${obj.id} already exists`);
  const o = ont.upsert(obj);
  for (const [rel, to] of linksTo) if (to && ont.get(to)) ont.link(o.id, rel, to);
  return o;
};
export const PATCHABLE = ["title", "priority", "state", "planned", "hours", "closed"];
export const PERMIT_KINDS = ["general", "electrical", "chemical", "confined_space"]; // the CMMS's permit kinds
// The person an action is done by or for: an agent acts for the person who launched it.
export const actorId = (ctx) => ctx.actor.onBehalfOf || ctx.actor.id;
// The board a notification is about: the board itself, or a comment's board (ruling 8), else null.
export const boardAbout = (ont, id) => { const o = typeof id === "string" ? ont.get(id) : null; return o?.type === "Board" ? o : o?.type === "BoardComment" ? ont.get(o.boardId) : null; };
// Only people at or above the board's level may be told about it (spec §6.4).
export const mayHear = (ont, board, id) => {
  const who = ont.get(id);
  if (who?.type !== "Person") throw new Error(`${id} is not a person`);
  if (rank(who.clearance) < rank(board.minClearance)) throw new Error(`${who.name} can't see this board; it is ${board.minClearance}`);
};
// The person holds the job's competence (Phase G2): schedule_work, start_execution and an abandon's undo, as the Scheduler
// asks, plus the zone's hazard competence, and their own view holds the work order (G2 review round 2). The refusal names
// the competence or the work order, never the person.
// Assignment grants sight (product owner ruling, G2 review round 3): a person who can't see the work order only because
// of its zone may still be given it, by a human at supervisor clearance or above (the actor, or the approver of an
// agent's proposal), or by the reverser of an undo that brings them back (review round 5). A person already holding a
// grant on it (a supervisor assigned them) needs no new human to start their own job. Returns whether the person needs a
// grant (they don't see the work order by right); the caller adds its reason.
export const byRight = (ont, wo, pid) => { const x = ont.get(pid); return x?.type === "Person" && !!ont.view({ id: x.id, clearance: x.clearance }, { grants: false }).get(wo.id); };
// selfStart: the person starting their own job; only then does a grant they already hold stand in for a supervisor. A
// grant-holder never authorises sight for an assignment, theirs or anyone's (G2 review round 6).
export const competent = (ont, wo, personId, ctx, who, { selfStart = false } = {}) => {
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
export const PENDING = "PENDING";
export const addReason = (ont, wo, pid, reason, ctx, extra = []) => {
  const id = `GRT-${wo.id}-${pid}`, cur = ont.get(id);
  const human = ctx.reverser ? ctx.reverser.id : ctx.actor.kind === "person" ? actorId(ctx) : ctx.approvedBy ?? null;
  const objects = [...new Set([...(cur?.objects || [wo.id, wo.assetId, ont.get(wo.assetId)?.zoneId].filter((x) => x && ont.get(x))), ...extra])];
  ont.upsert({ ...(cur || { id, type: "Grant", kind: "job", to: pid, wo: wo.id, audience: [pid], minClearance: null, at: ctx.now() }), objects,
    by: [...(cur?.by || []), { kind: reason.kind, ...(reason.ex ? { ex: reason.ex } : {}), dec: ctx.reverser ? null : PENDING, by: human, at: ctx.now() }] });
  return id;
};
// Keep each job grant's standing reasons, and drop a grant with none or on an ended work order. Run after every action and
// inside every undo (apply wraps both; reversing: the decision being undone), and after a system of record syncs. Never adds a grant.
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
export const regate = (ont, wo, needs, ctx, by) => {
  if (!by) return () => {}; // no reverser named: nothing is granted (the safe direction)
  const rc ={ ...ctx, actor: by, approvedBy: null, reverser: by };
  const ok = needs.filter((n, i) => n.pid && !byRight(ont, wo, n.pid) && needs.findIndex((m) => m.pid === n.pid && m.kind === n.kind && m.ex === n.ex) === i && competent(ont, wo, n.pid, rc, n.kind === "assign" ? "the assignee" : "the person"));
  return () => ok.forEach((n) => addReason(ont, ont.get(wo.id), n.pid, n, rc));
};
// a notice to one person about a work order they see (by right or a grant), at no level above their own: the audience limits it
export const noticeLevel = (ont, woId, person) => (rank(neededLevel(ont, woId)) > rank(person.clearance) ? person.clearance : neededLevel(ont, woId));
// An isolation no longer waits: it leaves the "waits for verification" notices of its permit, and one left waiting on
// nothing goes. Returns the undo.
export const unwait = (ont, ptId, isoId) => {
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
export const supervisorsFor = (ont, ctx, ...ids) => {
  const sees = (x) => { const v = ont.view({ id: x.id, clearance: x.clearance }); return ids.every((id) => v.get(id)); }, own = ont.get(ont.get(actorId(ctx))?.supervisorId ?? "");
  return own?.role === "shift_supervisor" && sees(own) ? [own] : ont.list("Person", (x) => x.role === "shift_supervisor" && sees(x));
};
// the actions a system of record (registry SYSTEMS, Phase G1b) may run as itself
export const SYSTEM_ACTIONS = ["update_work_order", "close_permit"];
// A work order closed (or cancelled) while an open permit on its asset still has isolations applied: an Alert on the work order, and its
// shift supervisors who can see both are told to hand the permit back (Phase F re-run). Nothing is blocked. Returns the undo.
// Only a permit that is this work order's (or no work order's), and never while another work order's job runs on the asset
// under it (Phase G1b review 2, I-C).
export const LEFT_OPEN = /still open: hand back the permit/;
// The open-permit alerts on a work order (or naming a permit) that no longer apply: resolved, not removed (G1b review 3).
export const resolveLeftOpen = (ont, pred, ctx) => {
  const undo = ont.list("Alert", (x) => x.state === "active" && LEFT_OPEN.test(x.title) && pred(x)).map((a) => [a, setProps(ont, a.id, { state: "resolved", resolvedAt: ctx.now() })]);
  // the undo raises an alert again only while its work order is still ended (one reopened since needs none: G1b review 4)
  return () => undo.forEach(([a, f]) => { if (ont.get(a.targetId)?.type !== "WorkOrder" || ["closed", "cancelled"].includes(ont.get(a.targetId).state)) f(); });
};
// A system of record closing a permit (G1b review 3): whoever works under it and its holder are told, and with
// isolations still applied an alert goes on the permit and its shift supervisors are told. The job is not cancelled:
// its intrusive steps lock, the safe direction.
export const permitClosedBySystem = (ont, pt, ctx) => {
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
export const permitLeftOpen = (ont, woId, ctx) => {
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
// One job runs on an asset at a time (Phase B ruling 13); a job left running on a closed or cancelled work order holds nothing (review 2, I-1).
export const woOver = (src, e) => ["closed", "cancelled"].includes(src.get(e.workOrderId)?.state);
export function oneJob(ont, asset) {
  const live = (e) => e.assetId === asset.id && e.state === "running" && !woOver(ont, e);
  if (ont.list("Execution", live).length) throw new Error(`${asset.positionTag || asset.id} already has a running job; one job runs on an asset at a time`);
}
// Cancelling or closing a work order cancels its running job, steps left as they are; returns the undo, which is refused
// while another job holds the asset (review 3, I-1).
export function cancelJobs(ont, woId) {
  const exs = ont.list("Execution", (e) => e.workOrderId === woId && e.state === "running");
  const undo = exs.map((e) => setProps(ont, e.id, { state: "cancelled" }));
  return () => { exs.forEach((e) => oneJob(ont, ont.get(e.assetId) || { id: e.assetId })); undo.forEach((f) => f()); };
}
// A job follows the procedure version released when it starts; shared by start_execution and the sampling round.
export function openExecution(ont, wo, personId, proc, at) {
  // performance data: the person, their own supervisor and the plant's engineers (the manager sees everything); never
  // NOVATEK's forward-deployed engineer: individual usage is visible to adapters only with consent
  const audience = [...new Set([personId, ont.get(personId).supervisorId, ...ont.list("Person", (x) => x.clearance === "engineer" && x.orgId !== "ORG-NOVATEK").map((x) => x.id)].filter(Boolean))];
  const ex = create(ont, { id: nextId("EXE"), type: "Execution", workOrderId: wo.id, assetId: wo.assetId, personId, procedureId: proc.id, procedureVersion: proc.version, startedAt: at, finishedAt: null, state: "running", audience,
    steps: proc.steps.map((s) => ({ step: s.step, state: "todo", at: null, minutes: null, value: null, readingId: null, note: null })) }, [["FOR", wo.id], ["FOLLOWS", proc.id], ["BY", personId]]);
  const undoWo = setProps(ont, wo.id, { state: "in_progress" });
  return { ex, revert: () => { const st = ont.get(ex.id).state; if (st !== "running") throw new Error(`${ex.id} is ${st}`); setProps(ont, ex.id, { state: "cancelled" }); undoWo(); } };
}
