// Plan phase A2, review round 2: each finding reproduced against the Riverbend emulator (seed 11) on port 0 and
// createSystem({ seed: 7 }), then held.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";
import { syncFromOdoo, odooWriteBack } from "../src/odoo-sync.mjs";
import { createSystem } from "../src/system.mjs";
import { odooFor } from "@novatek/server/server.mjs";
import { saveState, loadState } from "../src/state.mjs";
import { actionIds } from "../src/actions.mjs";
import { stepLock } from "../src/functions.mjs";

const servers = [];
after(() => servers.forEach((s) => s.close()));
async function emulator(prep = () => {}) {
  const data = generateOdoo();
  prep(data);
  const srv = createOdooServer(data);
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  servers.push(srv);
  const url = `http://127.0.0.1:${srv.address().port}`;
  const odoo = connectOdoo({ url, db: "riverbend", login: "admin", key: apiKey("admin") });
  return { data, url, odoo, rec: (model, pred) => data.models[model].records.find(pred), recs: (model) => data.models[model].records };
}
const person = (sys, id) => ({ kind: "person", id, clearance: sys.ont.get(id).clearance, role: sys.ont.get(id).role });
const synced = async (prep) => { const emu = await emulator(prep), sys = createSystem({ seed: 7 }); await syncFromOdoo(sys, emu.odoo); return { emu, sys }; };
const pad = (n) => String(n).padStart(5, "0");

// One WaterOS boot without saved state, in its own process (the id counter starts again): sync, write-back, a work order
// and a reservation, then what a technician sees of the work order.
const BOOT = `
const { url, asset, title, repo } = JSON.parse(process.env.R2_ARGS);
const { createSystem } = await import(repo + "src/system.mjs");
const { syncFromOdoo, odooWriteBack } = await import(repo + "src/odoo-sync.mjs");
const { connectOdoo } = await import(repo + "src/connectors/odoo.mjs");
const { apiKey } = await import(repo + "emulators/odoo/server.mjs");
const odoo = connectOdoo({ url, db: "riverbend", login: "admin", key: apiKey("admin") });
const sys = createSystem({ seed: 7 }), o = sys.ont;
await syncFromOdoo(sys, odoo);
const logs = [], wb = odooWriteBack(sys, odoo, { log: (l) => logs.push(l) }); wb.catchUp();
const P = (id) => ({ kind: "person", id, clearance: o.get(id).clearance, role: o.get(id).role });
const r = sys.actions.invoke({ action: "create_work_order", params: { assetId: asset, title }, actor: P("P-001") });
const id = r.decision.objects[0];
const part = o.list("Part", (p) => p.assetId === "AST-30819" && p.stockItemId && p.stock > 0)[0];
const rs = sys.actions.invoke({ action: "reserve_parts", params: { workOrderId: id, partIds: [part.id] }, actor: P("P-001") });
if (!rs.decision) throw new Error(rs.reason);
await wb.pending();
const w = o.view({ id: "P-028", clearance: "technician" }).get(id);
console.log(JSON.stringify({ id, rsv: rs.decision.objects[0], prov: o.get(id).prov.source, techSees: !!w, title: o.get(id).title, notes: o.get(id).notes ?? null,
  targets: o.links(id, { rel: "TARGETS", dir: "out" }).map((l) => l.to), logs }));
`;
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER", "WWOS_STATE_FILE", "WWOS_ODOO_URL"].includes(k)));
const boot = async (url, asset, title) => JSON.parse((await promisify(execFile)(process.execPath, ["--input-type=module", "-e", BOOT],
  { env: { ...env, R2_ARGS: JSON.stringify({ url, asset, title, repo: new URL("../", import.meta.url).href }) } })).stdout);

test("C1: a second boot without saved state mints fresh ids, never one Odoo already holds", async () => {
  const emu = await emulator();
  const one = await boot(emu.url, "AST-50676", "CHL-A chlorine leak repair");
  assert.equal(one.prov, "APP");
  // in Odoo, the request WaterOS wrote back gets the supervisor's notes
  const req1 = emu.rec("maintenance.request", (r) => r.name === one.id);
  assert.ok(req1, `${one.id} written back`);
  await emu.odoo.call("maintenance.request", "write", [[req1.id], { x_tech_notes: "CHL-A isolation: close V-17 then V-12" }]);
  const two = await boot(emu.url, "AST-30819", "RWP-A coupling check");
  assert.notEqual(two.id, one.id);
  assert.notEqual(two.rsv, one.rsv);
  assert.deepEqual([two.prov, two.title, two.notes, two.techSees, two.targets], ["APP", "RWP-A coupling check", null, true, ["AST-30819"]]);
  assert.deepEqual(two.logs, []);
  // both are in Odoo as their own requests, and the second reservation's move is there for the second work order
  assert.equal(emu.rec("maintenance.request", (r) => r.name === one.id).x_subject, "CHL-A chlorine leak repair");
  assert.equal(emu.rec("maintenance.request", (r) => r.name === two.id)?.x_subject, "RWP-A coupling check");
  assert.deepEqual(emu.recs("stock.move").filter((m) => m.reference === `WWOS/${two.rsv}`).map((m) => m.origin), [two.id]);
});

