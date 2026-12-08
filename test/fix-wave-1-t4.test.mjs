// Fix wave 1, T4 (after live round 1): agent behaviour. Process Watch splits the alert from the backwash check, says why it
// skips, and re-alerts only on a new episode or an escalation; a run names its release version; Permit Guard ignores
// presences not yet started; a survey runs only its running checks; Shift Cover lists the crew's own Reg. 3630 lapses;
// show_on_map says what it could not place; and an agent release needs a second person.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem as createSeeded } from "../src/system.mjs";
import { releaseHash } from "../src/agent-release.mjs";
import { createSiteAgent } from "../src/site-agent.mjs";
import { procedureFor } from "../src/functions.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

// the seeded backwash history would fail a 0.42 replay; these tests start from none (as test/agent-release.test.mjs)
const createSystem = (o) => { const s = createSeeded(o); for (const t of ["Proposal", "Feedback", "LearnedEval"]) for (const x of s.ont.list(t, (x) => /^(PRP|FBK|LEV)-PW-H/.test(x.id))) s.ont.remove(x.id); return s; };
const mgr = { id: "P-001", clearance: "manager" };
const act = (s, actor, action, params) => s.actions.invoke({ action, params, actor: { kind: "person", clearance: s.ont.get(actor).clearance, id: actor } });
const v2 = (s) => {
  const id = act(s, "P-047", "propose_agent_release", { agent: "Process Watch", params: { backwashMinRisk: 0.42 }, reason: "operators hold below 0.42" }).decision.objects[0];
  assert.equal(act(s, "P-001", "release_agent_release", { releaseId: id, hash: releaseHash(s.ont.get(id)) }).status, "done");
  return id;
};
const pw = (s) => s.runtime.run("Process Watch", { actingUser: mgr, chain: false });
const F07 = "AST-FLT-F07";
const alerts = (s) => s.ont.list("Alert", (a) => a.assetId === F07);
const backwashes = (s) => s.ont.list("Proposal", (p) => p.action === "request_setpoint_change" && p.assetId === F07);

test("Process Watch under v2: holds the backwash below 0.42 and says so, then proposes it while the alert is still active", () => {
  const s = createSystem({ seed: 7 }), rel = v2(s);
  const r1 = pw(s); // 06:00, F07 at 0.41
  assert.equal(alerts(s).length, 1);
  assert.equal(backwashes(s).length, 0);
  assert.ok(r1.reasoning.some((t) => /F07 backwash held: risk 0\.41 below the released backwashMinRisk 0\.42/.test(t)), r1.reasoning.join(" | "));
  assert.deepEqual([r1.releaseId, r1.releaseVersion, r1.version], [rel, 2, "1.0.0"], "a v2 run reads as v2 next to its spec version");

  s.tel.tick(96); // 07:36, F07 at 0.47, its alert still active
  const r2 = pw(s);
  assert.equal(alerts(s).length, 1, "the active alert is not raised again");
  assert.equal(backwashes(s).length, 1, "an active alert no longer skips the backwash check");
  assert.ok(r2.reasoning.some((t) => /F07.*ALT-\d+.*active.*not re-raised/.test(t)), r2.reasoning.join(" | "));

  const r3 = pw(s);
  assert.equal(backwashes(s).length, 1, "an open backwash proposal is not repeated");
  assert.ok(r3.reasoning.some((t) => /F07 backwash already proposed in PRP-\d+/.test(t)), r3.reasoning.join(" | "));
});

test("Process Watch: an acknowledged alert is the same episode; a dip below 0.35 since, or an escalation, re-alerts", () => {
  const s = createSystem({ seed: 7 });
  pw(s);
  const [a] = alerts(s);
  assert.equal(act(s, "P-008", "acknowledge_alert", { alertId: a.id }).status, "done");
  s.tel.tick(30);
  const r = pw(s);
  assert.equal(alerts(s).length, 1, "acknowledging does not bring the same episode back");
  assert.ok(r.reasoning.some((t) => t.includes(a.id) && /acknowledged.*not re-raised/.test(t)), r.reasoning.join(" | "));

  // the alert dates from hours ago, when F07 was still below 0.35: the risk fell and rose again, a new episode
  s.ont.upsert({ id: a.id, type: "Alert", at: "2026-10-13T20:00:00.000Z" });
  pw(s);
  assert.equal(alerts(s).length, 2, "a new episode is alerted");

  const s2 = createSystem({ seed: 7 });
  pw(s2);
  act(s2, "P-008", "acknowledge_alert", { alertId: alerts(s2)[0].id });
  s2.tel.tick(6 * 60); // 12:00, F07 at 0.63: medium to high
  pw(s2);
  const after = alerts(s2).sort((x, y) => x.id.localeCompare(y.id));
  assert.deepEqual(after.map((x) => x.severity), ["medium", "high"], "an escalation re-alerts");
  pw(s2);
  assert.equal(alerts(s2).length, 2, "and only once");
});

