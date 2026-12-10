// Where one machine sits in the released plant model, and where each link came from (R6): the structure it is in, what
// feeds that structure, what it feeds, and the other machines in it. Pure over objects the caller has already pruned to
// the viewer's clearance. No imports beyond the graph, and no word that belongs to one industry.
import { graphFrom } from "@novatek/core/process-graph.mjs";

const byTag = (x, y) => String(x.tag).localeCompare(String(y.tag));
const NONE = { source: null, sheet: null, by: null, at: null };

// One link's provenance from the cells it rests on. Any cell missing: not recorded. Otherwise the weakest cell decides:
// a cell no person reviewed is "found" when the platform graded it less than certain, else "system"; all reviewed: "confirmed".
// A reviewer is told by role, never by name or id (procedures keep a role, never a person).
function sourceOf(keys, cells, roleOf) {
  const cs = keys.map((k) => cells.get(k));
  if (!cs.length || cs.some((c) => !c)) return NONE;
  const base = { sheet: cs[0].sheet ?? null, by: null, at: null };
  const open = cs.filter((c) => !c.reviewed);
  if (open.some((c) => !c.grade)) return NONE; // no review and no grade: nothing records where it came from
  if (open.some((c) => c.grade !== "EXTRACTED")) return { ...base, source: "found" };
  if (open.length) return { ...base, source: "system" };
  const last = cs.map((c) => c.reviewed).sort((x, y) => String(y.at).localeCompare(String(x.at)))[0];
  return { ...base, source: "confirmed", by: roleOf(last.by) ?? null, at: last.at ? String(last.at).slice(0, 10) : null };
}

// assetAt(positionId) is the visible Asset id at that position, or null; roleOf(personId) is the visible person's role, or null
export function placeOf({ objects, cells, rev, positionId, assetAt = () => null, roleOf = () => null }) {
  const me = positionId && objects.find((o) => o.type === "MachinePlacement" && o.positionId === positionId);
  if (!me) return null;
  const g = graphFrom(objects), byKey = new Map((cells || []).map((c) => [c.key, c])), src = (keys) => sourceOf(keys, byKey, roleOf);
  const lineTag = (e) => objects.find((o) => o.id === e.lineId)?.tag;
  const hereKey = `${me.tag}|structure`;
  const flowLinks = (edges, end) => (edges || []).filter((e) => e.kind !== "contains" && g.nodes.get(e[end])).map((e) => {
    const n = g.nodes.get(e[end]), t = lineTag(e);
    return { id: n.id, tag: n.tag, name: n.name, assetId: null, via: t ?? null, kind: e.kind, ...src(t ? [`${t}|from`, `${t}|${e.kind === "injection" ? "injectionAt" : "to"}`] : []) };
  }).sort(byTag);
  const coupled = objects.filter((o) => o.type === "MachinePlacement" && o.structureId === me.structureId && o.id !== me.id)
    .map((o) => ({ id: o.id, tag: o.tag, name: o.name, assetId: (o.positionId && assetAt(o.positionId)) || null, via: null, kind: "contains", ...src([hereKey, `${o.tag}|structure`]) })).sort(byTag);
  return { rev, here: { tag: me.tag, structure: g.nodes.get(me.structureId)?.name ?? null, ...src([hereKey]) },
    upstream: flowLinks(g.in.get(me.structureId), "from"), downstream: flowLinks(g.out.get(me.structureId), "to"), coupled };
}
