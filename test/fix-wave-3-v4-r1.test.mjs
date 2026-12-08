// Fix wave 3, V4 fix round 1: the D product gaps the first pass left open. The rollback replay and skill text and the
// Work badge (D-3), the search row, scope picker and run links (D-4), the Site Agent's sources, panel, chip, graph, Ask
// box and shared links (D-5), and the agent row's Last run (D-7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { adaptFor } from "../src/agent-release.mjs";
import { answerEvidence } from "../src/answer-evidence.mjs";
import { adaptHtml, scopePickerHtml } from "../web/adapt.js";
import { searchRowHtml } from "../web/board.js";
import { answerHtml } from "../web/render.js";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const app = readFileSync(new URL("../web/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../web/styles.css", import.meta.url), "utf8");
const SYSU = { kind: "person", id: "SYSTEM", clearance: "manager", role: "system" };
const FDE = "P-047", MGR = "P-001", TECH = "P-028";
const act = (sys, actor, action, params) => sys.actions.invoke({ action, params, actor: { kind: "person", clearance: sys.ont.get(actor).clearance, id: actor } });
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const serve = async (sys, opts) => {
  const srv = createServer(sys, opts); await new Promise((r) => srv.listen(0, r)); const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (p, who, init = {}) => { const r = await fetch(base + p, { ...init, headers: { "x-acting-user": who, "content-type": "application/json" } }); return { status: r.status, json: await r.json() }; };
  return { srv, get: (p, who) => call(p, who), post: (p, who, b) => call(p, who, { method: "POST", body: JSON.stringify(b) }) };
};
// v2 (the steward's 0.42) proposed by the engineer and, unless told not to, released by the manager
const withV2 = (release = true) => {
  const sys = createSystem({ seed: 7 });
  sys.runtime.run("Agent Steward", { actingUser: SYSU, chain: false });
  const sug = sys.ont.list("Suggestion", (s) => s.signal === "agent-pattern" && s.personId === FDE)[0];
  const id = act(sys, FDE, "propose_agent_release", { ...sug.proposal.params, fromSuggestion: sug.id }).decision.objects[0];
  if (release) assert.equal(act(sys, MGR, "release_agent_release", { releaseId: id, hash: sys.ont.get(id).hash }).status, "done");
  return sys;
};

