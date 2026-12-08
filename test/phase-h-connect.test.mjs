// Phase H integration: the H2 context packs served over H1's /mcp (resources and get_context) in local mode and to an
// outside assistant (OAuth, dev identity provider in process), in both protocol eras; and the panel's MCP status.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { createMcpAuth } from "@novatek/core/mcp-auth.mjs";
import { createDevIdp } from "../scripts/dev-idp.mjs";
import { NOTICE } from "@novatek/core/mcp-server.mjs";
import { mcpView, outsideHtml } from "../web/mcp-connect.js";

const MANAGER = "P-001", TECH = "P-028", MODERN = "2026-07-28", URI = "wateros://context/";
const EMAIL = "outside.manager@example.co.za", TECH_EMAIL = "outside.tech@example.co.za";
const nowS = () => Math.floor(Date.now() / 1000);
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });

let sys, idp, local, outside;
const listen = async (s, port = 0) => { await new Promise((r) => s.listen(port, "127.0.0.1", r)); return `http://127.0.0.1:${s.address().port}`; };
before(async () => {
  sys = createSystem({ seed: 7 });
  idp = createDevIdp({ users: [EMAIL, TECH_EMAIL] });
  await idp.start(0);
  local = { s: createServer(sys) };
  local.base = await listen(local.s);
  const port = await freePort(), resource = `http://127.0.0.1:${port}/mcp`;
  // as the real main block builds it: its own KG tools, no resources option (the packs are the default)
  outside = { resource, s: createServer(sys, { kgTools: createKgTools({ backend: createMemoryBackend(sys), ont: sys.ont, tel: sys.tel }), mcpAuth: createMcpAuth({ issuer: idp.issuer, resource, rate: 1e4 }) }) };
  outside.base = await listen(outside.s, port);
  for (const [as, subject] of [[MANAGER, EMAIL], [TECH, TECH_EMAIL]]) assert.equal((await act(outside.base, as, "bind_mcp_persona", { subject })).status, 200);
});
after(() => { local.s.close(); outside.s.close(); idp.close(); });

const act = async (base, as, action, params) => {
  const res = await fetch(`${base}/api/actions/${action}`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": as }, body: JSON.stringify({ params }) });
  return { status: res.status, json: await res.json() };
};
const route = async (base, as) => (await fetch(`${base}/api/context-pack`, { headers: { "x-acting-user": as } })).json();
const token = (email) => idp.sign({ iss: idp.issuer, aud: outside.resource, sub: `dev|${email}`, email, scope: "wateros.read", client_id: "c-pack", iat: nowS(), exp: nowS() + 600 });
// who: { as } (local header) or { email } (outside token); era: "modern" (headers mirror the body) or "legacy"
const rpc = async (base, who, era, method, params = {}, headers = {}) => {
  const auth = who.email ? { authorization: `Bearer ${token(who.email)}` } : { "x-acting-user": who.as };
  const name = params.name ?? params.uri;
  const h = era === "modern" ? { "mcp-protocol-version": MODERN, "mcp-method": method, ...(name ? { "mcp-name": name } : {}) } : { "mcp-protocol-version": "2025-11-25" };
  const p = era === "modern" ? { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientInfo": { name: "t", version: "0" }, "io.modelcontextprotocol/clientCapabilities": {} } } : params;
  const res = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...auth, ...h, ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: p }) });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};

const modes = () => [
  { mode: "local", base: local.base, who: (as) => ({ as }), mark: "" },
  { mode: "outside", base: outside.base, who: (as) => ({ email: as === MANAGER ? EMAIL : TECH_EMAIL }), mark: `${NOTICE}\n\n` }
];

