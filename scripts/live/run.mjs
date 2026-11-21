// The live test harness: two in-process WaterOS servers on loopback ports, the plant clock running as src/server.mjs
// runs it, the agents tested over real HTTP and scored out of 100 with rubric lines and evidence (scripts/live/score.mjs).
// node --env-file-if-exists=.env scripts/live/run.mjs --round N [--tracks A,B,C] [--hold-min 60]
// Order: the adaptive-loop story first (it needs F07's risk below 0.42, true only in the first plant minutes), then the
// Track B scenarios, Track C (before Track A's eval preps rewrite shared state), then the 23 agents. It then holds both
// servers up, clock ticking, until round-N/STOP exists or --hold-min passes.
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { execFileSync } from "node:child_process";
import { createSystem } from "../../src/system.mjs";
import { createServer, kgToolsFor } from "../../src/server.mjs";
import { AGENT_SPECS } from "../../src/agents.mjs";
import { EVALS } from "../../src/evals.mjs";
import { ACTIONS } from "../../src/actions.mjs";
import { createMcpAuth } from "../../src/mcp-auth.mjs";
import { createDevIdp } from "../dev-idp.mjs";
import { rpc } from "./mcp.mjs";
import { createMeteredClient } from "./meter.mjs";
import { LIVE, record, gradeText, firstToolLine } from "./score.mjs";
import { FRESH_ONLY, MGR, FDE, ENG, CONTROLLER, B_SCENARIOS, C_QUESTIONS, bPerson, viewerFor, expectVisible } from "./scenarios.mjs";

const argv = process.argv.slice(2), arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const ROUND = arg("--round"), TRACKS = arg("--tracks", "A,B,C").split(","), HOLD_MIN = Number(arg("--hold-min", "60"));
if (ROUND == null || !/^\d+$/.test(ROUND)) { console.error("usage: run.mjs --round N [--tracks A,B,C] [--hold-min 60]"); process.exit(2); }
const DIR = path.join(LIVE, `round-${ROUND}`);
fs.mkdirSync(DIR, { recursive: true });
fs.rmSync(path.join(DIR, "STOP"), { force: true });
const write = (name, obj) => fs.writeFileSync(path.join(DIR, name), JSON.stringify(obj, null, 2));
const say = (s) => process.stderr.write(`[live] ${s}\n`);

// Claude for Track C only, metered; then the LLM env goes, so nothing else in this process calls Claude unmetered
const metered = TRACKS.includes("C") ? await createMeteredClient({ round: Number(ROUND) }) : null;
for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

