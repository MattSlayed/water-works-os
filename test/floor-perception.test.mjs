// Capture's first half (floor story plan, Task 4): media stored by content hash in South Africa, an upload route that
// never returns bytes, a raw route for the contributor and a verifying engineer only, Gemini perception over REST, and
// the meters that stop paid calls at their caps.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { createMediaStore, MAX_MEDIA_BYTES, MEDIA_TYPES } from "../src/media.mjs";
import { perceive, geminiProvider, geminiModel, PERCEPTION_SCHEMA } from "../src/perception.mjs";
import { createSpend } from "@novatek/core/spend.mjs";
import { createGeminiMeter, geminiCostOf } from "../scripts/live/meter.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER", "WWOS_GEMINI_API_KEY", "WWOS_GEMINI_PROVIDER", "WWOS_EMBED_URL"]) delete process.env[k];

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "media-"));
const WAV = Buffer.from("RIFF0000WAVEfmt a voice note").toString("base64");
const JPG = Buffer.from("a gauge photo").toString("base64");
const API = { WWOS_GEMINI_API_KEY: "test-key-not-real" };
const canned = (obj, usageMetadata = { promptTokenCount: 1000, candidatesTokenCount: 200 }) =>
  ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }], usageMetadata }) });
const SEEN = { transcript: "HLP-B soft foot on the drive end again", language: "en-ZA", assetTags: ["HLP-B"], observations: ["shim pack loose"], readings: [{ what: "vibration", value: 7.1, unit: "mm/s" }], uncertain: [] };
const fakeClaude = (out, calls = []) => ({ calls, beta: { messages: { create: async (req) => { calls.push(req); return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(out) }], usage: { input_tokens: 10, output_tokens: 10 } }; } } } });

const serve = async (sys, opts) => {
  const srv = createServer(sys, opts);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (p, { as = "P-028", method = "GET", body } = {}) => {
    const res = await fetch(base + p, { method, headers: { "content-type": "application/json", "x-acting-user": as }, body: body ? JSON.stringify(body) : undefined });
    return res;
  };
  return { srv, call };
};

test("put/read round-trips by sha and refuses an unknown type or an over-size file", () => {
  const dir = tmp(), store = createMediaStore({ dir });
  const bytes = Buffer.from("a photo of the HLP-B coupling");
  const { sha, size } = store.put({ contentType: "image/png", contentBase64: bytes.toString("base64"), name: "p.png" });
  assert.equal(sha, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(size, bytes.length);
  assert.deepEqual(store.read(sha), bytes);
  assert.deepEqual(fs.readdirSync(dir), [sha], "named by its hash, no temporary file left");
  assert.equal(store.read("0".repeat(64)), null);
  assert.equal(store.read("../../package.json"), null, "only a sha names a file");
  assert.ok(MEDIA_TYPES.includes("audio/wav") && MEDIA_TYPES.includes("application/pdf"));
  assert.throws(() => store.put({ contentType: "text/html", contentBase64: bytes.toString("base64") }), (e) => e.status === 415);
  assert.throws(() => store.put({ contentType: "image/png", contentBase64: "not base64 at all!" }), (e) => e.status === 400);
  assert.throws(() => store.put({ contentType: "image/png", contentBase64: Buffer.alloc(MAX_MEDIA_BYTES + 1).toString("base64") }), (e) => e.status === 413);
  store.remove(sha);
  assert.equal(store.read(sha), null);
});

test("perceive builds the Gemini API request and parses strict JSON", async () => {
  let seen;
  const fetch = async (url, init) => { seen = { url, init, body: JSON.parse(init.body) }; return canned(SEEN); };
  const p = await perceive({ contentType: "audio/wav", contentBase64: WAV }, { env: API, fetch });
  assert.match(seen.url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-4-hydrogen:generateContent$/);
  assert.equal(seen.init.method, "POST");
  assert.equal(seen.init.headers["x-goog-api-key"], "test-key-not-real", "the key goes in a header, never the URL");
  const part = seen.body.contents[0].parts.find((x) => x.inlineData);
  assert.equal(part.inlineData.mimeType, "audio/wav");
  assert.equal(part.inlineData.data, WAV);
  assert.equal(seen.body.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(seen.body.generationConfig.responseJsonSchema, PERCEPTION_SCHEMA);
  assert.equal(p.transcript, SEEN.transcript);
  assert.deepEqual(p.assetTags, ["HLP-B"]);
  assert.deepEqual(p.readings, [{ what: "vibration", value: 7.1, unit: "mm/s" }]);
  assert.equal(p.model, "gemini-4-hydrogen");
  assert.equal(geminiModel({ WWOS_GEMINI_MODEL: "gemini-4-neon" }), "gemini-4-neon");
});

test("perceive marks unsure fields uncertain and never invents", async () => {
  const fetch = async () => canned({ transcript: "the gauge on the pump", language: "en", assetTags: [], observations: [], uncertain: ["gauge value"] });
  const p = await perceive({ contentType: "image/jpeg", contentBase64: JPG }, { env: API, fetch });
  assert.deepEqual(p.readings, [], "no readings in the answer, none in the result");
  assert.deepEqual(p.uncertain, ["gauge value"]);
  // a reading with no number is not kept as one: it is named uncertain
  const q = await perceive({ contentType: "image/jpeg", contentBase64: JPG }, { env: API, fetch: async () => canned({ ...SEEN, readings: [{ what: "pressure", value: "about 3", unit: "bar" }] }) });
  assert.deepEqual(q.readings, []);
  assert.deepEqual(q.uncertain, ["pressure"]);
  assert.equal(await perceive({ contentType: "image/jpeg", contentBase64: JPG }, { env: API, fetch: async () => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "not json" }] } }] }) }) }), null);
  assert.equal(await perceive({ contentType: "image/jpeg", contentBase64: JPG }, { env: API, fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }) }), null, "Gemini down: needs a transcript");
});

