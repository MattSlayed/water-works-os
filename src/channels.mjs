// The works number (design §5, §8): inbound chat becomes a stored Message and a Chat Intake run as the sender; the
// Copilot answers questions; replies go out through the send_message action like any other write.
// shortcut: a stub transport (POST /api/channels/:id/inbound); a WhatsApp Business adapter calls inbound() the same way.
import { parseMessage } from "./parse.mjs";
import { runningJobOf } from "./actions.mjs";
import { specFor } from "@novatek/core/harness.mjs";
import { captureFrom, CAPTURE_NOTICE } from "./capture.mjs";

let seq = 0;
export const channelIds = { get: () => seq, reserve: (n) => { seq = Math.max(seq, n); } }; // see actionIds

// sense(media): one perception call for a Media record (capture.mjs perceiveMedia), or null
export function createChannels({ ont, tel, actions, runtime, copilot, audit, sense = null }) {
  const listeners = [];
  const emit = (e) => listeners.forEach((fn) => fn(e));
  const sessions = new Map(); // sender|asset|part -> Copilot session id

  async function inbound(channelId, senderId, { text, media, signedIn } = {}) {
    const ch = ont.get(channelId);
    if (!ch || ch.type !== "Channel") throw new Error("channel not found");
    if (!(ch.members || []).includes(senderId)) throw new Error("not a member of this channel");
    const sender = ont.get(senderId);
    // a contractor's number acts at the lowest clearance, and only as itself
    const user = sender.type === "Person" ? { id: sender.id, kind: "person", clearance: sender.clearance } : { id: sender.id, kind: "person", clearance: "technician", participant: true };
    if (signedIn) user.signedIn = signedIn; // behind IAP: the email the webhook verified, so what the sender submits is audited with it
    const thread = ont.list("Message", (m) => m.channelId === ch.id);
    const last = thread[thread.length - 1];
    const awaiting = last && last.direction === "out" && last.awaiting ? last.awaiting : null;
    const execution = sender.type === "Person" ? runningJobOf(ont, sender.id) : null;
    const parsed = parseMessage({ text }, { group: !!ch.groupName, awaiting, execution });
    const id = `MSG-I${String(++seq).padStart(5, "0")}`;
    // a photo or voice note with no words is never off-topic: it is captured (floor story design §3)
    const attached = Array.isArray(media) && media.length > 0;
    if (!attached && (parsed.kind === "offtopic" || (ch.groupName && !["progress", "issue"].includes(parsed.kind)))) {
      audit.append({ actor: senderId, actorKind: "channel", action: "message", outcome: "dropped", ref: id });
      return { message: null, outcome: "dropped", replies: [], runId: null };
    }
    const at = tel.now();
    ont.upsert({
      id, type: "Message", channelId: ch.id, direction: "in", from: senderId, at, text: String(text ?? ""), media: Array.isArray(media) ? media.slice(0, 10).map(String) : [],
      parsed, replyTo: awaiting ? last.id : null, outcome: null, audience: ch.audience || null,
      prov: { source: "CHANNEL-STUB", source_uri: `stub://${ch.id}/${id}`, source_version: "v1", extracted_at: at, confidence: parsed.confidence }
    });
    ont.link(id, "IN", ch.id);
    const before = new Set(ont.list("Message", (m) => m.channelId === ch.id && m.direction === "out").map((m) => m.id));
    const run = runtime.run("Chat Intake", { actingUser: user, scope: { messageId: id }, audience: ch.audience || null, trigger: { kind: "message", messageId: id } });
    if (execution) runtime.debriefClosed([execution.workOrderId], user); // the job's last step closed it (Phase E ruling 8)
    const reply = (by, params) => actions.invoke({ action: "send_message", params: { channelId: ch.id, inReplyTo: id, ...params }, actor: { kind: "agent", id: by, clearance: user.clearance, onBehalfOf: user.id }, autonomy: "act" });

    for (const q of run.outputs.filter((o) => o.kind === "question")) {
      const key = `${user.id}|${q.assetId}|${q.partId || ""}`;
      let s = sessions.has(key) ? copilot.get(sessions.get(key)) : null;
      try {
        if (!s) { s = copilot.get(copilot.open({ assetId: q.assetId, partId: q.partId || undefined, workOrderId: q.workOrderId || undefined, step: q.step, user }).id); sessions.set(key, s.id); }
        s.step = q.step || null;
        const res = await copilot.ask(s.id, q.text);
        const cites = [...new Set((res.citations || []).map((c) => c.id).filter(Boolean))];
        // an offered reading comes before any issue offer: one yes can only mean one thing
        const offerIssue = res.confirm ? null : q.offerIssue;
        reply("Technician Copilot", {
          text: `${res.answer}${cites.length ? `\nSources: ${cites.join(", ")}` : ""}${offerIssue ? "\n\nRaise an issue? (yes/no)" : ""}`,
          ...(res.confirm ? { awaiting: { kind: "reading", assetId: q.assetId, partId: q.partId, workOrderId: q.workOrderId } } : offerIssue ? { awaiting: { kind: "issue", ...offerIssue } } : {})
        });
      } catch (e) {
        reply("Technician Copilot", { text: `I could not open that asset for you: ${e.message}.` });
      }
    }
    for (const s of run.outputs.filter((o) => o.kind === "submit")) {
      const r = actions.invoke({ action: "submit_document", params: { documentId: s.draftId, onBehalfOf: user.id }, actor: user });
      reply("Chat Intake", { text: r.status === "done" ? `Submitted ${s.draftId} under your name.` : `Could not submit ${s.draftId}: ${r.reason}` });
    }

    // the sender's own uploads (MED-) are each perceived once and become candidate notes (floor story design §3), as Chat
    // Intake for the sender; outside the run, since perception is async and the run's stored calls would keep the transcript.
    // A skipped (paused, retired) or failed run captures nothing and pays for no perception. In a group the sender is told
    // in their own chat, with the note ids to withdraw; with no own chat to tell them in, nothing is captured.
    const caught = [], own = ch.groupName ? ont.get(`CHN-${senderId}`) : ch;
    // Chat Intake's add_knowledge_note switch governs its captures too, checked before the paid perception call
    const noting = !!specFor(ont, "Chat Intake")?.tools.find((t) => t.action === "add_knowledge_note")?.enabled;
    const live = noting && !["skipped", "failed"].includes(run.status) && own?.type === "Channel";
    for (const md of live ? ont.get(id).media.map((x) => ont.get(x)).filter((x) => x?.type === "Media" && x.contributorId === senderId && x.state === "live" && !x.noteId) : []) {
      const perception = sense ? await sense(md) : null;
      try { caught.push(captureFrom({ actions }, { media: md, perception, contributor: user, actor: { kind: "agent", id: "Chat Intake", clearance: user.clearance, onBehalfOf: user.id }, text: String(text ?? "").trim() || null, messageId: id, runId: run.id })); }
      catch (e) { console.warn(`[channels] ${md.id} not captured: ${e.message}`); }
    }
    let toldId = null;
    if (caught.length && !ch.groupName) reply("Chat Intake", { text: CAPTURE_NOTICE });
    else if (caught.length) {
      const r = actions.invoke({ action: "send_message", params: { channelId: own.id, text: `${CAPTURE_NOTICE} From ${ch.groupName}: ${caught.join(", ")}.` }, actor: { kind: "agent", id: "Chat Intake", clearance: user.clearance, onBehalfOf: user.id }, autonomy: "act" });
      toldId = r.decision?.objects?.[0] ?? null;
    }

    const outcome = (run.outputs.find((o) => o.kind === "outcome") || {}).outcome || (run.status === "failed" ? "failed" : "recorded");
    ont.upsert({ id, type: "Message", outcome, runId: run.id });
    const fresh = ont.list("Message", (m) => m.channelId === ch.id && m.direction === "out" && !before.has(m.id));
    const replies = fresh.filter((m) => m.inReplyTo === id), followUps = fresh.filter((m) => m.inReplyTo !== id);
    emit({ kind: "message", channelId: ch.id, id });
    for (const r of fresh) emit({ kind: "message", channelId: ch.id, id: r.id });
    if (toldId) emit({ kind: "message", channelId: own.id, id: toldId });
    return { message: ont.get(id), outcome, replies, followUps, runId: run.id };
  }

  return { inbound, on: (fn) => listeners.push(fn) };
}
