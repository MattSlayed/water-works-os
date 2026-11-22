// The semantic index (floor story design §4): one vector per searchable KG object, in a Map beside the ontology, never in
// it, so a vector is never saved, streamed or returned. Who may see a hit is the caller's view at query time, checked
// before any scoring, so a clearance or audience raised after indexing hides the object at once, with no re-embed.
// The index writes nothing to the ontology: it only listens (a change marks the object, a remove deletes its vector).
import { createHash } from "node:crypto";

export const INDEXED = ["KnowledgeNote", "Chunk", "Finding", "Rollup", "Pattern", "Document"];
// the searchable text, and only it, decides the srcHash: a change to any other field (a clearance, a review) re-embeds nothing
const textOf = (o) => [o.title, o.name, o.heading, o.label, o.text].filter((x) => typeof x === "string" && x).join("\n");
const hashOf = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const unit = (v) => { const n = Math.hypot(...v); return n ? v.map((x) => x / n) : v; };
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * (b[i] || 0); return s; };
const BATCH = 64;

export function createIndex({ ont, embedder, types = INDEXED }) {
  const kinds = new Set(types), vectors = new Map(), dirty = new Set();
  let all = true, busy = null;
  ont.on((e) => {
    if (e.kind === "remove") { vectors.delete(e.id); dirty.delete(e.id); }
    else if (e.kind === "upsert") { if (kinds.has(e.type)) dirty.add(e.id); else vectors.delete(e.id); }
  });
  // embeds whatever changed since the last run (everything, the first time); a failed batch stays marked for the next run
  async function run() {
    while (all || dirty.size) {
      const ids = all ? ont.list(null, (o) => kinds.has(o.type)).map((o) => o.id) : [...dirty];
      const wasAll = all;
      all = false; ids.forEach((id) => dirty.delete(id));
      const todo = [];
      for (const id of ids) {
        const o = ont.get(id), text = o && kinds.has(o.type) ? textOf(o) : "";
        if (!text) { vectors.delete(id); continue; }
        const srcHash = hashOf(text);
        if (vectors.get(id)?.srcHash !== srcHash) todo.push({ id, text, srcHash });
      }
      for (let i = 0; i < todo.length; i += BATCH) {
        const part = todo.slice(i, i + BATCH);
        let vs;
        try { vs = await embedder.embed(part.map((t) => t.text)); } catch (err) { if (wasAll) all = true; else todo.slice(i).forEach((t) => dirty.add(t.id)); throw err; }
        part.forEach((t, j) => vectors.set(t.id, { vector: unit(vs[j]), model: embedder.model, srcHash: t.srcHash }));
      }
    }
  }
  const refresh = () => (busy ??= run().finally(() => { busy = null; }));
  return {
    refresh,
    // view: anything with get(id) that answers null for what the viewer may not see (the search tool passes its sees())
    async query(view, q, k = 20) {
      await refresh();
      const [qv] = await embedder.embed([String(q)]), u = unit(qv), hits = [];
      for (const [id, r] of vectors) if (view.get(id)) hits.push({ id, score: Math.round(dot(u, r.vector) * 100) / 100 });
      return hits.sort((a, b) => b.score - a.score).slice(0, k);
    },
    // two indexed objects' similarity, a score only (the plant dream's duplicates); null until both are embedded by one model
    similarity(a, b) { const x = vectors.get(a), y = vectors.get(b); return x && y && x.model === y.model ? Math.round(dot(x.vector, y.vector) * 100) / 100 : null; },
    size: () => vectors.size,
    srcHashOf: (id) => vectors.get(id)?.srcHash ?? null
  };
}
