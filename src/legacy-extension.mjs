// Everything not core and not pack, as one extension, until Plan 2 moves it module by module.
import { LEGACY_ACTIONS } from "./actions-legacy.mjs";
import { LEGACY_AGENTS } from "./agents-legacy.mjs";
import * as F from "./functions.mjs";
import { signalsFor } from "./recommend.mjs";
import { pastJobs } from "./brief.mjs";
import { paramOf, closeBrokenSuggestions } from "./agent-release.mjs";
import { TEMPLATES } from "./templates.mjs";
import { manifestFromSpec } from "./studio.mjs";
import { safetyPack } from "./safety.mjs";
import { processEdges } from "./plant.mjs";

export default {
  id: "legacy", actions: LEGACY_ACTIONS, agents: LEGACY_AGENTS,
  functions: Object.fromEntries(Object.entries(F).filter(([, v]) => typeof v === "function")),
  // a studio agent is its statement plus its template's logic (agents design §6)
  hooks: { signalsFor, pastJobs, paramOf, safetyPack, afterResolve: closeBrokenSuggestions, processEdges, studioAgent: (hs) => (TEMPLATES[hs.template] ? { spec: manifestFromSpec(hs), logic: TEMPLATES[hs.template].run } : null) }
};
