// The job brief (job brief design §6): what a person should know before they calibrate or test an asset, built from
// their own view. Deterministic; Claude, when on, may only shorten its wording.

import { isAnalyser, isStale, currentProcedure, procedureFor } from "./functions.mjs";
// Corrections that reach a job, most specific first (the asset, its make and model, then an organisation), newest first
// within each. An organisation reaches the asset through any project that touched it or the job's own project; the
// works' owner reaches every job (design §4.5).
export function correctionsFor(view, asset, workOrder = null) {
  const orgs = new Set(["ORG-OWNER"]);
  for (const p of view.list("Project", (x) => (x.assetIds || []).includes(asset.id) || x.assetId === asset.id || (workOrder && workOrder.projectId === x.id))) {
    if (p.clientOrgId) orgs.add(p.clientOrgId);
    if (p.contractorOrgId) orgs.add(p.contractorOrgId);
  }
  const level = (c) => (!c.scope ? -1 : c.scope.assetId ? (c.scope.assetId === asset.id ? 0 : -1) : c.scope.template ? (c.scope.template === asset.template ? 1 : -1) : c.scope.orgId && orgs.has(c.scope.orgId) ? 2 : -1);
  return view.list("Correction").map((c) => [level(c), c]).filter(([l]) => l >= 0)
    .sort((a, b) => a[0] - b[0] || String(b[1].at).localeCompare(String(a[1].at))).map(([, c]) => c);
}

// What a verified note's scope reaches, in words (Phase E ruling 4): "HLP-B only", "the Hydrava HSC 350-500 family", "the whole site".
export function noteScopeText(get, n, scope = n.scope) {
  const a = (n.assetId && get(n.assetId)) || {};
  return scope === "asset" ? `${a.positionTag || n.assetId} only` : scope === "family" ? (a.make && a.model ? `the ${a.make} ${a.model} family` : `every ${String(a.template).replace(/_/g, " ")}`) : "the whole site";
}

// a verified note not since withdrawn: what the Shift Handover and the Procedure Steward pass on (Phase E review 1, I1)
export const verifiedLive = (n) => !!n.verified && n.state !== "withdrawn";

// The notes that reach an asset at this view (Phase E ruling 6): never a withdrawn one or an unverified candidate; its
// own asset's, a verified note's reach, or an unverified note on an asset of the same template (Phase B ruling 7).
export function notesReaching(view, asset) {
  return view.list("KnowledgeNote", (n) => n.state !== "withdrawn" && n.status !== "candidate"
    && (n.assetId === asset.id || (n.reach ? n.reach.includes(asset.id) : !!asset.template && (view.get(n.assetId) || {}).template === asset.template)));
}