test("Permit Guard ignores a presence whose start is after plant now; the seeded contractor is on site at the clock", () => {
  const s = createSystem({ seed: 7 }), pg = (x) => x.runtime.run("Permit Guard", { actingUser: mgr, chain: false });
  const pr = s.ont.list("Presence", (p) => p.zoneId === "Z06" && s.ont.get(p.personId).role === "contractor")[0];
  assert.ok(pr.since <= s.tel.now(), `${pr.since} is before the plant clock ${s.tel.now()}`);
  const s2 = createSystem({ seed: 7 });
  s2.ont.upsert({ id: pr.id, type: "Presence", since: "2026-10-14T09:00:00Z" });
  pg(s2);
  assert.equal(s2.ont.list("Alert", (a) => a.targetId === pr.id).length, 0, "not there yet");
  pg(s);
  assert.equal(s.ont.list("Alert", (a) => a.targetId === pr.id).length, 1);
});

test("start_execution: a vibration survey runs only the running checks, and its brief holds no overhaul target", () => {
  const s = createSystem({ seed: 7 }), hlpb = s.ont.get("WO-26043").assetId;
  s.ont.upsert({ id: "WO-T4-SURVEY", type: "WorkOrder", kind: "PM", assetId: hlpb, title: "HLP-B: 6-monthly vibration survey", state: "open", priority: "P3", assigneeId: "P-028", planned: "2026-10-20", hours: 2 });
  const r = act(s, "P-028", "start_execution", { workOrderId: "WO-T4-SURVEY", personId: "P-028" });
  assert.equal(r.status, "done", JSON.stringify(r));
  const ex = s.ont.get(r.decision.objects[0]);
  assert.deepEqual(ex.steps.map((x) => x.step), [1], "record vibration with the machine running, not the strip-down");
  assert.ok(!ex.specPins.length);
  const br = s.ont.list("Brief", (b) => b.executionId === ex.id)[0];
  assert.ok(br.lines.at(-1).includes('"start step 1"'), br.lines.join(" | "));
  assert.ok(!br.lines.some((l) => /Target|bore|sleeve|strip/i.test(l)), br.lines.join(" | "));
  assert.equal(act(s, "P-028", "complete_step", { executionId: ex.id, step: 1 }).status, "done");
  assert.equal(s.ont.get("WO-T4-SURVEY").state, "closed", "the survey closes after its one step");

  // the seeded HLP-B job is the inspection and overhaul, and still follows the whole procedure
  const s2 = createSystem({ seed: 7 }), wo = s2.ont.get("WO-26043");
  assert.equal(wo.title, "HLP-B: 6-monthly inspection and overhaul");
  const r2 = act(s2, "P-028", "start_execution", { workOrderId: wo.id, personId: "P-028" });
  assert.equal(r2.status, "done", JSON.stringify(r2));
  assert.equal(s2.ont.get(r2.decision.objects[0]).steps.length, 11);
  // a survey on an asset whose procedure has no running check is refused, not given the overhaul
  assert.equal(procedureFor([{ template: "x", state: "released", steps: [{ step: 1, requires: { permit: true } }] }], { title: "vibration survey" }, "x"), null);
});

test("Shift Cover lists only the next crew's lapsing and lapsed Reg. 3630 competences", () => {
  const s = createSystem({ seed: 7 });
  const r = s.runtime.run("Shift Cover", { actingUser: mgr, chain: false });
  const d = s.ont.list("Draft", (x) => x.kind === "cover")[0], shift = s.ont.get(d.data.shiftId);
  const crew = s.ont.list("Person", (p) => p.shift === shift.crew && ["process_controller", "shift_supervisor"].includes(p.role)).map((p) => p.id);
  const named = [...d.body.matchAll(/\bP-\d+\b/g)].map((m) => m[0]);
  assert.ok(named.every((id) => crew.includes(id)), `${named} outside crew ${crew}`);
  assert.ok(!/confined-space/.test(d.body), d.body);
  const lapsed = s.ont.list("Competency", (c) => crew.includes(c.personId) && c.competency === "reg3630:process-controller" && c.validTo < r.plantTime.slice(0, 10));
  assert.ok(lapsed.length, "the seed has a lapsed crew competence");
  for (const c of lapsed) assert.match(d.body, new RegExp(`${c.personId}.*lapsed on ${c.validTo}`));
});

