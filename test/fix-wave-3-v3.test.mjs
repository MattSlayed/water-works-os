// Fix wave 3, V3 (after live round 2): the pack and Site Agent wording. One cite per factual sentence (a cite on a later
// sentence does not cover an earlier one), the plant time cited as [plant time ...], a "no record found" citing what was
// searched, an expired permit that bans only its own work (C-6), the backwash-now sensor ids (B-9), and the Site Agent's
// six-sentence cap with a readings slot in the alerts summary and cited estimates (C-1, C-2, C-6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { buildPack, PERSONAS } from "../src/context-pack.mjs";
import { createSiteAgent } from "../src/site-agent.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const sys = createSystem({ seed: 7 });
const as = (id) => { const p = sys.ont.get(id); return { id, kind: "person", role: p.role, clearance: p.clearance }; };
const manager = as(sys.ont.list("Person", (p) => p.role === "works_manager")[0].id);
const pack = buildPack(sys.ont, manager);
const RULE = "per factual sentence; a cite on a later sentence does not cover an earlier one";

const sitePrompt = async () => {
  const calls = [];
  const client = { beta: { messages: { create: async (req) => { calls.push(req); return { stop_reason: "end_turn", content: [{ type: "text", text: "ok [SEN-RAW-turb]." }] }; } } } };
  await createSiteAgent({ ont: sys.ont, tel: sys.tel, tools: [], client }).ask({ question: "What do today's alerts say?", viewer: manager, record: false });
  return calls[0].system;
};

test("cites: the pack asks for one cite per factual sentence, never per bullet, line or row", () => {
  const l0 = pack["CLAUDE.md"];
  assert.ok(l0.includes(RULE), "CLAUDE.md");
  assert.doesNotMatch(l0, /Each bullet and table row carries its own cite/);
  for (const s of ["opening", "each sentence of a bullet", "estimate"]) assert.ok(l0.includes(s), `CLAUDE.md names ${s}`);
  for (const p of PERSONAS) {
    const a = pack[`personas/${p}/AGENT.md`];
    assert.ok(a.includes(RULE), p);
    assert.doesNotMatch(a, /on each line, bullet and table row/, p);
  }
});

test("plant time is cited by the plantTime field, in the [plant time ...] form", () => {
  assert.match(pack["CLAUDE.md"], /plantTime.*\[plant time \d{4}-\d\d-\d\d \d\d:\d\d\]/);
});

test("a 'no record found' cites the object or asset that was searched", () => {
  assert.match(pack["CLAUDE.md"], /no record found.*cites the object or asset that was searched/i);
});

test("C-6: an expired permit covers nothing, but other work in its zone is not banned because of it", () => {
  const t = pack["skills/check-a-permit.md"];
  assert.match(t, /expiredPermits: it covers nothing/);
  assert.match(t, /other work in its zone is not banned because of it/);
});

test("B-9: backwash-now gives a sensor id pattern that resolves for every filter, and starts with readings", () => {
  const t = pack["skills/backwash-now.md"];
  assert.match(t, /^1\. `readings` on `SEN-<filter tag>-turb` and `SEN-<filter tag>-headloss`/m);
  const filters = sys.ont.list("Asset", (a) => a.assetClass === "Rapid gravity filter");
  assert.ok(filters.length >= 8);
  for (const f of filters) for (const k of ["turb", "headloss"]) assert.ok(sys.ont.get(`SEN-${f.positionTag}-${k}`), `${f.id} ${k}`);
});

test("Site Agent: one cite per factual sentence, estimates and the opening sentence included, plant time and none-found cited", async () => {
  const s = await sitePrompt();
  assert.ok(s.includes(RULE));
  assert.match(s, /opening sentence/);
  assert.match(s, /estimate/);
  assert.match(s, /\[plant time \d{4}-\d\d-\d\d \d\d:\d\d\]/);
  assert.match(s, /no record found.*cites the object or asset that was searched/i);
});

test("Site Agent: six sentences hold for maintenance answers and the alerts summary, with a slot for the top alert's readings", async () => {
  const s = await sitePrompt();
  assert.match(s, /At most six short sentences[^.]*maintenance answers and the alerts summary/);
  assert.match(s, /no headings, no bullet lists/);
  assert.match(s, /one sentence for the top alert's readings/);
  assert.match(s, /other work in its zone is not banned because of it/);
});
