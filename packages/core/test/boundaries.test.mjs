import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { importsOf, refsOf, walkFiles } from "../../../scripts/mv.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// Direct pack -> src/ imports allowed until Plan 2, each with a `// Plan 2: <module>` comment at the import. Never a shim. Plan 2 must empty it.
export const PACK_LEGACY_ALLOWED = new Set([
  "src/functions.mjs", // Plan 2: asset-health and workforce
  "src/scenes.mjs", // Plan 2: field-region
  "src/kg/geometry.mjs", // Plan 2: drawings-to-twin
  "src/actions-legacy.mjs", // Plan 2: workforce (openExecution)
]);

const CORE = "packages/core";
const files = walkFiles(ROOT, "packages");
const inCore = files.filter((f) => f.startsWith(`${CORE}/`) && !f.startsWith(`${CORE}/test/`));
const inPacks = files.filter((f) => /^packages\/packs\/[^/]+\//.test(f) && !/^packages\/packs\/[^/]+\/test\//.test(f));
const packDir = (f) => f.match(/^packages\/packs\/[^/]+/)[0];
const inside = (p, dir) => p === dir || p.startsWith(`${dir}/`);
const external = (spec) => spec.startsWith("node:") || spec.startsWith("@anthropic-ai/") || spec === "@huggingface/transformers";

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
  ? inside(i.resolved, packDir(f)) || PACK_LEGACY_ALLOWED.has(i.resolved)
  : i.spec.startsWith("node:") || i.spec === "@novatek/core" || i.spec.startsWith("@novatek/core/"));

test("core imports only core, node: and the optional SDKs", () => {
  const bad = inCore.flatMap((f) => importsOf(f, ROOT).filter(coreBad).map((i) => `${f}: ${i.spec}`));
  assert.deepEqual(bad, []);
});

test("a pack imports only itself, core, node: and the legacy allowlist", () => {
  const bad = inPacks.flatMap((f) => importsOf(f, ROOT).filter((i) => packBad(f, i)).map((i) => `${f}: ${i.spec}`));
  assert.deepEqual(bad, []);
});

test("the import rules flag a core reach into src, a pack reaching another pack, and a pack reaching a shim", () => {
  assert.ok(coreBad({ spec: "../../src/x.mjs", resolved: "src/x.mjs" }));
  assert.ok(!coreBad({ spec: "./x.mjs", resolved: "packages/core/x.mjs" }));
  const f = "packages/packs/water/a.mjs";
  assert.ok(packBad(f, { spec: "@novatek/pack-other", resolved: "packages/packs/other/index.mjs" }));
  assert.ok(packBad(f, { spec: "../../../src/actions.mjs", resolved: "src/actions.mjs" }));
  assert.ok(!packBad(f, { spec: "@novatek/core/registry.mjs", resolved: "packages/core/registry.mjs" }));
  assert.ok(!packBad(f, { spec: "../../../src/functions.mjs", resolved: "src/functions.mjs" }));
});

test("no url or path reference leaves its package", () => {
  const bad = [
    ...inCore.flatMap((f) => escapes(f, fs.readFileSync(path.join(ROOT, f), "utf8"), CORE)),
    ...inPacks.flatMap((f) => escapes(f, fs.readFileSync(path.join(ROOT, f), "utf8"), packDir(f))),
  ];
  assert.deepEqual(bad, []);
});

test("the escape scan reports a core file that reaches outside core", () => {
  assert.equal(escapes(`${CORE}/cp.mjs`, 'const S = new URL("../skills/", import.meta.url);', CORE).length, 1);
  assert.equal(escapes(`${CORE}/cp.mjs`, 'const S = new URL("./skills/", import.meta.url);', CORE).length, 0);
});

test("Plan 2 starts from exactly the four Task 10 legacy imports", () => {
  assert.deepEqual([...PACK_LEGACY_ALLOWED].sort(), ["src/actions-legacy.mjs", "src/functions.mjs", "src/kg/geometry.mjs", "src/scenes.mjs"]);
});
