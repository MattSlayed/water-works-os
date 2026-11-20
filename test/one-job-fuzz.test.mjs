// Ruling 13 under random use (Phase B review 5): starts, steps, work-order changes, abandons, sampling rounds and undos in
// any order never leave an asset with two live jobs, nor a job running on a closed or cancelled work order (a dormant job
// a reopen would wake), and a refused undo writes nothing. Seeded, so a failure replays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const ASSETS = ["AST-87620", "AST-74141", "AST-SMP-RAW"], PEOPLE = ["P-001", "P-008", "P-028", "P-005"];
const STATES = ["cancelled", "closed", "in_progress", "open"], TYPES = ["Execution", "WorkOrder", "Reading", "Sample", "GeoDetection", "Brief"];
const over = (ont, e) => ["closed", "cancelled"].includes(ont.get(e.workOrderId)?.state);
function broken(ont) {
  const live = {}, dormant = [];
  for (const e of ont.list("Execution", (x) => x.state === "running")) over(ont, e) ? dormant.push(e.id) : (live[e.assetId] ||= []).push(e.id);
  return [...Object.values(live).filter((v) => v.length > 1).map((v) => `two live jobs: ${v}`), ...dormant.map((id) => `${id} runs on a closed or cancelled work order`)];
}
const rng = (seed) => { let x = seed >>> 0 || 1; return () => ((x ^= x << 13, x ^= x >>> 17, x ^= x << 5) >>> 0) / 4294967296; };

test("one job per asset holds over 150 random sequences of actions and undos", () => {
  for (let n = 0; n < 150; n++) {
    const r = rng(7919 * (n + 1)), pick = (a) => a[Math.floor(r() * a.length)];
    const s = createSystem({ seed: 7 }), log = [], decs = [];
    const P = (id) => ({ kind: "person", id, clearance: s.ont.get(id).clearance });
    const act = (action, params, who = "P-001") => s.actions.invoke({ action, params, actor: P(who) });
    for (const A of ASSETS.slice(0, 2)) act("record_isolation", { permitId: act("open_permit", { assetId: A, kind: "general", holderId: "P-001" }).decision.objects[0], point: "MCC" });
    for (let i = 0; i < 3; i++) s.ont.upsert({ id: `GEO-F${i}`, type: "GeoDetection", sceneId: "S2-X", aoiId: "AOI-X", kind: "plume", status: "suggested", sampleIds: [] });
    const wos = () => s.ont.list("WorkOrder", (w) => ASSETS.includes(w.assetId)).map((w) => w.id);
    const exs = (f = () => true) => s.ont.list("Execution", (e) => ASSETS.includes(e.assetId) && f(e));
    for (let i = 0; i < 40; i++) {
      const k = r(); let op = null;
      if (k < 0.12) op = ["create_work_order", { assetId: pick(ASSETS), title: "f" }];
      else if (k < 0.32) { const w = pick(wos()), p = pick(PEOPLE); if (w) op = ["start_execution", { workOrderId: w, personId: p }, r() < 0.5 ? p : "P-001"]; }
      else if (k < 0.37) op = ["start_sampling_round", { detectionId: `GEO-F${Math.floor(r() * 3)}` }];
      else if (k < 0.57) { const e = pick(exs()); if (e) op = ["complete_step", { executionId: e.id, step: e.steps.find((x) => x.state === "todo")?.step ?? 1, value: 1 }, r() < 0.5 ? e.personId : "P-001"]; }
      else if (k < 0.72) { const w = pick(wos()); if (w) op = ["update_work_order", { workOrderId: w, patch: r() < 0.8 ? { state: pick(STATES) } : { title: "renamed" } }]; }
      else if (k < 0.80) { const e = pick(exs((x) => x.state === "running")); if (e) op = ["abandon_execution", { executionId: e.id, reason: "f" }, pick(["P-001", "P-008"])]; }
      else {
        const d = pick(decs); if (!d) continue;
        const before = JSON.stringify(TYPES.map((t) => s.ont.list(t))), res = s.actions.reverse(d.id, P("P-001"));
        log.push(`reverse ${d.label} -> ${res.status} ${res.reason || ""}`);
        if (res.status !== "done") assert.equal(JSON.stringify(TYPES.map((t) => s.ont.list(t))), before, `a refused undo wrote (sequence ${n})\n${log.join("\n")}`);
      }
      if (op) {
        const res = act(...op), label = `${op[0]} ${JSON.stringify(op[1])}`;
        log.push(`${label} -> ${res.status} ${res.status === "done" ? res.decision.objects.slice(0, 2) : res.reason}`);
        if (res.status === "done") decs.push({ id: res.decision.id, label });
      }
      assert.deepEqual(broken(s.ont), [], `sequence ${n}, step ${i}\n${log.join("\n")}`);
    }
  }
});
