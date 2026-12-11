// The Site Agent's quality mode (2026-11-28): a quality question gets the Quality persona and the vendored NCR / CAPA
// skills through get_context, names the agent that owns standing quality work, and may keep one document as a draft,
// private to the asker and theirs to submit. A scripted client stands in for Claude.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { createSiteAgent, isQuality, isPermitAsk } from "../src/site-agent.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const sys = createSystem({ seed: 7 }), { ont, tel, actions } = sys;
const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel, env: {} });
const as = (id) => ({ id, clearance: ont.get(id).clearance });
const SUPERVISOR = as("P-008"), ANALYST = as("P-005");

// each call gets the next scripted reply; every request is kept
const scripted = (...replies) => {
  const calls = [];
  return { calls, client: { beta: { messages: { create: async (req) => { calls.push(structuredClone(req)); return replies[Math.min(calls.length - 1, replies.length - 1)]; } } } } };
};
const use = (...blocks) => ({ stop_reason: "tool_use", content: blocks.map(([name, input], i) => ({ type: "tool_use", id: `t${i}-${name}`, name, input })) });
const say = (text) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const results = (req) => req.messages.at(-1).content.filter((b) => b.type === "tool_result");

test("quality is the question's words or the asker's Quality role, never the plant words alone", () => {
  assert.ok(isQuality(ont, SUPERVISOR, "Raise an NCR for last night's turbidity exceedance"));
  assert.ok(isQuality(ont, SUPERVISOR, "Is final water SANS 241 compliant this week?"));
  assert.ok(!isQuality(ont, SUPERVISOR, "Why is RES-2 red?"));
  assert.ok(isQuality(ont, ANALYST, "Why is RES-2 red?"), "a lab analyst works as Quality");
});

test("a quality question reads the persona and skills, names the owning agents, and keeps one private draft", async () => {
  const body = "# NCR: final-water turbidity\n\nFinding: turbidity above its limit [SEN-FW-turb].";
  const { calls, client } = scripted(
    use(["get_context", { path: "personas/quality/AGENT.md" }], ["get_context", { path: "skills/manufacturing/ncr-writeup/SKILL.md" }]),
    use(["draft_document", { kind: "ncr", title: "NCR: final-water turbidity", body }], ["draft_document", { kind: "ncr", title: "again", body }]),
    say("The NCR is kept as a draft for you.")
  );
  const r = await createSiteAgent({ ont, tel, tools, client, actions }).ask({ question: "Write an NCR for the final-water turbidity exceedance", viewer: SUPERVISOR, record: false });

  const first = calls[0];
  assert.match(first.system, /work as the Quality persona/);
  for (const agent of ["Drop Pack", "Procedure Steward", "Debrief", "Root Cause"]) assert.ok(first.system.includes(agent), agent);
  assert.ok(["get_context", "draft_document"].every((n) => first.tools.some((t) => t.name === n)));

  const [persona, skill] = results(calls[1]);
  assert.ok(!persona.is_error && /Quality/.test(persona.content));
  assert.ok(!skill.is_error && /NCR Writeup/.test(skill.content), "the vendored skill comes back by path");

  const [kept, second] = results(calls[2]);
  assert.ok(!kept.is_error);
  assert.match(second.content, /one draft per answer/);
  assert.equal(r.drafts.length, 1);
  const d = ont.get(r.drafts[0]);
  assert.equal(d.type, "Draft");
  assert.equal(d.kind, "quality-ncr");
  assert.equal(d.state ?? "draft", "draft", "kept as a draft, never submitted");
  assert.equal(d.body, body);
  assert.deepEqual(d.audience, [SUPERVISOR.id], "private to the asker");
  assert.equal(d.data.onBehalfOf, SUPERVISOR.id);
  assert.equal(ont.view(as("P-009")).get(d.id), null, "another supervisor cannot read it");
});

test("a plant question gets neither the persona, the skills nor draft_document", async () => {
  const { calls, client } = scripted(say("ok"));
  await createSiteAgent({ ont, tel, tools, client, actions }).ask({ question: "Why is RES-2 red?", viewer: SUPERVISOR, record: false });
  assert.doesNotMatch(calls[0].system, /Quality persona/);
  assert.ok(!calls[0].tools.some((t) => ["get_context", "draft_document"].includes(t.name)));
});

test("without the action service, a quality question still reads the skills but cannot draft", async () => {
  const { calls, client } = scripted(say("ok"));
  await createSiteAgent({ ont, tel, tools, client }).ask({ question: "Which Blue Drop requirements lack evidence?", viewer: SUPERVISOR, record: false });
  assert.ok(calls[0].tools.some((t) => t.name === "get_context"));
  assert.ok(!calls[0].tools.some((t) => t.name === "draft_document"));
});

test("a permit ask may keep one permit draft, and a line without a source is not written", async () => {
  const body = "# Permit to work: HLP-B\nConfirm the permit and isolation [PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S02].\nWear ear defenders.";
  const { calls, client } = scripted(use(["draft_document", { kind: "permit", title: "Permit draft: HLP-B", body, aboutId: "AST-85704" }]), say("Kept as a draft."));
  const r = await createSiteAgent({ ont, tel, tools, client, actions }).ask({ question: "Draft a permit to work for the HLP-B overhaul", viewer: SUPERVISOR, record: false });
  assert.ok(calls[0].tools.some((t) => t.name === "draft_document") && !calls[0].tools.some((t) => t.name === "get_context"), "a permit ask is not a quality ask");
  assert.ok(calls[0].system.includes("A line without a source is not written"));
  const d = ont.get(r.drafts[0]);
  assert.equal(d.kind, "permit"); assert.deepEqual(d.audience, ["P-008"]); assert.deepEqual(d.data.notWritten, ["Wear ear defenders."]);
  assert.equal(results(calls[1])[0].content, `Kept as draft [${d.id}] on the Work page, for the person to review and submit. Not written: no source (1): Wear ear defenders.`);
  assert.ok(isPermitAsk("Who holds the isolation on HLP-B?") && !isPermitAsk("Why is RES-2 red?"));
});
