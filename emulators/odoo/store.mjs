// An in-memory Odoo model store (plan phase A1, rulings 3, 5, 6). data = { db, models: { [model]: { rel, types?, private?,
// minAccess?, records } } }: rel maps a field to [type, relation] for many2one/one2many/many2many, types declares other fields
// by type; any field a record carries is known too, typed from its values.
export const ACCESS = ["technician", "operator", "supervisor", "engineer", "manager"]; // WaterOS's clearance order
const rank = (a) => ACCESS.indexOf(a || "technician");
const SUPER = { access: "manager" };
const PRIVATE_MIN = "supervisor";

export class OdooError extends Error {
  constructor(kind, message) { super(message); this.odooName = kind.includes(".") ? kind : `odoo.exceptions.${kind}`; }
}
const fail = (kind, message) => { throw new OdooError(kind, message); };
const OPS = new Set(["=", "!=", "in", "not in", "like", "ilike", "<", "<=", ">", ">="]);
const label = (f) => f.replace(/^x_/, "").replace(/_ids?$/, "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const empty = (v) => v === undefined || v === null || v === false;

export function createStore(data) {
  const model = (name) => data.models[name] || fail("ValueError", `Object ${name} doesn't exist`);
  const typesCache = new Map();
  // field -> { type, relation? }, fixed after load: create and write only accept fields that already exist
  const types = (name) => {
    if (typesCache.has(name)) return typesCache.get(name);
    const m = model(name), out = { id: { type: "integer" } };
    for (const [f, [type, relation]] of Object.entries(m.rel || {})) out[f] = { type, relation };
    for (const [f, type] of Object.entries(m.types || {})) out[f] = { type };
    for (const r of m.records) for (const [f, v] of Object.entries(r)) {
      if (out[f]?.relation || m.types?.[f] || empty(v)) { out[f] ??= null; continue; }
      const prev = out[f]?.type;
      const t = (typeof v === "boolean" ? "boolean" : typeof v === "number" ? (Number.isInteger(v) && prev !== "float" ? "integer" : "float")
        : typeof v === "object" ? "json" : /^\d{4}-\d\d-\d\d$/.test(v) ? "date" : /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v) ? "datetime"
        : v.length > 120 || v.includes("\n") || prev === "text" ? "text" : "char");
      out[f] = { type: t };
    }
    for (const f of Object.keys(out)) out[f] ??= { type: "char" }; // only ever empty
    typesCache.set(name, out);
    return out;
  };
  const canModel = (name, user) => {
    const m = model(name);
    if (rank(user.access) < rank(m.minAccess)) fail("AccessError", `You are not allowed to access '${name}' records.`);
    return m;
  };
  const canSee = (rec, user) => rank(user.access) >= rank(rec.x_min_access);
  const hidden = (name, user) => new Set(rank(user.access) < rank(PRIVATE_MIN) ? model(name).private || [] : []);
  const field = (name, f, user) => {
    if (f.includes(".")) fail("ValueError", `Dotted field paths are not supported: ${f}`);
    const t = types(name)[f] || fail("ValueError", `Invalid field '${f}' on model '${name}'`);
    if (hidden(name, user).has(f)) fail("AccessError", `You are not allowed to access the field '${f}' of '${name}' records.`);
    return t;
  };
  const displayName = (name, id) => {
    const r = model(name).records.find((x) => x.id === id);
    return r ? r.display_name || r.name || `${name},${id}` : `${name},${id}`;
  };

  const leaf = (name, [f, op, v], user) => {
    if (!OPS.has(op)) fail("ValueError", `Invalid operator ${JSON.stringify(op)} in domain`);
    const t = field(name, f, user);
    const get = (r) => (f === "id" ? r.id : r[f]);
    const list = (x) => (Array.isArray(x) ? x : [x]);
    if (t.type === "one2many" || t.type === "many2many") {
      const has = (r) => list(v).some((x) => (get(r) || []).includes(x));
      if (op === "=" && empty(v)) return (r) => !(get(r) || []).length;
      if (op === "=" || op === "in") return has;
      if (op === "!=" || op === "not in") return (r) => !has(r);
      fail("ValueError", `Operator ${op} is not supported on ${f}`);
    }
    if (t.type === "many2one" && (op === "like" || op === "ilike")) {
      const needle = op === "ilike" ? String(v).toLowerCase() : String(v);
      return (r) => !empty(get(r)) && (op === "ilike" ? displayName(t.relation, get(r)).toLowerCase() : displayName(t.relation, get(r))).includes(needle);
    }
    const eq = (a, b) => (empty(a) ? empty(b) : a === b);
    switch (op) {
      case "=": return (r) => eq(get(r), v);
      case "!=": return (r) => !eq(get(r), v);
      case "in": return (r) => list(v).some((x) => eq(get(r), x));
      case "not in": return (r) => !list(v).some((x) => eq(get(r), x));
      case "like": return (r) => typeof get(r) === "string" && get(r).includes(String(v));
      case "ilike": return (r) => typeof get(r) === "string" && get(r).toLowerCase().includes(String(v).toLowerCase());
      default: {
        const cmp = { "<": (a) => a < v, "<=": (a) => a <= v, ">": (a) => a > v, ">=": (a) => a >= v }[op];
        return (r) => !empty(get(r)) && cmp(get(r));
      }
    }
  };
  // Polish notation: read right to left with a stack; whatever is left is joined with the implicit &
  const compile = (name, domain, user) => {
    if (!Array.isArray(domain)) fail("ValueError", "Invalid domain: not a list");
    const stack = [];
    const pop = () => stack.pop() || fail("ValueError", "Invalid domain: an operator is missing an operand");
    for (let i = domain.length - 1; i >= 0; i--) {
      const t = domain[i];
      if (t === "!") { const a = pop(); stack.push((r) => !a(r)); }
      else if (t === "&" || t === "|") { const a = pop(), b = pop(); stack.push(t === "&" ? (r) => a(r) && b(r) : (r) => a(r) || b(r)); }
      else if (Array.isArray(t) && t.length === 3) stack.push(leaf(name, t, user));
      else fail("ValueError", `Invalid domain term ${JSON.stringify(t)}`);
    }
    return (r) => stack.every((p) => p(r));
  };
  const sorter = (name, order, user) => {
    const keys = String(order || "id").split(",").map((s) => s.trim().split(/\s+/)).map(([f, dir = "asc"]) => {
      field(name, f, user);
      return [f, dir.toLowerCase() === "desc" ? -1 : 1];
    });
    return (a, b) => {
      for (const [f, d] of keys) {
        const x = a[f], y = b[f];
        if (empty(x) && empty(y)) continue;
        if (empty(x) || empty(y)) return (empty(x) ? 1 : -1) * d; // nulls last ascending, as Postgres does
        if (x < y) return -d;
        if (x > y) return d;
      }
      return 0;
    };
  };
  const project = (name, rec, fields) => {
    const t = types(name), out = { id: rec.id };
    for (const f of fields) {
      if (f === "id") continue;
      const v = rec[f], ty = t[f].type;
      out[f] = ty === "many2one" ? (empty(v) ? false : [v, displayName(t[f].relation, v)])
        : ty === "one2many" || ty === "many2many" ? [...(v || [])]
        : empty(v) ? false : typeof v === "object" ? structuredClone(v) : v;
    }
    return out;
  };
  const fieldList = (name, fields, user) => {
    if (fields && fields.length) { for (const f of fields) field(name, f, user); return fields; }
    const hide = hidden(name, user);
    return Object.keys(types(name)).filter((f) => !hide.has(f));
  };
  const check = (name, vals) => {
    if (!vals || typeof vals !== "object" || Array.isArray(vals)) fail("ValueError", "Values must be a dictionary");
    const t = types(name);
    for (const [f, v] of Object.entries(vals)) {
      if (f === "id") fail("ValueError", "Field 'id' cannot be written");
      if (!t[f]) fail("ValueError", `Invalid field '${f}' on model '${name}'`);
      const { type, relation } = t[f];
      const exists = (id) => model(relation).records.some((r) => r.id === id) || fail("ValueError", `Record ${relation}(${id},) does not exist`);
      if (type === "many2one" && !empty(v)) exists(v);
      if ((type === "one2many" || type === "many2many") && !empty(v)) (Array.isArray(v) ? v : fail("ValueError", `${f} takes a list of ids`)).forEach(exists);
    }
  };
  const visibleRecord = (name, id, user) => {
    const r = model(name).records.find((x) => x.id === id) || fail("MissingError", `Record does not exist or has been deleted. (Record: ${name}(${id},))`);
    return canSee(r, user) ? r : fail("AccessError", `You are not allowed to access '${name}' (${name}) records. (Record: ${id})`);
  };

  const searchRecords = (name, domain, user) => {
    const m = canModel(name, user), p = compile(name, domain || [], user);
    return m.records.filter((r) => canSee(r, user) && p(r));
  };
  return {
    searchRead(name, domain = [], { fields, limit, offset = 0, order } = {}, user = SUPER) {
      const fl = fieldList(name, fields, user), rows = searchRecords(name, domain, user).sort(sorter(name, order, user));
      return rows.slice(offset || 0, limit ? (offset || 0) + limit : undefined).map((r) => project(name, r, fl));
    },
    read(name, ids, fields, user = SUPER) {
      canModel(name, user);
      const fl = fieldList(name, fields, user);
      return [].concat(ids).map((id) => project(name, visibleRecord(name, id, user), fl));
    },
    searchCount: (name, domain = [], user = SUPER) => searchRecords(name, domain, user).length,
    fieldsGet(name, user = SUPER, attributes) {
      canModel(name, user);
      const hide = hidden(name, user), out = {};
      for (const [f, t] of Object.entries(types(name))) {
        if (hide.has(f)) continue;
        const full = { type: t.type, string: f === "id" ? "ID" : label(f), ...(t.relation ? { relation: t.relation } : {}) };
        out[f] = attributes && attributes.length ? Object.fromEntries(Object.entries(full).filter(([k]) => attributes.includes(k))) : full;
      }
      return out;
    },
    create(name, vals, user = SUPER) {
      const m = canModel(name, user), many = Array.isArray(vals);
      const ids = [].concat(vals).map((v) => {
        check(name, v);
        const id = m.records.reduce((mx, r) => Math.max(mx, r.id), 0) + 1;
        m.records.push({ ...structuredClone(v), id });
        return id;
      });
      return many ? ids : ids[0];
    },
    write(name, ids, vals, user = SUPER) {
      canModel(name, user);
      check(name, vals);
      const recs = [].concat(ids).map((id) => visibleRecord(name, id, user));
      for (const r of recs) Object.assign(r, structuredClone(vals));
      return true;
    }
  };
}
