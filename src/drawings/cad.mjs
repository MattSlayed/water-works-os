// A DXF drawing of the released model (GA, hydraulic profile) as an SVG for the board's CAD card (plan 2b.7): black on
// white, every style rule scoped to .pid.cad. Coordinates are site metres (x east, y south), so y is drawn as given.
// visible(tag) prunes to the viewer: a hidden structure goes with its outline, a hidden machine or level is left out.
// clip(points) returns the parts of a polyline outside hidden zones (the server passes clipPath over hiddenRects).
// Structures, machines and levels carry data-tag (pipes data-line), so Show on board and selection can mark them.
import { parseDxf } from "@novatek/core/ingest/dxf.mjs";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const r2 = (n) => Math.round(n * 100) / 100;
const item = (cls, tag, label) => `<g class="${cls}" data-tag="${esc(tag)}" tabindex="0" role="button" aria-label="${esc(label)}">`;
const path = (pts, closed) => `M${pts.map(([x, y]) => `${r2(x)} ${r2(y)}`).join("L")}${closed ? "z" : ""}`;
const FONT = 3, PAD = 12;

export function cadSvg(text, { visible = () => true, clip = (pts) => [pts] } = {}) {
  const d = parseDxf(text), parts = [], seen = [], drawn = [];
  const at = (x, y, r = 0) => seen.push([x - r, y - r], [x + r, y + r]);
  const title = d.inserts.find((i) => i.block === "TITLE")?.attribs || {};
  const structs = d.inserts.filter((i) => i.block === "STRUCT");
  // an outline is its structure's when the structure's insert sits at the outline's centre
  const ownerAt = ([x, y]) => structs.find((s) => Math.abs(s.at[0] - x) < 0.05 && Math.abs(s.at[1] - y) < 0.05);
  const outlines = new Map();
  for (const e of d.entities) {
    if (e.type === "CIRCLE") {
      const o = ownerAt(e.centre);
      if (o) outlines.set(o, `<circle cx="${r2(e.centre[0])}" cy="${r2(e.centre[1])}" r="${r2(e.radius)}"/>`);
      // shortcut: a circle with no structure at its centre is left out (none in the drawing set); clip it if one appears
      if (o && visible(o.attribs.TAG)) at(...e.centre, e.radius);
    } else if (e.type === "LWPOLYLINE") {
      const n = e.points.length, c = [e.points.reduce((s, p) => s + p[0], 0) / n, e.points.reduce((s, p) => s + p[1], 0) / n];
      const o = e.closed && ["EQUIP", "BUILDING"].includes(e.layer) ? ownerAt(c) : null;
      if (o) { outlines.set(o, `<path d="${path(e.points, true)}"/>`); if (visible(o.attribs.TAG)) e.points.forEach((p) => at(...p)); continue; }
      const pieces = clip(e.closed ? [...e.points, e.points[0]] : e.points);
      if (!pieces.length) continue;
      pieces.flat().forEach((p) => at(p[0], p[1]));
      const cls = { PIPE: "pp", CHANNEL: "ch" }[e.layer] || "rd", d2 = pieces.map((p) => path(p)).join("");
      parts.push(e.tag ? `<g class="ln ${cls}" data-line="${esc(e.tag)}"><path d="${d2}"/><title>${esc(e.tag)} (${esc(e.layer.toLowerCase())})</title></g>` : `<g class="${cls}"><path d="${d2}"/></g>`);
    }
  }
  for (const s of structs) {
    const t = s.attribs.TAG;
    if (!visible(t)) continue;
    const [x, y] = s.at, machines = d.inserts.filter((m) => m.block === "MACHINE" && m.attribs.STRUCT === t && visible(m.attribs.TAG));
    at(x, y);
    drawn.push(t);
    parts.push(`${item("st", t, `${t} ${String(s.attribs.KIND || "").replace(/_/g, " ")}`)}${outlines.get(s) || ""}<text x="${r2(x)}" y="${r2(y)}" text-anchor="middle">${esc(t)}</text></g>` +
      machines.map((m, k) => {
        const mx = x + Number(m.attribs.OX || 0), my = y + Number(m.attribs.OY || 0);
        drawn.push(m.attribs.TAG);
        return `${item("mc", m.attribs.TAG, `${m.attribs.TAG} machine in ${t}`)}<circle cx="${r2(mx)}" cy="${r2(my)}" r="0.8"/><text x="${r2(x)}" y="${r2(y + FONT * (k + 1.2))}" text-anchor="middle" class="sm">${esc(m.attribs.TAG)}</text></g>`;
      }).join(""));
  }
  for (const l of d.inserts.filter((i) => i.block === "LEVEL" && visible(i.attribs.TAG))) {
    const [x, y] = l.at, t = l.attribs.TAG;
    at(x, y);
    drawn.push(t);
    parts.push(`${item("lv", t, `${t} levels`)}<path d="M${r2(x - 1.5)} ${r2(y)}h3M${r2(x)} ${r2(y - 1.5)}v3"/><text x="${r2(x + 2)}" y="${r2(y)}">${esc(t)}</text>` +
      `<text x="${r2(x + 2)}" y="${r2(y + FONT)}" class="sm">TWL ${esc(l.attribs.TWL)} · floor ${esc(l.attribs.FLOOR)}</text></g>`);
  }
  const tb = d.inserts.find((i) => i.block === "TITLE");
  if (tb) { at(...tb.at); parts.push(`<text x="${r2(tb.at[0])}" y="${r2(tb.at[1])}" class="tb">${esc(title.DWGNO)} rev ${esc(title.REV)} · ${esc(title.TITLE)} · synthetic</text>`); }

  const xs = seen.map((p) => p[0]), ys = seen.map((p) => p[1]);
  const [x0, y0] = xs.length ? [Math.min(...xs) - PAD, Math.min(...ys) - PAD] : [0, 0];
  const [w, h] = xs.length ? [Math.max(...xs) - x0 + PAD, Math.max(...ys) - y0 + PAD] : [100, 100];
  // an inline <style> in HTML applies to the whole page, so every rule is scoped to .pid.cad; strokes stay 1.2 px at any scale
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r2(x0)} ${r2(y0)} ${r2(w)} ${r2(h)}" class="pid cad" role="group" aria-label="${esc(title.DWGNO)} ${esc(title.TITLE)}">` +
    `<style>.pid.cad{background:#ffffff}.pid.cad path,.pid.cad circle{fill:none;stroke:#111827;stroke-width:1.2px;vector-effect:non-scaling-stroke}` +
    `.pid.cad .ch path{stroke-width:2.4px}.pid.cad .rd path{stroke:#6b7280}.pid.cad text{fill:#111827;font:${FONT}px ui-sans-serif,system-ui,sans-serif}` +
    `.pid.cad .sm{font-size:${FONT * 0.8}px;fill:#374151}.pid.cad .tb{font-weight:700;font-size:${FONT * 1.4}px}.pid.cad [data-tag]{cursor:pointer}` +
    `.pid.cad .sel path,.pid.cad .sel circle{stroke:#1d4ed8;stroke-width:3px}.pid.cad .sel text{fill:#1d4ed8;font-weight:700;text-decoration:underline}` +
    `.pid.cad [data-tag]:focus{outline:none}.pid.cad [data-tag]:focus text{text-decoration:underline}</style>${parts.join("")}</svg>`;
  return { number: title.DWGNO, rev: title.REV, title: title.TITLE, svg, drawn };
}
