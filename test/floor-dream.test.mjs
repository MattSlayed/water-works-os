import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createSystem } from "../src/system.mjs";
import { saveState, loadState } from "../src/state.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { AGENT_SPECS } from "../src/agents.mjs";
import { dreamPromotion } from "@novatek/core/harness.mjs";
import { wordDream } from "../src/dream.mjs";
import { plantDreamWeek } from "../src/evals.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const SYS = { id: "SYSTEM", kind: "person", clearance: "manager", role: "system" };
const person = (sys, id) => ({ kind: "person", id, clearance: sys.ont.get(id).clearance, role: sys.ont.get(id).role });
const act = (sys, who, action, params) => sys.actions.invoke({ action, params, actor: person(sys, who) });
const dreamOn = (sys) => sys.runtime.run("Plant Dream", { actingUser: SYS, chain: false, trigger: { kind: "schedule" } });
const reportOf = (sys) => sys.ont.list("DreamReport").at(-1);
const similarLinks = (sys) => sys.ont.list("KnowledgeNote").flatMap((n) => sys.ont.links(n.id, { rel: "SIMILAR_TO", dir: "out" })).length;
const week = () => { const sys = createSystem({ seed: 7 }); return { sys, w: plantDreamWeek(sys) }; };

test("tier 1: rebuilds rollups, links similar notes once, counts recurrence", () => {
  const { sys, w } = week();
  const r = dreamOn(sys);
  assert.equal(r.status, "completed", r.error);
  const links = similarLinks(sys);
  assert.ok(links >= 3, `the three soft-foot captures are linked (${links})`);
  assert.ok(reportOf(sys).written.some((x) => /^ROL-supervisor-Z07-/.test(x)), "the Z07 rollup is rebuilt");
  assert.ok(sys.ont.get(`ROL-supervisor-Z07-${sys.tel.now().slice(0, 10)}`));
  const p = sys.ont.list("Pattern", (x) => x.kind === "fault")[0];
  assert.ok(p && p.count >= 3 && w.captures.every((id) => p.cites.includes(id)), JSON.stringify(p));
  dreamOn(sys);
  assert.equal(similarLinks(sys), links, "a second dream adds no link");
  assert.equal(sys.ont.list("DreamReport").length, 1, "one report a night");
});

test("tier 2: merges the three candidates into one crediting three contributors; unmerge restores them after a restart", () => {
  const { sys, w } = week();
  dreamOn(sys);
  const m = reportOf(sys).merged[0];
  assert.ok(m, "a merge is reported");
  assert.equal(m.intoId, w.captures[0]);
  assert.deepEqual([...m.fromIds].sort(), w.captures.slice(1).sort());
  const into = sys.ont.get(m.intoId);
  assert.equal(new Set(into.contributorIds).size, 3);
  for (const id of m.fromIds) {
    assert.equal(sys.ont.get(id).state, "merged");
    assert.ok(sys.ont.links(id, { rel: "MERGED_INTO", dir: "out" }).some((l) => l.to === m.intoId));
  }
  const f = path.join(mkdtempSync(path.join(tmpdir(), "wwos-dream-")), "state.json");
  saveState(f, sys);
  const b = createSystem({ seed: 7, state: loadState(f, 7) });
  const r = act(b, "P-002", "unmerge", { intoId: m.intoId });
  assert.equal(r.status, "done", r.reason);
  for (const id of m.fromIds) {
    assert.notEqual(b.ont.get(id).state, "merged");
    assert.equal(b.ont.links(id, { rel: "MERGED_INTO", dir: "out" }).length, 0);
  }
  assert.deepEqual(b.ont.get(m.intoId).contributorIds ?? null, null, "the credit is back to the one contributor");
  assert.equal(b.ont.get(m.intoId).mergedFrom ?? null, null);
});

test("a verified note is never merged by the dream's merge action", () => {
  const { sys, w } = week();
  const r = sys.actions.invoke({ action: "merge_candidates", params: { intoId: w.captures[0], fromIds: [w.verifiedC] }, actor: { kind: "agent", id: "Plant Dream", clearance: "manager", onBehalfOf: "SYSTEM" }, autonomy: "act" });
  assert.equal(r.status, "refused");
  assert.match(r.reason, /only candidates merge/);
});

