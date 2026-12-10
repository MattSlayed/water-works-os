// Asset views that both the Overview twin and the asset page share (plan 2026-12-10, twin views). Pure: no DOM, no fetch.

// Same rule as app.js `num`: 0 dp at 100 and up, 1 dp at 10 and up, else 2 dp.
export const fmt = (v) => { const n = Number(v); return Number.isFinite(n) ? (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2)) : String(v); };

// The hover card of a machine: tag and state, its top alert, its worst reading against the limit, its derived health.
export function cardLines(item) {
  const lines = [`${item.tag}${item.state ? ` · ${item.state}` : ""}`], { topAlert: a, worst: w, health: h } = item;
  if (a) lines.push(`Alert (${a.severity}): ${a.title}`);
  if (w) { const u = w.unit ? ` ${w.unit}` : ""; lines.push(`${w.name} ${fmt(w.value)}${u}, alarm ${w.side === "low" ? "below" : "above"} ${fmt(w.limit)}${u}: ${w.past ? "past the limit" : "within it"}`); }
  if (h) lines.push(`Health ${h.score} · ${h.band} (derived)`);
  return lines;
}