test("resources/list, resources/read and get_context serve the route's files for the same viewer, in both eras and every mode", async () => {
  for (const { mode, base, who, mark } of modes()) for (const as of [MANAGER, TECH]) for (const era of ["legacy", "modern"]) {
    const at = `${mode} ${as} ${era}`, files = (await route(base, as)).files;
    if (era === "legacy") assert.equal((await rpc(base, who(as), era, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "0" } })).json.result.protocolVersion, "2025-11-25", at);
    const list = (await rpc(base, who(as), era, "resources/list")).json.result;
    assert.deepEqual(list.resources.map((r) => r.uri), Object.keys(files).map((p) => `${URI}${p}`), at);
    assert.equal(list.resultType, era === "modern" ? "complete" : undefined, at);
    for (const r of list.resources) {
      const out = await rpc(base, who(as), era, "resources/read", { uri: r.uri });
      assert.equal(out.status, 200, `${at} ${r.uri}`);
      const c = out.json.result.contents;
      assert.equal(c.length, 1);
      assert.deepEqual([c[0].uri, c[0].mimeType, c[0].text], [r.uri, "text/markdown", mark + files[r.name]], `${at} ${r.uri}`);
    }
    const tools = (await rpc(base, who(as), era, "tools/list")).json.result.tools;
    assert.ok(tools.some((t) => t.name === "get_context"), at);
    const got = (await rpc(base, who(as), era, "tools/call", { name: "get_context", arguments: {} })).json.result;
    assert.notEqual(got.isError, true, at);
    assert.ok(got.content[0].text.startsWith(mark ? `${NOTICE}\n` : "{"), at);
    assert.deepEqual(JSON.parse(mark ? got.content[0].text.slice(NOTICE.length + 1) : got.content[0].text).files, files, at);
  }
});

test("the outside marker stands as its own paragraph: the file's Markdown is untouched after it", async () => {
  const p = "personas/safety/AGENT.md", files = (await route(outside.base, MANAGER)).files;
  const text = (await rpc(outside.base, { email: EMAIL }, "modern", "resources/read", { uri: `${URI}${p}` })).json.result.contents[0].text;
  assert.ok(files[p].startsWith("A persona is a way of working"), "the file opens with a paragraph, which a single newline would run into the marker");
  assert.equal(text, `${NOTICE}\n\n${files[p]}`);
});

test("a technician's resources and get_context carry no Z06 or Z10 detail; a manager's do", async () => {
  for (const { base, who } of modes()) {
    const all = async (as) => {
      const list = (await rpc(base, who(as), "modern", "resources/list")).json.result.resources;
      const texts = await Promise.all(list.map(async (r) => (await rpc(base, who(as), "modern", "resources/read", { uri: r.uri })).json.result.contents[0].text));
      const tool = (await rpc(base, who(as), "legacy", "tools/call", { name: "get_context", arguments: { persona: "safety" } })).json.result.content[0].text;
      return texts.join("\n") + tool;
    };
    const t = await all(TECH), m = await all(MANAGER);
    for (const s of ["Z06", "Z10", "Disinfection", "gas-safety:chlorine"]) {
      assert.ok(!t.includes(s), `technician sees ${s}`);
      assert.ok(m.includes(s), `manager misses ${s}`);
    }
  }
});

test("not found: -32002 for a 2025 client, -32602 with the uri for a 2026-07-28 one; Mcp-Name must mirror the uri", async () => {
  for (const { base, who } of modes()) for (const uri of [`${URI}nope.md`, `${URI}../secret.md`, "wateros://other/x", "file:///etc/passwd"]) {
    const legacy = await rpc(base, who(TECH), "legacy", "resources/read", { uri });
    assert.deepEqual([legacy.status, legacy.json.error.code], [200, -32002], uri);
    const modern = await rpc(base, who(TECH), "modern", "resources/read", { uri });
    assert.deepEqual([modern.status, modern.json.error.code, modern.json.error.data?.uri], [200, -32602, uri], uri);
  }
  const mis = await rpc(local.base, { as: TECH }, "modern", "resources/read", { uri: `${URI}CLAUDE.md` }, { "mcp-name": `${URI}AGENTS.md` });
  assert.deepEqual([mis.status, mis.json.error.code], [400, -32020]);
  const ok = await rpc(local.base, { as: TECH }, "modern", "resources/read", { uri: `${URI}CLAUDE.md` }, { "mcp-name": `=?base64?${Buffer.from(`${URI}CLAUDE.md`).toString("base64")}?=` });
  assert.equal(ok.status, 200, "a base64-wrapped Mcp-Name decodes to the uri");
  // a get_context path that is not in the pack is a failed tool call, not a crash
  const bad = (await rpc(local.base, { as: TECH }, "legacy", "tools/call", { name: "get_context", arguments: { path: "nope.md" } })).json.result;
  assert.equal(bad.isError, true);
});

