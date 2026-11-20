// Odoo's external JSON-RPC API (plan phase A2, ruling 1): common.authenticate once, then object.execute_kw.
// An Odoo error is thrown as an OdooError with Odoo's exception name; the key is never in a message.
export class OdooError extends Error {
  constructor(message, odooName = null) { super(message); this.name = "OdooError"; this.odooName = odooName; }
}

export function connectOdoo({ url, db, login, key, timeoutMs = 10000, fetch: f = fetch }) {
  const endpoint = `${String(url).replace(/\/+$/, "")}/jsonrpc`;
  const hide = (s) => (key ? String(s).split(key).join("[key]") : String(s));
  let seq = 0, uid = null; // uid: the authenticate promise, shared by concurrent calls
  const rpc = async (service, method, args) => {
    let res;
    try {
      res = await f(endpoint, { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({ jsonrpc: "2.0", method: "call", params: { service, method, args }, id: ++seq }) });
    } catch (e) {
      throw new OdooError(e?.name === "TimeoutError" ? `Odoo ${service}.${method}: timed out after ${timeoutMs} ms` : `Odoo ${service}.${method}: ${hide(e?.cause?.code || e?.message)}`);
    }
    if (res.status !== 200) throw new OdooError(`Odoo ${service}.${method}: HTTP ${res.status}`);
    const body = await res.json().catch(() => { throw new OdooError(`Odoo ${service}.${method}: reply is not JSON`); });
    if (body.error) throw new OdooError(`Odoo: ${hide(body.error.data?.message || body.error.message)}`, body.error.data?.name || null);
    return body.result;
  };
  // a failed authenticate is not cached, so the next call tries again
  const auth = () => (uid ??= rpc("common", "authenticate", [db, login, key, {}]).then((id) => {
    if (!id) throw new OdooError(`Odoo: authentication failed for login "${login}" on db "${db}"`, "AccessDenied");
    return id;
  }).catch((e) => { uid = null; throw e; }));
  const call = async (model, method, args = [], kwargs = {}) => rpc("object", "execute_kw", [db, await auth(), key, model, method, args, kwargs]);
  // every page names its fields (a default read would fetch, say, an employee's private fields) and is ordered by id
  // context: Odoo's, e.g. { active_test: false } to include archived records
  async function searchRead(model, domain = [], fields = [], { pageSize = 200, context } = {}) {
    const out = [];
    for (let offset = 0; ; offset += pageSize) {
      const page = await call(model, "search_read", [domain], { fields, offset, limit: pageSize, order: "id", ...(context ? { context } : {}) });
      out.push(...page);
      if (page.length < pageSize) return out;
    }
  }
  return { call, searchRead };
}