test("tier 3: a contradiction item for HLP-C, never auto-resolved", () => {
  const { sys, w } = week();
  const before = JSON.stringify(sys.ont.get(w.verifiedC));
  dreamOn(sys);
  assert.equal(JSON.stringify(sys.ont.get(w.verifiedC)), before, "the verified note is unchanged");
  const it = reportOf(sys).items.find((i) => i.category === "contradiction");
  assert.ok(it, JSON.stringify(reportOf(sys).items));
  assert.equal(it.subject, w.verifiedC);
  assert.equal(it.state, "open");
  assert.match(it.why, /HLP-C/);
  assert.match(it.why, /drive end/);
});

test("no verified note, procedure or AgentRelease changes during a dream", () => {
  const { sys } = week();
  const guarded = () => Object.fromEntries(sys.ont.list(null, (o) => (o.type === "KnowledgeNote" && o.verified) || o.type === "Procedure" || o.type === "AgentRelease")
    .map((o) => [o.id, createHash("sha256").update(JSON.stringify(o)).digest("hex")]));
  const before = guarded();
  assert.ok(Object.keys(before).length > 3);
  dreamOn(sys);
  dreamOn(sys);
  assert.deepEqual(guarded(), before);
});

test("a superseded note becomes a \"retire\" item, and accepting it archives the note", () => {
  const { sys, w } = week();
  dreamOn(sys);
  const rep = reportOf(sys), it = rep.items.find((i) => i.category === "retire" && i.subject === w.superseded);
  assert.ok(it, JSON.stringify(rep.items));
  assert.equal(sys.ont.get(w.superseded).state, undefined, "proposed, not done");
  assert.equal(act(sys, "P-003", "resolve_dream_item", { reportId: rep.id, itemId: it.id, verdict: "accept" }).status, "done");
  assert.equal(sys.ont.get(w.superseded).state, "withdrawn");
  assert.equal(reportOf(sys).items.find((i) => i.id === it.id).state, "accepted");
  // an operator may not resolve the report
  const other = reportOf(sys).items.find((i) => i.state === "open");
  assert.equal(act(sys, "P-043", "resolve_dream_item", { reportId: rep.id, itemId: other.id, verdict: "dismiss" }).status, "refused");
});

test("a pattern of recurring soft foot on the HLP family is a Pattern (proposed) and a steward suggestion to a c-author holder", () => {
  const { sys } = week();
  dreamOn(sys);
  const p = sys.ont.list("Pattern", (x) => x.kind === "fault" && x.subject.assetFamily === "centrifugal_pump")[0];
  assert.ok(p, "a fault pattern on the family");
  assert.equal(p.status, "proposed");
  assert.match(p.text, /soft foot/i);
  const rep = reportOf(sys);
  assert.ok(rep.items.some((i) => i.category === "pattern" && i.subject === p.id));
  // the steward suggestion is a "steward" item; an engineer's accept sends it through record_suggestion
  const st = rep.items.find((i) => i.category === "steward" && i.subject === p.id);
  assert.ok(st, JSON.stringify(rep.items.map((i) => i.category)));
  const sugg = () => sys.ont.list("Suggestion", (x) => x.signal === "dream-pattern" && x.key === p.id);
  assert.equal(sugg().length, 0, "proposed, not sent");
  const r = act(sys, "P-003", "resolve_dream_item", { reportId: rep.id, itemId: st.id, verdict: "accept" });
  assert.equal(r.status, "done", r.reason);
  assert.ok(sugg().length >= 1);
  assert.ok(sugg().every((x) => ["P-002", "P-003"].includes(x.personId)), "plant SOP authors only");
});

