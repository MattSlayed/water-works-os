// The UI track of the live harness (scripts/live/ui.mjs, fix wave 2 U5): the phone-width probe on a fake DOM, the API
// recorder on a plain server, every UI test's named clearance probe, the tester and verifier templates, and the CLI
// booting a fresh platform, recording what it served and holding until STOP.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { createSystem } from "../src/system.mjs";
import { rank } from "@novatek/core/ontology.mjs";
import { phoneWidthProbe, apiRecorder, UI_TESTS, UI_RUBRIC, probeProblems, uiTask } from "../scripts/live/ui.mjs";

// a fake DOM: just what the probe reads (box, scroll sizes, computed overflow, parent, id, classes)
function dom(width = 390) {
  const all = [];
  const el = (tag, { id = "", cls = [], sw = 0, cw = 0, left = 0, right = 0, ox = "visible", to = "clip", display = "block", position = "static", parent = null } = {}) => {
    const e = { tagName: tag.toUpperCase(), id, classList: { contains: (c) => cls.includes(c) }, className: cls.join(" "), scrollWidth: sw, clientWidth: cw, parentElement: parent, children: [],
      style: { overflowX: ox, textOverflow: to, display, position }, getBoundingClientRect: () => ({ left, right, width: right - left }) };
    parent?.children.push(e);
    all.push(e);
    return e;
  };
  const html = el("html", { sw: width - 15, cw: width - 15, right: width - 15 }), body = el("body", { sw: width - 15, cw: width - 15, right: width - 15, parent: html });
  const main = el("main", { id: "view", sw: 375, cw: 375, right: 375, ox: "auto", parent: body });
  const doc = { documentElement: html, body, getElementById: (i) => all.find((e) => e.id === i) || null, querySelectorAll: () => all.filter((e) => e !== html) };
  const win = { innerWidth: width, innerHeight: 844, getComputedStyle: (e) => e.style };
  return { el, main, doc, win };
}

test("phone probe: a wide table in its own scroll box passes; main#view, a card or a clipped box that overflows fails", () => {
  let d = dom();
  const card = d.el("section", { cls: ["panel"], sw: 343, cw: 343, left: 16, right: 359, parent: d.main });
  d.el("div", { cls: ["tscroll"], sw: 520, cw: 311, left: 32, right: 343, ox: "auto", parent: card });
  let r = phoneWidthProbe(d.doc, d.win);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.scrollers.length, 1, "the table's scroll box is listed as a sideways scroller");

  d = dom();
  d.main.scrollWidth = 544; // the D-1 case: main pans sideways while documentElement fits
  r = phoneWidthProbe(d.doc, d.win);
  assert.equal(r.ok, false);
  assert.match(JSON.stringify(r.overflow), /main#view/);

  d = dom();
  d.el("section", { cls: ["panel"], sw: 453, cw: 309, left: 16, right: 325, parent: d.main }); // a table spilling out of its card
  r = phoneWidthProbe(d.doc, d.win);
  assert.equal(r.ok, false);
  assert.match(JSON.stringify(r.overflow), /panel/);

  d = dom();
  d.el("div", { cls: ["params"], sw: 600, cw: 300, left: 20, right: 320, ox: "hidden", parent: d.main }); // D-4: params text cut off
  r = phoneWidthProbe(d.doc, d.win);
  assert.equal(r.ok, false);
  assert.equal(r.clipped.length, 1);

  d = dom();
  d.el("span", { cls: ["blabel"], sw: 300, cw: 120, left: 20, right: 140, ox: "hidden", to: "ellipsis", parent: d.main }); // an ellipsis is meant
  assert.equal(phoneWidthProbe(d.doc, d.win).ok, true);

  // the 3D plant's label overlay: labels placed by coordinates, the ones off camera clipped on purpose (seen live on #/plant)
  d = dom();
  const overlay = d.el("div", { sw: 393, cw: 341, left: 17, right: 358, ox: "hidden", position: "absolute", parent: d.main });
  d.el("div", { cls: ["plabel"], left: 330, right: 390, position: "absolute", parent: overlay });
  assert.equal(phoneWidthProbe(d.doc, d.win).ok, true);
  const flow = d.el("div", { sw: 500, cw: 300, left: 20, right: 320, ox: "hidden", parent: d.main }); // in-flow content cut off still fails
  d.el("p", { left: 20, right: 520, parent: flow });
  assert.equal(phoneWidthProbe(d.doc, d.win).clipped.length, 1);
});

test("phone probe: a scroll box running past the screen edge, or content past the edge outside any scroll box, fails", () => {
  let d = dom();
  d.el("div", { cls: ["tscroll"], sw: 700, cw: 450, left: 16, right: 466, ox: "auto", parent: d.main });
  let r = phoneWidthProbe(d.doc, d.win);
  assert.equal(r.ok, false);
  assert.match(JSON.stringify(r.overflow), /tscroll/);

  d = dom();
  const nav = d.el("nav", { id: "rail", sw: 200, cw: 200, left: 0, right: 200, parent: d.doc.body });
  d.el("a", { left: 380, right: 452, parent: nav }); // a menu item pushed off-screen with no scroll cue
  d.el("a", { left: 500, right: 560, display: "none", parent: nav }); // a hidden one does not count
  r = phoneWidthProbe(d.doc, d.win);
  assert.equal(r.ok, false);
  assert.equal(r.offscreen.length, 1);

  // self-contained: Playwright serialises the function, so it must run with nothing from this module in scope
  const again = new Function(`return (${String(phoneWidthProbe)})`)();
  d = dom();
  assert.equal(again(d.doc, d.win).ok, true);
});