test("show_on_map says which ids it could not place", async () => {
  const s = createSystem({ seed: 7 }), calls = [];
  const replies = [
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "show_on_map", input: { ids: ["SEN-RAW-turb", "GEO-NOWHERE"] } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "Intake [SEN-RAW-turb]." }] }
  ];
  const client = { beta: { messages: { create: async (req) => { calls.push(req); return replies[calls.length - 1]; } } } };
  await createSiteAgent({ ont: s.ont, tel: s.tel, tools: [], client }).ask({ question: "Where?", viewer: { id: "P-004", clearance: s.ont.get("P-004").clearance } });
  assert.equal(calls[1].messages[2].content[0].content, "Showing: 10UPA01 · pump house (rev A). Not on the plant map: GEO-NOWHERE.");
});

test("release_agent_release refuses the person who proposed it (four eyes)", () => {
  const s = createSystem({ seed: 7 });
  s.ont.upsert({ id: "CMP-T4-AUTHOR", type: "Competency", personId: "P-001", competency: "c-author", regClass: 1, validTo: "2028-12-31" });
  const id = act(s, "P-001", "propose_agent_release", { agent: "Process Watch", params: { backwashMinRisk: 0.42 }, reason: "self" }).decision.objects[0];
  const r = act(s, "P-001", "release_agent_release", { releaseId: id, hash: releaseHash(s.ont.get(id)) });
  assert.equal(r.status, "refused");
  assert.match(r.reason, /four eyes/);
  assert.equal(s.ont.get(id).state, "draft");
});

test("a run's source time is the object's plant-time field before its wall-clock extraction stamp", async () => {
  const { objectTime } = await import("@novatek/core/harness.mjs");
  const prov = { extracted_at: "2026-11-21T16:12:00Z" };
  assert.equal(objectTime({ startedAt: "2026-10-14T07:37:00Z", prov }), "2026-10-14T07:37:00Z");
  assert.equal(objectTime({ created: "2026-10-14T07:00:00Z", prov }), "2026-10-14T07:00:00Z");
  assert.equal(objectTime({ prov }), prov.extracted_at);
});

test("Process Watch: a dose-flow alert already active is a skip with a reason, not silence", () => {
  const s = createSystem({ seed: 7 });
  pw(s);
  const r = pw(s);
  assert.ok(r.reasoning.some((t) => /^DP-2: alert ALT-\d+ already active, not re-raised\.$/.test(t)), r.reasoning.join(" | "));
});

test("Process Watch: a backwash rejected in this episode is not proposed again on the next run", () => {
  const s = createSystem({ seed: 7 });
  pw(s);
  const [p] = backwashes(s), approver = typeof p.approver === "string" ? p.approver : "P-001";
  assert.equal(s.actions.resolve(p.id, { verdict: "reject", reason: "not now", by: { kind: "person", id: approver, clearance: s.ont.get(approver).clearance } }).status, "rejected");
  s.tel.tick(5);
  const r = pw(s);
  assert.equal(backwashes(s).length, 1, "the rejection holds for the episode");
  assert.ok(r.reasoning.some((t) => t === `F07 backwash rejected in ${p.id} this episode, not proposed again.`), r.reasoning.join(" | "));
});

test("Shift Cover leaves out a lapsed competence that has since been renewed", () => {
  const s = createSystem({ seed: 7 }), today = s.tel.now().slice(0, 10);
  s.runtime.run("Shift Cover", { actingUser: mgr, chain: false });
  const d0 = s.ont.list("Draft", (x) => x.kind === "cover")[0], crew = s.ont.get(d0.data.shiftId).crew;
  const c = s.ont.list("Competency", (x) => x.competency === "reg3630:process-controller" && x.validTo < today && s.ont.get(x.personId).shift === crew)[0];
  assert.ok(c, "the seed has a lapsed crew competence");
  const s2 = createSystem({ seed: 7 });
  s2.ont.upsert({ id: "CMP-T4-RENEW", type: "Competency", personId: c.personId, competency: c.competency, regClass: c.regClass, validTo: "2028-12-31" });
  s2.runtime.run("Shift Cover", { actingUser: mgr, chain: false });
  const d = s2.ont.list("Draft", (x) => x.kind === "cover")[0];
  assert.ok(!d.body.includes(`for ${c.personId} lapse`), d.body);
});
