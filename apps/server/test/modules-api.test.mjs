// The console's module list, and module routes under /api/m/<id> (platform design §6.2, §6.10).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../../../src/system.mjs";
import { createServer } from "../server.mjs";
import { loadModules, ROUTES } from "@novatek/core";

const sys = createSystem({ seed: 7 });
const servers = [];
const boot = async () => { const srv = createServer(sys); servers.push(srv); await new Promise((r) => srv.listen(0, "127.0.0.1", r)); return `http://127.0.0.1:${srv.address().port}`; };
const get = (url) => fetch(url, { headers: { "x-acting-user": "P-001" } });
after(() => { for (const s of servers) s.close(); });

test("GET /api/modules lists no module before one loads", async () => {
  const r = await get(`${await boot()}/api/modules`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), []);
});

test("a module's route mounts under /api/m/<id>, and answers 404 once it is gone", async () => {
  const echo = { id: "echo", version: "1.0.0", core: "^0.1.0", name: "Echo", painPoint: "a test", requires: [], needs: [],
    routes: [{ method: "GET", path: "/things/:id", handler: (req) => ({ id: req.params[0], viewer: req.viewer.id }) }] };
  assert.deepEqual(loadModules([echo], { pack: { provides: [] } }), { loaded: ["echo"], failed: [] });
  const base = await boot();
  assert.deepEqual(await (await get(`${base}/api/modules`)).json(), [{ id: "echo", name: "Echo", painPoint: "a test", version: "1.0.0", status: "loaded", reason: null }]);
  assert.deepEqual(await (await get(`${base}/api/m/echo/things/a%20b`)).json(), { id: "a b", viewer: "P-001" });
  ROUTES.splice(ROUTES.findIndex((x) => x.module === "echo"), 1);
  const gone = await get(`${base}/api/m/echo/things/a`);
  assert.equal(gone.status, 404);
  assert.deepEqual(await gone.json(), { error: "the echo module is not loaded" });
});

test("a schedule that throws or rejects is logged, and the server keeps serving through start and a plant day", async () => {
  const noisy = { id: "noisy", version: "1.0.0", core: "^0.1.0", name: "Noisy", painPoint: "a test", requires: [], needs: [], schedules: [
    { id: "throws", every: "plant-day", atStart: true, run: () => { throw new Error("boom"); } },
    { id: "rejects", every: "plant-day", atStart: true, run: async () => { throw new Error("nope"); } }] };
  assert.deepEqual(loadModules([noisy], { pack: { provides: [] } }).loaded, ["noisy"]);
  const logged = [], error = console.error;
  console.error = (...a) => logged.push(a.join(" "));
  try {
    const srv = createServer(sys); servers.push(srv);
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    assert.equal((await get(`${base}/api/modules`)).status, 200);
    srv.tick(24 * 60); // crosses a plant day
    await new Promise((r) => setImmediate(r));
    assert.equal((await get(`${base}/api/modules`)).status, 200);
    const mine = logged.filter((l) => l.startsWith("[modules] noisy"));
    assert.deepEqual(mine, ["[modules] noisy schedule throws: boom", "[modules] noisy schedule rejects: nope", "[modules] noisy schedule throws: boom", "[modules] noisy schedule rejects: nope"]);
  } finally { console.error = error; }
});