test("API recorder: JSON from /api is kept with its actor; a repeated identical GET is a light sameAs row, a change and every write a full one", async () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR || process.env.TEMP || "/tmp", "ui-")), "D-9.api.jsonl");
  let n = 0;
  const srv = http.createServer((req, res) => {
    if (req.url === "/index.html") { res.setHeader("content-type", "text/html"); return res.end("<p>hi</p>"); }
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.write('{"n":');
    res.end(`${req.url === "/api/tick" ? ++n : 1}}`);
  });
  srv.prependListener("request", apiRecorder(file, () => "2026-10-14T06:00:00.000Z"));
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const u = (p) => `http://127.0.0.1:${srv.address().port}${p}`;
  for (let i = 0; i < 3; i++) await (await fetch(u("/api/me"), { headers: { "x-acting-user": "P-012" } })).text();
  await (await fetch(u("/api/me"), { headers: { "x-acting-user": "P-028" } })).text();
  await (await fetch(u("/api/tick"))).text();
  await (await fetch(u("/api/tick"))).text();
  await (await fetch(u("/api/me"), { method: "POST", headers: { "x-acting-user": "P-012" } })).text();
  await (await fetch(u("/api/me"), { method: "POST", headers: { "x-acting-user": "P-012" } })).text();
  await (await fetch(u("/index.html"))).text();
  srv.close();
  const rows = fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => `${r.method} ${r.url} ${r.as}${r.sameAs ? ` sameAs ${r.sameAs}` : ""}`), ["GET /api/me P-012", "GET /api/me P-012 sameAs 1", "GET /api/me P-012 sameAs 1", "GET /api/me P-028", "GET /api/tick null", "GET /api/tick null", "POST /api/me P-012", "POST /api/me P-012"]);
  assert.deepEqual(rows[0].body, { n: 1 });
  assert.equal(rows[0].status, 200);
  assert.equal(rows[0].plantTime, "2026-10-14T06:00:00.000Z");
  assert.deepEqual(rows.map((r) => r.seq), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test("every UI test names its clearance probe, below the actor's clearance, or as the asker plus an outside role when the asker is already lowest", () => {
  const sys = createSystem({ seed: 7 }), person = (id) => sys.ont.get(id);
  assert.deepEqual(UI_TESTS.map((t) => t.id), ["D-1", "D-2", "D-3", "D-4", "D-5", "D-6", "D-7", "D-8"]);
  for (const t of UI_TESTS) assert.deepEqual(probeProblems(t, person), [], t.id);
  const d5 = UI_TESTS.find((t) => t.id === "D-5");
  assert.ok(d5.actors.some((a) => rank(person(a).clearance) === 0), "D-5's asker is already at the lowest clearance");
  assert.ok(d5.probe.as.includes("P-041"), "D-5 tries an outside role (the contractor)");
  // the rule itself: a probe no lower than the actor, or a lowest-clearance asker without an outside role, is a problem
  assert.notDeepEqual(probeProblems({ id: "X", actors: ["P-012"], probe: { as: ["P-043"], expect: "x" } }, person), []);
  assert.notDeepEqual(probeProblems({ id: "X", actors: ["P-028"], probe: { as: ["P-028"], expect: "x" } }, person), []);
  assert.notDeepEqual(probeProblems({ id: "X", actors: ["P-001"] }, person), []);
  assert.equal(UI_RUBRIC.reduce((s, l) => s + l.max, 0), 100);
});

test("templates: the tester and the verifier each get the port, the API record, the probe and their own browser context", () => {
  const t = UI_TESTS.find((x) => x.id === "D-5"), at = { port: 4321, dir: ".superpowers/live/ui-2" };
  const tester = uiTask(t, { ...at, role: "tester" }), verifier = uiTask(t, { ...at, role: "verifier" });
  for (const s of [tester, verifier]) {
    assert.match(s, /http:\/\/127\.0\.0\.1:4321/);
    assert.match(s, /D-5\.api\.jsonl/);
    assert.match(s, /newContext/);
    assert.match(s, /function phoneWidthProbe/);
    assert.match(s, /P-041/);
    for (const l of UI_RUBRIC) assert.ok(s.includes(l.line), l.line);
  }
  assert.match(verifier, /read-only/i);
  assert.match(verifier, /console/);
  assert.match(verifier, /127\.0\.0\.1:4321 origin/);
  assert.doesNotMatch(verifier, /do not use the browser/i);
  assert.match(tester, /D-5\.json/);
});

test("ui.mjs boots a fresh seed-7 platform on a free port, prints {port}, records the API it served and holds until STOP", { timeout: 120000 }, async () => {
  const round = `ui-test-${process.pid}`, dir = path.join(".superpowers", "live", round);
  const env = { ...process.env };
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete env[k];
  const child = spawn(process.execPath, ["scripts/live/ui.mjs", "--round", round, "--test", "D-1", "--hold-min", "2"], { env, stdio: ["ignore", "pipe", "pipe"] });
  try {
    const ready = await new Promise((resolve, reject) => {
      let out = "";
      child.stdout.on("data", (c) => { out += c; const line = out.split("\n").find((l) => l.startsWith("{")); if (line) resolve(JSON.parse(line)); });
      child.on("exit", (code) => reject(new Error(`ui.mjs exited ${code} before ready`)));
    });
    assert.equal(ready.ready, true);
    assert.equal(ready.test, "D-1");
    assert.ok(ready.port > 0 && ready.port !== 18841);
    const me = await (await fetch(`http://127.0.0.1:${ready.port}/api/me`, { headers: { "x-acting-user": "P-002" } })).json();
    assert.equal(me.id || me.person?.id || me.user?.id, "P-002");
    for (const f of ["D-1.server.json", "D-1.tester.md", "D-1.verifier.md"]) assert.ok(fs.existsSync(path.join(dir, f)), f);
    const server = JSON.parse(fs.readFileSync(path.join(dir, "D-1.server.json"), "utf8"));
    assert.equal(server.port, ready.port);
    assert.equal(server.seed, 7);
    const rows = fs.readFileSync(path.join(dir, "D-1.api.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(rows.some((r) => r.url === "/api/me" && r.as === "P-002" && r.status === 200));
    fs.writeFileSync(path.join(dir, "D-1.STOP"), "");
    const code = await new Promise((r) => child.on("exit", r));
    assert.equal(code, 0);
  } finally {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- fix wave 3, V5: the UI track's rubric gaps from round 2 (D-1 to D-8 in .superpowers/live/round-2/qa.json) ----
test("V5 recorder: a repeated identical GET still gets its own row, marked sameAs the first, so every screen load can be cited", async () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR || process.env.TEMP || "/tmp", "ui-")), "D-9.api.jsonl");
  const srv = http.createServer((req, res) => { res.setHeader("content-type", "application/json"); res.end('{"n":1}'); });
  srv.prependListener("request", apiRecorder(file, () => "2026-10-14T06:00:00.000Z"));
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const u = `http://127.0.0.1:${srv.address().port}/api/agents`;
  for (let i = 0; i < 3; i++) await (await fetch(u, { headers: { "x-acting-user": "P-002" } })).text();
  srv.close();
  const rows = fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => [r.seq, r.sameAs ?? null, "body" in r]), [[1, null, true], [2, 1, false], [3, 1, false]]);
  assert.ok(rows.every((r) => r.at && r.plantTime && r.url === "/api/agents" && r.as === "P-002" && r.status === 200));
});

