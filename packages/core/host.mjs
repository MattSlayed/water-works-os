// The extension loader (platform design §6.2). A throw stops start-up, so a half-loaded registry is never served.
import { register, clash, VERIFIERS, UNITS } from "./registry.mjs";

const RECORDS = [["actions", "action"], ["functions", "function"], ["hooks", "hook"], ["hazardCompetence", "hazard"], ["tradeFor", "trade"], ["site", "site"], ["systems", "system"]];
const LISTS = [["agents", "agent", (a) => a.spec.name, (a) => ({ spec: a.spec, logic: a.logic })], ["graphTools", "graph tool", (t) => t.name, (t) => t], ["hardConstraints", "constraint", (c) => c.id, (c) => c]];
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
