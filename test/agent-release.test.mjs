import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem as createSeeded } from "../src/system.mjs";
import { SETTINGS, V1_SKILL, REASON_CODES, releasedFor, paramOf, ensureReleases, releaseHash, casesFor, firesUnder, replayCases, searchSettings, skillFor } from "../src/agent-release.mjs";
import { demoteIfNeeded } from "@novatek/core/harness.mjs";
import { snapshotOf } from "../src/state.mjs";
import { runEvals } from "../src/evals.mjs";
import { onShift } from "../src/people.mjs";

// Tasks 1-5 test from an empty backwash history; Task 6 (at the end) tests the history a fresh server ships with.
const createSystem = (o) => { const sys = createSeeded(o); for (const t of ["Proposal", "Feedback", "LearnedEval"]) for (const x of sys.ont.list(t, (x) => /^(PRP|FBK|LEV)-PW-H/.test(x.id))) sys.ont.remove(x.id); return sys; };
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
  assert.equal(sys.ont.list("AgentRelease").length, 2); // Process Watch and the Site Agent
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

test("casesFor and searchSettings ignore an agent with no settings and a Process Watch proposal that is not a backwash", () => {
  const sys = createSystem({ seed: 7 });
  const base = { type: "Proposal", actorKind: "agent", state: "rejected", resolvedBy: "P-001", snapshot: { filter: "F1", risk: 0.4, hoursToLimit: 3 } };
  sys.ont.upsert({ id: "PRP-X1", ...base, action: "request_setpoint_change", actorId: "Asset Watch" });
  sys.ont.upsert({ id: "PRP-X2", ...base, action: "create_work_order", actorId: "Process Watch" });
  sys.ont.upsert({ id: "PRP-X3", ...base, action: "create_work_order", actorId: "Process Watch", snapshot: undefined });
  assert.deepEqual(casesFor(sys.ont, "Asset Watch"), { cases: [], unreplayable: 0 });
  assert.deepEqual(casesFor(sys.ont, "Process Watch").cases.filter((c) => c.id.startsWith("PRP-X")), []);
  assert.equal(casesFor(sys.ont, "Process Watch").unreplayable, 0);
  assert.equal(searchSettings([], "Asset Watch", {}), null);
});

test("learned stays 0/0 for an agent without settings", async () => {
  const sys = createSystem({ seed: 7 });
  assert.deepEqual((await runEvals(() => createSystem({ seed: 7 }), "Asset Watch", sys.ont)).learned, { total: 0, replayable: 0 });
});

test("an edited verdict is a should-fire case, and sinceReleaseId leaves out a legacy proposal with no releaseId", () => {
  const sys = createSystem({ seed: 7 });
  const base = { type: "Proposal", action: "request_setpoint_change", actorId: "Process Watch", actorKind: "agent", resolvedBy: "P-001", snapshot: { filter: "F1", risk: 0.4, hoursToLimit: 3 } };
  sys.ont.upsert({ id: "PRP-E1", ...base, state: "edited", releaseId: "AGR-process-watch-v1" });
  sys.ont.upsert({ id: "PRP-E2", ...base, state: "approved" });
  const all = casesFor(sys.ont, "Process Watch").cases.filter((c) => c.id.startsWith("PRP-E"));
  assert.deepEqual(all.map((c) => c.expect), ["fire", "fire"]);
  assert.deepEqual(casesFor(sys.ont, "Process Watch", { sinceReleaseId: "AGR-process-watch-v1" }).cases.filter((c) => c.id.startsWith("PRP-E")).map((c) => c.id), ["PRP-E1"]);
});

// ---- Task 4: propose and release an agent version ----
const act = (sys, actor, action, params) => sys.actions.invoke({ action, params, actor: { kind: "person", clearance: sys.ont.get(actor).clearance, id: actor } });
const FDE = "P-047", ENG = "P-002", TECH = "P-028";
const propose = (sys, params, by = FDE, extra = {}) => act(sys, by, "propose_agent_release", { agent: "Process Watch", params, reason: "tune the backwash threshold", ...extra });
const releaseOf = (sys, id, by = "P-001", hash = releaseHash(sys.ont.get(id))) => act(sys, by, "release_agent_release", { releaseId: id, hash });
const holdAt = (sys, i, risk) => { const id = `PRP-H${i}`; sys.ont.upsert({ id, type: "Proposal", action: "request_setpoint_change", actorId: "Process Watch", actorKind: "agent", state: "rejected", resolvedBy: "P-001", snapshot: { filter: "F1", risk, hoursToLimit: 5 } }); return id; };

test("the FDE is a NOVATEK person, not a plant employee, with the c-author competence", () => {
  const sys = createSystem({ seed: 7 });
  const p = sys.ont.get(FDE);
  assert.deepEqual([p.role, p.clearance, p.orgId], ["forward_deployed_engineer", "engineer", "ORG-NOVATEK"]);
  assert.equal(sys.ont.get("ORG-NOVATEK").type, "Organisation");
  assert.ok(sys.ont.list("Competency", (c) => c.personId === FDE && c.competency === "c-author" && c.validTo === "2028-12-31").length);
  assert.equal(p.shift, null);
  assert.equal(onShift(sys.ont, p, "2026-10-14T07:00:00Z"), null, "a vendor engineer is not on a plant shift");
});

