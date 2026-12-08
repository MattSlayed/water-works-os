// Unified namespace (ISA-95) topics for the plant's signals, derived from the ontology so they never drift from it.
// Path: site / area (zone code) / unit (asset position tag, remote site or process unit) / signal tag, e.g.
// Site/Z01/P-101A/VT-101. Codes are used verbatim: they are what is on the drawings, and they do not change when a
// name is reworded. For Sparkplug B the same four parts are group / edge node / device / metric.
// shortcut: telemetry only (Sensors); add events and setpoints when a real source publishes them.

const VALID = /^[A-Za-z0-9._-]+$/; // no MQTT wildcards (+ #), separators or spaces inside a segment

export function unsTopic(ont, sensor) {
  const site = ont.list("Site")[0], asset = sensor.assetId && ont.get(sensor.assetId), owner = asset || ont.get(sensor.processUnitId);
  const unit = asset ? asset.positionTag : sensor.processUnitId;
  // the area is the unit's, so a unit sits in one place (a unit's MCC room may be its own clearance zone, not its own area)
  const zone = ont.get((owner && owner.zoneId) || sensor.zoneId);
  const parts = [site && site.name.split(" ")[0], zone && zone.code, unit, sensor.tag];
  if (!parts.every((p) => p && VALID.test(p))) throw new Error(`${sensor.id}: no valid UNS path (${parts.join("/")})`);
  return parts.join("/");
}

// sensor id -> topic, for every Sensor in the ontology
export const unsTopics = (ont) => Object.fromEntries(ont.list("Sensor").map((s) => [s.id, unsTopic(ont, s)]));
