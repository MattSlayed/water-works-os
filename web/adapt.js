// The adapters' view (adaptive agent fleet): what the floor is telling an agent, reason chips on a backwash proposal, the
// steward's suggestion accepted as the right action, and a manager's "Agent changes". Pure, so node --test can load it;
// app.js wires the events. Roles only: the payload never carries a person id or name.
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const day = (t) => String(t ?? "").slice(0, 10);
const roleLabel = (r) => { const s = String(r || "person").replace(/_/g, " "); return s[0].toUpperCase() + s.slice(1); };

// shortcut: a copy of src/agent-release.mjs REASON_LABELS, as the page cannot import src/; keep the two in step.
export const REASONS = { "already-requested": "backwash already requested", "not-needed-yet": "not needed yet", "sensor-wrong": "sensor looks wrong", other: "other" };
export const MIN_CASES = 10; // a version with fewer resolved proposals is too thin to read a pattern from

// Process Watch backwash proposals only (the one place a reason code means something today)
export const chipsHtml = (p) => p?.actorId === "Process Watch" && p.action === "request_setpoint_change"
  ? `<div class="btns" role="group" aria-label="Why">${Object.entries(REASONS).map(([c, l]) => `<button type="button" class="btn chip" data-chip="${c}" data-id="${esc(p.id)}" aria-pressed="false">${esc(l)}</button>`).join("")}<input type="hidden" data-reasoncode="${esc(p.id)}"></div>`
  : "";
// free text stays; empty text or another chip's label is replaced, so the words and the code never disagree
export const chipFill = (code, reason) => ({ reasonCode: code, reason: !reason.trim() || Object.values(REASONS).includes(reason.trim()) ? REASONS[code] : reason });

// The body for POST /api/proposals/:id/resolve. A reject still needs a reason; the code rides only an override.
export function resolveBody({ verdict, reason, reasonCode, params }) {
  if (verdict === "reject" && !reason) return { ok: false, error: "A reason is needed to reject." };
  return { ok: true, body: { verdict, reason, ...(reasonCode && verdict !== "approve" ? { reasonCode } : {}), ...(params ? { params } : {}) } };
}

// What a decision did, said after it (fix wave 2, U3): the verdict, the reason chip, and that the agent learns from an
// override with a reason (resolve makes a LearnedEval for exactly that case).
const VERDICT = { approve: "Approved", edit: "Edited and approved", reject: "Rejected" };
export const decisionToast = ({ id, verdict, reason, reasonCode, proposal: p }) =>
  `${VERDICT[verdict] || verdict} ${id}${REASONS[reasonCode] ? ` (${REASONS[reasonCode]})` : ""}.${reason && verdict !== "approve" && p?.actorKind === "agent" ? ` ${p.actorId} will learn from this.` : ""}`;

// A suggestion's proposal as the call to make. Legacy CMMS suggestions carry bare procedure-version params, no action.
export function acceptCall(s) {
  const pr = s?.proposal;
  if (!pr) return null;
  if (!pr.action) return { action: "propose_procedure_version", params: pr };
  if (pr.action === "propose_agent_release") return { action: pr.action, params: { ...pr.params, fromSuggestion: s.id } };
  return { error: `This suggestion asks for an action the app does not know (${pr.action}).` };
}

