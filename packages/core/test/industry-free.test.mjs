import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { walkFiles } from "../../../scripts/mv.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// Whole identifiers and domain terms, not JavaScript: `.filter(` stays legal. Never narrow these to make a task pass.
export const TERMS = /\b(chlorine|chlorination|clarifier|turbidity|NTU|coagula\w*|flocculat\w*|backwash|disinfection|dosing|dose|reservoir|borehole|potable|Riverbend|Blue Drop|Green Drop|SANS 241|Reg\.? ?3630|ML\/d|MLD|raw[- ]water|water works|abstraction)\b/i;
export const IDENTS = /(?<![.\w])filters?\b(?!\s*\()|\b(breakthroughRisk|storageHours|CAPACITY_MLD|DESIGN_ML_D|centrifugal_pump|clarifier_drive|dosing_pump|RWP-[A-Z]|RS-(PS|CR|VC)\d|PRJ-RES\d|\d{2}[A-Z]{3}\d{2}|HLP-[A-C]|DP-\d|SEN-(RAW|FIN|FW|CLR|RES|OUT)|AST-(FLT|RES|SMP)|BLW-[AB]|(CL|RES)-\d|(PS|CR|VC)\d-\w+|(RAW|FW|FIN|CLR|OUT)-(turb|flow|cl|ph)|PRC-(BLOWER|CENTRIFUGAL|CLARIFIER|DOSING|RAW)|PRJ-(CL\d|RWM|PS\d|SLG|H\d{4}-DOSE)|SITE-RB)\b/;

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

test("the word test knows the Water pack's asset ids, tags and places", () => {
  const water = ["HLP-B", "DP-2", "SEN-RAW-turb", "SEN-FIN-cl", "SEN-FW-turb", "SEN-CLR-turb", "SEN-RES-1-level", "SEN-OUT-flow", "AST-FLT-F01", "AST-RES-2", "AST-SMP-RAW",
    "BLW-A", "CL-3", "RES-1-level", "PS1-flow", "CR2-out", "VC3-pos", "RAW-turb", "FIN-ph", "CLR-turb", "PRC-CLARIFIER", "PRC-DOSING-PUMP", "PRJ-CL4", "PRJ-RWM", "PRJ-PS2",
    "PRJ-SLG", "PRJ-H2025-DOSE", "SITE-RB"];
  assert.deepEqual(water.filter((w) => scan(`"${w}"`).length !== 1), []);
  // lookalikes in other words and generic ids stay legal
  assert.deepEqual(["IDP-2", "ACL-3", "ORG-OWNER", "PRJ-ABC", "MSG-H1", "SITE-1", "PRC-PERMIT", "PS-1", "AST-PUMP"].flatMap((w) => scan(`"${w}"`)), []);
});

test("the core carries no water word", () => {
  const hits = walkFiles(ROOT, "packages/core")
    .filter((f) => !f.startsWith("packages/core/test/"))
    .flatMap((f) => scan(fs.readFileSync(path.join(ROOT, f), "utf8")).map((h) => `${f}:${h.line}: ${h.term}`));
  assert.deepEqual(hits, []);
});
