// The harness around every agent (agents design §4): the decision statement each agent is held to, its modes,
// evidence freshness, the hard constraints it inherits, and the rules for promoting and demoting it.
import { ACTIONS, catalogueAllows, catalogueLine } from "./actions.mjs";
import { rank } from "@novatek/core/ontology.mjs";
import { releasedFor } from "./agent-release.mjs";

export const HARD_CONSTRAINTS = [
  { id: "no-control-write", text: "It never writes to the control system." },
  { id: "chlorine-propose", text: "It only proposes chlorine dosing changes." },
  { id: "permit-holder", text: "It only proposes changes to an asset under an open permit, unless the person behind it holds the permit or is a supervisor or above." },
  { id: "reg3630-cover", text: "It keeps to the Reg. 3630 shift-cover rules." },
  { id: "money-propose", text: "It only proposes anything that moves money." },
  { id: "human-only-releases", text: "It never confirms a geo detection, releases a plant model, releases a procedure, releases a context pack or releases an agent version." }
];
const HARD_IDS = HARD_CONSTRAINTS.map((c) => c.id);

const slug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const specId = (name) => `AGS-${slug(name)}`;

export function specFromManifest(m) {
  return {
    id: specId(m.name), type: "AgentSpec", name: m.name, version: m.version, owner: m.owner, purpose: m.purpose, trigger: m.trigger,
    reads: [{ source: "telemetry", freshnessMin: 30 }, { source: "objects", freshnessMin: null }, ...(m.reads || []).map((r) => ({ freshnessMin: null, ...r }))],
    tools: m.tools.map((action) => ({ action, level: m.autonomy[action], enabled: true })),
    constraints: [...HARD_IDS], approver: m.approver || { clearanceOf: "action" }, backup: null, escalateAfterMin: null, onTimeout: "hold",
    exclusions: [], mode: m.mode || "bounded", promotion: { minCases: 20, minAgreePct: 90, maxBreaches: 0, maxStalePct: 5 },
    state: "live", killedAt: null, killedBy: null
  };
}

// The spec as the harness reads it: the inherited constraints are merged back in on every read, so they cannot be removed.
export function specFor(ont, name) {
  const s = ont.get(specId(name));
  return s ? { ...s, constraints: [...new Set([...HARD_IDS, ...(s.constraints || [])])] } : null;
}

const words = (action) => action.replace(/_/g, " ");
const whoAnswers = (spec, action, ont) => {
  const a = spec.approver || {};
  if (a.clearanceOf) return APPROVER_ROLES[action] ? `a ${APPROVER_ROLES[action]}, a shift supervisor or the works manager` : `any ${(ACTIONS[action] || {}).minClearance || "technician"} or above`;
  const p = ont.get(a.id || a);
  return p ? `${p.name} (${p.id})` : String(a.id || a);
};

// The decision statement read back in plain sentences (agents design §4.1, §6.1 step 3). The trigger, each tool's
// level, the approver, the escalation and the timeout sentences can be edited and parsed back (studio.mjs).
export const MODE_TEXT = { shadow: "It is in shadow: it records what it would do and changes nothing.", assisted: "It is in assisted mode. It asks before every change.", bounded: "It is bounded: it acts on its own within the limits below." };
const nameOf = (ont, id) => (ont.get(id) || {}).name || id;
export const durationText = (min) => (min % 60 ? `${min} minutes` : `${min / 60} hour${min === 60 ? "" : "s"}`);
const STUDIO_EVERY = [[/^weekdays at (\d\d:\d\d)$/, "Every weekday at $1"], [/^daily at (\d\d:\d\d)$/, "Every day at $1"], [/^fridays at (\d\d:\d\d)$/, "Every Friday at $1"], [/^every (\d+) min$/, "Every $1 min"]];
const sourceText = (spec) => {
  const s = (spec.params || {}).source;
  if (!s) return "it runs";
  if (s.kind === "m365.mail") return `it reads new mail in the ${s.mailbox.split("@")[0].replace(/^./, (c) => c.toUpperCase())} inbox`;
  return s.kind === "chat" ? "it reads new photos on the works chat" : `it reads new files in the ${s.path} folder`;
};
export function statementSentences(spec, ont) {
  const t = spec.trigger || {};
  const every = String(t.every || "");
  const studio = STUDIO_EVERY.find(([re]) => re.test(every));
  const out = [
    `It exists to: ${spec.purpose}.`,
    t.kind === "schedule" && studio ? `${every.replace(studio[0], studio[1])} ${sourceText(spec)}.`
      : t.kind === "schedule" ? `It runs ${/^\d+\s*(min|h)$/.test(every) ? `every ${every}` : every}.` : t.kind === "event" ? `It runs when this happens: ${t.on}.` : "It runs only when a person starts it.",
    MODE_TEXT[spec.mode] || MODE_TEXT.bounded
  ];
  const named = typeof spec.approver === "string";
  if (!spec.tools.length) out.push("It takes no actions.");
  for (const { action, level, enabled, locked } of spec.tools) {
    const w = words(action), it = locked ? ", once IT signs it off" : "";
    if (!enabled) out.push(`Its ${w} tool is turned off.`);
    else if (level === "act") out.push(spec.mode === "bounded" || !spec.mode ? `It may ${w} without asking${it}.` : `It may ${w} on its own once promoted${it}.`);
    else if (level === "propose") out.push(named ? `It asks ${nameOf(ont, spec.approver)} before it will ${w}.` : `It asks before it will ${w}; ${whoAnswers(spec, action, ont)} may answer.`);
    else out.push(`It may only ${level} for ${w}.`);
  }
  const nobody = spec.onTimeout === "drop" ? "the proposal is dropped" : "it does nothing";
  if (named && spec.backup && spec.escalateAfterMin) out.push(`If ${nameOf(ont, spec.approver)} does not answer in ${durationText(spec.escalateAfterMin)} it asks ${nameOf(ont, spec.backup)}; if nobody answers ${nobody}.`);
  else out.push(spec.onTimeout === "drop" ? "If nobody answers, the proposal is dropped." : "If nobody answers, nothing happens.");
  out.push(...HARD_CONSTRAINTS.filter((c) => spec.constraints.includes(c.id)).map((c) => c.text));
  return out;
}

