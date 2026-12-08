import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { refsOf, rewrite, staleRoots } from "../scripts/mv.mjs";

const MV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "mv.mjs");
const pkgs = { "@novatek/core": "packages/core", "@novatek/pack-water": "packages/packs/water" };
const run = (text, file, moves) => rewrite(text, { file, moves, pkgs });

test("an inbound static import from src becomes a package import", () => {
  const out = run('import { x } from "./b.mjs";\nconsole.log(x);\n', "src/a.mjs", { "src/b.mjs": "packages/core/b.mjs" });
  assert.equal(out, 'import { x } from "@novatek/core/b.mjs";\nconsole.log(x);\n');
});

test("an inbound reference from test/ covers every import form", () => {
  const moves = { "src/b.mjs": "packages/core/b.mjs" };
  const cases = [
    ['import { x } from "../src/b.mjs";', 'import { x } from "@novatek/core/b.mjs";'],
    ['export * from "../src/b.mjs";', 'export * from "@novatek/core/b.mjs";'],
    ['export { y } from "../src/b.mjs";', 'export { y } from "@novatek/core/b.mjs";'],
    ['import "../src/b.mjs";', 'import "@novatek/core/b.mjs";'],
    ['const m = await import("../src/b.mjs");', 'const m = await import("@novatek/core/b.mjs");'],
    ['import {\n  x,\n  y,\n} from "../src/b.mjs";', 'import {\n  x,\n  y,\n} from "@novatek/core/b.mjs";'],
  ];
  for (const [inp, want] of cases) assert.equal(run(`${inp}\nvoid 0;\n`, "test/x.test.mjs", moves), `${want}\nvoid 0;\n`, inp);
});

test("an outbound import from a moved file points back at src", () => {
  const out = run('import { c } from "./c.mjs";\nvoid c;\n', "src/b.mjs", { "src/b.mjs": "packages/core/b.mjs" });
  assert.equal(out, 'import { c } from "../../src/c.mjs";\nvoid c;\n');
});

test("an outbound new URL keeps its text but gains the extra depth", () => {
  const moves = { "src/cp.mjs": "packages/core/cp.mjs" };
  assert.equal(run('const S = new URL("../skills/", import.meta.url);\n', "src/cp.mjs", moves), 'const S = new URL("../../skills/", import.meta.url);\n');
  assert.equal(
    run("const u = new URL(`../data/x/${f}`, import.meta.url);\n", "src/cp.mjs", moves),
    "const u = new URL(`../../data/x/${f}`, import.meta.url);\n",
  );
});

test("an outbound path.resolve through the dirname variable gains the extra depth", () => {
  const text = 'const here = path.dirname(fileURLToPath(import.meta.url));\nconst WEB = path.resolve(here, "..", "web");\n';
  const out = run(text, "src/server.mjs", { "src/server.mjs": "apps/server/server.mjs" });
  assert.equal(out, 'const here = path.dirname(fileURLToPath(import.meta.url));\nconst WEB = path.resolve(here, "..", "..", "web");\n');
});

test("an inline path.join keeps its trailing non-literal arguments", () => {
  const moves = { "src/live.mjs": "packages/core/live.mjs" };
  const inline = 'fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "geo", "live-aoi.geojson"), "utf8");\n';
  assert.equal(
    run(inline, "src/live.mjs", moves),
    'fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data", "geo", "live-aoi.geojson"), "utf8");\n',
  );
  const tail = 'const f = path.resolve(here, "..", "data", name);\nconst here = path.dirname(fileURLToPath(import.meta.url));\n';
  assert.equal(
    run(tail, "src/live.mjs", moves),
    'const f = path.resolve(here, "..", "..", "data", name);\nconst here = path.dirname(fileURLToPath(import.meta.url));\n',
  );
});

test("two files moved in one call keep their relative import", () => {
  const moves = { "src/a.mjs": "packages/core/a.mjs", "src/b.mjs": "packages/core/b.mjs" };
  const text = 'import { b } from "./b.mjs";\nvoid b;\n';
  assert.equal(run(text, "src/a.mjs", moves), text);
});

test("a package import becomes relative once the importer lives in that package", () => {
  const out = run('import "@novatek/core/y.mjs";\nvoid 0;\n', "src/x.mjs", { "src/x.mjs": "packages/core/x.mjs" });
  assert.equal(out, 'import "./y.mjs";\nvoid 0;\n');
});

