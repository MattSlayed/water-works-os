// The action engine (PRD §6.3, AD-02): every action, a person's or an agent's, through one permission check, the autonomy
// dial (BR-04, BR-05, FR-AGT-004) and the hash-chained audit; it writes Decisions, Proposals and Feedback (FR-GOV-002).
import { rank } from "./ontology.mjs";
import { ACTIONS, LEVELS, HOOKS, catalogueAllows, catalogueLine } from "./registry.mjs";
import { specFor, checkWrite, approvalTerms, expectedEffect, shadowId, answersFor } from "./harness.mjs";
import { roleOf, neededLevel } from "./roles.mjs";
// the base layer's write helpers: one id counter for every action, core, pack or legacy (platform design §6.3a)
import { nextId, SYSTEMS, SYSTEM_ACTIONS, PENDING, reconcileGrants, boardAbout } from "./base-ops/write.mjs";
const lv = (l) => LEVELS.indexOf(l);

// Why a person overrode a proposal; a fixed list so the replay later can group them.
export const REASON_CODES = ["already-requested", "not-needed-yet", "sensor-wrong", "other"];

const wallClock = () => new Date().toISOString();

// Parameters that name an object: the type it must be. Every named object must also be visible to the actor.
const TARGET_TYPES = { sceneId: ["Scene"], aoiId: ["Region"], detectionId: ["GeoDetection"], chemicalId: ["Chemical"], modelId: ["PlantModel"], channelId: ["Channel"], messageId: ["Message"], documentId: ["Draft"], onBehalfOf: ["Person", "Project"], procedureId: ["Procedure"], executionId: ["Execution"], issueId: ["Issue"], noteId: ["KnowledgeNote"], personId: ["Person"], projectId: ["Project"], workOrderId: ["WorkOrder"], assetId: ["Asset"], partIds: ["Part"], partId: ["Part"], alertId: ["Alert"], permitId: ["Permit"], isolationPointId: ["IsolationPoint"], assigneeId: ["Person"], holderId: ["Person"], intakeId: ["DocumentIntake"], suggestionId: ["Suggestion"], itemId: ["Part", "Chemical"], targetId: null, boardId: ["Board"], originId: null, commentId: ["BoardComment"], reportId: ["DreamReport"], intoId: ["KnowledgeNote"] };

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
    const d = ACTIONS[p.action];
    return d.approverRole && !answersFor(d, roleOf(ont, by.id)) ? `a ${d.approverRole} approves ${p.action}` : null;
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
      // the audit row goes first, so a hook that throws never leaves a rejection with no record of who made it
      log({ actor: by.id, actorKind: "person", signedIn: by?.signedIn ?? null, action: "resolve", outcome: "rejected", ref: proposalId, reason });
      HOOKS.afterResolve?.({ ont, agent: p.actorId, now: now() });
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
    HOOKS.afterResolve?.({ ont, agent: p.actorId, now: now() });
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
