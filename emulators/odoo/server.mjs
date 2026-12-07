// The Riverbend Odoo emulator: Odoo's external JSON-RPC API over the in-memory store (plan phase A1, ruling 4).
//   node emulators/odoo/server.mjs [port]   serve on 127.0.0.1:<port> (default 8069), database "riverbend"
//   node emulators/odoo/server.mjs --keys   print every login and its API key
// API key per user = first 32 hex chars of sha256("<ODOO_EMU_SECRET or riverbend-emulator>:<login>"). Keys and request
// bodies are never logged.
import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createStore, OdooError } from "./store.mjs";

export const apiKey = (login, secret = process.env.ODOO_EMU_SECRET || "riverbend-emulator") =>
  createHash("sha256").update(`${secret}:${login}`).digest("hex").slice(0, 32);
const sameKey = (given, login) => {
  const a = Buffer.from(String(given ?? "")), b = Buffer.from(apiKey(login));
  return a.length === b.length && timingSafeEqual(a, b);
};
const MAX_BODY = 1 << 20;
const VERSION = { server_version: "17.0", server_version_info: [17, 0, 0, "final", 0, ""], server_serie: "17.0", protocol_version: 1 };

export function createOdooServer(data) {
  const store = createStore(data);
  const user = (pred) => data.models["res.users"].records.find((u) => u.active !== false && pred(u));
  const checkDb = (db) => { if (db !== data.db) throw new OdooError("psycopg2.OperationalError", `FATAL: database "${db}" does not exist`); };
  const pick = (args, i, kwargs, k, dflt) => args[i] ?? kwargs[k] ?? dflt;

  const executeKw = (db, uid, key, model, method, args = [], kw) => {
    const kwargs = kw ?? {}; // Odoo reads an explicit null kwargs as none
    checkDb(db);
    const u = user((x) => x.id === uid);
    if (!u || !sameKey(key, u.login)) throw new OdooError("AccessDenied", "Access Denied");
    const as = { access: u.x_access }, context = kwargs.context || {};
    switch (method) {
      case "search_read": return store.searchRead(model, pick(args, 0, kwargs, "domain", []), { fields: pick(args, 1, kwargs, "fields"), offset: pick(args, 2, kwargs, "offset", 0), limit: pick(args, 3, kwargs, "limit"), order: pick(args, 4, kwargs, "order"), context }, as);
      case "read": return store.read(model, pick(args, 0, kwargs, "ids", []), pick(args, 1, kwargs, "fields"), as);
      case "search_count": return store.searchCount(model, pick(args, 0, kwargs, "domain", []), as, context);
      case "fields_get": return store.fieldsGet(model, as, pick(args, 1, kwargs, "attributes"));
      case "create": return store.create(model, pick(args, 0, kwargs, "vals_list"), as);
      case "write": return store.write(model, pick(args, 0, kwargs, "ids", []), pick(args, 1, kwargs, "vals"), as);
      default: throw new OdooError("builtins.AttributeError", `The method '${method}' does not exist on the model '${model}' in this emulator (search_read, read, search_count, fields_get, create, write)`);
    }
  };
  const services = {
    common: {
      version: () => VERSION,
      authenticate: (db, login, key) => { checkDb(db); const u = user((x) => x.login === login); return u && sameKey(key, login) ? u.id : false; }
    },
    object: { execute_kw: executeKw }
  };
  const call = ({ service, method, args = [] } = {}) => {
    const fn = Object.hasOwn(services, service) && Object.hasOwn(services[service], method) ? services[service][method] : null;
    if (!fn) throw new OdooError("builtins.Exception", `No such service method: ${service}.${method}`);
    return fn(...args);
  };

  return createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/jsonrpc") { res.writeHead(404, { "content-type": "text/plain" }); return res.end("Not Found"); }
    let body = "", size = 0;
    req.on("data", (c) => { size += c.length; if (size > MAX_BODY) req.destroy(); else body += c; });
    req.on("end", () => {
      let id = null, out;
      try {
        const msg = JSON.parse(body);
        id = msg.id ?? null;
        out = { jsonrpc: "2.0", id, result: call(msg.params) };
      } catch (e) {
        const name = e instanceof OdooError ? e.odooName : e instanceof SyntaxError ? "werkzeug.exceptions.BadRequest" : "builtins.Exception";
        out = { jsonrpc: "2.0", id, error: { code: 200, message: "Odoo Server Error", data: { name, message: e.message, arguments: [e.message], context: {}, debug: "" } } };
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(out));
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { generateOdoo } = await import("./generate.mjs");
  const t0 = Date.now(), data = generateOdoo();
  if (process.argv.includes("--keys")) {
    for (const u of data.models["res.users"].records) if (u.active !== false) console.log(`${u.id}\t${u.login}\t${u.x_access}\t${apiKey(u.login)}\t${u.name}`);
  } else {
    const port = Number(process.argv[2] || 8069);
    createOdooServer(data).listen(port, "127.0.0.1", () => console.log(`Odoo emulator: http://127.0.0.1:${port}/jsonrpc, db "${data.db}", data built in ${Date.now() - t0} ms`));
  }
}
