// Fix wave 2, U0 (carry-overs from fix wave 1): a notify Decision is levelled to its recipients, raise_alert takes its
// target's level and audience, Scribe's job card opens for the person it is for, a permit past expiry covers nothing,
// and the project tools see a project's events, issues and open-issue count.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { rank } from "@novatek/core/ontology.mjs";
import { assetIsolation, stepLock } from "../src/functions.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const mgr = { id: "P-001", clearance: "manager" };
const viewOf = (s, id) => s.ont.view({ id, clearance: s.ont.get(id).clearance });
const person = (s, id) => { const p = s.ont.get(id); return { id, kind: "person", role: p.role, clearance: p.clearance }; };
const kit = (s) => { const tools = createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel }); return (name, input, viewer) => tools.find((t) => t.name === name).run(input, viewer); };

test("U0: a notify Decision is seen only by its recipients, its actor and its approver, never wider than its Notification", () => {
  const s = createSystem({ seed: 7 });
  for (const a of ["Geo Watch", "Procedure Steward", "Project Watch", "Shift Cover"]) s.runtime.run(a, { actingUser: mgr, chain: false });
  const decs = s.ont.list("Decision", (d) => d.action === "notify");
  assert.ok(decs.length >= 3, `notices made: ${decs.length}`);
  const people = s.ont.list("Person").filter((p) => rank(p.clearance) < rank("manager"));
  for (const dec of decs) for (const id of dec.objects) {
    const n = s.ont.get(id);
    if (n.to?.length) for (const r of n.to) assert.ok(dec.audience?.includes(r), `${dec.id} keeps recipient ${r}`);
    for (const p of people) if (viewOf(s, p.id).get(dec.id)) assert.ok(viewOf(s, p.id).get(id), `${p.id} sees ${dec.id} but not its ${id}`);
  }
  // T6's oracle: the process controller reads no notice meant for others through its Decision
  for (const dec of decs) if (!viewOf(s, "P-012").get(dec.objects[0])) assert.equal(viewOf(s, "P-012").get(dec.id), null, dec.id);
});

test("U0: an alert from raise_alert takes its target's zone, level and audience", () => {
  const s = createSystem({ seed: 7 });
  const raise = (targetId) => s.ont.get(s.actions.invoke({ action: "raise_alert", params: { targetId, title: "test alert" }, actor: { kind: "person", ...mgr } }).decision.objects[0]);
  const priv = raise("ISS-A01");
  assert.deepEqual(priv.audience, s.ont.get("ISS-A01").audience);
  assert.equal(viewOf(s, "P-012").get(priv.id), null, "nobody outside the issue's audience sees it");
  s.runtime.run("Drop Pack", { actingUser: mgr, chain: false });
  const d = s.ont.list("Draft", (x) => x.kind === "drop-pack").at(-1), high = raise(d.id);
  assert.equal(high.minClearance, d.minClearance);
  assert.equal(viewOf(s, "P-011").get(high.id), null, "a supervisor does not see an alert on a manager's draft");
});

test("U0: Scribe's job card is levelled like the work order, so the millwright it is for opens it", () => {
  const s = createSystem({ seed: 7 });
  s.runtime.run("Scribe", { actingUser: mgr, scope: { executionId: "EXE-H01" }, chain: false });
  const d = s.ont.list("Draft", (x) => x.kind === "job-card")[0], e = s.ont.get("EXE-H01");
  assert.ok(d, "a job card was drafted");
  assert.ok(viewOf(s, e.personId).get(d.id), `${e.personId} opens their own job card (${d.minClearance})`);
  assert.ok(d.audience.includes(e.personId));
  assert.ok(rank(d.minClearance) <= rank(s.ont.get(e.personId).clearance));
  assert.equal(viewOf(s, "P-012").get(d.id), null, "outside its audience, nobody below manager sees it");
});

test("U0: a permit past its expiry is expired, never cover, in asset_context and the safety pack", async () => {
  const s = createSystem({ seed: 7 }), run = kit(s), sup = person(s, "P-008");
  assert.ok(s.ont.get("PTW-PRJ-2").expires < s.tel.now(), "the seed's PTW-PRJ-2 has expired");
  const c = await run("asset_context", { asset: "HLP-B" }, sup);
  assert.ok(!c.safety.zonePermits.some((p) => p.id === "PTW-PRJ-2"), "not listed as cover");
  const x = c.safety.expiredPermits.find((p) => p.id === "PTW-PRJ-2");
  assert.ok(x, JSON.stringify(c.safety.expiredPermits));
  assert.deepEqual([x.expired, x.state, x.expires, x.cite], [true, "open", "2026-10-13T16:00:00Z", "PTW-PRJ-2"]);
  const gaps = c.safety.pack.gaps.join("; ");
  assert.match(gaps, /PTW-PRJ-2 expired 2026-10-13/);
  assert.doesNotMatch(gaps, /only a zone or project permit is open here/);
  // a permit that has not expired still covers
  const cl4 = await run("asset_context", { asset: "CL-4" }, sup);
  assert.ok(cl4.safety.zonePermits.some((p) => p.id === "PTW-PRJ-1"));
  assert.deepEqual(cl4.safety.expiredPermits, []);
});