test("a verify-merge accept runs verify_knowledge_note on the candidate, and the category is never promoted", () => {
  const { sys, w } = week();
  const c = sys.ont.get(w.verifiedC);
  sys.ont.upsert({ id: "KN-REP", type: "KnowledgeNote", text: c.text, authorId: "P-030", contributorId: "P-030", assetId: c.assetId, status: "candidate", source: "capture", minClearance: "technician", at: sys.tel.now() });
  const before = JSON.stringify(c);
  dreamOn(sys);
  const rep = reportOf(sys), it = rep.items.find((i) => i.category === "verify-merge" && i.cites.includes("KN-REP"));
  assert.ok(it, JSON.stringify(rep.items.map((i) => [i.category, i.cites])));
  assert.equal(it.subject, w.verifiedC);
  assert.equal(act(sys, "P-003", "resolve_dream_item", { reportId: rep.id, itemId: it.id, verdict: "accept" }).status, "done");
  const n = sys.ont.get("KN-REP");
  assert.ok(Array.isArray(n.verified) && n.verified.length === 1, JSON.stringify(n));
  assert.equal(n.status, "stable");
  assert.equal(JSON.stringify(sys.ont.get(w.verifiedC)), before, "the verified note is unchanged");
  assert.equal(dreamPromotion(sys.ont, "verify-merge"), "never");
  assert.equal(act(sys, "P-003", "promote_agent", { agent: "Plant Dream", to: "bounded", category: "verify-merge" }).status, "refused");
});

test("photo-only captures waiting for a transcript are never clustered, merged or contradicted", () => {
  const { sys } = week();
  const at = new Date(Date.parse(sys.tel.now()) - 864e5).toISOString();
  for (const [id, t] of [["KN-PH1", "HLP-A"], ["KN-PH2", "HLP-B"]]) {
    const a = sys.ont.list("Asset", (x) => x.positionTag === t)[0];
    sys.ont.upsert({ id, type: "KnowledgeNote", text: "Needs a transcript (image/jpeg)", needsTranscript: true, transcript: null, authorId: "P-028", contributorId: "P-028", assetId: a.id, status: "candidate", source: "capture", minClearance: "technician", at });
  }
  dreamOn(sys);
  for (const id of ["KN-PH1", "KN-PH2"]) assert.notEqual(sys.ont.get(id).state, "merged", id);
  const rep = reportOf(sys);
  assert.ok(!JSON.stringify([rep.merged, rep.items.map((i) => i.cites), rep.written]).includes("KN-PH"), "in nothing the dream wrote");
  const r = sys.actions.invoke({ action: "merge_candidates", params: { intoId: "KN-PH1", fromIds: ["KN-PH2"] }, actor: { kind: "agent", id: "Plant Dream", clearance: "manager", onBehalfOf: "SYSTEM" }, autonomy: "act" });
  assert.equal(r.status, "refused", "merge_candidates refuses them too");
});

test("rejection recurrence by agent is a Pattern naming the agent and reason, never who rejected", () => {
  const sys = createSystem({ seed: 7 });
  const now = sys.tel.now();
  for (let i = 0; i < 3; i++) sys.ont.upsert({ id: `LEV-T${i}`, type: "LearnedEval", agent: "Process Watch", case: {}, expect: "not x", reason: "P-003 says the sensor is off", reasonCode: "sensor-wrong", resolvedBy: "P-003", at: now });
  dreamOn(sys);
  const ps = sys.ont.list("Pattern", (x) => x.kind === "rejection" && x.key === "Process Watch|sensor-wrong");
  assert.equal(ps.length, 1);
  assert.deepEqual(ps[0].subject, { agent: "Process Watch" });
  assert.deepEqual([...ps[0].cites].sort(), ["LEV-T0", "LEV-T1", "LEV-T2"]);
  assert.match(ps[0].text, /sensor looks wrong/);
  assert.doesNotMatch(JSON.stringify(ps[0]), /P-\d{3}/);
});

test("question recurrence counts answers by the asset they cite, never askers or question text, private answers by count only", () => {
  const sys = createSystem({ seed: 7 });
  const a = sys.ont.list("Asset", (x) => x.positionTag === "HLP-A")[0], now = sys.tel.now();
  for (const [i, asker] of ["P-028", "P-030", "P-031"].entries()) sys.ont.upsert({ id: `ANS-${90 + i}`, type: "Answer", at: now, minClearance: "technician", by: "Site Agent", model: "m", answer: `How do I align ${a.positionTag}? asked by ${asker}`, citations: [{ id: a.id }], audience: [asker] });
  sys.ont.upsert({ id: "ANS-93", type: "Answer", at: now, minClearance: "technician", by: "Site Agent", model: null, answer: "x", citations: [{ id: a.id }], audience: null });
  dreamOn(sys);
  const ps = sys.ont.list("Pattern", (x) => x.kind === "question");
  assert.equal(ps.length, 1, JSON.stringify(ps));
  const p = ps[0];
  assert.deepEqual(p.subject, { assetId: a.id });
  assert.equal(p.count, 4);
  assert.deepEqual([...p.cites].sort(), [a.id, "ANS-93"].sort(), "a private answer lends its count, never its id");
  assert.match(p.text, /HLP-A came up in 4/);
  assert.doesNotMatch(JSON.stringify([p, reportOf(sys).items]), /P-\d{3}|align|ANS-9[012]/);
});

