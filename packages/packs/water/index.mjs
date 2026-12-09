import { HARD_CONSTRAINTS_WATER } from "./constraints.mjs";
import { HAZARD_COMPETENCE_WATER, TRADE_FOR, jobCompetence } from "./competence.mjs";
import { WATER_AGENTS } from "./agents.mjs";
import { WATER_ACTIONS } from "./actions.mjs";
import { breakthroughRisk, storageHours, isAnalyser, travelWindow } from "./functions.mjs";
import { generateWorks } from "./generate.mjs";
import { seedKg } from "./kg/seed.mjs";
import { ZONES, GEOREF } from "./layout.mjs";
import { PROFILE, keyOf, scenario } from "./telemetry.mjs";
import { WORKS_MAILBOX, DOSE_SHEET, mailOf, MEASURES, UNITS } from "./connectors/engineering.mjs";
import { EXECUTIVE } from "./executive.mjs";

export default {
  id: "water", version: "1.0.0", synthetic: true,
  provides: ["processGraph", "layout", "region", "scenes", "procedures", "faultTrees", "designBasis", "specSources"],
  site: { name: "Riverbend", managerRole: "works_manager", title: "Riverbend water works", areas: ZONES, origin: GEOREF.origin },
  seed: generateWorks, seedKg, functions: { breakthroughRisk, storageHours, isAnalyser, travelWindow },
  tradeFor: TRADE_FOR, hazardCompetence: HAZARD_COMPETENCE_WATER, hooks: { jobCompetence },
  hardConstraints: HARD_CONSTRAINTS_WATER,
  // who may verify an isolation (G2 review round 2), beside supervisor clearance
  verifiers: ["shift_supervisor", "safety_officer", "reliability_engineer", "works_manager"],
  units: ["ml\/d", "ntu"], actions: WATER_ACTIONS, agents: WATER_AGENTS,
  telemetry: { id: "water", profile: PROFILE, keyOf, scenario },
  // each module's settings for this site, keyed by module id
  profiles: { specs: { mailbox: WORKS_MAILBOX, mailOf, sheet: { range: DOSE_SHEET, measure: "delivery" }, measures: MEASURES, units: UNITS },
    // what flows, the source sensor, the unit with a duty cycle (back-washed every 30 h) and the storm plume behind the intake
    "root-cause": { carrier: "water", carried: /-(turb|headloss)$/,
      source: { sensorId: "SEN-RAW-turb", label: "Raw-water turbidity", rise: "Raw-water turbidity rise", note: "raw-water turbidity", baselineMin: 1440, periodMin: 1440 },
      cycle: { assetClass: "Rapid gravity filter", sensorOf: (asset) => `SEN-${asset.positionTag}-headloss`, baselineMin: 2880, periodMin: 1800 },
      plume: { kind: "plume", label: (area, status) => `Storm plume in the ${area} (${status})` } },
    "command-centre": EXECUTIVE },
  dataDir: new URL("./data/", import.meta.url), drawings: new URL("./data/drawings/", import.meta.url), evalQuestions: new URL("./data/eval-questions.json", import.meta.url)
};
