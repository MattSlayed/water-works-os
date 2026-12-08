// The extension loader (platform design §6.2). A throw stops start-up, so a half-loaded registry is never served.
import { register, clash, VERIFIERS, UNITS } from "./registry.mjs";
import { CORE_VERSION } from "./version.mjs";

const RECORDS = [["actions", "action"], ["functions", "function"], ["hooks", "hook"], ["hazardCompetence", "hazard"], ["tradeFor", "trade"], ["site", "site"], ["systems", "system"], ["profiles", "profile"]];
const LISTS = [["agents", "agent", (a) => a.spec.name, (a) => ({ spec: a.spec, logic: a.logic })], ["graphTools", "graph tool", (t) => t.name, (t) => t], ["hardConstraints", "constraint", (c) => c.id, (c) => c],
  ["routes", "route", (r) => `${r.module} ${r.method} ${r.path}`, (r) => r], ["schedules", "schedule", (s) => `${s.module} ${s.id}`, (s) => s]];
const loaded = new Map();

// Every check an extension must pass, before any of it lands: returns its [kind, key, value] entries, or throws.
function entriesOf(ext) {
  if (typeof ext?.id !== "string" || !ext.id) throw new Error("an extension needs a string id");
  const entries = [], seen = new Set();
  const add = (kind, key, value) => {
    if (seen.has(`${kind}\0${key}`)) throw new Error(`extension ${ext.id}: ${kind} ${key} twice`);
    seen.add(`${kind}\0${key}`);
    const owner = clash(kind, key, value);
    if (owner) throw new Error(`${kind} ${key} registered by ${owner} and ${ext.id}`);
    entries.push([kind, key, value]);
  };
  for (const [field, kind] of RECORDS) for (const [k, v] of Object.entries(ext[field] || {})) add(kind, k, v);
  for (const [field, kind, keyOf, valueOf] of LISTS) for (const x of ext[field] || []) add(kind, keyOf(x), valueOf(x));
  // a unit joins the person-id scrub's regex (kg/privacy.mjs): an empty, broad or invalid one would weaken or break it
  for (const u of ext.units || []) {
    if (typeof u !== "string" || !u) throw new Error(`extension ${ext.id}: unit must be a non-empty string`);
    let re;
    try { re = new RegExp(`^(?:${u})$`, "iu"); } catch { throw new Error(`extension ${ext.id}: unit ${u} is not a valid pattern`); }
    if (re.test("") || re.test("about")) throw new Error(`extension ${ext.id}: unit ${u} is too broad`);
  }
  // a route path is mounted under /api/m/<module>: it must stay there
  for (const r of ext.routes || []) {
    if (!["GET", "POST", "PUT", "DELETE"].includes(r.method)) throw new Error(`extension ${ext.id}: route method ${r.method} is not GET, POST, PUT or DELETE`);
    if (typeof r.path !== "string" || !r.path.startsWith("/") || r.path.includes("..")) throw new Error(`extension ${ext.id}: route path ${r.path} must start with / and hold no ..`);
  }
  return entries;
}

export function loadExtensions(exts) {
  for (const ext of exts) {
    if (loaded.has(ext?.id)) {
      if (loaded.get(ext.id) === ext) continue;
      throw new Error(`extension ${ext.id} loaded twice with different contents`);
    }
    for (const [kind, key, value] of entriesOf(ext)) register(kind, key, value, ext.id);
    for (const [field, into] of [["verifiers", VERIFIERS], ["units", UNITS]]) for (const v of ext[field] || []) if (!into.includes(v)) into.push(v);
    loaded.set(ext.id, ext);
  }
}

// Caret ranges only (^x.y.z); a 0.x caret keeps the minor, as npm's does. Anything else does not match.
export function satisfies(range, version) {
  const r = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range), v = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!r || !v) return false;
  const [a, b] = [r.slice(1).map(Number), v.slice(1).map(Number)];
  if (a[0] !== b[0] || (a[0] === 0 && a[1] !== b[1])) return false;
  return b[1] > a[1] || (b[1] === a[1] && b[2] >= a[2]);
}

// id -> { manifest, status: "loaded" | "failed", reason }, for the console (spec §6.10)
export const MODULES = new Map();
const ID = /^[a-z][a-z0-9-]*$/; // it becomes a URL segment

function shapeOf(m) {
  if (typeof m?.id !== "string" || !ID.test(m.id)) return "a module id is lowercase letters, digits and dashes, starting with a letter";
  for (const k of ["version", "core", "name", "painPoint"]) if (typeof m[k] !== "string") return `${k} must be a string`;
  for (const k of ["requires", "needs"]) if (!Array.isArray(m[k]) || m[k].some((x) => typeof x !== "string")) return `${k} must be a list of ids`;
  return null;
}

// Loads each module that passes its checks, its requirements first; one that fails stops only itself and those that require it.
export function loadModules(mods, { pack, coreVersion = CORE_VERSION } = {}) {
  const loaded = [], failed = [], ready = new Map(), state = new Map(); // ready: passed the checks; state: id -> true (loaded) | false
  const fail = (m, reason, keep = true) => {
    failed.push({ id: m?.id ?? null, reason });
    if (keep) { MODULES.set(m.id, { manifest: m, status: "failed", reason }); state.set(m.id, false); }
    console.error(`[modules] ${m?.id} did not load: ${reason}`);
    return false;
  };
  for (const m of mods) {
    const bad = shapeOf(m), missing = bad ? null : m.needs.find((n) => !(pack?.provides || []).includes(n));
    const taken = ready.has(m?.id) || MODULES.has(m?.id);
    // a refused module shows on the console under its id, unless another entry already holds that id
    if (bad) fail(m, bad, typeof m?.id === "string" && !taken);
    else if (taken) fail(m, `${m.id} is listed twice`, false);
    else if (!satisfies(m.core, coreVersion)) fail(m, `core ${m.core} does not match ${coreVersion}`);
    else if (missing) fail(m, `needs ${missing}, which the pack does not provide`);
    else ready.set(m.id, m);
  }
  // does `from` require `to`, directly or through others? a module that reaches itself is in a cycle
  const reaches = (from, to, seen = new Set()) => {
    if (seen.has(from)) return false;
    seen.add(from);
    return (ready.get(from)?.requires || []).some((r) => r === to || reaches(r, to, seen));
  };
  const visit = (m) => {
    if (state.has(m.id)) return state.get(m.id);
    const loop = m.requires.find((r) => r === m.id || reaches(r, m.id));
    if (loop) return fail(m, `requires ${loop}, which did not load (cycle)`);
    const unmet = m.requires.find((r) => !(ready.has(r) ? visit(ready.get(r)) : MODULES.get(r)?.status === "loaded"));
    if (unmet) return fail(m, `requires ${unmet}, which did not load`);
    // the module id keys its routes and schedules; loadExtensions checks everything before any of it lands
    try { loadExtensions([{ ...m, routes: (m.routes || []).map((r) => ({ ...r, module: m.id })), schedules: (m.schedules || []).map((s) => ({ ...s, module: m.id })) }]); } catch (e) { return fail(m, e.message); }
    MODULES.set(m.id, { manifest: m, status: "loaded", reason: null });
    state.set(m.id, true);
    loaded.push(m.id);
    return true;
  };
  for (const m of ready.values()) visit(m);
  return { loaded, failed };
}
