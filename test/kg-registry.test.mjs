// A graph tool an extension registers joins the KG tools, pruned and scrubbed like the built-in ones (platform design §6.2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools, toolsFor } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { loadExtensions } from "@novatek/core/host.mjs";

test("a registered graph tool appears, obeys clearance and is scrubbed like the rest", async () => {
  const sys = createSystem({ seed: 7 });
  loadExtensions([{ id: "t", graphTools: [{ name: "t_echo", make: () => ({ name: "t_echo", minClearance: "engineer", inputSchema: { type: "object" }, run: async () => ({ who: "P-001" }) }) }] }]);
  const tools = createKgTools({ backend: createMemoryBackend({ ont: sys.ont, tel: sys.tel }), ont: sys.ont, tel: sys.tel });
  assert.ok(tools.some((t) => t.name === "t_echo"));
  assert.ok(!toolsFor(tools, { clearance: "operator" }).some((t) => t.name === "t_echo"));
  assert.notEqual((await tools.find((t) => t.name === "t_echo").run({}, { id: "P-010", clearance: "engineer" })).who, "P-001"); // a person id never reaches the caller
});
