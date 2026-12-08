// Rollups (floor story plan, Task 7): Riverbend sits under its owner, and each place gets a topics-only summary per
// clearance level, built from what that level may see, that never names who asked or captured.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { buildRollups } from "../src/rollup.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER", "WWOS_GEMINI_API_KEY", "WWOS_GEMINI_PROVIDER", "WWOS_EMBED_URL"]) delete process.env[k];

const sys = createSystem({ seed: 7 }), ont = sys.ont;
const tag = (t) => ont.list("Asset", (a) => a.positionTag === t)[0];
const AT = sys.tel.now(), DAY = AT.slice(0, 10);
const hlpB = tag("HLP-B"), chlA = tag("CHL-A"), named = ont.get("P-002").name;
ont.upsert({ id: "KN-RB1", type: "KnowledgeNote", text: "Soft foot under the motor on HLP-B, shimmed the drive end", assetId: hlpB.id, status: "candidate", source: "capture",
  authorId: "P-028", contributorId: "P-028", minClearance: "technician", at: AT });
ont.upsert({ id: "KN-RB2", type: "KnowledgeNote", text: `${named} and P-028 found soft foot recurring under the motor`, assetId: hlpB.id, status: "stable",
  authorId: "P-028", verified: [{ by: "human:reliability_engineer", at: AT }], at: AT });
ont.upsert({ id: "ISS-RB1", type: "Issue", title: `HLP-B rocks after a start, says ${named}`, state: "open", raisedBy: "P-028", assetId: hlpB.id, at: AT });
ont.upsert({ id: "KN-RB6", type: "KnowledgeNote", text: "Chlorinator vacuum regulator weeps at the inlet", assetId: chlA.id, status: "stable", verified: [{ by: "human:reliability_engineer", at: AT }], at: AT });
// an older stored answer that still kept its question: a rollup never reads it
ont.upsert({ id: "ANS-RB1", type: "Answer", question: "why does HLP-B rock on its base", answer: "Soft foot.", minClearance: "technician", at: AT });

test("SITE-RB belongs to ORG-OWNER and seeded ids are unchanged", () => {
  assert.equal(ont.get("SITE-RB").orgId, "ORG-OWNER");
  assert.ok(ont.links("SITE-RB", { rel: "PART_OF", dir: "out" }).some((l) => l.to === "ORG-OWNER"));
  assert.deepEqual(["HLP-A", "HLP-B", "DP-1", "CHL-A", "HLP-E"].map((t) => tag(t).id), ["AST-80576", "AST-85704", "AST-74253", "AST-50676", "AST-50170"]);
});

test("Z07 today at supervisor lists HLP-B topics with counts", () => {
  const ids = buildRollups(ont, { at: AT });
  const r = ont.get(`ROL-supervisor-Z07-${DAY}`);
  assert.ok(ids.includes(r.id));
  assert.deepEqual([r.type, r.place, r.level, r.minClearance, r.at], ["Rollup", { kind: "zone", id: "Z07" }, "supervisor", "supervisor", AT]);
  const it = r.items.find((i) => i.assetId === hlpB.id);
  // topics come from the verified note only; the candidate capture KN-RB1 still counts but lends no words (R2)
  assert.ok(it.topics.some((t) => t.includes("soft foot")) && !it.topics.some((t) => t.includes("shimm")), JSON.stringify(it.topics));
  assert.deepEqual([it.captures, it.verified, it.cases], [1, 1, 1]);
  assert.deepEqual([...it.cites].sort(), ["ISS-RB1", "KN-RB1", "KN-RB2"]);
  assert.ok(ont.get(`ROL-manager-SITE-RB-${DAY}`).items.some((i) => i.assetId === hlpB.id), "the works manager sees the same across the site");
});

test("a rollup names no one", () => {
  const all = ont.list("Rollup");
  assert.ok(all.length >= 6);
  const words = [...new Set(ont.list("Person").flatMap((p) => String(p.name).split(/\s+/)))].filter((w) => w.length >= 4);
  for (const r of all) {
    const s = JSON.stringify(r);
    assert.ok(!/P-\d{3}/.test(s), `${r.id} carries a person id`);
    for (const w of words) assert.ok(!new RegExp(`\\b${w}\\b`, "i").test(s), `${r.id} names ${w}`);
    assert.ok(!s.includes("why does HLP-B rock"), `${r.id} carries a question`);
  }
});

test("an operator rollup excludes Z06 content and its minClearance is operator", () => {
  const ids = buildRollups(ont, { at: AT, levels: ["operator", "supervisor"] });
  const op = ont.get(`ROL-operator-SITE-RB-${DAY}`);
  assert.deepEqual([op.minClearance, op.place], ["operator", { kind: "site", id: "SITE-RB" }]);
  assert.ok(op.items.some((i) => i.assetId === hlpB.id));
  assert.ok(!op.items.some((i) => i.assetId === chlA.id || ont.get(i.assetId).zoneId === "Z06"));
  assert.ok(!ids.includes(`ROL-operator-Z06-${DAY}`) && !ont.get(`ROL-operator-Z06-${DAY}`));
  assert.ok(ont.get(`ROL-supervisor-SITE-RB-${DAY}`).items.some((i) => i.assetId === chlA.id), "a supervisor does see the chlorinator");
});

