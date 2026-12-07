// Plan phase A2, review round 3: a released v4 (rev D rewords every measuring step) still holds pump jobs to the
// confirmed Specs, matched by the step's reading when the Spec's v3 step text no longer appears.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { syncFromOdoo } from "../src/odoo-sync.mjs";
import { createSystem } from "../src/system.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const srv = createOdooServer(generateOdoo());
after(() => srv.close());

test("after v4 is released, a tightened wear-ring Spec still pins the reading step and flags 0.58 out of band", async () => {
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const odoo = connectOdoo({ url: `http://127.0.0.1:${srv.address().port}`, db: "riverbend", login: "admin", key: apiKey("admin") });
  const sys = createSystem({ seed: 7 }), o = sys.ont;
  await syncFromOdoo(sys, odoo);
  const P = (id) => ({ kind: "person", id, clearance: o.get(id).clearance, role: o.get(id).role });
  const inv = (action, params, who) => { const r = sys.actions.invoke({ action, params, actor: P(who) }); assert.equal(r.status, "done", `${action}: ${r.reason || r.error}`); return r.decision.objects; };
  const mgr = o.list("Person", (p) => p.role === "works_manager")[0].id;
  inv("update_spec", { specId: "SPC-RWP-A-diametral-clearance", lo: 0.4, hi: 0.55, why: "tighter after the RWP-A ring wore" }, mgr);
  const s = o.list("Suggestion", (x) => x.personId === "P-002" && x.signal === "odoo-sop")[0];
  const [v4] = inv("propose_procedure_version", s.proposal, "P-002");
  inv("release_procedure", { procedureId: v4 }, mgr);
  const wo = inv("create_work_order", { assetId: "AST-30819", title: "ring check" }, "P-004")[0];
  const pt = inv("open_permit", { assetId: "AST-30819", kind: "general", holderId: "P-028" }, "P-004")[0];
  // Phase C ruling 5: a synced pump's whole isolation list is applied before an isolation step
  for (const x of o.list("IsolationPoint", (y) => y.assetId === "AST-30819")) inv("record_isolation", { permitId: pt, point: "-", isolationPointId: x.id }, "P-004");
  // Phase G2: and verified by a second supervisor
  for (const x of o.list("IsolationPoint", (y) => y.assetId === "AST-30819")) inv("verify_isolation", { permitId: pt, isolationPointId: x.id }, "P-008");
  const ex = inv("start_execution", { workOrderId: wo, personId: "P-028" }, "P-028")[0];
  assert.equal(o.get(ex).procedureId, v4);
  const ring = o.get(v4).steps.find((st) => st.requires?.reading?.measure === "Diametral clearance").step;
  const pin = o.get(ex).specPins.find((x) => x.specId === "SPC-RWP-A-diametral-clearance");
  assert.equal(pin?.step, ring);
  assert.equal(pin.hi, 0.55);
  for (let st = 1; st <= ring; st++) inv("complete_step", { executionId: ex, step: st, value: st === ring ? 0.58 : 1 }, "P-028");
  const done = o.get(ex).steps.find((x) => x.step === ring);
  assert.equal(done.specId, "SPC-RWP-A-diametral-clearance");
  assert.equal(done.inBand, false);
});
