// Text to vectors for semantic search (floor story design §4). EmbeddingGemma 2, self-hosted at WWOS_EMBED_URL
// (POST {inputs: string[]} -> number[][]); unset, a deterministic word-hash embedding, for tests and for a site without one.
import { searchWords } from "../ontology.mjs";

// Sentence embeddings for the documents tool's semantic fallback, computed in-process so no plant text leaves the machine.
// nomic-embed-text is the model the 2026-11-28 Cognee spike measured (paraphrase hit@5 6/6 vs lexical 0/6).
// embed(texts, "query" | "document") -> unit vectors, or null when the model cannot load (documents then stays lexical).
export function localEmbedder({ model = "nomic-ai/nomic-embed-text-v1.5", log = console.error } = {}) {
  let pipe = null;
  const cache = new Map(); // document text -> vector; passages rarely change, so each is embedded once
  const load = () => (pipe ??= import("@huggingface/transformers")
    // one thread: under a CPU quota (Cloud Run, 1 vCPU) onnxruntime still sees every host core and thrashed 10x slower
    .then(({ pipeline }) => pipeline("feature-extraction", model, { dtype: "q8", session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 } }))
    .catch((e) => { log(`semantic search off: ${String(e?.message).slice(0, 160)}`); return null; }));
  const run = async (fe, texts) => (await fe(texts, { pooling: "mean", normalize: true })).tolist();
  return async (texts, kind) => {
    const fe = await load();
    if (!fe) return null;
    if (kind === "query") return run(fe, texts.map((t) => `search_query: ${t}`));
    const todo = [...new Set(texts.filter((t) => !cache.has(t)))];
    // one at a time: batching pads every passage to the longest and took RSS from about 0.4 GB to 3.7 GB (Cloud Run has 1 GiB)
    for (const t of todo) cache.set(t, (await run(fe, [`search_document: ${t}`]))[0]);
    return texts.map((t) => cache.get(t));
  };
}

export const cosine = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0); // both unit vectors

const unit = (v) => { const n = Math.hypot(...v); return n ? v.map((x) => x / n) : v; };
const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return h; };

// each search word (stemmed as the lexical search stems it) counts into one of dims buckets, then the vector is normalised
export function hashEmbed(text, dims = 256) {
  const v = new Array(dims).fill(0);
  for (const w of searchWords(text)) v[fnv(w) % dims] += 1;
  return unit(v);
}

export function createEmbedder(env = process.env, { fetch = globalThis.fetch } = {}) {
  const url = env.WWOS_EMBED_URL;
  if (!url) return { model: "hash-256", dims: 256, embed: async (texts) => texts.map((t) => hashEmbed(t)) };
  const dims = 768;
  return {
    model: "embeddinggemma-2", dims,
    async embed(texts) {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ inputs: texts }), signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`embedder answered ${r.status}`);
      const out = await r.json();
      // the embedder is a separate process: anything but one full vector per input is refused, never half-used
      if (!Array.isArray(out) || out.length !== texts.length || out.some((v) => !Array.isArray(v) || v.length !== dims || v.some((x) => typeof x !== "number"))) throw new Error("embedder returned no vectors");
      return out;
    }
  };
}
