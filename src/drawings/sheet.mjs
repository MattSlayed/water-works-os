// A P&ID sheet (DEXPI subset) drawn as an SVG schematic in blueprint colours. The sheets carry topology, not
// coordinates, so equipment is laid out in flow order: a column per step along the lines, a row per item.
// visible(tag) prunes to the viewer: hidden equipment, its machines, its lines and its instruments are left out entirely.
// Every item carries data-tag (lines data-line), so the plant page can select and highlight it.
// shortcut: auto layout from topology, not the draughtsman's sheet; draw from real CAD geometry when real sheets come in.
import { parseDexpi } from "../ingest/dexpi.mjs";
import { sheetOf } from "./make.mjs";

const W = 172, HEAD = 34, ROW = 18, BUB = 38, GAPX = 110, GAPY = 34, PAD = 40;
// a selectable plant item: focusable, announced, clickable (the drawer wires the clicks)
const item = (cls, tag, label) => `<g class="${cls}" data-tag="${esc(tag)}" tabindex="0" role="button" aria-label="${esc(label)}">`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function sheetSvg(xml, visible = () => true) {
  const d = parseDexpi(xml);
  const onSheet = new Set(d.equipment.map((e) => e.tag)), shown = d.equipment.filter((e) => visible(e.tag));
  // machines sit inside their structure's box when the structure is shown
  const host = new Map(), nodes = new Map();
  for (const e of shown) if (e.cls !== "machine" || !shown.some((s) => s.tag === e.inStructure)) nodes.set(e.tag, { e, machines: [], inst: [] });
  for (const e of shown) if (!nodes.has(e.tag)) { nodes.get(e.inStructure).machines.push(e.tag); host.set(e.tag, e.inStructure); }
  const at = (t) => host.get(t) ?? t;
  // a line is drawn only if both ends are shown here, or lead off this sheet to something the viewer may see
  const end = (t) => (onSheet.has(t) ? nodes.has(at(t)) : visible(t));
  const segs = d.segments.filter((s) => end(s.from) && end(s.to));
  for (const s of segs) for (const t of [s.from, s.to]) if (!onSheet.has(t) && !nodes.has(t)) nodes.set(t, { off: true, sheet: sheetOf(t), machines: [], inst: [] });
  const onLine = new Map(), legend = [];
  for (const i of d.instruments) {
    if (nodes.has(at(i.measuredAt)) && !nodes.get(at(i.measuredAt)).off) nodes.get(at(i.measuredAt)).inst.push(i.tag);
    else if (segs.some((s) => s.line === i.measuredAt)) (onLine.get(i.measuredAt) || onLine.set(i.measuredAt, []).get(i.measuredAt)).push(i.tag);
    else if (!onSheet.has(i.measuredAt) && !i.measuredAt) legend.push(i.tag); // measured at something hidden: left out
  }

  // columns: Kahn order along the lines; a loop is broken at its weakest node and drawn back over the top
  const ids = [...nodes.keys()], col = new Map(ids.map((t) => [t, 0])), indeg = new Map(ids.map((t) => [t, 0])), rank = new Map();
  const edges = segs.map((s) => [at(s.from), at(s.to), s]);
  for (const [, b] of edges) indeg.set(b, indeg.get(b) + 1);
  const left = new Set(ids);
  while (left.size) {
    const ready = [...left].filter((t) => indeg.get(t) === 0);
    const t = ready[0] ?? [...left].sort((a, b) => indeg.get(a) - indeg.get(b))[0];
    left.delete(t); rank.set(t, rank.size);
    for (const [a, b] of edges) if (a === t && left.has(b)) { indeg.set(b, indeg.get(b) - 1); col.set(b, Math.max(col.get(b), col.get(a) + 1)); }
  }
  const height = (n) => HEAD + ROW * n.machines.length + (n.inst.length ? BUB : 0);
  const pos = new Map(), colY = [];
  for (const t of [...ids].sort((a, b) => rank.get(a) - rank.get(b))) {
    const c = col.get(t), y = colY[c] ?? PAD + 24;
    pos.set(t, { x: PAD + c * (W + GAPX), y });
    colY[c] = y + height(nodes.get(t)) + GAPY;
  }

  const parts = [], outs = new Map(), ins = new Map(), nth = new Map();
  for (const [a, b] of edges) { outs.set(a, (outs.get(a) || 0) + 1); ins.set(b, (ins.get(b) || 0) + 1); }
  edges.forEach(([a, b, s], k) => {
    const p = pos.get(a), q = pos.get(b), x1 = p.x + W, y1 = p.y + HEAD / 2, x2 = q.x, y2 = q.y + HEAD / 2;
    const back = col.get(b) <= col.get(a), top = Math.min(p.y, q.y) - 14 - (k % 4) * 6;
    const path = back ? `M${x1} ${y1}h14V${top}H${x2 - 14}V${y2}H${x2}` : `M${x1} ${y1}H${(x1 + x2) / 2}V${y2}H${x2}`;
    // a label goes where nothing else can land: its source's only line, its target's only line, else stacked at the source
    const i = nth.get(a) || 0; nth.set(a, i + 1);
    const [lx, ly, anchor] = back ? [(x1 + x2) / 2, top - 4, "middle"] : outs.get(a) === 1 ? [x1 + 6, y1 - 4, "start"] : ins.get(b) === 1 ? [x2 - 8, y2 - 4, "end"] : [x1 + 6, y1 - 4 - 12 * i, "start"];
    const tags = onLine.get(s.line) || [];
    parts.push(`<g class="ln" data-line="${esc(s.line)}" data-from="${esc(s.from)}" data-to="${esc(s.to)}"><path d="${path}" marker-end="url(#arr)"${back ? ' stroke-dasharray="6 4"' : ""}/>` +
      `<text x="${lx}" y="${ly}" text-anchor="${anchor}" class="lt">${esc(s.line)}${s.dn ? ` DN${s.dn}` : ""}${tags.length ? ` · ${esc(tags.join(", "))}` : ""}</text><title>${esc(s.line)}: ${esc(s.service)} ${esc(s.from)} → ${esc(s.to)}</title></g>`);
  });
  for (const [t, n] of nodes) {
    const { x, y } = pos.get(t);
    if (n.off) { parts.push(`${item("eq off", t, `${t}${n.sheet ? ` on sheet ${n.sheet}` : " on another sheet"}`)}<path d="M${x} ${y}h${W - 18}l18 ${HEAD / 2}l-18 ${HEAD / 2}H${x}z"/><text x="${x + 8}" y="${y + 21}">${esc(t)}${n.sheet ? ` · sheet ${esc(n.sheet)}` : ""}</text></g>`); continue; }
    const e = n.e, h = height(n);
    parts.push(`${item("eq", t, `${t} ${String(e.cls).replace(/_/g, " ")}`)}<rect x="${x}" y="${y}" width="${W}" height="${h - (n.inst.length ? BUB : 0)}" rx="3"/>` +
      `<text x="${x + 8}" y="${y + 15}" class="tg">${esc(t)}</text><text x="${x + 8}" y="${y + 28}" class="cl">${esc(String(e.cls).replace(/_/g, " "))}</text>` +
      n.machines.map((m, i) => `${item("eq m", m, `${m} machine`)}<text x="${x + 16}" y="${y + HEAD + 13 + i * ROW}">▸ ${esc(m)}</text></g>`).join("") +
      n.inst.map((m, i) => `${item("in", m, `${m} instrument`)}<circle cx="${x + 18 + i * 40}" cy="${y + h - 14}" r="17"/><text x="${x + 18 + i * 40}" y="${y + h - 11}" text-anchor="middle" class="it">${esc(m)}</text><title>${esc(m)}</title></g>`).join("") + `</g>`);
  }

  const rows = Object.entries(d.tagTable).filter(([f, r]) => visible(r.kks));
  const w = Math.max(PAD * 2 + (Math.max(...col.values(), 0) + 1) * (W + GAPX) - GAPX, 560);
  let h = Math.max(...colY.filter(Boolean), PAD + 80) + 10;
  if (rows.length) {
    parts.push(`<g class="tt"><text x="${PAD}" y="${h + 14}" class="tg">Tag table (typical)</text>` + rows.map(([f, r], i) =>
      `<text x="${PAD}" y="${h + 34 + i * 16}" data-tag="${esc(f)}" tabindex="0" role="button" aria-label="${esc(f)} filter">${esc(f)}  ${esc(r.kks)}  in ${esc(r.inlet)}  out ${esc(r.outlet)}${r.filterToWaste ? "  filter-to-waste" : ""}</text>`).join("") + `</g>`);
    h += 44 + rows.length * 16;
  }
  if (legend.length) { parts.push(`<text x="${PAD}" y="${h + 14}" class="cl">Instruments: ${esc(legend.join(", "))}</text>`); h += 24; }
  const m = d.meta;
  parts.push(`<g class="tb"><rect x="${w - 300}" y="${h + 6}" width="${300 - PAD / 2}" height="44"/><text x="${w - 290}" y="${h + 24}" class="tg">${esc(m.Number)} rev ${esc(m.Revision)}</text><text x="${w - 290}" y="${h + 40}" class="cl">${esc(m.Title)} · synthetic</text></g>`);
  h += 60;

  // an inline <style> in HTML applies to the whole page, so every rule is scoped to .pid
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" class="pid" role="group" aria-label="${esc(m.Number)} ${esc(m.Title)}">` +
    `<style>.pid{background:#0b2545}.pid path,.pid rect,.pid circle{fill:none;stroke:#cfe3ff;stroke-width:1.4}.pid .off path{stroke-dasharray:4 3}.pid text{fill:#cfe3ff;font:11px ui-monospace,monospace}.pid .tg{font-weight:700;font-size:12px}.pid .cl,.pid .lt{fill:#8fb3e0;font-size:10px}.pid .it{font-size:8px}.pid .eq rect{fill:#0f2e57}.pid .eq{cursor:pointer}.pid .eq:focus{outline:none}.pid .eq:focus>rect,.pid .eq:focus>path{stroke-dasharray:3 2;stroke-width:2.4}.pid .m:focus text{text-decoration:underline}.pid .up>rect,.pid .up>path{stroke:#fbbf24;stroke-width:2.6}.pid .up text{fill:#fbbf24}.pid .dn>rect,.pid .dn>path{stroke:#22d3ee;stroke-width:2.6}.pid .dn text{fill:#22d3ee}.pid .sel>rect,.pid .sel>path{stroke:#fff;stroke-width:3}.pid .sel text{fill:#fff}</style>` +
    `<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" style="fill:#cfe3ff;stroke:none"/></marker></defs>${parts.join("")}</svg>`;
  // what was drawn as a selectable plant item: equipment, its machines, off-sheet ends (not instruments or table rows)
  const drawn = [...nodes.keys(), ...[...nodes.values()].flatMap((n) => n.machines)];
  return { number: m.Number, rev: m.Revision, title: m.Title, svg, drawn };
}
