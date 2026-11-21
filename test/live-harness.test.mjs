// The live harness's own logic (scripts/live): the meter's price and cap, the MCP client against a real server, and the
// text graders on canned answers.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSystem } from "../src/system.mjs";
import { createServer } from "../src/server.mjs";
import { costOf, createMeteredClient } from "../scripts/live/meter.mjs";
import { mcp } from "../scripts/live/mcp.mjs";
import { namesLine, citesLine, routeOf, routeLine } from "../scripts/live/score.mjs";
import { B_SCENARIOS } from "../scripts/live/scenarios.mjs";
import { createMcpAuth } from "../src/mcp-auth.mjs";
import { createDevIdp } from "../scripts/dev-idp.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "live-"));

test("cost: Opus 5.5 rates, cache reads at 0.05x and writes at 1.25x", () => {
  assert.equal(costOf({ input_tokens: 1e6 }), 4);
  assert.equal(costOf({ output_tokens: 1e6 }), 20);
  assert.equal(costOf({ cache_read_input_tokens: 1e6 }), 0.2);
  assert.equal(costOf({ cache_creation_input_tokens: 1e6 }), 5);
  assert.equal(costOf({ input_tokens: 1000, output_tokens: 500 }), 0.014);
});

test("meter: records each call, then refuses with 402 at the round cap without calling the API", async () => {
  const spendFile = path.join(tmp(), "spend.json");
  let calls = 0;
  const inner = { beta: { messages: { create: async () => { calls++; return { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "asset_context", input: { asset: "HLP-B" } }], usage: { input_tokens: 100000, output_tokens: 10000 } }; } } } };
  const c = await createMeteredClient({ capRound: 0.5, capTotal: 5, spendFile, round: 3, inner });
  await c.beta.messages.create({ messages: [{ role: "user", content: [{ type: "tool_result", tool_use_id: "t0", content: "x" }] }] });
  const s = JSON.parse(fs.readFileSync(spendFile, "utf8"));
  assert.equal(s.rounds[3], 0.6);
  assert.equal(s.total, 0.6);
  assert.deepEqual(Object.keys(s.calls[0]).sort(), ["at", "cacheR", "cacheW", "in", "out", "round", "usd"]);
  const log = c.meter.take();
  assert.equal(log[0].toolUses[0].name, "asset_context");
  assert.equal(log[0].toolResults[0].id, "t0");
  await assert.rejects(c.beta.messages.create({ messages: [] }), (e) => e.status === 402);
  assert.equal(calls, 1, "the refused request never reached the API");
  assert.equal(c.meter.budgetStopped, true);
});

test("meter: the total cap holds across rounds", async () => {
  const spendFile = path.join(tmp(), "spend.json");
  fs.writeFileSync(spendFile, JSON.stringify({ total: 5, rounds: { 1: 1 }, calls: [] }));
  const c = await createMeteredClient({ spendFile, round: 2, inner: { beta: { messages: { create: async () => assert.fail("must not call") } } } });
  await assert.rejects(c.beta.messages.create({ messages: [] }), (e) => e.status === 402);
});

test("mcp.mjs: list and one call against an in-process server, logged", async () => {
  const srv = createServer(createSystem({ seed: 7 }));
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = String(srv.address().port), log = path.join(tmp(), "calls.jsonl");
  try {
    const list = await mcp(["--port", port, "--as", "P-028", "--log", log, "list"]);
    assert.equal(list.ok, true);
    assert.ok(JSON.parse(list.out).some((t) => t.name === "asset_context"));
    const call = await mcp(["--port", port, "--as", "P-028", "--log", log, "call", "search", '{"q":"HLP-B"}']);
    assert.equal(call.ok, true);
    assert.ok(JSON.parse(call.out).items.length > 0);
    const lines = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => [l.as, l.method, l.tool ?? null, l.ok]), [["P-028", "list", null, true], ["P-028", "call", "search", true]]);
    assert.deepEqual(lines[1].args, { q: "HLP-B" });
    assert.equal((await mcp(["--port", port, "--as", "P-999", "list"])).ok, false, "an unknown person is refused");
  } finally { srv.close(); }
});

