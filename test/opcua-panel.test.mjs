// The plant data link panel on the Works console: where it lives, what it says, and that nothing else in the shell grew.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import fs from "node:fs";
import { createOpcuaGateway } from "@novatek/core/opcua/gateway.mjs";
import { createFakeSession } from "@novatek/core/opcua/fake-session.mjs";
import { parseNodeMap } from "@novatek/core/opcua/config.mjs";
import { attachOpcua } from "@novatek/core/opcua/attach.mjs";
import { sourceWord, tileHtml } from "../web/asset-views.js";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

let srv, base, js;
before(async () => {
  srv = createServer(createSystem({ seed: 7 }));
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
  js = (await (await fetch(base + "/app.js")).text()).replace(/\r\n/g, "\n");
});
after(() => srv.close());

// the pure renderer, lifted out of app.js with the page's own esc
const render = (o) => {
  const esc = js.slice(js.indexOf("const esc = "), js.indexOf("\n", js.indexOf("const esc = ")));
  const fn = js.slice(js.indexOf("const opcuaPanelHtml"), js.indexOf("\n};\n", js.indexOf("const opcuaPanelHtml")) + 3);
  return new Function(`${esc}\n${fn}\nreturn opcuaPanelHtml;`)()(o);
};
const text = (h) => h.replace(/<\/li>/g, "\n").replace(/<[^>]+>/g, "");

test("the panel is inside the console view", () => {
  const i = js.indexOf("  async console()");
  const view = js.slice(i, js.indexOf("\n  async ", i + 10));
  assert.ok(view.indexOf("opcuaPanelHtml(c.opcua)") > view.indexOf("view.innerHTML ="), "rendered inside the console view's markup");
  assert.ok(view.indexOf("opcuaPanelHtml(c.opcua)") < view.indexOf("bindMap(view)"));
  assert.ok(js.slice(js.indexOf("const opcuaPanelHtml"), i).includes('aria-label="Plant data link"'));
});