test("a reliability engineer and the FDE may propose; a technician may not", () => {
  for (const by of [ENG, FDE]) {
    const sys = createSystem({ seed: 7 });
    const r = propose(sys, { backwashMinRisk: 0.42 }, by);
    assert.equal(r.status, "done", JSON.stringify(r));
    const d = sys.ont.get(r.decision.objects[0]);
    assert.deepEqual([d.id, d.type, d.state, d.version, d.basedOn, d.proposedBy, d.minClearance], ["AGR-process-watch-v2", "AgentRelease", "draft", 2, "AGR-process-watch-v1", by, "engineer"]);
    assert.equal(d.hash, releaseHash(d));
    assert.deepEqual(d.params, { backwashMinRisk: 0.42 });
    assert.equal(d.skill, skillFor("Process Watch", V1_SKILL["Process Watch"], { backwashMinRisk: 0.42 }), "the backwash line says the new setting (F2)");
    assert.match(d.skill, /propose a backwash only at breakthrough risk 0\.42 or above; the alert still fires at 0\.35\.\n/);
    assert.equal(d.tests.passed, d.tests.total);
    assert.ok(sys.ont.list("Notification", (n) => n.aboutId === d.id && n.to.includes("P-001")).length);
  }
  const sys = createSystem({ seed: 7 });
  assert.equal(propose(sys, { backwashMinRisk: 0.42 }, TECH).status, "refused");
});

test("an engineer without a current c-author competence is refused", () => {
  const sys = createSystem({ seed: 7 });
  for (const c of sys.ont.list("Competency", (c) => c.personId === FDE)) sys.ont.upsert({ ...c, validTo: "2020-01-01" });
  assert.match(propose(sys, { backwashMinRisk: 0.42 }).reason, /c-author/);
});

test("the FDE cannot release, and an agent cannot release (human-only)", () => {
  const sys = createSystem({ seed: 7 });
  const id = propose(sys, { backwashMinRisk: 0.42 }).decision.objects[0];
  assert.equal(releaseOf(sys, id, FDE).status, "refused");
  assert.equal(releaseOf(sys, id, ENG).status, "refused");
  const hash = releaseHash(sys.ont.get(id));
  const agent = sys.actions.invoke({ action: "release_agent_release", params: { releaseId: id, hash }, actor: { kind: "agent", id: "Process Watch", clearance: "manager" } });
  assert.notEqual(agent.status, "done");
  assert.equal(sys.ont.get(id).state, "draft");
  assert.equal(releaseOf(sys, id).status, "done");
  assert.equal(propose(sys, { backwashMinRisk: 0.45 }).status, "done");
});

test("out-of-bounds, unknown and non-number settings are refused naming the bounds", () => {
  const sys = createSystem({ seed: 7 });
  assert.match(propose(sys, { backwashMinRisk: 0.2 }).reason, /backwashMinRisk.*0\.35.*0\.6/);
  assert.match(propose(sys, { backwashMinRisk: 0.7 }).reason, /backwashMinRisk.*0\.35.*0\.6/);
  assert.match(propose(sys, { backwashMinRisk: "0.4" }).reason, /backwashMinRisk must be a number between 0\.35 and 0\.6/);
  assert.match(propose(sys, { backwashMinRisk: NaN }).reason, /backwashMinRisk must be a number between 0\.35 and 0\.6/);
  assert.match(propose(sys, { nope: 1 }).reason, /unknown setting nope.*its settings are backwashMinRisk/);
  assert.match(propose(sys, {}).reason, /no change/);
  assert.match(propose(sys, { backwashMinRisk: 0.35 }).reason, /no change/);
  assert.match(propose(sys, { backwashMinRisk: 0.4 }, FDE, { agent: "Asset Watch" }).reason, /no adjustable settings/);
  assert.equal(sys.ont.list("AgentRelease").length, 2); // Process Watch and the Site Agent
});

test("a second open draft is refused", () => {
  const sys = createSystem({ seed: 7 });
  assert.equal(propose(sys, { backwashMinRisk: 0.42 }).status, "done");
  assert.match(propose(sys, { backwashMinRisk: 0.45 }, ENG).reason, /open draft/);
});

test("a failing replay is refused without overrideReason and accepted with it", () => {
  const sys = createSystem({ seed: 7 });
  const hold = holdAt(sys, 1, 0.40);
  const no = propose(sys, { backwashMinRisk: 0.36 });
  assert.equal(no.status, "refused");
  assert.ok(no.reason.includes(hold) && /fail 1 of 1 past decisions/.test(no.reason), no.reason);
  assert.equal(sys.ont.list("AgentRelease").length, 2); // Process Watch and the Site Agent
  const ok = propose(sys, { backwashMinRisk: 0.36 }, FDE, { overrideReason: "the sensor on F1 was wrong that day" });
  assert.equal(ok.status, "done", JSON.stringify(ok));
  const d = sys.ont.get(ok.decision.objects[0]);
  assert.equal(d.overrideReason, "the sensor on F1 was wrong that day");
  assert.equal(d.tests.passed, d.tests.total - 1);
  assert.ok(d.evidence.includes(hold));
});

