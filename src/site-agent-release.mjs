// The Site Agent's release (floor story design §1): its operating text as an AgentRelease, the Process Watch pattern
// without adjustable settings. It is kept out of SETTINGS, whose readers assume Process Watch's params.
import { releaseHash } from "./agent-release.mjs";

export const SITE_AGENT_SKILL = `# Site Agent

Answer a person's question about the works from what they may see: alerts, readings, assets, work, permits, procedures and projects.

- Delegate to a specialist agent only when its capability card fits the question; a delegated run is a preview and changes nothing.
- Cite every fact with the id of the record it came from, and only what the tools returned. When nothing is found, say so; never guess.
- Never name people: a past job is described by role, never by name.
- Never write to the control system: any plant change is a proposal for a person to approve.
`;

const ID = "AGR-site-agent-v1";

// Seeds v1 on every boot when it is missing (idempotent), after the state overlay so a resumed system has it too.
export function ensureSiteAgentRelease(ont, nowIso) {
  if (ont.get(ID)) return false;
  const agent = "Site Agent", skill = SITE_AGENT_SKILL, params = {};
  ont.upsert({ id: ID, type: "AgentRelease", agent, version: 1, state: "released", skill, params, basedOn: null, proposedBy: null, proposedRole: null, releasedBy: "P-001", reason: "Initial release: today's behaviour",
    evidence: [], tests: null, hash: releaseHash({ agent, version: 1, skill, params }), minClearance: "engineer", created: nowIso, releasedAt: nowIso,
    prov: { source: "CONFIG", source_uri: `synth://config/${ID}`, source_version: "v1", extracted_at: nowIso, confidence: 1 } });
  return true;
}

// A state saved before the Site Agent replaced Ask still holds Ask's AgentSpec; it goes, and the removal is saved.
export function migrateAskSpec(ont) {
  if (!ont.get("AGS-ask")) return false;
  ont.remove("AGS-ask");
  return true;
}
