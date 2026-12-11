// Agent releases: an agent's adjustable settings and skill text as versioned, human-released KG objects (AgentRelease),
// modelled on ContextPack. A run reads its setting through ctx.param; with no released version the default applies.
import { createHash } from "node:crypto";
import { competenceCounts } from "./functions.mjs";
import { rank } from "@novatek/core/ontology.mjs";
import { unnamer } from "@novatek/core/kg/privacy.mjs";
import { releasedFor } from "@novatek/core/harness.mjs";

// The settings a release may adjust, with the bounds a proposal must stay inside. min is today's behaviour: never looser.
// Why a person overrode a proposal: the engine's fixed list (core), so the replay later can group them.
export { REASON_CODES } from "@novatek/core/actions.mjs";
// a role code as people read it ("works_manager" -> "Works manager"), the same rule as web/adapt.js roleLabel
export const roleLabel = (r) => { const s = String(r || "person").replace(/_/g, " "); return s[0].toUpperCase() + s.slice(1); };
export const REASON_LABELS = { "already-requested": "backwash already requested", "not-needed-yet": "not needed yet", "sensor-wrong": "sensor looks wrong", other: "other" };

export const SETTINGS = {
  "Process Watch": { backwashMinRisk: { default: 0.35, min: 0.35, max: 0.60, unit: "breakthrough risk", label: "Propose a backwash at or above" } }
};

export const V1_SKILL = {
  "Process Watch": `# Process Watch

Watch each rapid gravity filter's turbidity and headloss for breakthrough risk.

- Raise an alert when the risk reaches 0.35 and no alert is already active on that filter.
- Propose a backwash when the risk reaches the released backwashMinRisk (0.35 in v1).
- Never write to the control system: the backwash is a proposal for the process controller to approve.
`
};

// The skill's "propose a backwash" line, rebuilt from the setting so the text never says another number than the agent runs;
// the heading and every other rule stay. said: what the operators gave as their reason, when the Agent Steward drafts it.
const BACKWASH_LINE = /^- (?:At Riverbend, )?[Pp]ropose a backwash.*$/m;
export function skillFor(agent, base, params, said) {
  if (agent !== "Process Watch") return base;
  // the approving role is said once: an older text that never names it gets it on this line (fix wave 1, T5, B-9)
  const approver = /process controller/.test(base.replace(BACKWASH_LINE, "")) ? "" : ", for the process controller to approve";
  const line = `- At Riverbend, propose a backwash only at breakthrough risk ${params.backwashMinRisk} or above${approver}; the alert still fires at 0.35.${said ? ` Operators said: ${said}.` : ""}`;
  return BACKWASH_LINE.test(base) ? base.replace(BACKWASH_LINE, () => line) : `${base.trimEnd()}
${line}
`;
}

const canon = (v) => Array.isArray(v) ? `[${v.map(canon)}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)}}` : JSON.stringify(v ?? null);
export const releaseHash = ({ agent, version, skill, params }) => createHash("sha256").update(canon({ agent, version, skill, params })).digest("hex");

export { releasedFor };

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

// Replay: the people's resolved proposals as cases, and the settings that would have got every one of them right.
// Cases carry the resolver's role only, never an id or name. A proposal without a snapshot cannot be replayed.
export function casesFor(ont, agent, { sinceReleaseId } = {}) {
  const cases = [];
  let unreplayable = 0;
  if (!SETTINGS[agent]) return { cases, unreplayable };
  for (const p of ont.list("Proposal", (p) => p.actorId === agent && p.action === "request_setpoint_change" && ["approved", "edited", "rejected"].includes(p.state) && (!sinceReleaseId || p.releaseId === sinceReleaseId))) {
    if (!p.snapshot) { unreplayable++; continue; }
    const fb = ont.list("Feedback", (f) => f.targetId === p.id)[0];
    cases.push({ id: p.id, snapshot: p.snapshot, expect: p.state === "rejected" ? "hold" : "fire", reasonCode: fb?.reasonCode ?? null, reason: fb?.comment ?? null, role: ont.get(p.resolvedBy)?.role ?? null, at: p.resolvedAt ?? null });
  }
  return { cases, unreplayable };
}