// Shadow mode (agents design §4.2): what the agent would have done, matched later against what people did.
let shaSeq = 0;
export const shadowId = () => `SHA-${String(++shaSeq).padStart(5, "0")}`;
const KEYS = ["assetId", "targetId", "workOrderId", "alertId"];
const DAY_MS = 24 * 3600000;
// The matching rule: the key target is the first of assetId, targetId, workOrderId, alertId in the shadow action's
// params. A person's Decision within 24 h after it, naming the same key with the same value, is "agreed" when it is
// the same action and "differed" when it is another. Nothing within 24 h, once 24 h have passed, is "missed".
export function matchShadow(ont, nowIso) {
  const now = Date.parse(nowIso);
  const decisions = ont.list("Decision", (d) => d.actorKind === "person");
  // a connector case (a document an agent would file) is matched to the filing log by replay, not to Decisions
  for (const sha of ont.list("ShadowAction", (x) => x.status === "pending" && !x.params.attachmentId)) {
    const key = KEYS.find((k) => sha.params[k] != null);
    const from = Date.parse(sha.at), to = from + DAY_MS;
    const near = key ? decisions.filter((d) => d.params && d.params[key] === sha.params[key] && Date.parse(d.at) >= from && Date.parse(d.at) <= to) : [];
    const status = near.some((d) => d.action === sha.action) ? "agreed" : near.length ? "differed" : now >= to ? "missed" : null;
    if (status) ont.upsert({ id: sha.id, type: "ShadowAction", status, matchedTo: (near.find((d) => d.action === sha.action) || near[0] || {}).id || null, matchedAt: nowIso });
  }
}

// The record promotion reads: shadow actions matched to people, and proposals people answered (approved = agreed,
// edited or rejected = differed), so an agent in assisted mode can earn its way back to bounded.
export function shadowRecord(ont, agent) {
  const answered = { approved: "agreed", edited: "differed", rejected: "differed" };
  const done = [...ont.list("ShadowAction", (x) => x.agent === agent && ["agreed", "differed", "missed"].includes(x.status)),
    ...ont.list("Proposal", (p) => p.actorId === agent && !p.seeded && answered[p.state]).map((p) => ({ status: answered[p.state] }))];
  const n = (s) => done.filter((x) => x.status === s).length;
  const cases = done.length, agreed = n("agreed");
  return { cases, agreed, differed: n("differed"), missed: n("missed"), agreePct: cases ? Math.round((agreed / cases) * 100) : 0 };
}

// Promotion and demotion (agents design §4.2). Rates are over a fixed window of the last 20 runs or proposals, so a
// young agent is not demoted for one stale reading or one rejection.
export const MODES = ["shadow", "assisted", "bounded"];
const WINDOW = 20;
const staleRuns = (ont, name) => ont.list("AgentRun", (r) => r.agent === name && !r.preview).slice(-WINDOW).filter((r) => (r.refusals || []).some((x) => /^evidence stale/.test(x.reason))).length;