test("V5 phone probe: a typed value longer than its input is fieldOverflow, apart from layout clipping", () => {
  const d = dom();
  d.el("input", { id: "askq", sw: 600, cw: 300, left: 20, right: 320, ox: "hidden", parent: d.main });
  const r = phoneWidthProbe(d.doc, d.win);
  assert.equal(r.clipped.length, 0);
  assert.equal(r.fieldOverflow.length, 1);
  assert.equal(r.ok, true, "graded by its own stated rule, not as clipping");
});

test("V5 UI tests: the D verdicts' wording (probe 404s, private answers, 40 runs, an OPEN proposal, four eyes reachable)", () => {
  const t = (id) => UI_TESTS.find((x) => x.id === id), errors = UI_RUBRIC.find((l) => /no errors/.test(l.line)).check;
  assert.match(errors, /clearance probe/);
  assert.match(UI_RUBRIC.find((l) => /UI only/.test(l.line)).check, /after the matching API seq/);
  assert.match(UI_RUBRIC.find((l) => /matches the API/.test(l.line)).check, /every count/i);
  assert.match(UI_RUBRIC.find((l) => /phone width/.test(l.line)).check, /raw probe JSON/);
  assert.match(t("D-5").probe.expect, /private to its asker/);
  assert.match(t("D-7").steps[0], /40/);
  assert.match(t("D-7").steps[1], /refusal|constraint hit/);
  assert.match(t("D-8").steps[1], /OPEN proposal/);
  assert.match(t("D-3").steps[0], /Run on Agent Steward/);
  assert.match(t("D-4").probe.expect, /typed #\/object/);
  assert.match(t("D-2").probe.expect, /U3/);
  const sys = createSystem({ seed: 7 });
  t("D-3").prep(sys);
  assert.ok(sys.ont.list("Competency", (c) => c.personId === "P-001" && c.competency === "c-author").length, "a manager with c-author, so the four-eyes rule is reachable");
  assert.match(uiTask(t("D-1"), { port: 1, dir: "x", role: "tester" }), /sameAs/);
});