test("no provider: audio returns null, an image falls back to Claude", async () => {
  const fetch = async () => assert.fail("no Gemini without a provider");
  const claude = fakeClaude({ ...SEEN, transcript: "" });
  assert.equal(geminiProvider({}), null);
  assert.equal(await perceive({ contentType: "audio/wav", contentBase64: WAV }, { env: {}, fetch, claude }), null);
  assert.equal(claude.calls.length, 0, "audio never goes to Claude");
  const p = await perceive({ contentType: "image/jpeg", contentBase64: JPG }, { env: {}, fetch, claude });
  assert.deepEqual(p.assetTags, ["HLP-B"]);
  assert.equal(p.model, "claude-opus-5-5");
  const block = claude.calls[0].messages[0].content[0];
  assert.equal(block.type, "image");
  assert.equal(block.source.media_type, "image/jpeg");
  assert.equal(block.source.data, JPG);
  await perceive({ contentType: "application/pdf", contentBase64: JPG }, { env: {}, fetch, claude });
  assert.equal(claude.calls[1].messages[0].content[0].type, "document");
  assert.equal(await perceive({ contentType: "image/jpeg", contentBase64: JPG }, { env: {}, fetch }), null, "neither Gemini nor Claude: null");
});

test("vertex mode uses the eu location", async () => {
  const env = { WWOS_GEMINI_PROVIDER: "vertex", WWOS_VERTEX_PROJECT: "proj-x" };
  assert.equal(geminiProvider(env), "vertex");
  assert.equal(geminiProvider({ WWOS_GEMINI_PROVIDER: "vertex" }), null, "vertex needs a project");
  const urls = [];
  let gen;
  const fetch = async (url, init) => {
    urls.push(url);
    if (url.startsWith("http://metadata.google.internal/")) { assert.equal(init.headers["Metadata-Flavor"], "Google"); return { ok: true, status: 200, json: async () => ({ access_token: "tok-1" }) }; }
    gen = { url, init };
    return canned(SEEN);
  };
  const p = await perceive({ contentType: "audio/wav", contentBase64: WAV }, { env, fetch });
  assert.ok(gen.url.includes("/locations/eu/"));
  assert.equal(gen.url, "https://aiplatform.eu.rep.googleapis.com/v1/projects/proj-x/locations/eu/publishers/google/models/gemini-4-hydrogen:generateContent");
  assert.equal(gen.init.headers.authorization, "Bearer tok-1");
  assert.deepEqual(p.assetTags, ["HLP-B"]);
});

