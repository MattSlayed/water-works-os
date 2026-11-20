// The Riverbend Odoo emulator: the model store (domains, record rules) and the JSON-RPC server (plan phase A1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../emulators/odoo/store.mjs";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";

const fixture = () => ({
  db: "riverbend",
  models: {
    "res.users": { rel: {}, records: [
      { id: 2, name: "Administrator", login: "admin", x_access: "manager", active: true },
      { id: 3, name: "Nomsa Dlamini", login: "p-028", x_access: "technician", active: true },
      { id: 4, name: "Werner Jacobs", login: "p-008", x_access: "supervisor", active: true },
      { id: 5, name: "Johan Coetzee", login: "p-046", x_access: "technician", active: false }
    ] },
    "hr.employee": { rel: { parent_id: ["many2one", "hr.employee"] }, private: ["private_phone", "birthday"], records: [
      { id: 1, name: "Werner Jacobs", x_wwos_person: "P-008", parent_id: false, private_phone: "+27 82 000 0001", birthday: "1980-01-02" },
      { id: 2, name: "Nomsa Dlamini", x_wwos_person: "P-028", parent_id: 1, private_phone: "+27 82 000 0002", birthday: "1990-03-04" }
    ] },
    "maintenance.equipment": { rel: { request_ids: ["one2many", "maintenance.request"] }, records: [
      { id: 1, name: "High-lift pump B", x_tag: "HLP-B", request_ids: [1, 2] },
      { id: 2, name: "High-lift pump C", x_tag: "HLP-C", request_ids: [3] }
    ] },
    "maintenance.request": { rel: { equipment_id: ["many2one", "maintenance.equipment"], user_id: ["many2one", "res.users"] }, types: { x_tech_notes: "text", x_permit_ref: "char" }, records: [
      { id: 1, name: "WO-26042", equipment_id: 1, user_id: 3, duration: 6, maintenance_type: "corrective", schedule_date: "2026-03-02 07:00:00", x_as_found: { "de-vibration": 3.1 } },
      { id: 2, name: "WO-26043", equipment_id: 1, user_id: 3, duration: 2, maintenance_type: "preventive", schedule_date: "2026-10-20 07:00:00" },
      { id: 3, name: "MR/2026/0007", equipment_id: 2, user_id: false, duration: 11.5, maintenance_type: "corrective", schedule_date: "2026-09-22 07:00:00", x_min_access: "engineer" }
    ] },
    "x_hse.event": { rel: {}, minAccess: "supervisor", records: [{ id: 1, name: "HSE-2026-001", category: "near_miss" }] }
  }
});
const ADMIN = { access: "manager" }, TECH = { access: "technician" };
const names = (rows) => rows.map((r) => r.name);

test("domain operators: = != in not-in like ilike and comparisons", () => {
  const s = createStore(fixture());
  const q = (d) => names(s.searchRead("maintenance.request", d, {}, ADMIN));
  assert.deepEqual(q([["name", "=", "WO-26042"]]), ["WO-26042"]);
  assert.deepEqual(q([["name", "!=", "WO-26042"]]), ["WO-26043", "MR/2026/0007"]);
  assert.deepEqual(q([["name", "in", ["WO-26043", "nope"]]]), ["WO-26043"]);
  assert.deepEqual(q([["name", "not in", ["WO-26043"]]]), ["WO-26042", "MR/2026/0007"]);
  assert.deepEqual(q([["name", "ilike", "wo-2604"]]), ["WO-26042", "WO-26043"]);
  assert.deepEqual(q([["name", "like", "wo-2604"]]), []); // like is case-sensitive
  assert.deepEqual(q([["name", "like", "WO-2604"]]), ["WO-26042", "WO-26043"]);
  assert.deepEqual(q([["duration", ">", 2]]), ["WO-26042", "MR/2026/0007"]);
  assert.deepEqual(q([["duration", ">=", 6], ["duration", "<", 11.5]]), ["WO-26042"]);
  assert.deepEqual(q([["duration", "<=", 2]]), ["WO-26043"]);
  assert.deepEqual(q([["schedule_date", ">=", "2026-09-01"]]), ["WO-26043", "MR/2026/0007"]);
  assert.deepEqual(q([["user_id", "=", false]]), ["MR/2026/0007"]);
  assert.deepEqual(q([]), ["WO-26042", "WO-26043", "MR/2026/0007"]);
});

