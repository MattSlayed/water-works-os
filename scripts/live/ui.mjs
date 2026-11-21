// Track D, the UI track: one fresh seed-7 platform per UI test, as the server runs it (startup runs, the plant clock
// ticking, the metered Claude client), on a free loopback port, recording every /api JSON it serves, held until STOP.
// node --env-file-if-exists=.env scripts/live/ui.mjs --round ui-N --test D-k [--hold-min 90]
// Prints one line {"ready":true,"test","port","dir","plantTime"} and writes to .superpowers/live/<round>/:
//   D-k.server.json   {test, port, seed, startedAt, plantTimeAtStart, metered}
//   D-k.api.jsonl     every /api JSON response served: {seq, at, plantTime, method, url, as, status, body}; a repeated
//                     identical GET (the clock's polling) is kept once, so QA checks the tester's claims against the
//                     data the tester was shown even after the plant has moved on
//   D-k.tester.md, D-k.verifier.md   the test's task for the Playwright tester and the QA verifier
// It holds until <round>/D-k.STOP or <round>/STOP exists, or --hold-min passes.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { boot } from "./boot.mjs";
import { createMeteredClient } from "./meter.mjs";
import { LIVE } from "./score.mjs";
import { rank } from "../../src/ontology.mjs";

// Runs in the page (Playwright serialises it, so it uses nothing from this module). Fits when documentElement, body
// and main#view do not scroll sideways, no card (.panel) spills its content, no box clips content (an ellipsis or a
// canvas overlay is meant), every sideways scroll box sits inside the screen, and nothing outside a scroll box runs past the right edge.
export function phoneWidthProbe(doc = document, win = window) {
  const W = win.innerWidth, css = (e) => win.getComputedStyle(e);
  const name = (e) => e.tagName.toLowerCase() + (e.id ? `#${e.id}` : "") + (typeof e.className === "string" && e.className.trim() ? "." + e.className.trim().split(/\s+/).join(".") : "");
  const box = (e) => ({ el: name(e), scrollWidth: e.scrollWidth, clientWidth: e.clientWidth, right: Math.round(e.getBoundingClientRect().right) });
  const scrolls = (e) => /auto|scroll/.test(css(e).overflowX), clips = (e) => /hidden|clip/.test(css(e).overflowX);
  const shown = (e) => css(e).display !== "none" && css(e).visibility !== "hidden" && e.getBoundingClientRect().width > 0;
  // a canvas or label overlay: every child placed by coordinates, so what it clips is off camera on purpose
  const placed = (e) => e.children.length > 0 && [...e.children].every((k) => /absolute|fixed/.test(css(k).position));
  const fixed = [doc.documentElement, doc.body, doc.getElementById("view")].filter(Boolean);
  const out = { width: W, ok: true, overflow: [], clipped: [], scrollers: [], offscreen: [] };
  for (const e of fixed) if (e.scrollWidth > e.clientWidth + 1) out.overflow.push(box(e));
  for (const e of doc.querySelectorAll("*")) {
    if (fixed.includes(e) || !shown(e)) continue;
    const right = e.getBoundingClientRect().right, wide = e.scrollWidth > e.clientWidth + 1;
    if (scrolls(e)) { if (right > W + 1) out.overflow.push(box(e)); else if (wide) out.scrollers.push(box(e)); continue; }
    if (wide && clips(e) && css(e).textOverflow !== "ellipsis" && e.clientWidth > 1 && !placed(e)) out.clipped.push(box(e));
    else if (wide && e.classList.contains("panel")) out.overflow.push(box(e));
    if (right > W + 1) {
      let p = e.parentElement;
      while (p && !fixed.includes(p) && !scrolls(p) && !clips(p)) p = p.parentElement;
      if (!p || fixed.includes(p)) out.offscreen.push(box(e));
    }
  }
  out.ok = !out.overflow.length && !out.clipped.length && !out.offscreen.length;
  return out;
}

// A 'request' listener put in front of the app's own: it keeps each /api JSON response with who asked and when.
export function apiRecorder(file, plantTime = () => null) {
  let seq = 0;
  const last = new Map();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return (req, res) => {
    const url = req.url || "";
    if (!url.startsWith("/api/")) return;
    const chunks = [], take = (c) => { if (c != null && typeof c !== "function") chunks.push(Buffer.from(c)); };
    const write = res.write, end = res.end;
    res.write = function (c, ...a) { take(c); return write.call(this, c, ...a); };
    res.end = function (c, ...a) {
      take(c);
      try {
        const text = Buffer.concat(chunks).toString("utf8"), body = JSON.parse(text);
        const as = req.headers["x-acting-user"] || new URL(url, "http://x").searchParams.get("as") || null, key = `${as} ${url}`;
        if (req.method !== "GET" || last.get(key) !== text) {
          if (req.method === "GET") last.set(key, text);
          fs.appendFileSync(file, JSON.stringify({ seq: ++seq, at: new Date().toISOString(), plantTime: plantTime(), method: req.method, url, as, status: res.statusCode, body }) + "\n");
        }
      } catch { /* not JSON: not API data */ }
      return end.call(this, c, ...a);
    };
  };
}

