// Delegation, code routing and the run tree (floor story plan, Task 3): the Site Agent hands a case to specialists that
// run in preview as the person asking, routes a KG id by code, and reports each child's result back to Claude.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createSiteAgent, MAX_DELEGATIONS, routeByIds } from "../src/site-agent.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { audienceOf } from "../src/answer-evidence.mjs";
import { specId } from "@novatek/core/harness.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const crosswalk = JSON.parse(readFileSync(new URL("../packages/packs/water/data/crosswalk.json", import.meta.url), "utf8"));
const person = (s, id) => { const p = s.ont.get(id); return { id, kind: "person", clearance: p.clearance, role: p.role }; };
const hlpB = (s) => s.ont.list("Asset", (a) => a.positionTag === "HLP-B")[0].id;
// a scripted Claude: each call answers with the next reply; check(req, n) may throw before it answers
const scripted = (replies, calls = [], check = () => {}) => ({ beta: { messages: { create: async (req) => { calls.push(structuredClone(req)); check(req, calls.length - 1); return replies[Math.min(calls.length - 1, replies.length - 1)]; } } } });
const said = (text) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const del = (...inputs) => ({ stop_reason: "tool_use", content: inputs.map((input, i) => ({ type: "tool_use", id: `d${i}`, name: "delegate", input })) });
const setup = (client) => {
  const s = createSystem({ seed: 7 });
  const tools = createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel, crosswalk });
  return { s, agent: createSiteAgent({ ont: s.ont, tel: s.tel, tools, client, runtime: s.runtime }) };
};
const children = (s, parent) => s.runtime.runs().filter((r) => r.trigger?.from === parent.id);
const parentRun = (s, viewer) => s.runtime.open("Site Agent", { actingUser: viewer, trigger: { kind: "ask" }, audience: [viewer.id] });
const lastResults = (calls) => calls.at(-1).messages.at(-1).content;

test("a question naming HLP-B is routed to Root Cause by code, with no Claude call", async () => {
  let s0;
  const client = scripted([said("HLP-B vibrates [AST-85704].")], [], () => { if (!s0.runtime.runs().some((r) => r.agent === "Root Cause")) throw new Error("Claude was called before the routed delegation"); });
  const { s, agent } = setup(client);
  s0 = s;
  const v = person(s, "P-028"), parent = parentRun(s, v), drafts = s.ont.list("Draft").length;
  const r = await agent.ask({ question: "why is HLP-B vibrating?", viewer: v, record: true, runId: parent.id });
  assert.equal(r.model, true);
  const rc = children(s, parent).find((x) => x.agent === "Root Cause");
  assert.ok(rc, "a Root Cause child run");
  assert.deepEqual([rc.trigger.kind, rc.trigger.from, rc.actingUserId, rc.contextId, rc.preview], ["orchestrator", parent.id, "P-028", parent.contextId, true]);
  assert.equal(rc.scope.targetId, hlpB(s));
  assert.equal(s.ont.list("Draft").length, drafts, "a preview drafts nothing");
  assert.ok(children(s, parent).some((x) => x.agent === "Technician Copilot"), "an asset also goes to Technician Copilot");
});

test("routeByIds maps an alert, an asset and a work order to their specialists", () => {
  const s = createSystem({ seed: 7 }), view = s.ont.view(person(s, "P-001"));
  const wo = view.list("WorkOrder")[0].id, alert = view.list("Alert")[0].id;
  assert.deepEqual(routeByIds(s.ont, view, `look at ${alert}`), [{ agent: "Root Cause", scope: { alertId: alert } }]);
  assert.deepEqual(routeByIds(s.ont, view, "why is HLP-B vibrating?"), [{ agent: "Root Cause", scope: { targetId: hlpB(s) } }, { agent: "Technician Copilot", scope: { assetId: hlpB(s) } }]);
  assert.deepEqual(routeByIds(s.ont, view, `parts for [${wo}]?`), [{ agent: "Parts Readiness", scope: { workOrderId: wo } }, { agent: "Scheduler", scope: { workOrderId: wo } }]);
  assert.deepEqual(routeByIds(s.ont, view, "how is the plant?"), []);
});

test("Claude can delegate by tool", async () => {
  const calls = [];
  const s = createSystem({ seed: 7 });
  const v = person(s, "P-001"), wo = s.ont.view(v).list("WorkOrder")[0].id;
  const tools = createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel, crosswalk });
  const a = createSiteAgent({ ont: s.ont, tel: s.tel, tools, runtime: s.runtime, client: scripted([del({ agent: "Parts Readiness", scope: { workOrderId: wo }, why: "parts for the job" }), said("Done.")], calls) });
  const parent = parentRun(s, v);
  await a.ask({ question: "what parts does that job need?", viewer: v, runId: parent.id });
  assert.ok(calls[0].tools.some((t) => t.name === "delegate"), "the delegate tool is offered");
  const kid = children(s, parent).find((x) => x.agent === "Parts Readiness");
  assert.ok(kid);
  assert.equal(kid.scope.workOrderId, wo);
  const res = lastResults(calls)[0];
  assert.equal(res.tool_use_id, "d0");
  assert.ok(res.content.includes(kid.id), res.content);
  const out = JSON.parse(res.content);
  assert.deepEqual(Object.keys(out).sort(), ["agent", "cites", "outputs", "reasoning", "runId", "state"]);
  assert.ok(out.outputs.every((o) => o.status === "would" || !o.action), JSON.stringify(out.outputs));
});