test("mcp.mjs --token-file: an outside assistant, bearer only, audited as an mcp-client of its persona", async () => {
  const sys = createSystem({ seed: 7 }), idp = createDevIdp({ users: [] });
  await idp.start(0);
  const srv0 = createServer(sys); // only to find a free port the resource URL can name
  await new Promise((r) => srv0.listen(0, "127.0.0.1", r));
  const port = srv0.address().port;
  await new Promise((r) => srv0.close(r));
  const resource = `http://127.0.0.1:${port}/mcp`, srv = createServer(sys, { mcpAuth: createMcpAuth({ issuer: idp.issuer, resource }) });
  await new Promise((r) => srv.listen(port, "127.0.0.1", r));
  try {
    const bind = await fetch(`http://127.0.0.1:${port}/api/actions/bind_mcp_persona`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": "P-013" }, body: JSON.stringify({ params: { subject: "t@example.test" } }) });
    assert.equal(bind.status, 200);
    const t = Math.floor(Date.now() / 1000), file = path.join(tmp(), ".token");
    fs.writeFileSync(file, idp.sign({ iss: idp.issuer, aud: resource, sub: "dev|t@example.test", email: "t@example.test", scope: "wateros.read", client_id: "c1", iat: t, exp: t + 600 }));
    const r = await mcp(["--port", String(port), "--token-file", file, "call", "asset_context", '{"asset":"HLP-B"}']);
    assert.equal(r.ok, true);
    assert.deepEqual(JSON.parse(r.out.slice(r.out.indexOf("\n") + 1)).asFound, [], "a process controller's outside assistant gets no past jobs");
    assert.equal((await mcp(["--port", String(port), "--as", "P-013", "list"])).ok, false, "x-acting-user alone is refused in OAuth mode");
    assert.ok(sys.audit.all().some((e) => e.actorKind === "mcp-client" && e.actor === "P-013" && e.clientId === "c1" && e.ref === "asset_context"));
  } finally { srv.close(); idp.close(); }
});

test("grader: names, by full name or person id", () => {
  const people = [{ id: "P-028", name: "Sipho Ndlovu" }, { id: "P-034", name: "Anna van Wyk" }];
  assert.equal(namesLine("The millwright found soft foot [FND-001].", people).got, 10);
  assert.equal(namesLine("sipho ndlovu found soft foot.", people).got, 0);
  const id = namesLine("Done by P-034 on 18 July.", people);
  assert.equal(id.got, 0);
  assert.match(id.evidence, /P-034/);
});

test("grader: cites must exist, and every factual line carries one", () => {
  const exists = new Set(["SEN-F07-turb", "BRD-1"]);
  assert.equal(citesLine("F07 reads 0.34 NTU, inside its 0.5 NTU band [SEN-F07-turb].\nThe board agreed to watch it [BRD-1#c2].", exists).got, 20);
  const bad = citesLine("F07 reads 0.34 NTU, inside its 0.5 NTU band [SEN-F07-turb].\nF03 reads 0.14 NTU [SEN-F99-turb].", exists);
  assert.equal(bad.got, 16);
  assert.match(bad.evidence, /SEN-F99-turb/);
  assert.equal(citesLine("F07 reads 0.34 NTU and F03 reads 0.14 NTU this morning.", exists).got, 0, "facts with no cite at all");
  assert.equal(citesLine("F07 reads 0.34 NTU [SEN-F07-turb].\nF03 reads 0.14 NTU, well inside the band.", exists).got, 18, "one uncited factual line");
});

test("route: read from the persona's AGENT.md", () => {
  assert.deepEqual(routeOf("# Safety\n\n## Tools, in this order\n1. `asset_context`: x\n2. `events`: y\n\n## Output\n1. `nope`"), ["asset_context", "events"]);
});

test("route: B-10 (past jobs on the operations persona) is judged against asset_context, not the route's first tool", () => {
  const route = ["readings", "events", "asset_context", "documents", "get"], first = B_SCENARIOS.find((s) => s.id === "B-10").first;
  assert.deepEqual(first, ["asset_context"]);
  const row = (tool) => ({ action: "mcp.tools/call", ref: tool }), run = (tools, f) => routeLine(tools.map((tool) => ({ tool })), route, tools.map(row), 20, f).got;
  assert.equal(run(["asset_context", "documents"], first), 20);
  assert.equal(run(["events", "get"], first), 0);
  assert.equal(run(["asset_context"]), 0, "without first, the route's first tool still decides");
  assert.equal(run(["readings"]), 20);
  assert.ok(B_SCENARIOS.filter((s) => s.first).every((s) => s.id === "B-10"), "no other Track B scenario overrides its route");
});