// The first promotion criterion the agent's shadow record misses, or null.
export function promotionGap(ont, spec) {
  // a studio agent stays in shadow while any of its tools waits for IT's sign-off (agents design §7)
  const builder = spec.builderId && ont.get(spec.builderId);
  for (const t of builder ? spec.tools : []) {
    const line = catalogueLine(ont, t.action), cat = line && catalogueAllows(ont, { kind: line.kind, op: line.op, role: builder.role });
    if (cat && cat.locked) return `needs IT sign-off: ${line.kind} ${line.op}`;
  }
  const c = spec.promotion, r = shadowRecord(ont, spec.name), stale = staleRuns(ont, spec.name);
  if (r.cases < c.minCases) return `minCases: ${r.cases} of ${c.minCases} cases seen`;
  if (r.agreePct < c.minAgreePct) return `minAgreePct: ${r.agreePct}% agreement, needs ${c.minAgreePct}%`;
  if ((spec.breaches || 0) > c.maxBreaches) return `maxBreaches: ${spec.breaches} hard-constraint breaches`;
  if ((stale / WINDOW) * 100 > c.maxStalePct) return `maxStalePct: stale evidence in ${stale} of its last ${WINDOW} runs`;
  return null;
}

// The plant dream earns autonomy one category at a time (floor story design §8): promotionGap's criteria over what
// engineers did with that category's DreamReport items (accepted agrees; edited or dismissed differs), the dream's own
// accepts left out.
// A contradiction always stays with a person, and so does verifying knowledge (a verify-merge accept verifies the candidate).
export const DREAM_NEVER = ["contradiction", "verify-merge"];
export function dreamPromotion(ont, category) {
  if (DREAM_NEVER.includes(category)) return "never";
  const spec = specFor(ont, "Plant Dream"), c = spec?.promotion || { minCases: 20, minAgreePct: 90, maxBreaches: 0 };
  const done = ont.list("DreamReport").flatMap((r) => r.items || []).filter((i) => i.category === category && !i.auto && ["accepted", "edited", "dismissed"].includes(i.state));
  const agreePct = done.length ? Math.round((done.filter((i) => i.state === "accepted").length / done.length) * 100) : 0;
  if (done.length < c.minCases) return `minCases: ${done.length} of ${c.minCases} cases seen`;
  if (agreePct < c.minAgreePct) return `minAgreePct: ${agreePct}% agreement, needs ${c.minAgreePct}%`;
  if ((spec?.breaches || 0) > c.maxBreaches) return `maxBreaches: ${spec.breaches} hard-constraint breaches`;
  return null;
}

export function demoteIfNeeded(ont, spec, run) {
  if (!spec || spec.mode !== "bounded") return null;
  if ((run.constraintHits || []).length) return `hit a hard constraint: ${[...new Set(run.constraintHits)].join(", ")}`;
  const stale = staleRuns(ont, spec.name);
  if ((stale / WINDOW) * 100 > spec.promotion.maxStalePct) return `stale evidence in ${stale} of its last ${WINDOW} runs`;
  // a new release starts a fresh window; proposals from before releases existed belong to v1; seeded history never counts
  const rel = releasedFor(ont, spec.name);
  const mine = (p) => p.actorId === spec.name && !p.seeded && (p.releaseId ? p.releaseId === rel?.id : !rel || rel.version === 1);
  const props = new Set(ont.list("Proposal", mine).slice(-WINDOW).map((p) => p.id));
  const overrides = ont.list("Feedback", (f) => props.has(f.targetId) && ["reject", "edit"].includes(f.verdict)).length;
  if ((overrides / WINDOW) * 100 > 20) return `people overrode ${overrides} of its last ${WINDOW} proposals`;
  return null;
}

// Evidence freshness and the inherited hard constraints, checked before any agent write (agents design §4.3, §4.4).
// Only id-like evidence is a citation; free text such as "competence ok for P-028" is a note, not a source.
const ID_LIKE = /^[A-Z][A-Z0-9]*(-[A-Za-z0-9_.]+)+$/;
const minutesBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);
// the object's own plant-time field first; prov.extracted_at is the wall clock for app-made objects (fix wave 1, T4)
// a scene by its acquisition; a stamp after plant now (the generator's) dates nothing, so its age is unknown (fix wave 2, U3)
export const objectTime = (o) => o.at || o.acquiredAt || o.updatedAt || o.startedAt || o.created || (o.prov && o.prov.extracted_at) || null;
// The asset an action is about: named directly, or through what it targets.
const assetOf = (ont, p) => {
  if (p.assetId) return p.assetId;
  for (const k of ["targetId", "partId", "workOrderId", "executionId", "alertId"]) {
    const o = p[k] && ont.get(p[k]);
    if (o) return o.type === "Asset" ? o.id : o.assetId || null;
  }
  return Array.isArray(p.partIds) && p.partIds.length ? (ont.get(p.partIds[0]) || {}).assetId || null : null;
};
const inDisinfection = (ont, p) => [p.chemicalId, p.targetId, p.assetId].some((id) => id && (ont.get(id) || {}).zoneId === "Z06");