test("D-3: Roll back carries its replay, so the form asks for the override before submit; the rolled-back skill names no old version", () => {
  const sys = withV2();
  const a = adaptFor(sys.ont, "Process Watch", { kind: "person", id: FDE, clearance: sys.ont.get(FDE).clearance }, sys.tel.now());
  assert.equal(a.rollback.version, 1);
  assert.deepEqual([a.rollback.tests.passed, a.rollback.tests.total, a.rollback.tests.failed.length], [4, 10, 6]);
  assert.doesNotMatch(a.rollback.skill, /in v1|\(0\.35/);
  assert.match(a.rollback.skill, /propose a backwash only at breakthrough risk 0\.35 or above/);
  const h = adaptHtml("Process Watch", { settings: { backwashMinRisk: { label: "L", min: 0.35, max: 0.6, unit: "risk", default: 0.35 } }, released: { version: 2, params: { backwashMinRisk: 0.42 } },
    reasons: [], perVersion: [], drafts: [], handover: [], history: [], mayPropose: true, suggestion: null, rollback: a.rollback });
  assert.match(h, /4 of 10 past decisions pass with v1's settings; rolling back needs an override reason/);
  assert.match(app, /ov\.required = !!rb\.tests\?\.failed\.length/);
});

test("D-3: the Work badge counts the agent-release drafts a manager may release, at boot, on poll and on Approvals", async () => {
  const sys = withV2(false);
  const { srv, get } = await serve(sys);
  try {
    assert.equal((await get("/api/console", MGR)).json.agentDrafts, 1);
    assert.equal((await get("/api/console", FDE)).json.agentDrafts, 0, "only a manager releases");
  } finally { srv.close(); }
  assert.equal((app.match(/c\.proposals\.filter\(\(p\) => p\.canResolve\)\.length \+ \(c\.agentDrafts \|\| 0\)/g) || []).length, 2, "boot and the poll count both");
  assert.match(app, /propsDirty \|\|= \["Proposal", "AgentRelease"\]\.includes\(e\.type\)/);
  assert.match(app, /changes\.reduce\(\(n, c\) => n \+ \(c\.mayRelease \? c\.drafts\.length : 0\), 0\)/);
});

test("D-4: a Decision's search row names its action and subject, not its id twice", () => {
  assert.match(searchRowHtml({ id: "DEC-00065", type: "Decision", action: "draft_document", params: { title: "Work pack HLP-B" } }, esc), /srow-name">draft_document · Work pack HLP-B</);
  assert.match(searchRowHtml({ id: "DEC-1", type: "Decision", action: "close_work_order", assetId: "AST-1", params: {} }, esc), /srow-name">close_work_order · AST-1</);
  assert.match(searchRowHtml({ id: "AST-1", type: "Asset", name: "Pump" }, esc), /srow-name">Pump</);
});

test("D-4: the Agents scope picker keeps the scope a run used", () => {
  const h = scopePickerHtml({ name: "Work Pack", scope: "alertId" }, [{ id: "ALT-00005" }, { id: "ALT-00030" }], "ALT-00030");
  assert.match(h, /<option value="ALT-00030" selected>/);
  assert.doesNotMatch(h, /<option value="ALT-00005" selected>/);
  assert.match(app, /scopeKept\[b\.dataset\.run\] = sel\.value/);
  assert.match(app, /scopePickerHtml\(a, pick\[a\.scope\] \|\| \[\], scopeKept\[a\.name\]\)/);
});

test("D-4, D-5: an object page never links a run the viewer cannot open; a step cite opens its procedure at that step; a window keeps its readings", async () => {
  const sys = createSystem({ seed: 7 });
  const tv = sys.ont.view({ kind: "person", id: TECH, clearance: sys.ont.get(TECH).clearance });
  const dec0 = sys.ont.list("Decision", (d) => d.runId && tv.get(d.id) && !tv.get(d.runId))[0], run = dec0.runId; // ids count per process, so found, not named
  const { srv, get } = await serve(sys);
  try {
    const dec = await get(`/api/objects/${dec0.id}`, TECH);
    assert.equal(dec.status, 200);
    assert.equal((await get(`/api/runs/${run}`, TECH)).status, 404, "premise: the technician cannot open the run");
    assert.equal(dec.json.object.runId, null);
    assert.equal((await get(`/api/objects/${dec0.id}`, MGR)).json.object.runId, run, "a manager keeps the link");
    const step = await get(`/api/objects/${encodeURIComponent("PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S03")}`, TECH);
    assert.equal(step.status, 200);
    assert.equal(step.json.object.id, "PRC-CENTRIFUGAL_PUMP-v3");
    assert.equal(step.json.step.id, "PRC-CENTRIFUGAL_PUMP-v3-S03");
    assert.equal((await get(`/api/objects/${encodeURIComponent("PRC-CENTRIFUGAL_PUMP-v3#S99")}`, TECH)).status, 404, "a step the procedure does not have");
    const now = sys.tel.now(), from = new Date(Date.parse(now) - 3600000).toISOString();
    const w = await get(`/api/objects/${encodeURIComponent(`SEN-F07-turb@${from}..${now}`)}`, MGR);
    assert.equal(w.status, 200);
    assert.deepEqual([w.json.window.from, w.json.window.to], [from, now]);
    assert.ok(w.json.window.values.length > 30, JSON.stringify(w.json.window).slice(0, 200));
  } finally { srv.close(); }
  assert.match(app, /o\.step \? `<section class="panel"><h2>Cited step/);
  assert.match(app, /o\.window \? `<section class="panel"><h2>Cited window/);
});

test("D-5: a windowed cite is dated by its window; a sensor over its alarm is rated red, one inside it green", () => {
  const sys = createSystem({ seed: 7 });
  const mgr = { kind: "person", id: MGR, clearance: "manager" }, now = sys.tel.now();
  const [w, over, ok] = answerEvidence(sys.ont, sys.tel, mgr, [{ id: `SEN-F07-turb@2026-10-13T05:00:00.000Z..${now}` }, { id: "SEN-HLP-B-vib_de" }, { id: "SEN-F07-turb" }]);
  assert.deepEqual(w.dates.map((d) => [d.at, d.label]), [["2026-10-13", "Window from"], ["2026-10-14", "Window to"]]);
  assert.equal(over.status, "red");
  assert.equal(over.note, "5.891 mm/s, alarm above 4.5");
  assert.equal(ok.status, sys.tel.latest("SEN-F07-turb").value > sys.ont.get("SEN-F07-turb").alarmHi ? "red" : "green");
});

test("D-5: the header chip says the Site Agent uses Claude when only it does", async () => {
  const sys = createSystem({ seed: 7 });
  const { srv, get } = await serve(sys, { siteAgentClient: { messages: { create: async () => ({ content: [{ type: "text", text: "x" }], stop_reason: "end_turn" }) } } });
  try { const c = (await get("/api/console", MGR)).json; assert.equal(c.llm, false); assert.equal(c.siteAgent, true); } finally { srv.close(); }
  assert.ok(app.includes('c.llm ? "Claude on" : c.siteAgent ? "Site Agent: Claude · agents deterministic" : "deterministic agents"'));
});

test("D-5: the Plant panel renders the answer's bullets and bold, not raw markdown", () => {
  const h = answerHtml("Two readings matter.\n- **Turbidity (AIT-157):** 0.69 NTU [SEN-F07-turb]\n- **Headloss:** 2.2 m [SEN-F07-headloss]", [{ id: "SEN-F07-turb" }, { id: "SEN-F07-headloss" }]);
  assert.match(h, /^<p>Two readings matter\.<\/p><ul><li><strong>Turbidity \(AIT-157\):<\/strong> 0\.69 NTU <a /);
  assert.match(h, /<\/li><li><strong>Headloss:<\/strong>/);
  assert.doesNotMatch(h, /\*\*|<li>- /);
  assert.match(app, /<div class="msg">\$\{answerHtml\(r\.answer, r\.citations\)\}/);
});

test("D-5: the source graph fits its panel at desktop width; only a phone scrolls it sideways", () => {
  const base = css.match(/^\.agwrap \{[^}]*\}/m)[0];
  assert.doesNotMatch(base, /min-width:\s*6\d\dpx/);
  assert.match(css, /@media \(max-width: 700px\) \{ \.agwrap \{ min-width: 620px; \} \}/);
});

test("D-5: the Ask box wraps a long question on a phone, and Enter still asks", () => {
  assert.match(app, /<textarea id="askq" rows="1"/);
  assert.doesNotMatch(app, /<input id="askq"/);
  assert.ok(app.includes('$("#askq").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#askf").requestSubmit(); } });'));
  assert.match(css, /\.askbar textarea \{[^}]*field-sizing: content/);
});

test("D-5: #/ask/<question> in a new tab shows the asker's own last answer; nobody else gets it", async () => {
  const sys = createSystem({ seed: 7 });
  const { srv, get, post } = await serve(sys);
  try {
    const q = "What is the status of the HLP-B work?";
    const a = await post("/api/plant/ask", TECH, { question: q });
    assert.equal(a.status, 200, JSON.stringify(a.json));
    const again = await get(`/api/plant/ask?q=${encodeURIComponent(q)}`, TECH);
    assert.equal(again.status, 200);
    assert.equal(again.json.answerId, a.json.answerId);
    assert.equal((await get(`/api/plant/ask?q=${encodeURIComponent(q)}`, "P-041")).status, 404);
    assert.equal(JSON.stringify(sys.ont.get(a.json.answerId)).includes(q), false, "the KG still never stores the question");
  } finally { srv.close(); }
  assert.ok(app.includes("api(`/api/plant/ask?q=${encodeURIComponent(q)}`).catch(() => null)"));
});

test("D-7: the agent row's Last run link comes from the runs list, so a re-render keeps it", () => {
  assert.match(app, /const last = runs\.find\(\(r\) => r\.agent === a\.name\)/);
  assert.ok(app.includes('Last run <a href="#/run/${esc(last.id)}">'));
  assert.doesNotMatch(app, /insertAdjacentHTML\("afterbegin", `<div class="meta">Last run/);
});
