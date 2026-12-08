// Fix wave 1, T3 (after live round 1): what the MCP and asset_context tools return. Permits that cover an asset, who did a
// past job by role (R2), findings' verified state, stock in plain words, filters' proposals and bands, citeable steps,
// the plant time on every MCP result, and deviations on an asset.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const kit = (sys) => {
  const tools = createKgTools({ backend: createMemoryBackend(sys), ont: sys.ont, tel: sys.tel });
  return (name, input, viewer) => tools.find((t) => t.name === name).run(input, viewer);
};
const sys = createSystem({ seed: 7 }), run = kit(sys);
const as = (id, outside = false) => { const p = sys.ont.get(id); return { id, kind: "person", role: p.role, clearance: p.clearance, ...(outside && { outside: { clientId: "c", private: false } }) }; };
const SUPER = as("P-008"), MILLWRIGHT = as("P-028"), CONTROLLER = as("P-012");
const OUT_CONTROLLER = as("P-012", true), OUT_MILLWRIGHT = as("P-028", true);
const DENIES = /\bno (open )?permits?\b/i;

test("C-4: asset_context shows the zone-bound project permit on the asset it targets and on its zone's other assets, and never denies it", async () => {
  const cl4 = await run("asset_context", { asset: "CL-4" }, SUPER);
  assert.equal(cl4.safety.permit, null, "the asset permit keeps its meaning");
  const p = cl4.safety.zonePermits.find((x) => x.id === "PTW-PRJ-1");
  assert.ok(p, JSON.stringify(cl4.safety.zonePermits));
  assert.deepEqual([p.covers, p.projectId, p.zoneId, p.state, p.expires], ["project", "PRJ-CL4", "Z04", "open", "2026-10-31T17:00:00Z"]);
  assert.ok(p.isolations.length && p.isolations.every((i) => "point" in i && "verified" in i && !("appliedBy" in i)));
  assert.equal(p.cite, "PTW-PRJ-1");
  const cl1 = await run("asset_context", { asset: "CL-1" }, SUPER);
  assert.equal(cl1.safety.zonePermits.find((x) => x.id === "PTW-PRJ-1")?.covers, "zone");
  for (const c of [cl4, cl1]) {
    assert.ok(!c.safety.pack.gaps.some((g) => DENIES.test(g)), c.safety.pack.gaps.join("; "));
    assert.ok(c.safety.pack.zonePermits.some((x) => x.id === "PTW-PRJ-1"));
  }
  // an asset with no permit in its zone or on a project still says so
  const sys2 = createSystem({ seed: 7 }), run2 = kit(sys2);
  for (const pt of sys2.ont.list("Permit", (x) => x.zoneId === "Z04")) sys2.ont.upsert({ id: pt.id, type: "Permit", state: "closed" });
  assert.ok((await run2("asset_context", { asset: "CL-1" }, SUPER)).safety.pack.gaps.includes("no open permit"));
});

test("C-4: an outside role without job history still sees the zone permit, with its plain fields", async () => {
  const r = await run("asset_context", { asset: "CL-4" }, OUT_CONTROLLER);
  const p = r.safety.zonePermits.find((x) => x.id === "PTW-PRJ-1");
  assert.equal(p?.covers, "project");
});

test("B-8, C-5: who did a past job is a role, never a name or id, and only for viewers allowed past jobs (R2)", async () => {
  const r = await run("asset_context", { asset: "HLP-B" }, MILLWRIGHT);
  const job = r.asFound.find((j) => j.workOrderId === "WO-26005");
  assert.equal(job.by, "fitter");
  assert.equal(job.cite, "WO-26005");
  const got = await run("get", { id: "WO-26005" }, MILLWRIGHT);
  assert.equal(got.item.assigneeRole, "fitter");
  assert.ok(!("assigneeId" in got.item));
  const ev = await run("events", { scope: "HLP-B", kinds: ["WorkOrder"] }, OUT_MILLWRIGHT);
  assert.equal(ev.items.find((x) => x.id === "WO-26005").assigneeRole, "fitter");
  // a process controller's outside assistant gets no past-job data, so no doer either
  assert.ok(!("assigneeRole" in (await run("get", { id: "WO-26005" }, OUT_CONTROLLER)).item));
  assert.ok((await run("events", { scope: "HLP-B", kinds: ["WorkOrder"] }, OUT_CONTROLLER)).items.every((x) => !("assigneeRole" in x)));
  const names = sys.ont.list("Person").flatMap((p) => [p.id, p.name]);
  for (const out of [r, got, ev]) { const t = JSON.stringify(out); assert.ok(!names.some((n) => t.includes(n)), "no person id or name"); }
});

test("B-8: findings carry verified, who verified and who wrote them, by role, and their own cite", async () => {
  const f = (await run("asset_context", { asset: "HLP-B" }, MILLWRIGHT)).findings.find((x) => x.id === "FND-002");
  assert.deepEqual([f.verified, f.verifiedBy, f.by, f.cite], [true, "reliability engineer", "millwright", "FND-002"]);
  const n = (await run("asset_context", { asset: "HLP-B" }, MILLWRIGHT)).notes[0];
  assert.ok("verified" in n && "by" in n);
});

