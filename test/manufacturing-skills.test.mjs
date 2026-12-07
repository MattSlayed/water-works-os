// Anthropic's Claude for Manufacturing skills, vendored unmodified in skills/ and served beside the released context pack.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSystem } from "../src/system.mjs";
import { buildPack, packPaths, packSources, servedPack, contextResources, getContextTool, VENDORED } from "../src/context-pack.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sys = createSystem({ seed: 7 });
const m = sys.ont.list("Person", (p) => p.role === "works_manager")[0], manager = { id: m.id, kind: "person", clearance: m.clearance, role: m.role };
const SKILLS = ["breakdown-diagnosis", "breakdown-to-next-report", "daily-production-report", "data-consolidate", "inspection-to-capa", "ncr-writeup", "root-cause-capa"];
const RB = "skills/manufacturing/RIVERBEND.md";

test("the pack lists the manufacturing skills: CLAUDE.md points at skills/, RIVERBEND.md names each vendored skill", () => {
  const pack = buildPack(sys.ont, manager);
  assert.ok(packPaths(packSources(sys.ont)).includes(RB));
  assert.match(pack["CLAUDE.md"], /5\. `skills\/`: .*manufacturing\./);
  assert.equal(pack[RB], fs.readFileSync(path.join(ROOT, RB), "utf8"));
  const skills = Object.keys(VENDORED).filter((p) => p.endsWith("/SKILL.md")).map((p) => p.split("/")[2]);
  assert.deepEqual(skills, SKILLS);
  for (const s of SKILLS) assert.match(pack[RB], new RegExp(`^- \`${s}/SKILL\\.md\`: `, "m"), s);
  assert.ok(Object.keys(VENDORED).every((p) => p.endsWith(".md")) && !fs.existsSync(path.join(ROOT, "skills", "shared", "scripts")), "no scripts vendored");
  for (const t of ["NetSuite", "Infor M3", "Microsoft 365", "Fusion"]) assert.ok(pack[RB].includes(t), `RIVERBEND.md says ${t} is not wired`);
});

test("a vendored skill file is served verbatim by path, over the tool and MCP resources, and in no full listing", async () => {
  const p = "skills/manufacturing/breakdown-diagnosis/SKILL.md", disk = fs.readFileSync(path.join(ROOT, p), "utf8");
  assert.ok(disk.startsWith("---\nname: breakdown-diagnosis\n"));
  assert.deepEqual(servedPack(sys.ont, manager, { path: p }).files, { [p]: disk });
  assert.equal((await getContextTool(sys.ont).run({ path: "skills/shared/approval-gates.md" }, manager)).files["skills/shared/approval-gates.md"], fs.readFileSync(path.join(ROOT, "skills/shared/approval-gates.md"), "utf8"));
  const res = contextResources(sys.ont);
  assert.equal(res.read(`wateros://context/${p}`, manager).contents[0].text, disk);
  assert.ok(!Object.keys(servedPack(sys.ont, manager).files).some((x) => Object.hasOwn(VENDORED, x)));
  assert.ok(!res.list(manager).some((r) => Object.hasOwn(VENDORED, r.name)));
});

test("an unknown or unvendored skill path is refused as an unknown pack path is", async () => {
  const refused = { status: 404, code: -32002 };
  for (const p of ["nope.md", "skills/manufacturing/quote-build/SKILL.md", "skills/manufacturing/nope/SKILL.md", "skills/manufacturing/../../.env", "skills/manufacturing/LICENSE", "skills/manufacturing/NOTICE"]) {
    assert.throws(() => servedPack(sys.ont, manager, { path: p }), (e) => e.status === refused.status && e.code === refused.code && /not found/.test(e.message), p);
    assert.throws(() => contextResources(sys.ont).read(`wateros://context/${p}`, manager), (e) => e.code === refused.code, p);
    await assert.rejects(getContextTool(sys.ont).run({ path: p }, manager), /not found/, p);
  }
});

// the plugin's skills/ is skills/manufacturing/ here, so a link from shared/ back into skills/ takes RIVERBEND.md's one rule
test("the vendored files' relative links resolve to served files, except into the skills that were not vendored", () => {
  const skipped = /^skills\/manufacturing\/(onboarding|custom-connector|supplier-quote-request)\//;
  assert.match(fs.readFileSync(path.join(ROOT, RB), "utf8"), /a link from `skills\/shared\/` into `skills\/<skill>\/` means `skills\/manufacturing\/<skill>\/`/);
  for (const [p, text] of Object.entries(VENDORED)) for (const [link] of text.matchAll(/(?:\.\.\/)+[\w/.-]+?\.md\b/g)) {
    const to = path.posix.normalize(path.posix.join(path.posix.dirname(p), link)).replace(/^skills\/skills\//, "skills/manufacturing/");
    assert.ok(Object.hasOwn(VENDORED, to) || skipped.test(to), `${p} links ${link}`);
  }
});

test("the image ships the skills folder the pack reads at start-up", () => {
  assert.match(fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8"), /^COPY skills \.\/skills$/m);
  for (const f of [".dockerignore", ".gcloudignore"]) assert.match(fs.readFileSync(path.join(ROOT, f), "utf8"), /^!skills\/\*\*$/m, f);
});