test("at most 20 items; the rest are counted in dropped", () => {
  const sys = createSystem({ seed: 7 });
  plantDreamWeek(sys, { extraSuperseded: 24 });
  dreamOn(sys);
  const rep = reportOf(sys);
  assert.equal(rep.items.length, 20);
  assert.ok(rep.dropped >= 6, `dropped ${rep.dropped}`);
  assert.equal(rep.items[0].category, "contradiction", "contradictions first");
});

test("a second run the same night keeps the report at 20 items and recounts dropped", () => {
  const sys = createSystem({ seed: 7 });
  plantDreamWeek(sys, { extraSuperseded: 24 });
  dreamOn(sys);
  const first = reportOf(sys).dropped;
  dreamOn(sys);
  const rep = reportOf(sys);
  assert.equal(sys.ont.list("DreamReport").length, 1, "the same night's report");
  assert.equal(rep.items.length, 20);
  assert.equal(rep.dropped, first, "the same items still wait; dropped is recounted, not added");
  const extra = { ...rep.items[0], id: "I99", key: "extra" };
  const r = sys.actions.invoke({ action: "write_dream_report", params: { items: [extra] }, actor: { kind: "agent", id: "Plant Dream", clearance: "manager", onBehalfOf: "SYSTEM" }, autonomy: "act" });
  assert.notEqual(r.status, "done", "the report itself refuses a 21st item");
  assert.equal(reportOf(sys).items.length, 20);
});

test("a pattern whose items the cap cut comes back on a quiet night with its pattern and steward items", () => {
  const sys = createSystem({ seed: 7 });
  plantDreamWeek(sys, { extraSuperseded: 24 });
  dreamOn(sys);
  const p = sys.ont.list("Pattern", (x) => x.kind === "fault")[0];
  assert.ok(p, "the fault pattern was found");
  assert.ok(!reportOf(sys).items.some((i) => i.subject === p.id), "night 1: the cap cut its items");
  sys.tel.tick(1440);
  dreamOn(sys);
  const night2 = reportOf(sys);
  assert.notEqual(night2.id, sys.ont.list("DreamReport")[0].id, "a second night");
  assert.deepEqual(night2.items.filter((i) => i.subject === p.id).map((i) => i.category).sort(), ["pattern", "steward"]);
  dreamOn(sys);
  assert.equal(sys.ont.list("DreamReport").flatMap((r) => r.items).filter((i) => i.subject === p.id).length, 2, "and only once");
});

test("no person id or name in any Pattern or DreamReport item text", () => {
  const { sys } = week();
  dreamOn(sys);
  const text = JSON.stringify([sys.ont.list("Pattern"), reportOf(sys).items, reportOf(sys).merged]);
  assert.doesNotMatch(text, /P-\d{3}/);
  for (const p of sys.ont.list("Person")) assert.ok(!text.includes(p.name), p.name);
});

test("dreamPromotion: retire can be promoted after 20 accepts at 90% or more; contradiction never", () => {
  const sys = createSystem({ seed: 7 });
  const plant = (category, accepted, dismissed) => sys.ont.upsert({ id: `DRM-T-${category}`, type: "DreamReport", minClearance: "engineer",
    items: [...Array(accepted).fill("accepted"), ...Array(dismissed).fill("dismissed")].map((state, i) => ({ id: `I${i}`, category, state, cites: [] })) });
  plant("retire", 19, 0);
  assert.match(dreamPromotion(sys.ont, "retire"), /^minCases/);
  plant("retire", 18, 2);
  assert.equal(dreamPromotion(sys.ont, "retire"), null);
  plant("retire", 17, 3);
  assert.match(dreamPromotion(sys.ont, "retire"), /^minAgreePct/);
  plant("contradiction", 20, 0);
  assert.equal(dreamPromotion(sys.ont, "contradiction"), "never");
});

