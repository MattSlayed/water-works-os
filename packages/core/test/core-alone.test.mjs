import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

test("core boots alone with no water and no legacy", () => {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { loadExtensions, createOntology, createAudit, createActionService, createRuntime, ACTIONS, AGENT_SPECS, HOOKS } from "@novatek/core";
    import base from "@novatek/core/base-ops/index.mjs";
    loadExtensions([base]);
    const ont = createOntology({ objects: [{ id: "U-1", type: "Person", name: "Ada Admin", role: "works_manager", clearance: "manager" }, { id: "A-1", type: "Asset", name: "Pump 1" }], links: [] });
    const audit = createAudit(), clock = () => "2026-10-01T00:00:00.000Z";
    const actions = createActionService({ ont, audit, clock });
    const r = actions.invoke({ action: "raise_alert", params: { targetId: "A-1", title: "Bearing hot" }, actor: { kind: "person", id: "U-1", clearance: "manager" } });
    const tel = { now: clock, latest: () => null, history: () => [], sensorsFor: () => [] };
    const run = createRuntime({ ont, tel, actions, audit }).run("Permit Guard", { actingUser: { id: "U-1", kind: "person", clearance: "manager", role: "works_manager" }, trigger: { kind: "manual" } });
    const pack = actions.invoke({ action: "request_setpoint_change", params: { targetId: "A-1", setpoint: "sp", value: 1 }, actor: { kind: "person", id: "U-1", clearance: "manager" } });
    console.log(JSON.stringify({ status: r.status, reason: r.reason ?? null, run: run.status, n: audit.all().length, ok: audit.verify(), v: [...new Set(audit.all().map((x) => x.v))],
      extraActions: Object.keys(ACTIONS).filter((k) => !(k in base.actions)), extraAgents: AGENT_SPECS.filter((s) => !base.agents.some((a) => a.spec.name === s.name)).map((s) => s.name),
      hooks: Object.keys(HOOKS), pack: pack.status, packReason: pack.reason ?? null }));`], { encoding: "utf8", cwd: ROOT });
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.equal(o.status, "done", o.reason); assert.equal(o.run, "completed");
  assert.ok(o.n >= 1); assert.equal(o.ok, true); assert.deepEqual(o.v, [2]);
  // only the base operations are registered, no hook is filled, and a pack action is refused
  assert.deepEqual(o.extraActions, []); assert.deepEqual(o.extraAgents, []); assert.deepEqual(o.hooks, []);
  assert.equal(o.pack, "refused"); assert.equal(o.packReason, "unknown action request_setpoint_change");
});