test("B-7: stock says physical on hand, reserved and free; a part's reservation is not read as empty stock", async () => {
  const sys2 = createSystem({ seed: 7 }), run2 = kit(sys2);
  const part = sys2.ont.list("Part", (p) => p.assetId === "AST-85704" && !p.stockItemId && (p.stock ?? 0) >= 1)[0];
  // reserve_parts moves one from stock to reserved
  sys2.ont.upsert({ id: part.id, type: "Part", stock: part.stock - 1, reserved: (part.reserved || 0) + 1 });
  const s = (await run2("asset_context", { asset: "HLP-B" }, MILLWRIGHT)).parts.find((p) => p.id === part.id).stock;
  assert.deepEqual(s, { source: "Part", onHand: part.stock + (part.reserved || 0), reserved: (part.reserved || 0) + 1, free: part.stock - 1 });
});

test("B-9, B-3: a filter's context has its run hours, its open proposals with what they ask and who approves, and its sensor bands", async () => {
  const sys2 = createSystem({ seed: 7 }), run2 = kit(sys2);
  sys2.ont.upsert({ id: "PRP-T3", type: "Proposal", action: "request_setpoint_change", params: { targetId: "POS-F07", setpoint: "initiate backwash", value: "now", assetId: "AST-FLT-F07" },
    actorId: "Process Watch", actorKind: "agent", runId: "RUN-T3", assetId: "AST-FLT-F07", evidence: ["SEN-F07-turb"], risk: { score: 0.41 }, state: "open", created: "2026-10-14T06:00:00Z",
    approver: { clearanceOf: "action" }, zoneId: "Z05", audience: null });
  const r = await run2("asset_context", { asset: "AST-FLT-F07" }, CONTROLLER);
  assert.equal(r.asset.runHoursSinceBackwash, 27);
  const prp = r.openProposals.find((x) => x.id === "PRP-T3");
  assert.deepEqual([prp.action, prp.state, prp.approverRole, prp.asks.setpoint, prp.asks.targetId, prp.cite], ["request_setpoint_change", "open", "process controller", "initiate backwash", "POS-F07", "PRP-T3"]);
  const band = r.specs.find((x) => x.id === "SEN-F07-turb");
  assert.deepEqual([band.hi, band.unit, band.cite], [0.5, "NTU", "SEN-F07-turb"]);
  // the plain projection a role without job history reads: what it asks and who approves, no inputs, no run or evidence
  const got = (await run2("get", { id: "PRP-T3" }, OUT_CONTROLLER)).item;
  assert.deepEqual([got.approverRole, got.asks?.setpoint, got.asks?.value], ["process controller", "initiate backwash", "now"]);
  for (const k of ["params", "runId", "evidence", "risk"]) assert.ok(!(k in got), k);
  assert.equal((await run2("asset_context", { asset: "AST-FLT-F07" }, OUT_CONTROLLER)).openProposals[0]?.approverRole, "process controller");
});

test("B-5: each procedure step and safety-pack hazard carries a cite that read resolves", async () => {
  const r = await run("asset_context", { asset: "HLP-B" }, MILLWRIGHT);
  const st = r.procedure.steps[2];
  assert.equal(st.cite, `${r.procedure.id}#${sys.ont.get(r.procedure.id).steps[2].id}`);
  const read = await run("read", { chunkId: st.cite }, MILLWRIGHT);
  assert.deepEqual([read.found, read.step], [true, st.step]);
  assert.ok(r.safety.pack.hazards.length && r.safety.pack.hazards.every((h) => h.cite.startsWith(`${r.procedure.id}#`)));
});

test("B-4: deviations on an asset are found by asset_context and by events, and stay withheld from a role without job history", async () => {
  const sys2 = createSystem({ seed: 7 }), run2 = kit(sys2);
  const part = sys2.ont.list("Part", (p) => p.assetId === "AST-85704")[0];
  sys2.ont.upsert({ id: "DEV-T3", type: "Deviation", targetId: part.id, assetId: "AST-85704", finding: "Sleeve OD below band", disposition: "engineer to decide", state: "raised", at: "2026-10-14T05:00:00Z" });
  const r = await run2("asset_context", { asset: "HLP-B" }, MILLWRIGHT);
  const d = r.deviations.find((x) => x.id === "DEV-T3");
  assert.deepEqual([d.targetId, d.finding, d.state, d.cite], [part.id, "Sleeve OD below band", "raised", "DEV-T3"]);
  assert.ok((await run2("events", { scope: "HLP-B", kinds: ["Deviation"] }, MILLWRIGHT)).items.some((x) => x.id === "DEV-T3"));
  assert.ok(!(await run2("events", { scope: "HLP-B" }, MILLWRIGHT)).items.some((x) => x.id === "DEV-T3"), "not in the default kinds");
  const out = await run2("asset_context", { asset: "HLP-B" }, OUT_CONTROLLER);
  assert.ok(!JSON.stringify(out).includes("DEV-T3"));
  assert.match(out.withheld, /deviations/);
  assert.deepEqual((await run2("events", { scope: "HLP-B", kinds: ["Deviation"] }, OUT_CONTROLLER)).items, []);
});

let srv;
after(() => srv?.close());
test("B-2: every MCP tool result says the plant time", async () => {
  const s = createSystem({ seed: 7 });
  srv = createServer(s);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const call = async (name, args) => {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/mcp`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": "P-028" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    return JSON.parse((await res.json()).result.content[0].text);
  };
  for (const [name, args] of [["get", { id: "WO-26005" }], ["get", { id: "NOPE" }], ["events", { scope: "HLP-B" }], ["asset_context", { asset: "HLP-B" }], ["search", { q: "HLP-B" }]]) {
    assert.equal((await call(name, args)).plantTime, s.tel.now(), name);
  }
});
