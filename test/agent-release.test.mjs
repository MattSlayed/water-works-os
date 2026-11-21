import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { SETTINGS, V1_SKILL, releasedFor, paramOf, ensureReleases, releaseHash } from "../src/agent-release.mjs";

const mgr = { id: "P-001", clearance: "manager" };
const NOW = "2026-11-21T00:00:00Z";
const outs = (sys) => ({
  alerts: sys.ont.list("Alert").map((a) => [a.title, a.severity]).sort(),
  props: sys.ont.list("Proposal").map((p) => [p.action, p.params.setpoint, p.params.value, p.params.assetId]).sort(),
});
const pw = (sys) => sys.runtime.run("Process Watch", { actingUser: mgr, chain: false });

test("v1 is seeded once with today's value", () => {
  const sys = createSystem({ seed: 7 });
  const r = sys.ont.get("AGR-process-watch-v1");
  assert.equal(r.type, "AgentRelease");
  assert.equal(r.state, "released");
  assert.equal(r.params.backwashMinRisk, 0.35);
  assert.equal(r.minClearance, "engineer");
  assert.equal(r.skill, V1_SKILL["Process Watch"]);
  assert.equal(r.hash, releaseHash({ agent: r.agent, version: r.version, skill: r.skill, params: r.params }));
  assert.match(r.hash, /^[0-9a-f]{64}$/);
  assert.equal(releasedFor(sys.ont, "Process Watch").id, r.id);
  assert.deepEqual(ensureReleases(sys.ont, NOW), []);
  assert.equal(sys.ont.list("AgentRelease").length, 1);
});

test("paramOf falls back to the default with no release", () => {
  const sys = createSystem({ seed: 7 });
  sys.ont.remove("AGR-process-watch-v1");
  assert.equal(releasedFor(sys.ont, "Process Watch"), null);
  assert.equal(paramOf(sys.ont, "Process Watch", "backwashMinRisk"), SETTINGS["Process Watch"].backwashMinRisk.default);
  assert.deepEqual(ensureReleases(sys.ont, NOW), ["AGR-process-watch-v1"]);
  assert.equal(paramOf(sys.ont, "Process Watch", "backwashMinRisk"), 0.35);
});

test("Process Watch output is unchanged under v1", () => {
  const before = createSystem({ seed: 7 }), after = createSystem({ seed: 7 });
  before.ont.remove("AGR-process-watch-v1");
  pw(before); pw(after);
  assert.ok(outs(after).alerts.length > 0);
  assert.deepEqual(outs(after), outs(before));
});

test("the alert still fires at 0.35 when backwashMinRisk is 0.60 but no proposal is made", () => {
  const ref = createSystem({ seed: 7 });
  pw(ref);
  assert.ok(outs(ref).props.some((p) => p[0] === "request_setpoint_change"), "fixture: v1 proposes a backwash");
  const sys = createSystem({ seed: 7 });
  const v1 = sys.ont.get("AGR-process-watch-v1");
  sys.ont.upsert({ ...v1, params: { backwashMinRisk: 0.6 } });
  const run = pw(sys);
  const o = outs(sys);
  assert.ok(o.alerts.some((a) => /filter breakthrough risk/.test(a[0])));
  const risks = run.calls.filter((c) => c.tool === "fn:breakthroughRisk").map((c) => c.result.score);
  assert.ok(risks.some((s) => s >= 0.35 && s < 0.6), "fixture: a filter risk sits in [0.35, 0.60)");
  assert.equal(o.props.filter((p) => p[0] === "request_setpoint_change" && p[2] === "now").length, risks.filter((s) => s >= 0.6).length);
});

test("AgentRun records releaseId", () => {
  const sys = createSystem({ seed: 7 });
  assert.equal(pw(sys).releaseId, "AGR-process-watch-v1");
  assert.equal(sys.runtime.run("Asset Watch", { actingUser: mgr, chain: false }).releaseId, null);
});
