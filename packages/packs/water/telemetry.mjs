// The Water pack's telemetry model: base profiles, the profile key and the fault scenarios. packages/core/telemetry.mjs runs them.

// base value, noise amplitude, diurnal amplitude by sensor key and asset template
export const PROFILE = {
  "centrifugal_pump:vib_de": [2.2, 0.15, 0.1], "centrifugal_pump:temp_de": [58, 0.6, 2], "centrifugal_pump:current": [290, 4, 10], "centrifugal_pump:flow": [30, 0.6, 3],
  "blower:vib": [3, 0.2, 0], "blower:temp_dis": [80, 1, 2], "blower:press": [55, 1, 0],
  "dosing_pump:flow": [180, 3, 15], "dosing_pump:press": [4, 0.1, 0.2], "dosing_pump:stroke": [60, 0.5, 0],
  "clarifier_drive:torque": [35, 1.5, 3], "clarifier_drive:current": [9, 0.2, 0.3], "clarifier_drive:temp": [50, 0.5, 2],
  "filter:turb": [0.12, 0.015, 0], "filter:headloss": [0.8, 0.02, 0],
  "RAW-turb": [25, 1.5, 8], "RAW-flow": [110, 1.5, 6], "FW-turb": [0.15, 0.015, 0.02], "FIN-cl": [0.9, 0.03, 0.05],
  "FIN-ph": [7.9, 0.03, 0.05], "RES-1-level": [62, 0.4, 14], "RES-2-level": [58, 0.4, 14], "CLR-turb": [2.5, 0.2, 0.3], "OUT-flow": [108, 1.5, 12],
  // bulk line (Region design §4.2)
  "PS1-flow": [70, 1, 8], "PS1-press": [6.2, 0.05, 0.3], "PS1-state": [1, 0, 0], "PS2-flow": [45, 1, 6], "PS2-press": [5.4, 0.05, 0.3], "PS2-state": [1, 0, 0],
  "CR1-level": [70, 0.4, 6], "CR1-in": [62, 1, 4], "CR1-out": [45, 1, 8], "CR2-level": [62, 0.4, 3], "CR2-in": [24, 0.6, 2], "CR2-out": [25, 0.5, 2],
  "VC1-press": [5.8, 0.05, 0.3], "VC1-pos": [100, 0, 0], "VC2-press": [5.6, 0.05, 0.3], "VC2-pos": [100, 0, 0], "VC3-press": [5.2, 0.05, 0.3], "VC3-pos": [100, 0, 0]
};

// the PROFILE key: template and sensor key, rapid gravity filters by asset class, plant-level sensors by id
export const keyOf = (s, a) => {
  const tpl = a ? a.template || (a.assetClass === "Rapid gravity filter" ? "filter" : null) : null;
  return tpl ? `${tpl}:${s.key}` : s.id.replace("SEN-", "");
};

// The fault scenarios for one sensor, as a per-minute step (x, i, d, rand) => x, or null when none applies.
// It calls rand() in the same order as before the move, so the series are unchanged.
export function scenario(s, a) {
  const tag = a ? a.positionTag : null;
  const filterIdx = tag && /^F\d\d$/.test(tag) ? Number(tag.slice(1)) : 0;
  if (!filterIdx && tag !== "HLP-B" && tag !== "DP-2" && s.id !== "SEN-FW-turb" && s.id !== "SEN-RAW-turb") return null;
  return (x, i, d, rand) => {
    if (filterIdx) {
      // run-time sawtooth: each filter backwashes every 30 h, offset by filter number
      const phase = ((i / 60 + filterIdx * 2.5) % 30) / 30;
      if (s.key === "headloss") x = 0.6 + 1.4 * phase + (rand() - 0.5) * 0.04;
      if (s.key === "turb") x = 0.1 + 0.05 * phase * phase + (rand() - 0.5) * 0.02;
      if (tag === "F07" && d > 12) {
        const k = Math.min(1, (d - 12) / 2);
        if (s.key === "turb") x += 0.6 * k * k;
        if (s.key === "headloss") x = Math.max(x, 1.6 + 1.0 * k);
      }
    }
    if (tag === "HLP-B" && d > 9) {
      const k = Math.pow((d - 9) / 5, 1.6);
      if (s.key === "vib_de") x += 4.6 * k;
      if (s.key === "temp_de") x += 21 * k;
      if (s.key === "current") x += 12 * k;
    }
    if (tag === "DP-2" && d > 12 && s.key === "flow" && Math.floor(i / 47) % 5 === 0) x *= 0.35;
    if (s.id === "SEN-FW-turb" && d > 12) x += 0.05 * Math.min(1, (d - 12) / 2);
    // the storm plume reaches the intake on day 11.85 (Region design §5.3): a contributing cause, the filters absorb it
    if (s.id === "SEN-RAW-turb" && d >= 11.85) x += 65 * Math.min(1, (d - 11.85) / 0.6) * (d > 13 ? Math.exp(-(d - 13) / 2) : 1);
    return x;
  };
}
