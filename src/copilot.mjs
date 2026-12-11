import { runningJobOf } from "./actions.mjs";
// Technician Copilot (PRD FR-AVZ-005..011): on-scene insight and guided troubleshooting at an asset or part.
// Deterministic answers from the ontology; when Claude is configured, the answer text is written by the model from the
// same insight, and the structured checks, citations and look-here stay deterministic.
import { assetInsight, assetContext } from "./agents.mjs";
import { askClaude } from "@novatek/core/llm.mjs";
import { forClaude } from "./kg/tools.mjs";
import { bandCheck, isStale, procedureOnAsset } from "./functions.mjs";
import { lessonsAt, markShown } from "./lessons.mjs";

const SYSTEM = `You are the Technician Copilot at a water treatment works. You talk to an artisan standing at the asset.
Answer in short, plain sentences. Use only the context provided; cite record ids in brackets, for example [FND-001].
Never tell the artisan to do an intrusive step unless the context shows an open permit and an applied isolation.
"parts" lists this asset's parts and stock. "recorded" lists what this session has recorded: never say those were not recorded.`;

let n = 0;
const STOP = new Set(["what", "which", "when", "where", "the", "for", "and", "with", "this", "that", "how", "does", "from", "into", "have", "should", "are", "much", "many", "can", "you", "our", "its", "his", "her", "use"]);
// The sentences of the OEM chapters of the asset's make and model that best match the question's words (a word in the
// chapter's heading counts too), at most three, each with its chunk cite and the chapter title (Phase C ruling 11).
// shortcut: lexical scoring, like the documents tool; upgrade with it when the documents are real
function manualHits(view, asset, q) {
  const words = [...new Set((String(q).toLowerCase().match(/[a-z][a-z·-]{2,}/g) || []).filter((w) => !STOP.has(w)).map((w) => w.replace(/s$/, "")))];
  if (!words.length || !asset?.template) return [];
  const docs = view.list("Document", (d) => d.kind === "OEM" && d.template === asset.template && (!d.assetId || d.assetId === asset.id)).sort((a, b) => String(a.title).localeCompare(String(b.title)));
  const hits = docs.flatMap((d) => view.list("Chunk", (c) => c.documentId === d.id).sort((a, b) => a.order - b.order).flatMap((c) =>
    c.text.split(/\n|(?<=\.)\s+(?=[A-Z])/).map((t) => t.trim()).filter(Boolean).map((text) => ({ text, cite: c.id, label: d.title, chunk: c,
      score: words.filter((w) => text.toLowerCase().includes(w)).length + words.filter((w) => c.heading.toLowerCase().includes(w)).length }))));
  const top = Math.max(0, ...hits.map((h) => h.score));
  return top ? hits.filter((h) => h.score === top).slice(0, 3) : [];
}
const MANUAL_Q = /torque|tighten|\bfits?\b|interference|clearance|\bmass|weigh|heavy|\blift|n·?m\b|\bbolts?\b|\bnuts?\b/;

