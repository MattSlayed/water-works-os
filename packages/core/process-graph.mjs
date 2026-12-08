// The process graph over the current released plant model, and walks over it. Industry-free: the pack names the kinds.
// Nodes: plant Structures, and machines keyed by their Position id. Edges: causal Lines (flow), injection lines
// (acting on all the material at the injection point) and machine-in-structure (contains).
// Intermittent lines are walked only with { intermittent: true }; recycle edges are marked, never crossed.
import { median } from "./stats.mjs";
import { currentPlantModel } from "./plant-ids.mjs";

export function graphFrom(objects) {
  const nodes = new Map(), out = new Map(), inc = new Map(), alias = new Map();
  const add = (e) => { (out.get(e.from) || out.set(e.from, []).get(e.from)).push(e); (inc.get(e.to) || inc.set(e.to, []).get(e.to)).push(e); };
  for (const o of objects) if (o.type === "Structure") { nodes.set(o.id, o); if (o.positionId) alias.set(o.positionId, o.id); }
  for (const o of objects) if (o.type === "MachinePlacement") {
    const id = o.positionId || o.id;
    nodes.set(id, o);
    if (id !== o.id) alias.set(o.id, id);
    if (nodes.has(o.structureId)) add({ from: id, to: o.structureId, kind: "contains", split: null, mode: "continuous", recycle: false });
  }
  for (const l of objects) if (l.type === "Line" && l.causal && nodes.has(l.fromId)) {
    const to = l.injectionAt ? l.fromId.replace(/STR-.*$/, `STR-${l.injectionAt}`) : l.toId;
    if (!nodes.has(to)) continue;
    add({ from: l.fromId, to, kind: l.injectionAt ? "injection" : "flow", lineId: l.id, split: l.splitFraction ?? null, mode: l.mode, recycle: !!l.recycle, length: l.length || 0, pumped: !!l.pumped });
  }
  return { nodes, out, in: inc, alias };
}

const live = (edges, intermittent) => (edges || []).filter((e) => intermittent || e.mode !== "intermittent");
const flowTotal = (edges) => edges.filter((e) => e.kind === "flow").reduce((s, e) => s + (e.split || 0), 0);
// the summed split of the flow lines into a node, intermittent lines left out (what a residence time divides by)
export const inflowTotal = (g, id) => flowTotal(live(g.in.get(id), false));

// Sets with shares: the fraction of the node's material that passed through each item (flow), or 1 for an injection or a
// machine acting on all of it. Every path keeps its own visited set, and recycle edges stop the walk.
function walk(start, g, up, { depth = 20, intermittent = false } = {}) {
  let id0 = g.alias.get(start) || start;
  const n0 = g.nodes.get(id0);
  if (up && n0 && n0.type === "MachinePlacement" && g.nodes.has(n0.structureId)) id0 = n0.structureId; // what feeds a machine is what feeds its structure
  const res = new Map();
  const step = (id, share, d, seen) => {
    if (d >= depth) return;
    const edges = live((up ? g.in : g.out).get(id), intermittent), total = flowTotal(edges);
    for (const e of edges) {
      const next = up ? e.from : e.to;
      if (seen.has(next)) continue;
      const s = share * (e.kind === "flow" ? (total ? (e.split || 0) / total : 0) : 1);
      const r = res.get(next) || res.set(next, { id: next, share: 0 }).get(next);
      r.share += s;
      if (e.recycle) { r.recycle = true; continue; }
      step(next, s, d + 1, new Set(seen).add(next));
    }
  };
  step(id0, 1, 0, new Set([id0]));
  // an injection reaching the node by two routes still acts on all of its material: shares cap at 1
  return [...res.values()].map((r) => ({ ...r, share: Math.round(Math.min(1, r.share) * 1e4) / 1e4 }));
}
export const upstreamOf = (id, g, opts) => walk(id, g, true, opts);
export const downstreamOf = (id, g, opts) => walk(id, g, false, opts);

export function processPaths(from, to, g, { limit = 10, depth = 20, intermittent = false } = {}) {
  const a = g.alias.get(from) || from, b = g.alias.get(to) || to, paths = [];
  const dfs = (id, path) => {
    if (paths.length >= limit) return;
    if (id === b) return void paths.push(path);
    if (path.length > depth) return;
    for (const e of live(g.out.get(id), intermittent)) if (!e.recycle && !path.includes(e.to)) dfs(e.to, [...path, e.to]);
  };
  dfs(a, [a]);
  return paths;
}

// The first sample that leaves the baseline by more than rel × the baseline median. With a period (a known duty
// cycle), each sample is compared with the one a period earlier, so the cycle itself is not an onset.
export function onsetMinute(values = [], { baseline = 120, rel = 0.25, period } = {}) {
  if (values.length <= baseline) return null;
  const med = median(values.slice(0, baseline)), tol = rel * (Math.abs(med) || 1);
  for (let i = Math.max(baseline, period || 0); i < values.length; i++) if (Math.abs(values[i] - (period ? values[i - period] : med)) > tol) return i;
  return null;
}

// the process edges of the released model, as the graph holds them (the memory backend's flowEdges, HOOKS.processEdges)
export const processEdges = (ont) => {
  const m = currentPlantModel(ont);
  return [...graphFrom(ont.list(null, (o) => m && o.modelId === m.id)).out.values()].flat().filter((e) => e.kind !== "contains");
};
