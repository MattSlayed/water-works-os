// Synthetic historian: 1-minute series for every sensor, shaped by the pack's telemetry model, replayed against a plant clock.
// shortcut: series are precomputed in memory for the 14-day window; replace with a TimescaleDB-backed reader for a real site.

const MIN = 60000;

function hash(str, seed) {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Series are pure functions of (seed, sensor, asset state, window), so they are shared across systems.
const CACHE = new Map();

// model: the pack's profiles, profile key and fault scenarios (packages/packs/<id>/telemetry.mjs). The default gives zero series.
const NONE = { id: "none", profile: {}, keyOf: (s, a) => (a?.template ? `${a.template}:${s.key}` : s.id), scenario: () => null };

export function createTelemetry({ ont, seed = 7, start = "2026-10-01T00:00:00Z", minutes = 14 * 24 * 60, startCursorMin, model = NONE } = {}) {
  const t0 = Date.parse(start);
  const series = new Map();
  const sensors = ont.list("Sensor");
  const assetOf = (s) => (s.assetId ? ont.get(s.assetId) : null);
  const day = (i) => i / 1440;

  for (const s of sensors) {
    const a = assetOf(s);
    const key = model.keyOf(s, a);
    const [base, noise, diurnal] = model.profile[key] || [0, 0, 0];
    const ck = `${model.id}|${seed}|${start}|${minutes}|${s.id}|${a ? a.state : ""}`;
    if (CACHE.has(ck)) { series.set(s.id, CACHE.get(ck)); continue; }
    const rand = rng(hash(s.id, seed));
    const v = new Float32Array(minutes + 1);
    const off = a && (a.state === "standby" || a.state === "isolated");
    const step = model.scenario(s, a); // built once per sensor
    for (let i = 0; i <= minutes; i++) {
      const d = day(i);
      let x = base + (rand() - 0.5) * 2 * noise + diurnal * Math.sin(((d % 1) - 0.25) * 2 * Math.PI);
      if (off) x = s.key === "vib_de" || s.key === "vib" ? 0.3 + rand() * 0.1 : s.key.startsWith("temp") ? 24 + rand() : 0;
      if (step) x = step(x, i, d, rand);
      v[i] = Math.max(0, x);
    }
    series.set(s.id, v);
    CACHE.set(ck, v);
  }

  let cursor = startCursorMin ?? minutes - 18 * 60; // replay begins 18 h before the end of the window
  const round = (x) => Math.round(x * 1000) / 1000;
  return {
    start,
    minutes,
    end: new Date(t0 + minutes * MIN).toISOString(),
    now: () => new Date(t0 + cursor * MIN).toISOString(),
    cursor: () => cursor,
    // the plant clock runs on past the replay window; readings hold the last sample
    tick: (n = 1) => { cursor += Math.max(0, n); return cursor; },
    latest(id) {
      const v = series.get(id);
      if (!v) return null;
      const i = Math.min(cursor, v.length - 1);
      return { value: round(v[i]), at: new Date(t0 + i * MIN).toISOString(), quality: "good" };
    },
    history(id, n = 60) {
      const v = series.get(id);
      if (!v) return [];
      const end = Math.min(cursor, v.length - 1), from = Math.max(0, end - n + 1);
      return Array.from(v.subarray(from, end + 1), round);
    },
    // 1-minute points clipped to [fromIso, toIso], rounded like history()
    series(id, fromIso, toIso) {
      const v = series.get(id);
      if (!v) return [];
      const a = Math.max(0, Math.ceil((Date.parse(fromIso) - t0) / MIN)), b = Math.min(v.length - 1, Math.floor((Date.parse(toIso) - t0) / MIN));
      const out = [];
      for (let i = a; i <= b; i++) out.push({ t: new Date(t0 + i * MIN).toISOString(), v: round(v[i]) });
      return out;
    },
    sensorsFor: (objId) => sensors.filter((s) => s.assetId === objId || s.processUnitId === objId)
  };
}
