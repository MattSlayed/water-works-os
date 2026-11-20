// The Odoo JSON-RPC client (plan phase A2, ruling 1), against the Riverbend emulator on port 0.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createOdooServer, apiKey } from "../emulators/odoo/server.mjs";
import { generateOdoo } from "../emulators/odoo/generate.mjs";
import { connectOdoo } from "../src/connectors/odoo.mjs";

let srv, url;
before(async () => {
  srv = createOdooServer(generateOdoo());
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

test("authenticates once, calls execute_kw and pages search_read by id", async () => {
  const odoo = connectOdoo({ url, db: "riverbend", login: "admin", key: apiKey("admin") });
  assert.equal(await odoo.call("maintenance.request", "search_count", [[]]), 322);
  const all = await odoo.searchRead("maintenance.request", [], ["name"], { pageSize: 100 });
  assert.equal(all.length, 322);
  assert.deepEqual(all.map((r) => r.id), [...all.map((r) => r.id)].sort((a, b) => a - b));
  const [wo] = await odoo.searchRead("maintenance.request", [["name", "=", "WO-26042"]], ["x_failure_code"]);
  assert.equal(wo.x_failure_code, "SEAL-LEAK");
});

test("an Odoo error is thrown as OdooError with Odoo's exception name", async () => {
  const odoo = connectOdoo({ url, db: "riverbend", login: "admin", key: apiKey("admin") });
  const e = await odoo.call("no.such.model", "search_read", [[]]).catch((x) => x);
  assert.equal(e.name, "OdooError");
  assert.equal(e.odooName, "odoo.exceptions.ValueError");
  assert.match(e.message, /no\.such\.model/);
  // a technician key is refused HSE events by the emulator's record rules
  const tech = connectOdoo({ url, db: "riverbend", login: "p-028", key: apiKey("p-028") });
  assert.equal((await tech.call("x_hse.event", "search_read", [[]]).catch((x) => x)).odooName, "odoo.exceptions.AccessError");
});

test("a bad key or a wrong db is refused, and the key is in no message", async () => {
  const key = apiKey("p-008"); // a real key, for the wrong login
  const e = await connectOdoo({ url, db: "riverbend", login: "admin", key }).call("res.partner", "search_count", [[]]).catch((x) => x);
  assert.equal(e.name, "OdooError");
  assert.match(e.message, /authentication failed/i);
  assert.ok(!e.message.includes(key) && !String(e.stack).includes(key));
  const db = await connectOdoo({ url, db: "other", login: "admin", key: apiKey("admin") }).call("res.partner", "search_count", [[]]).catch((x) => x);
  assert.match(db.message, /database "other" does not exist/);
  assert.ok(!db.message.includes(apiKey("admin")));
});

test("a hung server times out; an unreachable one says so without the key", async () => {
  const hung = createServer(() => {});
  await new Promise((ok) => hung.listen(0, "127.0.0.1", ok));
  const key = "0123456789abcdef0123456789abcdef";
  const t0 = Date.now();
  const e = await connectOdoo({ url: `http://127.0.0.1:${hung.address().port}`, db: "riverbend", login: "admin", key, timeoutMs: 200 }).call("res.partner", "search_count", [[]]).catch((x) => x);
  hung.closeAllConnections(); hung.close();
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(e.name, "OdooError");
  assert.match(e.message, /timed out/);
  const down = await connectOdoo({ url: "http://127.0.0.1:9", db: "riverbend", login: "admin", key, timeoutMs: 2000 }).call("res.partner", "search_count", [[]]).catch((x) => x);
  assert.equal(down.name, "OdooError");
  assert.ok(!down.message.includes(key));
});
