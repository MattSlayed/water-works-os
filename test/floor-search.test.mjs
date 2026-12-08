// Semantic recall (floor story plan, Task 6): the search tool finds notes close in meaning to the question, among only
// what the viewer may see, filtered before any scoring, so a hidden object never shows in results, scores or counts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { createOntology } from "@novatek/core/ontology.mjs";
import { snapshotOf } from "../src/state.mjs";
import { createKgTools, viewFor } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { createIndex } from "@novatek/core/kg/index.mjs";
import { createEmbedder, hashEmbed } from "@novatek/core/kg/embed.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER", "WWOS_GEMINI_API_KEY", "WWOS_GEMINI_PROVIDER", "WWOS_EMBED_URL"]) delete process.env[k];

const sys = createSystem({ seed: 7 });
const crosswalk = JSON.parse(readFileSync(new URL("../packages/packs/water/data/crosswalk.json", import.meta.url), "utf8"));
const kit = (s, index = s.index) => createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel, crosswalk, index });
const tools = kit(sys);
const search = (input, viewer, ts = tools) => ts.find((t) => t.name === "search").run(input, viewer);
const as = (id, outside = false) => { const p = sys.ont.get(id); return { id, kind: "person", role: p.role, clearance: p.clearance, ...(outside && { outside: { clientId: "c", private: false } }) }; };
const ids = (r) => r.items.map((i) => i.id);
const ROCK = "pump rocks on its base after a start";
sys.ont.upsert({ id: "KN-ROCK", type: "KnowledgeNote", text: "Rocks on the base when it starts: soft foot under the motor.", status: "stable", verified: [{ by: "P-002", at: "2026-11-01" }] });
// holds every word of the question, so word matching keeps it alone and drops the partial hits
sys.ont.upsert({ id: "KN-BOLTS", type: "KnowledgeNote", text: "Pump rocks on its base after a start: the hold-down bolts were loose.", status: "stable", verified: [{ by: "P-002", at: "2026-11-01" }] });

// close in meaning to the leak test's phrases, and each hidden from some of its personas: by clearance, zone, audience, candidacy
const HIDDEN = [
  { id: "KN-MGR", minClearance: "manager", text: "Pump rocks on the base after a start; bearing temperature climbs. Chlorine dosing pump vibration." },
  { id: "KN-Z06", zoneId: "Z06", text: "Chlorine dosing valve leak at the chlorinator; motor alignment off, soft foot under the motor." },
  { id: "KN-AUD", audience: ["P-001"], text: "Filter backwash sludge; pump vibration after backwash; valve leak on the sludge line." },
  { id: "KN-CAND2", status: "candidate", verified: null, text: "Invoice from the stores for shims; soft foot under the motor; motor alignment redone." }
];
for (const o of HIDDEN) sys.ont.upsert({ type: "KnowledgeNote", status: "stable", verified: [{ by: "P-002" }], ...o });

test(`"${ROCK}" finds the soft-foot note`, async () => {
  const op = as("P-043"), lexical = ids(await search({ q: ROCK, semantic: false }, op));
  assert.ok(lexical.includes("KN-BOLTS") && !lexical.includes("KN-ROCK"), `word matching alone misses it: ${lexical}`);
  const r = await search({ q: ROCK }, op);
  assert.ok(ids(r).includes("KN-ROCK"), JSON.stringify(r.items.slice(0, 5)));
  const hit = r.items.find((i) => i.id === "KN-ROCK");
  assert.deepEqual(Object.keys(hit).sort(), ["cite", "id", "label", "score", "type"], "the result keeps its shape");
});

// the same search over an ontology holding only what the viewer sees: hidden objects must change nothing. What the KG
// tools let a viewer read is narrower than the view (R2, private types): the get tool decides it for the indexed types
const INDEXED = new Set(["KnowledgeNote", "Chunk", "Finding", "Rollup", "Pattern", "Document"]);
const visibleOnly = async (v) => {
  const view = sys.ont.view(v), get = tools.find((t) => t.name === "get"), objects = [];
  for (const o of sys.ont.list(null)) if (view.get(o.id) && (!INDEXED.has(o.type) || (await get.run({ id: o.id }, v)).found)) objects.push({ ...o });
  const ont = createOntology({ objects }), s = { ont, tel: sys.tel };
  return kit(s, createIndex({ ont, embedder: createEmbedder({}) }));
};
const PHRASES = [ROCK, "soft foot under the motor", "chlorine dosing", "bearing temperature", "filter backwash", "valve leak", "pump vibration", "invoice from the stores", "motor alignment", "sludge"];

