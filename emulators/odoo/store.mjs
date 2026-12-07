// An in-memory Odoo model store (plan phase A1, rulings 3, 5, 6, 18-21). data = { db, now?, models: { [model]: { rel, types?,
// private?, minAccess?, records } } }: rel maps a field to [type, relation] for many2one/one2many/many2many, types declares
// other fields by type (an array of values: a selection); any field a record carries is known too, typed from its values.
// data.now starts the store clock.
export const ACCESS = ["technician", "operator", "supervisor", "engineer", "manager"]; // WaterOS's clearance order
const rank = (a) => ACCESS.indexOf(a || "technician");
const SUPER = { access: "manager" };
const PRIVATE_MIN = "supervisor";
// Who may create / write each model (ruling 18); every other model is the manager's. Below supervisor only the listed
// fields may be written (null: any).
const TECH_REQUEST = ["name", "x_subject", "description", "equipment_id", "maintenance_type", "priority", "request_date", "x_requested_at", "stage_id", "duration",
  "x_tech_notes", "x_as_found", "x_as_left", "x_failure_code", "x_root_cause", "x_started_at", "x_done_at", "close_date", "x_parts_used"];
const TECH_MOVE = ["name", "reference", "origin", "product_id", "product_uom_qty", "quantity", "location_id", "location_dest_id", "date", "state", "x_request_id", "x_note"];
const WRITE = { "maintenance.request": ["technician", "technician", TECH_REQUEST], "stock.move": ["technician", "supervisor", TECH_MOVE], x_permit: ["supervisor", "supervisor", null] };
const READONLY = new Set(["id", "display_name", "create_date", "write_date", "x_planted"]); // x_planted is the phase F answer key (ruling 19)
const FIXED = new Set(["id", "display_name", "create_date", "write_date"]);
const RESERVED = new Set(["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty"]);
const REQUIRED = { "maintenance.request": ["name"], "stock.move": ["product_id", "location_id", "location_dest_id"] };
// the value each field type takes; Odoo reads a date from a datetime string and a datetime from a date
const DATE = (v) => typeof v === "string" && /^\d{4}-\d\d-\d\d( \d\d:\d\d:\d\d(\.\d+)?)?$/.test(v) && !Number.isNaN(Date.parse(v.slice(0, 10)));
const TYPE_OK = { char: (v) => typeof v === "string", text: (v) => typeof v === "string", integer: Number.isFinite, float: Number.isFinite, boolean: (v) => typeof v === "boolean",
  date: DATE, datetime: DATE, many2one: Number.isInteger, selection: (v, t) => t.selection.includes(v) };

export class OdooError extends Error {
  constructor(kind, message) { super(message); this.odooName = kind.includes(".") ? kind : `odoo.exceptions.${kind}`; }
}
const fail = (kind, message) => { throw new OdooError(kind, message); };
const OPS = new Set(["=", "!=", "in", "not in", "like", "ilike", "not like", "not ilike", "=like", "=ilike", "<", "<=", ">", ">="]);
const label = (f) => f.replace(/^x_/, "").replace(/_ids?$/, "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const empty = (v) => v === undefined || v === null || v === false;
const own = Object.hasOwn;
// Odoo's like: % is any run, _ any one character, \ escapes the next one (Postgres); like/ilike wrap the value in %, =like/=ilike don't
// A linear glob match, not a regex: a regex of many .* backtracks steeply and one search could stall the server (A1 review round 4)
const likeRe = (op, v) => {
  const norm = op.includes("ilike") ? (x) => x.toLowerCase() : (x) => x, segs = [[]], src = String(v);
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\\" && i + 1 < src.length) segs.at(-1).push(norm(src[++i]));
    else if (c === "%") segs.push([]);
    else segs.at(-1).push(c === "_" ? null : norm(c)); // null: any one character
  }
  const at = (t, seg, i) => i + seg.length <= t.length && seg.every((c, k) => c === null || t[i + k] === c);
  const find = (t, seg, from, to) => { for (let i = from; i + seg.length <= to; i++) if (at(t, seg, i)) return i; return -1; };
  // leftmost-first segment placement is exact for globs: an earlier fit never blocks a later segment
  const inOrder = (t, list, from, to) => { let pos = from; for (const seg of list) { const i = find(t, seg, pos, to); if (i < 0) return false; pos = i + seg.length; } return true; };
  return { test(text) {
    const t = norm(String(text));
    if (!op.startsWith("=")) return inOrder(t, segs, 0, t.length); // like/ilike: the value wrapped in %
    if (segs.length === 1) return t.length === segs[0].length && at(t, segs[0], 0);
    const first = segs[0], last = segs.at(-1), end = t.length - last.length;
    return end >= first.length && at(t, first, 0) && at(t, last, end) && inOrder(t, segs.slice(1, -1), first.length, end);
  } };
};
const stamp = (t) => new Date(t).toISOString().slice(0, 19).replace("T", " ");

