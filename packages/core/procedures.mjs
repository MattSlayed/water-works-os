// Procedure helpers shared by the core, packs and legacy: OKF freshness fields, the released procedure, and what a step needs.

// OKF v0.2 §5 fields on procedures and notes. `by` holds a role, never a person's id, so a later export names no one (POPIA).
// shortcut: one 24-month review cycle is a starting guess; set it per procedure once procedures have a named owner.
export const staleAfter = (iso) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + 24); return d.toISOString(); };
export const isStale = (o, now) => !!o.stale_after && Date.parse(now) >= Date.parse(o.stale_after);
export const reviewEvent = (person, at) => ({ by: `human:${(person && person.role) || "unknown"}`, at });
export const releasedOkf = (at, sources) => ({ status: "stable", verified: [reviewEvent({ role: "works_manager" }, at)], stale_after: staleAfter(at), sources });

// The released procedure for an asset template.
export const currentProcedure = (procedures, template) => procedures.find((p) => p.template === template && p.state === "released") || null;

// What a step needs before it can be signed off, from its text: a permit and isolation, and a reading for a measured part.
export function stepRequires(text, intrusive, partNames, bandOf) {
  const gated = !!intrusive || /permit to work/i.test(text);
  const banded = /measure/i.test(text) && partNames.find((n) => bandOf(n));
  const b = banded && bandOf(banded);
  return { permit: gated, isolation: gated, reading: b ? { partName: banded, measure: b.measure, unit: b.unit } : null };
}
