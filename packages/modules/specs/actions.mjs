// Spec triage's actions (job brief design §4–§5): Spec Triage records candidates and withdraws its own changes; only the
// site manager (SITE.managerRole) confirms a spec. A correction is a core base action (record_correction).
import { def, SITE } from "@novatek/core";
import { setProps, actorId } from "@novatek/core/base-ops/write.mjs";

export const record_spec_candidates = def("draft", "act", ["candidates"], (ont, p, ctx) => {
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
});

export const update_spec = def("act", "propose", ["specId", "lo", "hi"], (ont, p, ctx) => {
  const who = ctx.approvedBy || actorId(ctx), person = ont.get(who);
  if (!person || !SITE.managerRole || person.role !== SITE.managerRole) throw new Error("only the site manager confirms a spec");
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
}, "manager");

export const withdraw_spec_change = def("draft", "act", ["proposalId"], (ont, p, ctx) => {
  if (ctx.actor.kind !== "agent" || ctx.actor.id !== "Spec Triage") throw new Error("only Spec Triage withdraws its spec changes");
  const prp = ont.get(p.proposalId);
  if (!prp || prp.type !== "Proposal" || prp.action !== "update_spec" || prp.state !== "open") throw new Error(`${p.proposalId} is not an open spec change`);
  return { objects: [prp.id], revert: setProps(ont, prp.id, { state: "withdrawn", withdrawnReason: p.reason ? String(p.reason) : null }) };
});