export function createCopilot({ ont, tel, actions, runtime, llm = askClaude }) {
  const sessions = new Map();
  const listeners = [];
  const emit = (e) => listeners.forEach((fn) => fn(e));

  const ctxFor = (user) => {
    const v = ont.view(user);
    return {
      get: (id) => v.get(id),
      list: (t, p) => v.list(t, p),
      sensorsFor: (id) => tel.sensorsFor(id).filter((s) => v.get(s.id)),
      latest: (id) => (v.get(id) ? tel.latest(id) : null),
      history: (id, k) => (v.get(id) ? tel.history(id, k) : []),
      now: tel.now() // a permit past its expiry is not the asset's permit (fix wave 2, U0)
    };
  };
  const agentActor = (user) => ({ kind: "agent", id: "Technician Copilot", clearance: user.clearance, onBehalfOf: user.id });
  const autonomy = (action) => (runtime && runtime.spec("Technician Copilot").autonomy[action]) || "propose";

  function open({ assetId, partId, workOrderId, step, user }) {
    if (!user || !user.id) throw new Error("user required");
    const ctx = ctxFor(user);
    if (partId) { const part = ctx.get(partId); if (!part || part.assetId !== assetId) throw new Error("part not found"); }
    const insight = assetInsight(ctx, assetId, partId);
    if (!insight) throw new Error("asset not found");
    if (runtime) runtime.run("Technician Copilot", { actingUser: user, scope: { assetId, partId }, chain: false, trigger: { kind: "copilot-open" } });
    const id = `COP-${String(++n).padStart(5, "0")}`;
    // opened on the asset (no work order) while the artisan's own job runs there: the session works under that job, so a
    // reading or tag keeps its job link (review round 10: unlinked part readings slipped past the job-history rules)
    const mine = workOrderId ? null : runningJobOf(ont, user.id);
    const s = { id, assetId, partId: partId || null, workOrderId: workOrderId || (mine?.assetId === assetId ? mine.workOrderId : null), step: step || null, user, insight, transcript: [], recorded: [], pendingReading: null };
    sessions.set(id, s);
    return { id, insight, ask: (q) => ask(id, q), tag: (a) => tag({ sessionId: id, ...a }) };
  }

  const partsByName = (insight, names) => ont.list("Part", (p) => p.assetId === insight.asset.id && names.includes(p.name)).map((p) => p.id);

  const plain = (t) => String(t).toLowerCase().replace(/non-drive-end|\bnde\b/g, "nde").replace(/drive-end|\bde\b/g, "de");
  const word = (t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?\\b`);
  // The parts a question names: whole names first, longest first ("coupling guard" before "coupling"), else the last
  // word of a name ("the seal" -> Mechanical seal). Two matches for one word stay two: the Copilot does not guess.
  function partsNamed(q, parts) {
    let text = plain(q);
    const whole = [...parts].sort((a, b) => b.name.length - a.name.length).filter((p) => {
      const name = plain(p.name);
      if (!word(name).test(text)) return false;
      text = text.replace(word(name), " ");
      return true;
    });
    if (whole.length) return whole;
    return parts.filter((p) => { const last = plain(p.name).split(/\s+/).pop(); return last.length >= 4 && word(last).test(text); });
  }
  // a part's stock is already net of its reservations: say free and reserved, never "0 in stores, 1 reserved" (fix wave 1, T3, B-7)
  const partLine = (p) => `${p.name}: ${p.erpNo}, ${p.stock ?? 0} free in stores${p.reserved ? `, ${p.reserved} more reserved for a job` : ""}`;

  // A number is a likely reading only near its part's band: "Is 4.5 the alarm limit?" is no 110 mm bore.
  const likelyReading = (q, band) => (q.match(/\d+\.\d+/g) || []).map(Number).find((v) => v >= band.lo / 2 && v <= band.hi * 2);

  // Only ever reached by the artisan's yes, and its outcome is never reworded by the model.
  function recordReading(s, { partId, measure, value, unit }) {
    const part = ont.get(partId), { lo, hi } = part.band;
    const cite = { citations: [{ id: part.id, label: `${part.name} band` }], lookHere: [part.id] };
    const rec = actions.invoke({ action: "record_reading", params: { targetId: part.id, measure, value, unit, workOrderId: s.workOrderId }, actor: agentActor(s.user), autonomy: autonomy("record_reading") });
    if (!["done", "proposed"].includes(rec.status)) return { answer: `${measure} ${value} ${unit}: not recorded (${rec.reason || "Technician Copilot is in shadow mode"}).`, ...cite };
    const did = rec.status === "done" ? "recorded" : "proposed";
    const { inBand, side, by, finding } = bandCheck(part, value);
    s.recorded.push({ partId: part.id, measure, value, unit, inBand, status: did });
    if (inBand) return { answer: `${measure} ${value} ${unit} is within the band ${lo}–${hi} ${unit}. I have ${did} the reading.`, ...cite };
    const dev = actions.invoke({ action: "raise_deviation", params: { targetId: part.id, finding, disposition: "re-sleeve or replace; engineer to decide", assetId: part.assetId }, actor: agentActor(s.user), autonomy: autonomy("raise_deviation") });
    return { answer: `${measure} ${value} ${unit} is ${by} ${unit} ${side} the limit (band ${lo}–${hi} ${unit}). Do not reuse it as it is. I have ${did} the reading and proposed a deviation for the engineer${dev.proposal ? ` (${dev.proposal.id})` : ""}.`, ...cite };
  }

  // the verified notes at the session's step that reach this asset, as "Lesson:" lines; each listing counts on the note
  function lessonLines(s) {
    if (s.step == null) return [];
    const view = ont.view(s.user), proc = procedureOnAsset(view.list("Procedure"), s.assetId, view.get(s.assetId)?.template);
    const ls = proc ? lessonsAt(view, { procedureId: proc.id, step: Number(s.step), assetId: s.assetId }) : [];
    ls.forEach((n) => markShown(ont, n.id));
    return ls;
  }

  function nextChecks(s) {
    const ins = assetInsight(ctxFor(s.user), s.assetId, s.partId);
    s.insight = ins;
    const keywords = ins.findings.map((f) => (f.text.match(/soft foot|flush line|check-valve|alignment|belt/i) || [])[0]).filter(Boolean);
    const relevant = (st) => keywords.some((k) => st.text.toLowerCase().includes(k.toLowerCase().replace("check-valve", "check valve")));
    const steps = (s.partId ? ins.procedure : ins.allSteps).slice();
    const inOrder = (list) => { list.sort((a, b) => (a.intrusive - b.intrusive) || (relevant(b) - relevant(a)) || a.step - b.step); if (s.step) list.sort((a, b) => (b.step === s.step) - (a.step === s.step)); return list; };
    const safe = ins.permit && ins.isolated;
    const visible = (st) => !st.intrusive || safe;
    const own = inOrder(steps).filter(visible);
    const hidden = steps.length - own.length;
    // nothing of its own to show: the general checks still apply, and the first is the permit this part is waiting on
    const general = !own.length && !!s.partId;
    const shown = general ? inOrder(ins.allSteps.slice()).filter(visible) : own;
    const checks = shown.map((st) => ({ step: st.step, text: st.text, intrusive: st.intrusive, hazard: st.hazard, stepId: st.id, parts: partsByName(ins, st.partNames) }));
    const withheld = hidden ? `${hidden} intrusive step(s) withheld: ${ins.permit && !ins.isolated && /waiting/.test(ins.isolation || "") ? `the isolation on ${ins.asset.positionTag} waits for a second person's verification.` : `open a permit to work and record the isolation on ${ins.asset.positionTag} first.`}` : null;
    return { ins, checks, withheld, general };
  }

  async function ask(sessionId, question) {
    const s = sessions.get(sessionId);
    if (!s) throw new Error("session not found");
    const q = String(question || "");
    const ql = q.toLowerCase();
    let res;
    const finish = (r) => { const out = { checks: undefined, withheld: null, ...r }; s.transcript.push({ q, a: out.answer, at: new Date().toISOString() }); return out; };
    // the asset can leave the asker's view mid-session (a level raised): say so rather than read through a null (review 1, M5)
    if (!ctxFor(s.user).get(s.assetId)) return finish({ answer: `${s.assetId} is no longer visible to you.`, citations: [], lookHere: [] });
    const pending = s.pendingReading;
    s.pendingReading = null;
    if (pending && /^\s*(yes|y|ok|okay|confirm|record( it)?)( please)?[.!]?\s*$/i.test(q)) return finish(recordReading(s, pending));

    const parts = ctxFor(s.user).list("Part", (p) => p.assetId === s.assetId);
    const oem = manualHits(ont.view(s.user), ont.get(s.assetId), q);
    const named = partsNamed(q, parts), focus = named.length === 1 ? named[0] : null;
    if (focus && focus.id !== s.partId) {
      // the session follows the part, as it does when the part is picked in the tree
      s.partId = focus.id;
      s.insight = assetInsight(ctxFor(s.user), s.assetId, s.partId);
    }
    const part = s.partId ? ont.get(s.partId) : null;
    const value = part && part.band ? likelyReading(q, part.band) : undefined;
    if (value !== undefined) {
      const { lo, hi, measure, unit } = part.band;
      const { inBand, side, by } = bandCheck(part, value);
      s.pendingReading = { partId: part.id, measure, value, unit };
      return finish({ answer: `${measure} ${value} ${unit} ${inBand ? `is within the band ${lo}–${hi} ${unit}` : `is ${by} ${unit} ${side} the limit (band ${lo}–${hi} ${unit})`}. Not recorded yet. Record it on ${part.name}? Reply yes, or send the corrected figure.`, confirm: { ...s.pendingReading }, citations: [{ id: part.id, label: `${part.name} band` }], lookHere: [part.id], ...(focus ? { focus: focus.id } : {}) });
    }
    if (/before|history|happened|last time|previous/.test(ql)) {
      const ins = (s.insight = assetInsight(ctxFor(s.user), s.assetId, s.partId));
      const lessons = lessonLines(s);
      const lines = [...lessons.map((n) => `Lesson: ${n.text} [${n.id}]`), ...ins.findings.map((f) => `${f.id} (${f.at}, ${f.authorRole}) on ${ont.get(f.assetId) ? ont.get(f.assetId).positionTag : f.assetId}: ${f.text}`), ...ins.notes.map((n) => `${n.id} (${n.at.slice(0, 10)}, field note${n.verified ? ", verified" : ""}${isStale(n, tel.now()) ? ", past its review date" : ""}${n.assetId !== s.assetId ? `, from ${ont.get(n.assetId)?.positionTag || n.assetId}` : ""}): ${n.text}`), ...ins.history.map((w) => `${w.id} ${w.title} (${w.state}${w.closed ? `, closed ${w.closed}` : ""})`)];
      res = { answer: lines.length ? lines.join("\n") : "No earlier work or findings on record for this asset or its siblings.", citations: [...lessons.map((n) => ({ id: n.id, label: "Lesson" })), ...ins.findings.map((f) => ({ id: f.id, label: "Finding" })), ...ins.notes.map((n) => ({ id: n.id, label: "Field note" })), ...ins.history.map((w) => ({ id: w.id, label: "Work order" }))], lookHere: ins.findings.map((f) => f.partId).filter((p) => p && ont.get(p) && ont.get(p).assetId === s.assetId) };
    } else if (/stock|spare|part number|parts/.test(ql)) {
      const asked = named.length ? named : parts;
      res = { answer: asked.map(partLine).join("\n"), citations: asked.map((p) => ({ id: p.id, label: p.name })), lookHere: [] };
    } else if (/safe|hazard|permit|isolat/.test(ql)) {
      const ins = s.insight;
      res = { answer: `Zone ${ins.zone ? ins.zone.name : "?"}, hazard: ${ins.hazards || "none recorded"}. Permit: ${ins.permit ? `${ins.permit.id} (${ins.permit.state})` : "none open"}. Isolation: ${ins.isolation || (ins.isolated ? "applied" : "not recorded")}.`, citations: ins.permit ? [{ id: ins.permit.id, label: "Permit" }] : [], lookHere: [] };
    } else if (MANUAL_Q.test(ql) && oem.length) {
      // torques, fits, clearances, masses and lifting from the OEM chapters, cited by chunk (Phase C ruling 11)
      res = { answer: `From the OEM manual:\n${oem.map((h) => `${h.text} [${h.cite}]`).join("\n")}`, citations: [...new Map(oem.map((h) => [h.cite, { id: h.cite, label: h.label }])).values()], lookHere: [] };
    } else {
      const { ins, checks, withheld, general } = nextChecks(s), lessons = lessonLines(s);
      const why = ins.alerts.map((a) => a.title).join("; ") || "no active alert";
      const onRecord = focus ? ins.findings.filter((f) => f.partId === focus.id).map((f) => ` ${f.id}: ${f.text}`).join("") : "";
      const head = focus ? `${partLine(focus)}${focus.din ? `, DIN ${focus.din}` : ""}${focus.material ? `, ${focus.material}` : ""}${focus.band ? `, ${focus.band.measure} band ${focus.band.lo}–${focus.band.hi} ${focus.band.unit}` : ""}.${onRecord}`
        : named.length ? `Which one: ${named.map((p) => p.name).join(" or ")}? Why we are here: ${why}.` : `Why we are here: ${why}.`;
      res = {
        answer: `${head} ${general ? "Nothing specific to this part I can show yet. General checks:" : "Next checks:"}${checks.length ? `\n${checks.map((c, i) => `${i + 1}. ${c.text}`).join("\n")}` : " none I can show yet."}${withheld ? `\n${withheld}` : ""}${lessons.map((n) => `\nLesson: ${n.text} [${n.id}]`).join("")}`,
        checks, withheld,
        citations: [...lessons.map((n) => ({ id: n.id, label: "Lesson" })), ...(ins.procedure[0] ? [{ id: ins.procedure[0].documentId, label: "SOP" }] : []), ...(ins.manual ? [{ id: ins.manual.id, label: "OEM manual" }] : []), ...ins.findings.map((f) => ({ id: f.id, label: "Similar finding" })), ...ins.alerts.map((a) => ({ id: a.id, label: "Alert" }))],
        lookHere: general ? [s.partId] : [...new Set(checks.flatMap((c) => c.parts))].slice(0, 6)
      };
    }
    if (named.length) res.lookHere = named.map((p) => p.id);
    if (focus) res.focus = focus.id;
    res = { checks: undefined, withheld: null, ...res };
    // the procedure, the specs and the stock come from the same builder as the board agent's asset_context (G11)
    const ac = assetContext(ont, s.user, s.assetId, { now: tel.now() }), held = new Map((ac ? ac.parts : []).map((p) => [p.id, p.stock])); // ac is null once the asset leaves the asker's view
    const context = { parts: parts.map(({ id, name, din, group, material, erpNo, band }) => ({ id, name, din, group, material, erpNo, stock: held.get(id), band })), recorded: s.recorded };
    // Claude reads it all through the withholder and the unnamer: a note's or finding's words may name a person (review 1, C2)
    const claude = forClaude(ont, ont.view(s.user));
    const model = await llm({ system: SYSTEM, context: claude({ ...context, procedure: ac ? ac.procedure : null, specs: ac ? ac.specs : [], asset: s.insight.asset, part: s.insight.part, alerts: s.insight.alerts, sensors: s.insight.sensors, findings: (s.insight.findings || []).map(({ authorId, verifiedBy, ...f }) => f), permit: s.insight.permit, isolated: s.insight.isolated, draftAnswer: res.answer, checks: res.checks, manual: [...new Map(oem.map((h) => [h.cite, { cite: h.cite, heading: h.chunk.heading, text: h.chunk.text }])).values()] }), question: claude(q) });
    if (model) res = { ...res, answer: model, model: true };
    return finish(res);
  }

  function tag({ sessionId, partId, note, reading, photo, point }) {
    const s = sessions.get(sessionId);
    if (!s) throw new Error("session not found");
    const pid = partId || s.partId, tagged = pid && ctxFor(s.user).get(pid);
    if (!tagged || tagged.assetId !== s.assetId) throw new Error("part not found");
    const r = actions.invoke({ action: "tag_part", params: { partId: partId || s.partId, note, reading, photo, point, workOrderId: s.workOrderId, authorId: s.user.id }, actor: { kind: "person", ...s.user } });
    if (r.status !== "done") throw new Error(r.reason);
    const f = ont.get(r.decision.objects[0]);
    emit({ kind: "tagged", sessionId, findingId: f.id, partId: f.partId, at: new Date().toISOString() });
    return f;
  }

  return { open, ask, tag, get: (id) => sessions.get(id) || null, on: (fn) => listeners.push(fn) };
}
