// End to end on the lab fake: the server's own startOpcua, the real Riverbend map, /api/console and /api/audit over HTTP.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createSystem } from "../src/system.mjs";
import { createServer, startOpcua } from "@novatek/server/server.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const MAP_FILE = new URL("../packages/packs/water/data/riverbend/opcua-map.csv", import.meta.url);
const MAP_ROWS = fs.readFileSync(MAP_FILE, "utf8").trim().split(/\r?\n/).length - 1;
const closers = [];
after(() => Promise.all(closers.map((c) => c())));

test("lab fake: two polls, status in words, audited, then stale when the link stops", async () => {
  const sys = createSystem({ seed: 7 });
  const env = { WWOS_OPCUA_ENDPOINT: "fake:", WWOS_OPCUA_LAB: "1", WWOS_OPCUA_POLL_MS: "1000", WWOS_OPCUA_MAP_FILE: fileURLToPath(MAP_FILE) };
  const opcua = await startOpcua(sys, env); // the fake awaits its first poll
  closers.push(() => opcua.stop());
  await opcua.gateway.poll(); // the second poll
  const srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  closers.push(() => new Promise((r) => srv.close(r)));
  const get = async (p) => (await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { headers: { "x-acting-user": "P-001" } })).json();

  let o = (await get("/api/console")).opcua;
  assert.deepEqual([o.state, o.lab, o.unencrypted], ["reading", true, true]);
  assert.equal(o.mapped, MAP_ROWS);
  assert.equal(o.stale, 0);
  assert.doesNotMatch(JSON.stringify(o), /fake:\/\/|password|secret/i);

  const a = await get("/api/audit");
  const acts = a.entries.map((e) => e.action);
  assert.ok(acts.includes("opcua_connect") && acts.filter((x) => x === "opcua_read").length >= 2);
  assert.equal(a.verified, true);
  assert.equal(sys.audit.verify(), true);

  // the link stops answering: nothing polls, the plant clock moves past 3 intervals, every mapped sensor reads as stale
  await opcua.stop();
  srv.tick(1);
  o = (await get("/api/console")).opcua;
  assert.equal(o.stale, o.mapped);
});
