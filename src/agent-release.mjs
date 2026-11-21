// Agent releases: an agent's adjustable settings and skill text as versioned, human-released KG objects (AgentRelease),
// modelled on ContextPack. A run reads its setting through ctx.param; with no released version the default applies.
import { createHash } from "node:crypto";

// The settings a release may adjust, with the bounds a proposal must stay inside. min is today's behaviour: never looser.
// Why a person overrode a proposal; a fixed list so the replay later can group them.
export const REASON_CODES = ["already-requested", "not-needed-yet", "sensor-wrong", "other"];

export const SETTINGS = {
  "Process Watch": { backwashMinRisk: { default: 0.35, min: 0.35, max: 0.60, unit: "breakthrough risk", label: "Propose a backwash at or above" } }
};

export const V1_SKILL = {
  "Process Watch": `# Process Watch

Watch each rapid gravity filter's turbidity and headloss for breakthrough risk.

- Raise an alert when the risk reaches 0.35 and no alert is already active on that filter.
- Propose a backwash when the risk reaches the released backwashMinRisk (0.35 in v1).
- Never write to the control system: the backwash is a proposal for a person to approve.
`
};

const canon = (v) => Array.isArray(v) ? `[${v.map(canon)}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)}}` : JSON.stringify(v ?? null);
export const releaseHash = ({ agent, version, skill, params }) => createHash("sha256").update(canon({ agent, version, skill, params })).digest("hex");

export const releasedFor = (ont, agent) => ont.list("AgentRelease", (r) => r.agent === agent && r.state === "released").sort((a, b) => b.version - a.version)[0] || null;

export const paramOf = (ont, agent, name) => releasedFor(ont, agent)?.params?.[name] ?? SETTINGS[agent][name].default;

// Seeds v1 for every agent with settings, from today's defaults; safe to run on every boot (idempotent).
export function ensureReleases(ont, nowIso) {
  const made = [];
  for (const [agent, settings] of Object.entries(SETTINGS)) {
    const id = `AGR-${agent.toLowerCase().replace(/\W+/g, "-")}-v1`;
    if (ont.get(id)) continue;
    const skill = V1_SKILL[agent], params = Object.fromEntries(Object.entries(settings).map(([k, s]) => [k, s.default]));
    ont.upsert({ id, type: "AgentRelease", agent, version: 1, state: "released", skill, params, basedOn: null, proposedBy: null, proposedRole: null, releasedBy: "P-001", reason: "Initial release: today's behaviour",
      evidence: [], tests: null, hash: releaseHash({ agent, version: 1, skill, params }), minClearance: "engineer", created: nowIso, releasedAt: nowIso,
      prov: { source: "CONFIG", source_uri: `synth://config/${id}`, source_version: "v1", extracted_at: nowIso, confidence: 1 } });
    made.push(id);
  }
  return made;
}
