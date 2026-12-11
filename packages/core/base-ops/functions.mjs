// The base layer's pure functions (platform design §6.3a): competence, the competence gate, permits and isolation.
// Agents reach them through ctx.fn; src/functions.mjs re-exports them.
import { rank } from "../ontology.mjs";
import { HAZARD_COMPETENCE, HOOKS } from "../registry.mjs";

// Source or silence: a line of a permit draft is written only when every cite on it opens for the drafter. A cite is a bracketed
// token without spaces, several split on , or ; (as the Site Agent's citeIds reads them). Blank lines and headings pass uncounted.
export const NOT_WRITTEN = "not written: no source";
export function sourceOrSilence(body, resolves) {
  const kept = [], notWritten = [];
  let written = 0, titled = false;
  for (const line of String(body).split("\n")) {
    // only the title passes unsourced: the first non-blank line, if a pure heading ("#"s, a space, a short title with no sentence or cite in it; "#1 isolate" is an instruction). A later heading is a line like any other.
    const title = !titled && /^\s{0,3}#{1,6}\s+[^.!?[\]]{1,80}$/.test(line);
    if (line.trim()) titled = true;
    if (!line.trim() || title) { kept.push(line); continue; }
    const cites = [...line.matchAll(/\[([^\]]{1,400})\]/g)].flatMap((x) => x[1].split(/[;,]\s*/)).map((c) => c.trim()).filter((c) => c && !/\s/.test(c));
    if (cites.length && cites.every((c) => resolves(c))) { kept.push(line); written++; } else notWritten.push(line.trim());
  }
  return { body: kept.join("\n"), written, notWritten };
}

