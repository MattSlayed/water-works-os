// The agent runtime reads the registries at call time and answers empty where no hook is registered (core alone).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRuntime } from "../runtime.mjs";
import { createOntology } from "../ontology.mjs";
import { loadExtensions } from "../host.mjs";

const tel = { now: () => "2026-10-01T00:00:00.000Z", latest: () => null, history: () => [], sensorsFor: () => [] };
const SYS = { id: "U-1", kind: "person", clearance: "manager", role: "works_manager" };

test("runtime runs an agent registered after import", () => {
  const rt = createRuntime({ ont: createOntology(), tel, actions: null, audit: null });
  assert.equal(rt.spec("Echo"), null);
  loadExtensions([{ id: "t", agents: [{ spec: { name: "Echo", version: "1", tools: [], autonomy: {} }, logic: (ctx) => ctx.think(String(ctx.fn("twice", 2))) }], functions: { twice: (x) => 2 * x } }]);
  const r = createRuntime({ ont: createOntology(), tel, actions: null, audit: null }).run("Echo", { actingUser: SYS, trigger: { kind: "manual" }, chain: false });
  assert.equal(r.status, "completed"); assert.deepEqual(r.reasoning, ["4"]);
});

test("with no hooks the core context answers empty", () => {
  let seen = null;
  loadExtensions([{ id: "t-empty", agents: [{ spec: { name: "Reader", version: "1", tools: [], autonomy: {} }, logic: (ctx) => { seen = [ctx.pastJobs("A-1"), ctx.signals(), ctx.param("x")]; } }] }]);
  const r = createRuntime({ ont: createOntology(), tel, actions: null, audit: null }).run("Reader", { actingUser: SYS, chain: false });
  assert.equal(r.status, "completed", r.error);
  assert.deepEqual(seen, [[], [], undefined]);
});

test("a chain link to an agent that is not loaded is skipped, and the stored run says so", () => {
  loadExtensions([{ id: "t-chain", agents: [{ spec: { name: "Linker", version: "1", tools: [], autonomy: {} }, logic: () => [{ agent: "Absent", scope: {} }] }] }]);
  const ont = createOntology();
  const r = createRuntime({ ont, tel, actions: null, audit: null }).run("Linker", { actingUser: SYS });
  assert.equal(r.status, "completed", r.error);
  assert.deepEqual(r.reasoning, ["Absent is not loaded; the chain stops here."]);
  assert.deepEqual(ont.get(r.id).reasoning, ["Absent is not loaded; the chain stops here."]);
});

test("a saved autonomy for an agent no extension registered is skipped", () => {
  loadExtensions([{ id: "t-saved", agents: [{ spec: { name: "EchoSaved", version: "1", tools: [], autonomy: {} }, logic: () => {} }] }]);
  const rt = createRuntime({ ont: createOntology(), tel, actions: null, audit: null, state: { n: 0, autonomy: { Gone: { x: "act" }, EchoSaved: {} } } });
  assert.ok(rt.spec("EchoSaved")); assert.equal(rt.spec("Gone"), null);
});
