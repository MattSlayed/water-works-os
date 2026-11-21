// The MCP client the Track B assistants use: legacy JSON-RPC over POST /mcp, one message per POST, no session needed.
// With --token-file it is an outside assistant (Authorization: Bearer, no x-acting-user); else local header mode
// (x-acting-user, no Origin). Prints the result text; appends one line per call to --log. file <path> reads a file of the
// local context pack (--pack dir) without the server, logged so the grader can credit a local pack read.
// node scripts/live/mcp.mjs --port P (--token-file f | --as P-0xx) [--pack dir] [--log file] list | call <tool> '<json-args>' | resources | resource <path> | file <path>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const URI = "wateros://context/";
let seq = 0;
// token: an OAuth access token; then no x-acting-user is sent
export async function rpc(port, as, method, params, token = null) {
  const r = await fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : { "x-acting-user": as }) }, body: JSON.stringify({ jsonrpc: "2.0", id: ++seq, method, params }) });
  const text = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${text.slice(0, 300)}`);
  const j = JSON.parse(text);
  if (j.error) throw new Error(`${j.error.code}: ${j.error.message}`);
  return j.result;
}

// argv: the words after the script name. Returns { ok, out } and never exits, so a test can drive it in-process.
export async function mcp(argv) {
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
  const port = opt("--port"), as = opt("--as") ?? null, log = opt("--log"), tokenFile = opt("--token-file"), pack = opt("--pack"), [cmd, a, b] = argv;
  const token = tokenFile ? fs.readFileSync(tokenFile, "utf8").trim() : null;
  if (!port || !(as || token) || !["list", "call", "resources", "resource", "file"].includes(cmd) || (cmd === "file" && !pack)) return { ok: false, out: "usage: mcp.mjs --port P (--token-file f | --as P-0xx) [--pack dir] [--log file] list | call <tool> '<json-args>' | resources | resource <path> | file <path> (file needs --pack)" };
  let out, ok = true, args = null;
  try {
    if (cmd === "list") out = JSON.stringify((await rpc(port, as, "tools/list", undefined, token)).tools.map((t) => ({ name: t.name, description: t.description, input: t.inputSchema })), null, 2);
    else if (cmd === "resources") out = JSON.stringify((await rpc(port, as, "resources/list", undefined, token)).resources, null, 2);
    else if (cmd === "file") {
      const root = path.resolve(pack), p = path.resolve(root, String(a));
      if (!p.startsWith(root + path.sep)) throw new Error("not a file of the pack");
      out = fs.readFileSync(p, "utf8");
    }
    else if (cmd === "resource") out = (await rpc(port, as, "resources/read", { uri: a.startsWith("wateros://") ? a : URI + a }, token)).contents.map((c) => c.text ?? "").join("\n");
    else {
      args = b ? JSON.parse(b) : {};
      const r = await rpc(port, as, "tools/call", { name: a, arguments: args }, token);
      ok = !r.isError;
      out = r.content.map((c) => c.text ?? "").join("\n");
    }
  } catch (e) { ok = false; out = `error: ${e.message}`; }
  if (log) {
    fs.mkdirSync(path.dirname(path.resolve(log)), { recursive: true });
    fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), as, ...(token && { outside: true }), method: cmd, ...(cmd === "call" ? { tool: a } : ["resource", "file"].includes(cmd) ? { path: a } : {}), args, ok }) + "\n");
  }
  return { ok, out };
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const { ok, out } = await mcp(process.argv.slice(2));
  console.log(out);
  process.exitCode = ok ? 0 : 1;
}