// why a steward suggestion closed when a later decision broke it; the steward may then draft a fresh one (fix wave 2, U2)
export const STALE_SUGGESTION = "a new decision fails it";

export const firesUnder = (agent, snapshot, params) => agent === "Process Watch" && snapshot.risk >= params.backwashMinRisk;

export function replayCases(cases, agent, params) {
  const failed = cases.filter((c) => firesUnder(agent, c.snapshot, params) !== (c.expect === "fire")).map((c) => c.id);
  return { passed: cases.length - failed.length, failed, total: cases.length };
}

// a decision the steward's open suggestion now gets wrong closes it, for every holder (fix wave 2, U2); the engine's
// HOOKS.afterResolve after each answered proposal
export function closeBrokenSuggestions({ ont, agent, now }) {
  if (!SETTINGS[agent]) return;
  const { cases } = casesFor(ont, agent), cur = releasedFor(ont, agent)?.params;
  for (const x of ont.list("Suggestion", (x) => x.signal === "agent-pattern" && x.state === "open" && String(x.key).startsWith(`${agent}|`))) {
    if (replayCases(cases, agent, { ...cur, ...x.proposal?.params?.params }).failed.length) ont.upsert({ id: x.id, type: "Suggestion", state: "dismissed", dismissedAt: now, dismissReason: STALE_SUGGESTION });
  }
}

// Grid over each setting's bounds in hundredths (no float drift); ascending order with a strict < keeps the lower value on a tie.
export function searchSettings(cases, agent, current) {
  if (!SETTINGS[agent]) return null;
  let best = null;
  const names = Object.keys(SETTINGS[agent]);
  const grid = (i, picked) => {
    if (i === names.length) {
      const params = Object.fromEntries(names.map((n, k) => [n, picked[k] / 100]));
      if (replayCases(cases, agent, params).failed.length) return;
      const dist = names.reduce((d, n, k) => d + Math.abs(picked[k] - Math.round(current[n] * 100)), 0);
      if (!best || dist < best.dist) best = { dist, params };
      return;
    }
    const { min, max } = SETTINGS[agent][names[i]];
    for (let k = Math.round(min * 100); k <= Math.round(max * 100); k++) grid(i + 1, [...picked, k]);
  };
  grid(0, []);
  if (!best) return null;
  const change = Object.fromEntries(names.filter((n) => best.params[n] !== current[n]).map((n) => [n, { from: current[n], to: best.params[n] }]));
  return { params: best.params, passed: cases.length, total: cases.length, change };
}

