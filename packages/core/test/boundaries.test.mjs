import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { importsOf, refsOf, walkFiles } from "../../../scripts/mv.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const CORE = "packages/core";
const files = walkFiles(ROOT, "packages");
const inCore = files.filter((f) => f.startsWith(`${CORE}/`) && !f.startsWith(`${CORE}/test/`));
const inPacks = files.filter((f) => /^packages\/packs\/[^/]+\//.test(f) && !/^packages\/packs\/[^/]+\/test\//.test(f));
const packDir = (f) => f.match(/^packages\/packs\/[^/]+/)[0];
const inModules = files.filter((f) => /^packages\/modules\/[^/]+\//.test(f) && !/^packages\/modules\/[^/]+\/test\//.test(f));
const moduleDir = (f) => f.match(/^packages\/modules\/[^/]+/)[0];
const inside = (p, dir) => p === dir || p.startsWith(`${dir}/`);
const external = (spec) => spec.startsWith("node:") || spec.startsWith("@anthropic-ai/") || spec === "@huggingface/transformers" || spec === "node-opcua-client" || spec === "node-opcua-common";

// url and path references that leave `dir`, as `file: target`
const escapes = (file, text, dir) => refsOf(text)
  .filter((r) => r.kind === "url" || r.kind === "path")
  .map((r) => ({ r, target: path.posix.normalize(path.posix.join(path.posix.dirname(file), r.value)) }))
  .filter(({ target }) => !inside(target, dir))
  .map(({ r, target }) => `${file}: ${r.kind} ${r.value} -> ${target}`);

const rel = (i) => i.spec.startsWith(".");

// the import rules as predicates (true = forbidden), so a self-check can feed them made-up imports
export const coreBad = (i) => !(rel(i) ? inside(i.resolved, CORE) : external(i.spec));
export const packBad = (f, i) => !(rel(i)
  ? inside(i.resolved, packDir(f))
  : i.spec.startsWith("node:") || i.spec === "@novatek/core" || i.spec.startsWith("@novatek/core/"));
// a module imports only its own folder, node: and core: never another module, a pack or src (platform design §6.11)
export const moduleBad = (f, i) => !(rel(i)
  ? inside(i.resolved, moduleDir(f))
  : i.spec.startsWith("node:") || i.spec === "@novatek/core" || i.spec.startsWith("@novatek/core/"));

test("core imports only core, node: and the optional SDKs", () => {
  const bad = inCore.flatMap((f) => importsOf(f, ROOT).filter(coreBad).map((i) => `${f}: ${i.spec}`));
  assert.deepEqual(bad, []);
});

test("packs import nothing outside their folder and core", () => {
  const bad = inPacks.flatMap((f) => importsOf(f, ROOT).filter((i) => packBad(f, i)).map((i) => `${f}: ${i.spec}`));
  assert.deepEqual(bad, []);
});

test("modules import nothing outside their folder and core", () => {
  const bad = inModules.flatMap((f) => importsOf(f, ROOT).filter((i) => moduleBad(f, i)).map((i) => `${f}: ${i.spec}`));
  assert.deepEqual(bad, []);
});

test("the module rule flags another module, a pack and src, and lets its own folder and core through", () => {
  const f = "packages/modules/a/x.mjs";
  assert.ok(moduleBad(f, { spec: "../other/x.mjs", resolved: "packages/modules/other/x.mjs" }));
  assert.ok(moduleBad(f, { spec: "@novatek/pack-water", resolved: "packages/packs/water/index.mjs" }));
  assert.ok(moduleBad(f, { spec: "../../../src/x.mjs", resolved: "src/x.mjs" }));
  assert.ok(!moduleBad(f, { spec: "./y.mjs", resolved: "packages/modules/a/y.mjs" }));
  assert.ok(!moduleBad(f, { spec: "@novatek/core/registry.mjs", resolved: "packages/core/registry.mjs" }));
});

test("the import rules flag a core reach into src, a pack reaching another pack, and a pack reaching src", () => {
  assert.ok(coreBad({ spec: "../../src/x.mjs", resolved: "src/x.mjs" }));
  assert.ok(!coreBad({ spec: "./x.mjs", resolved: "packages/core/x.mjs" }));
  const f = "packages/packs/water/a.mjs";
  assert.ok(packBad(f, { spec: "@novatek/pack-other", resolved: "packages/packs/other/index.mjs" }));
  assert.ok(packBad(f, { spec: "../../../src/actions.mjs", resolved: "src/actions.mjs" }));
  assert.ok(packBad(f, { spec: "../../../src/functions.mjs", resolved: "src/functions.mjs" }));
  assert.ok(!packBad(f, { spec: "@novatek/core/registry.mjs", resolved: "packages/core/registry.mjs" }));
  assert.ok(!packBad(f, { spec: "./kg/seed.mjs", resolved: "packages/packs/water/kg/seed.mjs" }));
});

test("no url or path reference leaves its package", () => {
  const bad = [
    ...inCore.flatMap((f) => escapes(f, fs.readFileSync(path.join(ROOT, f), "utf8"), CORE)),
    ...inPacks.flatMap((f) => escapes(f, fs.readFileSync(path.join(ROOT, f), "utf8"), packDir(f))),
    ...inModules.flatMap((f) => escapes(f, fs.readFileSync(path.join(ROOT, f), "utf8"), moduleDir(f))),
  ];
  assert.deepEqual(bad, []);
});

test("the escape scan reports a core file that reaches outside core", () => {
  assert.equal(escapes(`${CORE}/cp.mjs`, 'const S = new URL("../skills/", import.meta.url);', CORE).length, 1);
  assert.equal(escapes(`${CORE}/cp.mjs`, 'const S = new URL("./skills/", import.meta.url);', CORE).length, 0);
});
