import { HARD_CONSTRAINTS_WATER } from "./constraints.mjs";
import { HAZARD_COMPETENCE_WATER, TRADE_FOR, jobCompetence } from "./competence.mjs";
import { WATER_AGENTS } from "./agents.mjs";

export default {
  id: "water", version: "1.0.0", synthetic: true, provides: [], units: ["ml\/d", "ntu"],
  site: { name: "Riverbend", title: "Riverbend water works" },
  hardConstraints: HARD_CONSTRAINTS_WATER, hazardCompetence: HAZARD_COMPETENCE_WATER, tradeFor: TRADE_FOR, agents: WATER_AGENTS,
  hooks: { jobCompetence },
  dataDir: new URL("./data/", import.meta.url), drawings: new URL("./data/drawings/", import.meta.url), evalQuestions: new URL("./data/eval-questions.json", import.meta.url),
  // who may verify an isolation (G2 review round 2), beside supervisor clearance
  verifiers: ["shift_supervisor", "safety_officer", "reliability_engineer", "works_manager"]
};
