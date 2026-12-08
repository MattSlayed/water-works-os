// WaterOS as an MCP server: the clearance-filtered KG tools over POST /mcp (JSON replies, hand-written JSON-RPC).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer, kgToolsFor } from "@novatek/server/server.mjs";

const CLB = "PM-RB-A:STR-16UHC01"; // the chlorine house, zone Z06 (supervisor and above)
let srv, base, sys;
before(async () => {
  sys = createSystem({ seed: 7 });
  srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

const personWith = (c) => sys.ont.list("Person", (p) => p.clearance === c)[0].id;
const rpc = async (msg, { as = personWith("technician"), raw } = {}) => {
  const res = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", ...(as ? { "x-acting-user": as } : {}) }, body: raw ?? JSON.stringify({ jsonrpc: "2.0", ...msg }) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
};
const call = async (name, args, opts) => {
  const r = await rpc({ id: 1, method: "tools/call", params: { name, arguments: args } }, opts);
  return { ...r, result: r.json?.result, data: r.json?.result && JSON.parse(r.json.result.content[0].text) };
};

test("initialize then list: a technician gets 16 tools (15 KG tools and get_context) and no cypher", async () => {
  const init = await rpc({ id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
  assert.equal(init.status, 200);
  assert.ok(init.headers.get("mcp-session-id"));
  assert.equal(init.json.id, 1);
  assert.deepEqual(init.json.result.capabilities, { tools: {}, resources: {} });
  assert.ok(init.json.result.protocolVersion && init.json.result.serverInfo.name);
  const note = await rpc({ method: "notifications/initialized" });
  assert.equal(note.status, 202);
  assert.equal(note.json, null);
  const list = await rpc({ id: 2, method: "tools/list" });
  const names = list.json.result.tools.map((t) => t.name);
  assert.equal(names.length, 16);
  assert.ok(names.includes("get_context"), "the context pack tool sits beside the KG tools");
  assert.ok(!names.includes("cypher"));
  for (const t of list.json.result.tools) assert.ok(t.description && t.inputSchema.type === "object");
});

test("call search returns cited items", async () => {
  const { result, data } = await call("search", { q: "HLP-B" });
  assert.notEqual(result.isError, true);
  assert.equal(result.content[0].type, "text");
  assert.ok(data.items.length > 0);
  for (const i of data.items) assert.ok(i.cite);
});

test("no or unknown viewer is 401", async () => {
  assert.equal((await rpc({ id: 1, method: "tools/list" }, { as: null })).status, 401);
  assert.equal((await rpc({ id: 1, method: "tools/list" }, { as: "P-999" })).status, 401);
});

test("clearance holds over MCP", async () => {
  assert.deepEqual((await call("get", { id: CLB })).data, { plantTime: sys.tel.now(), found: false }); // every MCP result says the plant time (fix wave 1, T3)
  assert.equal((await call("get", { id: CLB }, { as: personWith("supervisor") })).data.found, true);
});

test("protocol errors: unknown method, malformed JSON, unknown or hidden tool, bad arguments", async () => {
  assert.equal((await rpc({ id: 1, method: "nope/nothing" })).json.error.code, -32601);
  assert.equal((await rpc(null, { raw: "{not json" })).json.error.code, -32700);
  assert.equal((await rpc(null, { raw: "[]" })).json.error.code, -32600);
  const unknown = await rpc({ id: 1, method: "tools/call", params: { name: "no_such_tool", arguments: {} } });
  assert.equal(unknown.json.error.code, -32602);
  // a tool the viewer cannot see (cypher is manager-only and off by default) answers exactly like an unknown one
  const hidden = await rpc({ id: 1, method: "tools/call", params: { name: "cypher", arguments: { query: "MATCH (n) RETURN n" } } });
  assert.deepEqual(hidden.json.error, { ...unknown.json.error, message: unknown.json.error.message.replace("no_such_tool", "cypher") });
  assert.equal((await rpc({ id: 1, method: "tools/call", params: { arguments: {} } })).json.error.code, -32602);
});

test("a throwing tool comes back as isError with a short message, no stack", async () => {
  const boom = { name: "boom", description: "d", inputSchema: { type: "object" }, run: async () => { throw new Error("secret detail at C:\\x\y.mjs:1"); } };
  const s2 = createServer(sys, { kgTools: [boom] });
  await new Promise((r) => s2.listen(0, r));
  try {
    const res = await fetch(`http://127.0.0.1:${s2.address().port}/mcp`, { method: "POST", headers: { "x-acting-user": personWith("technician") }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "boom" } }) });
    const { result } = await res.json();
    assert.equal(result.isError, true);
    assert.equal(result.content[0].text, "boom failed");
  } finally { s2.close(); }
});

test("a body over 1 MB is 413", async () => {
  const r = await rpc(null, { raw: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", pad: "x".repeat(1.1e6) }) });
  assert.equal(r.status, 413);
});

test("GET and DELETE /mcp are 405", async () => {
  const res = await fetch(`${base}/mcp`, { headers: { "x-acting-user": personWith("technician") } });
  assert.equal(res.status, 405);
  assert.equal((await fetch(`${base}/mcp`, { method: "DELETE", headers: { "x-acting-user": personWith("technician"), "mcp-session-id": "x" } })).status, 405);
});

// ---------- Phase H1: both protocol shapes. Legacy opens with initialize; 2026-07-28 carries its version on every request ----------
const MODERN = "2026-07-28";
const modern = async (method, params = {}, { headers = {}, metaVersion = MODERN, as = personWith("technician"), id = 1 } = {}) => {
  const name = params.name ?? params.uri;
  const res = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-acting-user": as, "mcp-protocol-version": MODERN, "mcp-method": method, ...(name ? { "mcp-name": name } : {}), ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params: { ...params, _meta: { ...(metaVersion ? { "io.modelcontextprotocol/protocolVersion": metaVersion } : {}), "io.modelcontextprotocol/clientInfo": { name: "t", version: "0" }, "io.modelcontextprotocol/clientCapabilities": {} } } }) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
};

test("legacy initialize: a supported version is echoed, an unknown one gets the newest legacy version", async () => {
  for (const v of ["2025-03-26", "2025-06-18", "2025-11-25"]) assert.equal((await rpc({ id: 1, method: "initialize", params: { protocolVersion: v } })).json.result.protocolVersion, v);
  assert.equal((await rpc({ id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } })).json.result.protocolVersion, "2025-11-25");
  // after initialize a 2025-06-18 client sends its version as a header
  const res = await fetch(`${base}/mcp`, { method: "POST", headers: { "x-acting-user": personWith("technician"), "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).result.resultType, undefined, "legacy results carry no resultType");
});

test("2026-07-28: server/discover, results marked complete with ttl and cache scope, no session", async () => {
  const d = await modern("server/discover");
  assert.equal(d.status, 200);
  assert.equal(d.headers.get("mcp-session-id"), null);
  assert.equal(d.headers.get("content-type"), "application/json");
  const r = d.json.result;
  assert.equal(r.resultType, "complete");
  assert.ok(r.supportedVersions.includes(MODERN) && r.supportedVersions.includes("2025-11-25"));
  assert.deepEqual(r.capabilities, { tools: {}, resources: {} });
  assert.equal(r._meta["io.modelcontextprotocol/serverInfo"].name, "wateros");
  const list = (await modern("tools/list")).json.result;
  assert.equal(list.resultType, "complete");
  assert.equal(list.tools.length, 16);
  assert.ok(list.ttlMs > 0);
  assert.equal(list.cacheScope, "private");
  const c = await modern("tools/call", { name: "search", arguments: { q: "HLP-B" } });
  assert.equal(c.json.result.resultType, "complete");
  assert.ok(JSON.parse(c.json.result.content[0].text).items.length > 0, "a local viewer's text is plain JSON, as before");
  // a base64-sentinel Mcp-Name is decoded before it is compared
  const enc = await modern("tools/call", { name: "search", arguments: { q: "HLP-B" } }, { headers: { "mcp-name": `=?base64?${Buffer.from("search").toString("base64")}?=` } });
  assert.equal(enc.status, 200);
});

test("2026-07-28: header checks are 400 HeaderMismatch, an unsupported version is 400 with the list, an unknown method is 404", async () => {
  const code = (r) => [r.status, r.json.error.code];
  assert.deepEqual(code(await modern("tools/list", {}, { headers: { "mcp-method": "tools/call" } })), [400, -32020], "Mcp-Method differs");
  assert.deepEqual(code(await modern("tools/list", {}, { headers: { "mcp-method": "Tools/List" } })), [400, -32020], "values are case-sensitive");
  assert.deepEqual(code(await modern("tools/call", { name: "search", arguments: { q: "x" } }, { headers: { "mcp-name": "get" } })), [400, -32020], "Mcp-Name differs");
  assert.deepEqual(code(await modern("tools/call", { name: "search", arguments: { q: "x" } }, { headers: { "mcp-name": "" } })), [400, -32020], "Mcp-Name missing");
  assert.deepEqual(code(await modern("tools/list", {}, { headers: { "mcp-protocol-version": "2025-11-25" } })), [400, -32020], "header and _meta differ");
  const noHeader = await fetch(`${base}/mcp`, { method: "POST", headers: { "x-acting-user": personWith("technician"), "mcp-method": "tools/list" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": MODERN } } }) });
  assert.deepEqual([noHeader.status, (await noHeader.json()).error.code], [400, -32020], "MCP-Protocol-Version missing");
  const old = await modern("tools/list", {}, { headers: { "mcp-protocol-version": "1900-01-01" }, metaVersion: "1900-01-01" });
  assert.deepEqual(code(old), [400, -32022]);
  assert.equal(old.json.error.data.requested, "1900-01-01");
  assert.ok(old.json.error.data.supported.includes(MODERN));
  assert.deepEqual(code(await modern("nope/nothing")), [404, -32601]);
  assert.deepEqual(code(await modern("initialize")), [404, -32601], "no initialize in 2026-07-28");
  assert.deepEqual(code(await modern("ping")), [404, -32601], "ping is gone in 2026-07-28");
  assert.equal((await rpc({ id: 1, method: "ping" })).status, 200, "and kept for legacy clients");
});

test("resources: the released context pack by default; a provider hook lists and reads with the viewer", async () => {
  assert.ok((await modern("resources/list")).json.result.resources.some((r) => r.uri === "wateros://context/CLAUDE.md"));
  const nf = await modern("resources/read", { uri: "wateros://x" });
  assert.equal(nf.json.error.code, -32602, "2026-07-28: not found is invalid params");
  assert.equal((await rpc({ id: 1, method: "resources/read", params: { uri: "wateros://x" } })).json.error.code, -32002, "and -32002 for a 2025 client");
  const seen = [];
  const resources = {
    list: (v) => { seen.push(["list", v.id]); return [{ uri: "wateros://packs/safety", name: "safety", mimeType: "text/markdown" }]; },
    read: (uri, v) => { seen.push(["read", uri, v.id]); return uri === "wateros://packs/safety" ? { contents: [{ uri, mimeType: "text/markdown", text: "# Safety" }] } : null; }
  };
  const s2 = createServer(sys, { mcpResources: resources });
  await new Promise((r) => s2.listen(0, r));
  try {
    const at = `http://127.0.0.1:${s2.address().port}/mcp`, who = personWith("technician");
    const post = (method, params) => fetch(at, { method: "POST", headers: { "x-acting-user": who }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());
    assert.equal((await post("resources/list")).result.resources[0].uri, "wateros://packs/safety");
    assert.equal((await post("resources/read", { uri: "wateros://packs/safety" })).result.contents[0].text, "# Safety");
    assert.equal((await post("resources/read", {})).error.code, -32602);
    assert.deepEqual(seen, [["list", who], ["read", "wateros://packs/safety", who]]);
  } finally { s2.close(); }
});

test("WWOS_KG_BACKEND=atlas that cannot connect logs one line without secrets and falls back to memory", async () => {
  const lines = [], orig = console.error;
  console.error = (...a) => lines.push(a.join(" "));
  let tools;
  try { tools = await kgToolsFor(sys, { WWOS_KG_BACKEND: "atlas", TIMEBASE_CLIENT_ID: "c", TIMEBASE_SECRET_FILE: "/nope/hunter2.secret" }); } finally { console.error = orig; }
  assert.equal(lines.length, 1);
  assert.ok(!/hunter2/.test(lines[0]));
  assert.equal((await tools.find((t) => t.name === "get").run({ id: CLB }, { id: personWith("supervisor"), clearance: "supervisor" })).found, true);
});

test("WWOS_KG_BACKEND=hybrid that cannot connect names itself, leaks no secret, and only falls back when allowed", async () => {
  const env = { WWOS_KG_BACKEND: "hybrid", TIMEBASE_CLIENT_ID: "c", TIMEBASE_SECRET_FILE: "/nope/hunter2.secret" };
  const lines = [], orig = console.error;
  console.error = (...a) => lines.push(a.join(" "));
  let tools;
  try { tools = await kgToolsFor(sys, env); } finally { console.error = orig; }
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^KG backend hybrid unavailable, using memory/);
  assert.ok(!/hunter2/.test(lines[0]));
  assert.ok(tools.some((t) => t.name === "readings"));
  await assert.rejects(kgToolsFor(sys, env, { fallback: false }), /KG backend hybrid unavailable/);
});

test("/mcp refuses a foreign Origin (DNS rebinding), allows its own and none, and ignores ?as=", async () => {
  const port = new URL(base).port, who = personWith("manager");
  const post = (headers, qs = "") => fetch(`${base}/mcp${qs}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
  assert.equal((await post({ origin: "http://evil.example", "x-acting-user": who })).status, 403);
  assert.equal((await post({ origin: `http://evil.example:${port}`, "x-acting-user": who })).status, 403);
  assert.equal((await post({ origin: `http://localhost:${port}`, "x-acting-user": who })).status, 200);
  assert.equal((await post({ origin: `http://127.0.0.1:${port}`, "x-acting-user": who })).status, 200);
  assert.equal((await post({ origin: `https://127.0.0.1:${port}`, "x-acting-user": who })).status, 403, "the https same-host origin is for IAP mode only");
  assert.equal((await post({ "x-acting-user": who })).status, 200, "no Origin: a CLI client");
  assert.equal((await post({}, `?as=${who}`)).status, 401, "?as= is not a credential on /mcp");
});

test("local header mode answers on a loopback connection only", async (t) => {
  const ip = Object.values((await import("node:os")).networkInterfaces()).flat().find((i) => i.family === "IPv4" && !i.internal)?.address;
  if (!ip) return t.skip("no non-loopback interface on this machine");
  const s2 = createServer(sys);
  await new Promise((r) => s2.listen(0, "0.0.0.0", r));
  try {
    const post = (host) => fetch(`http://${host}:${s2.address().port}/mcp`, { method: "POST", headers: { "x-acting-user": personWith("manager") }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    assert.equal((await post("127.0.0.1")).status, 200);
    assert.equal((await post(ip)).status, 403, "a header persona from the network is refused");
  } finally { s2.close(); }
});
