// The live registries every extension fills (platform design §6.2). This file imports nothing, so a shim can import it
// at any point of the module graph without a cycle. Every registry is a stable object: identity never changes.
export const LEVELS = ["read", "draft", "notify", "propose", "act"];

// needs: the level an actor must hold to apply the action directly. ceiling: the most an agent may ever hold
// for it ("human" = never an agent). minClearance: the least clearance of the actor (or the person an agent acts for).
export const def = (needs, ceiling, required, apply, minClearance = "technician") => ({ needs, ceiling, required, apply, minClearance });

export const ACTIONS = {};
export const VERIFIERS = [];
// regex alternatives for a reading unit; a pack appends its own
export const UNITS = ["bar[ag]?", "k?pa", "mpa", "psi[ag]?", "m(?:wc|h2o)?", "mm", "cm", "%", "°", "l\/[sh]", "m3\/h", "m³\/h", "kw", "hz", "rpm", "mg\/l"];
export const AGENT_SPECS = [];
export const AGENT_LOGIC = new Map();
export const GRAPH_TOOLS = [];
export const HARD_CONSTRAINTS = [];
export const FUNCTIONS = {};
export const HOOKS = {};
export const HAZARD_COMPETENCE = {};
export const TRADE_FOR = {};
export const SITE = {};

// kind -> how one entry lands. Agents are stored as { spec, logic } and compared as a pair.
const SINKS = {
  action: (k, v) => { ACTIONS[k] = v; },
  function: (k, v) => { FUNCTIONS[k] = v; },
  hook: (k, v) => { HOOKS[k] = v; },
  hazard: (k, v) => { HAZARD_COMPETENCE[k] = v; },
  trade: (k, v) => { TRADE_FOR[k] = v; },
  site: (k, v) => { SITE[k] = v; },
  agent: (k, v) => { AGENT_SPECS.push(v.spec); AGENT_LOGIC.set(k, v.logic); },
  "graph tool": (k, v) => { GRAPH_TOOLS.push(v); },
  constraint: (k, v) => { HARD_CONSTRAINTS.push(v); }
};
const held = new Map(); // `${kind}\0${key}` -> { value, from }
const sameValue = (a, b) => Object.is(a, b) || (a && b && a.spec !== undefined && a.spec === b.spec && a.logic === b.logic);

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
