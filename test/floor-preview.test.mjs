import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { AGENT_SPECS } from "../src/agents.mjs";
import { specId, specFor, demoteIfNeeded } from "@novatek/core/harness.mjs";
import { boardPrincipal } from "../src/board-agent.mjs";

const person = (s, id) => { const p = s.ont.get(id); return { id: p.id, kind: "person", clearance: p.clearance, role: p.role }; };
const hlpBOf = (s) => s.ont.list("Asset", (a) => a.positionTag === "HLP-B")[0];
const setMode = (s, name, mode) => s.ont.upsert({ id: specId(name), type: "AgentSpec", mode });

test("preview Root Cause on HLP-B writes no Draft and no applied Decision", () => {
  const sys = createSystem();
  const before = sys.ont.list("Draft").length;
  const r = sys.runtime.run("Root Cause", { actingUser: person(sys, "P-028"), scope: { targetId: hlpBOf(sys).id }, chain: false, preview: true });
  assert.equal(r.status, "completed", r.error);
  assert.equal(sys.ont.list("Draft").length, before);
  assert.ok(r.outputs.length > 0);
  assert.ok(r.outputs.every((o) => o.status === "would"), JSON.stringify(r.outputs));
  assert.deepEqual(Object.keys(r.outputs[0].wouldBe).sort(), ["caps", "level", "params"]);
  assert.equal(r.outputs[0].ref, null);
  assert.equal(sys.ont.list("Decision", (d) => d.runId === r.id).length, 0);
  assert.ok(sys.ont.get(r.id), "the AgentRun itself is kept");
});

test("preview still grades hard constraints", () => {
  const sys = createSystem();
  const spec = sys.runtime.spec("Geo Watch");
  sys.runtime.register({ ...spec, autonomy: { ...spec.autonomy, propose_dose_change: "act" } }, (ctx) => { ctx.act("propose_dose_change", { chemicalId: "CHEM-CL2", change: "up" }); });
  const before = [sys.ont.list("Proposal").length, sys.ont.list("DoseChange").length];
  const r = sys.runtime.run("Geo Watch", { actingUser: person(sys, "P-001"), chain: false, preview: true });
  assert.ok(r.constraintHits.includes("chlorine-propose"), JSON.stringify(r.constraintHits));
  assert.equal(r.outputs[0].status, "would");
  assert.equal(r.outputs[0].wouldBe.level, "propose");
  assert.ok(r.outputs[0].wouldBe.caps.includes("chlorine-propose"));
  assert.deepEqual([sys.ont.list("Proposal").length, sys.ont.list("DoseChange").length], before);
  assert.ok(!sys.ont.get(specId("Geo Watch")).breaches, "a preview counts no breach");
});

test("preview writes no ShadowAction even for a shadow-mode agent", () => {
  const sys = createSystem();
  setMode(sys, "Root Cause", "shadow");
  const before = sys.ont.list("ShadowAction").length;
  const r = sys.runtime.run("Root Cause", { actingUser: person(sys, "P-028"), scope: { targetId: hlpBOf(sys).id }, chain: false, preview: true });
  assert.ok(r.outputs.length && r.outputs.every((o) => o.status === "would"));
  assert.equal(sys.ont.list("ShadowAction").length, before);
});

test("AgentRun carries contextId and an A2A state", () => {
  const sys = createSystem();
  const r = sys.runtime.run("Root Cause", { actingUser: person(sys, "P-001"), scope: { targetId: hlpBOf(sys).id }, chain: false });
  assert.equal(r.contextId, r.id);
  assert.equal(r.state, "COMPLETED");
  assert.equal(r.artifacts.length, r.outputs.length);
  assert.deepEqual(r.artifacts[0].data, { action: "draft_document", status: r.outputs[0].status, ref: r.outputs[0].ref });
  assert.ok(Array.isArray(r.artifacts[0].metadata.cites) && r.artifacts[0].metadata.cites.length);
  const c = sys.runtime.run("Root Cause", { actingUser: person(sys, "P-001"), scope: { targetId: hlpBOf(sys).id }, chain: false, contextId: "CTX-x" });
  assert.equal(c.contextId, "CTX-x");
  assert.equal(sys.ont.get(c.id).contextId, "CTX-x");
  setMode(sys, "Root Cause", "bounded");
  sys.ont.upsert({ id: specId("Root Cause"), type: "AgentSpec", state: "paused" });
  assert.equal(sys.runtime.run("Root Cause", { actingUser: person(sys, "P-001"), chain: false }).state, "REJECTED");
});