// The three proofs of a competence (R2): a knowledge check, real work and a named assessor's signature. A legacy record (no
// proofs key: the HR record) has the HR signature only and shows the other two as missing.
export function proofsOf(c) {
  const pr = c.proofs;
  if (!pr) return { knowledge: null, work: null, signature: { by: null, role: null, at: c.validFrom ?? null, source: c.prov?.source ?? null }, legacy: true, missing: ["knowledge check", "real work"] };
  const knowledge = pr.knowledge ?? null, work = pr.work ?? null, signature = pr.signature ?? null;
  return { knowledge, work, signature, legacy: false, missing: [["knowledge check", knowledge], ["real work", work], ["assessor's signature", signature]].filter(([, v]) => !v).map(([k]) => k) };
}
const counts = (c) => { const p = proofsOf(c); return p.legacy || !p.missing.length; };
// a legacy record (no proofs) counts until its own expiry; one with proofs counts only with all three (R2). Qualified is not
// permission to start: this reads no permit.
export function competenceCheck(person, competencies, required, onDate) {
  const held = competencies.filter((c) => c.personId === person.id && c.competency === required.type);
  if (!held.length) return { ok: false, reasons: [`no ${required.type} competence on record`] };
  const mine = held.filter(counts);
  if (!mine.length) {
    const latest = held.reduce((a, b) => (b.validTo > a.validTo ? b : a));
    return { ok: false, reasons: [`${required.type} lacks its ${proofsOf(latest).missing.join(" and ")}`] };
  }
  const valid = mine.filter((c) => c.validTo >= onDate);
  if (!valid.length) {
    const last = mine.map((c) => c.validTo).sort().pop();
    return { ok: false, reasons: [`${required.type} lapsed on ${last}`] };
  }
  const best = valid.reduce((a, b) => (b.level > a.level ? b : a));
  if (best.level < (required.level || 0)) return { ok: false, reasons: [`level ${best.level} below required ${required.level}`] };
  if (required.regClass && (best.regClass || 0) < required.regClass) return { ok: false, reasons: [`process-controller class ${best.regClass} below ${required.regClass}`] };
  return { ok: true, reasons: [] };
}
// Whether this one record counts on a day: the c-author and c-model gates, the shift cover and the holder lists ask it, so every
// gate reads competenceCheck (one rule).
export const competenceCounts = (c, onDate) => competenceCheck({ id: c.personId }, [c], { type: c.competency, level: 0 }, onDate).ok;
// Whether a permit's isolation is in place (Phase C ruling 5): with the asset's isolation list (its IsolationPoints),
// every point applied, by its id or its text; without one, any applied isolation. Each must also be verified by a second
// person (Phase G2). missing: the points not applied; unverified: the points (or, with no list, isolations) applied, not verified.
// Only a point's latest application counts: a re-applied point needs verifying again (G2 review round 2).
export const verifiedIso = (i) => !!(i.verified || i.verifiedBy);
export const pointIso = (permit, pt) => (permit?.isolations || []).filter((i) => i.state === "applied" && ((pt.id != null && i.pointId === pt.id) || i.point === pt.point)).at(-1) || null;
export function isolationOf(permit, points = []) {
  const on = (permit?.isolations || []).filter((i) => i.state === "applied");
  const missing = points.filter((pt) => !pointIso(permit, pt)).map((pt) => pt.id);
  const unverified = points.length ? points.filter((pt) => pointIso(permit, pt) && !verifiedIso(pointIso(permit, pt))).map((pt) => pt.id) : on.filter((i) => !verifiedIso(i)).map((i) => i.isoId ?? i.point);
  return { permit: permit || null, isolated: !!permit && on.length > 0 && !missing.length && !unverified.length, missing, unverified, listed: points.length };
}
// An asset's isolation, from its open permit. Two or more open permits are never read as the first one: nothing unlocks
// and clash says why (G2 review round 2). src is the ontology or a view.
// A permit past its expiry covers nothing, though still open (fix wave 2, U0). No now given: expiry is not judged.
export const permitExpired = (p, now) => !!now && !!p.expires && Date.parse(p.expires) < Date.parse(now);
// now: the plant time; an open permit past its expiry is not the asset's permit but one of its expired (fix wave 2, U0)
export function assetIsolation(src, assetId, now = null) {
  const all = src.list("Permit", (x) => x.assetId === assetId && x.state === "open").sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const open = all.filter((p) => !permitExpired(p, now)), expired = all.filter((p) => permitExpired(p, now));
  const iso = { ...isolationOf(open[0], src.list("IsolationPoint", (x) => x.assetId === assetId)), expired };
  // the clash counts every open permit, expired or not: an expired one still open is unfinished paperwork (U0 fix round 1)
  if (all.length < 2) return { ...iso, clash: null };
  return { ...iso, isolated: false, clash: `${all.length} open permits on ${src.get(assetId)?.positionTag || assetId} (${all.map((p) => p.id).join(", ")}): close one` };
}
// A project job's isolation (it has no asset): from its project's open zone-bound permits, read as assetIsolation reads
// an asset's, expiry and clash included (fix wave 3, V1). jobIsolation picks the one a job's steps are locked by.
export function projectIsolation(src, projectId, now = null) {
  const all = src.list("Permit", (x) => x.projectId === projectId && !x.assetId && x.state === "open").sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const iso = { ...isolationOf(all.filter((p) => !permitExpired(p, now))[0]), expired: all.filter((p) => permitExpired(p, now)) };
  return all.length < 2 ? { ...iso, clash: null } : { ...iso, isolated: false, clash: `${all.length} open permits on ${projectId} (${all.map((p) => p.id).join(", ")}): close one` };
}
export const jobIsolation = (src, ex, now = null) => (!ex.assetId && ex.projectId ? projectIsolation(src, ex.projectId, now) : assetIsolation(src, ex.assetId, now));
// The open permits with no asset that still cover an asset (fix wave 1, T3): a project's permit, zone-bound, on the asset
// its project targets (covers "project"), or any such permit in the asset's zone (covers "zone"). assetIsolation keeps
// reading the asset's own permit only, so step locks and write caps keep their meaning.
// now: the plant time; a permit past its expiry is never cover (fix wave 2, U0). expired: true lists those instead.
export function coveringPermits(src, asset, now = null, { expired = false } = {}) {
  const targets = (pid) => [...(src.get(pid)?.assetIds || []), ...(src.links?.(pid, { rel: "TARGETS", dir: "out" }) || []).map((l) => l.to)];
  return src.list("Permit", (p) => !p.assetId && p.state === "open" && permitExpired(p, now) === expired).map((p) => ({ p, covers: p.projectId && targets(p.projectId).includes(asset.id) ? "project" : asset.zoneId && p.zoneId === asset.zoneId ? "zone" : null }))
    .filter((x) => x.covers).sort((a, b) => String(a.p.id).localeCompare(String(b.p.id)));
}
// The open permits past expiry on an asset or covering it, as { p, covers: "asset" | "project" | "zone" }
export const expiredPermits = (src, asset, now) => [...assetIsolation(src, asset.id, now).expired.map((p) => ({ p, covers: "asset" })), ...coveringPermits(src, asset, now, { expired: true })];
// Whether a person qualifies for a job (G2 review round 3): the job's trade and the zone's hazard competence (level 1).
// The Scheduler and the action gate both ask this. need: the first competence not held. The job's trade is the pack's
// (HOOKS.jobCompetence); with no pack, a job asks no trade.
export function qualifies(person, competencies, { asset, zone, wo }, onDate) {
  const hazard = HAZARD_COMPETENCE[zone?.hazard];
  for (const need of [HOOKS.jobCompetence?.(asset, wo) ?? null, hazard && { type: hazard, level: 1 }].filter(Boolean)) {
    const chk = competenceCheck(person, competencies, need, onDate);
    if (!chk.ok) return { ok: false, need, reasons: chk.reasons };
  }
  return { ok: true, need: null, reasons: [] };
}
// Whether an assignment may grant a person sight of a work order they can't see (G2 review round 3): only the zone is
// lifted, so the work order's own level and audience must already admit them.
export const grantable = (person, wo) => rank(wo.minClearance) <= rank(person.clearance) && (!wo.audience || wo.audience.includes(person.id));
