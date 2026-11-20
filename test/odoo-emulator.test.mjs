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

// ---- review round 1 ----
test("field names are own properties: prototype names are refused, and a __proto__ write cannot pollute a record", () => {
  const s = createStore(fixture());
  for (const f of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
    assert.throws(() => s.searchCount("maintenance.request", [[f, "=", false]], ADMIN), /Invalid field/, f);
    assert.throws(() => s.read("maintenance.request", [1], [f], ADMIN), /Invalid field/, f);
  }
  assert.throws(() => s.searchRead("maintenance.request", [], { order: "constructor" }, ADMIN), /Invalid field/);
  assert.throws(() => s.write("maintenance.request", [1], JSON.parse("{\"__proto__\": {\"x_min_access\": \"manager\"}}"), ADMIN), /Invalid field/);
  assert.deepEqual(s.read("maintenance.request", [1], ["name"], TECH), [{ id: 1, name: "WO-26042" }]);
  assert.throws(() => s.searchRead("toString", [], {}, ADMIN), /doesn't exist/);
});

test("domains: Odoo's TRUE/FALSE leaves, not like/not ilike, =like/=ilike and % _ wildcards; a negative limit is refused", () => {
  const s = createStore(fixture());
  const q = (d) => names(s.searchRead("maintenance.request", d, {}, ADMIN));
  assert.deepEqual(q([[1, "=", 1]]), ["WO-26042", "WO-26043", "MR/2026/0007"]);
  assert.deepEqual(q([[0, "=", 1]]), []);
  assert.deepEqual(q(["|", [0, "=", 1], ["name", "=", "WO-26043"]]), ["WO-26043"]);
  assert.deepEqual(q([["name", "not ilike", "wo-"]]), ["MR/2026/0007"]);
  assert.deepEqual(q([["name", "not like", "WO-"]]), ["MR/2026/0007"]);
  assert.deepEqual(q([["name", "=like", "WO-%"]]), ["WO-26042", "WO-26043"]);
  assert.deepEqual(q([["name", "=like", "WO-"]]), []); // =like is not wrapped in %
  assert.deepEqual(q([["name", "=ilike", "wo-2604_"]]), ["WO-26042", "WO-26043"]);
  assert.deepEqual(q([["name", "ilike", "26%2"]]), ["WO-26042"]);
  assert.deepEqual(q([["name", "like", "MR_2026"]]), ["MR/2026/0007"]);
  assert.deepEqual(q([["name", "ilike", "a.b"]]), []); // regex characters are literal
  assert.throws(() => s.searchRead("maintenance.request", [], { limit: -1 }, ADMIN), /limit/i);
  assert.throws(() => s.searchRead("maintenance.request", [], { offset: -1 }, ADMIN), /offset/i);
});

test("display_name reads, and is read-only like id, create_date, write_date and x_planted", () => {
  const s = createStore(fixture());
  assert.deepEqual(s.read("maintenance.request", [1], ["display_name"], ADMIN), [{ id: 1, display_name: "WO-26042" }]);
  assert.equal(s.fieldsGet("maintenance.request", ADMIN).display_name.type, "char");
  for (const f of ["display_name", "create_date", "write_date", "x_planted"]) assert.throws(() => s.write("maintenance.request", [1], { [f]: "x" }, ADMIN), /cannot be written/, f);
});

test("x2many writes take Odoo's commands (6, 4, 3, 5) as well as a plain id list", () => {
  const s = createStore(fixture());
  const ids = () => s.read("maintenance.equipment", [1], ["request_ids"], ADMIN)[0].request_ids;
  s.write("maintenance.equipment", [1], { request_ids: [[6, 0, [2]]] }, ADMIN); assert.deepEqual(ids(), [2]);
  s.write("maintenance.equipment", [1], { request_ids: [[4, 3], [4, 2]] }, ADMIN); assert.deepEqual(ids(), [2, 3]);
  s.write("maintenance.equipment", [1], { request_ids: [[3, 2]] }, ADMIN); assert.deepEqual(ids(), [3]);
  s.write("maintenance.equipment", [1], { request_ids: [[5]] }, ADMIN); assert.deepEqual(ids(), []);
  s.write("maintenance.equipment", [1], { request_ids: [1, 2] }, ADMIN); assert.deepEqual(ids(), [1, 2]);
  assert.throws(() => s.write("maintenance.equipment", [1], { request_ids: [[4, 99]] }, ADMIN), /does not exist/);
  assert.throws(() => s.write("maintenance.equipment", [1], { request_ids: [[0, 0, { name: "x" }]] }, ADMIN), /command/i);
  assert.equal(s.create("maintenance.equipment", { name: "x", request_ids: [[6, 0, [3]]] }, ADMIN), 3);
  assert.deepEqual(s.read("maintenance.equipment", [3], ["request_ids"], ADMIN)[0].request_ids, [3]);
});

test("write access: a technician only writes a request's work fields, managers write the rest, nobody writes x_planted", () => {
  const s = createStore(fixture());
  assert.throws(() => s.write("res.users", [3], { x_access: "manager" }, TECH), /not allowed/);
  assert.throws(() => s.write("res.users", [2], { active: false }, { access: "supervisor" }), /not allowed/);
  assert.throws(() => s.write("hr.employee", [2], { private_phone: "x" }, TECH), /not allowed/);
  assert.throws(() => s.create("hr.employee", { name: "x", birthday: "2000-01-01" }, TECH), /not allowed/);
  assert.throws(() => s.write("hr.employee", [2], { private_phone: "x" }, { access: "operator" }), /not allowed/);
  assert.throws(() => s.write("maintenance.request", [1], { user_id: 4 }, TECH), /not allowed/); // assignment is a planner's
  assert.equal(s.write("maintenance.request", [1], { user_id: 4 }, { access: "supervisor" }), true);
  assert.equal(s.write("res.users", [3], { name: "Nomsa D." }, ADMIN), true);
  assert.equal(s.write("hr.employee", [2], { private_phone: "+27 82 000 0009" }, ADMIN), true);
});

test("create_date and write_date: set on create and write from a monotonic store clock", () => {
  const data = fixture(); data.now = "2026-10-14 23:59:59";
  const s = createStore(data);
  const id = s.create("maintenance.request", { name: "MR/2026/0300" }, TECH);
  const [a] = s.read("maintenance.request", [id], ["create_date", "write_date"], ADMIN);
  assert.equal(a.create_date, "2026-10-15 00:00:00"); assert.equal(a.write_date, a.create_date);
  s.write("maintenance.request", [id], { duration: 1 }, TECH);
  const [b] = s.read("maintenance.request", [id], ["create_date", "write_date"], ADMIN);
  assert.equal(b.create_date, a.create_date); assert.ok(b.write_date > a.write_date);
  assert.equal(s.read("maintenance.request", [1], ["write_date"], ADMIN)[0].write_date, false); // the fixture has none
});

test("archived records: hidden from search unless active_test is false or the domain names active; read still works", () => {
  const s = createStore(fixture());
  const logins = (d, o) => s.searchRead("res.users", d, { fields: ["login"], ...o }, ADMIN).map((u) => u.login);
  assert.deepEqual(logins([]), ["admin", "p-028", "p-008"]);
  assert.equal(s.searchCount("res.users", [], ADMIN), 3);
  assert.deepEqual(logins([], { context: { active_test: false } }), ["admin", "p-028", "p-008", "p-046"]);
  assert.equal(s.searchCount("res.users", [], ADMIN, { active_test: false }), 4);
  assert.deepEqual(logins([["active", "=", false]]), ["p-046"]);
  assert.deepEqual(s.read("res.users", [5], ["login"], ADMIN), [{ id: 5, login: "p-046" }]);
  assert.equal(s.searchCount("maintenance.request", [], ADMIN), 3); // no active field: nothing hidden
});

const stockFixture = () => ({
  db: "riverbend", now: "2026-10-14 23:59:59",
  models: {
    "product.product": { rel: {}, records: [{ id: 1, name: "Wear ring", default_code: "STK-4112" }] },
    "stock.location": { rel: {}, records: [{ id: 1, name: "A-03-1", usage: "internal" }, { id: 2, name: "Maintenance", usage: "production" }, { id: 3, name: "Vendors", usage: "supplier" }, { id: 4, name: "A-03-2", usage: "internal" }] },
    "stock.quant": { rel: { product_id: ["many2one", "product.product"], location_id: ["many2one", "stock.location"] }, records: [{ id: 1, product_id: 1, location_id: 1, quantity: 4, reserved_quantity: 0 }] },
    "stock.move": { rel: { product_id: ["many2one", "product.product"], location_id: ["many2one", "stock.location"], location_dest_id: ["many2one", "stock.location"] },
      types: { state: "char", product_uom_qty: "float", quantity: "float", reference: "char" }, records: [] }
  }
});
test("stock moves keep the quants: an assigned move reserves, a done move moves the quantity", () => {
  const s = createStore(stockFixture());
  const quant = (loc) => s.searchRead("stock.quant", [["location_id", "=", loc]], { fields: ["quantity", "reserved_quantity"] }, ADMIN)[0];
  const id = s.create("stock.move", { product_id: 1, product_uom_qty: 2, quantity: 0, location_id: 1, location_dest_id: 2, state: "assigned", reference: "WWOS/RSV-1" }, TECH);
  assert.deepEqual([quant(1).quantity, quant(1).reserved_quantity], [4, 2]);
  s.write("stock.move", [id], { state: "done", quantity: 2 }, ADMIN);
  assert.deepEqual([quant(1).quantity, quant(1).reserved_quantity], [2, 0]);
  s.create("stock.move", { product_id: 1, product_uom_qty: 3, quantity: 3, location_id: 3, location_dest_id: 4, state: "done" }, ADMIN);
  assert.deepEqual([quant(4).quantity, quant(4).reserved_quantity], [3, 0]); // a new quant for a new bin
  // a done move is never cancelled (Odoo: make a return); cancelling an assigned one releases its reservation
  assert.throws(() => s.write("stock.move", [id], { state: "cancel" }, ADMIN), (e) => e.odooName === "odoo.exceptions.UserError");
  assert.equal(quant(1).quantity, 2);
  const rsv = s.create("stock.move", { product_id: 1, product_uom_qty: 1, quantity: 0, location_id: 1, location_dest_id: 2, state: "assigned" }, ADMIN);
  assert.equal(quant(1).reserved_quantity, 1);
  s.write("stock.move", [rsv], { state: "cancel" }, ADMIN);
  assert.equal(quant(1).reserved_quantity, 0);
  // the quants a move creates or changes carry their dates (ruling 22)
  const dates = (loc) => s.searchRead("stock.quant", [["location_id", "=", loc]], { fields: ["create_date", "write_date"] }, ADMIN)[0];
  assert.match(dates(4).create_date, /^2026-10-15 /);
  assert.ok(dates(1).write_date > dates(4).create_date);
  // a technician issues goods; receiving into a bin is the storeman's
  assert.throws(() => s.create("stock.move", { product_id: 1, product_uom_qty: 9, quantity: 9, location_id: 3, location_dest_id: 1, state: "done" }, TECH), /not allowed/);
  assert.throws(() => s.write("stock.quant", [1], { quantity: 999 }, TECH), /not allowed/);
});

// A1 review round 3: a list create is all or nothing, as Odoo rolls the whole call back
test("a list create with one invalid record saves nothing and moves no stock", () => {
  const s = createStore(stockFixture());
  const good = { product_id: 1, product_uom_qty: 1, quantity: 1, location_id: 1, location_dest_id: 2, state: "done" };
  assert.throws(() => s.create("stock.move", [good, { ...good, product_uom_qty: -1 }], TECH), (e) => e.odooName === "odoo.exceptions.ValidationError");
  assert.equal(s.searchCount("stock.move", [], ADMIN), 0);
  assert.equal(s.searchRead("stock.quant", [["location_id", "=", 1]], { fields: ["quantity"] }, ADMIN)[0].quantity, 4);
});

test("server: a technician key cannot escalate, deactivate admin, write private fields, SOPs, quants or x_planted", async () => {
  const { generateOdoo } = await import("../emulators/odoo/generate.mjs");
  const srv = createOdooServer(generateOdoo());
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  try {
    const url = `http://127.0.0.1:${srv.address().port}`;
    const uid = (await rpc(url, "common", "authenticate", ["riverbend", "p-028", apiKey("p-028"), {}])).result;
    const as = (login, id) => (model, method, args, kwargs = {}) => rpc(url, "object", "execute_kw", ["riverbend", id, apiKey(login), model, method, args, kwargs]);
    const tech = as("p-028", uid), admin = as("admin", 2);
    const refused = async (p, what) => { const r = await p; assert.equal(r.error?.data?.name, "odoo.exceptions.AccessError", `${what}: ${JSON.stringify(r).slice(0, 200)}`); };
    await refused(tech("res.users", "write", [[uid], { x_access: "manager" }]), "escalate");
    await refused(tech("x_hse.event", "search_count", [[]]), "still a technician");
    await refused(tech("res.users", "write", [[2], { active: false }]), "deactivate admin");
    assert.equal((await rpc(url, "common", "authenticate", ["riverbend", "admin", apiKey("admin"), {}])).result, 2);
    const emp = (await admin("hr.employee", "search_read", [[["x_wwos_person", "=", "P-001"]]], { fields: ["id"] })).result[0].id;
    await refused(tech("hr.employee", "write", [[emp], { private_phone: "x" }]), "private write");
    await refused(tech("hr.employee", "create", [{ name: "x", birthday: "2000-01-01" }]), "employee create");
    const sop = (await admin("documents.document", "search_read", [[["x_kind", "=", "SOP"], ["x_revision", "=", "D"]]], { fields: ["id"] })).result[0].id;
    await refused(tech("documents.document", "write", [[sop], { x_body: "tampered" }]), "SOP body");
    await refused(tech("stock.quant", "write", [[1], { quantity: 999 }]), "quant");
    const wo = (await admin("maintenance.request", "search_read", [[["name", "=", "WO-26042"]]], { fields: ["id"] })).result[0].id;
    const planted = await tech("maintenance.request", "write", [[wo], { x_planted: false }]);
    assert.match(planted.error.data.message, /cannot be written/);
    assert.match((await admin("maintenance.request", "write", [[wo], { x_planted: false }])).error.data.message, /cannot be written/);
    assert.equal((await tech("maintenance.request", "write", [[wo], { x_tech_notes: "flush line rodded" }])).result, true);
    // archived records follow context.active_test
    const johan = { fields: ["name"] };
    assert.equal((await admin("hr.employee", "search_read", [[["name", "=", "Johan Coetzee"]]], johan)).result.length, 0);
    assert.equal((await admin("hr.employee", "search_read", [[["name", "=", "Johan Coetzee"]]], { ...johan, context: { active_test: false } })).result.length, 1);
    assert.equal((await admin("hr.employee", "search_count", [[]], { context: { active_test: false } })).result, 46);
  } finally { await new Promise((ok) => srv.close(ok)); }
});

test("server: service and method lookups are own properties", () => withServer(async (url) => {
  for (const [service, method] of [["__proto__", "constructor"], ["common", "constructor"], ["common", "hasOwnProperty"], ["object", "toString"]]) {
    const r = await rpc(url, service, method, []);
    assert.match(r.error.data.message, /No such service method/, `${service}.${method}`);
  }
}));

// ---- review round 2 ----
test("server: a goods issue takes positive quantities and both locations; a done move is never cancelled", async () => {
  const { generateOdoo } = await import("../emulators/odoo/generate.mjs");
  const srv = createOdooServer(generateOdoo());
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  try {
    const url = `http://127.0.0.1:${srv.address().port}`;
    const as = async (login) => {
      const uid = (await rpc(url, "common", "authenticate", ["riverbend", login, apiKey(login), {}])).result;
      return (model, method, args, kwargs = {}) => rpc(url, "object", "execute_kw", ["riverbend", uid, apiKey(login), model, method, args, kwargs]);
    };
    const tech = await as("p-031"), sup = await as("p-008");
    const one = async (model, domain) => (await sup(model, "search_read", [domain], { fields: ["id"], limit: 1 })).result[0].id;
    const sleeve = await one("product.product", [["default_code", "=", "STK-4108"]]), bin = await one("stock.location", [["name", "=", "A-03-2"]]), maint = await one("stock.location", [["name", "=", "Maintenance"]]);
    const quants = async () => (await sup("stock.quant", "search_read", [[["product_id", "=", sleeve]]], { fields: ["location_id", "quantity", "reserved_quantity", "write_date"] })).result;
    const before = await quants();
    const error = async (p) => (await p).error?.data?.name;
    const issue = (o) => tech("stock.move", "create", [{ name: "issue", product_id: sleeve, product_uom_qty: 1, quantity: 1, location_id: bin, location_dest_id: maint, state: "done", ...o }]);
    const INVALID = "odoo.exceptions.ValidationError";
    assert.equal(await error(issue({ product_uom_qty: -20, quantity: -20 })), INVALID, "a negative issue would put stock into the bin");
    assert.equal(await error(issue({ product_uom_qty: -5, quantity: 0, state: "assigned" })), INVALID, "a negative demand would release others' reservations");
    assert.equal(await error(issue({ product_uom_qty: 0, quantity: 0, state: "assigned" })), INVALID);
    assert.equal(await error(issue({ quantity: "abc" })), INVALID);
    assert.equal(await error(issue({ location_dest_id: undefined })), INVALID, "a done move without a destination");
    assert.equal(await error(issue({ location_dest_id: false })), INVALID);
    const done = (await sup("stock.move", "search_read", [[["product_id", "=", sleeve], ["state", "=", "done"], ["location_id", "=", bin]]], { fields: ["id"], limit: 1 })).result[0].id;
    assert.equal(await error(sup("stock.move", "write", [[done], { state: "cancel" }])), "odoo.exceptions.UserError");
    assert.equal(await error(sup("stock.move", "write", [[done], { quantity: -1 }])), INVALID);
    assert.equal(await error(sup("stock.move", "write", [[done], { product_uom_qty: -1 }])), INVALID);
    assert.deepEqual(await quants(), before);
  } finally { await new Promise((ok) => srv.close(ok)); }
});

test("domains, round 2: x2many != False, backslash escapes in like, display_name in domains and order, many2one and x2many by name", () => {
  const s = createStore(fixture());
  const q = (d, o = {}) => names(s.searchRead("maintenance.request", d, o, ADMIN));
  const eqs = (d) => names(s.searchRead("maintenance.equipment", d, {}, ADMIN));
  s.write("maintenance.equipment", [2], { request_ids: [[5]] }, ADMIN);
  assert.deepEqual(eqs([["request_ids", "!=", false]]), ["High-lift pump B"]);
  assert.deepEqual(eqs([["request_ids", "=", false]]), ["High-lift pump C"]);
  assert.deepEqual(eqs([["request_ids", "ilike", "26043"]]), ["High-lift pump B"]); // by the requests' names
  assert.deepEqual(eqs([["request_ids", "not ilike", "26043"]]), ["High-lift pump C"]);
  assert.deepEqual(q([["equipment_id", "=", "High-lift pump C"]]), ["MR/2026/0007"]);
  assert.deepEqual(q([["equipment_id", "!=", "High-lift pump C"]]), ["WO-26042", "WO-26043"]);
  assert.deepEqual(q([["user_id", "in", ["Nomsa Dlamini"]]]), ["WO-26042", "WO-26043"]);
  assert.deepEqual(q([["display_name", "ilike", "wo-"]]), ["WO-26042", "WO-26043"]);
  assert.deepEqual(q([], { order: "display_name desc" }), ["WO-26043", "WO-26042", "MR/2026/0007"]);
  for (const name of ["100% pure", "100X pure", "a\\b", "a_b", "axb"]) s.create("maintenance.request", { name }, ADMIN);
  assert.deepEqual(q([["name", "like", "100\\%"]]), ["100% pure"]); // \ escapes, as in Postgres
  assert.deepEqual(q([["name", "=like", "a\\_b"]]), ["a_b"]);
  assert.deepEqual(q([["name", "=like", "a\\\\b"]]), ["a\\b"]);
  assert.deepEqual(q([["name", "=like", "a_b"]]), ["a\\b", "a_b", "axb"]);
});

test("create and write check value types and required fields, as Odoo does", () => {
  const data = fixture();
  data.models["maintenance.request"].types.maintenance_type = ["preventive", "corrective"];
  const s = createStore(data);
  const invalid = (e) => e.odooName === "odoo.exceptions.ValidationError";
  for (const vals of [{ duration: "lots" }, { name: 5 }, { schedule_date: { a: 1 } }, { schedule_date: "next week" }, { equipment_id: "1" }, { maintenance_type: "breakdown" }, { name: false }, { name: "" }])
    assert.throws(() => s.write("maintenance.request", [1], vals, ADMIN), invalid, JSON.stringify(vals));
  assert.throws(() => s.create("maintenance.request", { duration: 1 }, ADMIN), invalid, "a request needs a name");
  assert.throws(() => s.write("res.users", [3], { active: "yes" }, ADMIN), invalid);
  assert.equal(s.write("maintenance.request", [1], { duration: 7, schedule_date: "2026-03-03", maintenance_type: "preventive", x_as_found: false, user_id: false }, ADMIN), true);
  assert.deepEqual(s.fieldsGet("maintenance.request", ADMIN).maintenance_type, { type: "selection", string: "Maintenance type", selection: [["preventive", "Preventive"], ["corrective", "Corrective"]] });
});

// A1 review round 4 (minors): wildcard-heavy like can't stall the server; an explicit null kwargs is an empty one
test("like with many % wildcards matches in linear time, with the same answers", () => {
  const s = createStore(fixture());
  s.write("maintenance.equipment", [1], { name: "a".repeat(120) }, ADMIN);
  const t = Date.now();
  assert.deepEqual(s.searchRead("maintenance.equipment", [["name", "like", "%a%a%a%a%a%Q"]], { fields: ["name"] }, ADMIN), []);
  assert.ok(Date.now() - t < 500, `took ${Date.now() - t} ms`);
  assert.equal(s.searchCount("maintenance.equipment", [["name", "=like", "a%a_a"]], ADMIN), 1);
  assert.equal(s.searchCount("maintenance.equipment", [["name", "=like", "a%b"]], ADMIN), 0);
  assert.equal(s.searchCount("maintenance.equipment", [["name", "ilike", "HIGH-LIFT%C"]], ADMIN), 1);
});

test("server: kwargs null is read as no kwargs", () => withServer(async (url) => {
  const r = await rpc(url, "object", "execute_kw", ["riverbend", 2, apiKey("admin"), "maintenance.request", "search_count", [[]], null]);
  assert.equal(r.result, 3);
}));
