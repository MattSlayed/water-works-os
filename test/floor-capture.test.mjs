// Capture's second half (floor story plan, Task 5): what a person sends the Site Agent or the works chat becomes a
// candidate note, never fact until an engineer verifies it; the sender can withdraw it (Archive or Delete) until then,
// after a restart too; unverified media archives after 90 days; and each capture is perceived, and metered, once.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { createMediaStore } from "../src/media.mjs";
import { perceive } from "../src/perception.mjs";
import { saveState, loadState } from "../src/state.mjs";
import { jobBrief } from "../src/brief.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { CAPTURE_NOTICE, transcriptChunk } from "../src/capture.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER", "WWOS_GEMINI_API_KEY", "WWOS_GEMINI_PROVIDER", "WWOS_EMBED_URL"]) delete process.env[k];

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "capture-"));
const NOTICE = "Shared as candidate knowledge for an engineer to verify. You can withdraw it until it is verified.";
// quokka: a word nothing in the seed says, so a leak of the transcript is found by it
const SAID = "soft foot again on B, shimmed the drive end 0.2 mm with the quokka shim pack, check the base bolts after a start";
const SEEN = { transcript: SAID, language: "en-ZA", assetTags: ["HLP-B"], observations: ["coupling guard off"], readings: [], uncertain: ["gauge"], model: "gemini-4-hydrogen" };
const fakePerceive = (calls = []) => async (input) => { calls.push(input.contentType); return structuredClone(SEEN); };
const system = (opts = {}) => createSystem({ seed: 7, media: createMediaStore({ dir: tmp() }), ...opts });
const HLPB = "AST-85704";
const as = (sys, id) => { const p = sys.ont.get(id); return { kind: "person", id, clearance: p.clearance, role: p.role }; };
const act = (sys, action, params, who) => sys.actions.invoke({ action, params, actor: as(sys, who) });