test("rebuilding the same day upserts, not duplicates", () => {
  const first = buildRollups(ont, { at: AT }), count = ont.list("Rollup").length;
  ont.upsert({ id: "KN-RB3", type: "KnowledgeNote", text: "Coupling guard rattles at full speed", assetId: hlpB.id, status: "candidate", source: "capture", minClearance: "technician", at: AT });
  const rows = sys.audit.all().length;
  const again = buildRollups(ont, { at: AT, audit: sys.audit });
  assert.deepEqual(again, first);
  assert.equal(ont.list("Rollup").length, count);
  assert.equal(ont.get(`ROL-supervisor-Z07-${DAY}`).items.find((i) => i.assetId === hlpB.id).captures, 2);
  assert.equal(sys.audit.all().slice(rows).filter((a) => a.action === "build_rollups").length, 1);
});

test("an outside viewer without job history reads a rollup with no topic from a candidate capture (R2)", async () => {
  buildRollups(ont, { at: AT });
  const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel: sys.tel }), p = ont.get("P-012");
  const outside = { id: p.id, kind: "person", role: p.role, clearance: p.clearance, outside: { clientId: "c", private: false } };
  const r = await tools.find((t) => t.name === "get").run({ id: `ROL-operator-SITE-RB-${DAY}` }, outside);
  assert.ok(r.found, "the rollup itself stays open to every role");
  const s = JSON.stringify(r.item).toLowerCase();
  // KN-RB1 and KN-RB3 are candidate captures, which this viewer cannot fetch; KN-RB2 is verified and stays
  for (const w of ["shimm", "drive", "coupl", "rattl"]) assert.ok(!s.includes(w), `the rollup leaks "${w}" from a candidate note: ${r.item.text}`);
  assert.ok(s.includes("soft foot recur"), r.item.text);
  assert.equal((await tools.find((t) => t.name === "get").run({ id: "KN-RB1" }, outside)).found, false);
});

test("a note the level can see that names a hidden object lends no hidden name or id to that level's rollup", () => {
  // verified, on HLP-B (operators see it), but naming the Z06 chlorinator by name, tag and id
  ont.upsert({ id: "KN-RB7", type: "KnowledgeNote", text: `${chlA.name} ${chlA.id} CHL-A feed line couples here`, assetId: hlpB.id, status: "stable",
    verified: [{ by: "human:reliability_engineer", at: AT }], at: AT });
  ont.upsert({ id: "KN-RB8", type: "KnowledgeNote", topic: `${chlA.id} dosing`, text: "x", assetId: hlpB.id, status: "stable", verified: [{ by: "human:reliability_engineer", at: AT }], at: AT });
  buildRollups(ont, { at: AT, levels: ["operator", "supervisor"] });
  const op = JSON.stringify(ont.get(`ROL-operator-SITE-RB-${DAY}`)).toLowerCase();
  for (const w of ["chlor", chlA.id.toLowerCase(), "chl-a"]) assert.ok(!op.includes(w), `the operator rollup carries "${w}": ${op}`);
  assert.ok(op.includes("feed line"), op);
  const sup = ont.get(`ROL-supervisor-SITE-RB-${DAY}`).items.find((i) => i.assetId === hlpB.id).topics.join(" ");
  assert.ok(sup.includes("ast-50676") || sup.includes("AST-50676"), sup);
});

test("a cited note raised above a level, or withdrawn, leaves that level's rollup at once, with no explicit rebuild", () => {
  buildRollups(ont, { at: AT, levels: ["operator", "supervisor"] });
  const topics = (lvl) => JSON.stringify(ont.get(`ROL-${lvl}-SITE-RB-${DAY}`)).toLowerCase();
  assert.ok(topics("operator").includes("soft foot"), "built with the verified KN-RB2");
  ont.upsert({ id: "KN-RB2", type: "KnowledgeNote", minClearance: "supervisor" });
  const op = ont.get(`ROL-operator-SITE-RB-${DAY}`);
  assert.ok(!topics("operator").includes("soft foot"), `the operator rollup still carries the raised note: ${op.text}`);
  assert.ok(!op.items.some((i) => i.cites.includes("KN-RB2")));
  assert.equal(op.at, AT, "the rebuild keeps the rollup's own time");
  assert.ok(topics("supervisor").includes("soft foot"), "a supervisor still sees it");
  ont.upsert({ id: "KN-RB2", type: "KnowledgeNote", state: "withdrawn" });
  assert.ok(!topics("supervisor").includes("soft foot"), "a withdrawn note leaves every level");
});
