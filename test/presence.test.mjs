// Board presence and the presenter (Industrial Canvas phase 3, §6.6): in memory, on an injected clock, never saved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPresence, TTL } from "@novatek/core/presence.mjs";

let t = 0;
const p = createPresence({ now: () => t });

test("a heartbeat lists a person once; expiry and leave remove them", () => {
  assert.deepEqual([p.beat("B1", "P-1"), p.beat("B1", "P-1")], [true, false]);
  t += 20000; p.beat("B1", "P-2");
  assert.deepEqual(p.here("B1"), ["P-1", "P-2"]);
  t += TTL - 20000 + 1;
  assert.deepEqual([p.sweep(), p.here("B1")], [["B1"], ["P-2"]]);
  assert.deepEqual([p.leave("B1", "P-2"), p.here("B1"), p.sweep()], [true, [], []]);
});

test("one presenter per board, who must be here; cleared on leave and on expiry", () => {
  p.beat("B2", "P-1"); p.beat("B2", "P-2");
  assert.deepEqual(p.present("B2", "P-1", true), { ok: true, presenter: "P-1" });
  assert.deepEqual(p.present("B2", "P-2", true), { ok: false, presenter: "P-1" });
  assert.equal(p.present("B2", "P-9", true).ok, false);
  p.leave("B2", "P-1"); assert.equal(p.presenter("B2"), null);
  p.present("B2", "P-2", true); t += TTL + 1;
  assert.deepEqual([p.sweep(), p.presenter("B2")], [["B2"], null]);
  p.beat("B3", "P-1"); p.drop("B3"); assert.deepEqual(p.here("B3"), []);
});

test("only the presenter stops presenting; a beat expires its board's stale entries", () => {
  p.beat("B4", "P-1"); p.beat("B4", "P-2"); p.present("B4", "P-1", true);
  assert.deepEqual(p.present("B4", "P-2", false), { ok: false, presenter: "P-1" });
  assert.deepEqual(p.present("B4", "P-1", false), { ok: true, presenter: null });
  p.present("B4", "P-1", true); t += TTL + 1;
  assert.equal(p.beat("B4", "P-2"), true); // P-1 expired and P-2 re-listed: the list changed
  assert.deepEqual([p.here("B4"), p.presenter("B4"), p.sweep()], [["P-2"], null, []]);
  assert.equal(p.leave("B4", "P-9"), false);
});