test("a promoted category applies itself, with its item marked as the dream's and undoable", () => {
  const sys = createSystem({ seed: 7 });
  sys.ont.upsert({ id: "DRM-T", type: "DreamReport", minClearance: "engineer", items: Array.from({ length: 20 }, (_, i) => ({ id: `I${i}`, category: "retire", state: "accepted", cites: [] })) });
  assert.equal(act(sys, "P-003", "promote_agent", { agent: "Plant Dream", to: "bounded", category: "contradiction" }).status, "refused");
  const pr = act(sys, "P-003", "promote_agent", { agent: "Plant Dream", to: "bounded", category: "retire" });
  assert.equal(pr.status, "done", pr.reason);
  const w = plantDreamWeek(sys);
  dreamOn(sys);
  const it = reportOf(sys).items.find((i) => i.subject === w.superseded);
  assert.deepEqual([it.state, it.auto], ["accepted", true]);
  assert.equal(sys.ont.get(w.superseded).state, "withdrawn");
  assert.equal(reportOf(sys).items.find((i) => i.category === "contradiction").state, "open", "a contradiction stays with a person");
  // the undo is data on the item, so a person undoes it after a restart (Review Focus 3)
  assert.ok(it.undo, "the item carries its undo");
  const f = path.join(mkdtempSync(path.join(tmpdir(), "wwos-dream-")), "state.json");
  saveState(f, sys);
  const b = createSystem({ seed: 7, state: loadState(f, 7) });
  const r = act(b, "P-003", "undo_dream_item", { reportId: reportOf(b).id, itemId: it.id });
  assert.equal(r.status, "done", r.reason);
  assert.deepEqual([b.ont.get(w.superseded).state ?? null, b.ont.get(w.superseded).status], [null, "stable"]);
  assert.equal(reportOf(b).items.find((i) => i.id === it.id).state, "open", "back with a person");
  assert.equal(act(b, "P-003", "undo_dream_item", { reportId: reportOf(b).id, itemId: it.id }).status, "refused", "once");
});

test("Claude words contradiction and pattern items under the meter; without an answer the template stays", async () => {
  const { sys } = week();
  dreamOn(sys);
  const rep = reportOf(sys), spent = [];
  const spend = { allow: () => true, record: (x) => spent.push(x) };
  const asked = [];
  const n = await wordDream({ ont: sys.ont, reportId: rep.id, spend, ask: async ({ question, onUsage }) => { asked.push(question); onUsage({ input_tokens: 10, output_tokens: 10 }); return `Worded: ${question}`; } });
  const after = reportOf(sys).items;
  assert.equal(n, asked.length);
  assert.ok(after.filter((i) => ["contradiction", "pattern"].includes(i.category)).every((i) => i.why.startsWith("Worded: ")));
  assert.ok(after.filter((i) => i.category === "retire").every((i) => !i.why.startsWith("Worded: ")));
  assert.equal(spent.length, asked.length);
  const { sys: s2 } = week();
  dreamOn(s2);
  const before = JSON.stringify(reportOf(s2).items);
  await wordDream({ ont: s2.ont, reportId: reportOf(s2).id, spend: { allow: () => false, record() {} }, ask: async () => "never asked" });
  assert.equal(JSON.stringify(reportOf(s2).items), before, "at the spend cap the template text stays");
});

test("the day job runs the dream as SYSTEM after the stewards", () => {
  const { sys } = week();
  const srv = createServer(sys);
  srv.tick(24 * 60);
  const runs = sys.runtime.runs().filter((r) => r.trigger?.kind === "schedule").map((r) => r.agent);
  assert.ok(runs.indexOf("Plant Dream") > runs.indexOf("Agent Steward"), runs.join());
  const r = sys.runtime.runs().find((x) => x.agent === "Plant Dream");
  assert.deepEqual([r.actingUserId, r.status], ["SYSTEM", "completed"]);
  assert.equal(reportOf(sys).id, `DRM-${sys.tel.now().slice(0, 10)}`);
});

test("AGENT_SPECS.length === 24", () => {
  assert.equal(AGENT_SPECS.length, 24);
  const d = AGENT_SPECS.find((s) => s.name === "Plant Dream");
  assert.deepEqual([d.trigger.kind, d.mode, d.delegable], ["schedule", "assisted", false]);
});
