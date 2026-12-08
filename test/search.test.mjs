// Search that works (fix wave 1, T2): word-by-word matching, type and kind, listing a type, and the limit said honestly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { createAtlasBackend } from "@novatek/core/kg/backend-atlas.mjs";

const sys = createSystem({ seed: 7 });
const crosswalk = JSON.parse(readFileSync(new URL("../packages/packs/water/data/crosswalk.json", import.meta.url), "utf8"));
const tools = createKgTools({ backend: createMemoryBackend(sys), ont: sys.ont, tel: sys.tel, crosswalk });
const run = (name, input, viewer, ts = tools) => ts.find((t) => t.name === name).run(input, viewer);
const as = (clearance) => ({ id: sys.ont.list("Person", (p) => p.clearance === clearance)[0].id, clearance });
const tech = as("technician"), op = as("operator"), sup = as("supervisor"), mgr = as("manager");
const ids = (r) => r.items.map((i) => i.id);

test("the type name finds objects of that type, within the viewer's clearance", async () => {
  const opHits = ids(await run("search", { q: "chemical" }, op));
  for (const id of ["CHEM-COAG", "CHEM-LIME", "CHEM-POLY"]) assert.ok(opHits.includes(id), id);
  assert.ok(!opHits.includes("CHEM-CL2"), "the chlorine drums sit in Z06, above an operator");
  assert.ok(ids(await run("search", { q: "chemicals" }, sup)).includes("CHEM-CL2"), "a plural finds the type too");
  assert.ok(!ids(await run("search", { q: "chemical" }, tech)).some((id) => id.startsWith("CHEM-")), "Z09 is above a technician");
});

test("the kind matches", async () => {
  const hits = await run("search", { q: "chemical_tank" }, op);
  assert.ok(hits.items.length >= 4 && hits.items.every((i) => i.type === "Structure"), JSON.stringify(hits.items));
});

test("a multi-word query keeps the objects holding every word, else ranks any word by hits", async () => {
  assert.deepEqual(ids(await run("search", { q: "polymer flocculant", types: ["Chemical"] }, op)), ["CHEM-POLY"]);
  const all = ids(await run("search", { q: "coagulant polyaluminium" }, op));
  assert.ok(all.includes("CHEM-COAG"));
  for (const id of all) assert.match(JSON.stringify(sys.ont.get(id)).toLowerCase(), /polyaluminium/, `${id} holds every word`);
  assert.ok(ids(await run("search", { q: "hypochlorite coagulant dosing" }, op)).includes("CHEM-COAG"), "falls back to any word");
  assert.ok(ids(await run("search", { q: "chemical stock reorder" }, op)).includes("CHEM-POLY"));
  assert.equal(ids(await run("search", { q: "tank level", types: ["Chemical"] }, op)).length, 0, "no Chemical holds either word");
  assert.ok(ids(await run("search", { q: "the clarifier", types: ["Asset"] }, sup)).length >= 4, "a stop word does not hide the four clarifiers");
});

test("every word versus any word is decided in the viewer's view, so a hidden object neither hides nor hints", async () => {
  assert.ok(ids(await run("search", { q: "chlorine drums" }, sup)).includes("CHEM-CL2"));
  const techHits = (await run("search", { q: "chlorine drums" }, tech)).items;
  assert.ok(techHits.length > 0, "the technician still gets the objects that hold a word");
  assert.ok(!techHits.some((i) => i.id === "CHEM-CL2"));
  assert.ok(techHits.every((i) => i.score < 0.5), "partial hits score below 0.5");
  assert.equal((await run("search", { q: "CHEM-POLY" }, op)).items[0].score, 1, "an exact id scores 1");
  assert.equal((await run("search", { q: "polymer flocculant" }, op)).items[0].score, 0.5, "every word scores 0.5");
});

