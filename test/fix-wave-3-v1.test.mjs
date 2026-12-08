// Fix wave 3, V1 (live round 2): Root Cause drafts are levelled by what they cite, the RCA reads a reservoir's level
// sensor and says only what it searched, Chat Intake sees a project job and stops on its expired permit, a verified
// isolation stays verified for an outside viewer, an expired permit is reported as expired, Process Watch's read trail
// holds the telemetry it judged, and the HLP-B work pack reads in a safe order with an earlier finding called earlier.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { rank } from "@novatek/core/ontology.mjs";
import { neededLevel } from "../src/boards.mjs";
import { projectIndicators } from "../src/project-indicators.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const SYS = { id: "SYSTEM", kind: "person", clearance: "manager", role: "system" };
const mgr = { id: "P-001", clearance: "manager" };
const viewOf = (s, id) => s.ont.view({ id, clearance: s.ont.get(id).clearance });
const tag = (s, t) => s.ont.list("Asset", (a) => a.positionTag === t)[0];
const draftOf = (s, run) => s.ont.get(s.ont.get(run.outputs.find((o) => o.action === "draft_document").ref).objects[0]);
const out = (s, ch) => s.ont.list("Message", (m) => m.channelId === ch && m.direction === "out");

test("V1: a Root Cause draft is levelled by what it cites, so the reliability engineers it is for read it", () => {
  const s = createSystem({ seed: 7 });
  s.runtime.run("Process Watch", { actingUser: SYS, chain: false });
  const alert = s.ont.list("Alert", (a) => a.assetId === tag(s, "F07").id && a.state === "active")[0];
  const d = draftOf(s, s.runtime.run("Root Cause", { actingUser: mgr, chain: false, scope: { alertId: alert.id } }));
  const r = d.data, cited = [alert.id, r.symptom.id, r.symptom.sensorId, ...r.causes.flatMap((c) => [c.id, ...(c.evidence || []).map((e) => e.id)]), ...r.rejected.flatMap((x) => [x.id, ...(x.peers || [])])];
  for (const id of cited) if (s.ont.get(id)) assert.ok(rank(d.minClearance) >= rank(neededLevel(s.ont, id)), `${d.minClearance} is not below ${id}`);
  assert.ok(rank(d.minClearance) < rank("manager"), d.minClearance);
  for (const p of s.ont.list("Person", (x) => x.role === "reliability_engineer")) assert.ok(viewOf(s, p.id).get(d.id), `${p.id} reads the RCA`);
});

test("V1: the RCA reads a reservoir's level sensor and says what it searched, never a fixed 78 h", () => {
  const s = createSystem({ seed: 7 });
  const d = draftOf(s, s.runtime.run("Root Cause", { actingUser: SYS, chain: false, scope: { targetId: "AST-RES-1" } }));
  assert.equal(d.data.symptom.sensorId, "SEN-RES-1-level");
  assert.equal(d.data.verdict, "Insufficient evidence");
  assert.doesNotMatch(d.data.why, /78 h/);
  assert.match(d.data.why, /SEN-RES-1-level/);
  const bare = s.ont.list("Asset", (a) => a.positionTag && !a.levelSensor && !s.tel.sensorsFor(a.id).length && a.assetClass !== "Rapid gravity filter")[0];
  const d2 = draftOf(s, s.runtime.run("Root Cause", { actingUser: SYS, chain: false, scope: { targetId: bare.id } }));
  assert.equal(d2.data.why, `no sensor on ${bare.positionTag} to read`);
});

test("V1: Chat Intake sees a project job and stops on its expired permit instead of saying no job runs", async () => {
  const s = createSystem({ seed: 7 });
  assert.ok(s.ont.get("PTW-PRJ-2").expires < s.tel.now());
  await s.channels.inbound("CHN-P-030", "P-030", { text: "done" });
  const reply = out(s, "CHN-P-030").at(-1).text;
  assert.doesNotMatch(reply, /No job is running/);
  assert.match(reply, /PTW-PRJ-2/);
  assert.match(reply, /expired/);
  assert.match(reply, /renew/i);
  assert.match(reply, /step 5/i);
  assert.equal(s.ont.get("EXE-PRJ-3").steps[4].state, "todo", "step 5 is not recorded");
});

