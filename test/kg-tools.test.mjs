// KG tools over the memory backend: clearance pruning, citations, the cypher gate and the no-REST rule.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { createKgTools, toolsFor } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { lintCypher } from "@novatek/core/kg/cypher-lint.mjs";

const sys = createSystem({ seed: 7 });
const crosswalk = JSON.parse(readFileSync(new URL("../packages/packs/water/data/crosswalk.json", import.meta.url), "utf8"));
const backend = createMemoryBackend(sys);
const tools = createKgTools({ backend, ont: sys.ont, tel: sys.tel, crosswalk });
const run = (name, input, viewer, ts = tools) => ts.find((t) => t.name === name).run(input, viewer);
const as = (clearance) => ({ id: sys.ont.list("Person", (p) => p.clearance === clearance)[0].id, clearance });
const tech = as("technician"), sup = as("supervisor"), mgr = as("manager");
const CLB = "PM-RB-A:STR-16UHC01"; // the chlorine house, zone Z06

let srv, base;
before(async () => {
  srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

test("technician cannot see Z06 (memory backend)", async () => {
  assert.deepEqual(await run("get", { id: CLB }, tech), { found: false });
  assert.deepEqual(await run("get", { id: "CLB-1" }, tech), { found: false });
  const techHits = (await run("search", { q: "chlor" }, tech)).items.map((i) => i.id);
  assert.ok(!techHits.includes(CLB) && techHits.length > 0);
  const got = await run("get", { id: CLB }, sup);
  assert.equal(got.found, true);
  assert.equal(got.item.cite, CLB);
  assert.equal((await run("get", { id: "CLB-1" }, sup)).item.id, CLB, "a crosswalk canonical name resolves");
  const supHits = (await run("search", { q: "chlor" }, sup)).items;
  assert.ok(supHits.some((i) => i.id === CLB && i.cite === CLB));
  assert.deepEqual(await run("neighbors", { id: CLB }, tech), { found: false, items: [] });
  assert.deepEqual(await run("readings", { sensorId: "SEN-FIN-cl", from: sys.tel.start, to: sys.tel.end }, tech), { found: false });
});

test("cypher is manager only and linted", async () => {
  delete process.env.WWOS_KG_CYPHER;
  assert.ok(!createKgTools({ backend, ont: sys.ont, tel: sys.tel, crosswalk }).some((t) => t.name === "cypher"), "off by default");
  process.env.WWOS_KG_CYPHER = "1";
  const ts = createKgTools({ backend, ont: sys.ont, tel: sys.tel, crosswalk });
  delete process.env.WWOS_KG_CYPHER;
  assert.ok(!toolsFor(ts, sup).some((t) => t.name === "cypher"));
  assert.equal(toolsFor(ts, mgr).find((t) => t.name === "cypher").minClearance, "manager");
  assert.equal((await run("cypher", { query: "MATCH (n) RETURN n.wosId" }, sup, ts)).ok, false, "run refuses below manager too");
  const far = await run("cypher", { query: "MATCH (p)-[:feeds*]->(f:Filter) RETURN f" }, mgr, ts);
  assert.equal(far.ok, false);
  assert.match(far.errors.join("\n"), /move the label to WHERE x:Label/);
  const del = await run("cypher", { query: "MATCH (n) DETACH DELETE n" }, mgr, ts);
  assert.equal(del.ok, false);
  assert.match(del.errors.join("\n"), /DELETE.*read-only/);
  assert.deepEqual(lintCypher("MATCH (r)<-[:feeds*]-(u) WHERE u:Filter RETURN u.wosId"), { ok: true, errors: [] });
  assert.equal(lintCypher("MATCH (n) WHERE n.Label = 'CREATE SET' RETURN n.wosId").ok, true, "keywords inside a string literal pass");
  assert.match(lintCypher("MATCH (n:Pump {Label: 'P-1'}) RETURN n").errors.join(), /use WHERE/);
  for (const w of ["CREATE (n)", "MERGE (n)", "MATCH (n) SET n.x = 1", "MATCH (n) REMOVE n.x", "DROP INDEX i", "CALL db.labels()", "LOAD CSV FROM 'f' AS r RETURN r"]) assert.equal(lintCypher(w).ok, false, w);
  // a quote or backtick inside a comment must not open a "literal" that swallows real clauses
  for (const w of ["MATCH (n) // it's\nDETACH DELETE n RETURN 'x'", "MATCH (n) /* ` */ DETACH DELETE n /* ` */ RETURN 1", "MATCH (n) /* \" */ SET n.y = 1 // \"", "MATCH (n) // x\rDETACH DELETE n"]) assert.equal(lintCypher(w).ok, false, JSON.stringify(w));
  assert.equal(lintCypher("MATCH (n) WHERE n.Label = 'a // b' RETURN n.wosId // CREATE is only a comment").ok, true, "// inside a string literal is not a comment");
});

test("retired and invented ids", async () => {
  const f12 = await run("get", { id: "F12" }, mgr);
  assert.equal(f12.found, false);
  assert.equal(f12.retired, true);
  assert.ok(f12.ids.includes("POS-F12"));
  assert.deepEqual(await run("get", { id: "PMP-999" }, mgr), { found: false });
});

test("upstream and downstream of F07 (and of 20UBA02, past the Z06 dose) match the existing route", async () => {
  const byId = (xs) => xs.map(({ id, share, recycle }) => ({ id, share, recycle: !!recycle })).sort((a, b) => a.id.localeCompare(b.id));
  for (const [routeId, toolId] of [["POS-F07", "F07"], ["PM-RB-A:STR-20UBA02", "PM-RB-A:STR-20UBA02"]]) for (const v of [tech, mgr]) for (const dir of ["upstream", "downstream"]) {
    const route = await (await fetch(`${base}/api/plant/graph/${dir}/${encodeURIComponent(routeId)}`, { headers: { "x-acting-user": v.id } })).json();
    const tool = await run(dir, { id: toolId }, v);
    assert.deepEqual(byId(tool.items), byId(route.items), `${dir} of ${toolId} as ${v.clearance}`);
    assert.ok(tool.items.every((i) => i.cite === i.id));
  }
  const up = async (v) => (await run("upstream", { id: "PM-RB-A:STR-20UBA02" }, v)).items.map((i) => i.id);
  assert.ok(!(await up(tech)).includes(CLB) && (await up(mgr)).includes(CLB), "the technician's walk never reaches the chlorine house");
  const down = await run("downstream", { id: "POS-F07" }, mgr);
  assert.ok(down.items.some((i) => i.window && i.window.meanH > 0), "travel windows on reachable items");
});

test("the bulk line leads to the pumps that feed it, in two hops (eval P1)", async () => {
  const fed = (await run("neighbors", { id: "BLK-RB" }, tech)).items.map((i) => i.id);
  assert.ok(fed.includes("PU-pumping"), `bulk line neighbours: ${fed}`);
  const pumps = (await run("neighbors", { id: "PU-pumping" }, tech)).items.map((i) => i.id);
  for (const p of ["POS-HLP-A", "POS-HLP-B", "POS-HLP-C", "POS-HLP-D", "POS-HLP-E"]) assert.ok(pumps.includes(p), p);
});

test("documents cite chunks; read returns one passage; chunkless documents fall back to procedure steps", async () => {
  const hits = (await run("documents", { q: "Filtration" }, tech)).items;
  const c05 = hits.find((i) => i.id === "DOC-DESIGN-BASIS#c05");
  assert.equal(c05.cite, "DOC-DESIGN-BASIS#c05");
  assert.equal(hits[0].id, "DOC-DESIGN-BASIS#c05", "a heading match ranks first");
  assert.ok((await run("documents", { aboutId: "F07" }, tech)).items.some((i) => i.id === "DOC-DESIGN-BASIS#c05"));
  // every word must appear, not the exact phrase: eval P3 asked "works rated capacity" and missed "the works is rated at 90 ML/d"
  for (const q of ["works rated capacity", "rated capacity CL-4?", "Clarifier CL-4 out of service rating"]) {
    assert.ok((await run("documents", { q }, tech)).items.some((i) => i.id === "DOC-DESIGN-BASIS#c01"), q);
  }
  assert.equal((await run("documents", { q: "rated capacity chlorine" }, tech)).items.some((i) => i.id === "DOC-DESIGN-BASIS#c01"), false, "a word the passage lacks still excludes it");
  const passage = await run("read", { chunkId: "DOC-DESIGN-BASIS#c05" }, tech);
  assert.match(passage.text, /Eight rapid gravity filters/);
  assert.equal(passage.cite, "DOC-DESIGN-BASIS#c05");
  const steps = (await run("documents", { aboutId: "DOC-SOP-BLOWER" }, tech)).items;
  assert.ok(steps.length > 0 && steps.every((s) => /^PRC-BLOWER-v3#PRC-BLOWER-v3-S\d+$/.test(s.cite)));
  assert.match((await run("read", { chunkId: steps[0].cite }, tech)).text, /\w/);
});

test("readings: summary and raw over the telemetry window, cited by sensor and window", async () => {
  const from = sys.tel.start, to = new Date(Date.parse(from) + 3600e3).toISOString();
  const sum = await run("readings", { sensorId: "AIT-157", from, to }, tech);
  const series = sys.tel.series("SEN-F07-turb", from, to);
  assert.equal(sum.n, series.length);
  assert.equal(sum.first, series[0].v);
  assert.equal(sum.last, series.at(-1).v);
  assert.equal(sum.cite, `SEN-F07-turb@${from}..${to}`);
  for (const k of ["min", "max", "mean", "slopePerH"]) assert.ok(Number.isFinite(sum[k]), k);
  assert.ok("firstAboveAlarmAt" in sum);
  const raw = await run("readings", { sensorId: "SEN-F07-turb", from, to, agg: "raw" }, tech);
  assert.equal(raw.points.length, series.length);
  assert.deepEqual(raw.points.map((p) => p.v), series.map((p) => p.v), "a dense series is its own minute grid");
});

test("readings never run past the plant clock", async () => {
  const now = sys.tel.now();
  assert.ok(now < sys.tel.end, "the clock is inside the telemetry window");
  const r = await run("readings", { sensorId: "SEN-F07-turb", from: new Date(Date.parse(now) - 3600e3).toISOString(), to: sys.tel.end, agg: "raw" }, tech);
  assert.ok(r.cite.endsWith(`..${now}`));
  assert.equal(r.points.at(-1).t, new Date(Date.parse(now)).toISOString());
  assert.equal(r.points.length, 61);
  const future = await run("readings", { sensorId: "SEN-F07-turb", from: sys.tel.end, to: sys.tel.end }, tech);
  assert.deepEqual(future.points, []);
  assert.match(future.note, /plant clock/);
});

test("readings: from is clamped to the telemetry window, bad dates are a note, an over-long window is refused", async () => {
  const now = sys.tel.now(), t0 = Date.now();
  const ancient = await run("readings", { sensorId: "SEN-F07-turb", from: "0001-01-01T00:00:00Z", to: now }, tech);
  assert.ok(Date.now() - t0 < 5000, "the minute grid never outruns the telemetry window");
  assert.equal(ancient.cite, `SEN-F07-turb@${sys.tel.start}..${now}`);
  assert.equal(ancient.n, (Date.parse(now) - Date.parse(sys.tel.start)) / 60e3 + 1);
  for (const input of [{ to: "garbage" }, { from: "garbage" }, { from: "garbage", to: "rubbish" }]) {
    const r = await run("readings", { sensorId: "SEN-F07-turb", ...input }, tech);
    assert.deepEqual(r.points, [], JSON.stringify(input));
    assert.match(r.note, /^empty window: from and to must be ISO times/);
  }
  // a clock past the telemetry window (a misconfigured tel) would allow a longer window; it is refused, not looped
  const late = createKgTools({ backend, ont: sys.ont, tel: { start: sys.tel.start, end: sys.tel.end, now: () => "2030-01-01T00:00:00.000Z" }, crosswalk });
  const long = await run("readings", { sensorId: "SEN-F07-turb", from: sys.tel.start, to: "2030-01-01T00:00:00.000Z" }, tech, late);
  assert.deepEqual(long.points, []);
  assert.match(long.note, /longer than the telemetry window/);
});

test("raw readings are capped at 500 evenly spaced points", async () => {
  const now = sys.tel.now(), r = await run("readings", { sensorId: "SEN-F07-turb", from: sys.tel.start, to: now, agg: "raw" }, tech);
  const minutes = (Date.parse(now) - Date.parse(sys.tel.start)) / 60e3 + 1;
  assert.deepEqual([r.points.length, r.truncated, r.count], [500, true, minutes]);
  assert.equal(r.points[0].t, new Date(sys.tel.start).toISOString());
  assert.equal(r.points.at(-1).t, new Date(now).toISOString());
});

test("locate: own geometry, the position's, or the sensor anchor; [] when none", async () => {
  const f07 = (await run("locate", { id: "F07" }, tech)).items.map((i) => i.id);
  assert.ok(f07.includes("GEO-F07_Sand"));
  assert.deepEqual((await run("locate", { id: "PM-RB-A:STR-15HFA07" }, tech)).items.map((i) => i.id), f07, "a structure reaches its position's meshes");
  assert.deepEqual((await run("locate", { id: "SEN-F07-turb" }, tech)).items.map((i) => i.cite), ["GEO-F07_Sand"]);
  assert.deepEqual((await run("locate", { id: CLB }, tech)).items, []);
  assert.deepEqual((await run("locate", { id: "PMP-999" }, tech)).items, []);
});

test("events read alerts, work orders and samples only", async () => {
  const all = (await run("events", { kinds: ["Alert", "WorkOrder", "Sample", "Person"] }, mgr)).items;
  assert.ok(all.length > 0 && all.every((e) => ["Alert", "WorkOrder", "Sample"].includes(e.type) && e.cite === e.id));
  assert.deepEqual(await run("events", { scope: "Z06" }, tech), { found: false, items: [] });
  const z11 = (await run("events", { scope: "Z11", kinds: ["Sample"], from: "2026-10-01T00:00:00Z", to: "2026-10-02T00:00:00Z" }, tech)).items;
  assert.ok(z11.length > 0 && z11.every((s) => s.zoneId === "Z11" && s.at < "2026-10-02"));
});

test("people never touches the backend", async () => {
  const calls = [];
  const spy = new Proxy(backend, { get: (t, k) => (...a) => (calls.push(k), t[k](...a)) });
  const ts = createKgTools({ backend: spy, ont: sys.ont, tel: sys.tel, crosswalk });
  const r = await run("people", { zoneId: "Z11" }, tech, ts);
  assert.ok(r.presence.length > 0 && r.presence.every((p) => p.zoneId === "Z11" && p.cite === p.id));
  const named = await run("people", { q: sys.ont.get(tech.id).name }, tech, ts);
  assert.deepEqual(Object.keys(named.people[0]).sort(), ["cite", "id", "name", "role"]);
  assert.deepEqual(calls, []);
});

test("agents never import REST", () => {
  const files = ["../src/kg/", "../packages/core/kg/", "../packages/packs/water/kg/"].flatMap((d) => {
    const dir = new URL(d, import.meta.url);
    return readdirSync(dir).filter((f) => f.endsWith(".mjs")).map((f) => new URL(f, dir));
  });
  const mcp = new URL("../packages/core/mcp-server.mjs", import.meta.url);
  if (existsSync(mcp)) files.push(mcp);
  assert.ok(files.length >= 4);
  for (const f of files) {
    const imports = readFileSync(f, "utf8").split("\n").filter((l) => /^\s*(import|export)\b|import\s*\(/.test(l));
    assert.ok(!imports.some((l) => /timebase\/rest\.mjs/.test(l)), `${f.pathname} imports the REST client`);
  }
});

// a chat, message or job is a KG record for whoever's own view holds it (G1a, test/phase-g.test.mjs); the rest never leave
const PEOPLE_TYPES = ["Person", "Competency", "Presence", "Participant", "Feedback", "Notification"];

test("people data and hidden ids never leave get, search or neighbors", async () => {
  // EXE-H04 is another technician's job, CHN-P-001 and MSG-H01 chats this one is not in
  for (const id of ["P-001", "CMP-001", "PRS-001", "PAR-001", "CHN-P-001", "MSG-H01", "EXE-H04", "FBK-H01", "GEO-CLB-1"]) assert.deepEqual(await run("get", { id }, tech), { found: false }, id);
  assert.deepEqual(await run("neighbors", { id: "P-001" }, tech), { found: false, items: [] });
  assert.ok(!(await run("search", { q: "CLB" }, tech)).items.some((i) => i.id === "GEO-CLB-1"));
  const spt = (await run("get", { id: "PM-RB-A:SPT-SP-16CQ01" }, tech)).item;
  assert.ok(spt && !("sensorId" in spt), "the Z06 sensor id is dropped from a visible sample point");
  const trk = (await run("get", { id: "TRK-CL2" }, tech)).item;
  assert.ok(trk && !("boundTo" in trk));
  assert.equal((await run("get", { id: "PM-RB-A:SPT-SP-16CQ01" }, mgr)).item.sensorId, "SEN-FIN-cl", "a manager keeps it");
});

test("clearance sweep: no technician tool output names a hidden object or a person", async () => {
  const view = sys.ont.view(tech), bad = new Set();
  const walk = (name, v) => {
    if (typeof v === "string") { const o = sys.ont.get(v); if (o && (!view.get(v) || PEOPLE_TYPES.includes(o.type))) bad.add(`${name}: ${v}`); }
    else if (v && typeof v === "object") for (const x of Object.values(v)) walk(name, x);
  };
  const ids = sys.ont.list().map((o) => o.id);
  const calls = [
    ...ids.flatMap((id) => [["get", { id }], ["neighbors", { id }], ["locate", { id }], ["documents", { aboutId: id }], ["events", { scope: id }]]),
    ...["CLB", "chlor", "GEO", "P-0", "Precious", "SEN-FIN", "TRK", "CMP", "MSG", "SPT"].map((q) => ["search", { q, limit: 100 }]),
    ...["F07", "PM-RB-A:STR-20UBA02", "POS-CL-1", "PM-RB-A:STR-10UPA01"].flatMap((id) => [["upstream", { id }], ["downstream", { id }]]),
    ["events", {}], ["documents", { q: "chlor" }], ["documents", {}], ["read", { chunkId: "DOC-DESIGN-BASIS#c06" }],
    ...["SEN-F07-turb", "SEN-FIN-cl", "SEN-RAW-turb"].map((sensorId) => ["readings", { sensorId, from: sys.tel.start, to: sys.tel.end, agg: "raw" }])
  ];
  for (const [name, input] of calls) walk(name, await run(name, input, tech));
  assert.deepEqual([...bad].slice(0, 25), []);
});

test("createKgTools reads WWOS_KG_CYPHER from the env it is given, not process.env", () => {
  const mk = (env) => createKgTools({ backend, ont: sys.ont, tel: sys.tel, crosswalk, env }).some((t) => t.name === "cypher");
  assert.equal(mk({ WWOS_KG_CYPHER: "1" }), true);
  assert.equal(mk({ WWOS_KG_CYPHER: "0" }), false);
});

test("kg tools: a person id inside free text (a Permit Guard alert title) is withheld; the rest of the title stays", async () => {
  const s = createSystem({ seed: 7 }), mgr2 = { id: "P-001", clearance: "manager" };
  s.runtime.run("Permit Guard", { actingUser: mgr2, chain: false });
  const ts = createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel, crosswalk });
  const titles = (await run("events", { scope: "Z06", kinds: ["Alert"] }, mgr2, ts)).items.map((i) => i.title);
  assert.ok(titles.includes("[withheld] in Disinfection without gas-safety:chlorine"), titles.join(" | "));
  assert.ok(!titles.some((t) => /\bP-\d+/.test(t)));
});

test("kg tools: project_status returns the four areas for PRJ-CL4 and found:false for an unknown id", async () => {
  const r = await run("project_status", { projectId: "PRJ-CL4" }, mgr);
  assert.equal(r.found, true);
  assert.equal(r.cite, "PRJ-CL4");
  assert.deepEqual(Object.keys(r.areas), ["people", "plant", "procedures", "compliance"]);
  const byTitle = await run("project_status", { projectId: "clarifier 4 SCRAPER drive refurbishment" }, mgr);
  assert.equal(byTitle.cite, "PRJ-CL4", "an exact title resolves, case-insensitively");
  assert.deepEqual(await run("project_status", { projectId: "PRJ-NOPE" }, mgr), { found: false });
  assert.ok(!toolsFor(tools, tech).every((t) => t.name !== "project_status"), "no minClearance");
});

test("kg tools: documents with aboutId PRJ-RES2 returns its progress-report chunks, newest report first", async () => {
  const ids = (await run("documents", { aboutId: "PRJ-RES2" }, mgr)).items.map((i) => i.id).filter((id) => id.startsWith("DOC-PR-PRJ-RES2-"));
  assert.equal(ids.length, 12);
  assert.deepEqual(ids, [...ids].sort((a, b) => b.slice(0, 25).localeCompare(a.slice(0, 25)) || a.localeCompare(b)));
  assert.ok(ids[0].startsWith("DOC-PR-PRJ-RES2-20261009"));
});

test("kg tools: a technician's project_status and documents for PRJ-PS2 hold the Z14 parts and nothing from Z15", async () => {
  const out = [await run("project_status", { projectId: "PRJ-PS2" }, tech), await run("documents", { aboutId: "PRJ-PS2" }, tech), await run("documents", { q: "MCC" }, tech)];
  const cites = JSON.stringify(out).match(/"(?:cite|id)":"([^"]+)"/g)?.map((m) => m.slice(m.indexOf(":") + 2, -1)) ?? [];
  for (const id of cites) assert.notEqual(sys.ont.view(sup).zoneOf(id), "Z15", id);
  assert.ok(out[0].header.lastReportAt, "the Z14 progress reports reach a technician's header");
  assert.ok(out[1].items.length > 0, "and their documents");
  assert.ok((await run("documents", { aboutId: "PRJ-PS2" }, sup)).items.length > 0, "a supervisor does see them");
});

test("kg tools: project_status output holds no person id at any depth", async () => {
  const projects = sys.ont.list("Project", (p) => p.state !== "closed");
  assert.ok(projects.length >= 7);
  for (const p of projects) assert.doesNotMatch(JSON.stringify(await run("project_status", { projectId: p.id }, mgr)), /\bP-\d+\b/, p.id);
});

test("neighbors carries each item's type and label, so the Bloom view draws a hop in one call", async () => {
  const zones = (await run("neighbors", { id: "SITE-RB", rel: "HAS_ZONE" }, tech)).items;
  const z1 = zones.find((z) => z.id === "Z01");
  assert.equal(z1.type, "Zone");
  assert.equal(z1.label, sys.ont.get("Z01").name ?? "Z01");
  assert.ok(!zones.some((z) => z.id === "Z06"), "a technician still never sees Z06");
});
