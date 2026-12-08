// Fix wave 2, U3 (approvals, object pages and the plant assistant): the server side. A proposal card never shows a
// negative evidence age, the LearnedEval a reject makes is linked to its proposal, the Resolved table is told why and by
// which role, and a windowed sensor cite opens its sensor. The page side is in test/web.test.mjs.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const MGR = "P-001", TECH = "P-028";
const as = (s, id) => ({ id, kind: "person", clearance: s.ont.get(id).clearance });

let srv, base, sys;
before(async () => { sys = createSystem({ seed: 7 }); srv = createServer(sys); await new Promise((r) => srv.listen(0, r)); base = `http://127.0.0.1:${srv.address().port}`; });
after(() => srv.close());
const get = async (path, who) => { const r = await fetch(base + path, { headers: { "x-acting-user": who } }); return { status: r.status, json: await r.json() }; };

test("U3: no proposal card shows a negative evidence age; a scene ages from its acquisition, a timeless record is unknown", () => {
  const s = createSystem({ seed: 7 });
  for (const p of s.ont.list("Proposal")) for (const e of p.card?.evidence || []) assert.ok(e.ageMin == null || e.ageMin >= 0, `${p.id} ${JSON.stringify(e)}`);
  const geo = s.ont.list("Proposal", (p) => p.actorId === "Geo Watch" && p.card)[0], ages = Object.fromEntries(geo.card.evidence.map((e) => [e.id, e.ageMin]));
  const scene = s.ont.get("S2-20261012");
  assert.equal(ages["S2-20261012"], Math.round((Date.parse(geo.created) - Date.parse(scene.acquiredAt)) / 60000));
  assert.equal(ages["AOI-INFLOW"], null, "a region has no plant time of its own; its generator stamp is after plant now");
});

test("U3: the LearnedEval a reject makes links to its proposal and keeps the proposal's level", () => {
  const s = createSystem({ seed: 7 });
  s.ont.upsert({ ...s.ont.get("PRP-PW-H01"), id: "PRP-PW-U3", state: "open", seeded: false, resolvedBy: undefined, resolvedAt: undefined, minClearance: "operator" });
  const r = s.actions.resolve("PRP-PW-U3", { verdict: "reject", reason: "not needed yet", reasonCode: "not-needed-yet", by: as(s, MGR) });
  assert.equal(r.status, "rejected");
  const lev = s.ont.list("LearnedEval", (x) => x.from === "PRP-PW-U3")[0];
  assert.ok(lev);
  assert.deepEqual(s.ont.links(lev.id, { rel: "LEARNED_FROM", dir: "out" }).map((l) => l.to), ["PRP-PW-U3"]);
  assert.equal(lev.minClearance, "operator");
  assert.equal(lev.zoneId, "Z05");
});

test("U3: a resolved proposal says why, from its feedback, and who resolved it as a role, never an id", async () => {
  const { json } = await get("/api/proposals", MGR);
  const held = json.find((p) => p.id === "PRP-PW-H01");
  assert.deepEqual(held.why, { reasonCode: "not-needed-yet", reason: "Not needed yet: headloss still low" });
  assert.equal(held.resolvedRole, "process controller");
  const approved = json.find((p) => p.id === "PRP-PW-H08");
  assert.equal(approved.state, "approved");
  assert.equal(approved.why, null, "approved without a reason");
  for (const p of json.filter((x) => x.state !== "open")) assert.ok(!/P-\d/.test(p.resolvedRole || ""), p.id);
});

test("U3: a windowed sensor cite opens its sensor, and never widens what a viewer sees", async () => {
  const at = "@2026-10-13T20:28:00.000Z..2026-10-14T06:00:00.000Z";
  const ok = await get(`/api/objects/${encodeURIComponent(`SEN-PS1-flow${at}`)}`, TECH);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.object.id, "SEN-PS1-flow");
  const hidden = sys.ont.list("Sensor").find((x) => !sys.ont.view(as(sys, TECH)).get(x.id));
  assert.equal((await get(`/api/objects/${encodeURIComponent(hidden.id + at)}`, TECH)).status, 404);
  assert.equal((await get(`/api/objects/${encodeURIComponent(hidden.id + at)}`, MGR)).status, 200);
});
