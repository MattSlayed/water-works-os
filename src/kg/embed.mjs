// Text to vectors for semantic search (floor story design §4). EmbeddingGemma 2, self-hosted at WWOS_EMBED_URL
// (POST {inputs: string[]} -> number[][]); unset, a deterministic word-hash embedding, for tests and for a site without one.
import { searchWords } from "../ontology.mjs";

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
