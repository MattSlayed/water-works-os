// Fix wave 2, U2: the agent panel and the release flow (D-1, D-3, D-4, D-7 of the UI round).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { V1_SKILL, releaseHash, skillFor } from "../src/agent-release.mjs";
import { adaptHtml, agentChangesHtml, scopePickerHtml } from "../web/adapt.js";

const FDE = "P-047", ENG = "P-002", TECH = "P-028", MGR = "P-001";
const SYSU = { kind: "person", id: "SYSTEM", clearance: "manager", role: "system" };
const act = (sys, actor, action, params) => sys.actions.invoke({ action, params, actor: { kind: "person", clearance: sys.ont.get(actor).clearance, id: actor } });
const propose = (sys, params, extra = {}) => act(sys, FDE, "propose_agent_release", { agent: "Process Watch", params, reason: "tune the backwash threshold", ...extra });
const releaseOf = (sys, id) => act(sys, MGR, "release_agent_release", { releaseId: id, hash: releaseHash(sys.ont.get(id)) });
const steward = (sys) => sys.runtime.run("Agent Steward", { actingUser: SYSU, chain: false });
const sugsOf = (sys) => sys.ont.list("Suggestion", (s) => s.signal === "agent-pattern");
const serve = async (sys) => {
  const srv = createServer(sys); await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { srv, get: async (p, as = MGR) => (await fetch(base + p, { headers: { "x-acting-user": as } })).json() };
};
const adapt = (get, as) => get("/api/agents/Process%20Watch/adapt", as);
// a new backwash proposal, held by a person through resolve (the path a real decision takes)
function hold(sys, risk, id = "PRP-PW-U2") {
  sys.ont.upsert({ ...sys.ont.get("PRP-PW-H01"), id, state: "open", seeded: false, resolvedBy: undefined, resolvedAt: undefined, snapshot: { filter: "F01", risk, hoursToLimit: 9 } });
  return sys.actions.resolve(id, { verdict: "reject", reason: "not needed yet", reasonCode: "not-needed-yet", by: { kind: "person", id: MGR, clearance: "manager" } });
}
const SETTINGS = { backwashMinRisk: { default: 0.35, min: 0.35, max: 0.6, unit: "breakthrough risk", label: "Propose a backwash at or above" } };
const base = { settings: SETTINGS, released: { version: 2, params: { backwashMinRisk: 0.42 } }, drafts: [], history: [], reasons: [], perVersion: [], handover: [], suggestion: null, rollback: null, mayPropose: true, mayRelease: false };

test("held-proposal reasons carry who held them, as roles with counts, never a person", async () => {
  const sys = createSystem({ seed: 7 });
  const { srv, get } = await serve(sys);
  try {
    const { reasons } = await adapt(get, ENG);
    assert.ok(reasons.length);
    for (const r of reasons) {
      assert.equal(r.roles.reduce((n, x) => n + x.count, 0), r.count, JSON.stringify(r));
      assert.ok(r.roles.every((x) => !/P-\d/.test(x.role)), JSON.stringify(r.roles));
    }
    assert.deepEqual(reasons[0].roles.map((x) => x.role).sort(), ["process_controller", "shift_supervisor"]);
  } finally { srv.close(); }
  const html = adaptHtml("Process Watch", { ...base, reasons: [{ code: "not-needed-yet", label: "not needed yet", count: 6, last: "2026-10-09", roles: [{ role: "process_controller", count: 5 }, { role: "shift_supervisor", count: 1 }] }] });
  assert.match(html, /Process controller 5, Shift supervisor 1/);
});