// The UI rubric (100). Each line says how it is checked, so the tester and the verifier grade the same thing.
export const UI_RUBRIC = [
  { line: "task done through the UI only", max: 30, check: "every step through the 7-item menu and on-screen controls (a typed URL only where the step says so), with a screenshot per step that shows the claimed after-state; a toast that fades is recorded with browser_evaluate right after the click" },
  { line: "UI matches the API", max: 20, check: "what the screen shows equals the API JSON for the same person at that moment: cite the seq of the matching row in the API record. Counts are per person (the Work badge counts the open proposals this person may resolve, not all open ones). Content that is stale by design but matches the API is a finding, not a deduction here" },
  { line: "roles and clearance right on screen", max: 15, check: "run the test's named clearance probe below and record each result (status code or what the screen shows)" },
  { line: "no errors (console and network)", max: 15, check: "console errors and HTTP >= 400 from your own browser context only, counting only the {origin} origin (an antivirus or extension injection is not the app)" },
  { line: "discoverable and clear", max: 10, check: "reached from the 7-item menu (Ask, Console, Plant, Work, Projects, Records, Agents); every label says what it does" },
  { line: "phone width 390x844", max: 10, check: "at 390x844 run phoneWidthProbe (below) with browser_evaluate on every screen the test visited; full marks only when ok is true on each. It measures documentElement, body, main#view, every card and every scroll container, and anything past the right edge, so attach its JSON" },
];