export function createStore(data) {
  const model = (name) => (typeof name === "string" && own(data.models, name) ? data.models[name] : fail("ValueError", `Object ${name} doesn't exist`));
  let clock = Date.parse(`${(data.now || stamp(Date.now())).replace(" ", "T")}Z`);
  const tick = () => stamp(clock += 1000);
  const typesCache = new Map();
  // field -> { type, relation? }, fixed after load: create and write only accept fields that already exist
  const types = (name) => {
    if (typesCache.has(name)) return typesCache.get(name);
    const m = model(name), out = { id: { type: "integer" }, display_name: { type: "char" }, create_date: { type: "datetime" }, write_date: { type: "datetime" } };
    for (const [f, [type, relation]] of Object.entries(m.rel || {})) out[f] = { type, relation };
    for (const [f, type] of Object.entries(m.types || {})) out[f] = Array.isArray(type) ? { type: "selection", selection: type } : { type };
    for (const r of m.records) for (const [f, v] of Object.entries(r)) {
      if (out[f]?.relation || m.types?.[f] || empty(v) || FIXED.has(f)) { out[f] ??= null; continue; }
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
    if (typeof f === "string" && f.includes(".")) fail("ValueError", `Dotted field paths are not supported: ${f}`);
    const t = types(name);
    if (typeof f !== "string" || RESERVED.has(f) || !own(t, f)) fail("ValueError", `Invalid field '${f}' on model '${name}'`);
    if (hidden(name, user).has(f)) fail("AccessError", `You are not allowed to access the field '${f}' of '${name}' records.`);
    return t[f];
  };
  const nameOf = (name, r) => r.display_name || r.name || `${name},${r.id}`;
  const value = (name, r, f) => (f === "display_name" ? nameOf(name, r) : r[f]);
  const displayName = (name, id) => {
    const r = model(name).records.find((x) => x.id === id);
    return r ? nameOf(name, r) : `${name},${id}`;
  };

  const leaf = (name, [f, op, v], user) => {
    if (!OPS.has(op)) fail("ValueError", `Invalid operator ${JSON.stringify(op)} in domain`);
    if ((f === 1 || f === 0) && op === "=" && v === 1) return f === 1 ? () => true : () => false; // Odoo's TRUE_LEAF / FALSE_LEAF
    const t = field(name, f, user);
    const list = (x) => (Array.isArray(x) ? x : [x]);
    const byName = list(v).length > 0 && list(v).every((x) => typeof x === "string"); // a relation given by name: Odoo's name search
    let get = (r) => value(name, r, f);
    if (t.type === "one2many" || t.type === "many2many") {
      if (op.includes("like")) {
        const re = likeRe(op, v), hit = (r) => (get(r) || []).some((id) => re.test(displayName(t.relation, id)));
        return op.startsWith("not") ? (r) => !hit(r) : hit;
      }
      const has = (r) => list(v).some((x) => (get(r) || []).map((id) => (byName ? displayName(t.relation, id) : id)).includes(x));
      if ((op === "=" || op === "!=") && empty(v)) return op === "=" ? (r) => !(get(r) || []).length : (r) => (get(r) || []).length > 0;
      if (op === "=" || op === "in") return has;
      if (op === "!=" || op === "not in") return (r) => !has(r);
      fail("ValueError", `Operator ${op} is not supported on ${f}`);
    }
    if (t.type === "many2one" && (byName || op.includes("like"))) get = (r) => (empty(r[f]) ? false : displayName(t.relation, r[f]));
    if (op.includes("like")) {
      const re = likeRe(op, v), hit = (r) => typeof get(r) === "string" && re.test(get(r));
      return op.startsWith("not") ? (r) => !hit(r) : hit; // as in Odoo, a negative like also matches empty values
    }
    const eq = (a, b) => (empty(a) ? empty(b) : a === b);
    switch (op) {
      case "=": return (r) => eq(get(r), v);
      case "!=": return (r) => !eq(get(r), v);
      case "in": return (r) => list(v).some((x) => eq(get(r), x));
      case "not in": return (r) => !list(v).some((x) => eq(get(r), x));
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
        const x = value(name, a, f), y = value(name, b, f);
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
      const v = value(name, rec, f), ty = t[f].type;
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
  // Odoo's x2many commands: (6, 0, ids) replace, (4, id) link, (3, id) unlink, (5,) clear; a plain id list replaces
  const x2many = (f, v, current) => {
    if (!Array.isArray(v)) fail("ValueError", `${f} takes a list of ids or commands`);
    let ids = [...(current || [])];
    for (const c of v) {
      if (!Array.isArray(c)) return v;
      const [op, id, list] = c;
      if (op === 6) ids = [...(list || [])];
      else if (op === 4) { if (!ids.includes(id)) ids.push(id); }
      else if (op === 3) ids = ids.filter((x) => x !== id);
      else if (op === 5) ids = [];
      else fail("ValueError", `x2many command ${JSON.stringify(c)} is not supported on ${f} (6, 4, 3 and 5 are)`);
    }
    return ids;
  };
  // validated values for one record: every field goes through the read check, the write rules and the relations
  const resolve = (name, vals, user, creating, rec) => {
    if (!vals || typeof vals !== "object" || Array.isArray(vals)) fail("ValueError", "Values must be a dictionary");
    const [cr, wr, tech] = own(WRITE, name) ? WRITE[name] : ["manager", "manager", null];
    if (rank(user.access) < rank(creating ? cr : wr)) fail("AccessError", `You are not allowed to ${creating ? "create" : "modify"} '${name}' records.`);
    const out = {};
    for (const [f, v] of Object.entries(vals)) {
      if (READONLY.has(f)) fail("ValueError", `Field '${f}' cannot be written`);
      const ft = field(name, f, user), { type, relation } = ft;
      if (tech && rank(user.access) < rank("supervisor") && !tech.includes(f)) fail("AccessError", `You are not allowed to modify the field '${f}' of '${name}' records.`);
      if (!empty(v) && TYPE_OK[type] && !TYPE_OK[type](v, ft)) fail("ValidationError", `Wrong value for ${name}.${f}: ${JSON.stringify(v)}`);
      const exists = (id) => model(relation).records.some((r) => r.id === id) || fail("ValueError", `Record ${relation}(${id},) does not exist`);
      if (type === "many2one" && !empty(v)) exists(v);
      out[f] = type === "one2many" || type === "many2many" ? (empty(v) ? [] : x2many(f, v, rec?.[f])) : structuredClone(v);
      if (Array.isArray(out[f]) && (type === "one2many" || type === "many2many")) out[f].forEach(exists);
    }
    for (const f of REQUIRED[name] || []) if ((creating || own(out, f)) && (empty(out[f]) || out[f] === "")) fail("ValidationError", `The field '${f}' of '${name}' is required.`);
    // a move's demand is positive and its done quantity never negative: a negative one would run stock backwards
    if (name === "stock.move" && ((own(out, "product_uom_qty") && !(out.product_uom_qty > 0)) || (own(out, "quantity") && !(out.quantity >= 0)))) fail("ValidationError", "A stock move's quantities must be positive.");
    return out;
  };
  const visibleRecord = (name, id, user) => {
    const r = model(name).records.find((x) => x.id === id) || fail("MissingError", `Record does not exist or has been deleted. (Record: ${name}(${id},))`);
    return canSee(r, user) ? r : fail("AccessError", `You are not allowed to access '${name}' (${name}) records. (Record: ${id})`);
  };
  // a permit's isolation line written without an id is a new line: it gets the next line id and the write's time as its
  // applied time, as Odoo's one2many lines do (G1b review 5); a line that keeps its id keeps its applied time
  const stampLines = (name, rec, now) => {
    if (name !== "x_permit" || !Array.isArray(rec.isolations)) return;
    let top = Math.max(0, ...data.models.x_permit.records.flatMap((p) => (Array.isArray(p.isolations) ? p.isolations.map((i) => i?.id || 0) : [])));
    rec.isolations = rec.isolations.map((i) => (i && i.id ? i : { ...i, id: ++top, applied_at: now }));
  };
  // stock.move keeps stock.quant: an assigned move out of a bin reserves it, a done move moves the quantity (ruling 21)
  const internal =(loc) => own(data.models, "stock.location") && data.models["stock.location"].records.some((l) => l.id === loc && l.usage === "internal");
  const quantEffect = (m, sign, now) => {
    if (!own(data.models, "stock.quant")) return;
    const bump = (loc, dq, dr) => {
      if (!internal(loc) || (!dq && !dr)) return;
      const qs = data.models["stock.quant"].records;
      let q = qs.find((x) => x.product_id === m.product_id && x.location_id === loc);
      if (!q) { q = { id: qs.reduce((mx, r) => Math.max(mx, r.id), 0) + 1, product_id: m.product_id, location_id: loc, quantity: 0, reserved_quantity: 0, in_date: m.date || now, create_date: now }; qs.push(q); }
      q.quantity += sign * dq; q.reserved_quantity += sign * dr; q.write_date = now;
    };
    if (m.state === "assigned") bump(m.location_id, 0, m.product_uom_qty || 0);
    if (m.state === "done") { bump(m.location_id, -(m.quantity || 0), 0); bump(m.location_dest_id, m.quantity || 0, 0); }
  };
  const goodsIssueOnly = (name, rec, user) => {
    if (name === "stock.move" && rank(user.access) < rank("supervisor") && internal(rec.location_dest_id)) fail("AccessError", "You are not allowed to move stock into a bin: a technician only issues goods.");
  };

  const activeTest = (name, domain, context) => context?.active_test !== false && own(types(name), "active") && !(domain || []).some((t) => Array.isArray(t) && t[0] === "active");
  const searchRecords = (name, domain, user, context) => {
    const m = canModel(name, user), p = compile(name, domain || [], user), act = activeTest(name, domain, context);
    return m.records.filter((r) => canSee(r, user) && (!act || r.active !== false) && p(r));
  };
  return {
    searchRead(name, domain = [], { fields, limit, offset = 0, order, context } = {}, user = SUPER) {
      if (limit != null && limit !== false && !(Number.isInteger(limit) && limit >= 0)) fail("ValueError", `Invalid limit: ${limit}`);
      if (offset != null && offset !== false && !(Number.isInteger(offset) && offset >= 0)) fail("ValueError", `Invalid offset: ${offset}`);
      const fl = fieldList(name, fields, user), rows = searchRecords(name, domain, user, context).sort(sorter(name, order, user));
      return rows.slice(offset || 0, limit ? (offset || 0) + limit : undefined).map((r) => project(name, r, fl));
    },
    read(name, ids, fields, user = SUPER) {
      canModel(name, user);
      const fl = fieldList(name, fields, user);
      return [].concat(ids).map((id) => project(name, visibleRecord(name, id, user), fl));
    },
    searchCount: (name, domain = [], user = SUPER, context) => searchRecords(name, domain, user, context).length,
    fieldsGet(name, user = SUPER, attributes) {
      canModel(name, user);
      const hide = hidden(name, user), out = {};
      for (const [f, t] of Object.entries(types(name))) {
        if (hide.has(f)) continue;
        const full = { type: t.type, string: f === "id" ? "ID" : label(f), ...(t.relation ? { relation: t.relation } : {}), ...(t.selection ? { selection: t.selection.map((v) => [v, label(v)]) } : {}) };
        out[f] = attributes && attributes.length ? Object.fromEntries(Object.entries(full).filter(([k]) => attributes.includes(k))) : full;
      }
      return out;
    },
    create(name, vals, user = SUPER) {
      const m = canModel(name, user), many = Array.isArray(vals);
      // every record is checked before any is saved: Odoo rolls the whole call back (A1 review round 3)
      const checked = [].concat(vals).map((v) => { const clean = resolve(name, v, user, true); goodsIssueOnly(name, clean, user); return clean; });
      const ids = checked.map((clean) => {
        const id = m.records.reduce((mx, r) => Math.max(mx, r.id), 0) + 1, now = tick();
        const rec = { ...clean, id, create_date: now, write_date: now };
        stampLines(name, rec, now);
        m.records.push(rec);
        if (name === "stock.move") quantEffect(rec, 1, now);
        return id;
      });
      return many ? ids : ids[0];
    },
    write(name, ids, vals, user = SUPER) {
      canModel(name, user);
      const recs = [].concat(ids).map((id) => visibleRecord(name, id, user));
      const next = recs.map((r) => resolve(name, vals, user, false, r));
      recs.forEach((r, i) => {
        goodsIssueOnly(name, { ...r, ...next[i] }, user);
        if (name === "stock.move" && r.state === "done" && own(next[i], "state") && next[i].state !== "done") fail("UserError", "You cannot cancel a stock move that has been set to 'Done'. Create a return in order to reverse the moves which took place.");
      });
      const now = tick();
      recs.forEach((r, i) => {
        if (name === "stock.move") quantEffect(r, -1, now);
        Object.assign(r, next[i], { write_date: now });
        stampLines(name, r, now);
        if (name === "stock.move") quantEffect(r, 1, now);
      });
      return true;
    }
  };
}