test("an empty q with types lists that type in the viewer's view; with no types it finds nothing", async () => {
  const projects = sys.ont.view(mgr).list("Project").map((p) => p.id).sort();
  assert.ok(projects.length >= 8);
  assert.deepEqual(ids(await run("search", { q: "", types: ["Project"], limit: 100 }, mgr)).sort(), projects);
  assert.deepEqual(ids(await run("search", { types: ["Project"], limit: 100 }, mgr)).sort(), projects, "q may be left out");
  assert.deepEqual(ids(await run("search", { q: "*", types: ["Project"], limit: 100 }, mgr)).sort(), projects);
  assert.deepEqual(ids(await run("search", { q: "", types: ["Chemical"] }, op)).sort(), ["CHEM-COAG", "CHEM-LIME", "CHEM-POLY"]);
  assert.deepEqual(ids(await run("search", { q: "" }, mgr)), []);
  assert.deepEqual(sys.ont.view(op).search("", 20, ["Chemical"]).map((o) => o.id).sort(), ["CHEM-COAG", "CHEM-LIME", "CHEM-POLY"]);
});

test("a type word with types finds them (B-1, B-6)", async () => {
  assert.ok((await run("search", { q: "project", types: ["Project"] }, mgr)).items.length >= 8);
  const permits = ids(await run("search", { q: "permit", types: ["Permit"], limit: 100 }, mgr));
  assert.deepEqual(permits.sort(), sys.ont.view(mgr).list("Permit").map((p) => p.id).sort());
});

test("search says when there are more hits than the limit", async () => {
  const r = await run("search", { q: "asset", limit: 2 }, mgr);
  assert.equal(r.items.length, 2);
  assert.equal(r.more, true);
  assert.equal((await run("search", { q: "", types: ["Chemical"] }, op)).more, undefined);
});

test("the store reaches its chemicals through neighbors", async () => {
  const n = ids(await run("neighbors", { id: "Z09" }, op));
  for (const id of ["CHEM-COAG", "CHEM-LIME", "CHEM-POLY"]) assert.ok(n.includes(id), id);
});

test("the search description says what search does", () => {
  const d = tools.find((t) => t.name === "search");
  assert.match(d.description, /every word/i);
  assert.match(d.description, /type/);
  assert.match(d.description, /kind/);
  assert.match(d.description, /empty q/i);
  assert.match(d.description, /more/);
  assert.match(d.description, /semantic/i);
  assert.equal(d.inputSchema.properties.semantic.type, "boolean");
  assert.ok(!d.inputSchema.required.includes("q"), "q is optional: types alone lists a type");
});

test("the Atlas backend searches the same way", async () => {
  const T = (n) => `urn:atlas:ontology:riverbend:${n}`;
  const show = (v) => Array.isArray(v) ? `[${v.join(", ")}]` : String(v);
  const table = (columns, rows) => ({ content: [{ type: "text", text: JSON.stringify(`${columns.join(" | ")}\n${columns.map(() => "---").join("+")}\n${rows.map((r) => r.map(show).join(" | ")).join("\n")}\n\n(${rows.length} rows)`) }] });
  const rows = [["CHEM-COAG", [T("Chemical")], "CHEM-COAG", "Coagulant (polyaluminium chloride)", "null", "null"], ["CHEM-POLY", [T("Chemical")], "CHEM-POLY", "Polymer flocculant aid", "null", "null"],
    ["PM-RB-A:STR-12UHB01", [T("Structure")], "12UHB01", "null", "chemical_tank", "null"], ["Z09", [T("Zone")], "Z09", "Chemical store", "null", "null"]];
  const atlas = { async callTool(_n, args) { assert.doesNotMatch(args.cypher, /\$q/, "matching runs in WaterOS, the same as memory"); return table(["id", "type", "label", "name", "kind", "title"], rows); } };
  const backend = createAtlasBackend({ atlas, historian: { callTool() {} } });
  assert.deepEqual((await backend.search("polymer flocculant")).map((h) => h.id), ["CHEM-POLY"]);
  assert.deepEqual((await backend.search("chemical", ["Chemical"])).map((h) => h.id), ["CHEM-COAG", "CHEM-POLY"]);
  assert.deepEqual((await backend.search("", ["Chemical"])).map((h) => h.id), ["CHEM-COAG", "CHEM-POLY"]);
  assert.deepEqual((await backend.search("chemical_tank")).map((h) => h.id), ["PM-RB-A:STR-12UHB01"]);
  assert.deepEqual(await backend.search(""), []);
  assert.equal((await backend.search("Z09"))[0].score, 1);
});
