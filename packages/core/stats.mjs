// Small number helpers over plain arrays. Not functions agents reach through ctx.fn: import them where needed.
export const clamp01 = (x) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));
export const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
export const std = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
export const tail = (a, f = 0.1) => a.slice(-Math.max(1, Math.floor(a.length * f)));
export const head = (a, f = 0.1) => a.slice(0, Math.max(1, Math.floor(a.length * f)));
export const slope = (a) => {
  const n = a.length;
  if (n < 2) return 0;
  const mx = (n - 1) / 2, my = mean(a);
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (i - mx) * (a[i] - my); den += (i - mx) ** 2; }
  return num / den;
};
export const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
