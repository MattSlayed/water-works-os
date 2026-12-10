// The executive overview's tiles (#/overview): pure render helpers like render.js, so node --test can load them. The
// page passes esc; app.js wires the period, the twin and the assistant. A band is always a word, never colour alone.
import { controlPill, controlLegendHtml } from "./render.js";
export const BAND_WORD = { on: "On target", slight: "Slight deviation", out: "Out of spec" };
const BAND_PILL = { on: "met", slight: "watch", out: "alarm" };
const SEV_DOT = { critical: "red", high: "red", medium: "amber", low: "green" };
const when = (iso) => (iso ? String(iso).slice(5, 16).replace("T", " ") : "");
const bandPill = (b, esc) => `<span class="pill ${b ? BAND_PILL[b] : "noted"}">${esc(BAND_WORD[b] || "No data")}</span>`;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

// A linear red/amber/green gauge with a target tick and a value marker. The band edges follow the server's rule:
// r = value/target (target/value when lower is better); r >= on is on target, r >= slight a slight deviation.
export function gaugeSvg(k, esc) {
  if (k.value == null || !k.target) return "";
  const lower = k.better === "lower", [a, b] = lower ? [k.target / k.bands.on, k.target / k.bands.slight] : [k.target * k.bands.slight, k.target * k.bands.on];
  const max = Math.max(k.value, k.target, b) * 1.15, x = (v) => (4 + (Math.min(v, max) / max) * 192).toFixed(1);
  const zones = lower ? [["on", 0, a], ["slight", a, b], ["out", b, max]] : [["out", 0, a], ["slight", a, b], ["on", b, max]];
  const said = `${k.label} ${k.value} ${k.unit}, ${lower ? `target ${k.target} ${k.unit} or less` : `${Math.round((k.value / k.target) * 100)}% of target`}, ${(BAND_WORD[k.band] || "no band").toLowerCase()}`;
  return `<svg class="gauge" viewBox="0 0 200 18" role="img" aria-label="${esc(said)}">${zones.map(([z, from, to]) => `<rect class="b-${z}" x="${x(from)}" y="8" width="${(x(to) - x(from)).toFixed(1)}" height="3"/>`).join("")}<line class="tgt" x1="${x(k.target)}" x2="${x(k.target)}" y1="2" y2="17"/><circle class="val" cx="${x(k.value)}" cy="9.5" r="4.5"/></svg>`;
}

export function kpiHtml(k, esc) {
  const d = k.delta, dir = d && (d.pct > 0 ? ["▲", "up"] : d.pct < 0 ? ["▼", "down"] : null);
  const delta = d ? `${dir ? `<span aria-hidden="true">${dir[0]}</span> ${dir[1]} ${Math.abs(d.pct)}%` : "no change"} vs ${esc(d.vs)}` : "";
  return `<article class="kpi b-${esc(k.band || "none")}"><div class="row"><h3>${esc(k.label)}</h3>${k.synthetic ? `<span class="pill noted">synthetic</span>` : ""}</div>
    ${k.value != null ? `<p class="big"><b>${esc(k.value)}</b> ${esc(k.unit)}</p>${gaugeSvg(k, esc)}` : `<p class="big"><b>No data</b></p>`}
    <p class="row">${k.band ? bandPill(k.band, esc) : ""}${k.target != null ? `<span class="meta">target ${esc(k.target)} ${esc(k.unit)}${k.better === "lower" ? " or less" : ""}</span>` : ""}</p>
    <p class="meta">${[delta, `updated ${when(k.updatedAt)}`].filter(Boolean).join(" · ")}</p>${k.note ? `<p class="meta">${esc(k.note)}</p>` : ""}</article>`;
}

// the process stages as the console's train tiles, each with its band word and why
export const chainHtml = (chain, esc) => `<div class="train">${chain.map((s) => `<div class="stage b-${esc(s.band || "none")}"><h3>${esc(s.name)}</h3>${bandPill(s.band, esc)}<span class="meta">${esc(s.why)}</span></div>`).join("")}</div>`;

// the strip above the list: the period's throughput in words, then how each figure is counted
const stripHtml = (t, esc) => `<p class="meta tput">${esc(`${t.label}: ${t.generated} generated · ${t.assigned} assigned · ${t.resolved} resolved · ${t.medianHours == null ? "no resolution time yet" : `median ${t.medianHours} h to resolve`}`)}</p>
    <p class="meta tput">${esc(`Open now: ${t.open.critical} critical · ${t.open.high} high · ${t.open.medium} medium · ${t.open.low} low alerts · ${plural(t.open.proposals, "proposal")} (no priority set)`)}</p>
    <details><summary>How these are counted</summary><p class="meta">Generated: proposals made and alerts raised in the period. Assigned: of those, proposals with a named approver and alerts acknowledged or with a work order raised from them. Resolved: proposals decided and alerts resolved in the period, timed from when each was made. Seeded demo history is left out.</p></details>`;

export function recsHtml(r, esc) {
  const c = r.counts, items = r.items.map((x) => `<li><div class="row"><span><span class="dot ${SEV_DOT[x.severity] || ""}" aria-hidden="true"></span><a href="${esc(x.href)}">${x.tag ? `${esc(x.tag)} · ` : ""}${esc(x.title)}</a></span><span class="pill ${x.severity === "critical" ? "high" : esc(x.severity)}">${esc(x.severity)}</span></div>
    <div class="meta">${x.kind === "proposal" ? "Proposal" : "Alert"} · ${esc(x.line)}${x.at ? ` · ${when(x.at)}` : ""} · ${controlPill(x.kind === "proposal" ? "approves" : "decides", esc)}</div>${x.tag ? `<div class="meta">${x.consequence ? esc(`Consequence ${x.consequence.label} · ${x.consequence.supply} · ${x.consequence.storageHours} h storage`) : "Consequence: not enough data"}</div>` : ""}${x.timeToLimit ? `<div class="meta">${esc(`${x.timeToLimit.hours < 1 ? "Under 1 h" : `About ${x.timeToLimit.hours} h`} to the ${x.timeToLimit.name} limit (${x.timeToLimit.limit} ${x.timeToLimit.unit}): an estimate, a straight line over the last ${x.timeToLimit.windowH} h`)}</div>` : ""}</li>`).join("");
  return `<div class="row"><h2>Recommendations</h2><a href="#/proposals">Review all</a></div><p class="meta">${plural(c.proposals, "proposal")} · ${plural(c.alerts, "alert")} · ${c.mine} for you to decide</p>${r.throughput ? stripHtml(r.throughput, esc) : ""}
    <ul class="list">${items || `<li class="empty">Nothing needs a decision.</li>`}</ul>${controlLegendHtml(esc)}`;
}