test("domain Polish notation: & | ! and the implicit &", () => {
  const s = createStore(fixture());
  const q = (d) => names(s.searchRead("maintenance.request", d, {}, ADMIN));
  assert.deepEqual(q(["|", ["name", "=", "WO-26042"], ["duration", ">", 10]]), ["WO-26042", "MR/2026/0007"]);
  assert.deepEqual(q(["!", ["maintenance_type", "=", "corrective"]]), ["WO-26043"]);
  assert.deepEqual(q(["&", ["maintenance_type", "=", "corrective"], ["duration", "<", 10]]), ["WO-26042"]);
  // implicit & between the | group and the last term
  assert.deepEqual(q(["|", ["name", "=", "WO-26042"], ["name", "=", "WO-26043"], ["duration", ">", 3]]), ["WO-26042"]);
  // nested: | ( ! corrective ) ( & corrective duration>10 )
  assert.deepEqual(q(["|", "!", ["maintenance_type", "=", "corrective"], "&", ["maintenance_type", "=", "corrective"], ["duration", ">", 10]]), ["WO-26043", "MR/2026/0007"]);
  assert.throws(() => q(["|", ["name", "=", "WO-26042"]]), /domain/i);
  assert.throws(() => q([["name", "~", "x"]]), /operator/i);
  assert.throws(() => q([["equipment_id.x_tag", "=", "HLP-B"]]), /not supported/i);
});

test("many2one compares by id (or display name for like/ilike) and reads as [id, display_name]; id lists mean contains", () => {
  const s = createStore(fixture());
  assert.deepEqual(names(s.searchRead("maintenance.request", [["equipment_id", "=", 2]], {}, ADMIN)), ["MR/2026/0007"]);
  assert.deepEqual(names(s.searchRead("maintenance.request", [["equipment_id", "in", [1]]], {}, ADMIN)), ["WO-26042", "WO-26043"]);
  assert.deepEqual(names(s.searchRead("maintenance.request", [["equipment_id", "ilike", "pump c"]], {}, ADMIN)), ["MR/2026/0007"]);
  const [r] = s.searchRead("maintenance.request", [["name", "=", "WO-26042"]], { fields: ["equipment_id", "user_id", "x_as_found"] }, ADMIN);
  assert.deepEqual(r, { id: 1, equipment_id: [1, "High-lift pump B"], user_id: [3, "Nomsa Dlamini"], x_as_found: { "de-vibration": 3.1 } });
  assert.deepEqual(s.read("maintenance.request", [3], ["user_id", "x_permit_ref"], ADMIN), [{ id: 3, user_id: false, x_permit_ref: false }]);
  assert.deepEqual(names(s.searchRead("maintenance.equipment", [["request_ids", "=", 3]], {}, ADMIN)), ["High-lift pump C"]);
  assert.deepEqual(names(s.searchRead("maintenance.equipment", [["request_ids", "in", [2, 3]]], {}, ADMIN)), ["High-lift pump B", "High-lift pump C"]);
});

test("limit, offset, order and search_count", () => {
  const s = createStore(fixture());
  const q = (o) => names(s.searchRead("maintenance.request", [], o, ADMIN));
  assert.deepEqual(q({ order: "duration desc" }), ["MR/2026/0007", "WO-26042", "WO-26043"]);
  assert.deepEqual(q({ order: "maintenance_type asc, duration desc", limit: 2 }), ["MR/2026/0007", "WO-26042"]);
  assert.deepEqual(q({ order: "id", offset: 1, limit: 1 }), ["WO-26043"]);
  assert.equal(s.searchCount("maintenance.request", [["maintenance_type", "=", "corrective"]], ADMIN), 2);
  assert.throws(() => s.searchRead("nope.model", [], {}, ADMIN), /nope\.model/);
  assert.throws(() => s.searchRead("maintenance.request", [], { fields: ["no_such_field"] }, ADMIN), /Invalid field/);
});

test("fields_get reports types and relations", () => {
  const f = createStore(fixture()).fieldsGet("maintenance.request", ADMIN);
  assert.deepEqual(f.equipment_id, { type: "many2one", string: "Equipment", relation: "maintenance.equipment" });
  assert.equal(f.duration.type, "float");
  assert.equal(f.name.type, "char");
  assert.equal(f.x_as_found.type, "json");
  assert.equal(f.id.type, "integer");
  assert.equal(createStore(fixture()).fieldsGet("maintenance.equipment", ADMIN).request_ids.type, "one2many");
});