const val = (st, v) => `${v}${st.unit ? ` (${esc(st.unit)})` : ""}`;
const changes = (d, a) => Object.entries(d.params).map(([k, v]) => { const st = a.settings[k] || {}, was = a.released?.params?.[k] ?? st.default; return `${esc(st.label || k)}: ${esc(was)} to ${esc(v)}`; }).join("; ");
const tested = (t) => t ? `${t.passed} of ${t.total} past decisions pass${t.unreplayable ? `, ${t.unreplayable} could not be replayed` : ""}` : "not replayed";
const stop = (t) => String(t ?? "").replace(/[.\s]+$/, ""); // the sentence's own full stop is added once
const roles = (rs) => (rs || []).map((x) => `${esc(roleLabel(x.role))} ${esc(x.count)}`).join(", ");
// the lines a skill text drops and adds, in words: a bare -/+ on a markdown bullet reads as one more bullet
const skillDiff = (was, now) => { const a = String(was ?? "").split("\n"), b = String(now ?? "").split("\n"); return [...a.filter((l) => l && !b.includes(l)).map((l) => `Removed: ${l}`), ...b.filter((l) => l && !a.includes(l)).map((l) => `Added: ${l}`)].join("\n"); };
// the steward's suggestion as served: replayed against today's decisions; a stale one says so and offers a fresh setting
function suggestionHtml(a) {
  const sug = a.suggestion, p = sug.proposal?.params || {}, t = sug.tests;
  const said = (ps) => Object.entries(ps || {}).map(([k, v]) => `${esc(a.settings[k]?.label || k)} ${esc(v)}`).join(", ");
  const head = sug.stale
    ? `<p class="meta">The Agent Steward suggested ${said(p.params)}, which no longer passes: it fails ${esc(t.total - t.passed)} of ${esc(t.total)} past decisions. ${sug.fresh ? `Prefilled with a fresh draft, ${said(sug.fresh)}, that passes them all.` : "No setting passes them all now; this needs a person."}</p>`
    : `<p class="meta">Prefilled from the Agent Steward: ${esc(sug.title)}</p>`;
  const diff = a.released?.skill != null && p.skill != null ? skillDiff(a.released.skill, p.skill) : String(p.skill ?? "");
  return `${head}<details class="stmt"><summary>The steward's evidence and skill text</summary>${t ? `<p class="meta">${esc(tested(t))} today.</p>` : ""}
    <pre style="white-space:pre-wrap">${esc(sug.basis)}</pre>${diff ? `<div class="meta">The skill text it changes:</div><pre class="skill" style="white-space:pre-wrap">${esc(diff)}</pre>` : ""}</details>`;
}
const SCOPE_NOUN = { alertId: "alert", workOrderId: "work order" };
// Agents > Run for an agent that needs an alert or a work order: a picker over what the person can see (fix wave 2, U2)
export function scopePickerHtml(agent, options, chosen) { // chosen: the scope its last Run used, kept across a re-render (D-4)
  if (!agent?.scope) return "";
  const noun = SCOPE_NOUN[agent.scope] || agent.scope;
  return options.length
    ? `<select data-scope-for="${esc(agent.name)}" data-scope-key="${esc(agent.scope)}" aria-label="${esc(noun[0].toUpperCase() + noun.slice(1))} for ${esc(agent.name)}">${options.map((o) => `<option value="${esc(o.id)}"${o.id === chosen ? " selected" : ""}>${esc(o.id)} ${esc(o.title ?? "")}</option>`).join("")}</select>`
    : `<span class="meta">No ${esc(noun)} you can see</span>`;
}

