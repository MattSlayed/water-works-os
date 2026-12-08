// Fix wave 1, T1 (live round 1: A-work-pack, A-shift-cover, A-chat-intake): a Decision is never seen wider than what it
// produced, the Work Pack is drafted at its work order's level, and a re-run supersedes the earlier pack.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { rank } from "@novatek/core/ontology.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const mgr = { id: "P-001", clearance: "manager" };
const as = (s, id) => ({ kind: "person", id, clearance: s.ont.get(id).clearance });
const viewOf = (s, id) => s.ont.view({ id, clearance: s.ont.get(id).clearance });
const hlpb = (s) => s.ont.list("Asset", (a) => a.positionTag === "HLP-B")[0];
const packRun = (s, alertId) => s.runtime.run("Work Pack", { actingUser: mgr, scope: { alertId }, chain: false });
const raise = (s) => s.actions.invoke({ action: "raise_alert", params: { targetId: hlpb(s).id, title: "HLP-B test alert", score: 0.9 }, actor: as(s, "P-001") }).decision.objects[0];
const decisionOf = (s, id) => s.ont.list("Decision", (d) => (d.objects || []).includes(id))[0];

test("T1: the Work Pack is drafted at its work order's level, so the millwright who does the job opens it", () => {
  const s = createSystem({ seed: 7 });
  packRun(s, raise(s));
  const d = s.ont.list("Draft", (x) => x.kind === "work-pack" && x.state === "draft").at(-1);
  assert.ok(d, "a work pack was drafted");
  assert.ok(viewOf(s, "P-028").get(d.aboutId), "P-028 sees the work order");
  assert.ok(viewOf(s, "P-028").get(d.id), "and so the pack");
  // never above what the order already shows
  assert.ok(rank(d.minClearance) <= rank("technician"), d.minClearance);
});

test("T1: a draft_document Decision is levelled at its Draft, so the body never reaches a viewer below it", () => {
  const s = createSystem({ seed: 7 });
  // Drop Pack drafts as itself (manager, the acting user) with no level named
  s.runtime.run("Drop Pack", { actingUser: mgr, chain: false });
  const d = s.ont.list("Draft", (x) => x.kind === "drop-pack").at(-1), dec = decisionOf(s, d.id);
  assert.equal(d.minClearance, "manager");
  assert.ok(dec.params.body, "the decision carries the body");
  for (const id of ["P-012", "P-028", "P-011"]) assert.equal(viewOf(s, id).get(dec.id), null, `${id} must not see ${dec.id}`);
  assert.ok(s.ont.view(mgr).get(dec.id));
});

test("T1: across a plant's run, no one sees a Decision whose produced objects are above them", () => {
  const s = createSystem({ seed: 7 });
  packRun(s, raise(s));
  for (const a of ["Shift Cover", "Drop Pack", "Shift Handover", "Permit Guard"]) s.runtime.run(a, { actingUser: mgr, chain: false });
  const people = s.ont.list("Person").filter((p) => rank(p.clearance) < rank("manager"));
  let checked = 0;
  for (const dec of s.ont.list("Decision")) for (const id of dec.objects || []) {
    const o = s.ont.get(id);
    if (!o?.minClearance) continue;
    checked++;
    for (const p of people) if (viewOf(s, p.id).get(dec.id)) assert.ok(rank(p.clearance) >= rank(o.minClearance), `${p.id} sees ${dec.id} (${dec.action}) but ${id} is ${o.minClearance}`);
  }
  assert.ok(checked > 0);
  // and no one sees a Decision about an object they cannot open (its words name it), whatever makes it hidden: its level,
  // its zone or its audience (fix round 1)
  let about = 0;
  for (const dec of s.ont.list("Decision", (d) => typeof d.params?.aboutId === "string" && s.ont.get(d.params.aboutId))) {
    about++;
    for (const p of people) if (viewOf(s, p.id).get(dec.id)) assert.ok(viewOf(s, p.id).get(dec.params.aboutId), `${p.id} sees ${dec.id} (${dec.action}) but not ${dec.params.aboutId}`);
  }
  assert.ok(about > 0);
});

test("T1 fix round 1: Permit Guard's notice about a Presence row is not seen by those who cannot see the row", () => {
  const s = createSystem({ seed: 7 });
  s.runtime.run("Permit Guard", { actingUser: mgr, chain: false });
  const decs = s.ont.list("Decision", (d) => d.action === "notify" && s.ont.get(d.params?.aboutId)?.type === "Presence");
  assert.ok(decs.length, "Permit Guard told someone");
  for (const dec of decs) {
    assert.equal(viewOf(s, "P-005").get(dec.params.aboutId), null, "a technician does not see the Presence row");
    assert.equal(viewOf(s, "P-005").get(dec.id), null, `nor ${dec.id}, which names it`);
    assert.ok(viewOf(s, dec.params.to[0]).get(dec.id), "the supervisor told still sees it");
  }
});