test("no hidden object in results, scores or counts for any persona", async () => {
  // the hidden notes do rank for those cleared to see them, so the comparison below has something to catch
  const found = async (v) => new Set((await Promise.all(PHRASES.map((q) => search({ q }, v)))).flatMap(ids));
  const mgr = await found(as("P-001")), inside = await found(as("P-012"));
  for (const id of ["KN-MGR", "KN-Z06", "KN-AUD"]) assert.ok(mgr.has(id), id);
  assert.ok(inside.has("KN-CAND2"));
  for (const v of [as("P-043"), as("P-028"), as("P-012"), as("P-002"), as("P-012", true)]) {
    const view = sys.ont.view(v), alone = await visibleOnly(v);
    for (const [q, limit] of PHRASES.flatMap((q) => [[q, 20], [q, 3]])) {
      const r = await search({ q, limit }, v), base = await search({ q, limit }, v, alone);
      for (const id of ids(r)) assert.ok(view.get(id), `${v.id} sees ${id}`);
      assert.deepEqual(r.items.map((i) => [i.id, i.score]), base.items.map((i) => [i.id, i.score]), `${v.id}${v.outside ? " outside" : ""} "${q}"`);
      assert.equal(r.items.length, base.items.length);
      assert.equal(r.more, base.more);
    }
  }
});

test("a clearance raised after indexing disappears at once", async () => {
  sys.ont.upsert({ id: "KN-RAISE", type: "KnowledgeNote", text: "Pump rocks on its base after a start; check the hold-down bolts.", status: "stable", verified: [{ by: "P-002" }] });
  const op = as("P-012"), before = await search({ q: ROCK }, op);
  assert.ok(ids(before).includes("KN-RAISE"));
  sys.ont.upsert({ id: "KN-RAISE", type: "KnowledgeNote", minClearance: "manager" });
  const after = await search({ q: ROCK }, op), others = before.items.filter((i) => i.id !== "KN-RAISE");
  assert.ok(!ids(after).includes("KN-RAISE"), "gone with no refresh in between");
  assert.deepEqual(after.items.slice(0, others.length).map((i) => [i.id, i.score]), others.map((i) => [i.id, i.score]), "the others keep their ranks and scores");
  assert.ok(ids(await search({ q: ROCK }, as("P-001"))).includes("KN-RAISE"), "a manager still finds it");
});

test("an outside viewer without job history never gets a candidate note through semantic search", async () => {
  sys.ont.upsert({ id: "KN-GLAND", type: "KnowledgeNote", text: "Gland packing drips after a cold start; tighten a flat at a time.", status: "candidate" });
  const q = "gland packing drips after a cold start", outside = as("P-012", true);
  sys.ont.upsert({ id: "KN-GLAND", type: "KnowledgeNote", minClearance: "manager" });
  const without = await search({ q, limit: 3 }, outside);
  sys.ont.upsert({ id: "KN-GLAND", type: "KnowledgeNote", minClearance: null });
  assert.deepEqual(await search({ q, limit: 3 }, outside), without, "no trace in items, scores or more");
  assert.ok(ids(await search({ q }, as("P-012"))).includes("KN-GLAND"), "inside WaterOS the controller sees the candidate");
  assert.ok(!ids(await search({ q }, as("P-012", true))).includes("KN-GLAND"), "outside, without job history, never");
});

test("the http embedder posts inputs and reads vectors", async () => {
  const calls = [], vec = (x) => Array.from({ length: 768 }, (_, i) => (i === x ? 1 : 0));
  const fetch = async (url, init) => { calls.push({ url, init }); return { ok: true, json: async () => JSON.parse(init.body).inputs.map((_, i) => vec(i)) }; };
  const e = createEmbedder({ WWOS_EMBED_URL: "http://embed.local/embed" }, { fetch });
  assert.equal(e.dims, 768);
  const out = await e.embed(["a", "b"]);
  assert.equal(calls[0].url, "http://embed.local/embed");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].init.body), { inputs: ["a", "b"] });
  assert.deepEqual(out, [vec(0), vec(1)]);
  const bad = createEmbedder({ WWOS_EMBED_URL: "http://embed.local/embed" }, { fetch: async () => ({ ok: true, json: async () => [[1, 2]] }) });
  await assert.rejects(bad.embed(["a"]), "a short or missing vector is refused");

  const h = createEmbedder({});
  assert.equal(h.dims, 256);
  assert.deepEqual(await h.embed(["soft foot"]), [hashEmbed("soft foot")]);
  assert.deepEqual(hashEmbed("soft foot"), hashEmbed("soft foot"), "deterministic");
  assert.ok(Math.abs(Math.hypot(...hashEmbed("soft foot under the motor")) - 1) < 1e-9, "normalised");
});

