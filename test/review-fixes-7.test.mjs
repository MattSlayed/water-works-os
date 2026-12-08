// Review of Industrial Canvas phase 2b: trend windows once the plant clock has run past the replay, and the assess
// route's races. Each test reproduces a confirmed finding.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { readHistory } from "../src/history.mjs";
import { assess } from "../src/assess.mjs";
import { failureRisk } from "../src/functions.mjs";

const sys = createSystem({ seed: 7 }), { tel, ont } = sys;
tel.tick(18 * 60 + 300); // a fresh start is 18 h before the replay end; this clock is 5 h past it
const end = tel.end, before_ = (min) => new Date(Date.parse(end) - min * 60000).toISOString();
const tech = { id: "P-028", kind: "person", clearance: "technician" };
const deps = (read = (id, w) => readHistory({ tel, ont }, id, w)) => ({ view: ont.view(tech), tel, read, runtime: sys.runtime, actor: tech });

let srv, base;
before(async () => {
  srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());
const call = async (path, { as = "P-001", method = "GET", body } = {}) => {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-acting-user": as }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json() };
};
const post = (p, body, as = "P-001") => call(p, { method: "POST", body, as });

test("past the replay end a window holds at the last sample, full, and says it is held", async () => {
  assert.ok(tel.now() > end, "the clock is past the replay");
  for (const [w, n, min] of [["4h", 241, 240], ["24h", 1441, 1440]]) {
    const r = (await call(`/api/telemetry/SEN-HLP-B-vib_de?window=${w}`)).json;
    assert.deepEqual([r.source, r.values.length, r.from, r.to, r.held, r.now], ["wateros", n, before_(min), end, true, tel.now()], w);
    assert.deepEqual(r.values, tel.history("SEN-HLP-B-vib_de", n), `${w}: the last ${n} samples`);
    assert.deepEqual([r.first, r.last], [before_(min), end]);
  }
  // the Historian holds the same replayed tags, so it is read to the same anchor
  const calls = [], h = await readHistory({ tel, ont, historian: { callTool: async (tool, args) => { calls.push(args); return { content: [{ type: "text", text: `## VT-602 - 1 point(s)\n- ${end.replace("Z", "0000Z")}  v=2  q=192` }] }; } } }, "SEN-HLP-B-vib_de", "4h");
  assert.deepEqual([h.source, h.from, h.to, h.held, calls[0].endTime], ["historian", before_(240), end, true, new Date(Date.parse(end) + 1).toISOString()]);
});

test("failure_risk and breakthrough_risk past the replay end read the held window, at a minute a sample", async () => {
  const r = await assess("failure_risk", deps(), "AST-85704");
  assert.deepEqual(r.numbers, failureRisk({ vib: tel.history("SEN-HLP-B-vib_de", 10081), temp: tel.history("SEN-HLP-B-temp_de", 10081) }, 1440));
  assert.equal(r.inputs[0].held, true);
  const b = await assess("breakthrough_risk", deps(), "AST-FLT-F01");
  assert.match(b.verdict, /^Breakthrough risk \d+%/);
});

test("the sample rate comes from the series' own first and last timestamps, not the window span", async () => {
  // a 24 h window whose series only spans its last 4 h: 241 samples over 4 h is one a minute
  const vib = Array.from({ length: 241 }, (_, i) => 2 + i / 200);
  const read = async (id) => ({ source: "historian", from: before_(1440), to: end, first: before_(240), last: end, values: /vib/.test(id) ? vib : [] });
  const r = await assess("failure_risk", deps(read), "AST-85704", "24h");
  assert.deepEqual(r.numbers, failureRisk({ vib, temp: [] }, 1440));
});

test("one reading is not enough data, with what was lacking", async () => {
  const read = async () => ({ source: "historian", from: before_(240), to: end, first: end, last: end, values: [1.2] });
  for (const [kind, id, re] of [["failure_risk", "AST-85704", /SEN-HLP-B-vib_de/], ["breakthrough_risk", "AST-FLT-F01", /SEN-F01-turb/], ["anomaly", "SEN-HLP-B-vib_de", /SEN-HLP-B-vib_de/]]) {
    const r = await assess(kind, deps(read), id, "4h");
    assert.deepEqual([r.verdict, r.numbers], ["not enough data", {}], kind);
    assert.match(r.lacking.join(" "), re, kind);
  }
});

test("a board deleted or closed while an assessment runs is 404 or 409, not a 500", async () => {
  for (const [act, status] of [[(id) => ({ action: "delete_board", params: { boardId: id } }), 404], [(id) => ({ action: "close_board", params: { boardId: id, conclusion: "Done" } }), 409]]) {
    const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
    sys.historian = { callTool: async () => { assert.equal(sys.actions.invoke({ ...act(b.id), actor: tech }).status, "done"); throw new Error("slow"); } };
    try {
      const r = await post(`/api/boards/${b.id}/assess`, { kind: "failure_risk", subjectId: "AST-85704", window: "4h" });
      assert.equal(r.status, status, JSON.stringify(r.json));
    } finally { sys.historian = null; }
  }
});

test("a full board refuses the assessment before it runs, so an RCA leaves no Draft", async () => {
  const b = (await post("/api/boards", {}, "P-028")).json;
  while (ont.get(b.id).cards.length < 200) {
    const r = sys.actions.invoke({ action: "update_board", params: { boardId: b.id, version: ont.get(b.id).version, op: { op: "add_card", card: { kind: "note", opts: { text: "x" } } } }, actor: tech });
    assert.equal(r.status, "done", r.reason);
  }
  const drafts = ont.list("Draft").length;
  const r = await post(`/api/boards/${b.id}/assess`, { kind: "rca", subjectId: "AST-85704" }, "P-028");
  assert.equal(r.status, 400);
  assert.match(r.json.error, /at most 200 cards/);
  assert.equal(ont.list("Draft").length, drafts, "no Draft left behind");
});
