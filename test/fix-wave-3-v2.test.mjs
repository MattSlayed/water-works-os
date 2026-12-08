// Fix wave 3, V2 (after live round 2): what asset_context and the readings summary give. The asset's active alerts with
// cites (C-2), a cite per open issue (C-4), the work order a proposal schedules (C-1), the alarm level and whether a
// reading stayed above it (C-1, C-6), and a spares skill that promises bin and lead time only where stock carries them (B-7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { buildPack } from "../src/context-pack.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const kit = (sys, backend = createMemoryBackend(sys)) => {
  const tools = createKgTools({ backend, ont: sys.ont, tel: sys.tel });
  return (name, input, viewer) => tools.find((t) => t.name === name).run(input, viewer);
};
const as = (sys, id, outside = false) => { const p = sys.ont.get(id); return { id, kind: "person", role: p.role, clearance: p.clearance, ...(outside && { outside: { clientId: "c", private: false } }) }; };

test("C-2: asset_context returns the asset's active alerts, each with its cite, and none above the viewer's clearance", async () => {
  const sys = createSystem({ seed: 7 }), run = kit(sys);
  sys.ont.upsert({ id: "ALT-V2", type: "Alert", assetId: "AST-FLT-F07", targetId: "AST-FLT-F07", title: "F07 breakthrough risk", severity: "high", score: 0.41, evidence: ["SEN-F07-turb"], state: "active", at: "2026-10-14T06:00:00Z", audience: null, minClearance: null });
  sys.ont.upsert({ id: "ALT-V2-HIDDEN", type: "Alert", assetId: "AST-FLT-F07", targetId: "AST-FLT-F07", title: "hidden", severity: "low", state: "active", at: "2026-10-14T06:00:00Z", audience: null, minClearance: "manager" });
  sys.ont.upsert({ id: "ALT-V2-OLD", type: "Alert", assetId: "AST-FLT-F07", targetId: "AST-FLT-F07", title: "old", severity: "low", state: "resolved", at: "2026-10-10T06:00:00Z", audience: null, minClearance: null });
  const r = await run("asset_context", { asset: "AST-FLT-F07" }, as(sys, "P-012"));
  const a = r.alerts.find((x) => x.id === "ALT-V2");
  assert.deepEqual([a.title, a.severity, a.score, a.at, a.evidence, a.cite], ["F07 breakthrough risk", "high", 0.41, "2026-10-14T06:00:00Z", ["SEN-F07-turb"], "ALT-V2"]);
  assert.ok(!r.alerts.some((x) => x.id === "ALT-V2-HIDDEN"), "an alert above the viewer's clearance stays out");
  assert.ok(!r.alerts.some((x) => x.id === "ALT-V2-OLD"), "only active alerts");
});

test("C-4: each open issue carries its own cite", async () => {
  const sys = createSystem({ seed: 7 }), run = kit(sys);
  sys.ont.upsert({ id: "ISS-V2", type: "Issue", assetId: "AST-85704", title: "Seal weep", state: "open", at: "2026-10-12T08:00:00Z" });
  const i = (await run("asset_context", { asset: "HLP-B" }, as(sys, "P-008"))).openIssues.find((x) => x.id === "ISS-V2");
  assert.equal(i.cite, "ISS-V2");
});

test("C-1: an open proposal says which work order it schedules and in what window, never who it assigns, and keeps its risk", async () => {
  const sys = createSystem({ seed: 7 }), run = kit(sys);
  const wo = sys.ont.list("WorkOrder", (w) => w.assetId === "AST-85704")[0];
  sys.ont.upsert({ id: "PRP-V2", type: "Proposal", action: "schedule_work", params: { workOrderId: wo.id, assigneeId: "P-028", window: "2026-10-14 day shift" },
    actorId: "Scheduler", actorKind: "agent", runId: "RUN-V2", assetId: "AST-85704", risk: { score: 0.3, hoursToLimit: 40 }, state: "open", created: "2026-10-14T06:00:00Z", audience: null });
  const r = await run("asset_context", { asset: "HLP-B" }, as(sys, "P-008"));
  const p = r.openProposals.find((x) => x.id === "PRP-V2");
  assert.deepEqual([p.workOrderId, p.window, p.risk, p.cite], [wo.id, "2026-10-14 day shift", { score: 0.3, hoursToLimit: 40 }, "PRP-V2"]);
  assert.ok(!JSON.stringify(p).includes("P-028"), "the assignee is a person: never in the item");
  // a role without job history never sees a job's proposal, so neither its work order (R2)
  const out = await run("asset_context", { asset: "HLP-B" }, as(sys, "P-012", true));
  assert.ok(!(out.openProposals || []).some((x) => x.id === "PRP-V2"));
});

test("C-1, C-6: the readings summary gives the alarm level, minutes above it, whether it stayed above, and since when", async () => {
  const sys = createSystem({ seed: 7 }), mem = createMemoryBackend(sys);
  const t0 = Date.parse(sys.tel.start) + 2 * 86400e3, at = (m) => new Date(t0 + m * 60e3).toISOString();
  let rows = [];
  const run = kit(sys, { ...mem, readings: async () => rows });
  const viewer = as(sys, "P-012"), read = () => run("readings", { sensorId: "SEN-F07-turb", from: at(0), to: at(9) }, viewer);
  // alarmHi 0.5: above at 0-2, back to 0.5 at 3-4 (not above), above again from 5 to the end
  rows = [{ t: at(0), v: 0.6, q: 192 }, { t: at(3), v: 0.5, q: 192 }, { t: at(5), v: 0.7, q: 192 }];
  let s = await read();
  assert.deepEqual([s.alarmHi, s.firstAboveAlarmAt, s.minutesAboveAlarm, s.stayedAboveAlarm, s.aboveAlarmSince], [0.5, at(0), 8, false, at(5)]);
  // above the whole window
  rows = [{ t: at(0), v: 0.6, q: 192 }];
  s = await read();
  assert.deepEqual([s.minutesAboveAlarm, s.stayedAboveAlarm, s.aboveAlarmSince], [10, true, at(0)]);
  // ends below: no current run
  rows = [{ t: at(0), v: 0.6, q: 192 }, { t: at(8), v: 0.4, q: 192 }];
  s = await read();
  assert.deepEqual([s.minutesAboveAlarm, s.stayedAboveAlarm, s.aboveAlarmSince], [8, false, null]);
  // a no-data gap breaks the run: what it read in the gap is unknown
  rows = [{ t: at(0), v: 0.6, q: 192 }, { t: at(4), v: 0, q: 0 }, { t: at(6), v: 0.6, q: 192 }];
  s = await read();
  assert.deepEqual([s.minutesAboveAlarm, s.stayedAboveAlarm, s.aboveAlarmSince], [8, true, at(6)]);
  const d = createKgTools({ backend: mem, ont: sys.ont, tel: sys.tel }).find((t) => t.name === "readings").description;
  assert.match(d, /not a continuous run/);
});

test("B-7: the spares skill promises bin and lead time only where the stock carries them, and says so where it does not", () => {
  const sys = createSystem({ seed: 7 }), t = buildPack(sys.ont, as(sys, "P-008"))["skills/spares.md"];
  assert.match(t, /StockItem/);
  assert.match(t, /say so/);
});
