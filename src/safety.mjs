// A job's safety pack (plan 2026-11-20, Phase C rulings 1-3): the isolation list, step hazards, JSA and PPE, the lifting
// plan and the MSDS, with what keeps it from being complete. src is a view or an agent's context (anything with get and
// list), so the pack holds only what its reader sees. Fields are picked, never spread: no person and no Execution.
import { currentProcedure, isolationOf } from "./functions.mjs";

const LIFT = /\blift/i;
// the current documents of the asset's make and model of these kinds, held on no other asset, and their chunks
const docsOf = (src, asset, kinds) => src.list("Document", (d) => kinds.includes(d.kind) && !!asset.template && d.template === asset.template && (!d.assetId || d.assetId === asset.id) && !["superseded", "withdrawn", "deprecated"].includes(d.status));
const chunksOf = (src, d) => src.list("Chunk", (c) => c.documentId === d.id).sort((a, b) => a.order - b.order);
const sentences = (t) => String(t).split(/\n|(?<=\.)\s+(?=[A-Z])/).map((x) => x.trim()).filter(Boolean);
const lines = (src, docs, keep) => [...new Map(docs.flatMap((d) => chunksOf(src, d).flatMap((c) => sentences(c.text).filter(keep).map((text) => [text, { text, cite: c.id }])))).values()].slice(0, 8);

export function safetyPack(src, asset, { workOrderId = null } = {}) {
  const tag = asset.positionTag || asset.id;
  const permit = src.list("Permit", (p) => p.assetId === asset.id && p.state === "open")[0] || null;
  const points = src.list("IsolationPoint", (x) => x.assetId === asset.id).sort((a, b) => a.order - b.order);
  const iso = isolationOf(permit, points), missing = new Set(iso.missing);
  // a valve's P&ID: the other valves on its filter in the same plant model
  const valve = src.get(asset.positionId)?.type === "Valve" ? src.get(asset.positionId) : null;
  const pid = valve ? src.list("Valve", (v) => v.modelId === valve.modelId && v.filter === valve.filter && v.id !== valve.id).map((v) => ({ id: v.id, tag: v.tag, kind: v.kind || null, normalState: v.normalState ?? null })) : [];
  const proc = currentProcedure(src.list("Procedure"), asset.template);
  const steps = proc ? proc.steps : [];
  const jsaDoc = docsOf(src, asset, ["JSA"])[0], jsaChunk = jsaDoc && chunksOf(src, jsaDoc)[0];
  const jsaLines = jsaChunk ? jsaChunk.text.split("\n").map((x) => x.trim()) : [];
  const ppe = jsaLines.find((x) => /^PPE:/.test(x));
  const sopOem = docsOf(src, asset, ["SOP", "OEM"]);
  const gaps = [
    ...(points.length ? [] : [`no isolation list for ${tag}`]),
    ...(jsaDoc ? [] : [`no JSA for ${asset.template ? asset.template.replace(/_/g, " ") : tag}`]),
    ...(permit ? [] : ["no open permit"]),
    ...(permit && points.length && missing.size ? [`${missing.size} of ${points.length} isolations not applied`] : []),
    ...(permit && !points.length && !iso.isolated ? ["no isolation applied on the permit"] : [])
  ];
  return {
    assetId: asset.id, tag, workOrderId,
    permit: permit ? { id: permit.id, kind: permit.kind || null, state: permit.state } : null,
    isolation: points.map((x) => ({ id: x.id, order: x.order, point: x.point, kind: x.kind || null, applied: !!permit && !missing.has(x.id) })),
    pid,
    hazards: steps.filter((st) => st.hazard).map((st) => ({ step: st.step, hazard: st.hazard, permit: !!st.requires?.permit, isolation: !!st.requires?.isolation })),
    zoneHazard: src.get(asset.zoneId)?.hazard || null,
    jsa: jsaDoc ? { id: jsaDoc.id, title: jsaDoc.title, hazards: jsaLines.filter((x) => /^Hazard \d+:/.test(x)), cite: jsaChunk?.id || jsaDoc.id } : null,
    ppe: ppe ? { text: ppe.replace(/^PPE:\s*/, ""), cite: jsaChunk.id } : null,
    // shortcut: masses and the beam's SWL are the documents' own sentences, not parsed numbers; parse them if a lift plan is ever computed
    lifting: {
      lifts: steps.filter((st) => LIFT.test(st.hazard || "")).map((st) => ({ step: st.step, text: st.text })),
      masses: lines(src, sopOem, (x) => /\d[\d,.]*\s?kg\b/.test(x) && (LIFT.test(x) || /mass/i.test(x))),
      swl: lines(src, sopOem, (x) => /\bSWL\b/.test(x)),
      certificate: null // no lifting-equipment register in the data: check the beam's tag
    },
    msds: src.list("Document", (d) => d.kind === "MSDS").map((d) => ({ id: d.id, title: d.title, cite: chunksOf(src, d)[0]?.id || d.id })),
    gaps, complete: !gaps.length
  };
}