// mid-sentence a measure reads lower case, but an acronym keeps its capitals: "Sleeve OD" -> "sleeve OD", "DE bore diameter" stays
const lowerFirst = (t) => (t && !/^.[A-Z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const newestFirst = (k) => (a, b) => String(b[k] || "").localeCompare(String(a[k] || ""));
const item = (text, refs) => ({ text, refs: refs.filter(Boolean) });

// The brief for one work order, from the viewer's own view: { lines, full, specVersions, correctionIds }, or null when
// the viewer cannot see the job. lines is the chat version (at most 8 lines); full holds every section with its refs.
// Source text never enters it: only titles, dates and names. jobs are the asset's pastJobs summaries; a caller holding the
// whole ontology passes pastJobs(ont, view, assetId), so a job the view cannot see as an Execution still counts its readings.
// names: false leaves out who confirmed (as a role since fix wave 2, U1), for asset_context, which goes to the agents (review 1, M2).
// readings: false when the reader's role doesn't get past jobs (an outside assistant, product owner 2026-11-21): the last
// job is still named, its readings left unsaid rather than told as "no readings" (live re-check R-B1)
export function jobBrief(view, workOrderId, { execution = null, now = null, jobs = null, names = true, readings = true } = {}) {
  const wo = view.get(workOrderId);
  if (!wo || wo.type !== "WorkOrder") return null;
  const asset = view.get(wo.assetId);
  if (!asset) return null;

  // the steps this job does: its execution's, else those of the procedure that fits the work order (fix wave 1, T4)
  const fits = procedureFor(view.list("Procedure"), wo, asset.template), doing = (execution || fits)?.steps.map((s) => s.step);
  const inJob = (step) => !doing || step == null || doing.includes(step);
  // 1. target: the confirmed band for each measure the job's steps record, and any change waiting for the site manager
  const specs = view.list("Spec", (x) => x.assetId === asset.id && x.step != null && inJob(x.step)).sort((a, b) => a.step - b.step);
  const target = [];
  for (const sp of specs) {
    const src = (sp.sourceRefs || [])[0] || {};
    const p = view.list("Proposal", (x) => x.action === "update_spec" && x.state === "open" && x.params.specId === sp.id)[0];
    // during a job, the band it is held to (design §6: a change confirmed mid-job does not move the job)
    const pin = execution && (execution.specPins || []).find((x) => x.specId === sp.id);
    if (pin && pin.version !== sp.version) { target.push(item(`Target: ${lowerFirst(sp.measure)} ${pin.lo}–${pin.hi} ${sp.unit} (this job is held to v${pin.version}; v${sp.version} was confirmed after it started).`, [sp.id])); continue; }
    const by = names && roleOf(view, sp.confirmedBy); // the confirmer's role, never their name (fix wave 2, U1)
    let text = `Target: ${lowerFirst(sp.measure)} ${sp.lo}–${sp.hi} ${sp.unit} (${src.title || "no source"}, confirmed${by ? ` by the ${by}` : ""}).`;
    if (sp.condition) text += ` Until ${sp.condition}.`;
    if (p) text += ` A newer value, ${p.params.target ?? `${p.params.lo}–${p.params.hi}`} ${sp.unit}, waits for the site manager.`;
    target.push(item(text, [sp.id, p && p.id]));
    if (p && p.params.why) target.push(item(`Waiting: ${p.params.why}`, [p.id]));
  }

  // 2. corrections: the asset, its make and model, its organisations; three, then a count
  const cors = correctionsFor(view, asset, wo);
  const corrections = cors.slice(0, 3).map((c) => item(c.line, [c.id]));
  if (cors.length > 3) corrections.push(item(`and ${cors.length - 3} more`, []));

  // 3. last time (plan Phase B, ruling 6): the newest closed job here by date, a closed work order or a past job's summary;
  // its readings come from the person-free summary, so the line names no person; a finding is attached only when it is
  // that job's (an unlinked finding belongs to no job)
  const past = (jobs || pastJobs(view, view, asset.id)).filter((j) => j.workOrderId !== wo.id);
  const last = [...view.list("WorkOrder", (w) => w.assetId === asset.id && w.state === "closed" && w.id !== wo.id).map((w) => ({ at: w.closed || w.planned, workOrderId: w.id })),
    ...past.map((j) => ({ at: j.date, workOrderId: j.workOrderId }))].filter((j) => j.at).sort(newestFirst("at"))[0];
  let lastText = null, lastAt = null, lastRef = null;
  if (last) {
    const lw = view.get(last.workOrderId) || { title: "" }, sum = past.find((j) => j.workOrderId === last.workOrderId), n = sum ? sum.readings.length : 0;
    const out = n ? sum.readings.filter((x) => x.inBand === false).length : 0, s = n === 1 ? "" : "s";
    // as-found readings are what was found before the work, not its result (review 1, M3); the year when it is not this one (M6)
    const year = now && String(last.at).slice(0, 4) !== String(now).slice(0, 4) ? ` ${String(last.at).slice(0, 4)}` : "";
    const told = !n ? "no readings" : sum.from === "AsFound" ? `${n} as-found reading${s}, ${out} outside band` : `${n} reading${s}, ${out ? "not first time right" : "first time right"}`;
    lastText = `Last time: ${last.workOrderId} "${lw.title}" in ${MONTHS[Number(String(last.at).slice(5, 7)) - 1]}${year}${readings ? `, ${told}` : ""}.`;
    lastAt = last.at; lastRef = last.workOrderId;
  }
  const finding = last && view.list("Finding", (f) => f.verified && f.workOrderId === last.workOrderId).sort(newestFirst("at"))[0];
  const fromFinding = finding && view.list("Correction", (c) => c.fromId === finding.id)[0];
  // a finding whose correction is already listed is not said twice
  const findingText = finding && !(fromFinding && cors.slice(0, 3).includes(fromFinding)) ? `On ${(view.get(finding.assetId) || {}).positionTag || finding.assetId}, ${lowerFirst(fromFinding ? fromFinding.line : finding.text)}` : null;
  const lastTime = lastText || findingText ? [item([lastText, findingText].filter(Boolean).join(" "), [lastRef, finding && finding.id, fromFinding && fromFinding.id])] : [];

  // 4. open now: issues on the asset, and analysers on it without a current certificate
  const open = view.list("Issue", (i) => i.assetId === asset.id && !["done", "dropped"].includes(i.state)).sort(newestFirst("at")).map((i) => item(`Open: ${i.id}, ${i.title}.`, [i.id]));
  const certs = view.list("Document", (d) => d.kind === "certificate");
  for (const s of view.list("Sensor", (x) => x.assetId === asset.id && isAnalyser(x))) {
    const c = certs.find((d) => d.sensorId === s.id);
    if (!c || (wo.planned && c.validTo < wo.planned)) open.push(item(`Open: no current calibration certificate for ${s.name}.`, [s.id, c && c.id]));
  }

  const proc = asset.template && currentProcedure(view.list("Procedure"), asset.template);
  if (proc && now && isStale(proc, now)) open.unshift(item(`Open: ${proc.title} v${proc.version} is past its review date (${proc.stale_after.slice(0, 10)}). Check it against the site before you rely on it, and tell the engineer.`, [proc.id]));

  // 5. watch-outs: notes on this make and model's procedure steps, and verified notes whose reach holds this asset
  // (Phase E ruling 6); this asset first, then verified, a sister's named by its tag (ruling 7); a note on what a finding
  // said above (in last time, or through a listed correction) is dropped
  const said = [finding, ...cors.slice(0, 3).map((c) => c.fromId && view.get(c.fromId))].filter((f) => f && f.type === "Finding");
  const sameProc = (n) => n.procedureId && (view.get(n.procedureId) || {}).template === asset.template;
  const far = (n) => (n.assetId === asset.id ? 0 : 1); // a sister's, or another make's
  // readings: false (an outside role without job history): only verified notes, since a draft note is a job's own words (review round 7)
  const notes = notesReaching(view, asset).filter((n) => (n.reach || sameProc(n)) && (readings || n.verified) && inJob(n.step))
    .filter((n) => !said.some((f) => n.assetId === f.assetId && n.partId === f.partId))
    .sort((a, b) => far(a) - far(b) || (a.verified ? 0 : 1) - (b.verified ? 0 : 1) || String(b.at).localeCompare(String(a.at)));
  const where = (n) => { const tag = (view.get(n.assetId) || {}).positionTag || n.assetId; return n.step == null ? (far(n) ? `On ${tag}` : "Note") : far(n) ? `On ${tag}, step ${n.step}` : `Step ${n.step}`; };
  const watchOuts = notes.map((n) => item(`${where(n)}: ${lowerFirst(n.text.replace(/\.$/, ""))} (${n.id}${n.verified ? ", verified" : ""}${now && isStale(n, now) ? ", past its review date" : ""}).`, [n.id]));

  // 6. changed since the last job here (full brief only)
  const changed = !lastAt ? [] : [
    ...view.list("Spec", (x) => x.assetId === asset.id && String(x.confirmedAt) > lastAt).map((x) => item(`Spec: ${lowerFirst(x.measure)} is now v${x.version}, ${x.lo}–${x.hi} ${x.unit} (${String(x.confirmedAt).slice(0, 10)}).`, [x.id])),
    ...view.list("Issue", (i) => i.assetId === asset.id && String(i.at) > lastAt).map((i) => item(`New issue: ${i.title} (${String(i.at).slice(0, 10)}).`, [i.id])),
    ...view.list("KnowledgeNote", (n) => n.assetId === asset.id && String(n.at) > lastAt).map((n) => item(`New note on step ${n.step} (${String(n.at).slice(0, 10)}).`, [n.id]))
  ];

  const full = { target, corrections, lastTime, open, watchOuts, changed };
  const any = Object.values(full).some((s) => s.length);
  const lines = !any ? [] : [`${wo.id} ${wo.title}. Before you start:`, target[0] && target[0].text, ...cors.slice(0, 2).map((c) => c.line),
    lastTime[0] && lastTime[0].text, open[0] && open[0].text, watchOuts[0] && watchOuts[0].text, `Reply "brief" for the full brief, "start step ${doing?.[0] ?? 1}" to begin.`].filter(Boolean);
  return { lines, full, specVersions: specs.map((x) => ({ specId: x.id, version: x.version })), correctionIds: cors.slice(0, 3).map((c) => c.id) };
}

// The asset's specs, each with the latest numeric field reading the view may see, matched and filtered as band_check
// does (src/assess.mjs). Shared by the Specs tab and asset_context.
// jobs: false skips a job's readings (an outside assistant whose role gets no past jobs, review 2026-11-21)
export function specsWithLatest(view, assetId, { jobs = true } = {}) {
  const readings = view.list("Reading", (r) => r.assetId === assetId && Number.isFinite(Number(r.value)) && (jobs || !(r.executionId || r.workOrderId || view.get(r.targetId)?.type === "Part"))).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const latestOf = (m) => { const r = readings.find((x) => String(x.measure).toLowerCase() === String(m).toLowerCase()); return r ? { id: r.id, value: r.value, unit: r.unit, at: r.at, source: r.source || "field" } : null; };
  return view.list("Spec", (x) => x.assetId === assetId).map((sp) => ({ ...sp, latest: latestOf(sp.measure) }));
}

// Past jobs on an asset as person-free summaries, newest first: { date, workOrderId, from, by (a role), readings: [{ step, measure,
// value, unit, inBand }] }, from "Execution" (as-left readings) or "AsFound" (as-found readings, synced). A done Execution is people data (src/ontology.mjs PEOPLE), so it never leaves as itself: it is read
// from the whole ontology and summarised like a synced AsFound, with no person, execution id or free text (plan Phase B,
// ruling 3). Only for an asset and work orders the view sees; one summary per work order, its newest Execution's (review 6).
// A person as a label: their role, never a name or id (Phase E ruling 6); null for anything else
export const roleOf = (ont, id) => { const p = id && ont.get(id); return ["Person", "Participant"].includes(p?.type) ? String(p.role || p.label || p.type).replace(/_/g, " ") : null; };
// by: who did the job, as their role (fix wave 1, T3): the Execution's person, else the work order's assignee
export function pastJobs(ont, view, assetId) {
  if (!view.get(assetId)) return [];
  const doer = (woId, personId) => roleOf(ont, personId) || roleOf(ont, view.get(woId)?.assigneeId);
  const band = (v, lo, hi) => (lo == null || hi == null ? null : v >= lo && v <= hi);
  const runs = ont.list("Execution", (e) => e.assetId === assetId && e.state === "done" && view.get(e.workOrderId)).map((e) => {
    const proc = view.get(e.procedureId);
    return { at: e.finishedAt, workOrderId: e.workOrderId, from: "Execution", by: doer(e.workOrderId, e.personId), readings: e.steps.filter((s) => s.value != null).map((s) => {
      const st = proc && (proc.steps || []).find((x) => x.step === s.step), need = st && readingNeed(view, e, st);
      return { step: s.step, measure: need ? need.measure : null, value: s.value, unit: need ? need.unit : null, inBand: s.inBand ?? (need ? band(s.value, need.lo, need.hi) : null) };
    }) };
  });
  const found = view.list("AsFound", (a) => a.assetId === assetId && view.get(a.workOrderId)).map((a) => ({ at: a.at, workOrderId: a.workOrderId, from: "AsFound", by: doer(a.workOrderId, a.personId), readings: (a.readings || []).map((r) => {
    const sp = r.specId && view.get(r.specId);
    return { step: sp ? sp.step : null, measure: sp ? sp.measure : r.key, value: r.value, unit: sp ? sp.unit : null, inBand: sp ? band(r.value, sp.lo, sp.hi) : null };
  }) }));
  const seen = new Set();
  return [...runs.reverse().sort(newestFirst("at")), ...found].filter( // the last to finish, the last made on a tie (review 7)
   (j) => !seen.has(j.workOrderId) && seen.add(j.workOrderId))
    .sort(newestFirst("at")).map(({ at, workOrderId, from, by, readings }) => ({ date: String(at).slice(0, 10), workOrderId, from, by, readings, cite: workOrderId }));
}

// What a step asks the person to measure, and the band it is held to: the spec pinned when the job started, else the
// Part's own band (jobs started before specs existed). view may be the ontology, a view or an agent's context.
export function readingNeed(view, ex, procStep) {
  const pin = (ex.specPins || []).find((p) => p.step === procStep.step);
  if (pin) return { partName: pin.partName, measure: pin.measure, unit: pin.unit, lo: pin.lo, hi: pin.hi, specId: pin.specId, specVersion: pin.version };
  const r = procStep.requires && procStep.requires.reading;
  if (!r) return null;
  const part = view.list("Part", (p) => p.assetId === ex.assetId && p.name === r.partName)[0];
  const b = part && part.band;
  return { partName: r.partName, measure: r.measure, unit: r.unit, lo: b ? b.lo : null, hi: b ? b.hi : null, specId: null, specVersion: null };
}