// The eight UI tests. actors: who does the task. probe.as: who the clearance probe acts as. Below the actor's clearance,
// or, when an actor is already at the lowest clearance, that actor (every cited id fetched as them) plus a person of
// another role at no higher clearance (an outside role: the contractor).
export const UI_TESTS = [
  { id: "D-1", title: "Agents catalogue and the Process Watch panel", actors: ["P-002"],
    steps: ["As P-002 (reliability engineer) open Agents from the menu and read the Process Watch panel: per-version counts, held-proposal reasons with their roles, release history (who released, as a role, and why).", "Run the Agent Steward from its row and open the suggestion: its per-case evidence and skill-text change are in a <details>.", "Compare the Runs column with /api/runs for P-002 (it counts only runs P-002 can see)."],
    probe: { as: ["P-012"], expect: "As P-012 (process controller, operator) the panel is gone and the page says engineer clearance is needed; GET /api/agents/Process%20Watch/adapt as P-012 is refused; the Runs column counts only P-012's visible runs." } },
  { id: "D-2", title: "Reject a Process Watch backwash proposal with a reason chip", actors: ["P-012"],
    steps: ["As P-012 open Work > Approvals from the menu and find an open Process Watch backwash proposal (GET /api/proposals as P-012 first).", "Press a reason chip (it shows pressed), add a reason and Reject; the toast says what happened and the Resolved table shows the reason.", "Open the proposal's object page and its LearnedEval link."],
    probe: { as: ["P-028", "P-043"], expect: "P-028 (technician) cannot open the proposal or its LearnedEval; P-043 (accounts clerk, same clearance, not an approving role) sees no Approve/Edit/Reject and the server refuses a resolve; each person's Work badge counts only what they may resolve." } },
  { id: "D-3", title: "Agent release end to end through the UI (Process Watch v2, backwashMinRisk 0.42), then roll back", actors: ["P-047", "P-001"],
    steps: ["As P-047 accept the steward's prefill on Agents and propose the change (an override reason if asked).", "As P-001 release it from Work > Approvals; the release history on Agents shows v2, released by a role, with its reason.", "Roll back: as P-047 press 'Roll back to v1' (it prefills the previous release's params and skill), propose it as v3, and as P-001 release it."],
    probe: { as: ["P-012"], expect: "P-012 (operator) sees no propose or release controls and the adapt API refuses them; P-047 cannot release a change P-047 proposed (four eyes)." } },
  { id: "D-4", title: "Clearance on drafts and decisions in the UI", actors: ["P-001"],
    steps: ["As P-001 run Work Pack from Agents on a chosen alert or work order (the scope picker), then open the new run from the link after Run.", "Find the Work Pack draft and its Decision through the header search and open both."],
    probe: { as: ["P-043", "P-028"], expect: "P-028 (the millwright who does the job) can open the Work Pack draft; P-043 (accounts clerk) gets 404 for the draft and its Decision, by search, by object page and by the run's outputs; the run page links only outputs the viewer can see." } },
  { id: "D-5", title: "In-app plant assistant (Site Agent) with real Claude: HLP-B vibration as P-028, F07 breakthrough as P-012", actors: ["P-028", "P-012"],
    steps: ["As P-028 ask on Ask: 'Why is HLP-B vibrating and what should we do?' (metered question 1 of 2). Cites render as links; a windowed sensor cite opens.", "Go back to and reload #/ask/<question>: the stored answer shows and no second POST /api/plant/ask is sent (check the API record).", "As P-012 ask on Plant: 'Is F07 close to breakthrough?' (metered question 2 of 2) and open it in Ask with its evidence."],
    probe: { as: ["P-028", "P-012", "P-041"], expect: "Each asker is at low clearance, so: GET every id the answer cites, as that asker (every one must be 200, or the answer told them something above their clearance), and GET the stored answer as its asker (200). Then the outside role: P-041 (contractor) GETs each stored answer and opens its #/ask page: hidden (404) unless every cite is one P-041 may see." } },
  { id: "D-6", title: "Context pack and MCP connect page (Agents > Connect an assistant)", actors: ["P-002"],
    steps: ["As P-002 open Agents > Connect an assistant, pick process-watch.md in the pack tree (the viewer scrolls into view), and read the MCP status pill."],
    probe: { as: ["P-043"], expect: "As P-043 (accounts clerk) the pack shows only what P-043 may see and 'propose a new version' is not offered." } },
  { id: "D-7", title: "Run an agent on demand and follow its output", actors: ["P-001"],
    steps: ["As P-001 run Shift Handover from Agents and follow the link to the new run (a run older than the 15 in Recent runs opens at #/run/<id>).", "Open its outputs (Decision, Draft); the run page shows constraint hits and refusals, and cut tool-call args end in an ellipsis without splitting an id."],
    probe: { as: ["P-043"], expect: "As P-043 (accounts clerk) the run page and its output links show only what P-043 may see, and the API agrees (GET /api/objects/<each output> as P-043)." } },
  { id: "D-8", title: "Navigation, the 7-item menu and phone width across agent screens", actors: ["P-001"],
    steps: ["As P-001 click each of the 7 menu items; #/object/<id> highlights the menu item for its type.", "At 390x844 reach Work > Approvals through the menu and section strip and open a proposal."],
    probe: { as: ["P-043"], expect: "As P-043 the Work badge equals the open proposals P-043 may resolve (clearance and approving role), counted from /api/proposals?state=open as P-043, not the total open count." } },
];

// what is wrong with a test's clearance probe; person(id) gives the seeded Person
export function probeProblems(t, person) {
  if (!t.probe?.as?.length || !t.probe.expect) return [`${t.id}: no clearance probe`];
  const out = [], probe = t.probe.as.map(person);
  for (const a of t.actors.map(person)) {
    if (rank(a.clearance) > 0 ? probe.some((p) => rank(p.clearance) < rank(a.clearance)) : probe.some((p) => p.id === a.id) && probe.some((p) => p.role !== a.role && rank(p.clearance) <= rank(a.clearance))) continue;
    out.push(rank(a.clearance) > 0 ? `${t.id}: no probe below ${a.id}'s ${a.clearance} clearance` : `${t.id}: ${a.id} is at the lowest clearance, so the probe acts as ${a.id} and as an outside role`);
  }
  return out;
}