test("V1: with a valid, verified project permit, done records the project job's next step", async () => {
  const s = createSystem({ seed: 7 });
  const ex = s.ont.get("EXE-PRJ-1");
  assert.equal(ex.personId, "P-028");
  await s.channels.inbound("CHN-P-028", "P-028", { text: "done" });
  const after = s.ont.get("EXE-PRJ-1"), reply = out(s, "CHN-P-028").at(-1).text;
  assert.equal(after.steps[2].state, "done", reply);
  assert.equal(after.state, "done");
  assert.doesNotMatch(reply, /undefined/);
  assert.match(reply, /Step 3 done/);
});

test("V1: an outside viewer sees a verified isolation as verified, with the verifier's role and never the id", async () => {
  const s = createSystem({ seed: 7 });
  const tools = createKgTools({ backend: createMemoryBackend(s), ont: s.ont, tel: s.tel });
  const get = (id, viewer) => tools.find((t) => t.name === "get").run({ id }, viewer);
  for (const pid of ["P-040", "P-008"]) {
    const p = s.ont.get(pid), viewer = { id: pid, kind: "person", role: p.role, clearance: p.clearance, outside: { clientId: "c", private: false } };
    const ok = await get("PTW-PRJ-2", viewer), no = await get("PTW-PRJ-5", viewer);
    assert.deepEqual([ok.item.isolations[0].verified, ok.item.isolations[0].verifiedByRole], [true, "shift supervisor"], `${pid} ${JSON.stringify(ok.item)}`);
    assert.equal(no.item.isolations[0].verified, false);
    assert.doesNotMatch(JSON.stringify(ok), /P-008|P-030/);
  }
});

test("V1: a project step under an expired permit is reported as expired, not as an unverified isolation", () => {
  const s = createSystem({ seed: 7 });
  const res2 = projectIndicators(s.ont, s.tel, mgr, "PRJ-RES2").areas.procedures.items[0];
  assert.equal(res2.status, "red");
  assert.match(res2.text, /under permit PTW-PRJ-2, which expired 2026-10-13/);
  assert.doesNotMatch(res2.text, /verified isolation/);
  // a valid permit whose isolation nobody verified keeps the isolation wording
  assert.match(projectIndicators(s.ont, s.tel, mgr, "PRJ-PS2").areas.procedures.items[0].text, /without a verified isolation/);
  // no permit at all
  s.ont.upsert({ ...s.ont.get("PTW-PRJ-2"), state: "closed", closed: "2026-10-01T00:00:00Z" });
  assert.match(projectIndicators(s.ont, s.tel, mgr, "PRJ-RES2").areas.procedures.items[0].text, /without an open permit/);
});

test("V1: Process Watch's read trail holds the telemetry it judged", () => {
  const s = createSystem({ seed: 7 });
  const run = s.runtime.run("Process Watch", { actingUser: SYS, chain: false });
  for (const id of ["SEN-F07-turb", "SEN-F07-headloss", "SEN-DP-2-flow"]) {
    assert.ok(run.read.includes(id), `${id} in ${run.read}`);
    assert.ok(run.sources.some((x) => x.id === id && x.sourceAt), id);
  }
});

test("V1: the HLP-B work pack takes running readings before the isolation, and calls its own finding earlier", () => {
  const s = createSystem({ seed: 7 });
  const hlpb = tag(s, "HLP-B");
  const alert = s.ont.get(s.actions.invoke({ action: "raise_alert", params: { targetId: hlpb.id, title: "HLP-B high DE vibration" }, actor: { kind: "person", ...mgr } }).decision.objects[0]);
  const d = draftOf(s, s.runtime.run("Work Pack", { actingUser: mgr, chain: false, scope: { alertId: alert.id } }));
  const lines = d.body.split("\n"), at = (re) => lines.findIndex((l) => re.test(l));
  assert.ok(at(/machine running/) > -1 && at(/machine running/) < at(/isolation are in place/), d.body);
  assert.match(d.body, /Earlier finding FND-002 on HLP-B/);
  assert.match(d.body, /Similar finding FND-001 on HLP-A/);
  assert.doesNotMatch(d.body, /Similar finding FND-002/);
});
