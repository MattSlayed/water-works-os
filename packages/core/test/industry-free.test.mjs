import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { walkFiles } from "../../../scripts/mv.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// Whole identifiers and domain terms, not JavaScript: `.filter(` stays legal. Never narrow these to make a task pass.
export const TERMS = /\b(chlorine|chlorination|clarifier|turbidity|NTU|coagula\w*|flocculat\w*|backwash|disinfection|dosing|dose|reservoir|borehole|potable|Riverbend|Blue Drop|Green Drop|SANS 241|Reg\.? ?3630|ML\/d|MLD|raw[- ]water|water works|abstraction)\b/i;
export const IDENTS = /(?<![.\w])filters?\b(?!\s*\()|\b(breakthroughRisk|storageHours|CAPACITY_MLD|DESIGN_ML_D|centrifugal_pump|clarifier_drive|dosing_pump|RWP-[A-Z]|RS-(PS|CR|VC)\d|PRJ-RES\d|\d{2}[A-Z]{3}\d{2})\b/;

const scan = (text) => text.split("\n").flatMap((line, i) => {
  const m = line.match(TERMS) || line.match(IDENTS);
  return m ? [{ line: i + 1, term: m[0] }] : [];
});

test("the word test knows JavaScript from water", () => {
  assert.deepEqual(scan("const f = xs.filter(Boolean)"), []);
  assert.deepEqual(scan("tools are filtered"), []);
  assert.deepEqual(scan("filterToWaste"), []);
  assert.deepEqual(scan("// the clarifier").map((h) => h.term), ["clarifier"]);
  assert.deepEqual(scan("each filter").map((h) => h.term), ["filter"]);
});

test("the core carries no water word", () => {
  const hits = walkFiles(ROOT, "packages/core")
    .filter((f) => !f.startsWith("packages/core/test/"))
    .flatMap((f) => scan(fs.readFileSync(path.join(ROOT, f), "utf8")).map((h) => `${f}:${h.line}: ${h.term}`));
  assert.deepEqual(hits, []);
});