test("a BOARD principal at manager clearance sees no audience-bound object", () => {
  const sys = createSystem();
  const o = sys.ont.list("Channel", (c) => (c.audience || []).length === 1 && c.audience[0] === "P-028")[0];
  assert.ok(o, "a P-028-only object");
  assert.equal(sys.ont.view({ id: "BOARD:B1", clearance: "manager" }).get(o.id), null); // a view reads a hidden object as null
  assert.ok(sys.ont.view({ id: "P-001", clearance: "manager" }).get(o.id));
  assert.deepEqual(boardPrincipal({ id: "B1", minClearance: "supervisor" }), { id: "BOARD:B1", kind: "board", clearance: "supervisor", role: "board" });
  // the runtime accepts a board principal in preview only (design §2)
  const hlpB = hlpBOf(sys);
  assert.throws(() => sys.runtime.run("Root Cause", { actingUser: boardPrincipal({ id: "B1", minClearance: "manager" }), scope: { targetId: hlpB.id }, chain: false }), /preview/);
  assert.equal(sys.runtime.run("Root Cause", { actingUser: boardPrincipal({ id: "B1", minClearance: "manager" }), scope: { targetId: hlpB.id }, chain: false, preview: true }).status, "completed");
});

test("capability cards", () => {
  const names = AGENT_SPECS.filter((s) => s.delegable).map((s) => s.name);
  for (const n of ["Root Cause", "Technician Copilot", "Parts Readiness", "Scheduler", "Tag Matcher"]) assert.ok(names.includes(n), n);
  for (const s of AGENT_SPECS.filter((x) => x.delegable)) {
    assert.ok(Array.isArray(s.scopeKeys) && s.scopeKeys.length, `${s.name} scopeKeys`);
    assert.ok(typeof s.whenToUse === "string" && s.whenToUse.trim(), `${s.name} whenToUse`);
  }
});

test("a preview below propose autonomy still writes nothing (fix round 1)", () => {
  const sys = createSystem();
  sys.runtime.setAutonomy("Root Cause", "draft_document", "draft"); // draft_document needs draft: a real run would apply
  const before = sys.ont.list("Draft").length;
  const r = sys.runtime.run("Root Cause", { actingUser: person(sys, "P-028"), scope: { targetId: hlpBOf(sys).id }, chain: false, preview: true });
  assert.equal(sys.ont.list("Draft").length, before);
  assert.ok(r.outputs.length && r.outputs.every((o) => o.status === "would"), JSON.stringify(r.outputs));
  assert.equal(r.outputs[0].wouldBe.level, "draft");
});

test("preview runs never count toward the harness windows (fix round 1)", () => {
  const sys = createSystem();
  setMode(sys, "Root Cause", "bounded");
  for (let i = 0; i < 20; i++) sys.ont.upsert({ id: `RUN-P${i}`, type: "AgentRun", agent: "Root Cause", preview: true, refusals: [{ reason: "evidence stale: SEN-x 90 min" }] });
  const r = sys.runtime.run("Root Cause", { actingUser: person(sys, "P-001"), scope: { targetId: hlpBOf(sys).id }, chain: false });
  assert.equal(r.status, "completed", r.error);
  assert.equal(demoteIfNeeded(sys.ont, specFor(sys.ont, "Root Cause"), r), null);
  assert.equal(specFor(sys.ont, "Root Cause").mode, "bounded");
});

test("a board principal cannot run a studio agent, so the builder's clearance never widens it (fix round 1)", () => {
  const sys = createSystem();
  sys.ont.upsert({ id: specId("Root Cause"), type: "AgentSpec", builderId: "P-001" });
  assert.throws(() => sys.runtime.run("Root Cause", { actingUser: boardPrincipal({ id: "B1", minClearance: "technician" }), scope: { targetId: hlpBOf(sys).id }, chain: false, preview: true }), /board principal cannot run a studio agent/);
});