test("the upload route accepts a 5 MB base64 photo and returns a Media object without bytes", async () => {
  const dir = tmp(), sys = createSystem({ seed: 7 });
  const { srv, call } = await serve(sys, { media: createMediaStore({ dir }) });
  try {
    const photo = Buffer.alloc(5e6, 7);
    const res = await call("/api/media", { method: "POST", body: { contentType: "image/jpeg", contentBase64: photo.toString("base64"), name: "hlp-b.jpg" } });
    assert.equal(res.status, 200);
    const text = await res.text(), m = JSON.parse(text);
    assert.ok(text.length < 2000, "no bytes in the answer");
    assert.match(m.id, /^MED-\d{5}$/);
    assert.equal(m.type, "Media");
    assert.equal(m.size, 5e6);
    assert.equal(m.contentType, "image/jpeg");
    assert.equal(m.name, "hlp-b.jpg");
    assert.equal(m.contributorId, "P-028");
    assert.equal(m.state, "live");
    assert.equal(m.sha, createHash("sha256").update(photo).digest("hex"));
    for (const k of ["contentBase64", "bytes", "url", "data"]) assert.ok(!(k in m) && !(k in sys.ont.get(m.id)), `no ${k}`);
    assert.ok(fs.existsSync(path.join(dir, m.sha)), "the bytes are on disk, named by hash");
    assert.ok(sys.audit.all().some((r) => r.ref === m.id && r.action === "upload_media"), "an audit row");
    const bad = await call("/api/media", { method: "POST", body: { contentType: "text/html", contentBase64: "PGI+", name: "x.html" } });
    assert.equal(bad.status, 415);
  } finally { srv.close(); }
});

test("the raw route serves the contributor and a verifying engineer, and 404s an operator", async () => {
  const dir = tmp(), sys = createSystem({ seed: 7 });
  const { srv, call } = await serve(sys, { media: createMediaStore({ dir }) });
  try {
    const voice = Buffer.from("RIFF a millwright talking about HLP-B");
    const m = await (await call("/api/media", { method: "POST", body: { contentType: "audio/wav", contentBase64: voice.toString("base64"), name: "note.wav" } })).json();
    const raw = (as) => call(`/api/media/${m.id}/raw`, { as });
    const mine = await raw("P-028");
    assert.equal(mine.status, 200);
    assert.equal(mine.headers.get("content-type"), "audio/wav");
    assert.deepEqual(Buffer.from(await mine.arrayBuffer()), voice);
    assert.equal((await raw("P-002")).status, 404, "an engineer with no note to verify cannot play it");
    const hlpB = sys.ont.list("Asset", (a) => a.positionTag === "HLP-B")[0];
    const r = sys.actions.invoke({ action: "add_knowledge_note", params: { text: "Soft foot again on HLP-B", assetId: hlpB.id }, actor: { kind: "person", id: "P-028", clearance: "technician" } });
    assert.equal(r.status, "done");
    sys.ont.upsert({ id: m.id, type: "Media", noteId: r.decision.objects[0] });
    assert.equal((await raw("P-002")).status, 200, "the engineer who can see the note verifies it");
    assert.equal((await raw("P-012")).status, 404, "an operator reads the transcript, never the recording");
    assert.equal((await raw("P-029")).status, 404, "another millwright neither");
    assert.equal((await call(`/api/media/${m.id}/raw?level=technician`, { as: "P-002" })).status, 404, "a capped view is below engineer");
    assert.equal((await call("/api/media/MED-99999/raw", { as: "P-028" })).status, 404);
  } finally { srv.close(); }
});

test("the raw route never serves a verifier below the Media record's own clearance", async () => {
  const dir = tmp(), sys = createSystem({ seed: 7 });
  const { srv, call } = await serve(sys, { media: createMediaStore({ dir }) });
  try {
    const m = await (await call("/api/media", { as: "P-001", method: "POST", body: { contentType: "audio/wav", contentBase64: WAV, name: "mgr.wav" } })).json();
    assert.equal(sys.ont.get(m.id).minClearance, "manager");
    const hlpB = sys.ont.list("Asset", (a) => a.positionTag === "HLP-B")[0];
    const r = sys.actions.invoke({ action: "add_knowledge_note", params: { text: "Soft foot again on HLP-B", assetId: hlpB.id }, actor: { kind: "person", id: "P-028", clearance: "technician" } });
    sys.ont.upsert({ id: m.id, type: "Media", noteId: r.decision.objects[0] });
    const raw = (as) => call(`/api/media/${m.id}/raw`, { as });
    assert.equal((await raw("P-001")).status, 200, "the manager who made it");
    assert.equal((await raw("P-002")).status, 404, "an engineer who sees the note still cannot get manager-cleared bytes");
    sys.ont.upsert({ id: m.id, type: "Media", minClearance: "engineer" });
    assert.equal((await raw("P-002")).status, 200, "once the record's clearance is aligned with the note, the engineer verifies it");
  } finally { srv.close(); }
});