// What the floor is telling an adapter (GET /api/agents/:name/adapt). Roles only, never a person id or name. The release hash
// goes to a manager alone (it is what release_agent_release needs). Seeded history is evidence here but not a track record.
const quarterOf = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`; };
export function adaptFor(ont, agent, v, now) {
  const view = ont.view(v), role = (id) => ont.get(id)?.role ?? null, manager = rank(v.clearance) >= rank("manager"), today = now.slice(0, 10), un = unnamer(ont); // an engineer's free text may name a person
  const rels = view.list("AgentRelease", (r) => r.agent === agent).sort((a, b) => a.version - b.version), cur = releasedFor(ont, agent);
  const row = (r) => ({ id: r.id, version: r.version, state: r.state, proposedRole: r.proposedRole ?? null, releasedBy: role(r.releasedBy), reason: un(r.reason ?? ""), ...(r.overrideReason ? { overrideReason: un(r.overrideReason) } : {}), tests: r.tests });
  const { cases } = casesFor(ont, agent), by = new Map();
  for (const c of cases.filter((c) => c.expect === "hold")) {
    const code = c.reasonCode || "other", g = by.get(code) || { code, label: REASON_LABELS[code] || code, count: 0, last: null, roles: [] }, who = c.role || "person";
    g.count++; if (c.at && (!g.last || c.at > g.last)) g.last = c.at;
    const r = g.roles.find((x) => x.role === who); if (r) r.count++; else g.roles.push({ role: who, count: 1 });
    by.set(code, g);
  }
  for (const g of by.values()) g.roles.sort((a, b) => b.count - a.count);
  const perVersion = rels.map((r) => {
    const ps = ont.list("Proposal", (p) => p.actorId === agent && p.action === "request_setpoint_change" && ["approved", "edited", "rejected"].includes(p.state) && (p.releaseId || rels[0].id) === r.id), n = (s) => ps.filter((p) => p.state === s).length;
    return { releaseId: r.id, version: r.version, proposals: ps.length, approved: n("approved"), edited: n("edited"), rejected: n("rejected"), seeded: ps.filter((p) => p.seeded).length };
  });
  const byQ = new Map();
  for (const r of rels.filter((r) => r.proposedRole && ["released", "superseded"].includes(r.state) && r.releasedAt)) {
    const q = quarterOf(r.releasedAt), h = byQ.get(q) || { quarter: q, byFde: 0, byPlant: 0, fromSteward: 0 };
    h[r.proposedRole === "forward_deployed_engineer" ? "byFde" : "byPlant"]++; if (r.fromSuggestion) h.fromSteward++; byQ.set(q, h);
  }
  const sug = view.list("Suggestion", (x) => x.personId === v.id && x.state === "open" && x.signal === "agent-pattern" && x.key === `${agent}|${cur?.id ?? "default"}`).at(-1); // never one for an older release
  // the suggestion replayed against today's cases, not the ones it was drafted from: stale, with a fresh setting when one exists
  const sp = sug?.proposal?.params?.params, rep = sp && replayCases(cases, agent, { ...cur?.params, ...sp });
  const fresh = rep?.failed.length ? searchSettings(cases, agent, cur?.params ?? Object.fromEntries(Object.entries(SETTINGS[agent]).map(([k, s]) => [k, s.default])))?.params ?? null : null;
  const prev = cur && rels.filter((r) => r.state === "superseded" && r.version < cur.version).at(-1); // a rollback re-proposes the release before
  return {
    settings: SETTINGS[agent], released: cur && { id: cur.id, version: cur.version, params: cur.params, releasedAt: cur.releasedAt, skill: un(cur.skill ?? "") },
    drafts: rels.filter((r) => r.state === "draft").map((r) => ({ ...row(r), params: r.params, skill: un(r.skill ?? ""), overrideReason: r.overrideReason ? un(r.overrideReason) : null, fromSuggestion: !!r.fromSuggestion, created: r.created, ...(manager ? { hash: r.hash } : {}) })),
    history: rels.map(row), reasons: [...by.values()].sort((a, b) => b.count - a.count), perVersion, handover: [...byQ.values()].sort((a, b) => a.quarter.localeCompare(b.quarter)),
    suggestion: sug ? { id: sug.id, title: sug.title, basis: un(sug.basis ?? ""), proposal: sug.proposal, tests: rep && { passed: rep.passed, total: rep.total }, stale: !!rep?.failed.length, ...(rep?.failed.length ? { fresh } : {}) } : null,
    // the old settings replayed now, so the form asks for an override before submit; the skill line rebuilt for them, so the new version never says "(0.35 in v1)" (D-3)
    rollback: prev ? { version: prev.version, params: prev.params, skill: un(skillFor(agent, prev.skill ?? "", prev.params)), tests: replayCases(cases, agent, prev.params) } : null,
    mayPropose: rank(v.clearance) >= rank("engineer") && ont.list("Competency", (c) => c.personId === v.id && c.competency === "c-author" && competenceCounts(c, today)).length > 0, mayRelease: manager
  };
}