export function adaptHtml(agent, a) {
  const s = a.suggestion?.proposal?.params, cur = a.released?.params || {}, stale = a.suggestion?.stale, pre = stale ? a.suggestion.fresh : s?.params;
  const fields = Object.entries(a.settings).map(([k, st]) => `<label class="field">${esc(st.label)} (${esc(st.min)} to ${esc(st.max)}, ${esc(st.unit)})<input data-setting="${esc(k)}" type="number" step="0.01" min="${esc(st.min)}" max="${esc(st.max)}" value="${esc(pre?.[k] ?? cur[k] ?? st.default)}"></label>`).join("");
  const reason = stale ? (a.suggestion.fresh ? "The Agent Steward's suggestion no longer passes every past decision; this fresh setting does." : "") : s?.reason ?? "";
  return `<div class="adapt" data-adapt="${esc(agent)}"><h3>What the floor is telling us: ${esc(agent)}</h3>
    <p class="meta">${a.released ? `Released v${esc(a.released.version)}` : "No version released"}: ${Object.entries(a.settings).map(([k, st]) => `${esc(st.label)} ${val(st, esc(cur[k] ?? st.default))}`).join("; ")}</p>
    ${a.reasons.length ? `<h4>Why people held its proposals</h4><ul class="list">${a.reasons.map((r) => `<li class="row"><span>${esc(r.label)}</span><span class="meta">${esc(r.count)} time${r.count === 1 ? "" : "s"}, last ${esc(day(r.last))}${r.roles?.length ? `; ${roles(r.roles)}` : ""}</span></li>`).join("")}</ul>` : `<p class="meta">Nobody has held a proposal yet.</p>`}
    <div class="tscroll"><table><thead><tr><th>Version</th><th>Decided</th><th>Approved</th><th>Edited</th><th>Rejected</th><th></th></tr></thead><tbody>${a.perVersion.map((v) => `<tr><td>v${esc(v.version)}</td><td class="val">${esc(v.proposals)}</td><td class="val">${esc(v.approved)}</td><td class="val">${esc(v.edited)}</td><td class="val">${esc(v.rejected)}</td>
      <td class="meta">${v.seeded ? `${esc(v.seeded)} of these are seeded history. ` : ""}${v.proposals < MIN_CASES ? "too few cases" : ""}</td></tr>`).join("")}</tbody></table></div>
    ${a.handover.length ? `<p class="meta">Who adapts it: ${a.handover.map((h) => `${esc(h.quarter)}: ${esc(h.byFde)} by the forward deployed engineer${h.fromSteward ? ` (${esc(h.fromSteward)} of them from the steward's suggestion)` : ""}, ${esc(h.byPlant)} by the plant`).join("; ")}.</p>` : ""}
    ${a.drafts.length ? `<ul class="list">${a.drafts.map((d) => `<li>${pillish("draft")} v${esc(d.version)}: ${changes(d, a)}, proposed by ${esc(roleLabel(d.proposedRole))}; ${esc(tested(d.tests))}. A works manager releases it in Work, Approvals.</li>`).join("")}</ul>` : ""}
    ${a.history.length ? `<details class="stmt"><summary>Release history</summary><ul class="list">${a.history.map((h) => `<li>v${esc(h.version)} ${h.releasedBy ? `released by ${esc(roleLabel(h.releasedBy))}` : esc(h.state)}${h.proposedRole ? `, proposed by ${esc(roleLabel(h.proposedRole))}` : ""}: ${esc(stop(h.reason))}.${h.overrideReason ? ` Override: ${esc(stop(h.overrideReason))}.` : ""}</li>`).join("")}</ul></details>` : ""}
    ${a.drafts.length ? `<p class="meta">Draft v${esc(a.drafts.at(-1).version)} waiting for release.</p>` : a.mayPropose ? `<form data-propose-release="${esc(agent)}">${a.suggestion ? suggestionHtml(a) : ""}${fields}
      <label class="field">Reason<textarea data-release-reason maxlength="500" rows="3" required>${esc(reason)}</textarea></label>
      <label class="field">Override reason (needed if past decisions fail)<textarea data-override-reason maxlength="500" rows="2"></textarea></label>
      <div class="btns"><button class="btn primary" type="submit">Propose this change</button>${a.rollback ? `<button type="button" class="btn" data-rollback="${esc(agent)}">Roll back to v${esc(a.rollback.version)}</button>` : ""}</div>${a.rollback?.tests ? `<p class="meta">${esc(a.rollback.tests.passed)} of ${esc(a.rollback.tests.total)} past decisions pass with v${esc(a.rollback.version)}'s settings${a.rollback.tests.failed.length ? "; rolling back needs an override reason" : ""}.</p>` : ""}</form>` : `<p class="meta">Proposing a change needs the c-author competence.</p>`}</div>`;
}
const pillish = (t) => `<span class="pill">${esc(t)}</span>`;

// Work > Approvals, a manager only: each draft with its test result and the hash it was read at
export function agentChangesHtml(list) {
  const rows = list.filter((a) => a.mayRelease).flatMap((a) => a.drafts.map((d) => `<li><div class="row"><b>${esc(a.agent)} v${esc(d.version)}</b><span class="meta">${esc(d.id)}</span></div>
    <div>${changes(d, a)}</div><div class="meta">Proposed by ${esc(roleLabel(d.proposedRole))}${d.fromSuggestion ? " from the Agent Steward's suggestion" : ""}: ${esc(stop(d.reason))}. ${d.tests ? `${esc(d.tests.passed)} of ${esc(d.tests.total)} past decisions pass${d.tests.seeded ? ` (${esc(d.tests.seeded)} seeded history)` : ""}.` : "Not replayed."}${d.overrideReason ? ` Override: ${esc(stop(d.overrideReason))}.` : ""} Hash ${esc(String(d.hash ?? "").slice(0, 12))}.</div>
    ${d.skill != null ? `<div class="meta">The skill text it releases:</div><pre class="skill" style="white-space:pre-wrap">${esc(d.skill)}</pre>` : ""}
    ${a.released?.skill && a.released.skill !== d.skill ? `<details class="stmt"><summary>Released v${esc(a.released.version)} text, to compare</summary><pre class="skill" style="white-space:pre-wrap">${esc(a.released.skill)}</pre></details>` : ""}
    <div class="btns"><button class="btn primary" data-release-id="${esc(d.id)}" data-release-hash="${esc(d.hash)}">Release</button></div></li>`));
  return rows.length ? `<section class="panel" id="agentchanges" style="margin-bottom:12px"><h2>Agent changes · ${rows.length}</h2><p class="meta">A draft changes how an agent behaves once released. The hash shown is the version you read.</p><ul class="list">${rows.join("")}</ul></section>` : "";
}
