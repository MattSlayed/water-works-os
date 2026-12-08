// A graph tool an extension registers joins the KG tools, pruned and scrubbed like the built-in ones (platform design §6.2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools, toolsFor } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { loadExtensions } from "@novatek/core/host.mjs";
import { GRAPH_TOOLS } from "@novatek/core/registry.mjs";

test("a registered graph tool appears, obeys clearance and is scrubbed like the rest", async () => {
  const sys = createSystem({ seed: 7 });
  loadExtensions([{ id: "t", graphTools: [{ name: "t_echo", make: () => ({ name: "t_echo", minClearance: "engineer", inputSchema: { type: "object" }, run: async () => ({ who: "P-001" }) }) }] }]);
  const tools = createKgTools({ backend: createMemoryBackend({ ont: sys.ont, tel: sys.tel }), ont: sys.ont, tel: sys.tel });
  assert.ok(tools.some((t) => t.name === "t_echo"));
  assert.ok(!toolsFor(tools, { clearance: "operator" }).some((t) => t.name === "t_echo"));
  assert.notEqual((await tools.find((t) => t.name === "t_echo").run({}, { id: "P-010", clearance: "engineer" })).who, "P-001"); // a person id never reaches the caller
});
test("a registered graph tool named cypher is refused, so it never hides the manager-only one", () => {
  const sys = createSystem({ seed: 7 });
  loadExtensions([{ id: "t-cypher", graphTools: [{ name: "cypher", make: () => ({ name: "cypher", inputSchema: { type: "object" }, run: async () => ({}) }) }] }]);
  try {
    assert.throws(() => createKgTools({ backend: createMemoryBackend({ ont: sys.ont, tel: sys.tel }), ont: sys.ont, tel: sys.tel, env: { WWOS_KG_CYPHER: "1" } }), /graph tool cypher is a built-in tool name/);
  } finally { GRAPH_TOOLS.splice(GRAPH_TOOLS.findIndex((t) => t.name === "cypher"), 1); }
});
test("a registered graph tool named get_context is refused too", () => {
  const sys = createSystem({ seed: 7 });
  loadExtensions([{ id: "t-ctx", graphTools: [{ name: "get_context", make: () => ({ name: "get_context", inputSchema: { type: "object" }, run: async () => ({}) }) }] }]);
  try {
    assert.throws(() => createKgTools({ backend: createMemoryBackend({ ont: sys.ont, tel: sys.tel }), ont: sys.ont, tel: sys.tel }), /graph tool get_context is a built-in tool name/);
  } finally { GRAPH_TOOLS.splice(GRAPH_TOOLS.findIndex((t) => t.name === "get_context"), 1); }
});
