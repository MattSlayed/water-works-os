// documents' semantic fallback (Cognee spike 2026-11-28): lexical first, meaning only when no passage has every word,
// ranked over what the viewer may already read. A fake embedder stands in for the model, so no test downloads one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";

const sys = createSystem({ seed: 7 });
const NOMSA = { id: "P-028", clearance: "technician" };
// the fake knows one synonym: a "settling tank" means a clarifier; every other text is orthogonal to it
const calls = [];
const fake = async (texts, kind) => { calls.push(kind); return texts.map((t) => (/clarifier|settling tank/i.test(t) ? [1, 0] : [0, 1])); };
const tool = (embed) => createKgTools({ backend: createMemoryBackend(sys), ont: sys.ont, tel: sys.tel, env: {}, embed }).find((t) => t.name === "documents");

test("a keyword hit stays lexical and never embeds the query", async () => {
  calls.length = 0;
  const { items } = await tool(fake).run({ q: "clarifier flow" }, NOMSA);
  assert.ok(items.length > 0);
  assert.ok(items.every((i) => !i.match));
  assert.deepEqual(calls, ["document"], "only the boot warm-up of the static passages");
});

test("a paraphrase with no lexical hit falls back to the closest passages, at most eight, from the viewer's own view", async () => {
  const q = "how much does each remaining settling tank take with one offline";
  assert.equal((await tool(null).run({ q }, NOMSA)).items.length, 0, "lexical alone finds nothing");
  const { items } = await tool(fake).run({ q }, NOMSA);
  assert.ok(items.length > 0 && items.length <= 8);
  assert.ok(items.every((i) => i.match === "semantic" && typeof i.score === "number" && !("_text" in i)));
  assert.match(`${items[0].heading} ${items[0].snippet}`, /clarif/i);
  const readable = new Set((await tool(null).run({}, NOMSA)).items.map((i) => i.cite));
  assert.ok(items.every((i) => readable.has(i.cite)), "never a passage the viewer could not list");
});

test("no embedder, or one that cannot load, leaves documents lexical", async () => {
  const q = "how much does each remaining settling tank take with one offline";
  assert.deepEqual((await tool(async () => null).run({ q }, NOMSA)).items, []);
});
