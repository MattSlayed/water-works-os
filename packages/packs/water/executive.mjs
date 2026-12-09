// The executive overview's settings for Riverbend (profiles["command-centre"]): labels, targets and the demo figures the works
// has no record of (a production budget, January to September, an energy estimate, safety incidents). All synthetic.
// Incidents name no person and stay out of the ontology, so the seed, the KG and the context-pack hash are unchanged.
const MONTHS = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
const byMonth = (xs) => Object.fromEntries(MONTHS.map((m, i) => [m, xs[i]]));

export const EXECUTIVE = {
  synthetic: true, label: "Demo data (synthetic)",
  disclosure: "Demo data (synthetic): the production budget, figures before October, the energy estimate and the safety incidents.",
  output: {
    label: "Water produced", unit: "ML", sensorId: "SEN-OUT-flow", basis: "Outgoing flow meter, with demo figures before October",
    budgetPerDay: [112, 112, 108, 102, 98, 95, 95, 98, 100, 105, 108, 112], // ML/d, January to December
    actualMl: byMonth([3420, 3150, 3290, 3075, 2990, 2870, 2900, 3010, 3040]),
    bands: { on: 0.98, slight: 0.92 }
  },
  energy: {
    label: "Energy per ML", unit: "kWh/ML", key: "current", volts: 400, pf: 0.85, target: 340, better: "lower",
    basis: "Estimated from the motor currents at 400 V and power factor 0.85",
    note: "Estimate. There is no energy meter.",
    monthlyMwh: byMonth([1170, 1085, 1135, 1050, 1030, 990, 1005, 1040, 1050]),
    bands: { on: 0.99, slight: 0.95 } // a 2 % rise in energy per ML is worth a look
  },
  quality: { label: "Samples compliant", unit: "%", target: 99, basis: "Final water lab samples", bands: { on: 0.99, slight: 0.95 } },
  availability: { label: "Critical assets up", unit: "%", criticality: "A", up: ["running", "standby", "in service"], target: 95, basis: "Criticality A assets running, on standby or in service" },
  safety: {
    label: "Days without a lost-time injury", unit: "days", target: 100, basis: "Safety incident log",
    incidents: [
      { date: "2026-02-11", kind: "first aid", note: "Cut hand on a valve handwheel" },
      { date: "2026-03-24", kind: "recordable", note: "Sprained ankle on wet stairs at the clarifiers" },
      { date: "2026-05-18", kind: "first aid", note: "Splash to the eye at the lab sink, rinsed at once" },
      { date: "2026-07-03", kind: "lost time", note: "Back strain lifting a pump coupling" },
      { date: "2026-08-27", kind: "recordable", note: "Finger caught in a filter gallery gate" },
      { date: "2026-09-30", kind: "first aid", note: "Insect sting on the outfall path" }
    ]
  }
};
