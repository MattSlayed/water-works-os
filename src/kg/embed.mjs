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
