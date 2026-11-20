// Phase H2: ICM persona context packs. Rules and routing only, generated through the viewer's view, released by a manager,
// and served the same over the route, the script, MCP resources and the get_context tool.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSystem } from "../src/system.mjs";
import { createServer } from "../src/server.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "../src/kg/backend-memory.mjs";
import { ACTIONS } from "../src/actions.mjs";
import { HARD_CONSTRAINTS } from "../src/harness.mjs";
import { buildPack, PACK_PATHS, PERSONAS, packStatus, servedPack, contextResources, getContextTool, OPENING, TOOL_ROUTES } from "../src/context-pack.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sys = createSystem({ seed: 7 });
const person = (pred) => sys.ont.list("Person", pred)[0];
const viewerOf = (p) => ({ id: p.id, kind: "person", clearance: p.clearance, role: p.role });
const tech = viewerOf(person((p) => p.role === "millwright"));
const manager = viewerOf(person((p) => p.role === "works_manager"));
const act = (s, action, params, actor) => s.actions.invoke({ action, params, actor });

test("the pack is deterministic, complete and small", () => {
  const a = buildPack(sys.ont, manager), b = buildPack(sys.ont, manager);
  assert.deepEqual(Object.keys(a), PACK_PATHS);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  for (const p of ["CLAUDE.md", "AGENTS.md", "GEMINI.md", "_config/zones-and-hazards.md", "_config/hard-constraints.md", "personas/safety/AGENT.md", "personas/artisan/CONTEXT.md", "stages/03-permit/CONTEXT.md", "skills/spares.md"]) assert.ok(a[p], p);
  assert.equal(PERSONAS.length, 5);
  assert.equal(a["AGENTS.md"], a["CLAUDE.md"]);
  assert.equal(a["GEMINI.md"], a["CLAUDE.md"]);
  for (const v of [manager, tech]) for (const [p, text] of Object.entries(buildPack(sys.ont, v))) {
    assert.ok(Buffer.byteLength(text) <= 4096, `${p} is ${Buffer.byteLength(text)} bytes`);
    assert.ok(!/[\u0000-\u0008\u000b-\u001f]/.test(text), `${p} has a control character`);
  }
});

test("no person names or record ids", () => {
  const names = sys.ont.list("Person").map((p) => p.name);
  assert.ok(names.length >= 45);
  const firsts = [...new Set(names.map((n) => n.split(" ")[0]))];
  for (const v of [manager, tech]) for (const [p, text] of Object.entries(buildPack(sys.ont, v))) {
    for (const n of names) assert.ok(!text.includes(n), `${p} names ${n}`);
    for (const f of firsts) assert.ok(!new RegExp(`\\b${f}\\b`).test(text), `${p} names ${f}`);
    assert.doesNotMatch(text, /\b(P-\d{3}|WO-[\w-]+|MSG-\w+|EXE-\w+|FND-\w+|NTF-\w+)\b/, p);
  }
});

test("a technician's pack has no Z06 or Z10 detail; a manager's has it", () => {
  const t = Object.values(buildPack(sys.ont, tech)).join("\n"), m = Object.values(buildPack(sys.ont, manager)).join("\n");
  for (const s of ["Z06", "Z10", "Disinfection", "MCC and electrical", "gas-safety:chlorine"]) {
    assert.ok(!t.includes(s), `technician sees ${s}`);
    assert.ok(m.includes(s), `manager misses ${s}`);
  }
  assert.ok(t.includes("Z08") && t.includes("confined-space"));
});

test("every AGENT.md opens with the persona line and names tools, rules, agents and an output contract", () => {
  const pack = buildPack(sys.ont, manager);
  assert.equal(OPENING, "A persona is a way of working, not a permission. What you can see is decided by the signed-in person.");
  for (const p of PERSONAS) {
    const text = pack[`personas/${p}/AGENT.md`];
    assert.equal(text.split("\n")[0], OPENING, p);
    for (const h of ["## Tools, in this order", "## Rules it answers to", "## Agents it mirrors", "## Output contract"]) assert.ok(text.includes(h), `${p} lacks ${h}`);
    for (const c of HARD_CONSTRAINTS) assert.ok(text.includes(c.id), `${p} lacks ${c.id}`);
  }
});

test("every tool and action the pack names exists", () => {
  const tools = createKgTools({ backend: createMemoryBackend({ ont: sys.ont, tel: sys.tel }), ont: sys.ont, tel: sys.tel, env: {} }).map((t) => t.name);
  for (const n of Object.keys(TOOL_ROUTES)) assert.ok(n === "get_context" || tools.includes(n), n);
  const roles = new Set(sys.ont.list("Person").map((p) => p.role));
  for (const [p, text] of Object.entries(buildPack(sys.ont, manager))) {
    for (const [, w] of text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) assert.ok(ACTIONS[w] || TOOL_ROUTES[w] || roles.has(w), `${p} names ${w}`);
  }
});

