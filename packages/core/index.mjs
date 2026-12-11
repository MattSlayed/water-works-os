// The public core surface, by name. Deep imports (`@novatek/core/<file>.mjs`) still reach everything else.
export { ACTIONS, VERIFIERS, UNITS, AGENT_SPECS, AGENT_LOGIC, GRAPH_TOOLS, HARD_CONSTRAINTS, FUNCTIONS, HOOKS, HAZARD_COMPETENCE, TRADE_FOR, SITE, ROUTES, SCHEDULES, PROFILES, def, LEVELS, register } from "./registry.mjs";
export { loadExtensions, loadModules, satisfies, MODULES } from "./host.mjs";
export { CORE_VERSION } from "./version.mjs";
export { createOntology, rank, CLEARANCES, PEOPLE } from "./ontology.mjs";
export { createAudit, AUDIT_VERSION } from "./audit.mjs";
export { checkWrite, specFor, specId, specFromManifest, hardIds, statementSentences, expectedEffect, approverRole, proposalAsks, answersFor, releasedFor } from "./harness.mjs";
export { roleOf, neededLevel, procedureLevel } from "./roles.mjs";
export { createActionService, REASON_CODES } from "./actions.mjs";
export { createRuntime } from "./runtime.mjs";
export { createTelemetry } from "./telemetry.mjs";
export { actionIds, nextId, reconcileGrants } from "./base-ops/write.mjs";
export { NOT_WRITTEN, sourceOrSilence, proofsOf, competenceCheck, competenceCounts, verifiedIso, pointIso, isolationOf, permitExpired, assetIsolation, projectIsolation, jobIsolation, coveringPermits, expiredPermits, qualifies, grantable } from "./base-ops/functions.mjs";
export { createMemoryBackend } from "./kg/backend-memory.mjs";
export { createAtlasBackend } from "./kg/backend-atlas.mjs";
export { toolsFor, unnamer, withholder, forClaude, viewFor } from "./kg/privacy.mjs";
