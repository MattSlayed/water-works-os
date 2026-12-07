// Fix wave 3, V4 (after live round 2): the UI polish the D verifiers named. The adapt panel (D-1, D-3, D-6), the run page
// and object pages (D-4, D-7, D-8), Work > Approvals (D-2, D-8) and the Site Agent's cites (D-5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSystem } from "../src/system.mjs";
import { adaptHtml } from "../web/adapt.js";
import { runCallsHtml, navOf, citeHtml } from "../web/render.js";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const app = readFileSync(new URL("../web/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../web/styles.css", import.meta.url), "utf8");
const SYSU = { kind: "person", id: "SYSTEM", clearance: "manager", role: "system" };
const FDE = "P-047", MGR = "P-001";
const act = (sys, actor, action, params) => sys.actions.invoke({ action, params, actor: { kind: "person", clearance: sys.ont.get(actor).clearance, id: actor } });

const panel = (over = {}) => ({
  settings: { backwashMinRisk: { label: "Backwash min risk", min: 0.35, max: 0.6, unit: "risk", default: 0.35 } },
  released: { version: 2, params: { backwashMinRisk: 0.42 }, skill: "- Propose a backwash at 0.42\n- Alert always" },
  reasons: [], perVersion: [], drafts: [], mayPropose: true, rollback: null,
  handover: [{ quarter: "2026-Q4", byFde: 1, byPlant: 0, fromSteward: 1 }],
  history: [{ version: 1, state: "released", releasedBy: "works_manager", reason: "Initial release" },
    { version: 3, state: "released", proposedRole: "forward_deployed_engineer", releasedBy: "works_manager", reason: "Roll back to v1", overrideReason: "the 0.42 run held a real breakthrough" }],
  suggestion: { title: "t", basis: "b", tests: { passed: 10, total: 10 }, proposal: { params: { params: { backwashMinRisk: 0.42 }, skill: "- Propose a backwash at 0.42\n- Alert always\n- New line", reason: "6 held proposals in 14 days; 0.42 would have held them and keeps every past decision right." } } },
  ...over
});

test("D-1, D-6: the release Reason and the Override reason are textareas, so a long reason wraps at 390px", () => {
  const h = adaptHtml("Process Watch", panel());
  assert.match(h, /<textarea data-release-reason[^>]*required[^>]*>6 held proposals in 14 days; 0\.42 would have held them/);
  assert.match(h, /<textarea data-override-reason/);
  assert.doesNotMatch(h, /<input data-release-reason|<input data-override-reason/);
});

test("D-1, D-3: the release history says the state once, and keeps an override reason", () => {
  const h = adaptHtml("Process Watch", panel());
  assert.match(h, /v1 released by Works manager: Initial release/);
  assert.doesNotMatch(h, /released, released by/);
  assert.match(h, /v3 released by Works manager, proposed by Forward deployed engineer: Roll back to v1\. Override: the 0\.42 run held a real breakthrough/);
});

test("D-1: the skill diff names removed and added lines in words, not a bare marker on a markdown bullet", () => {
  const h = adaptHtml("Process Watch", panel());
  assert.match(h, /Added: - New line/);
  assert.doesNotMatch(h, /\+ - /);
});

test("D-3: a steward-sourced change is counted once, inside the engineer's count", () => {
  const h = adaptHtml("Process Watch", panel());
  assert.match(h, /1 by the forward deployed engineer \(1 of them from the steward's suggestion\), 0 by the plant/);
});

test("D-1: the steward's evidence uses role labels and accounts for every replayed decision", () => {
  const sys = createSystem({ seed: 7 });
  sys.runtime.run("Agent Steward", { actingUser: SYSU, chain: false });
  const sug = sys.ont.list("Suggestion", (s) => s.signal === "agent-pattern" && s.personId === FDE)[0];
  assert.doesNotMatch(sug.basis, /process_controller|shift_supervisor|_/);
  assert.match(sug.basis, /^Process controller, /m);
  const lines = sug.basis.split("\n");
  assert.equal(lines.length, 7, sug.basis);
  assert.match(lines.at(-1), /^And 4 other past decisions .*0\.42/);
});

test("D-3: the release history row keeps the override reason; a refusal lists every failed case or says how many more; the manager's note is clean", () => {
  const sys = createSystem({ seed: 7 });
  sys.runtime.run("Agent Steward", { actingUser: SYSU, chain: false });
  const sug = sys.ont.list("Suggestion", (s) => s.signal === "agent-pattern" && s.personId === FDE)[0];
  const p = act(sys, FDE, "propose_agent_release", { ...sug.proposal.params, fromSuggestion: sug.id });
  assert.equal(p.status, "done", JSON.stringify(p));
  const note = sys.ont.get(p.decision.objects.find((id) => id.startsWith("NTF")));
  assert.doesNotMatch(note.message, /\.\.|release_agent_release/);
  assert.doesNotMatch(note.message, new RegExp(sys.ont.get(FDE).name));
  assert.match(note.message, /^Forward deployed engineer proposed Process Watch v2: .*right\. Release it in Work, Approvals\.$/);
  const id = p.decision.objects[0];
  assert.equal(act(sys, MGR, "release_agent_release", { releaseId: id, hash: sys.ont.get(id).hash }).status, "done");
  const no = act(sys, FDE, "propose_agent_release", { agent: "Process Watch", params: { backwashMinRisk: 0.35 }, reason: "back" });
  assert.notEqual(no.status, "done");
  assert.match(no.reason, /fail 6 of 10 past decisions \([^)]*, [^)]* and 1 more\)/, no.reason);
});

