import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { SETTINGS, V1_SKILL, REASON_CODES, releasedFor, paramOf, ensureReleases, releaseHash, casesFor, firesUnder, replayCases, searchSettings } from "../src/agent-release.mjs";
import { demoteIfNeeded } from "../src/harness.mjs";
import { snapshotOf } from "../src/state.mjs";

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

test("resuming saved state with the release removed re-seeds v1 and Process Watch uses 0.35", () => {
  const sys = createSystem({ seed: 7 });
  sys.ont.remove("AGR-process-watch-v1");
  const saved = JSON.parse(JSON.stringify(snapshotOf(sys)));
  assert.ok(saved.ont.removed.includes("AGR-process-watch-v1"));
  const again = createSystem({ seed: 7, state: saved });
  const r = again.ont.get("AGR-process-watch-v1");
  assert.equal(r?.state, "released");
  assert.equal(paramOf(again.ont, "Process Watch", "backwashMinRisk"), 0.35);
  assert.equal(pw(again).releaseId, "AGR-process-watch-v1");
  assert.ok(outs(again).props.some((p) => p[0] === "request_setpoint_change"));
});

const backwashProposal = (sys) => { pw(sys); return sys.ont.list("Proposal", (p) => p.action === "request_setpoint_change")[0]; };

test("a backwash proposal carries its snapshot and releaseId", () => {
  const sys = createSystem({ seed: 7 });
  const p = backwashProposal(sys);
  assert.equal(p.releaseId, "AGR-process-watch-v1");
  assert.deepEqual(Object.keys(p.snapshot).sort(), ["filter", "hoursToLimit", "risk"]);
  assert.equal(p.snapshot.filter, sys.ont.get(p.params.assetId).positionTag);
  assert.ok(p.snapshot.risk >= 0.35);
  const before = sys.ont.list("Proposal").length;
  const manual = sys.actions.invoke({ action: "request_setpoint_change", params: p.params, actor: { kind: "person", ...mgr } });
  assert.equal(manual.status, "done", JSON.stringify(manual));
  assert.equal(manual.decision.action, "request_setpoint_change");
  assert.equal(manual.decision.snapshot, undefined, "a person's direct request is not a replayable case");
  assert.equal(sys.ont.list("Proposal").length, before, "and makes no proposal");
});

test("reject with reasonCode stores it on Feedback and LearnedEval with the snapshot", () => {
  const sys = createSystem({ seed: 7 });
  const p = backwashProposal(sys);
  const r = sys.actions.resolve(p.id, { verdict: "reject", reason: "already backwashing", reasonCode: "already-requested", by: { kind: "person", ...mgr } });
  assert.equal(r.status, "rejected");
  const fb = sys.ont.list("Feedback", (f) => f.targetId === p.id)[0], le = sys.ont.list("LearnedEval", (e) => e.from === p.id)[0];
  assert.equal(fb.reasonCode, "already-requested");
  assert.equal(le.reasonCode, "already-requested");
  assert.deepEqual(le.snapshot, p.snapshot);
  assert.equal(le.releaseId, "AGR-process-watch-v1");
  assert.ok(REASON_CODES.includes("already-requested"));
});

test("an unknown reasonCode is refused", () => {
  const sys = createSystem({ seed: 7 });
  const p = backwashProposal(sys);
  const r = sys.actions.resolve(p.id, { verdict: "reject", reason: "no", reasonCode: "because", by: { kind: "person", ...mgr } });
  assert.equal(r.status, "refused");
  assert.match(r.reason, /reasonCode/);
  assert.equal(sys.ont.get(p.id).state, "open");
  assert.equal(sys.actions.resolve(p.id, { verdict: "reject", reason: "no", by: { kind: "person", ...mgr } }).status, "rejected");
});

test("edit-and-approve counts as an override but keeps the snapshot as a should-fire case", () => {
  const sys = createSystem({ seed: 7 });
  const p = backwashProposal(sys);
  const r = sys.actions.resolve(p.id, { verdict: "edit", params: { value: "later" }, reason: "wait for the next shift", reasonCode: "not-needed-yet", by: { kind: "person", ...mgr } });
  assert.notEqual(r.status, "refused");
  const fb = sys.ont.list("Feedback", (f) => f.targetId === p.id)[0];
  assert.equal(fb.verdict, "edit");
  assert.equal(fb.reasonCode, "not-needed-yet");
  const after = sys.ont.get(p.id);
  assert.equal(after.state, "edited");
  assert.deepEqual(after.snapshot, p.snapshot);
});

test("a new release starts a fresh demotion window; seeded proposals are ignored", () => {
  const sys = createSystem({ seed: 7 });
  const spec = { name: "Process Watch", mode: "bounded", promotion: { maxStalePct: 100 } };
  const prop = (i, extra = {}) => { const id = `PRP-T${i}`; sys.ont.upsert({ id, type: "Proposal", action: "request_setpoint_change", actorId: "Process Watch", actorKind: "agent", state: "rejected", releaseId: "AGR-process-watch-v1", ...extra });
    sys.ont.upsert({ id: `FBK-T${i}`, type: "Feedback", targetId: id, verdict: "reject" }); };
  for (let i = 0; i < 5; i++) prop(i, i === 4 ? { seeded: true } : {});
  assert.equal(demoteIfNeeded(sys.ont, spec, {}), null, "4 real + 1 seeded: seeded is ignored");
  prop(9, {});
  assert.match(demoteIfNeeded(sys.ont, spec, {}), /overrode 5 of its last 20/);
  const v1 = sys.ont.get("AGR-process-watch-v1");
  sys.ont.upsert({ ...v1, id: "AGR-process-watch-v2", version: 2 });
  assert.equal(demoteIfNeeded(sys.ont, spec, {}), null);
});