test("release history shows with a single release: who released it, by role, and why", () => {
  const html = adaptHtml("Process Watch", { ...base, history: [{ version: 1, state: "released", proposedRole: null, releasedBy: "works_manager", reason: "Initial release: today's behaviour" }] });
  assert.match(html, /Release history/);
  assert.match(html, /v1 released by Works manager: Initial release: today&#39;s behaviour/); // the state said once (fix wave 3, V4, D-1)
});

test("the Runs column counts only the runs the viewer can see", async () => {
  const sys = createSystem({ seed: 7 });
  sys.runtime.run("Process Watch", { actingUser: { id: MGR, kind: "person", clearance: "manager", role: "works_manager" }, chain: false });
  const { srv, get } = await serve(sys);
  try {
    for (const who of [MGR, TECH]) {
      const row = (await get("/api/agents", who)).find((a) => a.name === "Process Watch");
      const seen = sys.runtime.runs().filter((r) => r.agent === "Process Watch" && sys.ont.view({ id: who, ...sys.ont.get(who) }).get(r.id)).length;
      assert.equal(row.runs, seen, who);
    }
    assert.ok((await get("/api/agents", TECH)).find((a) => a.name === "Process Watch").runs < (await get("/api/agents", MGR)).find((a) => a.name === "Process Watch").runs, "a manager's run is not counted for a technician");
  } finally { srv.close(); }
});

test("rollback: the release before the current one is offered with its params and skill, to a person who may propose", async () => {
  const sys = createSystem({ seed: 7 });
  const { srv, get } = await serve(sys);
  try {
    assert.equal((await adapt(get, FDE)).rollback, null, "nothing to roll back to under v1");
    assert.equal(releaseOf(sys, propose(sys, { backwashMinRisk: 0.42 }).decision.objects[0]).status, "done");
    const rb = (await adapt(get, FDE)).rollback;
    // the skill line rebuilt for v1's setting, so the new version never says "(0.35 in v1)"; the replay asks for the override up front (fix wave 3, V4, D-3)
    assert.deepEqual(rb, { version: 1, params: { backwashMinRisk: 0.35 }, skill: skillFor("Process Watch", V1_SKILL["Process Watch"], { backwashMinRisk: 0.35 }), tests: rb.tests });
    assert.ok(rb.tests.failed.length > 0);
    // the prefilled call goes through propose_agent_release as usual (the old values fail the holds, so a reason to override)
    const r = propose(sys, rb.params, { skill: rb.skill, reason: "Roll back to v1", overrideReason: "the filters ran dirty" });
    assert.equal(r.status, "done", JSON.stringify(r));
    assert.equal(sys.ont.get(r.decision.objects[0]).skill, rb.skill);
  } finally { srv.close(); }
  const rollback = { version: 1, params: { backwashMinRisk: 0.35 }, skill: "s" };
  assert.match(adaptHtml("Process Watch", { ...base, rollback }), /<button type="button" class="btn" data-rollback="Process Watch">Roll back to v1<\/button>/);
  assert.ok(!/data-rollback/.test(adaptHtml("Process Watch", { ...base, rollback, mayPropose: false })), "not for a person who may not propose");
  assert.ok(!/data-rollback/.test(adaptHtml("Process Watch", { ...base, rollback: null })));
});

test("a new decision that breaks the steward's suggestion closes it, and the steward drafts a fresh one", async () => {
  const sys = createSystem({ seed: 7 });
  steward(sys);
  const before = sugsOf(sys);
  assert.ok(before.length && before.every((s) => s.state === "open" && s.proposal.params.params.backwashMinRisk === 0.42));
  assert.ok(!/satisfies all \d+/.test(before[0].proposal.params.reason), "the reason does not freeze a replay count that later decisions change");
  assert.equal(hold(sys, 0.43).status, "rejected");
  for (const s of before) assert.equal(sys.ont.get(s.id).state, "dismissed", s.id);
  assert.match(sys.ont.get(before[0].id).dismissReason, /new decision/);
  steward(sys);
  const fresh = sugsOf(sys).filter((s) => s.state === "open");
  assert.equal(fresh.length, before.length);
  assert.ok(fresh.every((s) => s.proposal.params.params.backwashMinRisk === 0.44), JSON.stringify(fresh.map((s) => s.proposal.params.params)));
  // a decision the suggestion still passes leaves it open
  assert.equal(hold(sys, 0.36, "PRP-PW-U3").status, "rejected");
  assert.equal(sugsOf(sys).filter((s) => s.state === "open").length, before.length);
});

test("accepting a suggestion that no longer passes says so and names a fresh draft; the panel shows it stale", async () => {
  const sys = createSystem({ seed: 7 });
  steward(sys);
  const sug = sugsOf(sys).find((s) => s.personId === FDE);
  // a decision recorded without resolve (the suggestion stays open), as the replay sees it
  sys.ont.upsert({ ...sys.ont.get("PRP-PW-H01"), id: "PRP-PW-U4", seeded: false, resolvedAt: sys.tel.now(), snapshot: { filter: "F01", risk: 0.43, hoursToLimit: 9 } });
  const r = act(sys, FDE, "propose_agent_release", { ...sug.proposal.params, fromSuggestion: sug.id });
  assert.equal(r.status, "refused");
  assert.match(r.reason, /no longer passes: it fails 1 of 11 past decisions/);
  assert.match(r.reason, /fresh draft[^.]*0\.44/);
  const { srv, get } = await serve(sys);
  try {
    const s = (await adapt(get, FDE)).suggestion;
    assert.equal(s.id, sug.id);
    assert.deepEqual([s.stale, s.tests.passed, s.tests.total, s.fresh], [true, 10, 11, { backwashMinRisk: 0.44 }]);
    const html = adaptHtml("Process Watch", { ...base, released: { version: 1, params: { backwashMinRisk: 0.35 } }, suggestion: s });
    assert.match(html, /no longer passes: it fails 1 of 11 past decisions/);
    assert.match(html, /data-setting="backwashMinRisk"[^>]*value="0.44"/, "prefilled with the fresh draft");
  } finally { srv.close(); }
});

test("the steward suggestion shows its per-case evidence and its skill text in a details", () => {
  const suggestion = { id: "SUG-1", title: "Process Watch: review a change to 0.42", basis: "process_controller, 2026-10-01, not needed yet: risk 0.35 would hold at 0.42", tests: { passed: 10, total: 10 }, stale: false,
    proposal: { action: "propose_agent_release", params: { agent: "Process Watch", params: { backwashMinRisk: 0.42 }, skill: "# PW\n- At Riverbend, propose <0.42>", reason: "r" } } };
  const html = adaptHtml("Process Watch", { ...base, released: { version: 1, params: { backwashMinRisk: 0.35 }, skill: "# PW\n- old" }, suggestion });
  assert.match(html, /<details class="stmt"><summary>The steward's evidence and skill text<\/summary>/);
  assert.match(html, /risk 0\.35 would hold at 0\.42/);
  assert.match(html, /- At Riverbend, propose &lt;0\.42&gt;/);
  assert.match(html, /10 of 10 past decisions pass/);
});

test("wording: 'N of M past decisions pass', and no doubled full stop", () => {
  const draft = { id: "AGR-process-watch-v3", version: 3, params: { backwashMinRisk: 0.44 }, reason: "as suggested.", overrideReason: "filters ran dirty.", proposedRole: "forward_deployed_engineer", tests: { passed: 10, total: 11 }, hash: "abc" };
  const html = adaptHtml("Process Watch", { ...base, drafts: [draft] });
  assert.match(html, /10 of 11 past decisions pass/);
  assert.ok(!/replayed against/.test(html));
  const rel = agentChangesHtml([{ agent: "Process Watch", ...base, mayRelease: true, drafts: [draft] }]);
  assert.ok(!/\.\./.test(rel), rel);
  assert.match(rel, /as suggested\. 10 of 11 past decisions pass\. Override: filters ran dirty\. Hash/);
});

test("the run log shows the release version, Run takes a scope from what the person sees, and links to the new run", async () => {
  const app = readFileSync(new URL("../web/app.js", import.meta.url), "utf8");
  assert.match(app, /r\.releaseVersion \?\? r\.version/, "the run log heading");
  assert.match(app, /toast\([^;]*`#\/run\/\$\{r\.id\}`/, "Run toasts a link to the new run");
  const sys = createSystem({ seed: 7 });
  const { srv, get } = await serve(sys);
  try {
    const agents = await get("/api/agents", TECH);
    assert.equal(agents.find((a) => a.name === "Work Pack").scope, "alertId");
    assert.equal(agents.find((a) => a.name === "Scheduler").scope, "workOrderId");
    assert.equal(agents.find((a) => a.name === "Shift Handover").scope, null);
  } finally { srv.close(); }
  const html = scopePickerHtml({ name: "Work Pack", scope: "alertId" }, [{ id: "ALT-1", title: "F03 <breakthrough>" }]);
  assert.match(html, /<select data-scope-for="Work Pack" data-scope-key="alertId" aria-label="Alert for Work Pack">/);
  assert.match(html, /<option value="ALT-1">ALT-1 F03 &lt;breakthrough&gt;<\/option>/);
  assert.equal(scopePickerHtml({ name: "Shift Handover", scope: null }, []), "");
  assert.match(scopePickerHtml({ name: "Scheduler", scope: "workOrderId" }, []), /No work order you can see/);
});

test("Run with a scope runs Work Pack on the chosen alert, as the person", async () => {
  const sys = createSystem({ seed: 7 });
  sys.runtime.run("Process Watch", { actingUser: { id: MGR, kind: "person", clearance: "manager", role: "works_manager" }, chain: false });
  const alert = sys.ont.list("Alert", (a) => a.state === "active" && a.assetId)[0];
  assert.ok(alert, "fixture: an active alert");
  const srv = createServer(sys); await new Promise((r) => srv.listen(0, r));
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/agents/Work%20Pack/run`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": MGR }, body: JSON.stringify({ scope: { alertId: alert.id } }) });
    const r = await res.json();
    assert.equal(res.status, 200, JSON.stringify(r));
    assert.ok(!r.reasoning.includes("No alert in scope."), JSON.stringify(r.reasoning));
    assert.ok(r.outputs.length, JSON.stringify(r));
  } finally { srv.close(); }
});