test("a moved directory re-points url, import and path references that cross it", () => {
  const moves = { data: "packages/packs/water/data" };
  assert.equal(
    run('const D = new URL("../data/drawings/", import.meta.url);\n', "src/plant.mjs", moves),
    'const D = new URL("../packages/packs/water/data/drawings/", import.meta.url);\n',
  );
  assert.equal(
    run('const j = new URL("../data/crosswalk.json", import.meta.url);\n', "test/x.test.mjs", moves),
    'const j = new URL("../packages/packs/water/data/crosswalk.json", import.meta.url);\n',
  );
  assert.equal(
    run('const here = path.dirname(fileURLToPath(import.meta.url));\nconst a = path.join(here, "..", "data", "geo", "a.geojson");\n', "src/g.mjs", moves),
    'const here = path.dirname(fileURLToPath(import.meta.url));\nconst a = path.join(here, "..", "packages", "packs", "water", "data", "geo", "a.geojson");\n',
  );
});

test("text that is not a moved reference is returned identical", () => {
  const text = [
    'import fs from "node:fs";',
    'const sdk = await import("@anthropic-ai/sdk");',
    'const prov = "data/riverbend/projects.json";',
    'const idx = path.join(dir, "index.json");',
    'import { z } from "./z.mjs";',
    "",
  ].join("\n");
  const out = run(text, "src/m.mjs", { data: "packages/packs/water/data", "src/other.mjs": "packages/core/other.mjs" });
  assert.ok(out === text);
});

test("refsOf lists the four kinds in source order", () => {
  const text = [
    'import a from "./a.mjs";',
    'const m = await import("./m.mjs");',
    'const u = new URL("../u/", import.meta.url);',
    'const here = path.dirname(fileURLToPath(import.meta.url));',
    'const p = path.join(here, "..", "p", "q.json");',
    "const t = new URL(`../t/${n}.json`, import.meta.url);",
    "",
  ].join("\n");
  const refs = refsOf(text);
  assert.deepEqual(refs.map((r) => [r.kind, r.value]), [
    ["import", "./a.mjs"],
    ["dynamic", "./m.mjs"],
    ["url", "../u/"],
    ["path", "../p/q.json"],
    ["url", "../t/"],
  ]);
  assert.ok(refs.every((r, i) => r.start < r.end && (i === 0 || refs[i - 1].end <= r.start)));
});

test("refsOf reads a template import() up to its first ${, and an import after a block comment", () => {
  const dyn = refsOf("const m = await import(`../src/${n}.mjs`);\n");
  assert.deepEqual(dyn.map((r) => [r.kind, r.value]), [["dynamic", "../src/"]]);
  assert.equal(dyn[0].end - dyn[0].start, "../src/".length);
  assert.deepEqual(refsOf('/* x */ import { y } from "../../src/state.mjs";\n').map((r) => [r.kind, r.value]), [["import", "../../src/state.mjs"]]);
});

test("refsOf reads import.meta.dirname and a join rooted at a variable that sits one folder up", () => {
  assert.deepEqual(refsOf('const w = path.join(import.meta.dirname, "..", "web");\n').map((r) => [r.kind, r.value]), [["path", "../web"]]);
  const named = [
    'import { join } from "node:path";',
    'const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");',
    'const f = join(ROOT, "src", "kg", "tools.mjs");',
    "",
  ].join("\n");
  assert.deepEqual(refsOf(named).filter((r) => r.kind !== "import").map((r) => [r.kind, r.value]), [["path", ".."], ["path", "../src/kg/tools.mjs"]]);
  const viaUrl = 'import { resolve } from "node:path";\nconst ROOT = fileURLToPath(new URL("..", import.meta.url));\nconst f = resolve(ROOT, "src", "a.mjs");\n';
  assert.deepEqual(refsOf(viaUrl).filter((r) => r.kind !== "import").map((r) => [r.kind, r.value]), [["url", ".."], ["path", "../src/a.mjs"]]);
  // a bare join that was not imported from node:path (an array join, say) is not a path
  assert.deepEqual(refsOf('const s = [a, b].join(","); const t = join(ROOT, "src");\n'), []);
});

test("a join rooted at ROOT is re-pointed from ROOT, and the ROOT line itself follows the file", () => {
  const text = [
    'import { join } from "node:path";',
    'const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");',
    'const f = join(ROOT, "src", "kg", "tools.mjs");',
    "",
  ].join("\n");
  const out = run(text, "test/x.test.mjs", { "src/kg": "packages/core/kg", "test/x.test.mjs": "packages/core/test/x.test.mjs" });
  assert.equal(out.split("\n")[1], 'const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");');
  assert.equal(out.split("\n")[2], 'const f = join(ROOT, "packages", "core", "kg", "tools.mjs");');
});

