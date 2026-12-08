// One WaterOS platform as apps/server/server.mjs runs it, on a loopback port: shared by run.mjs (tracks A-C) and ui.mjs (track D).
import net from "node:net";
import { createSystem } from "../../src/system.mjs";
import { createServer, kgToolsFor } from "@novatek/server/server.mjs";
import { createMcpAuth } from "@novatek/core/mcp-auth.mjs";
import { createDevIdp } from "../dev-idp.mjs";

// As apps/server/server.mjs runs it with no saved state: the server (its first Recommender and Spec Triage runs), the
// start-of-shift runs (startup: true; fresh: neither, see boot), then one plant minute every two seconds once the clock is started. No Odoo, the
// in-memory KG. seed: the ids the seeded system holds before the server's own runs.
export const SYSTEM_USER = { id: "SYSTEM", kind: "person", clearance: "manager", role: "system" };
export const STARTUP = ["Shift Handover", "Process Watch", "Asset Watch", "Permit Guard", "Shift Cover", "Drop Pack", "Project Watch", "Procedure Steward"];
// oauth: the B instance serves /mcp as an OAuth resource server (outside assistants), its tokens signed by an in-process
// dev identity provider, as test/phase-h-mcp.test.mjs runs it. rate: calls a minute per subject and client (60 in production).
export const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
export async function boot(siteAgentClient, { oauth = false, startup = true, fresh = false, onTick = null } = {}) {
  const sys = createSystem({ seed: 7 }), seed = new Set(sys.ont.list(null).map((o) => o.id)), tools = await kgToolsFor(sys, {});
  const listenPort = oauth ? await freePort() : 0, idp = oauth ? createDevIdp({ users: [] }) : null;
  if (idp) await idp.start(0);
  const resource = oauth ? `http://127.0.0.1:${listenPort}/mcp` : null;
  const mcpAuth = oauth ? createMcpAuth({ issuer: idp.issuer, resource, rate: 600 }) : null;
  const srv = createServer(sys, { kgTools: tools, siteAgentClient, mcpAuth });
  // fresh: the seeded plant as createSystem gives it (an eval's fresh system), served live: the server's own start-of-day
  // Recommender and Spec Triage outputs are taken back out, so a case never meets another run's leftovers
  if (fresh) for (const o of sys.ont.list(null)) if (!seed.has(o.id)) sys.ont.remove(o.id);
  if (startup && !fresh) for (const a of STARTUP) sys.runtime.run(a, { actingUser: SYSTEM_USER, trigger: { kind: "startup" } });
  await new Promise((r) => srv.listen(listenPort, "127.0.0.1", r));
  const port = srv.address().port;
  const api = async (method, p, as, body, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { ...(as && { "x-acting-user": as }), ...headers, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
  let clock = null;
  const startClock = () => { clock ??= setInterval(() => { srv.tick(1); onTick?.(); }, 2000); };
  const close = () => { clearInterval(clock); srv.closeAllConnections?.(); srv.close(); idp?.close(); };
  return { sys, seed, tools, srv, port, api, idp, resource, startClock, close };
}