test("a draft is never served over /mcp; only the released pack", async () => {
  const s = createSystem({ seed: 7 }), eng = s.ont.list("Person", (p) => p.role === "reliability_engineer")[0];
  s.ont.upsert({ id: "Z05", type: "Zone", hazard: "chemical" });
  assert.equal(s.actions.invoke({ action: "propose_context_pack", params: { reason: "Z05 hazard" }, actor: { id: eng.id, kind: "person", clearance: eng.clearance, role: eng.role } }).status, "done");
  const srv = createServer(s), base = await listen(srv);
  try {
    const files = (await route(base, MANAGER)).files;
    assert.equal((await route(base, MANAGER)).version, 1);
    for (const era of ["legacy", "modern"]) {
      for (const r of (await rpc(base, { as: MANAGER }, era, "resources/list")).json.result.resources) {
        const text = (await rpc(base, { as: MANAGER }, era, "resources/read", { uri: r.uri })).json.result.contents[0].text;
        assert.equal(text, files[r.name]);
        assert.ok(!text.includes("DRAFT"), r.uri);
      }
      const tool = JSON.parse((await rpc(base, { as: MANAGER }, era, "tools/call", { name: "get_context", arguments: {} })).json.result.content[0].text);
      assert.deepEqual([tool.version, tool.files], [1, files]);
    }
    // nothing released: an empty list, and a read is not found
    for (const x of s.ont.list("ContextPack")) s.ont.upsert({ id: x.id, type: "ContextPack", state: "superseded" });
    assert.deepEqual((await rpc(base, { as: MANAGER }, "modern", "resources/list")).json.result.resources, []);
    assert.equal((await rpc(base, { as: MANAGER }, "legacy", "resources/read", { uri: `${URI}CLAUDE.md` })).json.error.code, -32002);
  } finally { srv.close(); }
});

test("an audit row for each resources/read and get_context call, as the persona", async () => {
  const n = sys.audit.all().length;
  await rpc(outside.base, { email: TECH_EMAIL }, "modern", "resources/read", { uri: `${URI}CLAUDE.md` });
  await rpc(outside.base, { email: TECH_EMAIL }, "modern", "tools/call", { name: "get_context", arguments: {} });
  assert.deepEqual(sys.audit.all().slice(n).map(({ actor, actorKind, clientId, action, ref }) => [actor, actorKind, clientId, action, ref]), [
    [TECH, "mcp-client", "c-pack", "mcp.resources/read", `${URI}CLAUDE.md`],
    [TECH, "mcp-client", "c-pack", "mcp.tools/call", "get_context"]
  ]);
});