test("create and write round-trip; bad fields and missing ids are refused", () => {
  const s = createStore(fixture());
  const id = s.create("maintenance.request", { name: "MR/2026/0100", equipment_id: 2, duration: 1.5, maintenance_type: "corrective" }, TECH);
  assert.equal(id, 4);
  assert.equal(s.write("maintenance.request", [id], { duration: 2.5, x_tech_notes: "flush line blocked" }, TECH), true);
  assert.deepEqual(s.read("maintenance.request", [id], ["duration", "equipment_id", "x_tech_notes"], TECH), [{ id: 4, duration: 2.5, equipment_id: [2, "High-lift pump C"], x_tech_notes: "flush line blocked" }]);
  assert.throws(() => s.create("maintenance.request", { bogus: 1 }, TECH), /Invalid field/);
  assert.throws(() => s.write("maintenance.request", [99], { duration: 1 }, ADMIN), /does not exist/);
  assert.throws(() => s.write("maintenance.request", [1], { id: 9 }, ADMIN), /id/);
  assert.throws(() => s.create("maintenance.request", { equipment_id: 99 }, ADMIN), /maintenance\.equipment/);
});

test("record rules: x_min_access hides records, model minimums and private fields need supervisor", () => {
  const s = createStore(fixture());
  assert.deepEqual(names(s.searchRead("maintenance.request", [], {}, TECH)), ["WO-26042", "WO-26043"]);
  assert.equal(s.searchCount("maintenance.request", [], TECH), 2);
  assert.throws(() => s.read("maintenance.request", [3], ["name"], TECH), /AccessError|not allowed/);
  assert.throws(() => s.write("maintenance.request", [3], { duration: 1 }, TECH), /not allowed/);
  assert.equal(s.searchRead("maintenance.request", [], {}, { access: "engineer" }).length, 3);
  assert.throws(() => s.searchRead("x_hse.event", [], {}, TECH), /not allowed/);
  assert.equal(s.searchRead("x_hse.event", [], {}, { access: "supervisor" }).length, 1);
  const [e] = s.searchRead("hr.employee", [["x_wwos_person", "=", "P-028"]], {}, TECH);
  assert.equal(e.name, "Nomsa Dlamini");
  assert.ok(!("private_phone" in e) && !("birthday" in e));
  assert.throws(() => s.searchRead("hr.employee", [], { fields: ["private_phone"] }, TECH), /not allowed/);
  assert.throws(() => s.searchRead("hr.employee", [["birthday", ">", "1985-01-01"]], {}, TECH), /not allowed/);
  assert.throws(() => s.fieldsGet("x_hse.event", TECH), /not allowed/);
  assert.ok(!("private_phone" in s.fieldsGet("hr.employee", TECH)));
  const [sup] = s.searchRead("hr.employee", [["x_wwos_person", "=", "P-028"]], { fields: ["private_phone"] }, { access: "supervisor" });
  assert.equal(sup.private_phone, "+27 82 000 0002");
});

