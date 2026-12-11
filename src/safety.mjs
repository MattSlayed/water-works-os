// A job's safety pack (plan 2026-11-20, Phase C rulings 1-3): the isolation list (each point applied and verified, Phase
// G2), step hazards, JSA and PPE, the lifting plan with the register's gear and certificates, and the MSDS, with what keeps
// it from being complete. src is a view or an agent's context (anything with get and
// list), so the pack holds only what its reader sees. Fields are picked, never spread: no person and no Execution.
import { procedureOnAsset, assetIsolation, pointIso, coveringPermits, expiredPermits } from "./functions.mjs";

const LIFT = /\blift/i;
// the current documents of the asset's make and model of these kinds, held on no other asset, and their chunks
const docsOf = (src, asset, kinds) => src.list("Document", (d) => kinds.includes(d.kind) && !!asset.template && d.template === asset.template && (!d.assetId || d.assetId === asset.id) && !["superseded", "withdrawn", "deprecated"].includes(d.status));
const chunksOf = (src, d) => src.list("Chunk", (c) => c.documentId === d.id).sort((a, b) => a.order - b.order);
const sentences = (t) => String(t).split(/\n|(?<=\.)\s+(?=[A-Z])/).map((x) => x.trim()).filter(Boolean);
const lines = (src, docs, keep) => [...new Map(docs.flatMap((d) => chunksOf(src, d).flatMap((c) => sentences(c.text).filter(keep).map((text) => [text, { text, cite: c.id }])))).values()].slice(0, 8);