test("the panel's MCP status: off without sign-in; with it, my own binding and (for a manager) the client policies, never an email", async () => {
  assert.deepEqual((await route(local.base, MANAGER)).mcp, { oauth: false });
  assert.equal((await act(outside.base, MANAGER, "set_mcp_client_policy", { clientId: "c-pack", privateRecords: true })).status, 200);
  const m = (await route(outside.base, MANAGER)).mcp, t = (await route(outside.base, TECH)).mcp;
  assert.equal(m.oauth, true);
  assert.equal(m.resource, outside.resource);
  assert.equal(m.signedIn, false);
  assert.deepEqual(m.bindings.map((b) => [b.personId, b.role, typeof b.at, /^MCB-/.test(b.id)]), [[MANAGER, "works_manager", "string", true]]);
  // the person a binding acts as, not a pack persona (live run 2026-11-21): no persona field on the panel's status
  assert.ok(m.bindings.every((b) => !("persona" in b)));
  assert.deepEqual(t.bindings.map((b) => b.personId), [TECH], "a technician sees only their own binding");
  assert.deepEqual(m.policies.map(({ clientId, privateRecords }) => [clientId, privateRecords]), [["c-pack", true]]);
  assert.equal(t.policies, null, "only a manager sees the client policies");
  const raw = JSON.stringify([m, t]);
  for (const s of [EMAIL, TECH_EMAIL, "subjectHash", "outside."]) assert.ok(!raw.includes(s), s);
  // revoking my binding takes it off the panel
  assert.equal((await act(outside.base, TECH, "revoke_mcp_binding", { bindingId: t.bindings[0].id })).status, 200);
  assert.deepEqual((await route(outside.base, TECH)).mcp.bindings, []);
  assert.equal((await act(outside.base, TECH, "bind_mcp_persona", { subject: TECH_EMAIL })).status, 200);
  // the main service behind IAP verifies no tokens itself (the carve-out does): WWOS_MCP_RESOURCE alone names it
  const s2 = createServer(sys, { mcpResource: "https://mcp.example/mcp" }), b2 = await listen(s2);
  try {
    const { bindings, ...rest } = (await route(b2, TECH)).mcp;
    assert.deepEqual(rest, { oauth: true, resource: "https://mcp.example/mcp", signedIn: false, policies: null });
    assert.deepEqual(bindings.map((b) => b.personId), [TECH]);
  } finally { s2.close(); }
});

test("the panel helpers: what to show for each status, everything escaped", () => {
  assert.equal(mcpView({ oauth: false }).configured, false);
  assert.match(outsideHtml({ oauth: false }), /Available when the MCP sign-in is configured\./);
  const local = { oauth: true, resource: "http://127.0.0.1:8830/mcp", signedIn: false, bindings: [], policies: null };
  const v = mcpView(local);
  assert.deepEqual([v.configured, v.needsSubject, v.bound, v.manager], [true, true, false, false]);
  const h = outsideHtml(local);
  assert.match(h, /id="mcpsubject"/, "locally the outside identity is typed in");
  assert.match(h, /Bind my persona/);
  assert.ok(!/Revoke/.test(h) && !/id="mcppolicies"/.test(h));
  assert.match(h, /http:\/\/127\.0\.0\.1:8830\/mcp/);
  const iap = { oauth: true, resource: "https://x/mcp", signedIn: true, bindings: [{ id: "MCB-1", personId: "P-040", role: "safety_officer", at: "2026-11-20T08:00:00Z" }], policies: [{ clientId: "<img src=x onerror=alert(1)>", privateRecords: true, at: "2026-11-20T09:00:00Z" }] };
  const hi = outsideHtml(iap);
  assert.ok(!/id="mcpsubject"/.test(hi), "behind IAP the signed-in email is bound, no input");
  assert.match(hi, /Bound/);
  assert.match(hi, /act as you, Safety officer \(P-040\)/, "the person's role label and id, not a pack persona");
  assert.match(hi, /2026-11-20/);
  assert.match(hi, /data-mcprevoke="MCB-1"/);
  assert.match(hi, /id="mcppolicies"/);
  assert.match(hi, /id="mcpclient"/, "a manager adds a client id");
  assert.ok(!hi.includes("<img"), "a client id is escaped");
  assert.match(hi, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(hi, /checked/);
  assert.match(hi, /claude mcp add --transport http wateros https:\/\/x\/mcp/, "a few lines of how to connect");
});