const serve = async (sys) => {
  const srv = createServer(sys);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (p, { as: who = "P-028", method = "POST", body } = {}) => {
    const res = await fetch(base + p, { method, headers: { "content-type": "application/json", "x-acting-user": who }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const upload = async (contentType, text, who = "P-028") => (await call("/api/media", { as: who, body: { contentType, contentBase64: Buffer.from(text).toString("base64"), name: "c" } })).json.id;
  return { srv, call, upload };
};
// a Media record as the upload route writes it, for tests that never start a server
const mediaOf = (sys, who, contentType, text) => {
  const { sha, size } = sys.media.put({ contentType, contentBase64: Buffer.from(text).toString("base64") }), p = sys.ont.get(who);
  const id = `MED-T${Math.random().toString(36).slice(2, 8)}`;
  sys.ont.upsert({ id, type: "Media", sha, contentType, size, name: "c", contributorId: who, at: sys.tel.now(), minClearance: p.clearance, audience: [who], state: "live" });
  return id;
};

test("a voice note and a photo become candidate notes on HLP-B", async () => {
  const calls = [], sys = system({ perceive: fakePerceive(calls) }), { srv, call, upload } = await serve(sys);
  try {
    const voice = await upload("audio/wav", "RIFF a voice note"), photo = await upload("image/jpeg", "a coupling photo");
    const r = await call("/api/plant/ask", { body: { question: "step 8: soft foot again on B", mediaIds: [voice, photo] } });
    assert.equal(r.status, 200);
    assert.equal(r.json.notice, NOTICE);
    assert.equal(CAPTURE_NOTICE, NOTICE);
    assert.deepEqual(r.json.captured.map((c) => c.mediaId), [voice, photo]);
    assert.deepEqual(calls, ["audio/wav", "image/jpeg"], "each item perceived once");
    const notes = r.json.captured.map((c) => sys.ont.get(c.noteId));
    assert.equal(notes.length, 2);
    for (const [i, n] of notes.entries()) {
      assert.equal(n.type, "KnowledgeNote");
      assert.equal(n.status, "candidate");
      assert.equal(n.source, "capture");
      assert.equal(n.assetId, HLPB);
      assert.equal(n.contributorId, "P-028");
      assert.equal(n.contributorRole, "millwright");
      assert.deepEqual(n.mediaIds, [r.json.captured[i].mediaId]);
      assert.equal(n.transcript, SAID);
      assert.deepEqual(n.perception, { model: "gemini-4-hydrogen", language: "en-ZA", uncertain: ["gauge"] });
      assert.ok(n.capturedAt);
      assert.equal(n.step, 8, "the step the person named");
      assert.ok(n.procedureId);
      assert.ok(sys.ont.links(n.id, { rel: "ABOUT", dir: "out" }).some((l) => l.to === HLPB));
      assert.ok(sys.ont.links(n.id, { rel: "FROM", dir: "out" }).some((l) => l.to === n.mediaIds[0]));
      assert.equal(sys.ont.get(n.mediaIds[0]).noteId, n.id);
      const ch = sys.ont.get(transcriptChunk(n).id);
      assert.equal(ch.type, "Chunk");
      assert.equal(ch.text, SAID);
      assert.equal(ch.assetId, HLPB);
      assert.equal(n.minClearance, "technician", "the note keeps the contributor's level, as the Media does");
      assert.equal(ch.minClearance, "technician");
    }
    // the decision keeps which media and note, never the words
    const dec = sys.ont.list("Decision", (d) => d.action === "capture_knowledge");
    assert.equal(dec.length, 2);
    assert.ok(!JSON.stringify(dec).includes("quokka"));
  } finally { srv.close(); }
});

test("an attachments-only ask is answered", async () => {
  const sys = system({ perceive: fakePerceive() }), { srv, call, upload } = await serve(sys);
  try {
    const m = await upload("image/png", "a photo");
    const r = await call("/api/plant/ask", { body: { mediaIds: [m] } });
    assert.equal(r.status, 200);
    assert.ok(typeof r.json.answer === "string" && r.json.answer.length);
    assert.equal(r.json.captured.length, 1);
    assert.equal((await call("/api/plant/ask", { body: {} })).status, 400, "nothing at all is still refused");
    assert.equal((await call("/api/plant/ask", { body: { question: "x".repeat(501), mediaIds: [m] } })).status, 400, "the cap stays at 500 characters");
    assert.equal((await call("/api/plant/ask", { body: { mediaIds: [m] } })).status, 409, "a captured item is not captured again");
    const other = await upload("image/png", "someone else's photo", "P-029");
    assert.equal((await call("/api/plant/ask", { body: { mediaIds: [other] } })).status, 404, "only your own media");
  } finally { srv.close(); }
});

test("a media-only chat message is captured, not dropped", async () => {
  const sys = system({ perceive: fakePerceive() });
  const m = mediaOf(sys, "P-028", "audio/ogg", "a voice note");
  const out = await sys.channels.inbound("CHN-P-028", "P-028", { text: "", media: [m] });
  assert.notEqual(out.outcome, "dropped");
  assert.ok(out.message, "the message is stored");
  const n = sys.ont.list("KnowledgeNote", (x) => x.mediaIds?.includes(m))[0];
  assert.ok(n, "a candidate note");
  assert.equal(n.status, "candidate");
  assert.equal(n.assetId, HLPB);
  assert.equal(n.messageId, out.message.id);
  assert.ok(out.replies.some((r) => r.text === NOTICE), "the sender is told");
  // a seed-style media string is evidence, not a capture
  const before = sys.ont.list("KnowledgeNote").length;
  const plain = await sys.channels.inbound("CHN-P-028", "P-028", { text: "", media: ["photo:x.jpg"] });
  assert.notEqual(plain.outcome, "dropped");
  assert.equal(sys.ont.list("KnowledgeNote").length, before);
});

test("a candidate is never fact", async () => {
  const sys = system({ perceive: fakePerceive() }), { srv, call, upload } = await serve(sys);
  try {
    const m = await upload("audio/wav", "RIFF voice");
    const r = await call("/api/plant/ask", { body: { question: "step 8: soft foot again on B", mediaIds: [m] } });
    const n = sys.ont.get(r.json.captured[0].noteId);
    // the job brief's watch-outs: a draft note at the same step shows, the candidate does not
    sys.ont.upsert({ ...n, id: "KN-CTRL", status: "draft" });
    const brief = jobBrief(sys.ont.view(as(sys, "P-028")), "WO-26043", { now: sys.tel.now() });
    const outs = JSON.stringify(brief.full.watchOuts);
    assert.ok(outs.includes("KN-CTRL"), "the control shows");
    assert.ok(!outs.includes(n.id), "the candidate is not a watch-out");
    sys.ont.remove("KN-CTRL");
    // the Site Agent's deterministic answer does not state it
    const a = await call("/api/plant/ask", { as: "P-002", body: { question: "what is wrong with HLP-B?" } });
    assert.equal(a.status, 200);
    assert.ok(!a.json.answer.includes("quokka") && !a.json.answer.includes(n.id));
    // an outside viewer without job history: not in asset_context, nor its transcript by get or search
    const tools = createKgTools({ backend: createMemoryBackend(sys), ont: sys.ont, tel: sys.tel });
    const run = (name, input, v) => tools.find((t) => t.name === name).run(input, v);
    const pc = sys.ont.get("P-012"), outside = { id: pc.id, kind: "person", role: pc.role, clearance: pc.clearance, outside: { clientId: "c", private: false } };
    const chunk = transcriptChunk(n).id;
    const seen = JSON.stringify([await run("asset_context", { asset: "HLP-B" }, outside), await run("get", { id: n.id }, outside), await run("get", { id: chunk }, outside),
      await run("search", { q: "quokka" }, outside), await run("documents", { q: "quokka" }, outside)]);
    for (const x of [n.id, chunk, "quokka"]) assert.ok(!seen.includes(x), `${x} does not reach an outside process controller`);
    const inside = JSON.stringify(await run("get", { id: chunk }, { ...outside, outside: undefined }));
    assert.ok(inside.includes("quokka"), "inside WaterOS the transcript is there");
  } finally { srv.close(); }
});

test("withdraw archives by default, can delete, and is refused after verify", async () => {
  const sys = system({ perceive: fakePerceive() }), { srv, call, upload } = await serve(sys);
  try {
    const ids = [await upload("audio/wav", "one"), await upload("audio/wav", "two"), await upload("audio/wav", "three")];
    const r = await call("/api/plant/ask", { body: { question: "soft foot again on B", mediaIds: ids } });
    const [a, b, c] = r.json.captured.map((x) => x.noteId);
    // archive, the default
    assert.equal(act(sys, "withdraw_capture", { noteId: a }, "P-029").status, "refused", "only the sender withdraws it");
    assert.equal(act(sys, "withdraw_capture", { noteId: a, mode: "shred" }, "P-028").status, "refused");
    assert.equal(act(sys, "withdraw_capture", { noteId: a }, "P-028").status, "done");
    const na = sys.ont.get(a), ma = sys.ont.get(ids[0]);
    assert.equal(na.state, "withdrawn");
    assert.equal(na.transcript, SAID, "an archived note keeps its transcript");
    assert.equal(ma.state, "archived");
    assert.ok(sys.media.read(ma.sha), "archived bytes are kept");
    assert.equal(sys.ont.get(transcriptChunk(na).id), null, "its transcript leaves search");
    // delete
    const mb = sys.ont.get(ids[1]);
    assert.equal(act(sys, "withdraw_capture", { noteId: b, mode: "delete" }, "P-028").status, "done");
    assert.equal(sys.ont.get(b), null);
    assert.equal(sys.ont.get(ids[1]), null);
    assert.equal(sys.media.read(mb.sha), null, "the bytes go");
    assert.equal(sys.ont.get(`${b}#t01`), null);
    assert.ok(!JSON.stringify(sys.ont.list("Decision")).includes("quokka"), "no decision keeps the words");
    // refused once verified
    assert.equal(act(sys, "verify_knowledge_note", { noteId: c, scope: "asset" }, "P-002").status, "done");
    const late = act(sys, "withdraw_capture", { noteId: c }, "P-028");
    assert.equal(late.status, "refused");
    assert.match(late.reason, /verified/);
    // and an archived one can still be deleted
    assert.equal(act(sys, "withdraw_capture", { noteId: a, mode: "delete" }, "P-028").status, "done");
    assert.equal(sys.ont.get(a), null);
  } finally { srv.close(); }
});

test("withdraw works after a restart", async () => {
  const media = createMediaStore({ dir: tmp() });
  const sys = createSystem({ seed: 7, media, perceive: fakePerceive() }), { srv, call, upload } = await serve(sys);
  let noteId, mediaId;
  try {
    mediaId = await upload("audio/wav", "restart voice");
    noteId = (await call("/api/plant/ask", { body: { question: "soft foot again on B", mediaIds: [mediaId] } })).json.captured[0].noteId;
  } finally { srv.close(); }
  const file = path.join(tmp(), "state.json");
  saveState(file, sys);
  const back = createSystem({ seed: 7, state: loadState(file, 7), media });
  assert.equal(back.ont.get(noteId).status, "candidate");
  const r = act(back, "withdraw_capture", { noteId }, "P-028");
  assert.equal(r.status, "done", r.reason);
  assert.equal(back.ont.get(noteId).state, "withdrawn");
  assert.equal(back.ont.get(mediaId).state, "archived");
});

test('no Gemini and no Claude: the capture is stored as "needs transcript"', async () => {
  const sys = system(), { srv, call, upload } = await serve(sys);
  try {
    const m = await upload("audio/wav", "RIFF voice, nobody to hear it");
    const r = await call("/api/plant/ask", { body: { mediaIds: [m] } });
    assert.equal(r.status, 200, "the ask is still answered");
    assert.ok(r.json.answer.length);
    const n = sys.ont.get(r.json.captured[0].noteId);
    assert.equal(n.status, "candidate");
    assert.equal(n.needsTranscript, true);
    assert.equal(n.transcript, null);
    assert.equal(n.perception, null);
    assert.ok(n.text.length, "the note still says what it is");
    assert.equal(sys.ont.list("Chunk", (c) => c.noteId === n.id).length, 0, "no transcript, no chunk");
  } finally { srv.close(); }
});

test("unverified capture media archives after 90 days", async () => {
  const sys = system({ perceive: fakePerceive() }), { srv, call, upload } = await serve(sys);
  try {
    const ids = [await upload("audio/wav", "old one"), await upload("audio/wav", "old two"), await upload("image/png", "never shared")];
    const r = await call("/api/plant/ask", { body: { question: "soft foot again on B", mediaIds: ids.slice(0, 2) } });
    const [open, kept] = r.json.captured.map((x) => x.noteId);
    assert.equal(act(sys, "verify_knowledge_note", { noteId: kept, scope: "asset" }, "P-002").status, "done");
    const old = new Date(Date.parse(sys.tel.now()) - 90 * 864e5).toISOString();
    for (const id of ids) sys.ont.upsert({ id, type: "Media", at: old });
    srv.tick(24 * 60 + 1);
    assert.equal(sys.ont.get(ids[0]).state, "archived", "an unverified note's media archives");
    assert.equal(sys.ont.get(ids[1]).state, "live", "a verified note's media is kept as evidence");
    assert.equal(sys.ont.get(ids[2]).state, "archived", "media never shared expires too");
    assert.equal(sys.ont.get(open).transcript, SAID, "the note keeps its transcript");
  } finally { srv.close(); }
});

test("every capture is metered once", async () => {
  let fetched = 0;
  const canned = { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ...SEEN, model: undefined }) }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 } }) };
  const fetch = async () => { fetched++; return canned; };
  const sys = system({ perceive: (input, o) => perceive(input, { ...o, env: { WWOS_GEMINI_API_KEY: "test-key-not-real" }, fetch }) });
  const calls = () => sys.ont.list("Spend").reduce((s, x) => s + x.calls, 0);
  const { srv, call, upload } = await serve(sys);
  try {
    const ids = [await upload("audio/wav", "metered one"), await upload("image/jpeg", "metered two")];
    const r = await call("/api/plant/ask", { body: { mediaIds: ids } });
    assert.equal(r.json.captured.length, 2);
    assert.equal(fetched, 2);
    assert.equal(calls(), 2);
    assert.ok(sys.ont.list("Spend")[0].byKind.gemini > 0);
    assert.equal((await call("/api/plant/ask", { body: { mediaIds: [ids[0]] } })).status, 409);
    assert.equal(fetched, 2, "a captured item is never perceived again");
    const m = mediaOf(sys, "P-028", "audio/ogg", "chat voice");
    await sys.channels.inbound("CHN-P-028", "P-028", { text: "", media: [m] });
    assert.equal(fetched, 3);
    assert.equal(calls(), 3);
  } finally { srv.close(); }
});