test("a draft keeps the suggestion id it came from", () => {
  const sys = createSystem({ seed: 7 });
  assert.equal(sys.ont.get(propose(sys, { backwashMinRisk: 0.42 }, FDE, { fromSuggestion: "SUG-00001" }).decision.objects[0]).fromSuggestion, "SUG-00001");
  const sys2 = createSystem({ seed: 7 });
  assert.equal(sys2.ont.get(propose(sys2, { backwashMinRisk: 0.42 }).decision.objects[0]).fromSuggestion ?? null, null);
});

test("release needs the shown hash", () => {
  const sys = createSystem({ seed: 7 });
  const id = propose(sys, { backwashMinRisk: 0.42 }).decision.objects[0];
  assert.match(releaseOf(sys, id, "P-001", "0".repeat(64)).reason, /changed since you read it/);
  assert.match(act(sys, "P-001", "release_agent_release", { releaseId: id }).reason, /missing params: hash/);
  const shown = sys.ont.get(id).hash;
  sys.ont.upsert({ ...sys.ont.get(id), params: { backwashMinRisk: 0.5 } });
  assert.match(releaseOf(sys, id, "P-001", shown).reason, /changed since you read it/);
  assert.equal(sys.ont.get(id).state, "draft");
});

test("releasing supersedes the previous version and Process Watch reads the new value", () => {
  const sys = createSystem({ seed: 7 });
  const id = propose(sys, { backwashMinRisk: 0.42 }).decision.objects[0];
  const r = releaseOf(sys, id);
  assert.equal(r.status, "done", JSON.stringify(r));
  assert.deepEqual([sys.ont.get(id).state, sys.ont.get(id).releasedBy, sys.ont.get("AGR-process-watch-v1").state], ["released", "P-001", "superseded"]);
  assert.ok(sys.ont.get(id).releasedAt);
  assert.equal(paramOf(sys.ont, "Process Watch", "backwashMinRisk"), 0.42);
  assert.match(releaseOf(sys, id).reason, /not a draft/);
  assert.match(act(sys, "P-001", "release_agent_release", { releaseId: "nope", hash: "x" }).reason, /not found/);
});

test("releasing an older version is refused", () => {
  const sys = createSystem({ seed: 7 });
  const id = propose(sys, { backwashMinRisk: 0.42 }).decision.objects[0];
  sys.ont.upsert({ ...sys.ont.get("AGR-process-watch-v1"), id: "AGR-process-watch-v3", version: 3 });
  assert.match(releaseOf(sys, id).reason, /older than the released v3/);
  assert.equal(sys.ont.get(id).state, "draft");
});

test("rollback releases the old value as v3, and the history records proposedRole forward_deployed_engineer", () => {
  const sys = createSystem({ seed: 7 });
  releaseOf(sys, propose(sys, { backwashMinRisk: 0.42 }).decision.objects[0]);
  const v3 = propose(sys, { backwashMinRisk: 0.35 }, FDE, { reason: "roll back: the filters ran dirty" });
  assert.equal(v3.decision.objects[0], "AGR-process-watch-v3", JSON.stringify(v3));
  assert.equal(releaseOf(sys, "AGR-process-watch-v3").status, "done");
  assert.equal(paramOf(sys.ont, "Process Watch", "backwashMinRisk"), 0.35);
  const hist = sys.ont.list("AgentRelease", (r) => r.agent === "Process Watch").sort((a, b) => a.version - b.version);
  assert.deepEqual(hist.map((r) => r.state), ["superseded", "superseded", "released"]);
  assert.deepEqual(hist.map((r) => r.proposedRole), [null, "forward_deployed_engineer", "forward_deployed_engineer"]);
  assert.equal(sys.ont.get("AGR-process-watch-v3").basedOn, "AGR-process-watch-v2");
});

test("a proposal can be reversed and leaves no open draft", () => {
  const sys = createSystem({ seed: 7 });
  const r = propose(sys, { backwashMinRisk: 0.42 });
  const out = sys.actions.reverse(r.decision.id, { kind: "person", id: FDE, clearance: "engineer" });
  assert.notEqual(out.status, "refused", JSON.stringify(out));
  assert.equal(sys.ont.get("AGR-process-watch-v2").state, "withdrawn");
  assert.equal(propose(sys, { backwashMinRisk: 0.45 }).status, "done");
});

test("a released version cannot be reversed away; the release stands and the next proposal works", () => {
  const sys = createSystem({ seed: 7 });
  const r = propose(sys, { backwashMinRisk: 0.42 });
  const id = r.decision.objects[0];
  assert.equal(releaseOf(sys, id).status, "done");
  const out = sys.actions.reverse(r.decision.id, { kind: "person", id: FDE, clearance: "engineer" });
  assert.equal(out.status, "refused", JSON.stringify(out));
  assert.match(out.reason, /AGR-process-watch-v2 is released; propose a new version/);
  assert.equal(sys.ont.get(id).state, "released");
  assert.equal(paramOf(sys.ont, "Process Watch", "backwashMinRisk"), 0.42);
  assert.equal(propose(sys, { backwashMinRisk: 0.5 }).status, "done");
});

