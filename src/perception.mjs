// Perception for capture (floor story design §3): Gemini reads a voice note, photo or PDF over REST (no SDK) into strict
// JSON. Two routes: the Gemini API with a key (development) or Vertex AI in Google's `eu` multi-region with the Cloud Run
// service account's token (ruling 3; processing crosses the border under the s72 disclosure, the media stays in South
// Africa). With Gemini off, an image or PDF falls back to Claude vision with the same schema; audio returns null, and
// the capture is kept as "needs a transcript". Fields the model is unsure of are named in `uncertain`, never filled in.
// Endpoints (checked 2026-11-22): https://aistudio.google.com/api-reference/generate-content and
// https://docs.cloud.google.com/vertex-ai/generative-ai/docs/learn/locations
import { askClaude, llmEnabled, llmModel } from "@novatek/core/llm.mjs";
import { costOf, geminiCostOf } from "@novatek/core/spend.mjs";

const strings = { type: "array", items: { type: "string" } };
export const PERCEPTION_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["transcript", "language", "assetTags", "observations", "readings", "uncertain"],
  properties: {
    transcript: { type: "string" }, language: { type: "string" }, assetTags: strings, observations: strings,
    readings: { type: "array", items: { type: "object", additionalProperties: false, required: ["what", "value", "unit"], properties: { what: { type: "string" }, value: { type: "number" }, unit: { type: "string" } } } },
    uncertain: strings
  }
};

const SYSTEM = `You read a field capture from a water treatment works: a voice note, a photo or a document. Answer only JSON matching this schema: ${JSON.stringify(PERCEPTION_SCHEMA)}.
transcript: the speech word for word, or the text you can read; empty if there is none. language: a BCP 47 tag such as en-ZA.
assetTags: plant tags exactly as written or said (for example HLP-B). observations: short plain statements of what is shown or said.
readings: only values you can read or hear clearly, as numbers with their units.
Never guess: anything you cannot read or hear clearly goes in uncertain by name and nowhere else.`;

export function geminiProvider(env = process.env) {
  if (env.WWOS_GEMINI_PROVIDER === "vertex" && env.WWOS_VERTEX_PROJECT) return "vertex";
  return env.WWOS_GEMINI_API_KEY ? "apikey" : null;
}
export const geminiModel = (env = process.env) => env.WWOS_GEMINI_MODEL || "gemini-4-hydrogen";

// a multi-region (eu, us) has its own host; a region such as europe-west4 is <region>-aiplatform
const vertexHost = (loc) => (["eu", "us"].includes(loc) ? `aiplatform.${loc}.rep.googleapis.com` : loc === "global" ? "aiplatform.googleapis.com" : `${loc}-aiplatform.googleapis.com`);
const METADATA_TOKEN = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";

// Keeps only what fits the schema. A reading without a finite number is not a reading: it is named uncertain.
function strict(out, model) {
  if (!out || typeof out !== "object" || Array.isArray(out)) return null;
  const list = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()) : []);
  const uncertain = list(out.uncertain), readings = [];
  for (const r of Array.isArray(out.readings) ? out.readings : []) {
    if (!r || typeof r.what !== "string" || !r.what.trim()) continue;
    if (typeof r.value === "number" && Number.isFinite(r.value) && typeof r.unit === "string") readings.push({ what: r.what.trim(), value: r.value, unit: r.unit.trim() });
    else if (!uncertain.includes(r.what.trim())) uncertain.push(r.what.trim());
  }
  return { transcript: typeof out.transcript === "string" ? out.transcript.trim() : "", language: typeof out.language === "string" && out.language.trim() ? out.language.trim() : null, assetTags: list(out.assetTags), observations: list(out.observations), readings, uncertain, model };
}
const parse = (text, model) => { try { return strict(JSON.parse(String(text ?? "").trim().replace(/^```(json)?|```$/g, "")), model); } catch { return null; } };

async function viaGemini({ contentType, contentBase64 }, env, fetch, meter) {
  const provider = geminiProvider(env), model = geminiModel(env);
  let url, headers = { "content-type": "application/json" };
  if (provider === "apikey") {
    url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    headers["x-goog-api-key"] = env.WWOS_GEMINI_API_KEY;
  } else {
    const loc = env.WWOS_GEMINI_LOCATION || "eu";
    url = `https://${vertexHost(loc)}/v1/projects/${env.WWOS_VERTEX_PROJECT}/locations/${loc}/publishers/google/models/${model}:generateContent`;
    // shortcut: a fresh metadata token per call; cache it until expiry if perception volume grows
    const t = await fetch(METADATA_TOKEN, { headers: { "Metadata-Flavor": "Google" } });
    if (!t.ok) throw new Error(`metadata token ${t.status}`);
    headers.authorization = `Bearer ${(await t.json()).access_token}`;
  }
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify({
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: "user", parts: [{ inlineData: { mimeType: contentType, data: contentBase64 } }, { text: "Read this capture." }] }],
    generationConfig: { responseMimeType: "application/json", responseJsonSchema: PERCEPTION_SCHEMA }
  }) });
  // the status only: an error body can echo the request
  if (!res.ok) throw new Error(`Gemini ${res.status}`);
  const j = await res.json();
  meter?.record({ kind: "gemini", usd: geminiCostOf(j.usageMetadata, model) });
  return parse((j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join(""), model);
}

// claude: a first-party-shaped client for tests (the Site Agent's hook); otherwise the configured provider's.
// meter: { allow(kind), record({ kind, usd }) }, the product spend meter or the live harness's; refused means null.
export async function perceive({ contentType, contentBase64 } = {}, { env = process.env, fetch = globalThis.fetch, meter = null, claude = null } = {}) {
  if (geminiProvider(env)) {
    if (meter && !meter.allow("gemini")) return null;
    try { return await viaGemini({ contentType, contentBase64 }, env, fetch, meter); }
    catch (e) { console.warn(`[perception] ${String(e?.message).slice(0, 200)}; the capture needs a transcript`); return null; }
  }
  const doc = contentType === "application/pdf";
  if (!(doc || /^image\//.test(String(contentType))) || !(claude || llmEnabled(env))) return null;
  if (meter && !meter.allow("claude")) return null;
  const text = await askClaude({
    system: SYSTEM, client: claude, env,
    content: [{ type: doc ? "document" : "image", source: { type: "base64", media_type: contentType, data: contentBase64 } }, { type: "text", text: "Read this capture." }],
    onUsage: (u) => meter?.record({ kind: "claude", usd: costOf(u) })
  });
  return parse(text, llmModel(env));
}
