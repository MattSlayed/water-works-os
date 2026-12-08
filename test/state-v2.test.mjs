import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createSystem } from "../src/system.mjs";
import { saveState, loadState } from "../src/state.mjs";

const file = () => path.join(mkdtempSync(path.join(tmpdir(), "wwos-state-v2-")), "state.json");

test("a v1 state file is set aside and the system starts fresh", () => {
  const f = file();
  writeFileSync(f, JSON.stringify({ v: 1, seed: 7 })); assert.equal(loadState(f, 7, undefined, { setAside: true }), null);
  assert.ok(existsSync(`${f}.v1.bak`)); assert.ok(!existsSync(f));
});
test("a reader that does not ask to set aside is refused a v1 file, which stays where it is", () => {
  const f = file();
  writeFileSync(f, JSON.stringify({ v: 1, seed: 7 })); assert.throws(() => loadState(f, 7), /state format 1, expected 2/);
  assert.ok(existsSync(f)); assert.ok(!existsSync(`${f}.v1.bak`));
});
test("a v2 snapshot round-trips and names its pack", () => { const f = file(); saveState(f, createSystem({ seed: 7 })); const s = loadState(f, 7); assert.equal(s.v, 2); assert.deepEqual(s.pack, { id: "water", version: "1.0.0" }); });
test("a state saved for another pack is refused", () => { const f = file(); writeFileSync(f, JSON.stringify({ v: 2, seed: 7, pack: { id: "mining" } })); assert.throws(() => loadState(f, 7), /saved for pack mining, not water/); });
test("an unreadable state file is set aside as .corrupt.bak and the system starts fresh", () => {
  for (const bad of ['{"seed":', "null", "[]"]) {
    const f = file();
    writeFileSync(f, bad); assert.equal(loadState(f, 7, undefined, { setAside: true }), null);
    assert.equal(readFileSync(`${f}.corrupt.bak`, "utf8"), bad); assert.ok(!existsSync(f));
  }
});
test("a reader that does not ask to set aside is refused an unreadable file, which stays where it is", () => {
  for (const bad of ['{"seed":', "null"]) {
    const f = file();
    writeFileSync(f, bad); assert.throws(() => loadState(f, 7));
    assert.equal(readFileSync(f, "utf8"), bad); assert.ok(!existsSync(`${f}.corrupt.bak`));
  }
});