test("a non-delegable or studio agent is refused", async () => {
  const calls = [];
  const s = createSystem({ seed: 7 });
  const tools = createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel, crosswalk });
  const a = createSiteAgent({ ont: s.ont, tel: s.tel, tools, runtime: s.runtime, client: scripted([del({ agent: "Shift Handover", scope: {}, why: "handover" }), said("No.")], calls) });
  const v = person(s, "P-001"), parent = parentRun(s, v), before = s.runtime.runs().length;
  await a.ask({ question: "draft the handover", viewer: v, runId: parent.id });
  const out = JSON.parse(lastResults(calls)[0].content);
  assert.ok(out.refused, JSON.stringify(out));
  assert.equal(out.runId, undefined);
  assert.equal(s.runtime.runs().length, before, "no run");
});

test("a studio agent is never offered and is refused: it would run as its builder (fix round 1)", async () => {
  const calls = [];
  const s = createSystem({ seed: 7 });
  // a studio spec over a delegable card: runtime.run would act as P-043, past the asker's clearance
  s.ont.upsert({ id: specId("Root Cause"), type: "AgentSpec", name: "Root Cause", builderId: "P-043" });
  const tools = createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel, crosswalk });
  const a = createSiteAgent({ ont: s.ont, tel: s.tel, tools, runtime: s.runtime, client: scripted([del({ agent: "Root Cause", scope: { targetId: hlpB(s) }, why: "why" }), said("No.")], calls) });
  const v = person(s, "P-001"), parent = parentRun(s, v), before = s.runtime.runs().length;
  await a.ask({ question: "why is the pump vibrating?", viewer: v, runId: parent.id });
  const tool = calls[0].tools.find((t) => t.name === "delegate");
  assert.ok(tool, "other specialists are still offered");
  assert.ok(!tool.input_schema.properties.agent.enum.includes("Root Cause"), tool.input_schema.properties.agent.enum.join());
  const out = JSON.parse(lastResults(calls)[0].content);
  assert.ok(out.refused, JSON.stringify(out));
  assert.equal(out.runId, undefined);
  assert.equal(s.runtime.runs().length, before, "no run");
});

test("at most 4 delegations", async () => {
  const calls = [];
  const s = createSystem({ seed: 7 });
  const tools = createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel, crosswalk });
  const one = { agent: "Technician Copilot", scope: { assetId: hlpB(s) }, why: "look" };
  const a = createSiteAgent({ ont: s.ont, tel: s.tel, tools, runtime: s.runtime, client: scripted([del(one, one, one, one, one), said("Done.")], calls) });
  const v = person(s, "P-001"), parent = parentRun(s, v);
  await a.ask({ question: "tell me about the pump", viewer: v, runId: parent.id });
  assert.equal(MAX_DELEGATIONS, 4);
  assert.equal(children(s, parent).length, 4);
  const outs = lastResults(calls).map((x) => JSON.parse(x.content));
  assert.deepEqual(outs.filter((o) => o.refused).map((o) => o.refused), ["delegation limit"]);
});

test("a refusal is reported, not re-routed", async () => {
  const calls = [];
  const s = createSystem({ seed: 7 });
  const tools = createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel, crosswalk });
  const z06 = s.ont.list("Asset", (x) => x.zoneId === "Z06")[0].id;
  const a = createSiteAgent({ ont: s.ont, tel: s.tel, tools, runtime: s.runtime, client: scripted([del({ agent: "Root Cause", scope: { targetId: z06 }, why: "why" }), said("I cannot look at that.")], calls) });
  const v = person(s, "P-012"), parent = parentRun(s, v);
  assert.equal(s.ont.view(v).get(z06), null, "the operator cannot see the Z06 asset");
  await a.ask({ question: "why is the chlorinator tripping?", viewer: v, runId: parent.id });
  const out = JSON.parse(lastResults(calls)[0].content);
  assert.equal(out.state, "REJECTED");
  assert.ok(out.refused, JSON.stringify(out));
  assert.equal(children(s, parent).length, 1, "no automatic second delegation");
  assert.equal(calls.length, 2);
});

test("a child's audience narrows the answer", async () => {
  const s = createSystem({ seed: 7 });
  const tools = createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel, crosswalk });
  const v = person(s, "P-001");
  // the child reads a verified finding only two people may read
  const f = s.ont.list("Finding", (x) => x.verified && x.assetId === hlpB(s))[0] || s.ont.list("Finding", (x) => x.verified)[0];
  s.ont.upsert({ id: f.id, type: "Finding", audience: ["P-002", "P-028"] });
  const a = createSiteAgent({ ont: s.ont, tel: s.tel, tools, runtime: s.runtime, client: scripted([del({ agent: "Technician Copilot", scope: { assetId: hlpB(s) }, why: "look" }), said("HLP-B has findings.")]) });
  const parent = parentRun(s, v);
  const r = await a.ask({ question: "anything known about the pump?", viewer: v, runId: parent.id });
  const kid = children(s, parent)[0];
  assert.ok(kid.read.includes(f.id), "the child read the finding");
  const narrowed = audienceOf(s.ont, [kid.id]);
  assert.ok(Array.isArray(narrowed));
  assert.deepEqual(s.ont.get(r.answerId).audience, narrowed);
});

test("without a run to hang off, no delegate tool is offered and nothing is routed", async () => {
  const calls = [];
  const { s, agent } = setup(scripted([said("ok")], calls));
  const before = s.runtime.runs().length;
  await agent.ask({ question: "why is HLP-B vibrating?", viewer: person(s, "P-028"), record: false });
  assert.ok(!calls[0].tools.some((t) => t.name === "delegate"));
  assert.equal(s.runtime.runs().length, before);
});
