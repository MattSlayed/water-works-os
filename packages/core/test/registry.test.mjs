import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTIONS, FUNCTIONS, HOOKS, AGENT_SPECS, AGENT_LOGIC, GRAPH_TOOLS, HARD_CONSTRAINTS, HAZARD_COMPETENCE, SYSTEMS, VERIFIERS, UNITS, def } from "../registry.mjs";
import { loadExtensions } from "../host.mjs";

test("core alone knows no system of record", () => assert.deepEqual(Object.keys(SYSTEMS), []));
test("hazard competence starts with confined-space only", () => assert.deepEqual(Object.keys(HAZARD_COMPETENCE), ["confined-space"]));
test("core seeds the four neutral constraints", () => assert.deepEqual(HARD_CONSTRAINTS.map((c) => c.id), ["no-control-write", "permit-holder", "money-propose", "human-only-releases"]));
test("loadExtensions fills every registry kind", () => {
  loadExtensions([{ id: "t1", actions: { t_ping: def("read", "read", [], () => ({})) }, functions: { f1: () => 1 }, hooks: { h1: () => 2 },
    agents: [{ spec: { name: "T Echo", tools: [], autonomy: {} }, logic: () => {} }], graphTools: [{ name: "t_tool", make: () => ({}) }] }]);
  assert.ok(ACTIONS.t_ping); assert.equal(FUNCTIONS.f1(), 1); assert.equal(HOOKS.h1(), 2);
  assert.ok(AGENT_SPECS.some((s) => s.name === "T Echo") && AGENT_LOGIC.has("T Echo")); assert.ok(GRAPH_TOOLS.some((t) => t.name === "t_tool"));
});
test("loading the same extension twice is a no-op", () => { const e = { id: "t2", functions: { f: () => 1 } }; loadExtensions([e]); loadExtensions([e]); assert.equal(FUNCTIONS.f(), 1); });
test("a different extension under a loaded id is refused", () => {
  loadExtensions([{ id: "t2b", functions: { g: () => 1 } }]);
  assert.throws(() => loadExtensions([{ id: "t2b" }]), /extension t2b loaded twice/);
});
test("two extensions claiming one action id fail and name both", () => {
  loadExtensions([{ id: "a", actions: { dup: def("read", "read", [], () => 1) } }]);
  assert.throws(() => loadExtensions([{ id: "b", actions: { dup: def("read", "read", [], () => 2) } }]), /action dup registered by a and b/);
  assert.equal(ACTIONS.dup.apply(), 1);
});
test("two extensions claiming one agent name fail and name both", () => {
  loadExtensions([{ id: "c", agents: [{ spec: { name: "Dup" }, logic: () => 1 }] }]);
  assert.throws(() => loadExtensions([{ id: "d", agents: [{ spec: { name: "Dup" }, logic: () => 2 }] }]), /agent Dup registered by c and d/);
  assert.equal(AGENT_LOGIC.get("Dup")(), 1);
});
test("the identical value from two extensions is a no-op", () => { const f = () => 3; loadExtensions([{ id: "e", functions: { same: f } }, { id: "g", functions: { same: f } }]); assert.equal(FUNCTIONS.same, f); });
test("verifiers and units append once, in order", () => { loadExtensions([{ id: "v", verifiers: ["x", "y"], units: ["zz"] }, { id: "w", verifiers: ["y", "z"] }]); assert.deepEqual(VERIFIERS, ["x", "y", "z"]); assert.equal(UNITS.at(-1), "zz"); });
test("a unit that is empty, too broad or not a regex is refused at load", () => {
  for (const [i, u] of ["", ".*", "a?", "(", 7].entries()) assert.throws(() => loadExtensions([{ id: `bad-unit-${i}`, units: [u] }]), /unit/, String(u));
  assert.ok(!UNITS.includes("") && !UNITS.includes(".*"));
});
test("an extension with a bad unit registers nothing", () => {
  assert.throws(() => loadExtensions([{ id: "t2-unit", actions: { t2_ok: def("read", "read", [], () => 1) }, units: [""] }]), /unit/);
  assert.equal(ACTIONS.t2_ok, undefined);
});
test("an extension that clashes on its second entry registers nothing", () => {
  loadExtensions([{ id: "t2-first", actions: { t2_x: def("read", "read", [], () => 1) } }]);
  assert.throws(() => loadExtensions([{ id: "t2-second", actions: { t2_y: def("read", "read", [], () => 2), t2_x: def("read", "read", [], () => 3) } }]), /action t2_x registered by t2-first and t2-second/);
  assert.equal(ACTIONS.t2_y, undefined);
});
test("an extension that repeats a key inside itself registers nothing", () => {
  const dup = { spec: { name: "T2 Twice" }, logic: () => 1 };
  assert.throws(() => loadExtensions([{ id: "t2-twice", functions: { t2_f: () => 1 }, agents: [dup, dup] }]), /agent T2 Twice twice/);
  assert.equal(FUNCTIONS.t2_f, undefined);
});
test("an extension without a string id is refused", () => {
  assert.throws(() => loadExtensions([{ actions: {} }]), /id/);
  assert.throws(() => loadExtensions([{ id: "", actions: {} }]), /id/);
});
test("an extension names its own systems of record", () => {
  loadExtensions([{ id: "t2-sys", systems: { T2SYS: "T2 System" } }]);
  assert.equal(SYSTEMS.T2SYS, "T2 System");
});