// ---- the JSON-RPC server ----
const rpc = async (url, service, method, args) => {
  const res = await fetch(`${url}/jsonrpc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", method: "call", params: { service, method, args }, id: 7 }) });
  assert.equal(res.status, 200);
  return res.json();
};
const withServer = async (fn) => {
  const srv = createOdooServer(fixture());
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  try { await fn(`http://127.0.0.1:${srv.address().port}`); } finally { await new Promise((ok) => srv.close(ok)); }
};

test("server: version, authenticate with a per-user key, bad key and inactive users get false", () => withServer(async (url) => {
  const v = await rpc(url, "common", "version", []);
  assert.equal(v.jsonrpc, "2.0"); assert.equal(v.id, 7); assert.match(v.result.server_version, /^17/);
  assert.equal((await rpc(url, "common", "authenticate", ["riverbend", "p-028", apiKey("p-028"), {}])).result, 3);
  assert.equal((await rpc(url, "common", "authenticate", ["riverbend", "p-028", apiKey("p-008"), {}])).result, false);
  assert.equal((await rpc(url, "common", "authenticate", ["riverbend", "p-046", apiKey("p-046"), {}])).result, false);
  assert.equal((await rpc(url, "common", "authenticate", ["riverbend", "nobody", "x", {}])).result, false);
  const wrongDb = await rpc(url, "common", "authenticate", ["other", "p-028", apiKey("p-028"), {}]);
  assert.equal(wrongDb.error.code, 200); assert.match(wrongDb.error.data.message, /database/i);
  assert.match(apiKey("p-028"), /^[0-9a-f]{32}$/);
  assert.notEqual(apiKey("p-028"), apiKey("p-008"));
}));

test("server: execute_kw search_read, read, search_count, fields_get, create and write", () => withServer(async (url) => {
  const kw = (model, method, args, kwargs = {}, login = "admin", uid = 2) => rpc(url, "object", "execute_kw", ["riverbend", uid, apiKey(login), model, method, args, kwargs]);
  const sr = await kw("maintenance.request", "search_read", [[["equipment_id", "=", 1]]], { fields: ["name", "equipment_id"], order: "name desc", limit: 5 });
  assert.deepEqual(sr.result, [{ id: 2, name: "WO-26043", equipment_id: [1, "High-lift pump B"] }, { id: 1, name: "WO-26042", equipment_id: [1, "High-lift pump B"] }]);
  assert.deepEqual((await kw("maintenance.request", "search_read", [[["name", "=", "WO-26042"]], ["duration"]])).result, [{ id: 1, duration: 6 }]); // positional fields
  assert.deepEqual((await kw("maintenance.request", "read", [[1], ["name"]])).result, [{ id: 1, name: "WO-26042" }]);
  assert.equal((await kw("maintenance.request", "search_count", [[["duration", ">", 1]]])).result, 3);
  assert.equal((await kw("maintenance.request", "fields_get", [], { attributes: ["type"] })).result.equipment_id.type, "many2one");
  assert.deepEqual((await kw("maintenance.request", "fields_get", [], { attributes: ["type"] })).result.name, { type: "char" });
  const id = (await kw("maintenance.request", "create", [{ name: "MR/2026/0200", equipment_id: 1 }], {}, "p-028", 3)).result;
  assert.equal(id, 4);
  assert.equal((await kw("maintenance.request", "write", [[id], { duration: 3 }], {}, "p-028", 3)).result, true);
  assert.deepEqual((await kw("maintenance.request", "read", [[id], ["duration", "user_id"]])).result, [{ id: 4, duration: 3, user_id: false }]);
  const ids = (await kw("maintenance.request", "create", [[{ name: "a" }, { name: "b" }]])).result;
  assert.deepEqual(ids, [5, 6]);
}));

test("server: errors in Odoo's shape (bad key, unknown method, record rules for a technician key)", () => withServer(async (url) => {
  const call = (args) => rpc(url, "object", "execute_kw", args);
  const bad = await call(["riverbend", 3, "not-the-key", "maintenance.request", "search_read", [[]], {}]);
  assert.equal(bad.result, undefined);
  assert.deepEqual([bad.error.code, bad.error.message, bad.error.data.name], [200, "Odoo Server Error", "odoo.exceptions.AccessDenied"]);
  const tech = (model, method, args, kwargs = {}) => call(["riverbend", 3, apiKey("p-028"), model, method, args, kwargs]);
  const hse = await tech("x_hse.event", "search_read", [[]]);
  assert.equal(hse.error.data.name, "odoo.exceptions.AccessError");
  const priv = await tech("hr.employee", "search_read", [[]], { fields: ["name", "private_phone"] });
  assert.equal(priv.error.data.name, "odoo.exceptions.AccessError");
  const plain = await tech("hr.employee", "search_read", [[]]);
  assert.ok(plain.result.every((e) => !("private_phone" in e)));
  assert.deepEqual((await tech("maintenance.request", "search_read", [[]], { fields: ["name"] })).result.map((r) => r.name), ["WO-26042", "WO-26043"]);
  const sup = await call(["riverbend", 4, apiKey("p-008"), "x_hse.event", "search_read", [[]], { fields: ["name"] }]);
  assert.deepEqual(sup.result, [{ id: 1, name: "HSE-2026-001" }]);
  const unk = await tech("maintenance.request", "unlink", [[1]]);
  assert.match(unk.error.data.message, /unlink/);
  const svc = await rpc(url, "db", "list", []);
  assert.equal(svc.error.code, 200);
  const res = await fetch(`${url}/jsonrpc`, { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" });
  assert.equal((await res.json()).error.code, 200);
  assert.equal((await fetch(`${url}/web`)).status, 404);
}));