test("C1: after the pull the id counter is past every WO-N- request and WWOS/RSV- move Odoo holds", async () => {
  const base = actionIds.get();
  const { sys } = await synced((data) => {
    const reqs = data.models["maintenance.request"].records, moves = data.models["stock.move"].records;
    reqs.push({ ...reqs[0], id: Math.max(...reqs.map((r) => r.id)) + 1, name: `WO-N-${pad(base + 50)}` });
    moves.push({ ...moves[0], id: Math.max(...moves.map((m) => m.id)) + 1, reference: `WWOS/RSV-${pad(base + 80)}`, state: "cancel" });
  });
  assert.ok(actionIds.get() >= base + 80, `counter at ${actionIds.get()}`);
  const r = sys.actions.invoke({ action: "create_work_order", params: { assetId: "AST-30819", title: "fresh" }, actor: person(sys, "P-004") });
  assert.ok(Number(r.decision.objects[0].slice(5)) > base + 80);
});

test("C1: an action whose new id already exists is refused, never merged into the object there", async () => {
  const sys = createSystem({ seed: 7 }), o = sys.ont, id = `WO-N-${pad(actionIds.get() + 1)}`;
  o.upsert({ id, type: "WorkOrder", assetId: "AST-50676", title: "Odoo's CHL-A job", notes: "supervisor only", state: "open" });
  const r = sys.actions.invoke({ action: "create_work_order", params: { assetId: "AST-30819", title: "mine" }, actor: person(sys, "P-004") });
  assert.notEqual(r.status, "done");
  assert.match(r.reason, /already exists/);
  assert.deepEqual([o.get(id).title, o.get(id).assetId], ["Odoo's CHL-A job", "AST-50676"]);
});