test("U0: an asset's own permit past expiry is not its permit, and unlocks no step", async () => {
  const s = createSystem({ seed: 7 }), run = kit(s);
  const pt = s.ont.get("PTW-0412"), tag = s.ont.get(pt.assetId).positionTag;
  const before = await run("asset_context", { asset: tag }, person(s, "P-008"));
  assert.equal(before.safety.permit?.id, "PTW-0412");
  s.ont.upsert({ id: pt.id, type: "Permit", expires: "2026-10-14T05:00:00Z" });
  const after = await run("asset_context", { asset: tag }, person(s, "P-008"));
  assert.equal(after.safety.permit, null, "an expired permit is not the asset's permit");
  assert.ok(after.safety.expiredPermits.some((p) => p.id === "PTW-0412" && p.covers === "asset"));
  assert.match(after.safety.pack.gaps.join("; "), /PTW-0412 expired 2026-10-14/);
  const step = { step: 1, requires: { permit: true } };
  assert.equal(stepLock(step, assetIsolation(s.ont, pt.assetId)).locked, false, "with no plant time, expiry is not judged");
  assert.equal(stepLock(step, assetIsolation(s.ont, pt.assetId, s.tel.now())).locked, true);
});

test("U0 fix 1: an expired permit still open on an asset is still a clash with its valid permit, so the step stays locked", () => {
  const s = createSystem({ seed: 7 });
  const pt = s.ont.get("PTW-0412"), now = s.tel.now();
  s.ont.upsert({ ...pt, id: "PTW-OLD", expires: "2026-10-01T00:00:00Z" });
  const iso = assetIsolation(s.ont, pt.assetId, now);
  assert.equal(iso.permit?.id, "PTW-0412", "the valid permit is the covering one");
  assert.match(iso.clash || "", /2 open permits on .*\(PTW-0412, PTW-OLD\): close one/);
  assert.equal(iso.isolated, false);
  assert.equal(stepLock({ step: 1, requires: { permit: true } }, iso).locked, true);
  assert.equal(assetIsolation(s.ont, pt.assetId).clash, iso.clash, "the clash reads the same with or without the plant time");
});

test("U0: Permit Guard flags an open permit past expiry with one alert, and treats it as no cover", () => {
  const s = createSystem({ seed: 7 });
  s.runtime.run("Permit Guard", { actingUser: mgr, chain: false });
  s.runtime.run("Permit Guard", { actingUser: mgr, chain: false });
  const a = s.ont.list("Alert", (x) => x.targetId === "PTW-PRJ-2" && x.state === "active");
  assert.equal(a.length, 1, "flagged once, not again while active");
  assert.match(a[0].title, /PTW-PRJ-2.*expired 2026-10-13/);
  s.actions.invoke({ action: "acknowledge_alert", params: { alertId: a[0].id }, actor: { kind: "person", ...mgr } });
  s.runtime.run("Permit Guard", { actingUser: mgr, chain: false });
  assert.equal(s.ont.list("Alert", (x) => x.targetId === "PTW-PRJ-2").length, 1, "an acknowledged flag is not raised again");
  assert.equal(s.ont.list("Alert", (x) => x.targetId === "PTW-PRJ-1").length, 0, "a live permit is not flagged");
});

test("U0: events scoped to a project returns what happens in its zones and on its assets", async () => {
  const s = createSystem({ seed: 7 }), run = kit(s);
  assert.ok(s.ont.get("PRJ-RES2").zoneIds.includes("Z07"));
  const hlpb = s.ont.list("Asset", (a) => a.positionTag === "HLP-B")[0];
  assert.equal(hlpb.zoneId, "Z07");
  s.actions.invoke({ action: "raise_alert", params: { targetId: hlpb.id, title: "HLP-B test alert" }, actor: { kind: "person", ...mgr } });
  const z07 = s.ont.list("Alert", (a) => a.zoneId === "Z07" && a.state === "active");
  assert.ok(z07.length, "an active alert in Z07");
  const r = await run("events", { scope: "PRJ-RES2", kinds: ["Alert", "WorkOrder"] }, person(s, "P-001"));
  for (const a of z07) assert.ok(r.items.some((i) => i.cite === a.id || i.id === a.id), `${a.id} in the project's events`);
});

test("U0: a seeded project issue links to its project, and project_status counts and cites its open issues", async () => {
  const s = createSystem({ seed: 7 }), run = kit(s);
  const nb = s.ont.neighbors("PRJ-CL4").filter(Boolean).map((o) => o.id);
  assert.ok(nb.includes("ISS-H03"), "neighbors of PRJ-CL4 show ISS-H03");
  const r = await run("project_status", { projectId: "PRJ-CL4" }, person(s, "P-001"));
  const open = s.ont.list("Issue", (i) => i.projectId === "PRJ-CL4" && !["done", "dropped"].includes(i.state)).map((i) => i.id);
  assert.equal(r.header.openIssues, open.length);
  assert.deepEqual(r.header.openIssueIds, open);
  assert.ok(open.includes("ISS-H03"));
});
