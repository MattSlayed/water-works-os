// The Site Agent joins the fleet (floor story plan, Task 2): it replaces Ask, is assisted, has a release, and each ask
// to it is recorded as an AgentRun linked to its Answer.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { AGENT_SPECS } from "../src/agents.mjs";
import { specFor } from "@novatek/core/harness.mjs";
import { snapshotOf } from "../src/state.mjs";
import { SITE_AGENT_DAILY } from "../src/site-agent.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const fakeClaude = { beta: { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "HLP-B is running [SEN-HLP-B-vib_de]." }] }) } } };
const SYS = { id: "SYSTEM", kind: "person", clearance: "manager", role: "system" };

let srv, base, sys;
before(async () => {
  sys = createSystem({ seed: 7 });
  srv = createServer(sys, { siteAgentClient: fakeClaude });
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

const call = async (path, { as = "P-001", method = "GET", body } = {}) => {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-acting-user": as }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};

test("the fleet has a Site Agent and no Ask", () => {
  assert.ok(AGENT_SPECS.some((s) => s.name === "Site Agent"));
  assert.ok(!AGENT_SPECS.some((s) => s.name === "Ask"));
  assert.equal(AGENT_SPECS.length, 24);
  assert.equal(AGENT_SPECS.find((s) => s.name === "Site Agent").delegable, false);
});

test("the Site Agent is assisted", () => {
  assert.equal(specFor(sys.ont, "Site Agent").mode, "assisted");
});

test("an ask opens and closes an AgentRun linked to its Answer", async () => {
  const res = await call("/api/plant/ask", { method: "POST", as: "P-028", body: { question: "How is HLP-B doing?" } });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.match(res.json.runId, /^RUN-/);
  assert.match(res.json.answerId, /^ANS-/);
  const run = await call(`/api/runs/${res.json.runId}`, { as: "P-028" });
  assert.equal(run.status, 200, JSON.stringify(run.json));
  const r = run.json;
  assert.deepEqual([r.agent, r.trigger.kind, r.actingUserId, r.answerId, r.state, r.status], ["Site Agent", "ask", "P-028", res.json.answerId, "COMPLETED", "completed"]);
  assert.equal(r.releaseId, "AGR-site-agent-v1");
  // the question stays the asker's: another technician cannot read the run
  assert.equal((await call(`/api/runs/${res.json.runId}`, { as: "P-030" })).status, 404);
});

test("runtime.open never collides with run ids", () => {
  const s = createSystem({ seed: 7 });
  const ids = [];
  const a = s.runtime.open("Site Agent", { actingUser: SYS, trigger: { kind: "ask" }, mission: "q1" });
  assert.deepEqual([a.status, a.state], ["running", "WORKING"]);
  ids.push(a.id, s.runtime.run("Tag Matcher", { actingUser: SYS, chain: false }).id);
  const b = s.runtime.open("Site Agent", { actingUser: SYS, trigger: { kind: "ask" }, mission: "q2", contextId: "CTX-1" });
  ids.push(b.id, s.runtime.run("Tag Matcher", { actingUser: SYS, chain: false }).id);
  assert.equal(b.contextId, "CTX-1");
  assert.equal(a.contextId, a.id);
  const c = s.runtime.close(a, { status: "completed", outputs: [], answerId: "ANS-X" });
  assert.deepEqual([c.state, c.answerId, s.ont.get(a.id).state], ["COMPLETED", "ANS-X", "COMPLETED"]);
  assert.equal(new Set(ids).size, 4, ids.join());
  assert.equal(new Set(s.runtime.runs().map((r) => r.id)).size, s.runtime.runs().length);
});

test("AGR-site-agent-v1 is released and resumed state drops AGS-ask", () => {
  const a = createSystem({ seed: 7 });
  a.ont.upsert({ id: "AGS-ask", type: "AgentSpec", name: "Ask", mode: "bounded", state: "live", tools: [], constraints: [] });
  const b = createSystem({ seed: 7, state: JSON.parse(JSON.stringify(snapshotOf(a))) });
  assert.equal(b.ont.get("AGS-ask"), null); // the ontology's reader returns null for a missing id
  assert.equal(b.ont.get("AGR-site-agent-v1").state, "released");
  assert.equal(b.ont.get("AGR-site-agent-v1").agent, "Site Agent");
  assert.match(b.ont.get("AGR-site-agent-v1").skill, /^# Site Agent/);
});

test("GET /api/evals/Site%20Agent returns 4 cases, all passing", async () => {
  const r = await call("/api/evals/Site%20Agent");
  assert.equal(r.json.total, 4);
  assert.equal(r.json.passed, 4, JSON.stringify(r.json));
});

test("the 31st ask in a plant day is refused with 429", async () => {
  for (let i = 0; i < SITE_AGENT_DAILY; i++) assert.equal((await call("/api/plant/ask", { method: "POST", as: "P-004", body: { question: `F07 ${i}` } })).status, 200);
  const no = await call("/api/plant/ask", { method: "POST", as: "P-004", body: { question: "F07 again" } });
  assert.equal(no.status, 429);
  assert.match(no.json.error, /30 times today/);
  assert.equal((await call("/api/plant/ask", { method: "POST", as: "P-028", body: { question: "F07" } })).status, 200, "the cap is per person");
});

// Fix round 1: an Answer never stores the question (answer-evidence.mjs), so neither does the ask's run
test("the ask's run does not keep the question", async () => {
  const q = "Is Thabo on HLP-B today?";
  const res = await call("/api/plant/ask", { method: "POST", as: "P-028", body: { question: q } });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(sys.ont.get(res.json.runId).mission, null);
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes(q), "the question is in the state file");
});

// Fix round 1: a paused Site Agent is the kill switch for its paid calls, as run() and actions.mjs honour it
test("a paused Site Agent makes no Claude call and records a skipped run", async () => {
  let calls = 0;
  const counting = { beta: { messages: { create: async (...a) => { calls++; return fakeClaude.beta.messages.create(...a); } } } };
  const s = createSystem({ seed: 7 });
  const sv = createServer(s, { siteAgentClient: counting });
  await new Promise((r) => sv.listen(0, r));
  try {
    const p3 = s.ont.get("P-003");
    assert.equal(s.actions.invoke({ action: "set_agent_state", params: { agent: "Site Agent", state: "paused" }, actor: { id: p3.id, kind: "person", clearance: p3.clearance, role: p3.role } }).status, "done");
    const res = await fetch(`http://127.0.0.1:${sv.address().port}/api/plant/ask`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": "P-028" }, body: JSON.stringify({ question: "How is HLP-B doing?" }) });
    assert.equal(res.status, 503);
    assert.match((await res.json()).error, /Site Agent is paused/);
    assert.equal(calls, 0);
    const r = s.runtime.runs().filter((x) => x.agent === "Site Agent").pop();
    assert.deepEqual([r.status, r.state, s.ont.get(r.id).state], ["skipped", "REJECTED", "REJECTED"]);
  } finally { sv.close(); }
});