// Fix round 1: a paused Chat Intake captures nothing and makes no paid perception call, as /api/plant/ask honours it
test("a paused Chat Intake captures nothing and spends nothing", async () => {
  let fetched = 0;
  const canned = { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ...SEEN, model: undefined }) }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 } }) };
  const sys = system({ perceive: (input, o) => perceive(input, { ...o, env: { WWOS_GEMINI_API_KEY: "test-key-not-real" }, fetch: async () => { fetched++; return canned; } }) });
  assert.equal(act(sys, "set_agent_state", { agent: "Chat Intake", state: "paused" }, "P-003").status, "done");
  const m = mediaOf(sys, "P-028", "audio/ogg", "paused voice");
  const out = await sys.channels.inbound("CHN-P-028", "P-028", { text: "", media: [m] });
  assert.equal(sys.ont.get(out.runId).status, "skipped");
  assert.equal(sys.ont.list("KnowledgeNote", (x) => x.mediaIds?.includes(m)).length, 0, "no note");
  assert.equal(fetched, 0, "no perception call");
  assert.equal(sys.ont.list("Spend").length, 0, "no Spend row");
  assert.equal(sys.ont.get(m).noteId, undefined);
});

// Fix round 1: a group capture is never silent; the sender is told, with the note id to withdraw it, one-to-one
test("a media message in a group is captured and the sender is told one-to-one", async () => {
  const sys = system({ perceive: fakePerceive() });
  const m = mediaOf(sys, "P-004", "image/jpeg", "a group photo");
  const out = await sys.channels.inbound("CHN-GRP-CL4", "P-004", { text: "", media: [m] });
  assert.notEqual(out.outcome, "dropped");
  const n = sys.ont.list("KnowledgeNote", (x) => x.mediaIds?.includes(m))[0];
  assert.ok(n, "a candidate note");
  assert.equal(n.status, "candidate");
  assert.equal(sys.ont.list("Message", (x) => x.channelId === "CHN-GRP-CL4" && x.direction === "out" && x.sentBy === "Chat Intake").length, 0, "the group stays quiet");
  const told = sys.ont.list("Message", (x) => x.channelId === "CHN-P-004" && x.direction === "out");
  assert.equal(told.length, 1, "the sender is told in their own chat");
  assert.ok(told[0].text.includes(NOTICE));
  assert.ok(told[0].text.includes(n.id), "with the note id to withdraw it");
  assert.equal(act(sys, "withdraw_capture", { noteId: n.id }, "P-004").status, "done", "and can withdraw it");
});