test("propose works when no version is released (compares against the defaults)", () => {
  const sys = createSystem({ seed: 7 });
  sys.ont.remove("AGR-process-watch-v1");
  assert.match(propose(sys, { backwashMinRisk: 0.35 }).reason, /no change/);
  const r = propose(sys, { backwashMinRisk: 0.42 });
  assert.equal(r.status, "done", JSON.stringify(r));
  const d = sys.ont.get(r.decision.objects[0]);
  assert.deepEqual([d.version, d.basedOn, d.skill], [1, null, skillFor("Process Watch", V1_SKILL["Process Watch"], { backwashMinRisk: 0.42 })]);
});

test("a new execution's audience leaves out the NOVATEK FDE but keeps the plant's engineers", () => {
  const sys = createSystem({ seed: 7 });
  const hlpb = sys.ont.list("Asset", (a) => a.positionTag === "HLP-B")[0];
  const wo = sys.ont.list("WorkOrder", (w) => w.title === "HLP-B: 6-monthly inspection and overhaul")[0];
  const as = (id) => ({ kind: "person", id, clearance: sys.ont.get(id).clearance });
  const go = (action, params, who) => sys.actions.invoke({ action, params, actor: as(who) });
  const pt = go("open_permit", { assetId: hlpb.id, kind: "general", holderId: "P-028" }, "P-009").decision.objects[0];
  go("record_isolation", { permitId: pt, point: "x" }, "P-009");
  go("verify_isolation", { permitId: pt, point: "x" }, "P-008");
  const ex = sys.ont.get(go("start_execution", { workOrderId: wo.id, personId: "P-028" }, "P-028").decision.objects[0]);
  assert.ok(ex.audience.includes("P-002") && ex.audience.includes("P-003") && ex.audience.includes("P-028"), ex.audience.join());
  assert.ok(!ex.audience.includes(FDE));
});

// ---- Task 5: Agent Steward ----
const SYSU = { kind: "person", id: "SYSTEM", clearance: "manager", role: "system" };
const steward = (sys) => sys.runtime.run("Agent Steward", { actingUser: SYSU, chain: false });
const sugsOf = (sys) => sys.ont.list("Suggestion", (s) => s.signal === "agent-pattern");
const daysAgo = (sys, d) => new Date(Date.parse(sys.tel.now()) - d * 86400000).toISOString();
// a resolved backwash proposal under v1 with the person's feedback
function resolved(sys, i, risk, expect, { code = null, reason = null, ago = 2 } = {}) {
  const id = `PRP-S${i}`;
  sys.ont.upsert({ id, type: "Proposal", action: "request_setpoint_change", actorId: "Process Watch", actorKind: "agent", state: expect === "hold" ? "rejected" : "approved", releaseId: "AGR-process-watch-v1",
    resolvedBy: "P-001", resolvedAt: daysAgo(sys, ago), snapshot: { filter: "F1", risk, hoursToLimit: 5 } });
  if (code || reason) sys.ont.upsert({ id: `FBK-S${i}`, type: "Feedback", targetId: id, verdict: "reject", reasonCode: code, comment: reason });
  return id;
}
const fill = (sys, holds, fires, opt = () => ({})) => { holds.forEach((r, i) => resolved(sys, i, r, "hold", opt(i))); fires.forEach((r, i) => resolved(sys, 20 + i, r, "fire")); };