test("lifecycle: propose needs c-author, release is a manager's and human-only, a release supersedes, and a source change shows behind", () => {
  const s = createSystem({ seed: 7 }), eng = s.ont.list("Person", (p) => p.role === "reliability_engineer").map(viewerOf);
  const mgr = viewerOf(s.ont.list("Person", (p) => p.role === "works_manager")[0]);
  for (const c of s.ont.list("Competency", (c) => c.personId === eng[1].id && c.competency === "c-author")) s.ont.upsert({ id: c.id, type: "Competency", validTo: "2000-01-01" });
  assert.equal(packStatus(s.ont).state, "unreleased");
  const no = act(s, "propose_context_pack", { reason: "first pack" }, eng[1]);
  assert.equal(no.status, "refused");
  assert.match(no.reason, /c-author/);
  assert.equal(act(s, "propose_context_pack", { reason: "first pack" }, { ...eng[0], kind: "agent", id: "Ask" }).status, "refused");
  const p1 = act(s, "propose_context_pack", { reason: "first pack" }, eng[0]);
  assert.equal(p1.status, "done");
  const v1 = s.ont.get(p1.decision.objects[0]);
  assert.equal(v1.type, "ContextPack");
  assert.equal(v1.state, "draft");
  assert.equal(v1.version, 1);
  assert.match(v1.hash, /^[0-9a-f]{64}$/);
  assert.equal(v1.proposedBy, eng[0].id);
  assert.ok(s.ont.list("Notification", (n) => n.aboutId === v1.id && n.to.includes(mgr.id)).length, "works managers are told");
  assert.equal(act(s, "release_context_pack", { packId: v1.id }, eng[0]).status, "refused");
  assert.match(act(s, "release_context_pack", { packId: v1.id }, { ...mgr, kind: "agent", id: "Ask" }).reason, /human-only/);
  assert.equal(act(s, "release_context_pack", { packId: v1.id }, mgr).status, "done");
  assert.equal(s.ont.get(v1.id).state, "released");
  assert.equal(s.ont.get(v1.id).releasedBy, mgr.id);
  assert.deepEqual([packStatus(s.ont).version, packStatus(s.ont).state, packStatus(s.ont).behind], [1, "released", false]);
  assert.equal(act(s, "release_context_pack", { packId: v1.id }, mgr).status, "refused");
  // a technician can't read the pack's sources (they hold every zone)
  assert.equal(s.ont.view(tech).get(v1.id), null);
  s.ont.upsert({ id: "Z05", type: "Zone", hazard: "chemical" });
  assert.equal(packStatus(s.ont).behind, true);
  // what is served stays the released version until a new one is released
  assert.ok(!servedPack(s.ont, mgr).files["_config/zones-and-hazards.md"].includes("| Z05 | Filtration | technician | chemical"));
  const v2 = s.ont.get(act(s, "propose_context_pack", { reason: "Z05 hazard" }, eng[0]).decision.objects[0]);
  assert.equal(v2.version, 2);
  assert.equal(v2.basedOn, v1.id);
  assert.equal(act(s, "release_context_pack", { packId: v2.id }, mgr).status, "done");
  assert.equal(s.ont.get(v1.id).state, "superseded");
  assert.deepEqual([packStatus(s.ont).version, packStatus(s.ont).behind], [2, false]);
  assert.ok(servedPack(s.ont, mgr).files["_config/zones-and-hazards.md"].includes("| Z05 | Filtration | technician | chemical"));
});

test("the human-only-releases constraint names context packs", () => {
  assert.match(HARD_CONSTRAINTS.find((c) => c.id === "human-only-releases").text, /or releases a context pack\.$/);
});

let srv, base;
before(async () => {
  srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

test("route, script, resources and tool serve the same files for the same viewer", async () => {
  const route = await (await fetch(`${base}/api/context-pack`, { headers: { "x-acting-user": tech.id } })).json();
  assert.equal(route.state, "unreleased");
  assert.deepEqual(route.files, buildPack(sys.ont, tech));
  const tool = await getContextTool(sys.ont).run({}, tech);
  assert.deepEqual(tool.files, route.files);
  const res = contextResources(sys.ont), list = res.list(tech);
  assert.deepEqual(list.map((r) => r.uri), Object.keys(route.files).map((p) => `wateros://context/${p}`));
  for (const r of list) {
    assert.equal(r.mimeType, "text/markdown");
    const out = res.read(r.uri, tech).contents[0];
    assert.deepEqual([out.uri, out.mimeType, out.text], [r.uri, "text/markdown", route.files[r.uri.slice("wateros://context/".length)]]);
  }
  assert.throws(() => res.read("wateros://context/../secret.md", tech), /not found/);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "wwos-pack-"));
  const dir = path.join(out, "pack");
  await promisify(execFile)(process.execPath, [path.join(ROOT, "scripts", "context-pack.mjs"), "--as", tech.id, "--out", dir], { cwd: ROOT });
  for (const [p, text] of Object.entries(route.files)) assert.equal(fs.readFileSync(path.join(dir, p), "utf8"), text, p);
  fs.rmSync(out, { recursive: true, force: true });
});

test("a persona narrows the files; a path picks one; unknown ones are refused", async () => {
  const r = await (await fetch(`${base}/api/context-pack?persona=safety`, { headers: { "x-acting-user": tech.id } })).json();
  assert.ok(r.files["personas/safety/AGENT.md"] && r.files["CLAUDE.md"] && r.files["stages/03-permit/CONTEXT.md"]);
  assert.ok(!Object.keys(r.files).some((p) => p.startsWith("personas/") && !p.startsWith("personas/safety/")));
  const tool = getContextTool(sys.ont);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), ["path", "persona"]);
  assert.deepEqual((await tool.run({ persona: "safety" }, tech)).files, r.files);
  assert.deepEqual(Object.keys((await tool.run({ path: "skills/spares.md" }, tech)).files), ["skills/spares.md"]);
  assert.equal((await fetch(`${base}/api/context-pack?persona=boss`, { headers: { "x-acting-user": tech.id } })).status, 400);
  await assert.rejects(tool.run({ persona: "boss" }, tech), /persona/);
  await assert.rejects(tool.run({ path: "nope.md" }, tech), /not found/);
});

test("markdown is served as text/markdown", async () => {
  assert.match(fs.readFileSync(path.join(ROOT, "src", "server.mjs"), "utf8"), /"\.md": "text\/markdown; charset=utf-8"/);
});