test("M1: the adopt button is disabled while in flight and a retry after a failed accept does not propose again", () => {
  const app = readFileSync(new URL("../web/app.js", import.meta.url), "utf8");
  const block = app.slice(app.indexOf(`$("#suggested").addEventListener`), app.indexOf("// ---------- IT's connector catalogue"));
  assert.match(block, /b\.disabled = true/);
  assert.match(block, /finally \{[^}]*b\.disabled = false/);
  assert.match(block, /acceptCall\(s\)[\s\S]*proposed\[id\] \|\|= await api\(`\/api\/actions\/\$\{call\.action\}`/);
  // M3: the steps are shown before proposing
  assert.match(app, /<details[^>]*>.*s\.proposal\.steps\.map/s);
});

test("M2: when one holder adopts the SOP suggestion, the other holders' close as adopted by a colleague", async () => {
  const { sys } = await synced(), o = sys.ont, who = person(sys, "P-002");
  const mine = o.list("Suggestion", (s) => s.personId === "P-002" && s.signal === "odoo-sop")[0];
  const theirs = o.list("Suggestion", (s) => s.personId === "P-003" && s.signal === "odoo-sop")[0];
  assert.equal(sys.actions.invoke({ action: "propose_procedure_version", params: mine.proposal, actor: who }).status, "done");
  const r = sys.actions.invoke({ action: "accept_suggestion", params: { suggestionId: mine.id }, actor: who });
  assert.equal(r.status, "done");
  assert.deepEqual([o.get(theirs.id).state, o.get(theirs.id).dismissReason], ["dismissed", "adopted by a colleague"]);
  assert.equal(sys.actions.reverse(r.decision.id, who).status, "done");
  assert.deepEqual([o.get(mine.id).state, o.get(theirs.id).state], ["open", "open"]);
});

test("M3: the prefilled v4 carries all of rev D the Procedure shape can: permits, isolations, readings, PPE, hold points", async () => {
  const { sys, emu } = await synced(), o = sys.ont;
  const raw = emu.rec("documents.document", (d) => d.x_kind === "SOP" && d.x_status === "current" && Array.isArray(d.x_steps)), steps = raw.x_steps;
  const s = o.list("Suggestion", (x) => x.personId === "P-002" && x.signal === "odoo-sop")[0];
  const r = sys.actions.invoke({ action: "propose_procedure_version", params: s.proposal, actor: person(sys, "P-002") });
  assert.equal(r.status, "done", r.reason);
  const v4 = o.get(r.decision.objects[0]);
  assert.equal(v4.steps.length, steps.length);
  for (const [i, st] of v4.steps.entries()) {
    const want = steps[i];
    assert.deepEqual([st.requires.permit, st.requires.isolation, !!st.requires.reading], [want.requires.permit, want.requires.isolation, !!want.requires.reading], `step ${st.step}`);
    if (want.requires.reading) assert.equal(st.requires.reading.unit, want.requires.reading.unit);
    if (want.ppe) assert.ok(st.text.includes(`PPE: ${want.ppe}`), `step ${st.step} PPE`);
    if (want.holdPoint) assert.ok(st.text.includes(want.holdPoint), `step ${st.step} hold point`);
    assert.ok(st.text.startsWith(want.text) || i === 0, `step ${st.step} text`);
  }
  // the running readings (steps 2 and 14) are reading requirements on a pump part
  for (const n of [2, 14]) assert.deepEqual(v4.steps[n - 1].requires.reading, { partName: "Drive-end bearing", measure: "DE vibration", unit: "mm/s" });
  assert.deepEqual(v4.steps[10].requires.reading, o.get("PRC-CENTRIFUGAL_PUMP-v3").steps[9].requires.reading); // wear-ring clearance, as v3
  // step 14 is done under the permit with the isolations removed
  assert.deepEqual(stepLock(v4.steps[13], { permit: true, isolated: false }), { locked: false, reason: null });
  assert.equal(stepLock(v4.steps[13], { permit: false, isolated: false }).locked, true);
  for (const h of ["H1", "H2", "H3", "H4"]) assert.equal(v4.steps.filter((x) => x.text.includes(`Hold point ${h}:`)).length, 1, h);
  assert.match(v4.steps[0].text, /PPE \(all steps\): Safety boots/);
});

test("M3: a proposed reading must name a part of the procedure's machines", async () => {
  const { sys } = await synced();
  const s = sys.ont.list("Suggestion", (x) => x.personId === "P-002" && x.signal === "odoo-sop")[0];
  const steps = s.proposal.steps.map((x, i) => (i === 1 ? { ...x, requires: { ...x.requires, reading: { partName: "Flux capacitor", measure: "x", unit: "mm" } } } : x));
  const r = sys.actions.invoke({ action: "propose_procedure_version", params: { ...s.proposal, steps }, actor: person(sys, "P-002") });
  assert.notEqual(r.status, "done");
  assert.match(r.reason, /Flux capacitor/);
});

test("M4: a URL's user and password are in no log line, with a raw @ or a space in the password", async () => {
  for (const url of ["http://ops:hun@ter2@127.0.0.1:9", "http://ops:hun ter2@127.0.0.1:9"]) {
    const logs = [];
    await odooFor(createSystem({ seed: 7 }), { WWOS_ODOO_URL: url, WWOS_ODOO_KEY: "k" }, { log: (l) => logs.push(String(l)) });
    assert.equal(logs.length, 1, logs.join("\n"));
    assert.ok(!logs.some((l) => /hun|ter2|ops/.test(l)), logs[0]);
  }
});

test("M5: a stranger is withheld whatever the case of their name", async () => {
  const { sys } = await synced((data) => {
    Object.assign(data.models["maintenance.request"].records.find((r) => r.name === "MR/2025/0001"), { x_subject: "ask johan, or COETZEE, about the seal" });
  });
  assert.equal(sys.ont.get("WO-MR-2025-0001").title, "ask [withheld], or [withheld], about the seal");
});

test("M7: a synced object WaterOS removed stays removed at the next start", async () => {
  const { emu, sys } = await synced(), dir = mkdtempSync(path.join(tmpdir(), "wwos-odoo-")), file = path.join(dir, "state.json");
  try {
    sys.ont.remove("WO-MR-2025-0005");
    await syncFromOdoo(sys, emu.odoo);
    assert.equal(sys.ont.get("WO-MR-2025-0005"), null);
    saveState(file, sys);
    const again = createSystem({ seed: 7, state: loadState(file, 7) });
    await syncFromOdoo(again, emu.odoo);
    assert.equal(again.ont.get("WO-MR-2025-0005"), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("M8: the SOP suggestions carry Odoo provenance", async () => {
  const { sys, emu } = await synced();
  const raw = emu.rec("documents.document", (d) => d.x_kind === "SOP" && d.x_status === "current" && Array.isArray(d.x_steps));
  const sug = sys.ont.list("Suggestion", (s) => s.signal === "odoo-sop");
  assert.equal(sug.length, 2);
  for (const s of sug) assert.deepEqual([s.prov.source, s.prov.source_uri], ["ODOO", `odoo://documents.document/${raw.id}`]);
});

test("M6: a closed work order caught up at start is made in Odoo at Done with its close date", async () => {
  const { emu, sys } = await synced(), planner = person(sys, "P-004");
  const wo = sys.actions.invoke({ action: "create_work_order", params: { assetId: "AST-30819", title: "closed while Odoo was down" }, actor: planner }).decision.objects[0];
  assert.equal(sys.actions.invoke({ action: "update_work_order", params: { workOrderId: wo, patch: { state: "closed", closed: "2026-10-16" } }, actor: planner }).status, "done");
  const wb = odooWriteBack(sys, emu.odoo, { log: (l) => assert.fail(l) });
  wb.catchUp();
  await wb.pending();
  const r = emu.rec("maintenance.request", (x) => x.name === wo);
  assert.equal(emu.rec("maintenance.stage", (s) => s.id === r.stage_id).name, "Done");
  assert.equal(r.close_date, "2026-10-16");
});
