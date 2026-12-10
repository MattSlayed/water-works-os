// The live registries every extension fills (platform design §6.2). This file imports nothing, so a shim can import it
// at any point of the module graph without a cycle. Every registry is a stable object: identity never changes.
export const LEVELS = ["read", "draft", "notify", "propose", "act"];

// needs: the level an actor must hold to apply the action directly. ceiling: the most an agent may ever hold
// for it ("human" = never an agent). minClearance: the least clearance of the actor (or the person an agent acts for).
export const def = (needs, ceiling, required, apply, minClearance = "technician") => ({ needs, ceiling, required, apply, minClearance });
const lv = (l) => LEVELS.indexOf(l);

// Who decides, in three words, by the engine's own rule (actions.mjs: min of dial, ceiling and, if assisted, propose).
// An action missing from spec.tools, or a null spec, counts as enabled. A run-time hard limit can still lower an act to a proposal.
export function controlMode(action, level, spec) {
  const a = ACTIONS[action], tool = spec && (spec.tools || []).find((t) => t.action === action);
  if (!a || a.ceiling === "human" || (tool && !tool.enabled) || (spec && (spec.mode === "shadow" || ["paused", "retired"].includes(spec.state)))) return "decides";
  const eff = Math.min(lv(level || "propose"), lv(a.ceiling), spec && spec.mode === "assisted" ? lv("propose") : Infinity);
  return eff >= lv(a.needs) ? "policy" : eff >= lv("propose") ? "approves" : "decides";
}

// IT's connector catalogue (agents design §7): may this role use this connector operation, at this level?
// locked: the line needs an IT sign-off for the role and does not have one yet.
export const connectorId = (kind) => `CON-${String(kind).replace(".", "-")}`;
export function catalogueAllows(ont, { kind, op, role, level }) {
  const con = ont.get(connectorId(kind)), line = con && con.lines.find((l) => l.op === op);
  if (!line) return { ok: false, reason: `${kind} ${op} is not in the catalogue`, locked: false, maxLevel: null };
  if (!line.roles.includes("*") && !line.roles.includes(role)) return { ok: false, reason: `${kind} ${op} is not allowed for ${role || "this role"}`, locked: false, maxLevel: line.maxLevel };
  if (level && lv(level) > lv(line.maxLevel)) return { ok: false, reason: `${kind} ${op} for ${role}: ${level} is above ${line.maxLevel}`, locked: false, maxLevel: line.maxLevel };
  return { ok: true, reason: null, locked: !!line.itSignOff && !(line.signedOff || {})[role], maxLevel: line.maxLevel };
}
// The catalogue line an action is bound to (file_document is m365.files write), or null.
export const catalogueLine = (ont, action) => {
  for (const con of ont.list("Connector")) { const l = con.lines.find((x) => x.action === action); if (l) return { kind: con.kind, op: l.op }; }
  return null;
};

// records have no prototype, so "toString" or "__proto__" never resolves as an entry
export const ACTIONS = Object.create(null);
export const VERIFIERS = [];
// regex alternatives for a reading unit; a pack appends its own
export const UNITS = ["bar[ag]?", "k?pa", "mpa", "psi[ag]?", "m(?:wc|h2o)?", "mm", "cm", "%", "°", "l\/[sh]", "m3\/h", "m³\/h", "kw", "hz", "rpm", "mg\/l"];
export const AGENT_SPECS = [];
export const AGENT_LOGIC = new Map();
export const GRAPH_TOOLS = [];
export const HARD_CONSTRAINTS = [];
export const FUNCTIONS = Object.create(null);
export const HOOKS = Object.create(null);
export const HAZARD_COMPETENCE = Object.create(null);
export const TRADE_FOR = Object.create(null);
export const SITE = Object.create(null);
// the systems of record a system actor may name (id -> display name); core knows none, an extension adds its own
export const SYSTEMS = Object.create(null);
// a module's routes ({ module, method, path, handler }), its schedules ({ module, id, every, atStart, run }), and the pack's settings for each module
export const ROUTES = [];
export const SCHEDULES = [];
export const PROFILES = Object.create(null);

// kind -> how one entry lands. Agents are stored as { spec, logic } and compared as a pair.
const SINKS = {
  action: (k, v) => { ACTIONS[k] = v; },
  function: (k, v) => { FUNCTIONS[k] = v; },
  hook: (k, v) => { HOOKS[k] = v; },
  hazard: (k, v) => { HAZARD_COMPETENCE[k] = v; },
  trade: (k, v) => { TRADE_FOR[k] = v; },
  site: (k, v) => { SITE[k] = v; },
  system: (k, v) => { SYSTEMS[k] = v; },
  agent: (k, v) => { AGENT_SPECS.push(v.spec); AGENT_LOGIC.set(k, v.logic); },
  "graph tool": (k, v) => { GRAPH_TOOLS.push(v); },
  constraint: (k, v) => { HARD_CONSTRAINTS.push(v); },
  route: (k, v) => { ROUTES.push(v); },
  schedule: (k, v) => { SCHEDULES.push(v); },
  profile: (k, v) => { PROFILES[k] = v; }
};
const held = new Map(); // `${kind}\0${key}` -> { value, from }
const sameValue = (a, b) => Object.is(a, b) || (a && b && a.spec !== undefined && a.spec === b.spec && a.logic === b.logic);

// The owner already holding kind/key with a different value, or null: the same rule register applies, so a host can check before it adds.
export const clash = (kind, key, value) => { const f = held.get(`${kind}\0${key}`); return f && !sameValue(f.value, value) ? f.from : null; };

// Adds one entry. A different value under a held key throws and names both owners; the identical value is a no-op.
export function register(kind, key, value, from) {
  const sink = SINKS[kind];
  if (!sink) throw new Error(`unknown registry kind ${kind}`);
  const id = `${kind}\0${key}`, first = held.get(id);
  if (first) {
    if (sameValue(first.value, value)) return;
    throw new Error(`${kind} ${key} registered by ${first.from} and ${from}`);
  }
  held.set(id, { value, from });
  sink(key, value);
}

register("hazard", "confined-space", "confined-space", "core");
for (const c of [
  { id: "no-control-write", text: "It never writes to the control system." },
  { id: "permit-holder", text: "It only proposes changes to an asset under an open permit, unless the person behind it holds the permit or is a supervisor or above." },
  { id: "money-propose", text: "It only proposes anything that moves money." },
  { id: "human-only-releases", text: "It never confirms a geo detection, releases a plant model, releases a procedure, releases a context pack or releases an agent version." }
]) register("constraint", c.id, c, "core");