// Fix round 2: Chat Intake's add_knowledge_note switch governs its captures, before the paid perception call
test("Chat Intake with add_knowledge_note turned off captures nothing and perceives nothing", async () => {
  const calls = [], sys = system({ perceive: fakePerceive(calls) });
  assert.equal(act(sys, "set_tool_enabled", { agent: "Chat Intake", action: "add_knowledge_note", enabled: false }, "P-003").status, "done");
  const m = mediaOf(sys, "P-028", "audio/ogg", "tool off voice");
  const out = await sys.channels.inbound("CHN-P-028", "P-028", { text: "", media: [m] });
  assert.notEqual(out.outcome, "dropped");
  assert.equal(sys.ont.list("KnowledgeNote", (x) => x.mediaIds?.includes(m)).length, 0, "no note");
  assert.equal(calls.length, 0, "no perception call");
  assert.equal(sys.ont.get(m).noteId, undefined);
});

// Fix round 2: a capture never widens the Media's level; with no asset to zone it, a manager's capture stays at manager
test("a manager's capture with no asset tag is not in a technician's view, nor is its Chunk", () => {
  const sys = system();
  const m = mediaOf(sys, "P-001", "audio/ogg", "a manager voice note");
  const r = act(sys, "capture_knowledge", { mediaIds: [m], contributorId: "P-001", perception: { ...SEEN, assetTags: [] } }, "P-001");
  assert.equal(r.status, "done");
  const n = sys.ont.get(r.decision.objects[0]), ch = sys.ont.get(transcriptChunk(n).id);
  assert.equal(n.assetId, null);
  assert.ok(ch, "a transcript Chunk");
  const tech = sys.ont.view(as(sys, "P-028"));
  assert.equal(tech.get(n.id), null, "the note is above a technician");
  assert.equal(tech.get(ch.id), null, "and so is its Chunk");
  assert.ok(sys.ont.view(as(sys, "P-001")).get(n.id), "the manager still sees it");
});
