import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

let srv, base;
before(async () => { srv = createServer(createSystem({ seed: 7 })); await new Promise((r) => srv.listen(0, r)); base = `http://127.0.0.1:${srv.address().port}`; });
after(() => srv.close());

test("web assets are served with the right types", async () => {
  for (const [p, type] of [["/", "text/html"], ["/app.js", "javascript"], ["/twin.js", "javascript"], ["/styles.css", "text/css"], ["/fonts/Syne-Variable.woff2", "font/woff2"]]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get("content-type"), new RegExp(type), p);
  }
});

test("index wires the app, the nav and the three.js import map", async () => {
  const html = await (await fetch(base + "/")).text();
  for (const s of ['src="/app.js"', "three@0.160.0", 'id="role"', 'id="subnav"', 'id="prop-count"']) assert.ok(html.includes(s), s);
  assert.deepEqual([...html.matchAll(/data-nav="(\w+)"/g)].map((m) => m[1]), ["ask", "console", "plant", "work", "projects", "records", "agents"], "seven menu items");
});

test("lean nav: every page belongs to a section, so old links still land and light their menu item", async () => {
  const js = await (await fetch(base + "/app.js")).text();
  const pages = [...js.matchAll(/^  async (\w+)\(/gm)].map((m) => m[1]).filter((v) => !v.startsWith("refresh"));
  const block = js.slice(js.indexOf("const SECTIONS = ["), js.indexOf("const sectionOf"));
  const SECTIONS = new Function(`${block}; return SECTIONS;`)();
  for (const v of pages) assert.ok(SECTIONS.some((x) => x.tabs.some(([r]) => r === v) || x.also.includes(v)), `${v} has a section`);
  assert.ok(js.includes('if (!el) { location.replace("#/work"); return; }'), "#/issues lands on Work");
  assert.ok(js.includes('location.hash = `#/ask/${encodeURIComponent(q)}`'), "a question in the top bar opens Ask");
});

test("static files cannot escape the web folder", async () => {
  for (const p of ["/../package.json", "/%2e%2e/package.json", "/..%2fsrc/server.mjs"]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 404, p);
  }
});

test("every view the app routes to exists in app.js", async () => {
  const js = await (await fetch(base + "/app.js")).text();
  for (const v of ["overview", "console", "map", "assets", "asset", "work", "agents", "run", "proposals", "knowledge", "compliance", "ontology", "search", "object", "audit", "chat", "issues", "projects", "project", "procedures", "procedure", "mywork", "ask", "board"]) assert.ok(js.includes(`async ${v}(`), v);
});

test("three.js 0.160.0 is vendored: served locally, no CDN in the import map, addon imports resolve", async () => {
  const fs = await import("node:fs"), path = await import("node:path"), { fileURLToPath } = await import("node:url");
  const r = await fetch(base + "/vendor/three@0.160.0/three.module.js");
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /javascript/);
  assert.ok((await r.text()).includes("REVISION = '160'")); // read the body so the socket closes
  const html = await (await fetch(base + "/")).text();
  assert.ok(!html.includes("cdn.jsdelivr"));
  assert.ok(html.includes('"three": "/vendor/three@0.160.0/three.module.js"') && html.includes('"three/addons/": "/vendor/three@0.160.0/addons/"'));
  const root = new URL("../web/vendor/three@0.160.0/", import.meta.url);
  const addons = ["controls/OrbitControls.js", "renderers/CSS2DRenderer.js", "lines/Line2.js", "lines/LineMaterial.js", "lines/LineSegments2.js", "lines/LineSegmentsGeometry.js", "lines/LineGeometry.js", "utils/BufferGeometryUtils.js", "objects/Sky.js", "environments/RoomEnvironment.js"];
  for (const a of addons) {
    const file = new URL(`addons/${a}`, root);
    assert.ok(fs.existsSync(file), a);
    for (const [, spec] of fs.readFileSync(file, "utf8").matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      if (spec === "three") continue;
      assert.ok(fs.existsSync(path.resolve(path.dirname(fileURLToPath(file)), spec)), `${a} imports ${spec}`);
    }
  }
});

test("plant view: route, nav and module are wired", async () => {
  const html = await (await fetch(base + "/")).text();
  assert.ok(html.includes('data-nav="plant"'));
  const app = await (await fetch(base + "/app.js")).text();
  assert.ok(app.includes("async plant("));
  const r = await fetch(base + "/plant.js");
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /javascript/);
  const src = await r.text();
  for (const s of ["export function mountPlant", "flyTo", "highlight", "setMode", "setStates", "dispose", "forceContextLoss", "__plant"]) assert.ok(src.includes(s), s);
});

test("blueprint mode and the plant model review view are wired", async () => {
  const app = await (await fetch(base + "/app.js")).text();
  for (const s of ["async plantmodels(", "Show upstream", "Ingest received drawings", "Accept extracted", "release_plant_model"]) assert.ok(app.includes(s), s);
  const src = await (await fetch(base + "/plant.js")).text();
  for (const s of ["setMode(m)", "buildBlueprint", "LineSegments2", "setOption", "caption("]) assert.ok(src.includes(s), s);
});

test("final: blueprint labels hide outside blueprint; review grid buttons survive filtering", async () => {
  const src = await (await fetch(base + "/plant.js")).text();
  assert.ok(src.includes("for (const t of bp.tags) t.lab.visible = false"));
  const app = await (await fetch(base + "/app.js")).text();
  assert.ok(app.includes('$("#review").addEventListener("click", onGrid)'));
});

// ---------- Region view (Region design §6) ----------
test("region: Leaflet 1.9.4 is vendored with its licence and images, wired through the import map", async () => {
  const lic = await fetch(base + "/vendor/leaflet@1.9.4/LICENSE");
  assert.equal(lic.status, 200);
  assert.match(await lic.text(), /BSD/);
  const js = await fetch(base + "/vendor/leaflet@1.9.4/leaflet-src.esm.js");
  assert.match(js.headers.get("content-type"), /javascript/);
  assert.ok((await js.text()).includes('var version = "1.9.4"'));
  const png = await fetch(base + "/vendor/leaflet@1.9.4/images/layers.png");
  assert.equal(png.status, 200);
  assert.match(png.headers.get("content-type"), /image\/png/);
  await png.arrayBuffer();
  const html = await (await fetch(base + "/")).text();
  for (const s of ['"leaflet": "/vendor/leaflet@1.9.4/leaflet-src.esm.js"', 'href="/vendor/leaflet@1.9.4/leaflet.css"']) assert.ok(html.includes(s), s);
});

test("region: the view carries the 07:00 cards, honest labels, offline and Enter plant", async () => {
  const app = await (await fetch(base + "/app.js")).text();
  for (const s of ["async region(", "Since you left", "Today's supply risks", "index, not calibrated", "Mark seen"]) assert.ok(app.includes(s), s);
  const reg = await (await fetch(base + "/region.js")).text();
  for (const s of ["export function mountRegion", "basemap offline", "Enter plant", "synthetic works", "tile.openstreetmap.org"]) assert.ok(reg.includes(s), s);
});

test("final review (Region view): live refresh keeps focus and trails, panels read the latest data, Back restores layers", async () => {
  const app = await (await fetch(base + "/app.js")).text();
  for (const s of ["state.regionRefresh = async", "Date.now() - lastRefresh < 15000", "cur = await api(`/api/region${trails.length", "cur.detections.find", "cur.trackers.find", "focus(k, id, { fit: !restored })", "&l=${l}", "layers: layerState", 'k.replace(/^-/, "")', "if (det && layerState.grid) loadGrid(det.sceneId)"]) assert.ok(app.includes(s), s);
});

test("final review (Region view): every Since-you-left line acts, the index picker reloads the grid, demand and dates are shown", async () => {
  const app = await (await fetch(base + "/app.js")).text();
  for (const s of ['k === "project" || k === "issue"', 'k === "site"', '$("#gidx")?.addEventListener("change"', 'radar ? "vv"', "against demand", "short by", "out of service ${esc(x.from)} to ${esc(x.to)}", "d.operations"]) assert.ok(app.includes(s), s);
  const reg = await (await fetch(base + "/region.js")).text();
  for (const s of ["groups.focus.clearLayers()", "last seen ${ago(t.pingAt)}", "focus(f, { fit = true } = {})", "index, not calibrated`", "map.setView([t.lat, t.lon], CLUSTER_BELOW)"]) assert.ok(reg.includes(s), s);
});


test("harness and root cause: agent cards with switches and promotion; the report view; Find root cause", async () => {
  const app = await (await fetch(base + "/app.js")).text();
  for (const s of ["async rca(", "Find root cause", "data-tool-toggle", "data-agent-state", "Promote", "Demote", "data-spec"]) assert.ok(app.includes(s), s);
});

test("the studio, the IT catalogue and document review are on the console", async () => {
  const app = await (await fetch(base + "/app.js")).text(), html = await (await fetch(base + "/")).text();
  for (const x of ["async studio(", "async catalogue(", "async intakes(", "Rule, agent or person", "Start in shadow", "Suggested for you", "needs IT approval", "Claude is off", "data-sentence"]) assert.ok(app.includes(x), x);
  // reached through the Agents and Records sections' tabs
  assert.ok(html.includes('href="#/intakes"'));
  for (const x of ['["studio", "Studio"]', '["catalogue", "Permissions"]', '["intakes", "Documents"]']) assert.ok(app.includes(x), x);
});

test("browser walk (plan 3b): the document's review buttons fit beside it, and catalogue role boxes are readable", async () => {
  const app = await (await fetch(base + "/app.js")).text(), css = await (await fetch(base + "/styles.css")).text();
  assert.ok(app.includes('class="grid console intake-grid"'));
  for (const s of [".grid.console.intake-grid", ".intake-grid .panel", "#view table input"]) assert.ok(css.includes(s), s);
});

