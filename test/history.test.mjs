// Trend source (Industrial Canvas phase 2b): the Historian when connected, else the store, with window and provenance.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { readHistory } from "../src/history.mjs";

const sys = createSystem({ seed: 7 }), { ont, tel } = sys, now = tel.now();
const ago = (min) => new Date(Date.parse(now) - min * 60000).toISOString();
// A pinned GetDataForMultipleTags text reply: one point every 10 minutes across the asked window, v = minutes from its start.
const asResult = (text) => ({ content: [{ type: "text", text }] });
const historianFake = (calls = []) => ({
  callTool: async (tool, args) => {
    calls.push({ tool, ...args });
    const a = Date.parse(args.startTime), b = Date.parse(args.endTime), pts = [];
    for (let t = a; t < b && pts.length < 99; t += 600000) pts.push(`- ${new Date(t).toISOString().replace("Z", "0000Z")}  v=${(t - a) / 60000}  q=192`);
    return asResult(`Data for 1 tag(s) in dataset 'Riverbend'\n\n## ${JSON.parse(args.tagNamesJson)[0]} - ${pts.length} point(s)\n${pts.join("\n")}`);
  }
});

test("with a historian, a window reads the sensor's tag through HISTORIAN_READ against the plant clock", async () => {
  const calls = [], r = await readHistory({ tel, ont, historian: historianFake(calls) }, "SEN-HLP-B-vib_de", "4h");
  assert.deepEqual([r.source, r.from, r.to, r.fallback], ["historian", ago(240), now, undefined]);
  assert.deepEqual(r.values, Array.from({ length: 25 }, (_, i) => i * 10));
  assert.deepEqual([calls[0].tool, calls[0].tagNamesJson, calls[0].startTime, calls[0].endTime], ["GetDataForMultipleTags", '["VT-602"]', ago(240), new Date(Date.parse(now) + 1).toISOString()]);
});
test("the windows map 4h, 24h and 7d against the plant clock", async () => {
  for (const [w, min] of [["4h", 240], ["24h", 1440], ["7d", 10080]]) {
    const r = await readHistory({ tel, ont }, "SEN-HLP-B-vib_de", w);
    assert.deepEqual([r.from, r.to], [ago(min), now], w);
  }
});
test("without a historian it reads the store, in the store's shape", async () => {
  const r = await readHistory({ tel, ont }, "SEN-HLP-B-vib_de", "4h");
  assert.deepEqual([r.source, r.fallback], ["wateros", undefined]);
  assert.deepEqual(r.values, tel.history("SEN-HLP-B-vib_de", 241));
  assert.equal((await readHistory({ tel, ont, historian: historianFake() }, "SEN-HLP-B-vib_de", "4h", "wateros")).source, "wateros");
  assert.equal((await readHistory({ tel, ont }, "SEN-HLP-B-vib_de", "4h", "historian")).fallback, "no Historian connected");
});
test("a throwing historian falls back to the store and says why", async () => {
  const r = await readHistory({ tel, ont, historian: { callTool: async () => { throw new Error("MCP tools/call: 503"); } } }, "SEN-HLP-B-vib_de", "24h");
  assert.deepEqual([r.source, r.fallback, r.values.length], ["wateros", "MCP tools/call: 503", 1441]);
  const bad = await readHistory({ tel, ont, historian: { callTool: async () => asResult("Tag not found") } }, "SEN-HLP-B-vib_de", "4h");
  assert.match(bad.fallback, /no point\(s\) header/);
});

let srv, base;
before(async () => {
  srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());
const get = async (path, as = "P-001") => { const r = await fetch(base + path, { headers: { "x-acting-user": as } }); return { status: r.status, json: await r.json() }; };

test("GET /api/telemetry/:id?window= reports its source and window; without a window it is as before", async () => {
  sys.historian = historianFake();
  try {
    const r = (await get("/api/telemetry/SEN-HLP-B-vib_de?window=4h", "P-028")).json;
    assert.deepEqual([r.id, r.source, r.from, r.to, r.values.length], ["SEN-HLP-B-vib_de", "historian", ago(240), now, 25]);
    assert.equal((await get("/api/telemetry/SEN-HLP-B-vib_de?window=4h&source=wateros")).json.source, "wateros");
    assert.equal((await get("/api/telemetry/SEN-HLP-B-vib_de?window=1y")).status, 400);
    assert.equal((await get("/api/telemetry/SEN-HLP-B-vib_de?window=4h&source=nope")).status, 400);
    const old = (await get("/api/telemetry/SEN-HLP-B-vib_de?n=5")).json;
    assert.deepEqual(old, { id: "SEN-HLP-B-vib_de", now, values: tel.history("SEN-HLP-B-vib_de", 5) });
  } finally { sys.historian = null; }
});
test("a hidden sensor is 404 with or without a historian, and ?level= caps as before", async () => {
  for (const h of [null, historianFake()]) {
    sys.historian = h;
    assert.equal((await get("/api/telemetry/SEN-CHL-A-flow?window=4h", "P-028")).status, 404);
    assert.equal((await get("/api/telemetry/SEN-CHL-A-flow?window=4h&level=technician", "P-001")).status, 404);
    assert.equal((await get("/api/telemetry/SEN-CHL-A-flow?window=4h", "P-008")).status, 200);
  }
  sys.historian = null;
});