test("no new view method or menu item", async () => {
  const at4db28ec = "ask console overview refreshOverview map region refreshRegion assets plant board refreshPlant plantmodels asset work agents run rca proposals knowledge compliance ontology search object chat issues projects project procedures procedure mywork studio catalogue intakes audit".split(" ");
  assert.deepEqual([...js.matchAll(/^  async (\w+)\(/gm)].map((m) => m[1]), at4db28ec);
  const html = await (await fetch(base + "/")).text();
  assert.deepEqual([...html.matchAll(/data-nav="(\w+)"/g)].map((m) => m[1]), ["ask", "console", "plant", "work", "projects", "records", "agents"]);
  assert.ok((await (await fetch(base + "/sw.js")).text()).includes('"wwos-shell-v10"'));
});

test("not configured: one line, no link detail", () => {
  const h = render(null);
  assert.ok(h.includes("Plant data link · OPC UA, read only"));
  assert.ok(h.includes("No OPC UA server configured."));
  assert.ok(!h.includes("Link:"));
});

test("configured: pinned lines, state as a word, warnings only when there is something to warn about", () => {
  const o = { state: "reading", endpoint: "plc.local:4840", lastReadAt: null, mapped: 6, unmapped: 40, stale: 0, bad: 0, nextTryAt: null };
  let t = text(render(o));
  for (const s of ["Link: reading", "Last read: never", "Sensors mapped: 6 · not mapped: 40", "Stale: 0"]) assert.ok(t.includes(s), s);
  assert.ok(!t.includes("Bad quality") && !t.includes("Next try"));
  t = text(render({ ...o, state: "backing off", lastReadAt: "2026-12-11T08:00:00.000Z", stale: 2, bad: 1, nextTryAt: "2026-12-11T08:01:00.000Z" }));
  for (const s of ["backing off", "Last read: 2026-12-11T08:00:00.000Z", "Stale: 2", "Bad quality: 1", "Next try: 2026-12-11T08:01:00.000Z"]) assert.ok(t.includes(s), s);
  t = text(render({ ...o, lab: true, unencrypted: true }));
  assert.equal(t.split("lab: unencrypted").length - 1, 1, "said once, not twice");
  assert.ok(t.includes("Link: reading lab: unencrypted not for production"));
});

test("any lab mode warns, also with SignAndEncrypt", () => {
  const o = { state: "reading", lab: true, unencrypted: false, endpoint: "plc.local:4840", lastReadAt: null, mapped: 1, unmapped: 0, stale: 0, bad: 0, nextTryAt: null };
  const t = text(render(o));
  assert.ok(t.includes("Link: reading lab mode not for production"));
  assert.ok(!t.includes("unencrypted"));
  assert.ok(!text(render({ ...o, lab: false })).includes("not for production"));
});

test("backing off does not hide the unencrypted warning", () => {
  const o = { state: "backing off", lab: true, unencrypted: true, endpoint: "plc.local:4840", lastReadAt: null, mapped: 1, unmapped: 0, stale: 0, bad: 0, nextTryAt: "t" };
  const t = text(render(o));
  assert.ok(t.includes("backing off") && t.includes("lab: unencrypted"));
  assert.ok(!text(render({ ...o, lab: false, unencrypted: false })).includes("lab: unencrypted"));
});

test("every server string is escaped", () => {
  const h = render({ state: "<b>x</b>", endpoint: '"><img src=x>', lastReadAt: "<i>", mapped: "<u>", unmapped: 0, stale: 0, bad: 0, nextTryAt: null });
  assert.ok(!/<(b>x|img|i>|u>)/.test(h));
});

test("the console payload feeds the panel: null without OPC UA", async () => {
  const r = await fetch(base + "/api/console", { headers: { "x-acting-user": "P-001" } });
  assert.equal((await r.json()).opcua, null);
});

test("source words: synthetic or live OPC UA, and nothing at all when no source is sent", () => {
  assert.equal(sourceWord({ value: 1 }), "");
  assert.equal(sourceWord({ value: 1, source: "synthetic" }), "synthetic");
  assert.equal(sourceWord({ value: 1, source: "opcua" }), "live OPC UA");
  assert.equal(sourceWord({ source: "opcua" }), "live OPC UA (no current reading)");
  const s = { id: "S", name: "n", unit: "u", value: 1, alarmHi: null, alarmLo: null };
  const esc = (x) => String(x);
  assert.equal(tileHtml(s, [], esc).includes("synthetic"), false);
  assert.ok(tileHtml({ ...s, source: "synthetic" }, [], esc).includes(">synthetic<"));
});

test("every place a reading shows carries its source word", () => {
  const i = js.indexOf("  async console()");
  assert.ok(js.slice(i, js.indexOf("\n  async ", i + 10)).includes("${esc(v.name)}${srcTag(v)}"), "console train");
  assert.ok(js.includes("${esc(r.unit)}${srcTag(r)}"), "region site card");
  assert.ok(js.includes('${s.source ? `<div class="meta">${sourceWord(s)}</div>` : ""}'), "asset Telemetry tab, every sensor");
  assert.ok(!js.includes('m.sensors.some((x) => x.source === "opcua")'), "no longer only when the asset has an OPC UA sensor");
  assert.ok(js.includes('${o.sensors.some((s) => s.source) ? "Values" : "Live values"}') && js.includes("${esc(s.name)}${srcTag(s)}</span>"), "object page");
});

test("with OPC UA attached an unmapped sensor says synthetic on the asset, object and region payloads; without it, no source key", async () => {
  const MAP = new URL("../packages/packs/water/data/riverbend/opcua-map.csv", import.meta.url);
  const sys = createSystem({ seed: 7 });
  const { rows } = parseNodeMap(fs.readFileSync(MAP, "utf8"), sys.ont);
  const gw = createOpcuaGateway({ connect: async () => createFakeSession({ nodes: new Map(rows.map((r) => [r.nodeId, () => ({ value: 7 })])), clock: sys.tel.now }), rows, audit: sys.audit, endpoint: "opc.tcp://plc.local:4840", now: sys.tel.now, pollMs: 60000 });
  attachOpcua(sys.tel, gw); sys.opcua = gw;
  await gw.poll();
  const on = createServer(sys);
  await new Promise((r) => on.listen(0, r));
  try {
    const get = async (b, p) => (await fetch(b + p, { headers: { "x-acting-user": "P-001" } })).json();
    const onBase = `http://127.0.0.1:${on.address().port}`;
    const hlpA = sys.ont.list("Asset").find((x) => x.positionTag === "HLP-A").id;
    for (const b of [onBase, base]) {
      const configured = b === onBase;
      const m = await get(b, `/api/assets/${hlpA}/model`);
      assert.ok(m.sensors.length > 0);
      for (const s of m.sensors) assert.equal(s.source, configured ? "synthetic" : undefined, `${s.id} on the asset`);
      const o = await get(b, `/api/objects/${encodeURIComponent(hlpA)}`);
      for (const s of o.sensors) assert.equal(s.source, configured ? "synthetic" : undefined, `${s.id} on the object page`);
      const r = await get(b, "/api/region");
      const readings = r.sites.flatMap((x) => x.readings);
      assert.ok(readings.length > 0);
      for (const x of readings) assert.equal(x.source, configured ? "synthetic" : undefined, `${x.id} on the region card`);
      const c = await get(b, "/api/console");
      for (const pu of c.train) for (const v of pu.values) assert.ok(configured ? ["synthetic", "opcua"].includes(v.source) : !("source" in v), v.id);
    }
    const hlpB = sys.ont.list("Asset").find((x) => x.positionTag === "HLP-B").id;
    assert.equal((await get(onBase, `/api/assets/${hlpB}/model`)).sensors.find((s) => s.id === "SEN-HLP-B-vib_de").source, "opcua");
  } finally { await new Promise((r) => on.close(r)); }
});
