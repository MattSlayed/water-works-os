import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { walkFiles } from "../../../scripts/mv.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// Whole identifiers and domain terms, not JavaScript: `.filter(` stays legal. Never narrow these to make a task pass.
export const TERMS = /\b(chlorine|chlorination|clarifier|turbidity|NTU|coagula\w*|flocculat\w*|backwash|disinfection|dosing|dose|reservoir|borehole|potable|Riverbend|Blue Drop|Green Drop|SANS 241|Reg\.? ?3630|ML\/d|MLD|raw[- ]water|water works|abstraction)\b/i;
export const IDENTS = /(?<![.\w])filters?\b(?!\s*\()|\b(breakthroughRisk|storageHours|CAPACITY_MLD|DESIGN_ML_D|centrifugal_pump|clarifier_drive|dosing_pump|RWP-[A-Z]|RS-(PS|CR|VC)\d|PRJ-RES\d|\d{2}[A-Z]{3}\d{2}|HLP-[A-Z](_\w+)?|DP-\d+|SEN-[A-Z0-9]+-\w+|AST-(FLT|RES|SMP)|BLW-[A-Z]|(CL|RES|RWR|BWR|RAW|VC|PS)-\d+\w*|RES-CWR\d*|(PS|CR|VC)\d+-\w+|(RAW|FW|FIN|CLR|OUT)-(turb|flow|cl|ph)|(CHL|BWP|SLP)-[A-Z]|RS-[A-Z]+\d*|F-(FILT|HLP|INTAKE|CLAR|DISINF)\w*|PU-(filt|disinf|clar|storage|pumping|sludge|intake|inlet)|PRC-(BLOWER|CENTRIFUGAL|CLARIFIER|DOSING|RAW)\w*|PRJ-(CL\d+|RWM|PS\d+|SLG|FMR|INT|H\d{4}-DOSE)|POS-F\d+|PRT-(DP|HLP|SMP)|(PM|WB|RWM|SITE)-RB|RB-[A-Z]+-\d+|(RWP|DOS|CLB|FPR|MFC|SLD)-\d+|SOP-(COAG|FLT|PMP|ISO)|CHEM-(COAG|LIME|POLY|CL\d)|REQ-BD-|CHN-GRP-CL\d)\b/;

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
    "PRJ-SLG", "PRJ-H2025-DOSE", "SITE-RB", "HLP-D", "HLP-E", "HLP-H", "DP-10", "SEN-F03-turb", "SEN-F07-headloss", "SEN-HLP-A-vib", "SEN-PS1-flow", "RAW-01",
    "VC-1", "PS-1", "PS-2", "PS12-flow", "PRJ-FMR", "PRJ-INT", "PRJ-CL12", "PRC-RAW_SAMPLING-v1", "PRC-CENTRIFUGAL_PUMP", "RS-CR1", "RS-RES1", "RS-PS2", "CL-1_Wall", "RWR-1",
    "BWR-1", "RES-CWR1", "CHL-A", "BWP-B", "SLP-A", "F-FILT", "PU-disinf", "POS-F09", "PRT-HLP-A-05", "PM-RB", "RWM-RB",
    "RB-PID-01", "RB-GA-001", "RB-L-001", "HLP-A_Base", "HLP-B_Bearing_DE", "RWP-1", "DOS-1", "CLB-1", "FPR-1", "MFC-1", "SLD-1", "SOP-COAG-01", "SOP-FLT-02", "CHEM-COAG",
    "CHEM-CL2", "CHEM-LIME", "CHEM-POLY", "REQ-BD-CAL", "PU-sludge", "PU-intake", "PU-inlet", "CHN-GRP-CL3"];
  assert.deepEqual(water.filter((w) => scan(`"${w}"`).length !== 1), []);
  // lookalikes in other words and generic ids stay legal
  assert.deepEqual(["IDP-2", "ACL-3", "ORG-OWNER", "PRJ-ABC", "MSG-H1", "SITE-1", "PRC-PERMIT", "OPS-1", "AST-PUMP", "SEN-00012", "RSA-256", "IDP-10"].flatMap((w) => scan(`"${w}"`)), []);
});

test("the core carries no water word", () => {
  const hits = walkFiles(ROOT, "packages/core")
    .filter((f) => !f.startsWith("packages/core/test/"))
    .flatMap((f) => scan(fs.readFileSync(path.join(ROOT, f), "utf8")).map((h) => `${f}:${h.line}: ${h.term}`));
  assert.deepEqual(hits, []);
});

// the executive overview and the twin-view logic move into modules later, so they are held to the same rule now
test("the overview and twin-view logic carry no water word", () => {
  for (const f of ["src/overview.mjs", "src/asset-health.mjs", "src/asset-classes.mjs", "src/asset-place.mjs", "src/asset-assessment.mjs", "src/lessons.mjs", "src/teach.mjs"]) {
    if (!fs.existsSync(path.join(ROOT, f))) continue; // asset-classes.mjs arrives with the class view
    assert.deepEqual(scan(fs.readFileSync(path.join(ROOT, f), "utf8")).map((h) => `${f}:${h.line}: ${h.term}`), []);
  }
});

// a module runs on any pack (platform design §6.5): its own source names no water fact; its tests may
test("modules carry no water word", () => {
  const hits = walkFiles(ROOT, "packages/modules")
    .filter((f) => !/^packages\/modules\/[^/]+\/test\//.test(f))
    .flatMap((f) => scan(fs.readFileSync(path.join(ROOT, f), "utf8")).map((h) => `${f}:${h.line}: ${h.term}`));
  assert.deepEqual(hits, []);
});
