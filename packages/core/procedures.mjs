// Procedure helpers shared by the core, packs and legacy: OKF freshness fields, the released procedure, and what a step needs.

// OKF v0.2 §5 fields on procedures and notes. `by` holds a role, never a person's id, so a later export names no one (POPIA).
// shortcut: one 24-month review cycle is a starting guess; set it per procedure once procedures have a named owner.
export const staleAfter = (iso) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + 24); return d.toISOString(); };
export const isStale = (o, now) => !!o.stale_after && Date.parse(now) >= Date.parse(o.stale_after);
export const reviewEvent = (person, at) => ({ by: `human:${(person && person.role) || "unknown"}`, at });
export const releasedOkf = (at, sources) => ({ status: "stable", verified: [reviewEvent({ role: "works_manager" }, at)], stale_after: staleAfter(at), sources });

// The released procedure for an asset template.
export const currentProcedure = (procedures, template) => procedures.find((p) => p.template === template && p.state === "released") || null;
// A procedure taught on site and verified by an engineer serves its own asset only (eon-borrow R4); the latest one wins.
// It is stale once the class procedure has moved past the version it was verified against: it then serves nothing until an
// engineer verifies it again (the union is retaken against the new class version).
export const taughtStale = (p, procedures) => (currentProcedure(procedures, p.template)?.id ?? null) !== (p.basedOn ?? null);
export const taughtOn = (procedures, assetId) => (assetId && procedures.filter((p) => p.source === "teach-it-once" && p.state === "verified" && p.assetId === assetId && !taughtStale(p, procedures)).sort((a, b) => String(b.verifiedAt).localeCompare(String(a.verifiedAt)))[0]) || null;
// The one rule for "the procedure for this asset": its verified taught procedure when it has one, else its class's released one.
// A reader with no asset in hand (a class page) keeps currentProcedure.
// Safety is the union (controller ruling): the taught steps carry no hazard, reading or part scope of their own, so the
// class procedure's steps that have one ride along after them, written into the procedure when it is verified (an execution
// and its reading gates read the stored procedure, so the lookup and every other reader see one record), numbered on, each keeping its own id and its class step number.
export const carriedSteps = (taught, cls) => (cls?.steps || []).filter((s) => (s.hazard || s.requires?.reading || s.partNames?.length) && !(taught.steps || []).some((t) => t.text === s.text));
// the class steps with a hazard or a reading that no taught step covers, for the verifier to see
export const uncoveredSteps = (taught, cls) => carriedSteps(taught, cls).filter((s) => s.hazard || s.requires?.reading).map((s) => ({ id: s.id, step: s.step, text: s.text, hazard: s.hazard || null, reading: s.requires?.reading || null }));
export const withClassSafety = (taught, cls) => {
  if (!taught || !cls) return taught;
  const n = taught.steps.length;
  return { ...taught, carriesClass: cls.id, steps: [...taught.steps, ...carriedSteps(taught, cls).map((s, i) => ({ ...s, step: n + i + 1, classStep: s.step, procedureId: cls.id }))] };
};
export const procedureOnAsset = (procedures, assetId, template) => taughtOn(procedures, assetId) || currentProcedure(procedures, template);


// What a step needs before it can be signed off, from its text: a permit and isolation, and a reading for a measured part.
export function stepRequires(text, intrusive, partNames, bandOf) {
  const gated = !!intrusive || /permit to work/i.test(text);
  const banded = /measure/i.test(text) && partNames.find((n) => bandOf(n));
  const b = banded && bandOf(banded);
  return { permit: gated, isolation: gated, reading: b ? { partName: banded, measure: b.measure, unit: b.unit } : null };
}