export function checkWrite({ ont, tel, actor, action, params, evidence, spec, now }) {
  const out = { level: null, refuse: null, checked: [], caps: [], hits: [], ages: [] };
  const limit = ((spec && spec.reads) || []).find((r) => r.source === "telemetry")?.freshnessMin ?? 30;
  for (const id of [].concat(evidence || []).filter((x) => typeof x === "string" && ID_LIKE.test(x))) {
    const l = tel && tel.latest(id), o = l ? null : ont.get(id);
    if (!l && !o) return { ...out, refuse: `evidence missing: ${id}` };
    const at = l ? l.at : objectTime(o), ageMin = at && Date.parse(at) <= Date.parse(now) ? minutesBetween(at, now) : null;
    out.ages.push({ id, ageMin });
    if (l && limit != null && ageMin > limit) return { ...out, refuse: `evidence stale: ${id} ${ageMin} min` };
  }
  const a = ACTIONS[action];
  const cap = (id) => { out.level = "propose"; out.caps.push(id); };
  out.checked.push("no-control-write", "human-only-releases");
  if (a.control) return { ...out, refuse: `${action} writes to the control system`, hits: ["no-control-write"] };
  out.checked.push("chlorine-propose");
  if (["request_setpoint_change", "propose_dose_change"].includes(action) && inDisinfection(ont, params)) cap("chlorine-propose");
  out.checked.push("money-propose");
  if (a.money) cap("money-propose");
  out.checked.push("permit-holder");
  const assetId = assetOf(ont, params);
  // every open permit on the asset, never the first silently: with two open (a clash), the cap holds unless the actor holds both (G2 review round 3)
  const permits = assetId ? ont.list("Permit", (p) => p.assetId === assetId && p.state === "open") : [];
  if (permits.some((p) => p.holderId !== (actor.onBehalfOf || actor.id)) && rank(actor.clearance) < rank("supervisor")) cap("permit-holder");
  return out;
}

// Approval that means something (agents design §4.5): who answers, when the backup may, what happens on silence.
const EFFECTS = {
  request_setpoint_change: "Records a request for the process controller to change the setpoint; nothing is written to the control system.",
  propose_dose_change: "Records a dosing change for the process controller to make; nothing is written to the control system.",
  start_sampling_round: "Sends the lab analyst a raw-water sampling job by chat.",
  schedule_work: "Assigns the work order to the named person in the window shown.",
  update_work_order: "Changes the work order fields shown.",
  raise_purchase_requisition: "Raises a purchase requisition for the item and quantity shown.",
  change_asset_state: "Changes the asset's state as shown.",
  raise_deviation: "Raises a deviation for an engineer to decide.",
  rank_alert: "Sets the alert's consequence and priority.",
  reserve_parts: "Reserves the parts shown from stock.",
  digest_document: "Reads the document into graded fields and matches it to its PO and goods receipt; nothing leaves the works.",
  file_document: "Copies the document into the folder shown in the files connector.",
  post_invoice_match: "Posts the invoice against the PO shown in the ERP, which queues it for payment."
};
export const expectedEffect = (action) => EFFECTS[action] || `Applies ${words(action)} with the parameters shown.`;
// the role that approves a proposal of these actions when it names no approver: the one its effect is for (fix wave 1, T3)
export const APPROVER_ROLES = { request_setpoint_change: "process controller", propose_dose_change: "process controller" };
// who answers for the process controller (fix wave 2, U1): a process controller, the shift supervisor who leads the
// controllers on shift (a registered class 5 controller) or the works manager; clearance alone (an accounts clerk) never
export const answersFor = (role, personRole) => personRole === role || (role === "process controller" && ["shift supervisor", "works manager"].includes(personRole));

export function approvalTerms(spec, nowIso) {
  const s = spec || {}, win = s.escalateAfterMin || null;
  return {
    approver: s.approver || { clearanceOf: "action" }, backup: s.backup || null, escalateAfterMin: win,
    escalateAt: win ? new Date(Date.parse(nowIso) + win * 60000).toISOString() : null,
    onTimeout: s.onTimeout === "drop" ? "drop" : "hold" // never "apply"
  };
}

// Called on each plant tick: a proposal nobody answered by escalateAt + escalateAfterMin is dropped or held. Never applied.
export function applyTimeouts(ont, nowIso) {
  const done = [];
  for (const p of ont.list("Proposal", (x) => x.state === "open" && x.escalateAt && x.escalateAfterMin && !x.timedOut)) {
    if (Date.parse(nowIso) < Date.parse(p.escalateAt) + p.escalateAfterMin * 60000) continue;
    ont.upsert(p.onTimeout === "drop" ? { id: p.id, type: "Proposal", state: "withdrawn", withdrawnAt: nowIso, withdrawnReason: "timed out" } : { id: p.id, type: "Proposal", timedOut: true });
    done.push(p.id);
  }
  return done;
}
