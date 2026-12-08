// The Water pack's pure functions, which agents reach through ctx.fn(name): filter breakthrough risk and storage hours.

const clamp01 = (x) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const tail = (a, f = 0.1) => a.slice(-Math.max(1, Math.floor(a.length * f)));
const slope = (a) => {
  const n = a.length;
  if (n < 2) return 0;
  const mx = (n - 1) / 2, my = mean(a);
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (i - mx) * (a[i] - my); den += (i - mx) ** 2; }
  return num / den;
};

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
