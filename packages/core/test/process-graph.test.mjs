import { test } from "node:test";
import assert from "node:assert/strict";
import { graphFrom, upstreamOf, downstreamOf, processPaths, onsetMinute, processEdges, inflowTotal } from "../process-graph.mjs";

// A -> B, A -> C (half each), B and C -> D; I injects into D; D -> V is intermittent; D -> R -> A is a recycle loop.
const M = "M";
const st = (tag, extra = {}) => ({ id: `${M}:STR-${tag}`, type: "Structure", modelId: M, ...extra });
const ln = (id, from, to, extra = {}) => ({ id: `${M}:LIN-${id}`, type: "Line", modelId: M, causal: true, fromId: `${M}:STR-${from}`, toId: `${M}:STR-${to}`, splitFraction: 1, mode: "continuous", ...extra });
const objects = [
  st("A"), st("B"), st("C"), st("D", { positionId: "POS-D" }), st("R"), st("I"), st("V"),
  { id: `${M}:MCH-P`, type: "MachinePlacement", modelId: M, positionId: "POS-P", structureId: `${M}:STR-D` },
  ln("AB", "A", "B", { splitFraction: 0.5 }), ln("AC", "A", "C", { splitFraction: 0.5 }),
  ln("BD", "B", "D", { splitFraction: 0.5 }), ln("CD", "C", "D", { splitFraction: 0.5 }),
  ln("ID", "I", "D", { injectionAt: "D", splitFraction: 0 }),
  ln("DV", "D", "V", { mode: "intermittent" }),
  ln("DR", "D", "R"), ln("RA", "R", "A", { recycle: true, splitFraction: 0.2 })
];
const g = graphFrom(objects);
const S = (tag) => `${M}:STR-${tag}`;
const ids = (xs) => xs.map((x) => x.id).sort();
const share = (xs, tag) => xs.find((x) => x.id === S(tag))?.share;

test("upstream shares: flow splits, a shared injection, the machine and its position resolve to their structure", () => {
  const up = upstreamOf(S("D"), g);
  assert.equal(share(up, "B"), 0.5);
  assert.equal(share(up, "C"), 0.5);
  assert.equal(share(up, "A"), 1, "two routes of half each reach A, capped at 1");
  assert.equal(share(up, "I"), 1, "an injection acts on all the water at its point");
  assert.deepEqual(upstreamOf("POS-D", g), up);
  assert.deepEqual(upstreamOf(`${M}:MCH-P`, g), up);
  assert.deepEqual(upstreamOf("POS-P", g), up);
  assert.ok(up.every((x) => x.share <= 1));
  assert.deepEqual(ids(upstreamOf(S("D"), g, { depth: 1 })), [S("B"), S("C"), S("I"), "POS-P"].sort()); // the machine in D acts on all of it
});

test("a recycle node is marked and never crossed", () => {
  const up = upstreamOf(S("A"), g);
  assert.deepEqual(up, [{ id: S("R"), share: 1, recycle: true }]);
  assert.equal(upstreamOf(S("D"), g).find((x) => x.id === S("R")).recycle, true);
  assert.deepEqual(processPaths(S("D"), S("A"), g), []);
});

test("an intermittent line is walked only with intermittent: true", () => {
  assert.ok(!ids(downstreamOf(S("D"), g)).includes(S("V")));
  assert.ok(ids(downstreamOf(S("D"), g, { intermittent: true })).includes(S("V")));
  assert.deepEqual(upstreamOf(S("V"), g), []);
  assert.ok(ids(upstreamOf(S("V"), g, { intermittent: true })).includes(S("D")));
  assert.equal(inflowTotal(g, S("D")), 1);
});

test("processPaths lists the simple paths up to the limit", () => {
  const paths = processPaths(S("A"), S("D"), g);
  assert.deepEqual(paths, [[S("A"), S("B"), S("D")], [S("A"), S("C"), S("D")]]);
  assert.equal(processPaths(S("A"), S("D"), g, { limit: 1 }).length, 1);
  assert.deepEqual(processPaths(S("A"), S("D"), g, { depth: 1 }), []);
});

test("onsetMinute: a step is found at its index; a known period removes the duty cycle", () => {
  assert.equal(onsetMinute([...Array(200).fill(10), 10.5, 14, 15]), 201);
  assert.equal(onsetMinute(Array(300).fill(10)), null);
  const saw = Array.from({ length: 900 }, (_, i) => 1 + (i % 100) / 100);
  assert.notEqual(onsetMinute(saw, { baseline: 100 }), null);
  assert.equal(onsetMinute(saw, { baseline: 100, period: 100 }), null);
});

test("processEdges: the released model's edges, without machine containment", () => {
  const model = { id: M, type: "PlantModel", status: "released" };
  const ont = { list: (type, f) => [model, ...objects].filter((o) => (!type || o.type === type) && (!f || f(o))) };
  const edges = processEdges(ont);
  assert.equal(edges.length, 8);
  assert.ok(edges.every((e) => e.kind !== "contains" && e.lineId));
  assert.deepEqual(processEdges({ list: () => [] }), []);
});