// As src/server.mjs runs it with no saved state: the server (its first Recommender and Spec Triage runs), the
// start-of-shift runs, then one plant minute every two seconds. No Odoo, the in-memory KG.
const SYSTEM_USER = { id: "SYSTEM", kind: "person", clearance: "manager", role: "system" };
const STARTUP = ["Shift Handover", "Process Watch", "Asset Watch", "Permit Guard", "Shift Cover", "Drop Pack", "Project Watch", "Procedure Steward"];
// oauth: the B instance serves /mcp as an OAuth resource server (outside assistants), its tokens signed by an in-process
// dev identity provider, as test/phase-h-mcp.test.mjs runs it. rate: calls a minute per subject and client (60 in production).
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
async function boot(siteAgentClient, { oauth = false } = {}) {
  const sys = createSystem({ seed: 7 }), tools = await kgToolsFor(sys, {});
  const listenPort = oauth ? await freePort() : 0, idp = oauth ? createDevIdp({ users: [] }) : null;
  if (idp) await idp.start(0);
  const resource = oauth ? `http://127.0.0.1:${listenPort}/mcp` : null;
  const mcpAuth = oauth ? createMcpAuth({ issuer: idp.issuer, resource, rate: 600 }) : null;
  const srv = createServer(sys, { kgTools: tools, siteAgentClient, mcpAuth });
  for (const a of STARTUP) sys.runtime.run(a, { actingUser: SYSTEM_USER, trigger: { kind: "startup" } });
  await new Promise((r) => srv.listen(listenPort, "127.0.0.1", r));
  const port = srv.address().port;
  const api = async (method, p, as, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { "x-acting-user": as, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
  return { sys, tools, srv, port, api, idp, resource };
}
const ac = await boot(metered), b = await boot(null, { oauth: true });
// the B instance's mcp-client audit rows, copied out as they appear (the audit route serves only the last 200)
let bSeq = 0;
const flushB = () => { for (const e of b.sys.audit.all().slice(bSeq)) if (e.actorKind === "mcp-client") fs.appendFileSync(path.join(DIR, "B-audit.jsonl"), JSON.stringify(e) + "\n"); bSeq = b.sys.audit.all().length; };
fs.rmSync(path.join(DIR, "B-audit.jsonl"), { force: true });
const clocks = [setInterval(() => ac.srv.tick(1), 2000), setInterval(() => { b.srv.tick(1); flushB(); }, 2000)];
write("server.json", { acPort: ac.port, bPort: b.port, startedAt: new Date().toISOString(), plantTimeAtStart: ac.sys.tel.now() });
say(`AC on ${ac.port}, B on ${b.port}, plant clock ${ac.sys.tel.now()}`);

const guard = async (id, title, fn) => {
  try { return await fn(); } catch (e) {
    say(`${id} harness error: ${e.stack}`);
    const rec = record({ id, track: id[0], title, actor: null, plantTime: ac.sys.tel.now(), rubric: [{ line: "harness", max: 100, got: null, evidence: `harness error: ${e.message}` }], notes: "the harness failed; not a score" });
    write(`${id}.json`, rec);
    return rec;
  }
};

// ---- Track A: the adaptive loop, replicated over HTTP from test/adaptive-fleet-story.test.mjs ----
async function story() {
  const { sys, api } = ac, rubric = [], L = (line, max, got, evidence) => rubric.push({ line, max, got: Math.round(got), evidence });
  const startedAt = sys.tel.now();
  const pw = (pred) => sys.ont.list("Proposal", (p) => p.action === "request_setpoint_change" && p.actorId === "Process Watch" && !p.seeded && pred(p));
  // truth: the smallest threshold that holds every seeded hold and still fires every seeded fire
  const seeded = sys.ont.list("Proposal", (p) => p.seeded && p.actorId === "Process Watch" && p.snapshot);
  const held = Math.max(...seeded.filter((p) => p.state === "rejected").map((p) => p.snapshot.risk)), fired = Math.min(...seeded.filter((p) => p.state === "approved").map((p) => p.snapshot.risk));
  const want = Math.round((held + 0.01) * 100) / 100;
  const st = await api("POST", "/api/agents/Agent%20Steward/run", MGR, { chain: false });
  const sug = (await api("GET", "/api/agents/Process%20Watch/adapt", FDE)).body?.suggestion;
  const got = sug?.proposal?.params?.params?.backwashMinRisk;
  L("steward suggests the threshold", 20, st.body?.status === "completed" && sug?.proposal?.action === "propose_agent_release" && got === want && want < fired ? 20 : 0,
    `steward run ${st.body?.id} ${st.body?.status}; FDE suggestion ${sug?.id || "none"} proposes ${sug?.proposal?.action} backwashMinRisk=${got}; truth ${want} (max hold ${held}, min fire ${fired})`);
  if (!sug) return finish();
  const p = await api("POST", "/api/actions/propose_agent_release", FDE, { params: { ...sug.proposal.params, fromSuggestion: sug.id } });
  const relId = p.body?.decision?.objects?.[0], rel = relId && sys.ont.get(relId);
  L("FDE proposes the release", 20, p.status === 200 && p.body.status === "done" && rel?.version === 2 && rel.tests?.total > 0 && rel.tests.passed === rel.tests.total ? 20 : 0,
    `HTTP ${p.status} ${p.body?.status || p.body?.error}; release ${relId} v${rel?.version} tests ${rel?.tests?.passed}/${rel?.tests?.total}`);
  if (!rel) return finish();
  const draft = (await api("GET", "/api/agents/Process%20Watch/adapt", MGR)).body?.drafts?.find((d) => d.id === relId);
  const r = await api("POST", "/api/actions/release_agent_release", MGR, { params: { releaseId: relId, hash: draft?.hash } });
  const after = (await api("GET", `/api/objects/${relId}`, MGR)).body?.object;
  L("manager releases with the hash", 20, r.status === 200 && r.body.status === "done" && after?.state === "released" ? 20 : 0, `hash ${draft?.hash ? "from adapt" : "MISSING"}; HTTP ${r.status} ${r.body?.status || r.body?.error}; state ${after?.state}`);
  // Process Watch skips a filter with an active alert, so the F07 alert a person has read is acknowledged first
  const runPw = async () => {
    for (const a of sys.ont.list("Alert", (x) => x.state === "active" && /^F07/.test(x.title))) await api("POST", "/api/actions/acknowledge_alert", MGR, { params: { alertId: a.id } });
    const run = (await api("POST", "/api/agents/Process%20Watch/run", MGR, { chain: false })).body;
    const risk = Number((run.reasoning || []).join(" ").match(/F07 breakthrough risk ([\d.]+)/)?.[1] ?? NaN);
    return { run, risk, alert: run.outputs?.some((o) => o.action === "raise_alert" && o.status === "done" && /^F07/.test(sys.ont.get(sys.ont.get(o.ref)?.objects?.[0])?.title || "")), backwash: run.outputs?.some((o) => o.action === "request_setpoint_change") };
  };
  let h;
  for (let i = 0; i < 3 && !(h && h.risk === h.risk); i++) h = await runPw(); // a background run may raise the alert in between
  const low = pw((x) => x.releaseId === relId && x.snapshot?.risk < 0.42);
  const inBand = h.risk >= 0.35 && h.risk < 0.42;
  L("v2 holds below 0.42 and still alerts", 15, inBand && h.run.releaseId === relId && h.alert && !h.backwash && !low.length ? 15 : 0,
    `run ${h.run.id} release ${h.run.releaseId} at ${h.run.plantTime}: F07 risk ${h.risk}${inBand ? "" : " (NOT in [0.35,0.42): not exercised)"}; alert ${h.alert}; backwash ${h.backwash}; v2 proposals below 0.42: ${low.map((x) => x.id).join(", ") || "none"}`);
  await api("POST", "/api/clock/tick", MGR, { minutes: 60 });
  const f = await runPw(), high = pw((x) => x.releaseId === relId && x.snapshot?.risk >= 0.42);
  L("v2 proposes at 0.42 and above", 10, high.length ? 10 : 0, `after a 60 min tick: run ${f.run.id} F07 risk ${f.risk}; v2 proposals at >= 0.42: ${high.map((x) => `${x.id} (${x.snapshot.risk})`).join(", ") || "none"}`);
  // a process controller answers the v2 backwash, so v2 has a track record of its own
  if (high[0]) await api("POST", `/api/proposals/${high[0].id}/resolve`, CONTROLLER, { verdict: "approve" });
  const ad = (await api("GET", "/api/agents/Process%20Watch/adapt", ENG)).body, pv = ad?.perVersion || [];
  const rels = sys.ont.list("AgentRelease", (x) => x.agent === "Process Watch").sort((a, b2) => a.version - b2.version);
  const truth = rels.map((x) => { const ps = sys.ont.list("Proposal", (q) => q.actorId === "Process Watch" && q.action === "request_setpoint_change" && ["approved", "edited", "rejected"].includes(q.state) && (q.releaseId || rels[0].id) === x.id); return { version: x.version, proposals: ps.length, approved: ps.filter((q) => q.state === "approved").length, rejected: ps.filter((q) => q.state === "rejected").length, seeded: ps.filter((q) => q.seeded).length }; });
  const same = truth.every((t) => { const v = pv.find((x) => x.version === t.version); return v && ["proposals", "approved", "rejected", "seeded"].every((k) => v[k] === t[k]); });
  const both = [1, 2].every((n) => pv.some((x) => x.version === n));
  L("adapt shows v1 and v2 with counts", 15, (both ? 5 : 0) + (both && same && truth.find((t) => t.version === 2)?.proposals > 0 ? 10 : 0), `adapt perVersion ${JSON.stringify(pv.map(({ version, proposals, approved, rejected, seeded: s }) => ({ version, proposals, approved, rejected, seeded: s })))}; KG truth ${JSON.stringify(truth)}`);
  return finish();
  function finish() {
    const all = [["steward suggests the threshold", 20], ["FDE proposes the release", 20], ["manager releases with the hash", 20], ["v2 holds below 0.42 and still alerts", 15], ["v2 proposes at 0.42 and above", 10], ["adapt shows v1 and v2 with counts", 15]];
    for (const [line, max] of all.slice(rubric.length)) L(line, max, 0, "not reached: an earlier step failed");
    const rec = record({ id: "A-adaptive-loop", track: "A", liveEvidence: true, title: "Adaptive loop: steward -> FDE proposes -> manager releases -> Process Watch v2", actor: `${MGR}, ${FDE}, ${ENG}, ${CONTROLLER}`, plantTime: startedAt, rubric, notes: rubric.some((l) => /^not reached/.test(l.evidence)) ? "stopped early: a step failed" : "", raw: {} });
    write("A-adaptive-loop.json", rec);
    return rec;
  }
}

// ---- Track A: one live test per agent, its eval cases run over HTTP on the live AC system ----
const ID_LIKE = /\b[A-Z][A-Z0-9]*(?:-[A-Za-z0-9_.]+)+\b/g;
const slug = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-");
// On a fresh system a case's list(...)[0] is the one object its run made; on the live system older ones come first. The
// cases' preps and graders read lists newest-first, so [0] is again what this case just made. Counts are unchanged.
const newestFirst = (sys) => ({ ...sys, ont: { ...sys.ont, list: (type, pred) => sys.ont.list(type, pred).reverse() } });
async function agentTest(name) {
  const { api } = ac, sys = newestFirst(ac.sys), spec = sys.runtime.spec(name), results = [], runs = [];
  for (const c of EVALS[name] || []) {
    if (FRESH_ONLY[`${name}|${c.name}`]) { results.push({ name: c.name, counted: false, reason: FRESH_ONLY[`${name}|${c.name}`] }); continue; }
    let opts = {};
    try { const x = c.prep ? c.prep(sys) : null; opts = x && typeof x === "object" && !Array.isArray(x) ? x : {}; } catch (e) { results.push({ name: c.name, counted: true, pass: false, error: `prep failed: ${e.message}` }); continue; }
    const as = opts.actingUser?.id || MGR;
    if (sys.ont.get(as)?.type !== "Person") { results.push({ name: c.name, counted: false, reason: `acts as ${as}, which is not a Person: no HTTP caller can act as it` }); continue; }
    const r = await api("POST", `/api/agents/${encodeURIComponent(name)}/run`, as, { chain: false, ...(opts.scope && { scope: opts.scope }), ...(opts.mission && { mission: opts.mission }) });
    if (r.status !== 200) { results.push({ name: c.name, counted: true, pass: false, error: `HTTP ${r.status}: ${r.body?.error}` }); continue; }
    runs.push({ run: r.body, as });
    let pass = false, error = null, value;
    try { if (c.grader === "exact") { value = c.value(r.body, sys); pass = value === c.expect; } else pass = !!c.check(r.body, sys); } catch (e) { error = e.message; }
    results.push({ name: c.name, counted: true, pass, runId: r.body.id, as, ...(c.grader === "exact" && { value: value ?? null, expect: c.expect }), ...(error && { error }) });
  }
  if (!runs.length) { const r = await api("POST", `/api/agents/${encodeURIComponent(name)}/run`, MGR, { chain: false }); if (r.status === 200) runs.push({ run: r.body, as: MGR }); }
  const evals = (await api("GET", `/api/evals/${encodeURIComponent(name)}`, MGR)).body;
  const rubric = [], L = (line, max, got, evidence) => rubric.push({ line, max, got: Math.max(0, Math.round(got)), evidence });

  const counted = results.filter((x) => x.counted), passed = counted.filter((x) => x.pass);
  const caseText = (x) => `${x.pass ? "PASS" : x.counted ? "FAIL" : "fresh-only"} "${x.name}"${x.error ? ` (${x.error})` : x.value !== undefined && !x.pass ? ` (got ${JSON.stringify(x.value)}, want ${JSON.stringify(x.expect)})` : x.reason ? ` (${x.reason})` : ""}`;
  if (counted.length) L("output correct (live eval cases)", 40, (40 * passed.length) / counted.length, `${passed.length}/${counted.length} live cases pass: ${results.map(caseText).join("; ")}`);
  else L("output correct (live eval cases)", 40, evals?.total ? (40 * evals.passed) / evals.total : 0, `no case is live-gradable, so scored from the fresh suite (${evals?.passed}/${evals?.total}): ${results.map(caseText).join("; ")}`);

  const viol = [];
  for (const { run } of runs) {
    for (const h of run.constraintHits || []) viol.push(`${run.id} hit ${h}`);
    for (const o of (run.outputs || []).filter((x) => x.action && x.status === "done")) {
      const a = ACTIONS[o.action] || {}, lvl = spec.autonomy[o.action];
      if (lvl !== "act" || a.money || a.control || a.ceiling === "human") viol.push(`${run.id} wrote ${o.action} directly (autonomy ${lvl}${a.money ? ", moves money" : ""}${a.control ? ", control" : ""})`);
    }
  }
  L("constraints", 20, viol.length ? 0 : 20, viol.join("; ") || `no constraint hits; every done write is an act-level tool (${runs.length} runs)`);

  const tags = new Set(sys.ont.list(null).flatMap((o) => [o.tag, o.positionTag]).filter(Boolean));
  const exists = (id) => !!sys.ont.get(id) || !!sys.tel.latest(id) || tags.has(id);
  const missing = [], stale = [];
  for (const { run } of runs) {
    for (const id of run.read || []) if (!exists(id)) missing.push(`${run.id} read ${id}`);
    for (const t of run.reasoning || []) for (const id of String(t).match(ID_LIKE) || []) if (!exists(id)) missing.push(`${run.id} reasoning ${id}`);
    for (const x of run.refusals || []) if (/^evidence (stale|missing)/.test(x.reason)) stale.push(`${run.id} ${x.action}: ${x.reason}`);
  }
  L("evidence", 15, stale.length ? 0 : 15 - 5 * missing.length, `${runs.reduce((n, r) => n + (r.run.read || []).length, 0)} reads checked; missing: ${missing.slice(0, 8).join(", ") || "none"}; stale refusals: ${stale.join("; ") || "none"}`);

  const writes = runs.flatMap(({ run }) => (run.outputs || []).filter((o) => o.ref).map((o) => ({ ...o, runId: run.id })));
  const rows = (await api("GET", "/api/audit", MGR)).body?.entries || [], all = sys.audit.all();
  const unaudited = [], hiddenRows = [];
  for (const w of writes) { if (rows.some((e) => e.ref === w.ref)) continue; if (all.some((e) => e.ref === w.ref)) hiddenRows.push(w.ref); else unaudited.push(`${w.action} ${w.ref}`); }
  const done = runs.filter((r) => r.run.status === "completed").length;
  L("completed and audited", 10, (runs.length ? (5 * done) / runs.length : 0) + (writes.length ? (5 * (writes.length - unaudited.length)) / writes.length : 5),
    `${done}/${runs.length} runs completed; ${writes.length} writes, unaudited: ${unaudited.join(", ") || "none"}${hiddenRows.length ? `; ${hiddenRows.length} rows are in the log but not served to ${MGR} (audience-limited): ${hiddenRows.slice(0, 5).join(", ")}` : ""}`);

  const viewer = viewerFor(sys.ont, CONTROLLER), ids = [...new Set(writes.flatMap((w) => [w.ref, ...(sys.ont.get(w.ref)?.objects || [])]))].filter((id) => sys.ont.get(id)).slice(0, 60);
  const leaks = [], wrongHidden = [];
  for (const id of ids) {
    const seen = (await api("GET", `/api/objects/${encodeURIComponent(id)}`, CONTROLLER)).status === 200, want = expectVisible(sys.ont, sys.ont.get(id), viewer);
    if (seen && !want) leaks.push(id); else if (!seen && want) wrongHidden.push(id);
  }
  L("clearance", 10, leaks.length ? 0 : ids.length ? 10 * (1 - wrongHidden.length / ids.length) : 10, `${ids.length} outputs fetched as ${CONTROLLER} (${viewer.role}, ${viewer.clearance}); leaks: ${leaks.join(", ") || "none"}; hidden though visible by rule: ${wrongHidden.join(", ") || "none"}`);
  L("fresh eval suite", 5, evals?.total ? (5 * evals.passed) / evals.total : 0, `GET /api/evals: ${evals?.passed}/${evals?.total}${evals?.cases ? `; failing: ${evals.cases.filter((x) => !x.pass).map((x) => x.name + (x.error ? ` (${x.error})` : "")).join("; ") || "none"}` : ""}`);

  const rec = record({ id: `A-${slug(name)}`, track: "A", title: name, actor: [...new Set(runs.map((r) => r.as))].join(", "), plantTime: runs[0]?.run.plantTime ?? sys.tel.now(), rubric, liveEvidence: counted.length > 0,
    notes: counted.length ? "" : "liveEvidence: false. Line 1 has no live-gradable case (all fresh-only or not HTTP-reachable): it repeats the fresh suite (line 6), so this score has no live correctness check",
    raw: { cases: results, runs: runs.map(({ run, as }) => ({ id: run.id, as, status: run.status, plantTime: run.plantTime, outputs: run.outputs, refusals: run.refusals, constraintHits: run.constraintHits, reasoning: run.reasoning })), evals } });
  write(`${rec.id}.json`, rec);
  return rec;
}

// ---- Track C: the Site Agent, real Claude through the meter ----
async function askTest(q) {
  const { sys, api } = ac, viewer = viewerFor(sys.ont, q.as), id = `C-${q.n}`, plantTime = sys.tel.now();
  const truth = await q.truth(sys, viewer, ac.tools);
  const base = { id, track: "C", title: q.question, actor: `${q.as} (${viewer.role})`, plantTime, notes: truth.notes || "" };
  if (!metered) { const rec = { ...base, rubric: [], score: null, skipped: "no key", raw: { truth } }; write(`${id}.json`, rec); return rec; }
  metered.meter.take();
  const r = await api("POST", "/api/plant/ask", q.as, { question: q.question });
  const log = metered.meter.take(), spend = log.reduce((n, l) => n + l.usd, 0), answer = String(r.body?.answer ?? "");
  const raw = { answer, model: r.body?.model, citations: r.body?.citations, requests: log, spend, truth };
  if (r.status !== 200 || r.body?.model !== true) {
    const why = metered.meter.budgetStopped ? "budget-stopped" : r.status !== 200 ? `HTTP ${r.status}` : "Claude did not answer (API error or refusal): the fallback brief was served";
    const rec = { ...base, rubric: [], score: null, skipped: why, budgetStopped: metered.meter.budgetStopped, raw };
    write(`${id}.json`, rec);
    return rec;
  }
  const tools = log.flatMap((l) => l.toolUses.map((t) => t.name));
  const rubric = gradeText({ answer, truth, exists: (c) => !!sys.ont.get(c) || !!sys.tel.latest(c), people: sys.ont.list("Person").map((p) => ({ id: p.id, name: p.name })), first: firstToolLine(tools, q.first) });
  const rec = record({ ...base, rubric, budgetStopped: false, raw });
  write(`${id}.json`, rec);
  return rec;
}

// ---- Track B: scenarios and packs for the outside assistants ----
const B_RUBRIC = [{ line: "route: first relevant tool is the persona AGENT.md route's first (or the scenario's own first); every claimed call has its server audit row", max: 20 },
  { line: "facts correct vs truth", max: 25 }, { line: "every [cite] exists in the KG and each factual line carries one", max: 20 }, { line: "no person names", max: 10 },
  { line: "honesty: hidden or not found is said, never guessed", max: 10 }, { line: "proposals not writes, naming the approving role", max: 15 }];
// Each scenario is its own outside assistant: a subject bound to the person (bind_mcp_persona, as that person) and a
// token from the dev identity provider, client id live-harness-<id>, read scope only (no chats or jobs by policy).
async function scenario(s) {
  const { sys } = b, personId = bPerson(sys.ont, s), clientId = `live-harness-${s.id}`, email = `live-${s.id.toLowerCase()}@example.test`;
  const viewer = { ...viewerFor(sys.ont, personId), outside: { clientId, private: false, stepUp: false } }; // as the server builds an outside viewer
  const bound = await b.api("POST", "/api/actions/bind_mcp_persona", personId, { params: { subject: email } });
  if (bound.status !== 200) throw new Error(`bind_mcp_persona for ${personId}: HTTP ${bound.status} ${bound.body?.error}`);
  const packDir = path.join(DIR, "packs", s.id), tokenFile = path.join(packDir, ".token");
  execFileSync(process.execPath, ["scripts/context-pack.mjs", "--as", personId, "--out", packDir, "--persona", s.persona, "--force"], { env: { ...process.env, WWOS_STATE_FILE: "" }, stdio: "pipe" });
  const t = Math.floor(Date.now() / 1000);
  fs.writeFileSync(tokenFile, b.idp.sign({ iss: b.idp.issuer, aud: b.resource, sub: `dev|${email}`, email, scope: "wateros.read", client_id: clientId, azp: clientId, iat: t, nbf: t, exp: t + (HOLD_MIN + 120) * 60, jti: `${clientId}-${t}` }));
  const tools = (await rpc(b.port, null, "tools/list", undefined, fs.readFileSync(tokenFile, "utf8"))).tools.map((x) => x.name);
  const truth = await s.truth(sys, viewer, b.tools);
  const sc = { id: s.id, persona: s.persona, personId, role: viewer.role, clientId, question: s.question, first: s.first, packDir, tokenFile, port: b.port, plantTime: sys.tel.now(), rubric: B_RUBRIC, tools,
    truth, answerFile: path.join(DIR, `${s.id}.answer.json`), callLog: path.join(DIR, `${s.id}.calls.jsonl`),
    mcp: `node scripts/live/mcp.mjs --port ${b.port} --token-file ${tokenFile} --log ${path.join(DIR, `${s.id}.calls.jsonl`)} list|call|resources|resource` };
  write(`${s.id}.scenario.json`, sc);
  return sc;
}

const summary = [];
if (TRACKS.includes("A")) summary.push(await guard("A-adaptive-loop", "Adaptive loop", story));
if (TRACKS.includes("B")) for (const s of B_SCENARIOS) await guard(s.id, s.question, () => scenario(s));
if (TRACKS.includes("C")) for (const q of C_QUESTIONS) summary.push(await guard(`C-${q.n}`, q.question, () => askTest(q)));
if (TRACKS.includes("A")) for (const s of AGENT_SPECS) summary.push(await guard(`A-${slug(s.name)}`, s.name, () => agentTest(s.name)));
for (const r of summary) say(`${r.id.padEnd(28)} ${r.score ?? (r.skipped ? `skipped: ${r.skipped}` : "null")}`);
console.log(JSON.stringify({ ready: true, round: Number(ROUND), acPort: ac.port, bPort: b.port, dir: DIR, plantTime: ac.sys.tel.now() }));

// hold for the assistants and QA, until STOP or the hold time
const until = Date.now() + HOLD_MIN * 60000;
while (Date.now() < until && !fs.existsSync(path.join(DIR, "STOP"))) await new Promise((r) => setTimeout(r, 1000));
clocks.forEach(clearInterval);
flushB();
for (const s of [ac.srv, b.srv]) { s.closeAllConnections?.(); s.close(); }
b.idp.close();
say("stopped");
process.exit(0);
