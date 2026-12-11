// The base operations (platform design §6.3a): alerts, notices, work orders, permits and isolations, parts, requisitions
// and drafts. Every sellable module relies on these, so they come with the core and any one module works alone.
import { def, VERIFIERS, SYSTEMS, SITE } from "../registry.mjs";
import { rank } from "../ontology.mjs";
import { neededLevel } from "../roles.mjs";
import { pointIso, verifiedIso, sourceOrSilence } from "./functions.mjs";
import { PRIVATE } from "../kg/privacy.mjs";
import { taughtStale } from "../procedures.mjs";
import { nextId, create, setProps, actorId, cancelJobs, PATCHABLE, PERMIT_KINDS, noticeLevel, unwait, supervisorsFor, resolveLeftOpen, permitClosedBySystem, permitLeftOpen, competent, addReason, reconcileGrants, regate, boardAbout, mayHear } from "./write.mjs";

export const BASE_ACTIONS = {
  create_work_order: def("act", "act", ["assetId", "title"], (ont, p, ctx) => {
    const wo = create(ont, { id: nextId("WO-N"), type: "WorkOrder", assetId: p.assetId, title: p.title, kind: p.kind || "CM", priority: p.priority || "P3", state: "requested", requested: ctx.now(), source: p.source || null }, [["TARGETS", p.assetId]]);
    return { objects: [wo.id], revert: () => { setProps(ont, wo.id, { state: "cancelled" }); cancelJobs(ont, wo.id); } };
  }),
  update_work_order: { ...def("act", "propose", ["workOrderId", "patch"], (ont, p, ctx) => {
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
    // a system's end marks the work order as its; the same system's reopen clears the mark (a system of record is followed both ways)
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
  }), effect: "Changes the work order fields shown." },
  draft_document: def("draft", "act", ["kind", "title", "body"], (ont, p, ctx) => {
    // an agent's draft sits at its own level, or at one it names: never above its own, nor below what it is about (review 1, I2)
    const own = ctx.actor.kind === "agent" ? ctx.actor.clearance : null, level = own && p.minClearance != null ? p.minClearance : own;
    // a level it names needs something it is about that resolves (review 2)
    if (level !== own && (rank(level) < 0 || rank(level) > rank(own) || !p.aboutId || [p.aboutId, p.assetId].some((id) => id && (!ont.get(id) || rank(level) < rank(neededLevel(ont, id)))))) throw new Error("a draft's level lies between what it is about and the agent's own");
    // supersede: the open drafts of its kind about the same object, that the actor sees, are withdrawn, so a re-run leaves
    // one draft, and come back with the undo (fix wave 1, T1)
    const old = p.supersede === true && p.aboutId ? ont.view({ id: actorId(ctx), clearance: ctx.actor.clearance }).list("Draft", (x) => x.kind === p.kind && x.aboutId === p.aboutId && x.state === "draft") : [];
    // source or silence: a permit draft keeps only the lines whose every cite opens for the drafter; the rest are kept apart, unread
    let body = p.body, data = p.data || null;
    const k = String(p.kind).trim().toLowerCase(), permit = k === "permit" || /\b(ptw|permit)\b|permit[-_ ]?to[-_ ]?work/.test(k) || PERMIT_KINDS.includes(k); // every permit-like kind meets the gate
    if (permit) {
      const seen = ont.view({ id: actorId(ctx), clearance: ctx.actor.clearance });
      // a source opens when its record is visible, is no person, chat or message, and its #fragment (a chunk, a procedure step, a board card) exists
      const opens = (c) => {
        const [id, part] = c.split(/[@#]/), o = seen.get(id);
        if (!o || (o.type === "Procedure" && (!["released", "verified"].includes(o.state) || (o.state === "verified" && o.source === "teach-it-once" && taughtStale(o, seen.list("Procedure"))))) || PRIVATE.has(o.type) || o.type === "Message" || o.type === "Channel" || o.status === "deleted") return false;
        if (part === undefined) return true;
        if (seen.get(c)) return true;
        const want = part.toLowerCase();
        return o.type === "Procedure" ? (o.steps || []).some((s) => s.id === part)
          : o.type === "Board" ? (want === "conclusion" ? !!o.conclusion?.text : [...(o.cards || []), ...(o.archived || []).map((a) => a.item)].some((k) => String(k.id).toLowerCase() === want)) : false;
      };
      const r = sourceOrSilence(body, opens);
      if (!r.written) throw new Error("not written: no line of the permit draft cites a source you can open");
      body = r.body; data = { ...data, notWritten: r.notWritten };
    }
    const d = create(ont, { id: nextId("DRF"), type: "Draft", minClearance: level, audience: Array.isArray(p.audience) ? p.audience.map(String) : null, kind: permit ? "permit" : p.kind, title: p.title, body, data, aboutId: p.aboutId || null, assetId: p.assetId || null, ...(old.length ? { supersedes: old.map((x) => x.id) } : {}), created: ctx.now(), state: "draft" }, [["ABOUT", p.aboutId]]);
    const undoOld = old.map((x) => setProps(ont, x.id, { state: "withdrawn", supersededBy: d.id }));
    return { objects: [d.id], revert: () => { setProps(ont, d.id, { state: "withdrawn" }); undoOld.forEach((f) => f()); } };
  }),
  reserve_parts: { ...def("act", "act", ["partIds"], (ont, p, ctx) => {
    // check every part before changing any, so a refusal leaves stock untouched; reverts are relative
    for (const id of p.partIds) if ((ont.get(id).stock || 0) < 1) throw new Error(`no stock for ${id}`);
    for (const id of p.partIds) { const part = ont.get(id); ont.upsert({ id, type: "Part", stock: part.stock - 1, reserved: (part.reserved || 0) + 1 }); }
    const reverts = p.partIds.map((id) => () => { const part = ont.get(id); ont.upsert({ id, type: "Part", stock: (part.stock || 0) + 1, reserved: Math.max(0, (part.reserved || 0) - 1) }); });
    const r = create(ont, { id: nextId("RSV"), type: "Reservation", partIds: p.partIds, workOrderId: p.workOrderId || null, assetId: ont.get(p.partIds[0]).assetId, at: ctx.now() }, [["FOR", p.workOrderId]]);
    return { objects: [r.id, ...p.partIds], revert: () => { reverts.forEach((f) => f()); setProps(ont, r.id, { state: "released" }); } };
  }), effect: "Reserves the parts shown from stock." },
  raise_purchase_requisition: { ...def("act", "propose", ["itemId", "qty"], (ont, p, ctx) => {
    const pr = create(ont, { id: nextId("PR"), type: "PurchaseRequisition", itemId: p.itemId, qty: p.qty, reason: p.reason || null, state: "raised", at: ctx.now() });
    return { objects: [pr.id], revert: () => setProps(ont, pr.id, { state: "cancelled" }) };
  }), effect: "Raises a purchase requisition for the item and quantity shown." },
  schedule_work: { ...def("act", "propose", ["workOrderId", "assigneeId"], (ont, p, ctx) => {
    // the assignee holds the job's competence, as the Scheduler asks (Phase G2); the refusal names the competence, not the person
    const before = ont.get(p.workOrderId);
    // an ended work order (closed, cancelled, or ended by a system of record) is not scheduled: that reopened it (G2 review round 4, M-3)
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
  }), effect: "Assigns the work order to the named person in the window shown." },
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
  // a system of record closes a permit at its own close time (Phase G1b: its close wins)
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
  // A competence has three proofs (R2): a knowledge check, real work of this person's, and a named assessor's signature. The only
  // trigger is an assessor's own act: never an agent, never inferred, no AI scoring of people (decision D2).
  confirm_competence: def("act", "human", ["personId", "competency", "level", "validTo", "knowledge", "work"], (ont, p, ctx) => {
    const by = actorId(ctx), today = ctx.now().slice(0, 10), person = ont.get(p.personId), assessor = ont.get(by);
    const isDay = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
    if (person?.type !== "Person") throw new Error("person not found");
    if (by === person.id) throw new Error("an assessor does not sign their own competence");
    if (!VERIFIERS.includes(assessor?.role)) throw new Error("confirming a competence needs a shift supervisor, the safety officer, an engineer or the works manager");
    // the governance competences gate model release and procedure authoring, so a supervisor cannot mint them
    if (/^(c-author|c-model|reg3630:)/.test(String(p.competency)) && assessor.role !== "works_manager") throw new Error(`a works manager confirms a ${String(p.competency).split(":")[0]} competence`);
    if (typeof p.competency !== "string" || p.competency.length < 1 || p.competency.length > 80) throw new Error("competency is 1 to 80 characters");
    if (!Number.isInteger(p.level) || p.level < 1 || p.level > 5) throw new Error("level is a whole number from 1 to 5");
    if (!isDay(p.validTo) || p.validTo <= today) throw new Error("the expiry date must be after today");
    const k = p.knowledge;
    if (typeof k?.ref !== "string" || k.ref.length < 1 || k.ref.length > 200 || !isDay(k.at) || k.at > today) throw new Error("the knowledge check needs what was checked and its date, on or before today");
    const w = ont.get(p.work?.ref);
    const work = w?.type === "WorkOrder" && w.state === "closed" && w.assigneeId === person.id ? { at: w.closed }
      : w?.type === "Execution" && w.state === "done" && w.personId === person.id ? { at: String(w.finishedAt) }
      : w?.type === "Finding" && w.verified === true && w.authorId === person.id ? { at: w.at } : null;
    if (!work) throw new Error("real work is a closed work order, a finished job or a verified finding of this person's");
    const c = create(ont, { id: nextId("CMP"), type: "Competency", personId: person.id, competency: p.competency, level: p.level, validFrom: today, validTo: p.validTo,
      proofs: { knowledge: { ref: k.ref, at: k.at }, work: { ref: w.id, kind: w.type, at: String(work.at).slice(0, 10) }, signature: { by, role: assessor.role, at: ctx.now() } } });
    ont.link(person.id, "HOLDS", c.id);
    return { objects: [c.id], revert: () => { ont.unlink(person.id, "HOLDS", c.id); ont.remove(c.id); } };
  }, "supervisor"),
  raise_alert: def("act", "act", ["targetId", "title"], (ont, p, ctx) => {
    const t = ont.get(p.targetId);
    // levelled like its target: zone, level and audience (fix wave 2, U0)
    const al = create(ont, { id: nextId("ALT"), type: "Alert", targetId: p.targetId, assetId: t && t.type === "Asset" ? t.id : t && t.assetId, zoneId: t && t.zoneId, minClearance: t?.minClearance ?? null, audience: t?.audience ?? null, title: p.title, severity: p.severity || "medium", evidence: p.evidence || [], score: p.score ?? null, state: "active", at: ctx.now() }, [["ON", p.targetId]]);
    return { objects: [al.id], revert: () => setProps(ont, al.id, { state: "withdrawn" }) };
  }),
  rank_alert: { ...def("act", "act", ["alertId", "consequence"], (ont, p, ctx) => ({ objects: [p.alertId], revert: setProps(ont, p.alertId, { consequence: p.consequence, priority: p.priority || null, rankedAt: ctx.now() }) })), effect: "Sets the alert's consequence and priority." },
  acknowledge_alert: def("act", "act", ["alertId"], (ont, p, ctx) => ({ objects: [p.alertId], revert: setProps(ont, p.alertId, { state: "acknowledged" }) })),
  notify: def("notify", "act", ["to", "message"], (ont, p, ctx) => {
    const to = [].concat(p.to).map(String), board = boardAbout(ont, p.aboutId);
    // about a board: levelled like it, told only to people who may open it, and its decision keeps no message (ruling 8)
    if (board) for (const id of to) mayHear(ont, board, id);
    const n = create(ont, { id: nextId("NTF"), type: "Notification", audience: to.length ? to : null, minClearance: board ? board.minClearance : !to.length && ctx.actor.kind === "agent" ? ctx.actor.clearance : null, to, message: p.message, aboutId: p.aboutId || null, at: ctx.now() });
    // its decision repeats the message, so it is seen by the recipients and the actor (and approver) only (fix wave 2, U0)
    return { objects: [n.id], ...(to.length ? { audience: [...new Set([...to, actorId(ctx)])] } : {}), ...(board ? { minClearance: board.minClearance, params: { aboutId: p.aboutId } } : {}) };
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
  record_correction: def("act", "human", ["line", "scope"], (ont, p, ctx) => {
    const person = ont.get(actorId(ctx));
    if (!person || !SITE.managerRole || person.role !== SITE.managerRole) throw new Error("only the site manager records a correction");
    const sc = p.scope || {}, keys = ["assetId", "template", "orgId"].filter((k) => sc[k]);
    if (keys.length !== 1) throw new Error("a correction needs one scope: an asset, a make and model, or an organisation");
    const line = String(p.line).trim();
    if (!line || line.length > 100) throw new Error("the line must be 1 to 100 characters");
    const c = create(ont, { id: nextId("COR"), type: "Correction", line, text: p.text ? String(p.text) : line, wrongSourceRef: p.wrongSourceRef || null,
      wrongValue: p.wrongValue == null ? null : Number(p.wrongValue), rightValue: p.rightValue == null ? null : p.rightValue, scope: { [keys[0]]: sc[keys[0]] }, fromId: p.fromId || null, by: person.id, at: ctx.now() },
      [["FROM", p.fromId]]);
    return { objects: [c.id], revert: () => ont.remove(c.id) };
  }, "manager"),
};
