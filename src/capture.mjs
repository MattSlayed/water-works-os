// Capture into candidate knowledge (floor story design §3, product owner ruling 2): each attachment a person sends the
// Site Agent or the works chat is perceived once and becomes a candidate KnowledgeNote through the capture_knowledge
// action, never fact until an engineer verifies it. The sender is told, and can withdraw it until then.
import { perceive } from "./perception.mjs";

export const CAPTURE_NOTICE = "Shared as candidate knowledge for an engineer to verify. You can withdraw it until it is verified.";
export const MEDIA_DAYS = 90; // an unverified capture's media archives after this (design, media lifecycle)

// One perception call for one Media record; null (stored as "needs a transcript") when the bytes are gone, no provider
// answers or the spend cap is reached. see: perception.mjs's perceive, or a test's.
export async function perceiveMedia({ media, spend = null, perceive: see = perceive }, md) {
  const bytes = media?.read(md.sha);
  if (!bytes) return null;
  try { return await see({ contentType: md.contentType, contentBase64: bytes.toString("base64") }, { meter: spend }); }
  catch (e) { console.warn(`[capture] ${String(e?.message).slice(0, 200)}; the capture needs a transcript`); return null; }
}

// The shared pipeline: one Media record and what perception read of it become one candidate note. actor: the person, or
// an agent acting for them (Chat Intake); only sys.actions is used. Returns the note id, or throws (status 409).
export function captureFrom(sys, { media, perception = null, contributor, text = null, actor = contributor, runId = null, messageId = null, consent = "site" }) {
  const params = { mediaIds: [media.id], contributorId: contributor.id, perception, consent, ...(text ? { text } : {}), ...(messageId ? { messageId } : {}) };
  const r = sys.actions.invoke({ action: "capture_knowledge", params, actor, autonomy: "act", runId });
  if (r.status !== "done") throw Object.assign(new Error(r.reason || `the capture was ${r.status}`), { status: 409 });
  return r.decision.objects[0];
}

// The transcript as a passage search can find, at the note's asset and level
export const transcriptChunk = (n) => ({
  id: `${n.id}#t01`, type: "Chunk", documentId: n.id, noteId: n.id, heading: `Field capture transcript (${n.id}, a candidate until an engineer verifies it)`, order: 1,
  text: n.transcript, assetId: n.assetId ?? null, ...(n.minClearance ? { minClearance: n.minClearance } : {})
});

// The day job: live media older than 90 days archives unless a verified note holds it as evidence; the note keeps its
// transcript. Archive, not delete: the bytes stay, and only the raw route stops serving them.
export function expireCaptures(ont, now, audit = null) {
  const cut = Date.parse(now) - MEDIA_DAYS * 864e5;
  for (const m of ont.list("Media", (x) => x.state === "live" && Date.parse(x.at) <= cut)) {
    if (m.noteId && ont.get(m.noteId)?.verified) continue;
    if (m.procedureId && ont.get(m.procedureId)?.verifiedBy) continue; // a verified taught procedure keeps its photos and voice
    ont.upsert({ id: m.id, type: "Media", state: "archived", archivedAt: now });
    audit?.append({ actor: "SYSTEM", action: "expire_media", ref: m.id });
  }
}
