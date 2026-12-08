// Fix wave 2, U1 (authorization and names): a proposal is answered only by the role it is for, the UI is told who may
// resolve or reverse, an object lists only the runs its viewer can see, agent-made text says roles not names, and a
// stored Site Agent answer opens for the person who asked.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { writeAnswer, audienceOf } from "../src/answer-evidence.mjs";
import { jobBrief } from "../src/brief.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { createSiteAgent } from "../src/site-agent.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const as = (s, id) => { const p = s.ont.get(id); return { id, kind: "person", clearance: p.clearance }; }; // no role: resolve looks it up
const viewOf = (s, id) => s.ont.view({ id, clearance: s.ont.get(id).clearance });
const dose = (s) => s.ont.list("Proposal", (p) => p.action === "propose_dose_change" && p.state === "open")[0]; // ids run on across systems

let srv, base, sys;
before(async () => {
  sys = createSystem({ seed: 7 });
  srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());
const call = async (path, as, { method = "GET", body } = {}) => {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-acting-user": as }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};

test("U1: a coagulant dose change is answered by a process controller, a shift supervisor or the works manager, never an accounts clerk", () => {
  const s = createSystem({ seed: 7 });
  const id = dose(s).id;
  for (const v of ["approve", "reject"]) {
    const r = s.actions.resolve(id, { verdict: v, reason: "r", by: as(s, "P-043") });
    assert.equal(r.status, "refused", v);
    assert.match(r.reason, /process controller/);
  }
  assert.equal(s.actions.canResolve(s.ont.get(id), as(s, "P-043")), false);
  for (const who of ["P-012", "P-008", "P-001"]) assert.equal(s.actions.canResolve(s.ont.get(id), as(s, who)), true, who);
  // the planner and the finance officer hold supervisor clearance but not the role
  for (const who of ["P-004", "P-044"]) assert.equal(s.actions.canResolve(s.ont.get(id), as(s, who)), false, who);
  assert.equal(s.actions.resolve(id, { verdict: "approve", by: as(s, "P-012") }).status, "done");
});

test("U1: /api/proposals says who may resolve each and the role that approves; the server refuses the rest", async () => {
  const id = dose(sys).id;
  const clerk = (await call("/api/proposals?state=open", "P-043")).json.find((p) => p.id === id);
  assert.deepEqual([clerk.canResolve, clerk.approverRole], [false, "process controller"]);
  const pc = (await call("/api/proposals?state=open", "P-012")).json.find((p) => p.id === id);
  assert.equal(pc.canResolve, true);
  const r = await call(`/api/proposals/${id}/resolve`, "P-043", { method: "POST", body: { verdict: "approve" } });
  assert.equal(r.status, 403);
  assert.ok((await call("/api/console", "P-043")).json.proposals.every((p) => typeof p.canResolve === "boolean"));
});

test("U1: Reverse is offered only to those the server lets reverse", async () => {
  const s = createSystem({ seed: 7 });
  const d = s.actions.resolve(dose(s).id, { verdict: "approve", by: as(s, "P-012") }).decision;
  // the agent did it and the controller only approved: a supervisor reverses it, another controller does not
  assert.equal(s.actions.canReverse(d, as(s, "P-013")), false);
  assert.equal(s.actions.canReverse(d, as(s, "P-008")), true);
  assert.equal(s.actions.reverse(d.id, as(s, "P-013")).status, "refused");
  // through the object page
  const srv2 = createServer(s);
  await new Promise((r) => srv2.listen(0, r));
  try {
    const get = async (id, who) => (await fetch(`http://127.0.0.1:${srv2.address().port}/api/objects/${id}`, { headers: { "x-acting-user": who } })).json();
    const dch = d.objects[0];
    const sup = (await get(dch, "P-008")).related.decisions.find((x) => x.id === d.id);
    assert.equal(sup.canReverse, true);
    const pcPage = await get(dch, "P-013");
    if (pcPage.related) assert.equal(pcPage.related.decisions.find((x) => x.id === d.id)?.canReverse ?? false, false);
  } finally { srv2.close(); }
});

test("U1: an object lists only the runs its viewer can see", async () => {
  const id = sys.runtime.runs()[0].read.find((x) => viewOf(sys, "P-028").get(x) && !viewOf(sys, "P-028").get(sys.runtime.runs()[0].id));
  assert.ok(id, "a run the millwright cannot see read something the millwright can");
  const runId = sys.runtime.runs()[0].id;
  assert.ok((await call(`/api/objects/${id}`, "P-001")).json.runs.some((r) => r.id === runId));
  assert.ok(!(await call(`/api/objects/${id}`, "P-028")).json.runs.some((r) => r.id === runId));
});

test("U1: Spec Triage titles a chat source by the sender's role, never their name", () => {
  const s = createSystem({ seed: 7 });
  s.runtime.run("Spec Triage", { actingUser: { id: "P-001", kind: "person", clearance: "manager", role: "works_manager" }, chain: false });
  const names = s.ont.list("Person").map((p) => p.name);
  const titles = s.ont.list("Proposal", (p) => p.action === "update_spec").flatMap((p) => p.params.passedOver.map((x) => x.title));
  for (const t of titles) assert.ok(!names.some((n) => t.includes(n)), t);
  assert.ok(titles.some((t) => /^chat from the [a-z ]+$/.test(t)), titles.join(" | "));
});

test("U1: the work order brief says the confirmer's role, not their name", () => {
  const s = createSystem({ seed: 7 });
  const b = jobBrief(s.ont.view({ id: "P-032", kind: "person", clearance: "technician" }), "WO-26044", { now: s.tel.now() });
  assert.equal(b.lines[1], "Target: delivery at 60% stroke 114–126 L/h (owner spec rev B, confirmed by the works manager).");
});

test("U1: Scribe's job card says who did the job by role and id, never by name", () => {
  const s = createSystem({ seed: 7 });
  s.runtime.run("Scribe", { actingUser: { id: "P-001", kind: "person", clearance: "manager" }, scope: { executionId: "EXE-H01" }, chain: false });
  const d = s.ont.list("Draft", (x) => x.kind === "job-card")[0], who = s.ont.get(s.ont.get("EXE-H01").personId);
  assert.ok(!d.body.includes(who.name), d.body);
  assert.ok(d.body.includes(`Done by the ${who.role.replace(/_/g, " ")} (${who.id})`), d.body);
});

test("U1: the Plant header gets the releaser's role", async () => {
  const m = (await call("/api/plant", "P-028")).json.model;
  assert.equal(m.release.byRole, "works manager");
});

test("U1: a stored answer is levelled at the asker and opens for them; peers below manager do not read a private one", () => {
  const s = createSystem({ seed: 7 });
  const tech = as(s, "P-028");
  const a = writeAnswer(s.ont, tech, { answer: "a", citations: [], model: "m" }, "t");
  assert.equal(a.minClearance, "technician");
  assert.ok(viewOf(s, "P-028").get(a.id), "the asker reads their own Claude answer");
  assert.equal(viewOf(s, "P-029").get(a.id), null, "another millwright does not");
  assert.ok(viewOf(s, "P-001").get(a.id), "the manager does");
  const issue = s.ont.upsert({ id: "ISS-U1", type: "Issue", title: "t", audience: ["P-028", "P-009"] });
  const b = writeAnswer(s.ont, tech, { answer: "b", citations: [{ id: issue.id }], model: null }, "t");
  assert.equal(b.minClearance, "technician");
  assert.ok(viewOf(s, "P-028").get(b.id));
  assert.equal(viewOf(s, "P-029").get(b.id), null);
  // a chat (no audience) read by Claude: the asker is still let in
  const c = writeAnswer(s.ont, tech, { answer: "c", citations: [], model: "m", audience: [] }, "t");
  assert.ok(viewOf(s, "P-028").get(c.id));
  // an operator's answer is never kept above the operator
  assert.equal(writeAnswer(s.ont, as(s, "P-043"), { answer: "d", citations: [], model: "m" }, "t").minClearance, "operator");
  // a public deterministic answer stays as before: the asker's level, no audience
  const e = writeAnswer(s.ont, tech, { answer: "e", citations: [{ id: "PRJ-RES2" }], model: null }, "t");
  assert.deepEqual([e.minClearance, e.audience], ["technician", null]);
});

test("U1: the Site Agent's saved answer opens for the technician who asked", async () => {
  const r = await call("/api/plant/ask", "P-028", { method: "POST", body: { question: "What alerts are active on HLP-B?" } });
  assert.equal(r.status, 200);
  assert.equal((await call(`/api/objects/${r.json.answerId}`, "P-028")).status, 200);
});

test("U1 fix round 1: an answer resting on a record the asker sees only by a grant is for the asker alone", () => {
  const s = createSystem({ seed: 7 });
  const tech = as(s, "P-028"), asset = "AST-50676"; // in zone Z06, above both millwrights
  s.ont.upsert({ id: "GRT-U1F", type: "Grant", kind: "job", to: "P-028", objects: [asset], audience: ["P-028"], minClearance: null });
  assert.ok(viewOf(s, "P-028").get(asset) && !viewOf(s, "P-029").get(asset));
  const msg = s.ont.upsert({ id: "MSG-U1F", type: "Message", text: "t", audience: ["P-028", "P-029"] });
  // read and cited: site-agent passes the shared chat's audience
  const read = [msg.id, asset];
  const a = writeAnswer(s.ont, tech, { answer: "x", citations: [{ id: asset }], model: "m", audience: audienceOf(s.ont, [...read, asset]), read }, "t");
  assert.ok(viewOf(s, "P-028").get(a.id), "the asker reads it");
  assert.equal(viewOf(s, "P-029").get(a.id), null, "a peer in the chat who cannot see the granted asset does not");
});

test("U1 fix round 2: the Site Agent reads a shared chat and a granted asset, cites neither; a peer still does not read the answer", async () => {
  const s = createSystem({ seed: 7 });
  const tech = as(s, "P-028"), asset = "AST-50676";
  s.ont.upsert({ id: "GRT-U1F", type: "Grant", kind: "job", to: "P-028", objects: [asset], audience: ["P-028"], minClearance: null });
  s.ont.upsert({ id: "MSG-U1F", type: "Message", text: "t", audience: ["P-028", "P-029"] });
  const tools = createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel, crosswalk: {} });
  const calls = [["get", { id: "MSG-U1F" }], ["get", { id: asset }]], got = [];
  let n = 0;
  const client = { beta: { messages: { create: async () => { const c = calls[n++]; return c ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${n}`, name: c[0], input: c[1] }] } : { stop_reason: "end_turn", content: [{ type: "text", text: "It looks fine." }] }; } } } };
  const run = tools.find((t) => t.name === "get").run;
  tools.find((t) => t.name === "get").run = async (...x) => { const out = await run(...x); got.push(out.found); return out; };
  const r = await createSiteAgent({ ont: s.ont, tel: s.tel, tools, client }).ask({ question: "anything on the chat?", viewer: tech });
  assert.deepEqual(got, [true, true], "both tool calls returned the record");
  assert.ok(viewOf(s, "P-028").get(r.answerId), "the asker reads it");
  assert.equal(viewOf(s, "P-029").get(r.answerId), null, "a peer in the chat who cannot see the granted asset does not");
});