test("T1 fix round 1: the supervisor who approves a sampling round sees its Decision and can undo it", () => {
  const s = createSystem();
  const sup = s.ont.list("Person", (p) => p.role === "shift_supervisor").sort((a, b) => a.id.localeCompare(b.id))[0];
  const prp = s.ont.list("Proposal", (p) => p.action === "start_sampling_round" && p.state === "open")[0];
  const r = s.actions.resolve(prp.id, { verdict: "approve", by: as(s, sup.id) });
  assert.equal(r.status, "done", r.reason);
  assert.ok(viewOf(s, sup.id).get(r.decision.id), "the approver sees the round they approved");
  assert.equal(s.actions.reverse(r.decision.id, as(s, sup.id)).status, "done");
});

test("T1: an agent's notice with no one named is levelled at the agent, and its decision with it", () => {
  const s = createSystem({ seed: 7 });
  const r = s.actions.invoke({ action: "notify", params: { to: [], message: "manager-only words" }, actor: { kind: "agent", id: "Shift Cover", clearance: "manager", onBehalfOf: "P-001" }, autonomy: "act" });
  assert.equal(r.status, "done", r.reason);
  assert.equal(s.ont.get(r.decision.objects[0]).minClearance, "manager");
  assert.equal(viewOf(s, "P-012").get(r.decision.id), null);
});

test("T1: the start_execution Decision is seen only by the people who see its Execution", () => {
  const s = createSystem({ seed: 7 });
  const wo = s.ont.list("WorkOrder", (w) => w.title === "HLP-B: 6-monthly inspection and overhaul")[0];
  const r = s.actions.invoke({ action: "start_execution", params: { workOrderId: wo.id, personId: "P-028" }, actor: as(s, "P-028") });
  assert.equal(r.status, "done", r.reason);
  const ex = s.ont.get(r.decision.objects[0]);
  assert.equal(ex.type, "Execution");
  for (const id of ["P-030", "P-012", "P-028", "P-009"]) assert.equal(!!viewOf(s, id).get(r.decision.id), !!viewOf(s, id).get(ex.id), id);
  assert.equal(viewOf(s, "P-030").get(r.decision.id), null);
  assert.ok(viewOf(s, "P-028").get(r.decision.id), "the person sees their own start");
});

test("T1: a suggestion's Decision is the person's, like the suggestion", () => {
  const s = createSystem({ seed: 7 });
  const r = s.actions.invoke({ action: "record_suggestion", params: { personId: "P-028", signal: "test", key: "k1", title: "Pre-fill your morning HLP-B reading" }, actor: as(s, "P-028") });
  assert.equal(r.status, "done", r.reason);
  assert.equal(viewOf(s, "P-030").get(r.decision.id), null);
  assert.ok(viewOf(s, "P-028").get(r.decision.id));
});

test("T1: re-running Work Pack for the same order supersedes its earlier draft", () => {
  const s = createSystem({ seed: 7 });
  const al = raise(s);
  packRun(s, al);
  const first = s.ont.list("Draft", (x) => x.kind === "work-pack" && x.state === "draft").at(-1);
  packRun(s, al);
  const open = s.ont.list("Draft", (x) => x.kind === "work-pack" && x.aboutId === first.aboutId && x.state === "draft");
  assert.equal(open.length, 1, open.map((x) => x.id).join());
  assert.notEqual(open[0].id, first.id);
  assert.equal(s.ont.get(first.id).state, "withdrawn");
  assert.deepEqual(open[0].supersedes, [first.id]);
  // undoing the new draft brings the old one back
  const dec = decisionOf(s, open[0].id);
  assert.equal(s.actions.reverse(dec.id, as(s, "P-001")).status, "done");
  assert.equal(s.ont.get(first.id).state, "draft");
});

test("T1: the Shift Cover check is open to the shift supervisors it is for", () => {
  const s = createSystem({ seed: 7 });
  s.runtime.run("Shift Cover", { actingUser: mgr, chain: false });
  const d = s.ont.list("Draft", (x) => x.kind === "cover").at(-1);
  assert.ok(viewOf(s, "P-011").get(d.id), "a shift supervisor opens the cover check");
  assert.equal(viewOf(s, "P-012").get(d.id), null, "an operator does not");
});

test("T1: a proposal about a levelled object is levelled with it", () => {
  const s = createSystem({ seed: 7 });
  s.ont.upsert({ id: "ALT-T1", type: "Alert", minClearance: "engineer", targetId: hlpb(s).id, assetId: hlpb(s).id, title: "engineer-only", severity: "high", state: "active", at: "2026-10-15T06:00:00Z" });
  const r = s.actions.invoke({ action: "rank_alert", params: { alertId: "ALT-T1", consequence: { label: "high" } }, actor: { kind: "agent", id: "Maintenance Triage", clearance: "manager", onBehalfOf: "P-001" }, autonomy: "propose" });
  assert.equal(r.status, "proposed", r.reason);
  assert.equal(r.proposal.minClearance, "engineer");
  assert.equal(viewOf(s, "P-011").get(r.proposal.id), null);
});
