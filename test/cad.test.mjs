// The CAD card (Industrial Canvas plan 2b.7): the released model's DXF drawings as a black-on-white, .pid-scoped SVG.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cadSvg } from "../src/drawings/cad.mjs";
import { parseDxf } from "@novatek/core/ingest/dxf.mjs";
import { parseXml } from "../src/ingest/dexpi.mjs";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { currentPlantModel } from "../src/plant.mjs";

const dxf = (file) => readFileSync(new URL(`../packages/packs/water/data/drawings/${file}`, import.meta.url), "utf8");
const box = (svg) => svg.match(/viewBox="([^"]+)"/)[1].split(" ").map(Number);

let srv, base, sys;
before(async () => {
  sys = createSystem({ seed: 7 });
  srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());
const call = async (path, as = "P-001") => {
  const res = await fetch(base + path, { headers: { "x-acting-user": as } });
  return { status: res.status, json: await res.json() };
};
const released = () => currentPlantModel(sys.ont).sources.filter((s) => /\.dxf$/i.test(s.file));

test("each DXF in the released model renders well-formed, with bounds that hold every insert and vertex", () => {
  assert.deepEqual(released().map((s) => s.number), ["RB-GA-001", "RB-HP-001"]);
  for (const s of [...released(), { file: "RB-GA-001_B.dxf" }]) {
    const c = cadSvg(dxf(s.file)), d = parseDxf(dxf(s.file)), [x, y, w, h] = box(c.svg);
    assert.doesNotThrow(() => parseXml(c.svg), s.file);
    assert.ok([x, y, w, h].every(Number.isFinite) && w > 50 && h > 50 && w < 2000 && h < 2000, `${s.file}: ${[x, y, w, h]}`);
    const pts = [...d.inserts.map((i) => i.at), ...d.entities.flatMap((e) => e.points || (e.centre ? [e.centre] : []))];
    for (const [px, py] of pts) assert.ok(px >= x && px <= x + w && py >= y && py <= y + h, `${s.file}: ${px},${py} outside ${[x, y, w, h]}`);
    assert.match(c.svg, /class="pid cad"/);
    const rules = c.svg.match(/<style>([^<]*)<\/style>/)[1].split("}").filter((r) => r.trim()).flatMap((r) => r.split("{")[0].split(","));
    for (const sel of rules) assert.match(sel.trim(), /^\.pid\.cad\b/, `${sel} is not scoped to .pid`);
  }
});

test("tags named in the drawing carry data-tag: structures, machines and levels; lines carry data-line", () => {
  const ga = cadSvg(dxf("RB-GA-001_A.dxf")), hp = cadSvg(dxf("RB-HP-001_A.dxf"));
  for (const t of ["10UPA01", "RWP-A", "HLP-B", "15HFA01"]) assert.ok(ga.svg.includes(`data-tag="${t}"`), t);
  assert.ok(ga.drawn.includes("RWP-A") && ga.drawn.includes("10UPA01"));
  assert.ok(ga.svg.includes('data-line="RB-L-001"'));
  assert.match(ga.svg, /<g class="st" data-tag="10UPA01"[^>]*>(<path|<circle)/, "a structure's outline sits in its tagged group");
  assert.ok(hp.svg.includes('data-tag="10UBA01"') && hp.svg.includes("TWL 1486.77"));
  assert.deepEqual([ga.number, ga.rev, hp.number], ["RB-GA-001", "A", "RB-HP-001"]);
});

test("text is escaped", () => {
  const evil = dxf("RB-HP-001_A.dxf").replace("10UBA01", '<b x="1">&amp;</b>');
  const c = cadSvg(evil);
  assert.ok(!c.svg.includes("<b x="), "no markup from the drawing");
  assert.ok(c.svg.includes("&lt;b x=&quot;1&quot;&gt;&amp;amp;&lt;/b&gt;"));
  assert.doesNotThrow(() => parseXml(c.svg));
});

test("what the viewer may not see is left out: its structures, machines and the lines inside hidden zones", () => {
  const full = cadSvg(dxf("RB-GA-001_A.dxf")).svg, s = cadSvg(dxf("RB-GA-001_A.dxf"), { visible: (t) => !["16UHC01", "CHL-A", "CHL-B"].includes(t) }).svg;
  assert.ok(full.includes('data-tag="16UHC01"') && full.includes('data-tag="CHL-A"'));
  for (const t of ["16UHC01", "CHL-A", "CHL-B"]) assert.ok(!s.includes(t), `${t} leaked`);
  const cut = cadSvg(dxf("RB-GA-001_A.dxf"), { clip: () => [] }).svg;
  assert.ok(!cut.includes("data-line="), "a fully hidden line is not drawn");
});

test("GET /api/plant/cad lists the released DXF drawings; /:number draws at the viewer's level; unknown is 404", async () => {
  assert.deepEqual((await call("/api/plant/cad")).json.map((d) => d.number), ["RB-GA-001", "RB-HP-001"]);
  const mgr = (await call("/api/plant/cad/RB-GA-001")).json, capped = (await call("/api/plant/cad/RB-GA-001?level=technician")).json, tech = (await call("/api/plant/cad/RB-GA-001", "P-028")).json;
  assert.ok(mgr.svg.includes('data-tag="16UHC01"') && mgr.svg.includes('data-tag="CHL-A"'));
  for (const r of [capped, tech]) {
    assert.ok(!r.svg.includes("16UHC01") && !r.svg.includes("CHL-A"), "the chlorine house is above a technician");
    assert.ok(!("16UHC01" in r.tags));
  }
  assert.equal(capped.svg, tech.svg);
  assert.equal(mgr.tags["RWP-A"], "POS-RWP-A");
  for (const n of ["RB-PID-01", "RB-XX-999", "..%2FRB-GA-001_A.dxf"]) assert.equal((await call(`/api/plant/cad/${n}`)).status, 404, n);
});
