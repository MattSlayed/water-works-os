// The "Connect an assistant" panel's pure helpers (Phase H2), kept apart from app.js so node --test can load them.
export const PACK_PERSONAS = ["project-manager", "quality", "safety", "risk", "artisan", "operations"];

// "propose" only to who may (fix wave 2, U3)
export const packSummary = (p) => `v${p.version}, ${p.state}${p.behind ? `, behind the knowledge graph: ${p.mayPropose ? "propose" : "a pack author can propose"} a new version` : ""}`;

// Files grouped as the layers read: layer 0 first, then each folder (a persona is its own group), paths sorted.
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const groupOf = (p) => { const s = p.split("/"); return s.length === 1 ? "Layer 0" : s[0] === "personas" ? `personas/${s[1]}` : s[0]; };
export function packGroups(files) {
  const by = new Map();
  for (const p of Object.keys(files).sort(cmp)) (by.get(groupOf(p)) || by.set(groupOf(p), []).get(groupOf(p))).push(p);
  return [...by].sort(([a], [b]) => (a === "Layer 0" ? -1 : b === "Layer 0" ? 1 : cmp(a, b))).map(([group, paths]) => ({ group, paths }));
}
