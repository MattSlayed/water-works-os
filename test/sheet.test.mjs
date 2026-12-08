import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sheetSvg } from "../src/drawings/sheet.mjs";
import { parseDexpi, parseXml } from "../src/ingest/dexpi.mjs";

const xml = (n, rev = "A") => readFileSync(new URL(`../packages/packs/water/data/drawings/RB-PID-${n}_${rev}.xml`, import.meta.url), "utf8");
const SHEETS = ["01", "02", "03", "04", "05", "06", "07", "08"];

test("every P&ID sheet renders as well-formed SVG with each item tagged for selection", () => {
  for (const n of SHEETS) {
    const s = sheetSvg(xml(n)), d = parseDexpi(xml(n));
    assert.equal(s.number, `RB-PID-${n}`);
    assert.doesNotThrow(() => parseXml(s.svg), n);
    for (const e of d.equipment) assert.ok(s.svg.includes(`data-tag="${e.tag}"`), `${n}: ${e.tag}`);
    for (const g of d.segments) assert.ok(s.svg.includes(`data-line="${g.line}"`), `${n}: ${g.line}`);
  }
});

test("a line leaving the sheet ends at an off-sheet connector naming the other sheet", () => {
  const s = sheetSvg(xml("05")).svg;
  assert.match(s, /<g class="eq off" data-tag="16UGH01"[^>]*>.*?16UGH01 · sheet 07/);
});

test("what the viewer may not see is left out entirely: equipment, its machines, its lines, its instruments", () => {
  const hidden = ["16UHC01", "CHL-A", "CHL-B"], full = sheetSvg(xml("07")).svg;
  assert.ok(hidden.every((t) => full.includes(t)), "the unpruned sheet shows the chlorine house");
  const s = sheetSvg(xml("07"), (t) => !hidden.includes(t)).svg;
  for (const t of hidden) assert.ok(!s.includes(t), `${t} leaked`);
  const d = parseDexpi(xml("07"));
  for (const g of d.segments.filter((x) => hidden.includes(x.from) || hidden.includes(x.to))) assert.ok(!s.includes(`data-line="${g.line}"`), g.line);
  assert.ok(s.includes('data-tag="16UGH01"'), "the rest of the sheet still draws");
  assert.doesNotThrow(() => parseXml(s));
});

test("drawn lists equipment, machines and off-sheet tags, not instruments", () => {
  const s = sheetSvg(xml("05"));
  assert.ok(s.drawn.includes("15UFB01") && s.drawn.includes("16UGH01"), "equipment and off-sheet");
  const s1 = sheetSvg(xml("01"));
  assert.ok(s1.drawn.includes("RWP-A"), "machine");
  assert.ok(!s1.drawn.includes("11CF01"), "instrument");
});

test("tags are keyboard-focusable buttons with labels, and the sheet styles sel/up/dn", () => {
  const s = sheetSvg(xml("01")).svg;
  assert.match(s, /<g class="eq" data-tag="10UPA01" tabindex="0" role="button" aria-label="10UPA01 pump house">/);
  assert.match(s, /<g class="eq m" data-tag="RWP-A" tabindex="0" role="button" aria-label="RWP-A machine">/);
  assert.match(sheetSvg(xml("05")).svg, /<g class="eq off" data-tag="16UGH01" tabindex="0" role="button" aria-label="16UGH01 on sheet 07">/);
  for (const c of [".sel", ".up", ".dn"]) assert.ok(s.includes(c), c);
  assert.doesNotThrow(() => parseXml(s));
});

test("instruments and tag-table rows are focusable too, inside an SVG exposed as a group", () => {
  assert.match(sheetSvg(xml("01")).svg, /<g class="in" data-tag="11CF01" tabindex="0" role="button" aria-label="11CF01 instrument">/);
  assert.match(sheetSvg(xml("05")).svg, /<text [^>]*data-tag="F01" tabindex="0" role="button" aria-label="F01 filter"/);
  assert.match(sheetSvg(xml("01")).svg, /^<svg [^>]*role="group"/);
});
test("the sheet's own styles are scoped to the sheet, so they can't restyle the rest of the page", () => {
  const { svg } = sheetSvg(xml("01"));
  assert.match(svg, /^<svg[^>]* class="pid"/);
  const css = svg.match(/<style>(.*?)<\/style>/s)[1];
  for (const rule of css.split("}").filter(Boolean)) for (const sel of rule.split("{")[0].split(",")) assert.match(sel.trim(), /^\.pid\b/, sel);
});