test("an embedder error falls back to lexical", async () => {
  const down = createIndex({ ont: sys.ont, embedder: { model: "down", dims: 3, embed: async () => { throw new Error("down"); } } });
  const ts = kit(sys, down), op = as("P-043");
  for (const q of [ROCK, "chlorine dosing"]) assert.deepEqual(await search({ q }, op, ts), await search({ q, semantic: false }, op), q);
});

test("the index re-embeds only when the searchable text changes", async () => {
  await search({ q: ROCK }, as("P-002"));
  const h = sys.index.srcHashOf("KN-ROCK");
  assert.ok(h);
  sys.ont.upsert({ id: "KN-ROCK", type: "KnowledgeNote", reviewedAt: "2026-11-02" });
  await sys.index.refresh();
  assert.equal(sys.index.srcHashOf("KN-ROCK"), h, "a field outside the text leaves the hash");
  sys.ont.upsert({ id: "KN-ROCK", type: "KnowledgeNote", text: "Rocks on the base when it starts: soft foot under the motor NDE foot." });
  await sys.index.refresh();
  assert.notEqual(sys.index.srcHashOf("KN-ROCK"), h);
  const n = sys.index.size();
  sys.ont.upsert({ id: "KN-GONE", type: "KnowledgeNote", text: "temporary", status: "stable" });
  await sys.index.refresh();
  assert.equal(sys.index.size(), n + 1);
  sys.ont.remove("KN-GONE");
  assert.equal(sys.index.size(), n, "a remove deletes its vector");
  assert.ok(viewFor(sys.ont, as("P-002")).get("KN-ROCK"), "viewFor is exported");
});

const numericArrays = (v, found = []) => {
  if (Array.isArray(v)) { if (v.length > 64 && v.every((x) => typeof x === "number")) found.push(v.length); v.forEach((x) => numericArrays(x, found)); }
  else if (v && typeof v === "object") Object.values(v).forEach((x) => numericArrays(x, found));
  return found;
};

test("vectors never reach SSE or state", async () => {
  const srv = createServer(sys, { kgTools: tools });
  await new Promise((r) => srv.listen(0, r));
  const ctl = new AbortController(), res = await fetch(`http://127.0.0.1:${srv.address().port}/api/events?as=P-002`, { signal: ctl.signal });
  const reader = res.body.getReader(), dec = new TextDecoder();
  let text = "";
  const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); } } catch {} })();
  try {
    await new Promise((r) => setTimeout(r, 50));
    sys.ont.upsert({ id: "KN-ROCK", type: "KnowledgeNote", text: "Rocks on the base when it starts: soft foot, shim the motor feet." });
    const r = await search({ q: ROCK }, as("P-002"));
    assert.deepEqual(numericArrays(r), [], "no vector in a search result");
    await new Promise((r) => setTimeout(r, 100));
  } finally { ctl.abort(); await pump; srv.close(); }
  assert.ok(text.includes("KN-ROCK"), "the change itself is streamed");
  const events = text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
  assert.deepEqual(numericArrays(events), [], "no vector over SSE");
  assert.ok(sys.index.size() > 0);
  assert.deepEqual(numericArrays(JSON.parse(JSON.stringify(snapshotOf(sys)))), [], "no vector in the state file");
});

test("the search schema offers semantic", () => {
  const t = tools.find((x) => x.name === "search");
  assert.deepEqual(t.inputSchema.properties.semantic, { type: "boolean" });
  assert.match(t.description, /semantic/i);
});

test("more is set when semantic hits overflow limit", async () => {
  const notes = ["KN-MORE-1", "KN-MORE-2", "KN-MORE-3", "KN-MORE-4"];
  for (const id of notes) sys.ont.upsert({ id, type: "KnowledgeNote", text: `note ${id}`, status: "stable", verified: [{ by: "P-002" }] });
  // an index that honours k, as createIndex does: every hit is above the floor and no word of q matches lexically
  const fake = (n) => ({ query: async (view, q, k) => notes.slice(0, n).filter((id) => view.get(id)).map((id, i) => ({ id, score: 0.9 - i / 10 })).slice(0, k) });
  const op = as("P-043"), q = "zzqxw";
  const over = await search({ q, limit: 3 }, op, kit(sys, fake(4)));
  assert.deepEqual(ids(over), notes.slice(0, 3));
  assert.equal(over.more, true, "a fourth hit above the floor exists");
  assert.equal((await search({ q, limit: 3 }, op, kit(sys, fake(3)))).more, undefined, "exactly limit hits is complete");
});