test("D-7: the run page always shows a Refused heading; 'None.' when there was no refusal", () => {
  const h = runCallsHtml({ calls: [], constraintHits: [], refusals: [] });
  assert.match(h, /<h2>Refused<\/h2><p class="meta">None\.<\/p>/);
});

test("D-8: an Alert's page lights Console, where alerts are listed", () => {
  assert.equal(navOf("Alert"), "console");
});

test("D-5: adjacent cites are separated, so two sources never read as one", () => {
  const h = citeHtml("risk [SEN-F07-turb@a..b][SEN-F07-turb]", [{ id: "SEN-F07-turb@a..b" }, { id: "SEN-F07-turb" }]);
  assert.match(h, /<\/a><span class="citesep">, <\/span><a /);
  assert.match(css, /\.citesep|\.cite \+ \.cite/);
});

test("D-2, D-8: Approvals is named Approvals; an open card links its proposal; the label is not printed twice; the badge follows a resolve", () => {
  assert.match(app, /<h1>Approvals<\/h1>/);
  assert.doesNotMatch(app, /<h1>Proposals<\/h1>/);
  assert.match(app, /\$\{link\(p\.id\)\} · \$\{esc\(p\.actorId\)\}/);
  assert.ok(app.includes('t.toLowerCase().startsWith(l.toLowerCase()) ? t.slice(l.length)'), "a chip label the reason starts with is taken off");
  assert.match(app, /async proposals\(\) \{[\s\S]{0,2400}\$\("#prop-count"\)\.textContent = ps\.filter/); // after the agent drafts load (fix round 1, D-3)
});

test("D-4, D-7: the run page Outputs link the objects a call produced; Objects read ids never break at a hyphen", () => {
  assert.match(app, /result\?\.ref === o\.ref\)\?\.result\?\.objects/);
  assert.match(css, /\.meta a\s*\{[^}]*white-space:\s*nowrap/);
});

test("D-6: the Agent Hub links to Connect an assistant; the pack's Reason placeholder is not cut", () => {
  assert.match(app, /data-goto="ctxpack"/);
  assert.ok(app.includes('$("#ctxpack").scrollIntoView('), "the button scrolls; a #ctxpack hash would route to Console");
  assert.match(app, /placeholder="What changed\?"/);
});

test("D-7: the Shift Handover names each alert title once, at its highest severity", () => {
  const sys = createSystem({ seed: 7 });
  const a0 = sys.ont.list("Alert", (x) => x.state === "active")[0];
  sys.ont.upsert({ ...a0, type: "Alert", id: "ALT-V4-DUP", severity: "low" }); // a second alert on the same filter, as live round 2 had
  const titles = sys.ont.list("Alert", (x) => x.state === "active").map((x) => x.title);
  assert.ok(new Set(titles).size < titles.length, "premise: two active alerts share a title");
  sys.runtime.run("Shift Handover", { actingUser: { id: MGR, clearance: "manager" }, chain: false });
  const drf = sys.ont.list("Draft").at(-1);
  const alerts = drf.body.split("\n").filter((l) => l.startsWith("Alert: ")).map((l) => l.replace(/ \([^)]*\)\.$/, ""));
  assert.ok(alerts.length > 0, drf.body);
  assert.equal(new Set(alerts).size, alerts.length, drf.body);
});