// today: the date a lifting certificate is judged on (the system clock's, from the caller); now: the plant time a permit's
// expiry is judged on (none given: not judged)
export function safetyPack(src, asset, { workOrderId = null, today = new Date().toISOString().slice(0, 10), now = null } = {}) {
  const tag = asset.positionTag || asset.id;
  // two open permits are a gap of their own, never read as the first (G2 review round 2)
  const iso = assetIsolation(src, asset.id, now), permit = iso.permit;
  // a zone-bound or project permit is never reported as no permit (fix wave 1, T3, C-4)
  const zonePermits = coveringPermits(src, asset, now).map(({ p, covers }) => ({ id: p.id, kind: p.kind || null, covers, projectId: p.projectId || null, zoneId: p.zoneId || null, expires: p.expires || null, cite: p.id }));
  const expired = expiredPermits(src, asset, now).map(({ p, covers }) => ({ id: p.id, kind: p.kind || null, covers, expires: p.expires, expired: true, cite: p.id }));
  const points = src.list("IsolationPoint", (x) => x.assetId === asset.id).sort((a, b) => a.order - b.order);
  const missing = new Set(iso.missing), unverified = new Set(iso.unverified);
  // a valve's P&ID: the other valves on its filter in the same plant model
  const valve = src.get(asset.positionId)?.type === "Valve" ? src.get(asset.positionId) : null;
  const pid = valve ? src.list("Valve", (v) => v.modelId === valve.modelId && v.filter === valve.filter && v.id !== valve.id).map((v) => ({ id: v.id, tag: v.tag, kind: v.kind || null, normalState: v.normalState ?? null })) : [];
  const proc = procedureOnAsset(src.list("Procedure"), asset.id, asset.template);
  const steps = proc ? proc.steps : [];
  const jsaDoc = docsOf(src, asset, ["JSA"])[0], jsaChunk = jsaDoc && chunksOf(src, jsaDoc)[0];
  const jsaLines = jsaChunk ? jsaChunk.text.split("\n").map((x) => x.trim()) : [];
  const ppe = jsaLines.find((x) => /^PPE:/.test(x));
  const sopOem = docsOf(src, asset, ["SOP", "OEM"]);
  const lifts = steps.filter((st) => LIFT.test(st.hazard || "")).map((st) => ({ step: st.step, text: st.text }));
  // the lifting register (Phase G2): the gear bound to this asset, or to its zone and no asset
  const register = src.list("LiftingEquipment").length > 0;
  const gear = src.list("LiftingEquipment", (l) => l.assetId === asset.id || (!l.assetId && !!asset.zoneId && l.zoneId === asset.zoneId))
    .map((l) => ({ id: l.id, name: l.name, kind: l.kind || null, swlT: l.swlT ?? null, certificate: l.certificate || null, expires: l.certificateExpiry || null, expired: !!l.certificateExpiry && l.certificateExpiry < today }));
  const gaps = [
    ...(iso.clash ? [iso.clash] : []),
    ...(points.length ? [] : [`no isolation list for ${tag}`]),
    ...(jsaDoc ? [] : [`no JSA for ${asset.template ? asset.template.replace(/_/g, " ") : tag}`]),
    // a permit past expiry is flagged and covers nothing (fix wave 2, U0)
    ...expired.map((p) => `${p.id} expired ${p.expires.slice(0, 10)} and is still open: it covers no work on ${tag} until it is renewed or closed`),
    ...(permit ? [] : zonePermits.length ? [`only a zone or project permit is open here (${zonePermits.map((p) => p.id).join(", ")}): a job on ${tag} needs its own`] : expired.length ? [] : ["no open permit"]),
    ...(permit && points.length && missing.size ? [`${missing.size} of ${points.length} isolations not applied`] : []),
    ...(permit && points.length && unverified.size ? [`${unverified.size} of ${points.length} isolations not verified`] : []),
    ...(permit && !points.length && !iso.isolated ? [iso.unverified.length ? "the isolation is not verified by a second person" : "no isolation applied on the permit"] : []),
    ...(!lifts.length ? [] : !register ? ["no lifting register"] : !gear.length ? [`no lifting gear on the register for ${tag}`]
      : gear.flatMap((g) => (!g.certificate || !g.expires ? [`${g.name} has no certificate on record`] : g.expired ? [`${g.name} certificate expired on ${g.expires}`] : [])))
  ];
  return {
    assetId: asset.id, tag, workOrderId,
    permit: permit ? { id: permit.id, kind: permit.kind || null, state: permit.state } : null, zonePermits, expiredPermits: expired,
    isolation: points.map((x) => ({ id: x.id, order: x.order, point: x.point, kind: x.kind || null, applied: !!permit && !missing.has(x.id), verified: !!permit && !missing.has(x.id) && !unverified.has(x.id),
      verifiedIn: !!permit && pointIso(permit, x)?.verifiedBy === "ODOO" ? "Odoo" : null })), // no person: only where it was verified
    pid,
    hazards: steps.filter((st) => st.hazard).map((st) => ({ step: st.step, hazard: st.hazard, permit: !!st.requires?.permit, isolation: !!st.requires?.isolation, cite: `${st.procedureId ?? proc.id}#${st.id}` })),
    zoneHazard: src.get(asset.zoneId)?.hazard || null,
    jsa: jsaDoc ? { id: jsaDoc.id, title: jsaDoc.title, hazards: jsaLines.filter((x) => /^Hazard \d+:/.test(x)), cite: jsaChunk?.id || jsaDoc.id } : null,
    ppe: ppe ? { text: ppe.replace(/^PPE:\s*/, ""), cite: jsaChunk.id } : null,
    // shortcut: masses and the beam's SWL are the documents' own sentences, not parsed numbers; parse them if a lift plan is ever computed
    lifting: {
      lifts,
      masses: lines(src, sopOem, (x) => /\d[\d,.]*\s?kg\b/.test(x) && (LIFT.test(x) || /mass/i.test(x))),
      swl: lines(src, sopOem, (x) => /\bSWL\b/.test(x)),
      register, equipment: gear
    },
    msds: src.list("Document", (d) => d.kind === "MSDS").map((d) => ({ id: d.id, title: d.title, cite: chunksOf(src, d)[0]?.id || d.id })),
    gaps, complete: !gaps.length
  };
}
