// The base operations layer (platform design §6.3a): with the core alone, every sellable module finds its shared objects.
import { test } from "node:test";
import assert from "node:assert/strict";
import base from "../base-ops/index.mjs";
import { loadExtensions } from "../host.mjs";
import { ACTIONS, AGENT_SPECS } from "../registry.mjs";
import { qualifies, sourceOrSilence, NOT_WRITTEN } from "../base-ops/functions.mjs";
import { actionIds, nextId } from "../base-ops/write.mjs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

test("base operations exist with only the core loaded", () => {
  loadExtensions([base]);
  for (const id of ["raise_alert","rank_alert","acknowledge_alert","notify","create_work_order","update_work_order","schedule_work","request_permit","open_permit","close_permit","record_isolation","verify_isolation","reserve_parts","raise_purchase_requisition","draft_document","submit_document"]) assert.ok(ACTIONS[id], id);
  assert.ok(AGENT_SPECS.some((s) => s.name === "Permit Guard"));
});
test("a hazard with no competence mapped needs none", () =>
  assert.deepEqual(qualifies({ id: "U-1" }, [], { asset: { id: "A-1", template: "x" }, zone: { hazard: "noise" }, wo: { priority: "P3" } }, "2026-10-01"), { ok: true, need: null, reasons: [] }));
test("confined space needs its competence in the core alone", () => {
  const q = qualifies({ id: "U-1" }, [], { asset: { id: "A-1" }, zone: { hazard: "confined-space" }, wo: { priority: "P3" } }, "2026-10-01");
  assert.equal(q.ok, false); assert.deepEqual(q.need, { type: "confined-space", level: 1 });
});
test("one id counter", () => { actionIds.reserve(100); assert.equal(nextId("T"), "T-00101"); assert.equal(actionIds.get(), 101); });

// Both tests run in a child process: the registries are process-wide, and the toy site (or none) must be the only one.
const inChild = (site, body) => {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { loadExtensions, createOntology, createAudit, createActionService } from "@novatek/core";
    import base from "@novatek/core/base-ops/index.mjs";
    import { correctionsFor } from "@novatek/core/base-ops/reads.mjs";
    loadExtensions([base, { id: "toy", site: ${JSON.stringify(site)} }]);
    const ont = createOntology({ objects: [{ id: "U-1", type: "Person", name: "Lee Lead", role: "site_lead", clearance: "manager" }, { id: "U-2", type: "Person", name: "Max Man", role: "works_manager", clearance: "manager" },
      { id: "A-1", type: "Asset", name: "Pump 1", template: "T-1" }], links: [] });
    const audit = createAudit(), clock = () => "2026-10-01T00:00:00.000Z", actions = createActionService({ ont, audit, clock });
    const say = (by, params) => { const r = actions.invoke({ action: "record_correction", params, actor: { kind: "person", id: by, clearance: "manager" } }); return { status: r.status, reason: r.reason ?? null }; };
    ${body}`], { encoding: "utf8", cwd: ROOT });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test("record_correction: only the person in the site's manager role records one", () => {
  const o = inChild({ managerRole: "site_lead" }, `
    const ok = say("U-1", { line: "Use 4.2 bar", scope: { assetId: "A-1" } }), no = say("U-2", { line: "Use 4.2 bar", scope: { assetId: "A-1" } });
    console.log(JSON.stringify({ ok, no, cors: ont.list("Correction").map((c) => ({ line: c.line, by: c.by, scope: c.scope })) }));`);
  assert.equal(o.ok.status, "done", o.ok.reason);
  assert.equal(o.no.status, "refused"); assert.equal(o.no.reason, "only the site manager records a correction");
  assert.deepEqual(o.cors, [{ line: "Use 4.2 bar", by: "U-1", scope: { assetId: "A-1" } }]);
});
test("record_correction: a site with no manager role refuses everyone", () => {
  const o = inChild({ name: "Toy" }, `console.log(JSON.stringify({ no: say("U-1", { line: "x", scope: { assetId: "A-1" } }), n: ont.list("Correction").length }));`);
  assert.equal(o.no.status, "refused"); assert.equal(o.no.reason, "only the site manager records a correction"); assert.equal(o.n, 0);
});
test("correctionsFor orders asset, then template, then organisation, newest first", () => {
  const o = inChild({ managerRole: "site_lead" }, `
    const c = (id, scope, at) => ({ id, type: "Correction", line: id, scope, at });
    const view = { list: (t, f = () => true) => (t === "Correction" ? [c("org-old", { orgId: "ORG-OWNER" }, "2026-01-01"), c("tpl", { template: "T-1" }, "2026-03-01"), c("asset-old", { assetId: "A-1" }, "2026-01-01"),
      c("asset-new", { assetId: "A-1" }, "2026-02-01"), c("other", { assetId: "A-9" }, "2026-04-01"), c("org-new", { orgId: "ORG-OWNER" }, "2026-05-01")] : []).filter(f) };
    console.log(JSON.stringify(correctionsFor(view, { id: "A-1", template: "T-1" }).map((x) => x.id)));`);
  assert.deepEqual(o, ["asset-new", "asset-old", "tpl", "org-new", "org-old"]);
});
test("sourceOrSilence: a line is written only when every cite on it opens", () => {
  const known = new Set(["A-1", "B-2"]), open = (c) => known.has(c.split(/[@#]/)[0]);
  assert.deepEqual(sourceOrSilence("#1 isolate the pump\n## Isolation\n## 1. Isolate the pump.", open), { body: "", written: 0, notWritten: ["#1 isolate the pump", "## Isolation", "## 1. Isolate the pump."] });
  assert.deepEqual(sourceOrSilence("# Permit\n\nIsolate at the panel [A-1].\nWear ear defenders.\nLift with the beam [A-1, Z-9].\nOpen the casing [B-2#c3]; [b c]\n", open),
    { body: "# Permit\n\nIsolate at the panel [A-1].\nOpen the casing [B-2#c3]; [b c]\n", written: 2, notWritten: ["Wear ear defenders.", "Lift with the beam [A-1, Z-9]."] });
  assert.deepEqual(sourceOrSilence("No cite here.", open), { body: "", written: 0, notWritten: ["No cite here."] });
  assert.equal(NOT_WRITTEN, "not written: no source");
});