test("moving from one asset to another never keeps the last asset's Copilot session", async () => {
  const js = await (await fetch(base + "/app.js")).text();
  assert.match(js, /async asset\(arg\) \{\s*state\.copilot = null;/); // Phase D: the arg may carry a part
});

test("a Copilot answer reaches the figure, and an offered reading gets a button", async () => {
  const js = await (await fetch(base + "/app.js")).text();
  assert.match(js, /r\.lookHere[\s\S]{0,200}lightFigure/);
  assert.match(js, /r\.confirm/);
});

test("the board page script is served", async () => {
  const r = await fetch(base + "/board.js");
  assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /javascript/);
  assert.match(await r.text(), /export function mountBoard\(/);
});
test("board surface math: zoom keeps the point under the pointer, clamps to 0.25–2, Fit frames every card", async () => {
  const { zoomAt, fitView } = await import("../web/board.js");
  const z = zoomAt({ k: 1, tx: 0, ty: 0 }, 2, 100, 50);
  assert.deepEqual(z, { k: 2, tx: -100, ty: -50 });
  assert.equal(zoomAt({ k: 1, tx: 0, ty: 0 }, 9, 0, 0).k, 2);
  assert.equal(zoomAt({ k: 1, tx: 0, ty: 0 }, 0.01, 0, 0).k, 0.25);
  const f = fitView([{ x: 0, y: 0, w: 400, h: 200 }, { x: 600, y: 300, w: 400, h: 200 }], 1080, 580);
  assert.deepEqual([f.k, f.tx, f.ty], [1, 40, 40]);
  assert.deepEqual(fitView([], 800, 600), { k: 1, tx: 0, ty: 0 });
});
test("a sheet card selects the tags whose 3D id is in its ref", async () => {
  const { tagsFor } = await import("../web/board.js");
  assert.deepEqual(tagsFor({ "14UGE04": "PM-RB-A:STR-14UGE04", "HLP-B": "POS-HLP-B", "HLP-A": "POS-HLP-A" }, ["POS-HLP-B"]), ["HLP-B"]);
  assert.deepEqual(tagsFor({}, ["POS-HLP-B"]), []);
});
test("Open on canvas is offered from the drawer, the 3D panel and record pages", async () => {
  const js = await (await fetch(base + "/app.js")).text();
  assert.ok((js.match(/data-canvas=/g) || []).length >= 3);
  assert.match(js, /Boards about this/);
  assert.match(js, /\/api\/boards\?about=/);
});
test("the board menu raises only to levels above the board and up to the viewer", async () => {
  const { raiseLevels } = await import("../web/board.js");
  assert.deepEqual(raiseLevels("technician", "manager"), ["operator", "supervisor", "engineer", "manager"]);
  assert.deepEqual(raiseLevels("supervisor", "supervisor"), []);
  assert.deepEqual(raiseLevels("engineer", "technician"), []);
});
test("a trend card says where its values came from and over what window", async () => {
  const { provenance } = await import("../web/board.js");
  assert.equal(provenance({ source: "historian" }, "24h"), "Timebase Historian · synthetic tags · 24 h");
  assert.equal(provenance({ source: "wateros" }, "4h"), "WaterOS store · synthetic · 4 h");
  assert.equal(provenance({ source: "wateros", fallback: "timeout" }, "7d"), "WaterOS store · synthetic · 7 d (Historian unavailable: timeout)");
});
test("a window held at the replay end says so, on the trend card and on an assessment's input", async () => {
  const { provenance, inputLine } = await import("../web/board.js");
  const to = "2026-10-15T00:00:00.000Z";
  assert.equal(provenance({ source: "wateros", held: true, to }, "24h"), "WaterOS store · synthetic · 24 h to 2026-10-15 00:00 (replay end)");
  assert.equal(inputLine({ id: "SEN-1", window: "4h", source: "historian", held: true, to }), "SEN-1 · Timebase Historian · synthetic tags · 4 h to 2026-10-15 00:00 (replay end)");
  assert.equal(provenance({ source: "wateros", to }, "4h"), "WaterOS store · synthetic · 4 h", "a window at the clock names no end");
});
test("a clock tick re-reads a trend card: not while held at the replay end, at most once a minute from the Historian", async () => {
  const { trendDue } = await import("../web/board.js");
  const end = "2026-10-15T00:00:00.000Z";
  assert.equal(trendDue(undefined, end, 0), true, "never read yet");
  assert.equal(trendDue({ source: "wateros", at: 0 }, end, 10000), true);
  assert.equal(trendDue({ source: "historian", at: 0 }, end, 59999), false);
  assert.equal(trendDue({ source: "historian", at: 0 }, end, 60000), true);
  assert.equal(trendDue({ source: "wateros", held: true, to: end, at: 0 }, "2026-10-15T05:00:00.000Z", 1e9), false, "held, the anchor has not moved");
  assert.equal(trendDue({ source: "wateros", held: true, to: end, at: 0 }, "2026-10-14T06:00:00.000Z", 1), true, "the clock went back behind the anchor");
});
test("a Historian fallback reply is re-read at most once a minute; a Position record offers Assess via its asset", async () => {
  const { trendDue, canAssess } = await import("../web/board.js");
  const fb = { at: 0, source: "wateros", fallback: "timeout", held: false };
  assert.equal(trendDue(fb, "2026-10-14T06:00", 30000), false);
  assert.equal(trendDue(fb, "2026-10-14T06:00", 60000), true);
  assert.equal(trendDue({ at: 0, source: "wateros", held: false }, "2026-10-14T06:00", 1), true);
  const pos = (asset) => ({ object: { id: "POS-HLP-B", type: "Position" }, links: asset ? [{ rel: "INSTALLED_AT", dir: "in", other: { id: "AST-85704", type: "Asset" } }] : [] });
  assert.deepEqual([canAssess(pos(true)), canAssess(pos(false))], [true, false]);
  assert.equal(canAssess({ object: { id: "PM-RB-A:MCH-HLP-B", type: "MachinePlacement", positionId: "POS-HLP-B" }, links: [] }), true);
  assert.equal(canAssess({ object: { id: "WO-26043", type: "WorkOrder" }, links: [] }), false);
});
test("a spec card's band state is bandCheck's, and out of band says so in words", async () => {
  const { bandState } = await import("../web/board.js");
  const { bandCheck } = await import("../src/functions.mjs");
  const s = { lo: 110, hi: 110.035, unit: "mm", measure: "DE bore diameter" };
  for (const v of [109.9, 110, 110.02, 110.035, 110.05]) {
    const c = bandCheck({ band: s }, v), st = bandState(s, v);
    assert.equal(st.state, c.inBand ? "in" : "out", String(v));
    assert.equal(st.text, c.inBand ? "within band" : `outside band: ${c.by} mm ${c.side}`, String(v));
  }
  assert.equal(bandState(s, null).state, "none");
});
test("the add dialogs offer only what the card can hold", async () => {
  const { canPick } = await import("../web/board.js");
  assert.ok(canPick("spec", { type: "Asset" }) && !canPick("spec", { type: "Position" }) && !canPick("spec", { type: "Asset", audience: ["P-1"] }));
  assert.ok(canPick("record", { type: "WorkOrder" }) && !canPick("record", { type: "Board" }));
  for (const type of ["Person", "Competency", "Presence", "Participant", "Feedback", "BoardComment"]) assert.ok(!canPick("record", { type }), type);
});
test("+ 3D offers plant items only", async () => {
  const { canPick } = await import("../web/board.js");
  for (const type of ["Asset", "Position", "MachinePlacement", "Structure"]) assert.ok(canPick("model3d", { type }), type);
  for (const type of ["Person", "WorkOrder", "Sensor"]) assert.ok(!canPick("model3d", { type }), type);
  assert.ok(!canPick("model3d", { type: "Asset", audience: ["P-1"] }));
});
// phase 2b.6: assessment cards and Show on board
test("Assess offers only the kinds that fit: an asset, a filter, a sensor; a position resolves to its installed asset", async () => {
  const { assessKinds, subjectId } = await import("../web/board.js");
  assert.deepEqual(assessKinds({ type: "Asset", assetClass: "Horizontal split-case pump" }), ["rca", "failure_risk", "band_check", "consequence"]);
  assert.deepEqual(assessKinds({ type: "Asset", assetClass: "Rapid gravity filter" }), ["rca", "band_check", "breakthrough_risk", "consequence"]);
  assert.deepEqual(assessKinds({ type: "Sensor" }), ["anomaly"]);
  for (const type of ["Structure", "WorkOrder", "Position"]) assert.deepEqual(assessKinds({ type }), [], type);
  assert.equal(subjectId({ object: { id: "AST-1", type: "Asset" }, links: [] }), "AST-1");
  assert.equal(subjectId({ object: { id: "POS-HLP-B", type: "Position" }, links: [{ rel: "HAS_GEOMETRY", dir: "out", other: { id: "GEO-1", type: "Geometry" } }, { rel: "INSTALLED_AT", dir: "in", other: { id: "AST-85704", type: "Asset" } }] }), "AST-85704");
  assert.equal(subjectId({ object: { id: "PM-RB-A:STR-14UGE04", type: "Structure" }, links: [] }), null);
});
test("an assessment card shows its verdict, numbers, inputs with source and window, what it lacked, the RCA draft and who ran it", async () => {
  const { assessHtml, inputLine } = await import("../web/board.js");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const r = { kind: "rca", subjectId: "AST-85704", verdict: "<img src=x> wear: wear cause, weight 0.6", numbers: { causes: 2, topWeight: 0.6123, drivers: ["vib high", "temp"] },
    inputs: [{ id: "SEN-HLP-B-vib_de", window: "24h", source: "historian" }], evidence: { tags: ["HLP-B"], sensors: ["SEN-HLP-B-vib_de"] },
    lacking: ["a bearing temperature on <HLP-B>"], draftId: "DRF-1\"x", by: "P-001", at: "2026-11-19T10:00:00Z" };
  const h = assessHtml(r, esc);
  assert.ok(!h.includes("<img") && h.includes("&lt;img src=x&gt; wear"), "escaped");
  assert.match(h, /class="bverdict"/);
  assert.match(h, /top weight<\/dt><dd>0\.612<\/dd>/);
  assert.match(h, /drivers<\/dt><dd>vib high; temp<\/dd>/);
  assert.ok(h.includes("SEN-HLP-B-vib_de · Timebase Historian · synthetic tags · 24 h"));
  assert.ok(h.includes("a bearing temperature on &lt;HLP-B&gt;"));
  assert.ok(h.includes('href="#/object/DRF-1%22x"'));
  assert.ok(h.includes("by P-001 · 2026-11-19 10:00"));
  assert.ok(!assessHtml({ ...r, lacking: undefined, draftId: undefined }, esc).includes("Lacking"));
  assert.equal(inputLine({ id: "RDG-1", window: "latest", source: "field", at: "2026-11-19T07:05:00Z" }), "RDG-1 · field record · synthetic · latest · 2026-11-19 07:05");
  assert.equal(inputLine({ id: "SEN-1", window: "4h", source: "wateros", fallback: "timeout" }), "SEN-1 · WaterOS store · synthetic · 4 h (Historian unavailable: timeout)");
  assert.equal(inputLine({ id: "SPC-1", window: null, source: "spec" }), "SPC-1 · spec band · synthetic");
});
test("Show on board offers each cited sensor's trend and the asset's spec when they are not on the board", async () => {
  const { missingEvidence } = await import("../web/board.js");
  const r = { kind: "failure_risk", subjectId: "AST-85704", evidence: { tags: ["HLP-B"], sensors: ["SEN-a", "SEN-b"] } };
  const cards = [{ kind: "trend", ref: { ids: ["SEN-a"] } }, { kind: "record", ref: { ids: ["AST-85704"] } }];
  assert.deepEqual(missingEvidence(r, cards).map((m) => [m.kind, m.ref.ids[0]]), [["trend", "SEN-b"], ["spec", "AST-85704"]]);
  assert.deepEqual(missingEvidence(r, [...cards, { kind: "trend", ref: { ids: ["SEN-b"] } }, { kind: "spec", ref: { ids: ["AST-85704"] } }]), []);
  assert.deepEqual(missingEvidence({ kind: "anomaly", subjectId: "SEN-a", evidence: { tags: [], sensors: ["SEN-a"] } }, []).map((m) => m.kind), ["trend"], "a sensor subject has no spec");
});
test("a new card lands in a free spot, not on top of another card", async () => {
  const { freeSpot } = await import("../web/board.js");
  const cards = [{ x: 0, y: 0, w: 660, h: 440 }, { x: 700, y: 0, w: 340, h: 200 }];
  const at = freeSpot(cards, { x: 100, y: 100, w: 660, h: 440 });
  assert.ok(!cards.some((c) => at.x < c.x + c.w && c.x < at.x + 660 && at.y < c.y + c.h && c.y < at.y + 440), JSON.stringify(at));
  assert.deepEqual(freeSpot([], { x: 5, y: 6, w: 10, h: 10 }), { x: 5, y: 6 });
});
// review fixes 2b: provenance on every card (spec §6.10), wheel over a scrolling card, spec refreshes
test("every card kind names its source, and synthetic data says so", async () => {
  const { cardSource } = await import("../web/board.js");
  const { disclosureFor } = await import("@novatek/server/server.mjs");
  const cases = {
    record: [cardSource("record"), /WaterOS record/],
    model3d: [cardSource("model3d", { disclosure: disclosureFor("B") }), /plant model rev B/],
    "model3d before the plant loads": [cardSource("model3d"), /plant model/],
    sheet: [cardSource("sheet", { number: "RB-PID-08", rev: "C" }), /RB-PID-08 rev C/],
    cad: [cardSource("cad", { number: "RB-GA-01", rev: "A" }), /RB-GA-01 rev A/],
    spec: [cardSource("spec", { sources: ["KSB datasheet (2026-01-02)"] }), /KSB datasheet \(2026-01-02\).*bands.*readings: WaterOS field records/],
    "spec, no source": [cardSource("spec", { sources: [] }), /none on record/],
    trend: [cardSource("trend", { t: { source: "historian" }, win: "4h" }), /Timebase Historian/],
  };
  for (const [k, [text, src]] of Object.entries(cases)) { assert.match(text, src, k); assert.match(text, /synthetic/i, k); }
  assert.match(cardSource("spec", { sources: [] }), /bands[^·]*synthetic · readings[^·]*· synthetic/, "bands and readings each say synthetic");
});
test("the live 3D view can give a still, and a figure card names its source", async () => {
  assert.match(await (await fetch(base + "/plant.js")).text(), /still\(maxWidth = 640\)/);
  const { cardSource, canPick } = await import("../web/board.js");
  assert.equal(cardSource("figure"), "Anatomy figure · template drawing, not the OEM's · synthetic");
  assert.equal(canPick("figure", { type: "Asset" }), true);
  assert.equal(canPick("figure", { type: "WorkOrder" }), false);
});
test("the wheel scrolls a card that can scroll that way, and zooms the board otherwise", async () => {
  const { canScroll } = await import("../web/board.js");
  const n = (top, left = 0) => ({ scrollTop: top, clientHeight: 100, scrollHeight: 300, scrollLeft: left, clientWidth: 100, scrollWidth: 100 });
  assert.ok(canScroll(n(0), 0, 10) && !canScroll(n(0), 0, -10));
  assert.ok(canScroll(n(200), 0, -10) && !canScroll(n(200), 0, 10));
  assert.ok(!canScroll({ ...n(0), scrollHeight: 100 }, 0, 10), "nothing to scroll");
  assert.ok(canScroll({ ...n(0), scrollWidth: 400 }, 10, 0) && !canScroll({ ...n(0), scrollWidth: 400 }, -10, 0));
});
test("a spec or reading change refreshes only the spec card of its asset", async () => {
  const { specHit } = await import("../web/board.js");
  const spec = { kind: "spec", ref: { ids: ["AST-1"] } };
  assert.ok(specHit({ type: "Reading", assetId: "AST-1" }, spec));
  assert.ok(!specHit({ type: "Reading", assetId: "AST-2" }, spec));
  assert.ok(specHit({ type: "Spec" }, spec), "no asset on the event: refresh to be safe");
  assert.ok(!specHit({ type: "WorkOrder", assetId: "AST-1" }, spec));
  assert.ok(!specHit({ type: "Reading", assetId: "AST-1" }, { kind: "record", ref: { ids: ["AST-1"] } }));
});
// phase 3.7: arrows between cards
test("an arrow runs edge to edge between two cards", async () => {
  const { arrowLine } = await import("../web/board.js");
  const l = arrowLine({ x: 0, y: 0, w: 100, h: 100 }, { x: 300, y: 0, w: 100, h: 100 });
  assert.deepEqual([l.x1, l.y1, l.x2, l.y2, l.mx], [100, 50, 300, 50, 200]);
  const d = arrowLine({ x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 400, w: 100, h: 100 });
  assert.deepEqual([d.y1, d.y2], [100, 400]);
  const g = arrowLine({ x: 0, y: 0, w: 100, h: 100 }, { x: 400, y: 200, w: 100, h: 100 }); // shallow diagonal: leaves by the side edge
  assert.deepEqual([g.x1, g.y1, g.x2, g.y2, g.mx, g.my], [100, 75, 400, 225, 250, 150]);
  const s = arrowLine({ x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 0, w: 100, h: 100 });
  assert.ok([s.x1, s.y1, s.x2, s.y2].every(Number.isFinite), "same centre: no NaN");
});
test("an arrow names both ends and its label, for its aria-label and History", async () => {
  const { arrowName } = await import("../web/board.js");
  assert.equal(arrowName({ label: "feeds" }, "Sheet RB-PID-08", "Trend · SEN-1"), "Arrow from Sheet RB-PID-08 to Trend · SEN-1: feeds");
  assert.equal(arrowName({ label: null }, "A", "B"), "Arrow from A to B");
});
// phase 3.8: comments, @mentions, my notifications
const escT = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
test("mention helpers find, insert and keep the people picked", async () => {
  const { mentionAt, insertMention, mentionsIn } = await import("../web/board-comments.js");
  assert.deepEqual(mentionAt("see @nom", 8), { q: "nom", start: 4 });
  assert.equal(mentionAt("mail a@b", 8), null);
  assert.equal(mentionAt("@nom\nx", 6), null);
  assert.deepEqual(mentionAt("@", 1), { q: "", start: 0 });
  assert.equal(mentionAt("see @nom now", 12), null, "the caret has left the word");
  assert.equal(mentionAt(`@${"x".repeat(31)}`, 32), null, "a word of at most 30 characters");
  assert.deepEqual(insertMention("see @nom", 4, 8, "Nomsa Dlamini"), { text: "see @Nomsa Dlamini ", caret: 19 });
  assert.deepEqual(insertMention("a @we b", 2, 5, "Werner Jacobs"), { text: "a @Werner Jacobs  b", caret: 17 });
  const picked = new Map([["Nomsa Dlamini", "P-028"], ["Werner Jacobs", "P-008"]]);
  assert.deepEqual(mentionsIn("ask @Nomsa Dlamini today", picked), ["P-028"]);
  assert.deepEqual(mentionsIn("Nomsa Dlamini, no @", picked), [], "a name without its @ is not a mention");
});
test("a comment renders escaped, with its mentions in bold and where it is", async () => {
  const { commentHtml, whereOf } = await import("../web/board-comments.js");
  const board = { cards: [{ id: "c1", kind: "note" }], archived: [{ item: { id: "c2", kind: "note" } }, { item: { id: "a1", from: "c1", to: "c2" } }] };
  const lbl = (c) => `Card ${c.id}`;
  assert.equal(whereOf({ cardId: null }, board, lbl), "on the board");
  assert.equal(whereOf({ cardId: "c1" }, board, lbl), "on Card c1");
  assert.equal(whereOf({ cardId: "c2" }, board, lbl), "on an archived card");
  assert.equal(whereOf({ cardId: "c9" }, board, lbl), "on a removed card");
  const c = { id: "BCM-1", authorId: "P-008", authorName: "<img src=x onerror=alert(1)>", text: "hi @Nomsa Dlamini <script>x</script>", mentions: ["P-028"], at: "2026-11-19T08:30:00Z" };
  const html = commentHtml(c, { esc: escT, names: new Map([["P-028", "Nomsa Dlamini"]]), where: "on Card c1", removable: true });
  assert.ok(!html.includes("<img") && !html.includes("<script>"), html);
  assert.match(html, /&lt;img src=x/);
  assert.match(html, /<b>@Nomsa Dlamini<\/b> &lt;script&gt;/);
  assert.match(html, /on Card c1/);
  assert.match(html, /data-rmcm="BCM-1"/);
  assert.doesNotMatch(commentHtml(c, { esc: escT, names: new Map(), where: "", removable: false }), /data-rmcm|<b>@/, "no Remove; an unknown mention is plain text");
});
test("my notifications list escaped, linking a board, an asset or a procedure to its page (Phase C) and anything else to its record", async () => {
  const { notificationsHtml } = await import("../web/board-comments.js");
  const html = notificationsHtml([
    { id: "NTF-2", message: 'Werner mentioned you on the board "<b>x</b>"', aboutId: "BRD-1", aboutType: "Board", at: "2026-11-19T09:00:00Z" },
    { id: "NTF-1", message: "Pump due", aboutId: "AST 1", aboutType: "Asset", at: "2026-11-18T09:00:00Z" },
    { id: "NTF-3", message: "Due", aboutId: "WO 1", aboutType: "WorkOrder", at: "2026-11-18T08:00:00Z" },
    { id: "NTF-0", message: "Plain", aboutId: null, aboutType: null, at: "2026-11-17T09:00:00Z" }], escT);
  assert.match(html, /href="#\/board\/BRD-1"/);
  assert.match(html, /href="#\/asset\/AST%201"/);
  assert.match(html, /href="#\/object\/WO%201"/);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.ok(!html.includes("<b>x"), html);
  assert.match(html, /Plain/);
  assert.match(notificationsHtml([], escT), /No notifications/);
});
test("My work lists notifications", async () => {
  const js = await (await fetch(base + "/app.js")).text();
  assert.match(js, /\/api\/me\/notifications/); assert.match(js, /Notifications/);
  const r = await fetch(base + "/board-comments.js");
  assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /javascript/);
});
test("a presenter's view frames the same board area on any screen", async () => {
  const { viewCentre, fromCentre } = await import("../web/board.js");
  const c = viewCentre({ k: 0.5, tx: 100, ty: 40 }, 1200, 800);
  assert.deepEqual(c, { cx: 1000, cy: 720, k: 0.5 });
  assert.deepEqual(viewCentre(fromCentre(c, 1920, 1080), 1920, 1080), c);
  assert.deepEqual(fromCentre(c, 1920, 1080), { k: 0.5, tx: 460, ty: 180 }, "the centre lands mid-screen on a larger one");
});
test("presence avatars: initials as text, names escaped, the presenter marked in words, then +N", async () => {
  const { avatarsHtml } = await import("../web/board.js");
  const people = [{ id: "P-008", name: "Werner Jacobs" }, { id: "P-001", name: "Precious Sithole" }, { id: "P-9", name: "<img src=x onerror=alert(1)>" }];
  const html = avatarsHtml(people, "P-001", escT);
  assert.ok(!html.includes("<img"), html);
  assert.match(html, /aria-label="&lt;img src=x onerror=alert\(1\)&gt;"/);
  assert.match(html, /aria-label="Precious Sithole"[^>]*>PS<\/span><span class="bav-pres">presenting<\/span>/, "the presenter goes first, named presenting in text");
  assert.ok(html.indexOf("PS") < html.indexOf("WJ"), "presenter first");
  assert.match(html, /title="Werner Jacobs"/);
  const many = Array.from({ length: 9 }, (_, i) => ({ id: `P-${i}`, name: `Person ${i}` }));
  const h2 = avatarsHtml(many, null, escT);
  assert.equal((h2.match(/class="bav"/g) || []).length, 6, "six circles");
  assert.match(h2, />\+3</);
  assert.match(h2, /aria-label="3 more: Person 6, Person 7, Person 8"/);
  assert.doesNotMatch(h2, /presenting/);
  assert.equal(avatarsHtml([], null, escT), "");
});
test("undo inverts my own ops; deletes and level raises are not undoable", async () => {
  const { inverseOp, redoOf, createUndo } = await import("../web/undo.js");
  const card = { id: "c1", kind: "note", ref: { ids: [] }, x: 0, y: 0, w: 260, h: 180, opts: { text: "old" } };
  const before = { title: "T", cards: [card], arrows: [], cardSeq: 1, arrowSeq: 0 }, after = { ...before, cardSeq: 2, arrowSeq: 1 };
  assert.deepEqual(inverseOp(before, { op: "move_card", id: "c1", x: 9, y: 9, w: 260, h: 180 }, after), { op: "move_card", id: "c1", x: 0, y: 0, w: 260, h: 180 });
  assert.deepEqual(inverseOp(before, { op: "note_text", id: "c1", text: "new" }, after), { op: "note_text", id: "c1", text: "old" });
  assert.deepEqual(inverseOp(before, { op: "add_card", card: {} }, after), { op: "archive_card", id: "c2" });
  assert.deepEqual(redoOf({ op: "add_card", card: {} }, after), { op: "restore_card", id: "c2" });
  assert.deepEqual(inverseOp(before, { op: "add_arrow", from: "c1", to: "c2" }, after), { op: "archive_arrow", id: "a1" });
  assert.deepEqual(inverseOp(before, { op: "set_title", title: "U" }, after), { op: "set_title", title: "T" });
  for (const o of ["delete_card", "delete_arrow", "set_level"]) assert.equal(inverseOp(before, { op: o, id: "c1" }, after), null, o);
  const u = createUndo(2);
  u.push({ undo: 1, redo: 2 }); u.push({ undo: 3, redo: 4 }); u.push({ undo: 5, redo: 6 });
  assert.deepEqual([u.undo().undo, u.undo().undo, u.undo()], [5, 3, null]);
  assert.equal(u.redo().redo, 4); u.push({ undo: 7, redo: 8 }); assert.equal(u.canRedo(), false);
});
test("undo: every undoable op has its inverse, redo of an add is a restore, and a refused step is dropped", async () => {
  const { inverseOp, redoOf, createUndo } = await import("../web/undo.js");
  const cards = [{ id: "c1", kind: "note", x: 0, y: 0, w: 260, h: 180, opts: {} }, { id: "c3", kind: "model3d", x: 0, y: 0, w: 660, h: 440, opts: {} }, { id: "c4", kind: "trend", ref: { ids: ["S1"] }, x: 0, y: 0, w: 340, h: 200 }];
  const before = { title: "T", cards, arrows: [], cardSeq: 4, arrowSeq: 2 }, after = { ...before, cardSeq: 4, arrowSeq: 3 };
  assert.deepEqual(inverseOp(before, { op: "note_text", id: "c1", text: "x" }, after), { op: "note_text", id: "c1", text: "" }, "no text yet is empty");
  assert.deepEqual(inverseOp(before, { op: "archive_card", id: "c1", reason: "r" }, after), { op: "restore_card", id: "c1" });
  assert.deepEqual(inverseOp(before, { op: "restore_card", id: "c9" }, after), { op: "archive_card", id: "c9" });
  assert.deepEqual(inverseOp(before, { op: "set_card_view", id: "c3", view: "blueprint" }, after), { op: "set_card_view", id: "c3", view: "physical" });
  assert.deepEqual(inverseOp(before, { op: "set_card_window", id: "c4", window: "7d" }, after), { op: "set_card_window", id: "c4", window: "24h" });
  assert.deepEqual(inverseOp(before, { op: "archive_arrow", id: "a2" }, after), { op: "restore_arrow", id: "a2" });
  assert.deepEqual(inverseOp(before, { op: "restore_arrow", id: "a2" }, after), { op: "archive_arrow", id: "a2" });
  assert.deepEqual(redoOf({ op: "add_arrow", from: "c1", to: "c3" }, after), { op: "restore_arrow", id: "a3" });
  const mv = { op: "move_card", id: "c1", x: 5, y: 5, w: 260, h: 180 };
  assert.equal(redoOf(mv, after), mv, "anything else redoes as itself");
  assert.equal(inverseOp(before, { op: "move_card", id: "c9", x: 0, y: 0, w: 1, h: 1 }, after), null, "a card I never held has no inverse");
  for (const o of ["close", "reopen", "comment_on_board", "assess", undefined]) assert.equal(inverseOp(before, { op: o }, after), null, String(o));
  const u = createUndo();
  for (let i = 0; i < 60; i++) u.push({ undo: i, redo: i });
  let n = 0; while (u.undo()) n++;
  assert.equal(n, 50, "50 steps deep");
  const s = u.redo(); u.drop(s);
  assert.equal(u.canUndo(), false, "a refused redo is gone from both stacks");
  assert.equal(u.redo().undo, 11);
  u.clear(); assert.deepEqual([u.canUndo(), u.canRedo()], [false, false]);
});
// phase 4.9: chat and answer cards, the agent's source line, Add to board
test("an answer card escapes its text, marks its citations, and offers Add to board only for what is not yet a card", async () => {
  const { answerHtml, citeAdd, cardSource } = await import("../web/board.js");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const card = { id: "c7", kind: "answer", ref: { ids: ["SEN-HLP-B-vib_de"] }, opts: { question: "Why <b>?", text: "DE <script>x</script> [SEN-HLP-B-vib_de] [BRD-00001#conclusion] [withheld]",
    citations: [{ id: "SEN-HLP-B-vib_de", label: "DE vibration" }, { id: "BRD-00001#conclusion", label: "HLP-B" }], model: null, level: "technician", by: "P-028", at: "2026-10-14T06:00:00.000Z" } };
  const h = answerHtml(card, { esc, nameOf: () => "Nomsa Dlamini", cards: [card] });
  assert.ok(!h.includes("<script>") && !h.includes("<b>?") && h.includes("Asked by Nomsa Dlamini"));
  assert.match(h, /data-addcite="SEN-HLP-B-vib_de"/);
  assert.match(h, /href="#\/board\/BRD-00001"/);
  assert.ok(!/data-addcite="BRD-/.test(h));
  assert.match(h, /<span class="bcite" title="SEN-HLP-B-vib_de">\[[^\]]+\]<\/span>/);
  assert.ok(!/<span class="bcite"[^>]*>\[withheld\]/.test(h), "only cited ids are marked as cites");
  assert.ok(h.includes('href="#/object/SEN-HLP-B-vib_de"'));
  assert.deepEqual([citeAdd("SEN-RAW-turb@2026-10-14T05:00Z..2026-10-14T06:00Z", []), citeAdd("BCM-00002", []), citeAdd("SEN-HLP-B-vib_de", [{ kind: "trend", ref: { ids: ["SEN-HLP-B-vib_de"] } }])], ["SEN-RAW-turb", null, null]);
  // a stored answer or snapshot's level rises with a board it quotes, so a cite of one is never added as a card
  assert.deepEqual([citeAdd("ANS-7", []), citeAdd("PSN-PRJ-CL4-2", [])], [null, null]);
  assert.equal(cardSource("answer", { model: null, level: "technician" }), "Site Agent · deterministic brief (Claude off) · answered at technician");
  assert.equal(cardSource("answer", { model: "claude-opus-5-5", level: "supervisor" }), "Site Agent · Claude claude-opus-5-5 · answered at supervisor");
  // a model-made cite id or label can't break out of its attribute or link anywhere but an object page
  const odd = answerHtml({ ...card, opts: { ...card.opts, question: null, citations: [{ id: 'X"><img src=x>', label: "<i>l</i>" }, { id: "BCM-00002", label: "c" }] } }, { esc, nameOf: String, cards: [] });
  assert.ok(!odd.includes("<img") && !odd.includes("<i>l"), odd);
  assert.ok(odd.includes('href="#/object/X%22%3E%3Cimg%20src%3Dx%3E"'), odd);
  assert.ok(!/href="[^"]*BCM-/.test(odd), "a comment cite links nowhere");
});
test("a chat card shows its turns escaped, what each put on the board, and every agent card says where it came from", async () => {
  const { chatHtml, agentSource } = await import("../web/board.js");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const turn = { question: "Chart <i>it</i>", text: "Turbidity <img> [SEN-RAW-turb]", citations: [{ id: "SEN-RAW-turb", label: "Raw-water turbidity" }], model: null, level: "technician", by: "P-028", at: "2026-10-14T06:00:00.000Z", commentId: null, made: ["c8", "c9", "c10"] };
  const chat = { id: "c7", kind: "chat", ref: { ids: [] }, opts: { turns: [turn] } };
  const trend = { id: "c8", kind: "trend", ref: { ids: ["SEN-RAW-turb"], window: "7d" }, opts: { agent: { model: null, from: ["SEN-RAW-turb"], chatId: "c7" } } };
  const h = chatHtml(chat, { esc, nameOf: () => "Nomsa Dlamini", cards: [chat, trend], archived: ["c9"] });
  assert.ok(!h.includes("<img>") && !h.includes("<i>it") && h.includes("Nomsa Dlamini asked:"));
  assert.match(h, /role="log"/);
  assert.match(h, /data-goto="c8"/);
  assert.ok(h.includes("c9 (archived)") && h.includes("c10 (removed)") && h.includes("06:00 · Site Agent · deterministic brief (Claude off) · answered at technician"));
  assert.ok(!/data-addcite="SEN-RAW-turb"/.test(h));   // the trend it made already shows it
  assert.match(chatHtml({ ...chat, opts: { turns: [] } }, { esc, nameOf: String, cards: [], archived: [] }), /Ask the Site Agent about this board below\./);
  assert.deepEqual([agentSource(trend.opts.agent), agentSource({ model: "claude-opus-5-5", from: [] }), agentSource(undefined)],
    ["Site Agent · deterministic brief (Claude off) · from SEN-RAW-turb", "Site Agent · Claude claude-opus-5-5 · from the board", ""]);
});
// phase 4.10: the chat card's ask form, @agent, the conclusion draft, names in History, Open on canvas
test("the chat card's form says how many asks are left, what leaves the site, and what a turn put on the board; History names people", async () => {
  const { asksLeftText, noticeFor, madeText } = await import("../web/board-agent.js");
  assert.equal(asksLeftText({ left: 28, limit: 30 }), "28 of 30 asks left today");
  assert.equal(asksLeftText({ left: 0, limit: 30 }), "No asks left today; more tomorrow.");
  assert.equal(noticeFor(true), "Asking sends this board's text to Claude, outside South Africa (POPIA s72).");
  assert.equal(noticeFor(false), "Claude is off here: answers come from the works' own records, and nothing leaves the site.");
  assert.deepEqual([madeText([], []), madeText(["c8", "c9"], [{ id: "c8", kind: "trend" }, { id: "c9", kind: "answer" }])], ["", "Put on the board: trend c8, answer c9"]);
  assert.equal(madeText(["c8", "c12"], [{ id: "c8", kind: "trend" }]), "Put on the board: trend c8", "only the live cards found");
  assert.equal(madeText(["c8"], [{ id: "c8", kind: "model3d" }], { model3d: "3D" }), "Put on the board: 3D c8", "board.js passes its badges");
  assert.doesNotMatch(await (await fetch(base + "/board-agent.js")).text(), /from "\.\/board\.js"/, "no import cycle with board.js");
  const { archivedMeta } = await import("../web/board.js");
  assert.equal(archivedMeta({ by: "P-028", at: "2026-10-14T06:00:00.000Z", reason: "done" }, (id) => ({ "P-028": "Nomsa Dlamini" })[id] ?? id), "archived by Nomsa Dlamini · 2026-10-14 06:00 · done");
  assert.equal(archivedMeta({ by: "P-9", at: "2026-10-14T06:00:00.000Z" }, (id) => id), "archived by P-9 · 2026-10-14 06:00");
  const js = await (await fetch(base + "/board.js")).text();
  assert.match(js, /data-b="chat"/);
  assert.match(js, /Draft with the agent/);
  const cm = await (await fetch(base + "/board-comments.js")).text();
  assert.match(cm, /Type @agent to ask the Site Agent\./);
  const app = await (await fetch(base + "/app.js")).text();
  assert.match(app, /async rca\(id\)[\s\S]*?data-canvas/);
  assert.match(app, /async project\(id\)[\s\S]*?data-canvas/);
  assert.equal((await fetch(base + "/board-agent.js")).status, 200);
});

