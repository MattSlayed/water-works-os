// Scene analysis over Riverbend Dam (Region design §5): baselines, bands and grids for the telemetry window, water
// indices that are indices — never NTU or µg/L. The synthetic scenes themselves are the pack's (@novatek/pack-water/scenes.mjs).
import { toLocal, toLonLat } from "@novatek/pack-water/layout.mjs";
import { REGION } from "@novatek/pack-water/region.mjs";
import { AOIS, hash, r4, baseline } from "@novatek/pack-water/scenes.mjs";
import { within } from "./functions.mjs";

export { baseline, usableCloud } from "@novatek/pack-water/scenes.mjs";

export function bandOf(value, base) {
  if (!base || !base.std || !Number.isFinite(value)) return "unknown";
  const z = (value - base.mean) / base.std;
  return z > 3 ? "high" : z > 2 ? "raised" : "normal";
}

const ring = (id) => REGION.find((r) => r.id === id).geometry;
// The banded grid over the dam for one scene in the telemetry window (history scenes carry statistics only).
export function sceneGrid(scene, index = "ndti", cellM = 60, scenes = []) {
  if (!scene || !scene.inWindow || (scene.mission === "S1") !== (index === "vv")) return null;
  const dam = ring("AOI-DAM"), pts = dam.coordinates[0].map(toLocal), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const areaOf = (ll) => (within(ll, ring("AOI-INFLOW")) ? "AOI-INFLOW" : within(ll, ring("AOI-INTAKE")) ? "AOI-INTAKE" : "AOI-DAM");
  const bases = Object.fromEntries(AOIS.map((a) => [a, baseline(scenes, a, index, scene.acquiredAt)]));
  const cells = [], band = [];
  for (let x = Math.min(...xs) + cellM / 2; x < Math.max(...xs); x += cellM) {
    for (let y = Math.min(...ys) + cellM / 2; y < Math.max(...ys); y += cellM) {
      const ll = toLonLat([x, y]);
      if (!within(ll, dam)) continue;
      const a = areaOf(ll), st = scene.stats[a][index], b = bases[a];
      const v = st.mean + (hash(`${scene.id}|${x}|${y}`, 1) * 2 - 1) * 0.25 * (b ? b.std : st.std);
      cells.push([Math.round(ll[0] * 1e6) / 1e6, Math.round(ll[1] * 1e6) / 1e6, r4(v)]);
      band.push(scene.usable[a] ? bandOf(v, b) : "unknown");
    }
  }
  return { sceneId: scene.id, index, cellM, cells, band, usable: Object.values(scene.usable).some(Boolean), note: "index, not calibrated" };
}
