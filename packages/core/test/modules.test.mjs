// The module loader (platform design §6.2, §6.10). Each case runs in a child process: the registries are process-wide.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { satisfies } from "../host.mjs";
import { CORE_VERSION } from "../version.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "..", "..", "..");
const TOYS = pathToFileURL(path.join(HERE, "fixtures", "modules", "toys.mjs")).href;

// runs code in a fresh process with the core and the toys in scope; the code logs one JSON line
const child = (code) => {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { loadModules, MODULES, ROUTES, SCHEDULES, ACTIONS, AGENT_SPECS } from "@novatek/core";
    import * as toys from ${JSON.stringify(TOYS)};
    const toyActions = () => Object.keys(ACTIONS).filter((k) => k.endsWith("_act"));
    ${code}`], { encoding: "utf8", cwd: ROOT });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test("CORE_VERSION is the core package's version", () => {
  assert.equal(CORE_VERSION, JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8")).version);
});

test("satisfies takes caret ranges only, and a 0.x caret keeps the minor", () => {
  assert.equal(satisfies("^0.1.0", "0.1.0"), true); assert.equal(satisfies("^0.1.0", "0.1.9"), true);
  assert.equal(satisfies("^0.1.0", "0.2.0"), false); assert.equal(satisfies("^0.1.0", "1.0.0"), false);
  assert.equal(satisfies("^1.2.0", "1.9.0"), true);
  assert.equal(satisfies("^1.2.0", "2.0.0"), false); assert.equal(satisfies("^1.2.0", "1.1.9"), false);
  assert.equal(satisfies(">=1.0.0", "1.0.0"), false);
});

test("a good module loads and its routes are stamped", () => {
  const o = child(`const r = loadModules([toys.good], { pack: toys.pack });
    console.log(JSON.stringify({ r, route: ROUTES[0].module, schedule: SCHEDULES[0].module, status: MODULES.get("good").status, actions: toyActions(), agent: AGENT_SPECS.some((s) => s.name === "Good Agent") }));`);
  assert.deepEqual(o.r, { loaded: ["good"], failed: [] });
  assert.equal(o.route, "good"); assert.equal(o.schedule, "good"); assert.equal(o.status, "loaded");
  assert.deepEqual(o.actions, ["good_act"]); assert.equal(o.agent, true);
});

test("one failing module stops only itself", () => {
  const o = child(`const r = loadModules([toys.good, toys.clash, toys.needy, toys.child, toys.old, toys.badRoute], { pack: toys.pack });
    console.log(JSON.stringify({ r, routes: ROUTES.map((x) => x.module), actions: toyActions(), agents: AGENT_SPECS.filter((s) => / Agent$/.test(s.name)).map((s) => s.name),
      statuses: Object.fromEntries([...MODULES].map(([id, m]) => [id, m.status])) }));`);
  assert.deepEqual(o.r.loaded, ["good"]);
  const why = Object.fromEntries(o.r.failed.map((f) => [f.id, f.reason]));
  assert.deepEqual(Object.keys(why).sort(), ["bad-route", "child", "clash", "needy", "old"]);
  assert.equal(why.clash, "action good_act registered by good and clash");
  assert.equal(why.needy, "needs noSuchThing, which the pack does not provide");
  assert.equal(why.child, "requires clash, which did not load");
  assert.equal(why.old, "core ^9.0.0 does not match 0.1.0");
  assert.match(why["bad-route"], /route path \/\.\.\/x/);
  // nothing from the failed ones landed, not even clash's first action or its agent
  assert.deepEqual(o.routes, ["good"]); assert.deepEqual(o.actions, ["good_act"]); assert.deepEqual(o.agents, ["Good Agent"]);
  assert.deepEqual(o.statuses, { good: "loaded", clash: "failed", needy: "failed", child: "failed", old: "failed", "bad-route": "failed" });
});

test("requires orders the load and a cycle fails both", () => {
  const o = child(`console.log(JSON.stringify(loadModules([toys.b, toys.a, toys.x, toys.y], { pack: toys.pack })));`);
  assert.deepEqual(o.loaded, ["a", "b"]);
  assert.deepEqual(o.failed, [{ id: "x", reason: "requires y, which did not load (cycle)" }, { id: "y", reason: "requires x, which did not load (cycle)" }]);
});

test("a module refused for its shape is shown as failed, unless its id is taken", () => {
  const o = child(`const { painPoint, ...noPain } = toys.a;
    const r = loadModules([toys.good, { ...toys.good, painPoint: 1 }, noPain], { pack: toys.pack });
    console.log(JSON.stringify({ r, a: MODULES.get("a") && { status: MODULES.get("a").status, reason: MODULES.get("a").reason }, good: MODULES.get("good").status }));`);
  assert.deepEqual(o.r.loaded, ["good"]);
  assert.deepEqual(o.a, { status: "failed", reason: "painPoint must be a string" });
  // the refused second "good" never overwrites the first
  assert.equal(o.good, "loaded");
});

test("duplicate ids fail the second", () => {
  const o = child(`const r = loadModules([toys.good, toys.goodAgain], { pack: toys.pack }); console.log(JSON.stringify({ r, status: MODULES.get("good").status }));`);
  assert.deepEqual(o.r, { loaded: ["good"], failed: [{ id: "good", reason: "good is listed twice" }] });
  assert.equal(o.status, "loaded");
});
