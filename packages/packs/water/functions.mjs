// The Water pack's pure functions, which agents reach through ctx.fn(name): filter breakthrough risk, storage hours and
// the analyser test.
import { clamp01, mean, tail, slope } from "@novatek/core/stats.mjs";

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
