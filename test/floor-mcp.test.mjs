// Floor story Task 11: patterns and rollups for outside assistants over /mcp (OAuth, as in phase-h-mcp), role-gated and
// never about people.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { createMcpAuth } from "@novatek/core/mcp-auth.mjs";
import { buildRollups } from "../src/rollup.mjs";
import { createDevIdp } from "../scripts/dev-idp.mjs";

const MODERN = "2026-07-28";
const MW = "P-028", PC = "P-012", SUP = "P-008"; // millwright (technician), process controller (operator), shift supervisor
const EMAILS = { [MW]: "floor.mw@example.co.za", [PC]: "floor.pc@example.co.za", [SUP]: "floor.sup@example.co.za" };
const ACCEPTED = "PAT-aaaaaaaaaaaa", PROPOSED = "PAT-bbbbbbbbbbbb";
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const nowS = () => Math.floor(Date.now() / 1000);

let sys, idp, srv, base, resource, hlpb, day;
before(async () => {
  sys = createSystem({ seed: 7 });
  hlpb = sys.ont.list("Asset", (a) => a.positionTag === "HLP-B")[0];
  const leak = sys.ont.get("P-030");
  sys.ont.upsert({ id: ACCEPTED, type: "Pattern", kind: "fault", subject: { assetFamily: hlpb.template }, key: `${hlpb.template}:3`, count: 3, since: "2026-10-07T06:00:00.000Z",
    cites: [hlpb.id], text: `Recurring at centrifugal pump step 3, first seen by ${leak.name} (P-030): 3 notes and issues on 2 assets`, status: "accepted", at: "2026-10-14T02:00:00.000Z" });
  sys.ont.upsert({ id: PROPOSED, type: "Pattern", kind: "question", subject: { assetId: hlpb.id }, key: hlpb.id, count: 4, since: "2026-10-07T06:00:00.000Z",
    cites: [hlpb.id], text: "HLP-B came up in 4 Site Agent answers", status: "proposed", at: "2026-10-14T02:00:00.000Z" });
  sys.ont.upsert({ id: "DRM-T-FLOOR", type: "DreamReport", at: "2026-10-14T02:00:00.000Z", items: [], written: [], merged: [], dropped: 0, minClearance: "technician" });
  sys.ont.upsert({ id: "KN-T-FLOOR", type: "KnowledgeNote", assetId: hlpb.id, text: "Gland weeps after a restart; re-torque the follower.", topic: "gland weep after restart", verified: true, status: "verified", source: "capture", at: "2026-10-13T08:00:00.000Z" });
  day = buildRollups(sys.ont, { at: sys.tel.now() })[0].slice(-10);
  // a rollup stored with a person in it (as one built before the unnamer would be): the tools still never hand the name out
  sys.ont.upsert({ id: "ROL-T-LEAK", type: "Rollup", place: { kind: "zone", id: "Z09" }, level: "operator", minClearance: "operator", at: "2026-10-14T07:00:00.000Z", title: "Z09 today",
    text: `HLP-B: seal check by ${leak.name} P-030`, items: [{ assetId: hlpb.id, topics: [`seal check by ${leak.name} P-030`], captures: 1, verified: 1, cases: 0, cites: ["KN-T-FLOOR"] }] });
  idp = createDevIdp({ users: Object.values(EMAILS) });
  await idp.start(0);
  const port = await freePort();
  resource = `http://127.0.0.1:${port}/mcp`;
  const kgTools = createKgTools({ backend: createMemoryBackend(sys), ont: sys.ont, tel: sys.tel });
  srv = createServer(sys, { kgTools, mcpAuth: createMcpAuth({ issuer: idp.issuer, resource }) });
  await new Promise((r) => srv.listen(port, "127.0.0.1", r));
  base = `http://127.0.0.1:${port}`;
  for (const [as, subject] of Object.entries(EMAILS)) {
    const res = await fetch(`${base}/api/actions/bind_mcp_persona`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": as }, body: JSON.stringify({ params: { subject } }) });
    assert.equal(res.status, 200, await res.text());
  }
});
after(() => { srv.close(); idp.close(); });

const token = (as) => idp.sign({ iss: idp.issuer, aud: resource, sub: `dev|${as}`, email: EMAILS[as], scope: "wateros.read", client_id: "floor-client", iat: nowS(), exp: nowS() + 600 });
const mcp = async (as, method, params = {}) => {
  const meta = { "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientInfo": { name: "t", version: "0" }, "io.modelcontextprotocol/clientCapabilities": {} };
  const res = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": MODERN, "mcp-method": method, ...(params.name ? { "mcp-name": params.name } : {}), authorization: `Bearer ${token(as)}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta } }) });
  return { status: res.status, json: await res.json() };
};
const call = async (as, name, args) => {
  const r = await mcp(as, "tools/call", { name, arguments: args });
  const text = r.json?.result?.content?.[0]?.text;
  return { ...r, text, data: text && JSON.parse(text.slice(text.indexOf("\n") + 1)) };
};

test("an outside millwright gets accepted and proposed patterns; an outside process controller gets accepted only", async () => {
  const ids = async (as, args = {}) => (await call(as, "patterns", args)).data.items.map((p) => p.id).sort();
  assert.deepEqual(await ids(MW), [ACCEPTED, PROPOSED]);
  assert.deepEqual(await ids(PC), [ACCEPTED]);
  assert.equal((await call(PC, "get", { id: PROPOSED })).data.found, false, "nor by get");
  assert.ok(!(await call(PC, "search", { q: PROPOSED })).text.includes(PROPOSED), "nor by search");
  // a dream report is job history: a millwright's assistant reads it, a process controller's does not
  assert.equal((await call(MW, "get", { id: "DRM-T-FLOOR" })).data.found, true);
  assert.equal((await call(PC, "get", { id: "DRM-T-FLOOR" })).data.found, false);
  // filters: by the asset (its own patterns and its family's), by family, by kind of subject
  assert.deepEqual(await ids(MW, { assetId: "HLP-B" }), [ACCEPTED, PROPOSED]);
  assert.deepEqual(await ids(MW, { family: hlpb.template }), [ACCEPTED]);
  assert.deepEqual(await ids(MW, { agent: "Process Watch" }), []);
  assert.deepEqual(await ids(MW, { since: "2099-01-01" }), []);
  const p = (await call(MW, "patterns", {})).data.items.find((x) => x.id === ACCEPTED);
  assert.equal(p.status, "accepted");
  assert.equal(p.cite, ACCEPTED);
  assert.equal(p.count, 3);
});

test("rollup returns the topics-only rollup at the caller's clearance", async () => {
  const pc = (await call(PC, "rollup", { level: "site", id: "SITE-RB" })).data;
  assert.equal(pc.found, true);
  assert.equal(pc.cite, `ROL-operator-SITE-RB-${day}`);
  assert.equal(pc.level, "operator");
  const sup = (await call(SUP, "rollup", { level: "site", id: "SITE-RB" })).data;
  assert.equal(sup.cite, `ROL-supervisor-SITE-RB-${day}`, "a supervisor's assistant reads the supervisor-level rollup");
  for (const i of pc.items) assert.deepEqual(Object.keys(i).sort(), ["assetId", "captures", "cases", "cites", "topics", "verified"]);
  const zone = (await call(PC, "rollup", { level: "zone", id: hlpb.zoneId })).data;
  assert.equal(zone.cite, `ROL-operator-${hlpb.zoneId}-${day}`);
  const asset = (await call(PC, "rollup", { level: "asset", id: "HLP-B" })).data;
  assert.equal(asset.found, true);
  assert.equal(asset.cite, `ROL-operator-SITE-RB-${day}`);
  assert.deepEqual(asset.items.map((i) => i.assetId), [hlpb.id]);
  assert.deepEqual(asset.items[0].topics, ["gland weep after restart"]);
  assert.deepEqual((await call(PC, "rollup", { level: "zone", id: "Z-NO-SUCH" })).data, { plantTime: sys.tel.now(), found: false });
});

test("no tool returns a person name or id inside a pattern or rollup", async () => {
  const people = sys.ont.list("Person");
  for (const as of [MW, PC]) {
    const out = [(await call(as, "patterns", {})).text, (await call(as, "get", { id: ACCEPTED })).text, (await call(as, "search", { q: "recurring centrifugal" })).text,
      (await call(as, "rollup", { level: "zone", id: "Z09" })).text, (await call(as, "rollup", { level: "site", id: "SITE-RB" })).text, (await call(as, "get", { id: "ROL-T-LEAK" })).text].join("\n");
    assert.match(out, /\[withheld\]/, "the stored name was there to withhold");
    assert.doesNotMatch(out, /\bP-\d{3}\b/, `${as}: a person id`);
    for (const p of people) assert.ok(!out.includes(p.name), `${as}: ${p.name}`);
  }
});

test("the served pack lists skills/patterns.md and the CLAUDE.md routes name patterns and rollup", async () => {
  const all = (await call(PC, "get_context", {})).data.files;
  assert.ok(Object.hasOwn(all, "skills/patterns.md"));
  const skill = all["skills/patterns.md"];
  for (const s of [/cite every fact/i, /never name or compare people/i, /other people's habits are not available/i, /your own records are yours/i]) assert.match(skill, s);
  assert.match(all["CLAUDE.md"], /- `patterns`: /);
  assert.match(all["CLAUDE.md"], /- `rollup`: /);
});

test("a question about another person's habits gets no person-level data", async () => {
  const list = (await mcp(PC, "tools/list")).json.result.tools;
  for (const name of ["patterns", "rollup"]) {
    const t = list.find((x) => x.name === name);
    assert.equal(t.inputSchema.additionalProperties, false, name);
    assert.ok(!Object.keys(t.inputSchema.properties).some((k) => /person|who|user|author/i.test(k)), `${name} takes no person`);
  }
  const r = await mcp(MW, "tools/call", { name: "patterns", arguments: { personId: "P-030" } });
  // a tool execution error the model can correct, not a protocol failure; -32602 stays for unknown tools
  assert.equal(r.json.error, undefined);
  assert.equal(r.json.result?.isError, true, "personId is refused, not ignored");
  assert.deepEqual(r.json.result.content, [{ type: "text", text: "patterns takes no personId" }], "no items or data come back");
  assert.doesNotMatch(JSON.stringify(r.json), /P-030/);
  const roll = (await mcp(MW, "tools/call", { name: "rollup", arguments: { level: "site", id: "SITE-RB", personId: "P-030" } })).json;
  assert.equal(roll.result?.isError, true);
  assert.deepEqual(roll.result.content, [{ type: "text", text: "rollup takes no personId" }]);
  assert.doesNotMatch(JSON.stringify(roll), /P-030/);
});