test("steward drafts 0.42 from the six holds and four fires", () => {
  const sys = createSystem({ seed: 7 });
  fill(sys, HOLDS, FIRES, () => ({ code: "not-needed-yet", reason: "filter was only just backwashed" }));
  steward(sys);
  const sugs = sugsOf(sys);
  assert.deepEqual(sugs.map((s) => s.personId).sort(), ["P-002", "P-003", FDE], "every current c-author holder, the FDE included");
  const s = sugs[0];
  assert.equal(s.key, "Process Watch|AGR-process-watch-v1");
  assert.equal(s.state, "open");
  assert.equal(s.proposal.action, "propose_agent_release");
  assert.equal(s.proposal.params.agent, "Process Watch");
  assert.deepEqual(s.proposal.params.params, { backwashMinRisk: 0.42 });
  assert.equal(s.proposal.params.skill, V1_SKILL["Process Watch"].replace(/^- Propose a backwash.*$/m, "- At Riverbend, propose a backwash only at breakthrough risk 0.42 or above; the alert still fires at 0.35. Operators said: filter was only just backwashed."));
  assert.match(s.proposal.params.skill, /^# Process Watch/);
  assert.match(s.proposal.params.skill, /Never write to the control system/);
  assert.match(s.proposal.params.reason, /0\.42/);
  assert.equal(s.evidence.length, 10);
  assert.ok(s.basis.split("\n").some((l) => /risk 0\.38 would hold at 0\.42/.test(l)));
  // the person's own propose is the decision: the suggestion's proposal goes through propose_agent_release
  const r = act(sys, FDE, "propose_agent_release", s.proposal.params);
  assert.equal(r.status, "done", JSON.stringify(r));
});

test("below threshold it drafts nothing", () => {
  const sys = createSystem({ seed: 7 });
  fill(sys, [0.36, 0.37, 0.38, 0.40], FIRES, (i) => ({ code: i < 2 ? "not-needed-yet" : "sensor-wrong" })); // 4 holds, 2 + 2
  const n = sys.ont.list("Notification").length;
  steward(sys);
  assert.equal(sugsOf(sys).length, 0);
  assert.equal(sys.ont.list("Notification").length, n);
});

test("holds older than 14 plant days do not count", () => {
  const sys = createSystem({ seed: 7 });
  HOLDS.forEach((r, i) => resolved(sys, i, r, "hold", { code: "other", ago: 15 + i }));
  steward(sys);
  assert.equal(sugsOf(sys).length, 0);
});

test("it groups free-text reasons when no code", () => {
  const sys = createSystem({ seed: 7 });
  fill(sys, [0.36, 0.37, 0.38], [0.5], (i) => ({ reason: ["Just backwashed.", "just backwashed", " Just  backwashed! "][i] }));
  steward(sys);
  const sugs = sugsOf(sys);
  assert.equal(sugs.length, 3);
  assert.match(sugs[0].proposal.params.skill, /Operators said: Just backwashed\./);
  assert.deepEqual(sugs[0].proposal.params.params, { backwashMinRisk: 0.39 });
});

test("when nothing passes it notifies the current c-author holders instead", () => {
  const sys = createSystem({ seed: 7 });
  fill(sys, HOLDS, [...FIRES, 0.36], () => ({ code: "other" })); // a fire among the holds: no setting satisfies everyone
  steward(sys);
  assert.equal(sugsOf(sys).length, 0);
  const ns = sys.ont.list("Notification", (n) => /needs a person: a skill or connector change, not a setting/.test(n.message));
  assert.equal(ns.length, 1);
  assert.deepEqual([].concat(ns[0].to).sort(), ["P-002", "P-003", FDE].sort(), "every current c-author holder, the FDE included (F7)");
  steward(sys);
  assert.equal(sys.ont.list("Notification", (n) => /needs a person/.test(n.message)).length, 1, "once a week");
});

test("a pattern whose best setting is today's setting proposes nothing", () => {
  const sys = createSystem({ seed: 7 });
  fill(sys, [0.30, 0.30, 0.30, 0.30, 0.30], [0.5], () => ({ code: "other" })); // holds below the 0.35 floor are already held
  steward(sys);
  assert.equal(sugsOf(sys).length, 0);
  assert.equal(sys.ont.list("Notification", (n) => /needs a person/.test(n.message)).length, 0);
});

test("only one open suggestion per agent and release", () => {
  const sys = createSystem({ seed: 7 });
  fill(sys, HOLDS, FIRES, () => ({ code: "other" }));
  steward(sys);
  steward(sys);
  assert.equal(sugsOf(sys).length, 3);
  assert.equal(new Set(sugsOf(sys).map((s) => s.personId)).size, 3);
});

test("it cannot create AgentRelease or LearnedEval", () => {
  const sys = createSystem({ seed: 7 });
  fill(sys, HOLDS, FIRES, () => ({ code: "other" }));
  const releases = sys.ont.list("AgentRelease").length, learned = sys.ont.list("LearnedEval").length;
  const run = steward(sys);
  assert.deepEqual([...new Set(run.calls.filter((c) => !c.tool.startsWith("fn:")).map((c) => c.tool))], ["record_suggestion"]);
  assert.equal(sys.ont.list("AgentRelease").length, releases);
  assert.equal(sys.ont.list("LearnedEval").length, learned);
  const ag = { kind: "agent", id: "Agent Steward", clearance: "manager", onBehalfOf: "SYSTEM" };
  assert.equal(sys.actions.invoke({ action: "propose_agent_release", params: { agent: "Process Watch", params: { backwashMinRisk: 0.42 }, reason: "x" }, actor: ag }).status, "refused");
});

test("record_suggestion from Agent Steward needs a current c-author holder and signal agent-pattern", () => {
  const sys = createSystem({ seed: 7 });
  const ag = { kind: "agent", id: "Agent Steward", clearance: "manager", onBehalfOf: "SYSTEM" };
  const sug = (personId, signal = "agent-pattern") => sys.actions.invoke({ action: "record_suggestion", params: { personId, signal, key: "k", title: "t" }, actor: ag });
  assert.equal(sug(TECH).status, "refused");
  assert.equal(sug(ENG, "other").status, "refused");
  assert.equal(sug(ENG).status, "done");
  assert.equal(sug(ENG).status, "refused", "duplicate per key and person");
});

test("the suggestion basis names roles and dates only", () => {
  const sys = createSystem({ seed: 7 });
  fill(sys, HOLDS, FIRES, () => ({ code: "other", reason: "sensor reading high" }));
  steward(sys);
  const s = sugsOf(sys)[0];
  assert.ok(s.basis.split("\n").length >= 6);
  for (const p of sys.ont.list("Person")) assert.ok(!s.basis.includes(p.id) && !s.basis.includes(p.name), `${p.id} ${p.name}`);
  assert.match(s.basis, /Works manager, \d{4}-\d{2}-\d{2}/); // a role label, not its code (fix wave 3, V4, D-1)
});

test("a reason that names a person reaches neither the basis nor the skill text; a code with no text shows its label", () => {
  const sys = createSystem({ seed: 7 });
  const name = sys.ont.list("Person", (p) => p.role === "process_controller")[0].name;
  fill(sys, HOLDS, FIRES, (i) => (i < 3 ? { code: "other", reason: `${name} says the filter was only just backwashed` } : { code: "not-needed-yet" }));
  steward(sys);
  const s = sugsOf(sys)[0], text = `${s.basis}\n${s.proposal.params.skill}`;
  assert.ok(!text.includes(name) && text.includes("[withheld]"), text);
  assert.ok(!text.includes("not-needed-yet") && s.basis.includes("not needed yet"), text);
  const sys2 = createSystem({ seed: 7 });
  fill(sys2, HOLDS, FIRES, () => ({ code: "sensor-wrong" }));
  steward(sys2);
  assert.match(sugsOf(sys2)[0].proposal.params.skill, /Operators said: sensor looks wrong\./);
});

// ---- Task 6: seeded backwash history for a fresh server ----
test("a fresh system's Agent Steward drafts 0.42", () => {
  const sys = createSeeded({ seed: 7 });
  steward(sys);
  const sugs = sugsOf(sys);
  assert.equal(sugs.length, 3, "every current c-author holder");
  assert.deepEqual(sugs[0].proposal.params.params, { backwashMinRisk: 0.42 });
  assert.equal(sugs[0].evidence.length, 10);
  assert.match(sugs[0].proposal.params.skill, /Operators said: Not needed yet: headloss still low\./);
});

test("the seeded history keeps v1 behaviour unchanged", () => {
  const sys = createSeeded({ seed: 7 });
  const props = sys.ont.list("Proposal", (p) => /^PRP-PW-H\d\d$/.test(p.id));
  assert.equal(props.length, 10);
  assert.ok(props.every((p) => p.seeded === true && p.releaseId === "AGR-process-watch-v1" && p.actorId === "Process Watch" && p.params.setpoint === "initiate backwash"));
  assert.equal(sys.ont.list("Feedback", (f) => /^FBK-PW-H/.test(f.id)).length, 6);
  assert.equal(sys.ont.list("LearnedEval", (l) => /^LEV-PW-H/.test(l.id)).length, 6);
  assert.equal(sys.ont.get("AGR-process-watch-v1").params.backwashMinRisk, 0.35);
  const spec = { name: "Process Watch", mode: "bounded", promotion: { maxStalePct: 100 } };
  assert.equal(demoteIfNeeded(sys.ont, spec, {}), null, "seeded rejections never demote");
  const { cases } = casesFor(sys.ont, "Process Watch");
  assert.equal(cases.length, 10);
  assert.deepEqual(replayCases(cases, "Process Watch", { backwashMinRisk: 0.35 }).failed.length, 6);
  assert.deepEqual(replayCases(cases, "Process Watch", { backwashMinRisk: 0.42 }).failed, []);
  assert.ok(cases.some((c) => c.role === "shift_supervisor") && cases.some((c) => c.role === "process_controller"));
});

// ---- Task 8: the adapters' view over HTTP ----
import { createServer } from "@novatek/server/server.mjs";
const serve = async (sys) => { const srv = createServer(sys); await new Promise((r) => srv.listen(0, r)); const base = `http://127.0.0.1:${srv.address().port}`; return { srv, get: async (p, as = "P-001") => { const r = await fetch(base + p, { headers: { "x-acting-user": as } }); return { status: r.status, body: await r.json() }; }, post: async (p, body, as = "P-001") => { const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": as }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; } }; };

test("adapt route refuses below engineer", async () => {
  const { srv, get } = await serve(createSeeded({ seed: 7 }));
  try {
    assert.equal((await get("/api/agents/Process%20Watch/adapt", TECH)).status, 403);
    assert.equal((await get("/api/agents/Process%20Watch/adapt", ENG)).status, 200);
    assert.equal((await get("/api/agents/Scribe/adapt")).status, 404, "an agent with no settings has nothing to adapt");
  } finally { srv.close(); }
});

test("payload names roles, never person ids or names", async () => {
  const sys = createSeeded({ seed: 7 });
  const { srv, get } = await serve(sys);
  try {
    const id = propose(sys, { backwashMinRisk: 0.42 }, FDE, { fromSuggestion: "SUG-1" }).decision.objects[0];
    const { body } = await get("/api/agents/Process%20Watch/adapt", "P-001");
    const text = JSON.stringify(body);
    assert.ok(!/\bP-\d{3}\b/.test(text), "no person id");
    for (const p of sys.ont.list("Person")) assert.ok(!text.includes(p.name), `no name: ${p.name}`);
    const draft = body.drafts.find((d) => d.id === id);
    assert.equal(draft.proposedRole, "forward_deployed_engineer");
    assert.equal(draft.hash, releaseHash(sys.ont.get(id)), "a manager gets the hash to release");
    assert.equal(body.mayRelease, true);
    const eng = (await get("/api/agents/Process%20Watch/adapt", ENG)).body;
    assert.equal(eng.drafts[0].hash, undefined, "an engineer does not");
    assert.deepEqual([eng.mayRelease, eng.mayPropose], [false, true]);
    assert.equal(body.history[0].releasedBy, "works_manager");
  } finally { srv.close(); }
});

test("perVersion counts match the seeded history, and reasons count its holds", async () => {
  const { srv, get } = await serve(createSeeded({ seed: 7 }));
  try {
    const b = (await get("/api/agents/Process%20Watch/adapt", ENG)).body;
    const v1 = b.perVersion.find((x) => x.releaseId === "AGR-process-watch-v1");
    assert.deepEqual([v1.proposals, v1.approved, v1.edited, v1.rejected, v1.seeded], [10, 4, 0, 6, 10]);
    assert.equal(b.reasons.reduce((n, r) => n + r.count, 0), 6);
    assert.ok(b.reasons.every((r) => r.label && r.last));
    assert.deepEqual(b.settings.backwashMinRisk, { default: 0.35, min: 0.35, max: 0.60, unit: "breakthrough risk", label: "Propose a backwash at or above" });
    assert.equal(b.released.version, 1);
  } finally { srv.close(); }
});

test("handover counts a steward-drafted FDE release in 2026-Q4", async () => {
  const sys = createSeeded({ seed: 7 });
  const { srv, get } = await serve(sys);
  try {
    const id = propose(sys, { backwashMinRisk: 0.42 }, FDE, { fromSuggestion: "SUG-1" }).decision.objects[0];
    assert.equal(releaseOf(sys, id).status, "done");
    const h = (await get("/api/agents/Process%20Watch/adapt", ENG)).body.handover;
    assert.deepEqual(h, [{ quarter: "2026-Q4", byFde: 1, byPlant: 0, fromSteward: 1 }], sys.ont.get(id).releasedAt);
  } finally { srv.close(); }
});

test("the steward's suggestion reaches its holder only, as an action and params", async () => {
  const sys = createSeeded({ seed: 7 });
  steward(sys);
  const { srv, get } = await serve(sys);
  try {
    const s = (await get("/api/agents/Process%20Watch/adapt", FDE)).body.suggestion;
    assert.equal(s.proposal.action, "propose_agent_release");
    assert.deepEqual(s.proposal.params.params, { backwashMinRisk: 0.42 });
    assert.equal((await get("/api/agents/Process%20Watch/adapt", "P-001")).body.suggestion, null);
  } finally { srv.close(); }
});

test("agent acceptance and proposal counts skip the seeded history", async () => {
  const { srv, get } = await serve(createSeeded({ seed: 7 }));
  try {
    const pw = (await get("/api/agents")).body.find((a) => a.name === "Process Watch");
    assert.equal(pw.acceptance, null, "ten seeded decisions are not a track record");
    assert.equal(pw.proposals, 0);
  } finally { srv.close(); }
});

test("a skill over 3500 characters is refused naming the limit", () => {
  const sys = createSystem({ seed: 7 });
  const r = propose(sys, { backwashMinRisk: 0.42 }, FDE, { skill: "x".repeat(3501) });
  assert.equal(r.status, "refused");
  assert.match(r.reason, /3500/);
  assert.equal(propose(sys, { backwashMinRisk: 0.42 }, FDE, { skill: "x".repeat(3500) }).status, "done");
});

test("a rejection posted with a reasonCode lands on its Feedback", async () => {
  const sys = createSeeded({ seed: 7 });
  const { srv, post } = await serve(sys);
  try {
    sys.ont.upsert({ ...sys.ont.get("PRP-PW-H01"), id: "PRP-PW-X1", state: "open", seeded: false, resolvedBy: undefined, resolvedAt: undefined });
    const r = await post("/api/proposals/PRP-PW-X1/resolve", { verdict: "reject", reason: "not needed yet", reasonCode: "not-needed-yet" }, "P-001");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(sys.ont.list("Feedback", (f) => f.targetId === "PRP-PW-X1")[0].reasonCode, "not-needed-yet");
  } finally { srv.close(); }
});

test("a person's name in an engineer's free text is withheld from the adapt payload", async () => {
  const sys = createSeeded({ seed: 7 });
  const name = sys.ont.list("Person", (p) => p.role === "process_controller")[0].name;
  const id = propose(sys, { backwashMinRisk: 0.42 }, FDE, { reason: `${name} asked for this` }).decision.objects[0];
  sys.ont.upsert({ ...sys.ont.get(id), overrideReason: `${name} agreed` });
  const { srv, get } = await serve(sys);
  try {
    const text = JSON.stringify((await get("/api/agents/Process%20Watch/adapt", "P-001")).body);
    assert.ok(!text.includes(name) && text.includes("[withheld]"), text);
  } finally { srv.close(); }
});


// ---- Final review fixes ----
import { buildPack } from "../src/context-pack.mjs";
const reverseBy = (sys, decisionId, by = "P-001") => sys.actions.reverse(decisionId, { kind: "person", id: by, clearance: sys.ont.get(by).clearance });

test("F1: an engineer's skill naming a person is stored withheld, and the manager's draft carries the skill and the released one", async () => {
  const sys = createSeeded({ seed: 7 });
  const name = sys.ont.list("Person", (p) => p.role === "process_controller")[0].name;
  const id = propose(sys, { backwashMinRisk: 0.42 }, FDE, { skill: `# Process Watch\n\n- Ask ${name} first.\n` }).decision.objects[0];
  assert.ok(!sys.ont.get(id).skill.includes(name) && sys.ont.get(id).skill.includes("[withheld]"), sys.ont.get(id).skill);
  const { srv, get } = await serve(sys);
  try {
    const body = (await get("/api/agents/Process%20Watch/adapt", "P-001")).body;
    assert.equal(body.drafts.find((d) => d.id === id).skill, sys.ont.get(id).skill);
    assert.equal(body.released.skill, V1_SKILL["Process Watch"]);
    assert.ok(!JSON.stringify(body).includes(name));
  } finally { srv.close(); }
});

test("F2: a rollback without a skill rebuilds the backwash line, so the served skill says 0.35, not 0.42", () => {
  const sys = createSeeded({ seed: 7 });
  steward(sys);
  const sug = sugsOf(sys).find((s) => s.personId === FDE);
  assert.equal(releaseOf(sys, act(sys, FDE, "propose_agent_release", { ...sug.proposal.params, fromSuggestion: sug.id }).decision.objects[0]).status, "done");
  const v3 = propose(sys, { backwashMinRisk: 0.35 }, FDE, { reason: "roll back", overrideReason: "the filters ran dirty" });
  assert.equal(v3.status, "done", JSON.stringify(v3));
  assert.equal(releaseOf(sys, "AGR-process-watch-v3").status, "done");
  const md = buildPack(sys.ont, mgr)["agents/process-watch.md"];
  assert.match(md, /propose a backwash only at breakthrough risk 0\.35 or above/);
  assert.ok(!md.includes("0.42"), md);
  assert.match(md, /Never write to the control system/);
});

test("F2: a skill-only change is a change; the same params and skill are not", () => {
  const sys = createSystem({ seed: 7 });
  assert.match(propose(sys, { backwashMinRisk: 0.35 }).reason, /no change/);
  assert.match(propose(sys, { backwashMinRisk: 0.35 }, FDE, { skill: V1_SKILL["Process Watch"] }).reason, /no change/);
  const r = propose(sys, { backwashMinRisk: 0.35 }, FDE, { skill: `${V1_SKILL["Process Watch"]}- Say which filter.\n` });
  assert.equal(r.status, "done", JSON.stringify(r));
});

test("F4: reversing an older release once a newer one is released is refused; only the newer stays released", () => {
  const sys = createSystem({ seed: 7 });
  const r2 = releaseOf(sys, propose(sys, { backwashMinRisk: 0.42 }).decision.objects[0]);
  assert.equal(releaseOf(sys, propose(sys, { backwashMinRisk: 0.45 }).decision.objects[0]).status, "done");
  const out = reverseBy(sys, r2.decision.id);
  assert.equal(out.status, "refused", JSON.stringify(out));
  assert.match(out.reason, /a newer version is released; propose a new version to change it/);
  assert.deepEqual(sys.ont.list("AgentRelease", (r) => r.agent === "Process Watch" && r.state === "released").map((r) => r.id), ["AGR-process-watch-v3"]);
  // the latest release still reverses
  const s2 = createSystem({ seed: 7 }), r = releaseOf(s2, propose(s2, { backwashMinRisk: 0.42 }).decision.objects[0]);
  assert.notEqual(reverseBy(s2, r.decision.id).status, "refused");
  assert.equal(releasedFor(s2.ont, "Process Watch").id, "AGR-process-watch-v1");
});

test("F5: once the FDE adopts the suggestion and v2 is released, nobody has it open and P-002's payload shows none", async () => {
  const sys = createSeeded({ seed: 7 });
  steward(sys);
  const sug = sugsOf(sys).find((s) => s.personId === FDE), key = sug.key;
  const p = act(sys, FDE, "propose_agent_release", { ...sug.proposal.params, fromSuggestion: sug.id });
  assert.equal(sys.ont.get(sug.id).state, "accepted");
  assert.equal(sugsOf(sys).filter((s) => s.key === key && s.state === "open").length, 0, "the siblings close");
  const undo = reverseBy(sys, p.decision.id, FDE);
  assert.notEqual(undo.status, "refused", JSON.stringify(undo));
  assert.equal(sugsOf(sys).filter((s) => s.key === key && s.state === "open").length, 3, "undo restores them");
  const p2 = act(sys, FDE, "propose_agent_release", { ...sug.proposal.params, fromSuggestion: sug.id });
  assert.equal(releaseOf(sys, p2.decision.objects[0]).status, "done");
  const { srv, get } = await serve(sys);
  try {
    assert.equal((await get("/api/agents/Process%20Watch/adapt", ENG)).body.suggestion, null);
    assert.equal(sugsOf(sys).filter((s) => s.state === "open").length, 0);
  } finally { srv.close(); }
});

test("F5: a suggestion for an older release is not shown, and a release closes it", () => {
  const sys = createSeeded({ seed: 7 });
  steward(sys);
  const id = propose(sys, { backwashMinRisk: 0.45 }, FDE, { overrideReason: "x" }).decision.objects[0];
  assert.equal(sugsOf(sys).filter((s) => s.state === "open").length, 3, "a propose not from the suggestion leaves it open");
  releaseOf(sys, id);
  assert.equal(sugsOf(sys).filter((s) => s.state === "open").length, 0);
});

test("F6: a release keeps how many replayed cases are seeded history", () => {
  const sys = createSeeded({ seed: 7 });
  const d = sys.ont.get(propose(sys, { backwashMinRisk: 0.42 }).decision.objects[0]);
  assert.deepEqual([d.tests.passed, d.tests.total, d.tests.seeded], [10, 10, 10]);
});
