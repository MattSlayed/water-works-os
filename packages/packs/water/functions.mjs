// The Water pack's pure functions, which agents reach through ctx.fn(name): filter breakthrough risk, storage hours and
// the analyser test and the travel window.
import { clamp01, mean, tail, slope } from "@novatek/core/stats.mjs";
import { inflowTotal } from "@novatek/core/process-graph.mjs";
import { CAPACITY_MLD } from "./layout.mjs";

export function breakthroughRisk({ turbidity = [], headloss = [] }, limitNtu = 1.0, samplesPerHour = 60) {
  if (!turbidity.length) return { score: 0, hoursToLimit: null };
  const tLast = mean(tail(turbidity)), hLast = headloss.length ? mean(tail(headloss)) : 0;
  const score = Math.round(clamp01(0.6 * clamp01((tLast - 0.2) / 0.4) + 0.4 * clamp01((hLast - 1.8) / 0.8)) * 100) / 100;
  const s = slope(turbidity) * samplesPerHour;
  const hoursToLimit = s > 1e-4 ? Math.max(0, Math.round(((limitNtu - tLast) / s) * 10) / 10) : null;
  return { score, hoursToLimit };
}

export function storageHours({ levelPct, capacityMl, demandMlPerH }) {
  if (!demandMlPerH) return Infinity;
  return Math.round(((levelPct / 100) * capacityMl / demandMlPerH) * 10) / 10;
}

// An analyser whose calibration certificate the Blue Drop pack checks (REQ-BD-CAL); the job brief uses the same test.
export const isAnalyser = (s) => !!s.processUnitId && /turb|cl|ph/.test(s.key) && !s.id.startsWith("SEN-RAW");

// Residence-time classes [onset, tail] as multiples of t = V/(Q·share): T10 baffling factors after the EPA classes
// (clarifier 0.4, contact tank 0.5), a mixed flash-mix tank, staged flocculation, a filter's supernatant over a plug-flow
// bed, and the reservoir's exponential response (onset 0.1·t, tail 3·t). Unlisted structures are treated as plug flow.
const RTD = { flash_mix: [0.1, 2.3], flocculator: [0.3, 1.7], clarifier_circular: [0.4, 1.8], filter_bed: [0.2, 1.6], contact_tank: [0.5, 1.5], reservoir_covered: [0.1, 3] };
export function travelWindow(path, g, { flowMlD = CAPACITY_MLD, lagMin = 0 } = {}) {
  const Q = (flowMlD * 1000) / 24, speed = flowMlD / CAPACITY_MLD; // line velocity 1.0 m/s gravity, 2.0 m/s pumped, at design flow
  let on = 0, mean = 0, tl = 0;
  path.forEach((id, i) => {
    const e = i > 0 && (g.out.get(path[i - 1]) || []).find((x) => x.to === id);
    if (e && e.length) { const t = e.length / ((e.pumped ? 2 : 1) * speed) / 3600; on += t; mean += t; tl += t; }
    const n = g.nodes.get(id);
    if (n && n.type === "Structure" && n.volumeM3) {
      const thru = inflowTotal(g, id) || 1, t = n.volumeM3 / (Q * thru), [fo, ft] = RTD[n.kind] || [1, 1];
      on += fo * t; mean += t; tl += ft * t;
    }
  });
  const r = (h) => Math.round((h + lagMin / 60) * 100) / 100;
  return { onsetH: r(on), meanH: r(mean), tailH: r(tl), basis: `design volumes at Q=${flowMlD} ML/d (${Math.round(Q)} m³/h); onset and tail from residence-time classes; lines at 1.0 m/s gravity, 2.0 m/s pumped scaled to flow; sample lag ${lagMin} min` };
}