test("the Gemini meter refuses at the cap before calling fetch", async () => {
  const spendFile = path.join(tmp(), "spend.json");
  fs.writeFileSync(spendFile, JSON.stringify({ total: 0, rounds: { 4: 1 }, calls: [] }));
  const meter = createGeminiMeter({ spendFile, round: 4 });
  assert.equal(await perceive({ contentType: "audio/wav", contentBase64: WAV }, { env: API, fetch: async () => assert.fail("must not call"), meter }), null);
  assert.equal(meter.budgetStopped, true);
  // a call under the cap is priced at Hydrogen rates and kept in the same spend file
  assert.equal(geminiCostOf({ promptTokenCount: 1e6 }, "gemini-4-hydrogen"), 1.5);
  assert.equal(geminiCostOf({ candidatesTokenCount: 5e5, thoughtsTokenCount: 5e5 }, "gemini-4-hydrogen"), 7.5);
  const m5 = createGeminiMeter({ spendFile, round: 5 });
  await perceive({ contentType: "audio/wav", contentBase64: WAV }, { env: API, fetch: async () => canned(SEEN, { promptTokenCount: 1e5, candidatesTokenCount: 1e4 }), meter: m5 });
  const s = JSON.parse(fs.readFileSync(spendFile, "utf8"));
  assert.equal(s.rounds[5], 0.225);
  assert.equal(s.total, 0.225);
  assert.equal(s.calls.at(-1).kind, "gemini");
});

test("the product spend meter stops paid calls at the monthly cap and the ask still answers deterministically", async () => {
  const sys = createSystem({ seed: 7 });
  const spend = createSpend({ ont: sys.ont, capUsd: 1 });
  const month = new Date().toISOString().slice(0, 7);
  assert.equal(spend.allow("claude"), true);
  spend.record({ kind: "gemini", usd: 0.6 });
  spend.record({ kind: "claude", usd: 0.5 });
  assert.deepEqual(spend.month(), { usd: 1.1, cap: 1 });
  assert.equal(spend.allow("gemini"), false);
  const o = sys.ont.get(`SPD-${month}`);
  assert.equal(o.type, "Spend");
  assert.equal(o.minClearance, "manager");
  assert.deepEqual(Object.keys(o).filter((k) => k !== "prov").sort(), ["at", "byKind", "calls", "id", "minClearance", "month", "type", "usd"], "totals only");
  assert.equal(await perceive({ contentType: "audio/wav", contentBase64: WAV }, { env: API, fetch: async () => assert.fail("must not call"), meter: spend }), null);

  // the server's Site Agent checks the same meter: at the cap it answers without calling Claude
  const sys2 = createSystem({ seed: 7 });
  let calls = 0;
  const client = { beta: { messages: { create: async () => { calls++; return { stop_reason: "end_turn", content: [{ type: "text", text: "From Claude." }], usage: { input_tokens: 1000, output_tokens: 100 } }; } } } };
  const { srv, call } = await serve(sys2, { siteAgentClient: client, media: createMediaStore({ dir: tmp() }) });
  try {
    const ok = await (await call("/api/plant/ask", { as: "P-001", method: "POST", body: { question: "How is HLP-B?" } })).json();
    assert.equal(ok.model, true);
    assert.equal(calls, 1);
    assert.ok(sys2.spend.month().usd > 0, "the Claude call was metered");
    sys2.spend.record({ kind: "claude", usd: sys2.spend.month().cap });
    const r = await call("/api/plant/ask", { as: "P-001", method: "POST", body: { question: "How is HLP-B?" } });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.model, false);
    assert.ok(j.answer);
    assert.equal(calls, 1, "no paid call past the cap");
  } finally { srv.close(); }
});