// the task text for the Playwright tester or the QA verifier of one UI test on its own instance
export function uiTask(t, { port, dir, role }) {
  const origin = `http://127.0.0.1:${port}`, rec = path.posix.join(dir.replace(/\\/g, "/"), `${t.id}.api.jsonl`);
  const ctx = `Use your own Playwright browser context, never the shared default page: in one browser_run_code_unsafe call per check,
\`\`\`js
async (page) => {
  const ctx = await page.context().browser().newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage(), errors = [], failed = [];
  p.on("console", (m) => m.type() === "error" && (m.location().url || "").startsWith("${origin}") && errors.push(m.text()));
  p.on("response", (r) => r.url().startsWith("${origin}") && r.status() >= 400 && failed.push(r.status() + " " + r.url()));
  await p.goto("${origin}");
  // pick the acting person in the 'Acting as' picker (#role), then the steps; p.setViewportSize({ width: 390, height: 844 }) for phone width
  const phone = await p.evaluate(phoneWidthProbe); // on every screen visited
  await ctx.close();
  return { errors, failed, phone };
}
\`\`\`
(Paste the phoneWidthProbe function printed below into the same script.) A new context starts with its own storage, so nobody else's 'Acting as' choice or tab reaches you. If page.context().browser() is null, the MCP browser runs a persistent profile: say so in your record rather than using the shared page.`;
  const rubric = UI_RUBRIC.map((l) => `| ${l.max} | ${l.line} | ${l.check.replace("{origin}", `127.0.0.1:${port}`)} |`).join("\n");
  const common = `# ${t.id} ${t.title} (${role})

The platform: ${origin}, a fresh seed-7 WaterOS booted for this test alone (plant clock ticking, metered Claude). Use no other port.
Every /api JSON response it serves is recorded in ${rec} (one JSON row per response: seq, at, plantTime, method, url, as, status, body).

## Steps
${t.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}

## Clearance probe (as ${t.probe.as.join(", ")})
${t.probe.expect}

## Rubric (100)
| max | line | how it is checked |
|---|---|---|
${rubric}

## Browser
${ctx}

## API notes
- Send x-acting-user: <person id> on every API call. GET /api/objects/<id> opens any object the person may see; a windowed cite SEN-…@from..to resolves there too.
- /api/telemetry/<sensor>?n=<up to 20160> gives raw points; ?window=4h|24h|7d gives the window.
- A stored Site Agent answer is an object (GET /api/objects/ANS-<n> as its asker). Never repeat POST /api/plant/ask beyond the steps: it costs money.

## phoneWidthProbe
\`\`\`js
${phoneWidthProbe}
\`\`\`
`;
  if (role === "verifier") return `${common}
## Your job (QA verifier)
Re-check the tester's record ${t.id}.json score by score. Stay read-only: navigation, the 'Acting as' picker and GETs only; never press a control that writes (Run, Approve, Reject, Release, Propose, Ask) and never POST. Use the browser, in your own context as above, for the console, network, clearance and phone-width checks. The plant has moved on since the tester (the clock ticks), so check what the tester saw against the rows of ${rec}, and re-check live what has not changed. Do not create the STOP file.
Return {id, harnessScore, verifiedScore, lines:[{line, harnessGot, qaGot, max, reason}], gaps:[{class: product|rubric|pack|flaky, summary, file, evidence, fix}]}.
`;
  return `${common}
## Your job (tester)
Do the steps through the UI, run the clearance probe, grade each rubric line with evidence and write ${path.posix.join(dir.replace(/\\/g, "/"), `${t.id}.json`)}:
{id, title, steps:[{did, saw, screenshot}], rubric:[{line, max, got, evidence}], score, findings:[{summary, file, evidence}]}. Cite the seq of the API rows you compared against.
`;
}

async function main() {
  const argv = process.argv.slice(2), arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const round = arg("--round"), id = arg("--test"), holdMin = Number(arg("--hold-min", "90")), t = UI_TESTS.find((x) => x.id === id);
  if (!round || !/^[\w-]+$/.test(round) || !t) { console.error(`usage: ui.mjs --round ui-N --test ${UI_TESTS.map((x) => x.id).join("|")} [--hold-min 90]`); process.exit(2); }
  const dir = path.join(LIVE, round), file = (s) => path.join(dir, `${id}.${s}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const s of ["STOP", "api.jsonl"]) fs.rmSync(file(s), { force: true });
  // Claude for the Site Agent, metered; then the LLM env goes, so nothing else here calls Claude unmetered
  const metered = await createMeteredClient({ round });
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
  const inst = await boot(metered);
  inst.srv.prependListener("request", apiRecorder(file("api.jsonl"), () => inst.sys.tel.now()));
  inst.startClock();
  fs.writeFileSync(file("server.json"), JSON.stringify({ test: id, port: inst.port, seed: 7, startedAt: new Date().toISOString(), plantTimeAtStart: inst.sys.tel.now(), metered: !!metered }, null, 2));
  for (const role of ["tester", "verifier"]) fs.writeFileSync(file(`${role}.md`), uiTask(t, { port: inst.port, dir, role }));
  console.log(JSON.stringify({ ready: true, test: id, port: inst.port, dir, plantTime: inst.sys.tel.now() }));
  const until = Date.now() + holdMin * 60000;
  while (Date.now() < until && !fs.existsSync(file("STOP")) && !fs.existsSync(path.join(dir, "STOP"))) await new Promise((r) => setTimeout(r, 1000));
  inst.close();
  process.exit(0);
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
