import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import water from "../index.mjs";

const ROOT = new URL("../../../../", import.meta.url);
const gitGrep = (patterns, paths) => {
  const args = ["grep", "-nE", ...patterns.flatMap((p) => ["-e", p]), "--", ...paths, ":!test/mv.test.mjs", ":!packages/packs/water/test/data.test.mjs",
    // the pack's kg seeds read the pack's own data folder as ../data/; boundaries.test.mjs keeps every pack ref inside the pack
    ":!packages/packs/water/kg/"];
  try { return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean); } catch (e) { if (e.status === 1) return []; throw e; }
};

test("every file the pack names exists", () => {
  assert.ok(existsSync(water.dataDir)); assert.ok(existsSync(water.evalQuestions)); assert.ok(readdirSync(water.drawings).length > 0);
});
test("no code names the old root data folder", () => {
  const hits = gitGrep([String.raw`["'\`](\.\./)+data/`, String.raw`["']\.\.["'],\s*["']data["']`], ["src", "apps", "packages", "scripts", "test"]);
  assert.deepEqual(hits, []);
});
test("the root data folder is gone", () => assert.ok(!existsSync(new URL("data", ROOT))));