test("on a board, a primary button (Ask, Post) is white on blue, and a click on the empty surface leaves the text field", async () => {
  const css = await (await fetch(base + "/styles.css")).text();
  assert.match(css, /:is\(\.board-main, \.board-dlg\) \.btn\.primary \{ color: #ffffff; \}/); // #0f172a on #1d4ed8 was 2.7:1
  const js = await (await fetch(base + "/board.js")).text();
  assert.match(js, /if \(bg && typing\(document\.activeElement\)\) document\.activeElement\.blur\(\);/); // else Ctrl+Z after + Chat undoes typing, not the add
});
test("a reply marks a cite written in any case or form, alone or in a bracket of several", async () => {
  const { answerHtml } = await import("../web/board.js");
  const html = answerHtml({ opts: { text: "see [brd-12@C7, SEN-X] and [BRD-12#c7;SEN-X] and [withheld]", citations: [{ id: "BRD-12#c7" }, { id: "SEN-X" }] } }, { esc: (s) => String(s ?? ""), nameOf: () => "x", cards: [] });
  assert.match(html, /<span class="bcite" title="brd-12@C7, SEN-X">\[brd-12@C7; SEN-X\]<\/span>/);
  assert.match(html, /<span class="bcite" title="BRD-12#c7;SEN-X">\[BRD-12#c7; SEN-X\]<\/span>/);
  assert.ok(!/<span class="bcite"[^>]*>\[withheld\]/.test(html));
});

// Live run 2026-11-21 (D2): a search row's id (.srow-id, --muted) on its hovered or selected background (--raise) and on
// the dropdown's own (--panel) reads at WCAG AA (4.5:1) in both themes; the light theme measured 4.34:1
test("search-row id text meets 4.5:1 on its row backgrounds in the dark and light themes", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../web/styles.css", import.meta.url), "utf8");
  const tokens = (sel) => Object.fromEntries([...css.slice(css.indexOf(sel)).match(/\{([^}]*)\}/)[1].matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
  const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  assert.ok(Math.abs(ratio("#64748b", "#f1f5f9") - 4.34) < 0.01, "the helper reproduces the live-run measurement");
  assert.match(css, /\.srow-id \{[^}]*color: var\(--muted\)/);
  const dark = tokens(":root {"), light = { ...dark, ...tokens(':root[data-theme="light"]') };
  for (const [name, t] of [["dark", dark], ["light", light]]) for (const bg of ["raise", "panel"]) {
    assert.ok(ratio(t.muted, t[bg]) >= 4.5, `${name}: --muted ${t.muted} on --${bg} ${t[bg]} is ${ratio(t.muted, t[bg]).toFixed(2)}:1`);
  }
});

// ---- Task 8: the adapters' view and its chips (web/adapt.js is pure) ----
test("reason chips show on a Process Watch backwash proposal only, and a chip fills the code and an empty reason", async () => {
  const { chipsHtml, chipFill } = await import("../web/adapt.js");
  const pw = { id: "PRP-1", actorId: "Process Watch", action: "request_setpoint_change" };
  const html = chipsHtml(pw);
  for (const c of ["already-requested", "not-needed-yet", "sensor-wrong", "other"]) assert.ok(html.includes(`data-chip="${c}"`), c);
  assert.equal(chipsHtml({ ...pw, actorId: "Scribe" }), "");
  assert.equal(chipsHtml({ ...pw, action: "close_issue" }), "");
  assert.equal((html.match(/aria-pressed="false"/g) || []).length, 4, "F8: each chip starts unpressed");
  assert.deepEqual(chipFill("sensor-wrong", ""), { reasonCode: "sensor-wrong", reason: "sensor looks wrong" });
  assert.deepEqual(chipFill("sensor-wrong", "turbidity meter drifting"), { reasonCode: "sensor-wrong", reason: "turbidity meter drifting" });
});

test("reject chip posts reasonCode, and reject still needs a reason", async () => {
  const { resolveBody } = await import("../web/adapt.js");
  assert.deepEqual(resolveBody({ verdict: "reject", reason: "backwash already requested", reasonCode: "already-requested" }), { ok: true, body: { verdict: "reject", reason: "backwash already requested", reasonCode: "already-requested" } });
  assert.deepEqual(resolveBody({ verdict: "approve", reason: "", reasonCode: "" }).body, { verdict: "approve", reason: "" }, "no code, none sent");
  assert.equal(resolveBody({ verdict: "reject", reason: "", reasonCode: "other" }).ok, false);
});

test("accept of an agent-pattern suggestion calls propose_agent_release with fromSuggestion; a CMMS one still proposes a procedure version", async () => {
  const { acceptCall } = await import("../web/adapt.js");
  const a = acceptCall({ id: "SUG-9", proposal: { action: "propose_agent_release", params: { agent: "Process Watch", params: { backwashMinRisk: 0.42 }, reason: "r" } } });
  assert.deepEqual(a, { action: "propose_agent_release", params: { agent: "Process Watch", params: { backwashMinRisk: 0.42 }, reason: "r", fromSuggestion: "SUG-9" } });
  const legacy = { procedureId: "PROC-1", steps: [], reason: "r" };
  assert.deepEqual(acceptCall({ id: "SUG-1", proposal: legacy }), { action: "propose_procedure_version", params: legacy });
  assert.deepEqual(acceptCall({ id: "SUG-1", proposal: { action: "delete_everything", params: {} } }), { error: "This suggestion asks for an action the app does not know (delete_everything)." });
  assert.equal(acceptCall({ id: "SUG-2" }), null, "no proposal: only accept");
});

test("the adapt panel shows the setting, 'too few cases' under 10 per version, and a release button with the shown hash", async () => {
  const { adaptHtml, agentChangesHtml } = await import("../web/adapt.js");
  const draft = { id: "AGR-process-watch-v2", version: 2, params: { backwashMinRisk: 0.42 }, reason: "r", proposedRole: "forward_deployed_engineer", tests: { passed: 10, total: 10 }, hash: "abc" };
  const payload = { settings: { backwashMinRisk: { default: 0.35, min: 0.35, max: 0.6, unit: "breakthrough risk", label: "Propose a backwash at or above" } }, released: { version: 1, params: { backwashMinRisk: 0.35 } },
    drafts: [draft], history: [], reasons: [{ code: "not-needed-yet", label: "not needed yet", count: 3, last: "2026-11-01" }],
    perVersion: [{ releaseId: "AGR-process-watch-v1", version: 1, proposals: 4, approved: 3, edited: 0, rejected: 1, seeded: 4 }, { releaseId: "AGR-process-watch-v2", version: 2, proposals: 12, approved: 12, edited: 0, rejected: 0, seeded: 0 }],
    handover: [], suggestion: null, mayPropose: true, mayRelease: true };
  const html = adaptHtml("Process Watch", payload);
  assert.match(html, /What the floor is telling us/);
  assert.equal((html.match(/too few cases/g) || []).length, 1, "only v1 has fewer than 10");
  assert.match(html, /not needed yet/);
  assert.ok(!/data-propose-release/.test(html) && /Draft v2 waiting for release/.test(html), "no second proposal while a draft is open (F5)");
  const open = adaptHtml("Process Watch", { ...payload, drafts: [] });
  assert.match(open, /data-propose-release="Process Watch"/);
  assert.match(open, /Override reason \(needed if past decisions fail\)<textarea data-override-reason maxlength="500"/, "F3"); // wraps at 390px (fix wave 3, V4)
  assert.ok(!/data-propose-release/.test(adaptHtml("Process Watch", { ...payload, drafts: [], mayPropose: false })));
  const rel = agentChangesHtml([{ agent: "Process Watch", ...payload }]);
  assert.match(rel, /Agent changes/);
  assert.match(rel, /data-release-id="AGR-process-watch-v2" data-release-hash="abc"/);
  assert.match(rel, /10 of 10/);
  const withSkill = agentChangesHtml([{ agent: "Process Watch", ...payload, released: { ...payload.released, skill: "# PW\n- old <line>" }, drafts: [{ ...draft, skill: "# PW\n- new <line>", tests: { passed: 10, total: 10, seeded: 10 } }] }]);
  assert.match(withSkill, /<pre[^>]*># PW\n- new &lt;line&gt;<\/pre>/, "F1: the skill text the manager releases, escaped, line breaks kept");
  assert.match(withSkill, /# PW\n- old &lt;line&gt;/, "F1: the released text to compare");
  assert.match(withSkill, /10 of 10 past decisions pass \(10 seeded history\)/, "F6");
  assert.equal(agentChangesHtml([{ agent: "Process Watch", ...payload, drafts: [] }]), "", "nothing to release, no section");
});

test("a chip replaces the text when it is another chip's label, and keeps free text", async () => {
  const { chipFill } = await import("../web/adapt.js");
  assert.deepEqual(chipFill("sensor-wrong", "not needed yet"), { reasonCode: "sensor-wrong", reason: "sensor looks wrong" });
  assert.deepEqual(chipFill("other", "  backwash already requested "), { reasonCode: "other", reason: "other" });
  assert.deepEqual(chipFill("other", "my own words").reason, "my own words");
});

test("the adapt panel says no version is released when none is", async () => {
  const { adaptHtml } = await import("../web/adapt.js");
  const html = adaptHtml("Process Watch", { settings: { backwashMinRisk: { default: 0.35, min: 0.35, max: 0.6, unit: "breakthrough risk", label: "L" } }, released: null, drafts: [], history: [], reasons: [], perVersion: [], handover: [], suggestion: null, mayPropose: false, mayRelease: false });
  assert.match(html, /No version released/);
  assert.ok(!/vnone/.test(html));
});


// ---------- fix wave 2, U3: approvals, object pages and the plant assistant (D-2, D-5, D-6, D-7, D-8) ----------
test("U3: object properties hide nulls, show objects as key/value lists, link ids and wrap long values", async () => {
  const { propsHtml } = await import("../web/render.js");
  const html = propsHtml({ id: "DEC-00081", type: "Decision", audience: null, zoneId: null, runId: "RUN-00352", objects: ["DRF-00080", "ALT-00042"], params: { kind: "handover", body: "line one\nline <two>" }, empty: "", prov: { source: "APP" } });
  assert.ok(!/null/.test(html), "no literal nulls");
  assert.ok(!/[{}"]/.test(html.replace(/="[^"]*"/g, "")), "no JSON");
  assert.ok(!/>prov</.test(html) && !/>empty</.test(html));
  assert.match(html, /<a href="#\/run\/RUN-00352">RUN-00352<\/a>/, "a run id links to its run page");
  assert.match(html, /<a href="#\/object\/DRF-00080">DRF-00080<\/a>, <a href="#\/object\/ALT-00042">ALT-00042<\/a>/);
  assert.match(html, /<dl class="kv"><dt>kind<\/dt><dd>handover<\/dd><dt>body<\/dt><dd class="ml">line one\nline &lt;two&gt;<\/dd><\/dl>/, "nested object as its own list, text kept with its line breaks");
  assert.match(html, /<dt>type<\/dt><dd>Decision<\/dd>/);
  const css = await (await fetch(base + "/styles.css")).text();
  assert.match(css, /\.kv dd \{[^}]*overflow-wrap: anywhere/, "long values wrap");
});

test("U3: #/object/<id> lights the menu item for its type", async () => {
  const { navOf } = await import("../web/render.js");
  assert.deepEqual(["Proposal", "WorkOrder", "Decision", "Asset", "Sensor", "Project", "AgentRun", "LearnedEval", "Answer", "Document", "Whatever"].map(navOf),
    ["work", "work", "work", "plant", "plant", "projects", "agents", "agents", "ask", "records", "records"]);
  const js = await (await fetch(base + "/app.js")).text();
  assert.ok(js.includes("lightNav(navOf(ob.type)"), "the object page relights the menu once it knows the type");
});

test("U3: the run log cuts args and results before escaping, with an ellipsis, and shows constraint hits and refusals", async () => {
  const { clip, runCallsHtml } = await import("../web/render.js");
  assert.equal(clip("abc", 5), "abc");
  assert.equal(clip("a".repeat(10), 4), "aaaa…");
  const html = runCallsHtml({ calls: [{ tool: "get", args: { q: "&".repeat(300) }, result: { ok: true } }], refusals: [{ action: "raise_alert", reason: "no <tag>" }], constraintHits: ["chlorine-propose"] });
  assert.ok(!/&(?!amp;|lt;|gt;|quot;|#39;)/.test(html), "no entity cut in half");
  assert.match(html, /…/);
  assert.match(html, /Constraint hits<\/h2><ul><li>chlorine-propose<\/li><\/ul>/);
  assert.match(html, /raise_alert: no &lt;tag&gt;/);
  assert.match(runCallsHtml({ calls: [], refusals: [], constraintHits: [] }), /Constraint hits<\/h2><p class="meta">None\.<\/p>/);
  const js = await (await fetch(base + "/app.js")).text();
  assert.ok(js.includes("runCallsHtml(r)"), "the run page uses it");
});

test("U3: the Site Agent's answer on the Plant page turns cites into links, windowed ids included, no raw brackets", async () => {
  const { citeHtml } = await import("../web/render.js");
  const cites = [{ id: "SEN-F07-headloss@2026-10-13T20:28:00.000Z..2026-10-14T06:00:00.000Z" }, { id: "PTW-1" }, { id: "DOC-3#c2" }];
  const html = citeHtml("Headloss rose [SEN-F07-headloss@2026-10-13T20:28:00.000Z..2026-10-14T06:00:00.000Z]. Permit open [PTW-1, DOC-3#c2] [NOPE].", cites);
  assert.ok(!/\[|\]/.test(html), html);
  assert.match(html, /<a href="#\/object\/SEN-F07-headloss" class="cite"[^>]*>SEN-F07-headloss<\/a>/);
  assert.match(html, /<a href="#\/object\/PTW-1" class="cite"[^>]*>PTW-1<\/a><span class="citesep">, <\/span><a href="#\/object\/DOC-3%23c2" class="cite"[^>]*>DOC-3#c2<\/a>/, "a chunk keeps its own id");
  assert.ok(!/NOPE/.test(html), "a cite the viewer cannot see is dropped, as on the Ask page");
  assert.match(citeHtml("a <b> & c", []), /a &lt;b&gt; &amp; c/);
  const js = await (await fetch(base + "/app.js")).text();
  assert.ok(js.includes("answerHtml(r.answer, r.citations)"), "the plant panel renders through it (answerHtml wraps citeHtml, fix wave 3, V4, D-5)");
});

test("U3: going back to, or reloading, #/ask/<question> shows the stored answer and never asks Claude again", async () => {
  const { askMemo } = await import("../web/render.js");
  const box = new Map(), storage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  const m = askMemo(storage);
  m.set("P-028", "Why is RES-2 red?", { answer: "x", sources: [] });
  assert.deepEqual(askMemo(storage).get("P-028", "Why is RES-2 red?"), { answer: "x", sources: [] }, "a reload reads it back");
  assert.equal(askMemo(storage).get("P-012", "Why is RES-2 red?"), null, "another person's answer is not theirs");
  const broken = askMemo({ getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
  broken.set("P-1", "q", { a: 1 });
  assert.deepEqual(broken.get("P-1", "q"), { a: 1 }, "blocked storage still holds it for this page");
  const js = await (await fetch(base + "/app.js")).text(), ask = js.slice(js.indexOf("  async ask(q)"), js.indexOf("  async console()"));
  assert.ok(ask.includes("asks.get(state.user, q)") && ask.includes("state.askNow === q"), "a route visit shows the memo, and asks only when the top bar just asked it");
  assert.ok(js.includes("state.askNow = q; location.hash = `#/ask/${encodeURIComponent(q)}`"), "the top bar marks a fresh question");
  assert.ok(!/state\.lastAsk/.test(js), "the one-shot handover is gone: the memo replaces it");
});

test("U3: approvals: a pressed reason chip shows, the Resolved table says why and by which role, and a decision's toast says what happened", async () => {
  const css = await (await fetch(base + "/styles.css")).text();
  assert.match(css, /\.btn\.chip\[aria-pressed="true"\] \{[^}]*background: var\(--teal-d\)/, "filled, not hue alone");
  const { decisionToast } = await import("../web/adapt.js");
  assert.equal(decisionToast({ id: "PRP-00025", verdict: "reject", reasonCode: "not-needed-yet", reason: "not needed yet", proposal: { actorId: "Process Watch", actorKind: "agent" } }), "Rejected PRP-00025 (not needed yet). Process Watch will learn from this.");
  assert.equal(decisionToast({ id: "PRP-1", verdict: "approve", proposal: { actorId: "Geo Watch", actorKind: "agent" } }), "Approved PRP-1.");
  assert.equal(decisionToast({ id: "PRP-2", verdict: "edit", reason: "lower", proposal: { actorId: "Geo Watch", actorKind: "agent" } }), "Edited and approved PRP-2. Geo Watch will learn from this.");
  assert.equal(decisionToast({ id: "PRP-3", verdict: "reject", reason: "no", proposal: { actorId: "P-002", actorKind: "person" } }), "Rejected PRP-3.");
  const js = await (await fetch(base + "/app.js")).text();
  assert.ok(js.includes("<th>Why</th>") && js.includes("p.resolvedRole"), "Resolved shows the reason and the role");
  assert.ok(!js.includes("toast(`${id}: ${b.dataset.verdict}`)"), "the terse toast is gone");
  assert.ok(js.includes('"time unknown"'), "an evidence age the server could not date says so");
});

test("U3: the context pack offers 'propose' only to who may; the MCP status is a pill; the badge is not polled on clock ticks; no favicon 404", async () => {
  const { packSummary } = await import("../web/context-pack.js");
  assert.equal(packSummary({ version: 2, state: "released", behind: true, mayPropose: true }), "v2, released, behind the knowledge graph: propose a new version");
  assert.equal(packSummary({ version: 2, state: "released", behind: true, mayPropose: false }), "v2, released, behind the knowledge graph: a pack author can propose a new version");
  const { outsideHtml } = await import("../web/mcp-connect.js");
  assert.match(outsideHtml({ oauth: false }), /<span class="pill watch">not connected<\/span>/);
  assert.match(outsideHtml({ oauth: true, resource: "x", signedIn: true, bindings: [], policies: null }), /<span class="pill watch">not bound<\/span>/);
  assert.match(outsideHtml({ oauth: true, resource: "x", signedIn: true, bindings: [{ id: "MCB-1", personId: "P-1", role: "r", at: "2026-11-20" }], policies: null }), /<span class="pill done">bound<\/span>/);
  const js = await (await fetch(base + "/app.js")).text(), onmsg = js.slice(js.indexOf("es.onmessage"));
  assert.ok(onmsg.includes('propsDirty ||= ["Proposal", "AgentRelease"].includes(e.type)') && onmsg.includes("if (propsDirty)"), "the badge re-reads proposals only after a proposal changed");
  const html = await (await fetch(base + "/")).text();
  assert.match(html, /<link rel="icon" href="data:,">/);
});

// ---------- fix wave 2, U4: phone width, 390px (D-1, D-3, D-6, D-7, D-8) ----------
// a table outside a horizontal scroll box widens main#view at phone width; this counts those
const bareTables = (html) => html.split("<table").length - html.split('<div class="tscroll"><table').length;

test("U4: no table widens main#view at phone width: every table in the app sits in a horizontal scroll box", async () => {
  const { adaptHtml } = await import("../web/adapt.js");
  const html = adaptHtml("Process Watch", { settings: { backwashMinRisk: { default: 0.35, min: 0.35, max: 0.6, unit: "breakthrough risk", label: "L" } }, released: null, drafts: [], history: [], reasons: [],
    perVersion: [{ releaseId: "AGR-process-watch-v1", version: 1, proposals: 4, approved: 3, edited: 0, rejected: 1, seeded: 4 }], handover: [], suggestion: null, mayPropose: false, mayRelease: false });
  assert.match(html, /<table/);
  assert.equal(bareTables(html), 0, "the adapt panel's per-version table");
  assert.equal(bareTables("<section><table></table></section>"), 1, "the check sees a bare table");
  for (const f of ["/app.js", "/adapt.js"]) assert.equal(bareTables(await (await fetch(base + f)).text()), 0, `${f}: Approvals, the Agent Hub, Recent runs and the rest`);
  const css = await (await fetch(base + "/styles.css")).text();
  assert.match(css, /\.tscroll \{[^}]*overflow-x: auto/);
});

test("U4: at phone width the 7-item menu and the section tabs wrap, so no item is off-screen; a picked pack file scrolls into view", async () => {
  const css = await (await fetch(base + "/styles.css")).text();
  const phone = css.slice(css.indexOf("@media (max-width: 720px) {\n  .shell"), css.indexOf("\n}", css.indexOf("@media (max-width: 720px) {\n  .shell")));
  const rule = (sel) => (phone.match(new RegExp(`\n  ${sel.replace(".", "\.")} \{([^}]*)\}`)) || [])[1] || "";
  for (const sel of [".rail", ".subnav"]) {
    assert.match(rule(sel), /flex-wrap: wrap/, `${sel} wraps`);
    assert.ok(!/overflow-x/.test(rule(sel)), `${sel} does not hide items behind a sideways scroll`);
  }
  const js = await (await fetch(base + "/app.js")).text();
  assert.ok(js.includes('show(b.dataset.ctxfile); $("#ctxtext", host).parentElement.scrollIntoView({ block: "nearest" });'), "picking a file brings its text into view");
});

test("U4: a run's tool calls and an object page's nested properties wrap at phone width instead of widening main#view", async () => {
  const { runCallsHtml } = await import("../web/render.js");
  assert.match(runCallsHtml({ calls: [{ tool: "get", args: {}, result: {} }], refusals: [], constraintHits: [] }), /<ol class="calls">/);
  const css = await (await fetch(base + "/styles.css")).text();
  assert.match(css, /\.calls \{[^}]*overflow-wrap: anywhere/, "unspaced JSON breaks anywhere");
  const at = css.indexOf("@media (max-width: 720px) {\n  .shell"), phone = css.slice(at, css.indexOf("\n}", at));
  assert.match(phone, /\.kv dd \.kv \{ grid-template-columns: minmax\(0, 1fr\); \}/, "a nested list, in a list of objects too, stacks its keys over its values");
});

test("runTree nests children under their parent by trigger.from", async () => {
  const { runTree, runTreeHtml } = await import("../web/runs.js");
  const runs = [
    { id: "RUN-4", agent: "Tag Matcher", trigger: { kind: "manual" }, status: "completed", outputs: 1 },
    { id: "RUN-3", agent: "Technician Copilot", trigger: { kind: "orchestrator", from: "RUN-1" }, status: "completed", outputs: 1 },
    { id: "RUN-2", agent: "Root Cause", trigger: { kind: "orchestrator", from: "RUN-1" }, status: "completed", outputs: 1 },
    { id: "RUN-1", agent: "Site Agent", trigger: { kind: "ask" }, status: "completed", outputs: 1 },
    { id: "RUN-0", agent: "Scheduler", trigger: { kind: "orchestrator", from: "RUN-GONE" }, status: "completed", outputs: 0 }
  ];
  assert.deepEqual(runTree(runs).map((x) => [x.run.id, x.depth]), [["RUN-4", 0], ["RUN-1", 0], ["RUN-3", 1], ["RUN-2", 1], ["RUN-0", 0]]);
  const esc = (v) => String(v).replace(/</g, "&lt;");
  const html = runTreeHtml(runTree([{ ...runs[3], agent: "<b>" }, runs[2]]), esc);
  assert.match(html, /href="#\/run\/RUN-1"/);
  assert.match(html, /&lt;b>/);
  assert.match(html, /<li data-depth="1"[^>]*><div class="row">↳ <a href="#\/run\/RUN-2"/);
});

test("the console payload carries trigger.from", async () => {
  const sys = createSystem({ seed: 7 });
  const s2 = createServer(sys, { siteAgentClient: { beta: { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }) } } } });
  await new Promise((r) => s2.listen(0, r));
  try {
    const b2 = `http://127.0.0.1:${s2.address().port}`, h = { "content-type": "application/json", "x-acting-user": "P-028" };
    const a = await (await fetch(`${b2}/api/plant/ask`, { method: "POST", headers: h, body: JSON.stringify({ question: "why is HLP-B vibrating?" }) })).json();
    const c = await (await fetch(`${b2}/api/console`, { headers: h })).json();
    const kid = c.runs.find((r) => r.trigger?.from === a.runId);
    assert.ok(kid, JSON.stringify(c.runs.map((r) => [r.id, r.trigger])));
    assert.equal(kid.contextId, a.runId);
    const js = await (await fetch(`${b2}/app.js`)).text();
    assert.ok(js.includes('from "/runs.js"') && js.includes("runTreeHtml(") && js.includes("Delegated runs"), "the console, run log and agents use the tree");
  } finally { s2.close(); }
});

// ---------- the floor story on screen (Task 12) ----------

test("fileToUpload strips a data URL and a type's parameters, so the media route reads it", async () => {
  const { fileToUpload } = await import("../web/capture.js");
  assert.deepEqual(fileToUpload("note.webm", "audio/webm;codecs=opus", "data:audio/webm;codecs=opus;base64,UklGRg=="), { contentType: "audio/webm", contentBase64: "UklGRg==", name: "note.webm" });
  assert.deepEqual(fileToUpload("p.jpg", "image/jpeg", "/9j/"), { contentType: "image/jpeg", contentBase64: "/9j/", name: "p.jpg" });
});

test("capturedHtml shows the notice and a Withdraw with Archive as the default", async () => {
  const { capturedHtml } = await import("../web/capture.js");
  const notice = "Shared as candidate knowledge for an engineer to verify. You can withdraw it until it is verified.";
  const h = capturedHtml([{ noteId: "KN-0009", mediaId: "MED-00001" }, { noteId: "KN-<x>", mediaId: "MED-00002" }], notice, escT);
  assert.ok(h.includes(notice));
  assert.match(h, /href="#\/object\/KN-0009"/);
  assert.match(h, /data-withdraw="KN-0009"/);
  assert.ok(h.includes("KN-&lt;x&gt;") && !h.includes("KN-<x>"), "escaped");
  assert.match(h, /<option value="archive" selected>Archive[^<]*<\/option><option value="delete">Delete/);
  assert.match(h, />Withdraw</);
  assert.equal(capturedHtml([], notice, escT), "");
});

test("dreamReportHtml lists merged items with undo, and contradiction items with no auto action", async () => {
  const { dreamReportHtml } = await import("../web/dream.js");
  const report = { id: "DRM-2026-11-22", at: "2026-11-22T02:00:00Z", written: ["ROL-supervisor-Z07-2026-11-22", "PAT-0123456789ab"], merged: [{ intoId: "KN-0010", fromIds: ["KN-0011", "KN-0012"] }], dropped: 3,
    items: [
      { id: "i1", category: "contradiction", subject: "HLP-C shim side", why: "drive side vs non-drive side", cites: ["KN-0020", "KN-0021"], proposal: { action: "archive", params: { noteId: "KN-0021" } }, state: "open" },
      { id: "i2", category: "retire", subject: "<b>old note</b>", why: "superseded by v3", cites: ["KN-0030"], proposal: { action: "archive", params: { noteId: "KN-0030" } }, state: "accepted", auto: true, undo: [{ id: "KN-0030" }] },
      { id: "i3", category: "pattern", subject: "soft foot on HLP", why: "3 in a week", cites: ["KN-0011"], proposal: { action: "none", params: {} }, state: "dismissed" }
    ] };
  const h = dreamReportHtml(report, escT);
  assert.match(h, /KN-0011.*KN-0012.*KN-0010/s, "a merge names what went into what");
  assert.match(h, /data-unmerge="KN-0010"/, "a merge can be undone");
  assert.match(h, /3 dropped/);
  assert.match(h, /2 written/);
  const items = h.split("<li data-item=").slice(1);
  const contra = items.find((x) => x.startsWith('"i1"'));
  assert.match(contra, /data-dream="DRM-2026-11-22\|i1\|accept"/);
  assert.match(contra, /data-dream="DRM-2026-11-22\|i1\|dismiss"/);
  assert.match(contra, /data-dream-edit="DRM-2026-11-22\|i1"/);
  assert.ok(!/data-undo-item|applied by the dream/.test(contra), "the dream never applies a contradiction");
  assert.match(contra, /a person decides/);
  const retire = items.find((x) => x.startsWith('"i2"'));
  assert.match(retire, /applied by the dream/);
  assert.match(retire, /data-undo-item="DRM-2026-11-22\|i2"/);
  assert.ok(!/data-dream=/.test(retire), "an answered item has no buttons");
  assert.ok(h.includes("&lt;b&gt;old note") && !h.includes("<b>old note"));
  assert.match(dreamReportHtml(null, escT), /No dream report yet/);
});

test("rollupHtml shows topics and counts, never a P- id", async () => {
  const { rollupHtml } = await import("../web/dream.js");
  const r = { id: "ROL-supervisor-SITE-RB-2026-11-22", title: "Riverbend today", level: "supervisor", at: "2026-11-22T02:00:00Z",
    items: [{ assetId: "AST-85704", topics: ["soft foot shim", "coupling guard <off>"], captures: 3, verified: 1, cases: 2, cites: ["KN-0011", "P-028"] },
      { assetId: "AST-30819", topics: [], captures: 0, verified: 0, cases: 1, cites: ["ISS-H02"] }] };
  const h = rollupHtml(r, escT);
  assert.ok(h.includes("Riverbend today"));
  assert.ok(h.includes("soft foot shim") && h.includes("coupling guard &lt;off&gt;"));
  assert.match(h, /3 captures/);
  assert.match(h, /1 verified/);
  assert.match(h, /2 cases/);
  assert.match(h, /href="#\/object\/AST-85704"/);
  assert.ok(!/P-\d{3}/.test(h), "no person id");
  assert.match(rollupHtml(null, escT), /No rollup/);
});

test("the served app.js has a file input in #askf and still exactly 7 data-nav items", async () => {
  const js = await (await fetch(base + "/app.js")).text(), html = await (await fetch(base + "/")).text();
  const askf = js.slice(js.indexOf('<form id="askf"'), js.indexOf("</form>", js.indexOf('<form id="askf"')));
  assert.match(askf, /type="file"[^>]*accept="audio\/\*,image\/\*,application\/pdf"[^>]*multiple/);
  const pask = js.slice(js.indexOf('<form id="pask"'), js.indexOf("</form>", js.indexOf('<form id="pask"')));
  assert.match(pask, /type="file"[^>]*accept="audio\/\*,image\/\*,application\/pdf"[^>]*multiple/);
  assert.equal([...html.matchAll(/data-nav="(\w+)"/g)].length, 7);
  for (const s of ['from "/capture.js"', 'from "/dream.js"', "/api/media", "mediaIds", "capturedHtml(", "dreamReportHtml(", "rollupHtml(", 'id="dream"', "withdraw_capture", "resolve_dream_item", "unmerge"]) assert.ok(js.includes(s), s);
  for (const p of ["/capture.js", "/dream.js"]) assert.equal((await fetch(base + p)).status, 200, p);
});

test("the Knowledge Hub shows a capture's transcript and file name, and the raw link only to its contributor or a verifier", async () => {
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path");
  const { createMediaStore } = await import("../src/media.mjs");
  const perceive = async () => ({ transcript: "soft foot again on HLP-B, shim drive side", language: "en-ZA", assetTags: ["HLP-B"], uncertain: [], model: "fake" });
  const sys = createSystem({ seed: 7, media: createMediaStore({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "wwos-web-")) }), perceive });
  const s2 = createServer(sys);
  await new Promise((r) => s2.listen(0, r));
  try {
    const b2 = `http://127.0.0.1:${s2.address().port}`;
    const call = async (p, who, body) => (await fetch(b2 + p, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", "x-acting-user": who }, body: body ? JSON.stringify(body) : undefined })).json();
    const m = await call("/api/media", "P-028", { contentType: "audio/wav", contentBase64: Buffer.from("RIFF voice").toString("base64"), name: "hlp-b-voice.wav" });
    const a = await call("/api/plant/ask", "P-028", { mediaIds: [m.id] });
    const noteId = a.captured[0].noteId;
    const noteFor = async (who) => (await call("/api/knowledge", who)).notes.find((n) => n.id === noteId);
    for (const who of ["P-028", "P-002"]) {
      const n = await noteFor(who);
      assert.equal(n.transcript, "soft foot again on HLP-B, shim drive side", who);
      assert.deepEqual(n.media, [{ id: m.id, name: "hlp-b-voice.wav", contentType: "audio/wav", raw: true }], who);
    }
    const op = await noteFor("P-012");
    assert.ok(op, "an operator sees the candidate");
    assert.deepEqual(op.media, [{ id: m.id, name: null, contentType: "audio/wav", raw: false }], "no file name, no playback");
    const js = await (await fetch(`${b2}/app.js`)).text();
    assert.ok(js.includes("/raw?as="), "the playback link carries the acting person");
  } finally { s2.close(); }
});

test("the console's site rollup comes from a REST read that writes no audit row, not from /mcp", async () => {
  const { buildRollups } = await import("../src/rollup.mjs");
  const sys = createSystem({ seed: 7 });
  buildRollups(sys.ont, { at: sys.tel.now() });
  const s2 = createServer(sys);
  await new Promise((r) => s2.listen(0, r));
  try {
    const b2 = `http://127.0.0.1:${s2.address().port}`;
    const before = sys.audit.all().length;
    const get = async (who) => (await fetch(`${b2}/api/rollup?level=site&id=SITE-RB`, { headers: { "x-acting-user": who } })).json();
    const r1 = await get("P-012"), r2 = await get("P-012"); // two console renders
    assert.equal(r1.found, true);
    assert.equal(r1.level, "operator", "the strictest level the viewer sees, as the rollup tool picks");
    assert.deepEqual(r2, r1);
    assert.equal(sys.audit.all().length, before, "a console refresh adds no audit row");
    assert.equal((await get("P-001")).level, "manager");
    const js = await (await fetch(`${b2}/app.js`)).text();
    const shift = js.slice(js.indexOf("async function shiftHtml"), js.indexOf("// ---------- Ask:"));
    assert.ok(shift.includes("/api/rollup?level=site&id=SITE-RB") && !shift.includes("kg("), "the shift block never goes through /mcp");
  } finally { s2.close(); }
});

// ---------- executive overview: the first screen after sign-in ----------
test("the executive overview is the landing page: both defaults, the Console tabs, the links, and a live refresh that never remounts", async () => {
  const js = await (await fetch(base + "/app.js")).text(), html = await (await fetch(base + "/")).text();
  const defaults = [...js.matchAll(/const \[, name = "(\w+)", arg\] = location\.hash\.match/g)].map((m) => m[1]);
  assert.deepEqual(defaults, ["overview", "overview"], "route() and the live refresh both default to the overview");
  const block = js.slice(js.indexOf("const SECTIONS = ["), js.indexOf("const sectionOf"));
  const SECTIONS = new Function(`${block}; return SECTIONS;`)();
  assert.deepEqual(SECTIONS.find((x) => x.nav === "console").tabs, [["overview", "Overview"], ["console", "Works console"]]);
  assert.ok(html.includes('class="brand" href="#/overview"') && html.includes('<a href="#/overview" data-nav="console">'), "the brand and the Console item open the overview");
  assert.equal([...html.matchAll(/data-nav="(\w+)"/g)].length, 7);
  const live = js.match(/const live = e\.kind === "clock" \? (\[[^\]]*\]) : (\[[^\]]*\]);/);
  for (const l of [live[1], live[2]]) assert.ok(!JSON.parse(l).includes("overview"), "the overview is never redrawn whole on an event");
  assert.ok(js.includes('if (name === "overview" && state.ovDraw) views.refreshOverview().catch(() => {});'), "an event refills the tiles in place");
  assert.ok(js.includes('if (name !== "overview") { state.ov?.dispose(); state.ov = null; state.ovDraw = null; }'), "leaving the page frees the 3D view");
  assert.ok(js.indexOf("  async overview()") > js.indexOf("  async console()"), "the overview sits after the console, outside the ask slice");
  const ov = js.slice(js.indexOf("  async overview()"), js.indexOf("  async refreshOverview()"));
  for (const s of ["/api/overview?period=", "/api/plant", "/api/map", "innerWidth < 720", "plantSvg(", "mountPlant(", 'aria-label="Zoom in"', 'aria-label="Zoom out"', 'aria-label="Default view"', 'id="ovans" aria-live="polite"', "answerHtml(", "citeHtml(", "Open in Ask with its evidence", 'for="ovperiod"', "wwos.ovPeriod"]) assert.ok(ov.includes(s), s);
  const plant = await (await fetch(base + "/plant.js")).text();
  for (const s of ["STATE_COLOR[m.tint ?? m.state]", "watch: 0xfbbf24", "controls.saveState()", "home()", "zoom(k)"]) assert.ok(plant.includes(s), s);
  const sw = await (await fetch(base + "/sw.js")).text();
  assert.ok(sw.includes('"/overview.js"'), "the shell caches the overview helpers");
  assert.equal((await fetch(base + "/overview.js")).status, 200);
});

test("overview.js: a gauge speaks a full sentence, a band is a word, a missing value says No data, and nothing is a table", async () => {
  const { gaugeSvg, kpiHtml, chainHtml, recsHtml } = await import("../web/overview.js");
  const escT = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const k = { id: "output", label: "Water produced", unit: "ML", value: 756, target: 735, better: "higher", bands: { on: 0.98, slight: 0.92 }, band: "on", delta: { pct: 0.9, vs: "previous 7 days" }, updatedAt: "2026-10-14T06:00:00.000Z", synthetic: true, note: null };
  assert.match(gaugeSvg(k, escT), /role="img" aria-label="Water produced 756 ML, 103% of target, on target"/);
  const tile = kpiHtml(k, escT);
  for (const s of ["On target", ">synthetic<", "up 0.9% vs previous 7 days", "updated 10-14 06:00", "target 735 ML"]) assert.ok(tile.includes(s), s);
  const e = { ...k, id: "energy", label: "Energy per ML", unit: "kWh/ML", value: 346, target: 340, better: "lower", bands: { on: 0.99, slight: 0.95 }, band: "slight", delta: { pct: -0.1, vs: "previous 7 days" }, note: "Estimate. There is no energy meter." };
  assert.match(gaugeSvg(e, escT), /aria-label="Energy per ML 346 kWh\/ML, target 340 kWh\/ML or less, slight deviation"/);
  assert.ok(kpiHtml(e, escT).includes("down 0.1%") && kpiHtml(e, escT).includes("Slight deviation") && kpiHtml(e, escT).includes("There is no energy meter"));
  const none = kpiHtml({ ...k, value: null, band: null, delta: null, synthetic: false, note: "No samples taken in this period yet." }, escT);
  assert.ok(none.includes("No data") && !none.includes('role="img"') && !none.includes("synthetic"), "no value: the words No data, no gauge");
  assert.equal(gaugeSvg({ ...k, target: 0 }, escT), "", "no target, no gauge");
  const chain = chainHtml([{ id: "S-1", name: "<b>Intake</b>", band: "out", why: "Flow is past its alarm limit" }, { id: "S-2", name: "Inlet", band: "slight", why: "1 active alert" }, { id: "S-3", name: "End", band: "on", why: "All readings in range" }], escT);
  for (const s of ["Out of spec", "Slight deviation", "On target", "&lt;b&gt;Intake", 'class="train"']) assert.ok(chain.includes(s), s);
  const recs = recsHtml({ items: [{ kind: "alert", id: "ALT-1", href: "#/object/ALT-1", severity: "high", tag: "PMP-B", title: "Vibration high", line: "Open alert", at: "2026-10-14T06:00:00.000Z" }], counts: { proposals: 0, alerts: 1, mine: 0 } }, escT);
  for (const s of ['href="#/object/ALT-1"', "PMP-B · Vibration high", ">high<", "1 alert", "0 proposals"]) assert.ok(recs.includes(s), s);
  assert.ok(recs.includes("Consequence: not enough data"), "a tagged item with no consequence says so");
  const rich = recsHtml({ items: [{ kind: "alert", id: "ALT-1", href: "#/object/ALT-1", severity: "high", tag: "HLP-B", title: "Vibration high", line: "Open alert", at: null,
    consequence: { label: "high", supply: "one standby unit", storageHours: 5.3 }, timeToLimit: { name: "DE bearing temperature", unit: "°C", limit: 85, hours: 142, windowH: 24, estimate: true } },
    { kind: "proposal", id: "PRP-7", href: "#/proposals", severity: "medium", tag: null, title: "Raise alert", line: "Proposed by Asset Watch.", at: null, consequence: null, timeToLimit: null }], counts: { proposals: 1, alerts: 1, mine: 0 } }, escT);
  for (const s of ["Consequence high · one standby unit · 5.3 h storage", "About 142 h to the DE bearing temperature limit (85 °C): an estimate, a straight line over the last 24 h"]) assert.ok(rich.includes(s), s);
  const soon = recsHtml({ items: [{ kind: "alert", id: "ALT-2", href: "#/object/ALT-2", severity: "high", tag: "HLP-B", title: "x", line: "Open alert", at: null, consequence: null,
    timeToLimit: { name: "DE bearing temperature", unit: "°C", limit: 85, hours: 0, windowH: 24, estimate: true } }], counts: { proposals: 0, alerts: 1, mine: 0 } }, escT);
  assert.ok(soon.includes("Under 1 h to the DE bearing temperature limit (85 °C): an estimate") && !soon.includes("About 0 h"), "under an hour is never 'About 0 h'");
  assert.equal(rich.split("Consequence").length, 2, "an item with no tag shows no consequence line");
  assert.match(recsHtml({ items: [], counts: { proposals: 0, alerts: 0, mine: 0 } }, escT), /Nothing needs a decision/);
  assert.ok(![tile, none, chain, recs].some((h) => h.includes("<table")), "no table anywhere");
});
