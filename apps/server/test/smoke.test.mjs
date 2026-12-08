// The server app boots from its own folder over a v1 saved state (a Cloud Run restart after the v2 deploy): it starts
// fresh instead of crash-looping, and sets the old file aside as <file>.v1.bak.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";
import { once } from "node:events";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
// a free port, so two runs at once never share a server; the server reads 0 as "use 8830", so it is given a real one
const probe = net.createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const PORT = probe.address().port, BASE = `http://127.0.0.1:${PORT}`;
await once(probe.close(), "close");

test("the server app starts over a v1 saved state, serves the web app and an API path, and keeps the v1 file aside", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "wwos-smoke-")), f = path.join(dir, "state.json");
  writeFileSync(f, JSON.stringify({ v: 1, seed: 7, audit: [] }));
  const env = { ...process.env, WWOS_STATE_FILE: f };
  for (const k of ["WWOS_IAP_AUDIENCE", "WWOS_MCP_ONLY", "WWOS_MCP_ISSUER", "WWOS_ODOO_URL", "PORT"]) delete env[k];
  const child = spawn(process.execPath, ["apps/server/server.mjs", String(PORT)], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; child.stdout.on("data", (d) => { out += d; }); child.stderr.on("data", (d) => { out += d; });
  try {
    let home = null;
    for (const end = Date.now() + 10e3; Date.now() < end && !home; await new Promise((r) => setTimeout(r, 200))) {
      if (child.exitCode !== null) break;
      home = await fetch(`${BASE}/`).catch(() => null);
    }
    assert.ok(home, `server did not answer within 10 s:\n${out}`);
    assert.equal(child.exitCode, null, `another process answered; ours exited:\n${out}`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type"), /text\/html/);
    const r = await fetch(`${BASE}/api/agents/Process%20Watch/adapt`, { headers: { "x-acting-user": "P-001" } });
    assert.equal(r.status, 200);
    assert.ok("settings" in await r.json());
    assert.ok(existsSync(`${f}.v1.bak`), `no ${f}.v1.bak:\n${out}`);
  } finally { child.kill(); }
});