test("a legacy proposal with no releaseId counts toward demotion under v1 but not after v2", () => {
  const sys = createSystem({ seed: 7 });
  const spec = { name: "Process Watch", mode: "bounded", promotion: { maxStalePct: 100 } };
  for (let i = 0; i < 5; i++) {
    sys.ont.upsert({ id: `PRP-L${i}`, type: "Proposal", action: "request_setpoint_change", actorId: "Process Watch", actorKind: "agent", state: "rejected" });
    sys.ont.upsert({ id: `FBK-L${i}`, type: "Feedback", targetId: `PRP-L${i}`, verdict: "reject" });
  }
  assert.match(demoteIfNeeded(sys.ont, spec, {}), /overrode 5 of its last 20/);
  sys.ont.upsert({ ...sys.ont.get("AGR-process-watch-v1"), id: "AGR-process-watch-v2", version: 2 });
  assert.equal(demoteIfNeeded(sys.ont, spec, {}), null);
});

// the story: six holds (0.35..0.41) and four fires (0.45..0.70) leave 0.42 as the smallest move from 0.35 that satisfies everyone
const HOLDS = [0.35, 0.36, 0.37, 0.38, 0.40, 0.41], FIRES = [0.45, 0.52, 0.61, 0.70];
const mkCase = (i, risk, expect) => ({ id: `C${i}`, snapshot: { filter: "F1", risk, hoursToLimit: 5 }, expect });
const story = () => [...HOLDS.map((r, i) => mkCase(i, r, "hold")), ...FIRES.map((r, i) => mkCase(10 + i, r, "fire"))];

test("firesUnder compares the snapshot risk to the setting", () => {
  assert.equal(firesUnder("Process Watch", { risk: 0.42 }, { backwashMinRisk: 0.42 }), true);
  assert.equal(firesUnder("Process Watch", { risk: 0.41 }, { backwashMinRisk: 0.42 }), false);
});

test("replayCases at 0.35 fails the six holds", () => {
  const r = replayCases(story(), "Process Watch", { backwashMinRisk: 0.35 });
  assert.deepEqual(r, { passed: 4, failed: ["C0", "C1", "C2", "C3", "C4", "C5"], total: 10 });
});

test("searchSettings finds the smallest move that passes every case", () => {
  assert.deepEqual(searchSettings(story(), "Process Watch", { backwashMinRisk: 0.35 }), { params: { backwashMinRisk: 0.42 }, passed: 10, total: 10, change: { backwashMinRisk: { from: 0.35, to: 0.42 } } });
});

test("searchSettings is null when a fire sits among the holds", () => {
  assert.equal(searchSettings([...story(), mkCase(99, 0.36, "fire")], "Process Watch", { backwashMinRisk: 0.35 }), null);
});

const resolveWith = (sys, p, verdict, by, extra = {}) => sys.actions.resolve(p.id, { verdict, reason: "r", reasonCode: "other", by: { kind: "person", ...by }, ...extra });

test("casesFor turns resolved proposals into cases with the resolver's role, never an id or name", () => {
  const sys = createSystem({ seed: 7 });
  pw(sys);
  const a = backwashProposal(sys);
  sys.ont.upsert({ ...a, id: "PRP-T2", state: "open" }); // a second proposal to approve
  const b = sys.ont.get("PRP-T2");
  const person = sys.ont.list("Person").find((x) => x.role && x.clearance === "manager") || sys.ont.get("P-001");
  resolveWith(sys, a, "reject", person, { reasonCode: "sensor-wrong" });
  resolveWith(sys, b, "approve", person);
  const { cases, unreplayable } = casesFor(sys.ont, "Process Watch");
  assert.equal(unreplayable, 0);
  assert.deepEqual(cases.map((x) => x.expect).sort(), ["fire", "hold"]);
  const hold = cases.find((x) => x.id === a.id);
  assert.deepEqual([hold.reasonCode, hold.reason, hold.role], ["sensor-wrong", "r", person.role]);
  assert.deepEqual(hold.snapshot, a.snapshot);
  const text = JSON.stringify(cases);
  assert.ok(!text.includes(person.id) && !text.includes(person.name), text);
  assert.equal(casesFor(sys.ont, "Process Watch", { sinceReleaseId: "AGR-nope" }).cases.length, 0);
  assert.equal(casesFor(sys.ont, "Process Watch", { sinceReleaseId: "AGR-process-watch-v1" }).cases.length, 2);
});

test("casesFor counts snapshotless resolved proposals as unreplayable and keeps seeded ones as cases", () => {
  const sys = createSystem({ seed: 7 });
  const base = { type: "Proposal", action: "request_setpoint_change", actorId: "Process Watch", actorKind: "agent", state: "rejected", resolvedBy: "P-001" };
  sys.ont.upsert({ id: "PRP-U1", ...base });
  sys.ont.upsert({ id: "PRP-S1", ...base, seeded: true, snapshot: { filter: "F1", risk: 0.4, hoursToLimit: 3 } });
  sys.ont.upsert({ id: "PRP-O1", ...base, state: "open", snapshot: { filter: "F1", risk: 0.4, hoursToLimit: 3 } });
  const r = casesFor(sys.ont, "Process Watch");
  assert.equal(r.unreplayable, 1);
  assert.deepEqual(r.cases.map((c) => c.id), ["PRP-S1"]);
});