test("a join rooted at a variable is only followed for a climb, and follows the variable's folder when that folder moves", () => {
  // case A: WEB is a folder below the file, not a climb: its definition line is re-pointed and the join on it is left alone
  const a = 'const WEB = path.join(import.meta.dirname, "web");\nconst f = path.join(WEB, "index.html");\n';
  assert.equal(
    run(a, "src/s.mjs", { "src/web": "packages/core/web" }),
    'const WEB = path.join(import.meta.dirname, "..", "packages", "core", "web");\nconst f = path.join(WEB, "index.html");\n',
  );
  // case B: UP is src/, which moves: the definition line still says "..", so a join on it stays as it is
  const b = 'const UP = path.resolve(import.meta.dirname, "..");\nconst f = path.join(UP, "x.mjs");\n';
  assert.equal(run(b, "src/a/s.mjs", { src: "packages/core/lib" }), b);
  // and a file in a moved folder that points at something outside it gets the new climb on both lines
  const c = 'const ROOT = path.resolve(import.meta.dirname, "..");\nconst f = path.join(ROOT, "data", "x.json");\n';
  assert.equal(
    run(c, "src/s.mjs", { "src/s.mjs": "packages/core/s.mjs", data: "packages/core/data" }),
    'const ROOT = path.resolve(import.meta.dirname, "..", "..");\nconst f = path.join(ROOT, "packages", "core", "data", "x.json");\n',
  );
});

test("a template import() keeps its trailing slash when the folder moves", () => {
  const out = run("const m = await import(`../src/${n}.mjs`);\n", "test/x.test.mjs", { src: "packages/core/lib" });
  assert.equal(out, "const m = await import(`@novatek/core/lib/${n}.mjs`);\n");
});

test("a bare package import stays bare when the importer moves into a pack", () => {
  const out = run('import { r } from "@novatek/core";\nvoid r;\n', "src/a.mjs", { "src/a.mjs": "packages/packs/water/a.mjs" });
  assert.equal(out, 'import { r } from "@novatek/core";\nvoid r;\n');
});

test("staleRoots names a ROOT join of a moved first segment that refsOf cannot follow", () => {
  assert.deepEqual(staleRoots('const f = join(ROOT, "skills", "a.md");\n', ["skills"]), ['join(ROOT, "skills"']);
  assert.deepEqual(staleRoots('const f = join(ROOT, "web", "a.md");\n', ["skills"]), []);
  const known = 'import { join } from "node:path";\nconst ROOT = fileURLToPath(new URL("..", import.meta.url));\nconst f = join(ROOT, "skills");\n';
  assert.deepEqual(staleRoots(known, ["skills"]), []);
});

test("the CLI leaves test/mv.test.mjs alone when a folder named in its fixtures moves", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mvtest-"));
  try {
    const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
    put("package.json", JSON.stringify({ name: "r", private: true, type: "module", workspaces: ["packages/core"] }));
    put("packages/core/package.json", JSON.stringify({ name: "@novatek/core", type: "module" }));
    put("skills/s.md", "x\n");
    const mine = fs.readFileSync(fileURLToPath(import.meta.url), "utf8");
    put("test/mv.test.mjs", mine);
    const git = (...a) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "core.autocrlf=false", ...a], { cwd: dir, encoding: "utf8" });
    git("init", "-q");
    git("add", ".");
    git("commit", "-q", "-m", "init");
    const r = spawnSync(process.execPath, [MV, "skills", "packages/core/skills"], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.readFileSync(path.join(dir, "test/mv.test.mjs"), "utf8") === mine);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI moves a file with git, rewrites its importers, and refuses a repeat", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mvtest-"));
  try {
    const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
    put("package.json", JSON.stringify({ name: "r", private: true, type: "module", workspaces: ["packages/core"] }));
    put("packages/core/package.json", JSON.stringify({ name: "@novatek/core", type: "module" }));
    put("src/a.mjs", 'import { b } from "./b.mjs";\nvoid b;\n');
    put("src/b.mjs", "export const b = 1;\n");
    const git = (...a) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "core.autocrlf=false", ...a], { cwd: dir, encoding: "utf8" });
    git("init", "-q");
    git("add", ".");
    git("commit", "-q", "-m", "init");
    const first = spawnSync(process.execPath, [MV, "src/b.mjs", "packages/core/b.mjs"], { cwd: dir, encoding: "utf8" });
    assert.equal(first.status, 0, first.stderr);
    assert.match(git("status", "--porcelain"), /^R {2}src\/b\.mjs -> packages\/core\/b\.mjs$/m);
    assert.equal(fs.readFileSync(path.join(dir, "src/a.mjs"), "utf8"), 'import { b } from "@novatek/core/b.mjs";\nvoid b;\n');
    const again = spawnSync(process.execPath, [MV, "src/b.mjs", "packages/core/b.mjs"], { cwd: dir, encoding: "utf8" });
    assert.notEqual(again.status, 0);
    assert.match(again.stderr, /src\/b\.mjs/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
