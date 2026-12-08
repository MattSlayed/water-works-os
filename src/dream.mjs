// The plant dream (floor story design §8): each plant day it reads the KG and works in three tiers, every write through
// a typed action with its audit row.
//   1. derived, rebuildable, no change of meaning: SIMILAR_TO links, "possibly stale" flags on unverified notes, recurrence
//      counts (Pattern), and the day's rollups (written with the report);
//   2. on unverified candidates only: duplicates merge into the earliest, crediting every contributor, undone by unmerge;
//   3. everything else is an item in the DreamReport for an engineer: contradictions, retirements, candidates to verify that
//      repeat a verified note, patterns and their stewards. A verified note, a procedure or an agent release is never changed here.
// Deterministic; Claude only rewords contradiction and pattern items afterwards (wordDream), metered, with the template
// text as the fallback. Items and patterns name assets, steps and agents, never people.
import { createHash } from "node:crypto";
import { hashEmbed } from "@novatek/core/kg/embed.mjs";
import { unnamer } from "@novatek/core/kg/privacy.mjs";
import { REASON_LABELS } from "./agent-release.mjs";
import { askClaude } from "@novatek/core/llm.mjs";
import { costOf } from "@novatek/core/spend.mjs";
import { DREAM_CATEGORIES, awaitingTranscript } from "./actions-legacy.mjs";
import { DREAM_NEVER } from "@novatek/core/harness.mjs";

export const MAX_ITEMS = 20, SIMILAR = 0.6, WORDING_CAP = 10;
const DAY = 864e5, WINDOW_DAYS = 7, RECUR = 3;
const SAFETY = /\b(isolat\w*|permit|lock ?out|chlorine|confined|guard|arc flash)\b/i;
const live = (n) => n.state !== "withdrawn" && n.state !== "merged" && n.status !== "deprecated";
const dot = (a, b) => a.reduce((s, x, i) => s + x * (b[i] || 0), 0);
const ok = (r) => r?.status === "done";

// Similar pairs within one family (or asset), and the single-link groups they make. index: anything with
// similarity(a, b) -> score | null (the semantic index); without a score for a pair, the word-hash embedding decides.
export function clusters(index, notes, { threshold = SIMILAR, family = (n) => n.assetId } = {}) {
  const vec = new Map(), hv = (n) => vec.get(n.id) ?? vec.set(n.id, hashEmbed(n.text)).get(n.id);
  const pairs = [];
  for (let i = 0; i < notes.length; i++) for (let j = i + 1; j < notes.length; j++) {
    const [a, b] = [notes[i], notes[j]].sort((x, y) => x.id.localeCompare(y.id)), f = family(a);
    if (f == null || f !== family(b)) continue;
    const score = index?.similarity?.(a.id, b.id) ?? Math.round(dot(hv(a), hv(b)) * 100) / 100;
    if (score >= threshold) pairs.push({ a: a.id, b: b.id, score: Math.min(1, score) });
  }
  const group = new Map(notes.map((n) => [n.id, new Set([n.id])]));
  for (const { a, b } of pairs) { const g = group.get(a), h = group.get(b); if (g !== h) for (const id of h) { g.add(id); group.set(id, g); } }
  return { pairs, groups: [...new Set(group.values())].filter((g) => g.size > 1).map((g) => notes.filter((n) => g.has(n.id))) };
}

// What two notes disagree on, or null: the end (drive or non-drive), the side (left or right), or one measure more than
// 10% apart. shortcut: words and units only; a model judging method would catch more, once wording is trusted with it.
const UNIT = /(\d+(?:\.\d+)?)\s*(nm|mm|bar|kpa|rpm|kw|°c|l\/s|m3\/h)\b/gi;
const factsOf = (t) => {
  const s = String(t).toLowerCase(), nde = /\bnon[- ]?drive\b|\bnde\b/.test(s), de = /\bdrive end\b|\bde\b/.test(s.replace(/\bnon[- ]?drive end\b|\bnde\b/g, ""));
  const left = /\bleft\b/.test(s), right = /\bright\b/.test(s);
  const values = {};
  for (const m of s.matchAll(UNIT)) values[m[2]] ??= Number(m[1]);
  return { end: nde === de ? null : nde ? "non-drive end" : "drive end", side: left === right ? null : left ? "left" : "right", values };
};
export const disagreement = (x, y) => {
  const p = factsOf(x), q = factsOf(y);
  for (const k of ["end", "side"]) if (p[k] && q[k] && p[k] !== q[k]) return `${p[k]} against ${q[k]}`;
  for (const [u, v] of Object.entries(p.values)) { const w = q.values[u]; if (w != null && Math.max(v, w) > 1.1 * Math.min(v, w)) return `${v} ${u} against ${w} ${u}`; }
  return null;
};
// pairs about the same asset or the same procedure step that disagree
export function contradictions(notes, { stepKey = (n) => (n.procedureId && n.step != null ? `${n.procedureId}:${n.step}` : null) } = {}) {
  const out = [];
  for (let i = 0; i < notes.length; i++) for (let j = i + 1; j < notes.length; j++) {
    const a = notes[i], b = notes[j], k = stepKey(a);
    if (!((a.assetId && a.assetId === b.assetId) || (k && k === stepKey(b)))) continue;
    const why = disagreement(a.text, b.text);
    if (why) out.push({ a, b, why });
  }
  return out;
}

// notes on a procedure version a newer released version of the same template has replaced
export function superseded(notes, procedures) {
  const byId = new Map(procedures.map((p) => [p.id, p])), current = new Map();
  for (const p of procedures) if (p.state === "released" && (current.get(p.template)?.version ?? -1) < p.version) current.set(p.template, p);
  return notes.flatMap((n) => { const p = byId.get(n.procedureId), cur = p && current.get(p.template); return cur && cur.version > p.version ? [{ note: n, from: p, by: cur }] : []; });
}

// Recurrence since a time, each a Pattern with an id from what it is about: faults by asset family and step, rejections
// by agent and reason code, questions by the asset answers cite. Never who wrote, raised, rejected or asked: an answer kept
// for its asker (an audience) lends its count only, never its id or words.
export function patterns(ont, since, { min = RECUR } = {}) {
  const after = (o) => String(o.at || "") >= since, out = [], day = since.slice(0, 10);
  const add = (kind, key, subject, cites, text, count = cites.length) => out.push({ id: `PAT-${createHash("sha256").update(`${kind}|${key}`).digest("hex").slice(0, 12)}`, type: "Pattern", kind, subject, key, count, since, cites, text });
  const procs = new Map(ont.list("Procedure").map((p) => [p.id, p]));
  const atStep = Map.groupBy([...ont.list("KnowledgeNote", (n) => n.state !== "withdrawn" && !n.audience), ...ont.list("Issue", (i) => !i.audience)].filter((o) => after(o) && procs.get(o.procedureId) && o.step != null),
    (o) => `${procs.get(o.procedureId).template}:${o.step}`);
  for (const [key, os] of atStep) {
    const assets = new Set(os.map((o) => o.assetId).filter(Boolean));
    if (os.length < min || assets.size < 2) continue;
    const [family, step] = key.split(":"), text = procs.get(os[0].procedureId).steps.find((s) => s.step === Number(step))?.text;
    add("fault", key, { assetFamily: family }, os.map((o) => o.id), `Recurring at ${family.replace(/_/g, " ")} step ${step}${text ? ` (${text})` : ""}: ${os.length} notes and issues on ${assets.size} assets since ${day}`);
  }
  for (const [key, ls] of Map.groupBy(ont.list("LearnedEval", (l) => after(l) && !l.audience), (l) => `${l.agent}|${l.reasonCode || "unsaid"}`)) {
    if (ls.length < min) continue;
    const code = ls[0].reasonCode;
    add("rejection", key, { agent: ls[0].agent }, ls.map((l) => l.id), `${ls[0].agent}: ${ls.length} proposals turned down for ${code ? REASON_LABELS[code] || code : "a reason not coded"} since ${day}`);
  }
  const asked = new Map();
  for (const a of ont.list("Answer", after)) {
    const assets = new Set((a.citations || []).map((c) => { const o = ont.get(String(c?.id).split(/[@#]/)[0]); return o?.type === "Asset" ? o.id : o?.assetId; }).filter(Boolean));
    for (const id of assets) (asked.get(id) || asked.set(id, []).get(id)).push(a.audience ? null : a.id);
  }
  for (const [assetId, ids] of asked) if (ids.length >= min) add("question", assetId, { assetId }, [assetId, ...ids.filter(Boolean)], `${ont.get(assetId)?.positionTag || assetId} came up in ${ids.length} Site Agent answers since ${day}`, ids.length);
  return out;
}

// contradictions first, then anything safety-related, then the rest by category
const impact = (it, safe) => (it.category === "contradiction" ? 0 : safe ? 1 : 2 + DREAM_CATEGORIES.indexOf(it.category));

// The dream itself, as the Plant Dream's logic (ctx: its run's context). Returns what it did.
export function dream(ctx, { maxItems = MAX_ITEMS, threshold = SIMILAR } = {}) {
  const since = new Date(Date.parse(ctx.now) - WINDOW_DAYS * DAY).toISOString(), reportId = `DRM-${ctx.today}`, un = unnamer(ctx);
  const tagOf = (id) => (id && ctx.get(id)?.positionTag) || "no asset";
  const procs = ctx.list("Procedure"), procOf = new Map(procs.map((p) => [p.id, p]));
  // a note with an audience is someone's own: the dream (seeing as SYSTEM) leaves it out of everything it writes; so is a
  // photo-only capture still waiting for its transcript, whose placeholder words match every other one
  const notes = ctx.list("KnowledgeNote", (n) => live(n) && !n.audience && typeof n.text === "string" && !!n.text && !awaitingTranscript(n));
  const family = (n) => (n.assetId && ctx.get(n.assetId)?.template) || n.assetId || null;
  const stepKey = (n) => (procOf.get(n.procedureId) && n.step != null ? `${procOf.get(n.procedureId).template}:${n.step}` : null);
  const written = [], merged = [], items = [];
  const item = (category, subject, why, cites, proposal) => items.push({ category, subject, why: un(why), cites, proposal, key: `${category}|${[...cites].sort().join(",")}` });

  // tier 1: each similar pair linked once; unverified notes on a superseded version flagged
  const { pairs, groups } = clusters({ similarity: ctx.similarity }, notes, { threshold, family });
  for (const { a, b, score } of pairs) if (!ctx.links(a, { rel: "SIMILAR_TO", dir: "out" }).some((l) => l.to === b) && ok(ctx.act("link_similar", { a, b, score }))) written.push(`${a} SIMILAR_TO ${b}`);
  const old = superseded(notes, procs);
  for (const { note, from, by } of old) if (!note.verified && !note.possiblyStale && ok(ctx.act("flag_stale", { noteId: note.id, why: `${by.title} v${by.version} has superseded v${from.version}` }))) written.push(`${note.id} possibly stale`);

  // tier 2: candidates that repeat each other merge into the earliest, unless they disagree with it
  const candidate = (n) => n.status === "candidate" && !n.verified, gone = new Set();
  for (const g of groups) {
    const [into, ...rest] = g.filter(candidate).sort((x, y) => String(x.at).localeCompare(String(y.at)) || x.id.localeCompare(y.id));
    const fromIds = rest.filter((n) => !disagreement(into.text, n.text)).map((n) => n.id);
    if (fromIds.length && ok(ctx.act("merge_candidates", { intoId: into.id, fromIds }))) { merged.push({ intoId: into.id, fromIds }); fromIds.forEach((id) => gone.add(id)); }
  }
  const left = notes.filter((n) => !gone.has(n.id));

  // tier 3: proposals for an engineer
  for (const { a, b } of contradictions(left, { stepKey })) {
    // the verified one is what the item is about; between equals, the newer. The proposal archives the other, if the engineer agrees.
    const [s, t] = a.verified && !b.verified ? [a, b] : b.verified && !a.verified ? [b, a] : String(a.at) >= String(b.at) ? [a, b] : [b, a];
    item("contradiction", s.id, `${tagOf(s.assetId)} (${s.id}${s.verified ? ", verified" : ""}) and ${tagOf(t.assetId)} (${t.id}) disagree: ${disagreement(s.text, t.text)}. An engineer decides which stands; the dream never resolves it.`,
      [s.id, t.id], { action: "archive", params: { noteId: t.id } });
  }
  for (const { note, from, by } of old) if (note.verified) {
    item("retire", note.id, `${note.id} on ${tagOf(note.assetId)} is about step ${note.step} of ${from.title} v${from.version}, which v${by.version} has superseded. Archive it, or verify it again against v${by.version}.`,
      [note.id, by.id], { action: "archive", params: { noteId: note.id } });
  }
  for (const g of groups) {
    const ver = g.find((n) => n.verified);
    if (ver) for (const c of g.filter((n) => candidate(n) && !gone.has(n.id) && !disagreement(ver.text, n.text))) {
      item("verify-merge", ver.id, `${c.id} on ${tagOf(c.assetId)} repeats verified ${ver.id}: verify it for its asset, crediting its contributor, or dismiss it.`, [ver.id, c.id], { action: "verify", params: { noteId: c.id, scope: "asset" } });
    }
  }
  // a pattern's items come once, by whether a report has proposed them, not whether the Pattern exists: the cap may have
  // cut them on a night that still wrote the Pattern
  const found = patterns(ctx, since), proposed = new Set(ctx.list("DreamReport").flatMap((r) => (r.items || []).map((i) => `${i.category}|${i.subject}`)));
  for (const p of found) {
    if (!proposed.has(`pattern|${p.id}`)) item("pattern", p.id, `${p.text}.`, [p.id, ...p.cites], { action: "accept_pattern", params: { patternId: p.id } });
    if (!proposed.has(`steward|${p.id}`)) item("steward", p.id, `Put ${p.id} to the stewards who own the change: ${p.kind === "fault" ? "the plant's SOP authors" : "the c-author holders"}.`, [p.id, ...p.cites], { action: "suggest", params: { patternId: p.id } });
  }

  // at most maxItems a night, by impact; the rest are counted, never silently dropped; nothing proposed before comes again
  const before = new Set(ctx.list("DreamReport").flatMap((r) => (r.items || []).map((i) => i.key)));
  const safe = (it) => SAFETY.test(it.why) || it.cites.some((id) => SAFETY.test(String(ctx.get(id)?.text ?? "")));
  const todo = items.filter((i) => !before.has(i.key)).map((i) => [i, impact(i, safe(i))]).sort((x, y) => x[1] - y[1]).map(([i]) => i);
  const start = ctx.get(reportId)?.items?.length || 0, kept = todo.slice(0, Math.max(0, maxItems - start)).map((it, i) => ({ id: `I${start + i + 1}`, ...it })), dropped = todo.length - kept.length;
  ctx.act("write_dream_report", { items: kept, written, merged, dropped, patterns: found });

  // a category a person has promoted applies itself, as the dream's own accept; its item keeps the undo (undo_dream_item)
  const promoted = new Set(ctx.statement.promoted || []);
  for (const it of kept) if (!DREAM_NEVER.includes(it.category) && promoted.has(it.category)) ctx.act("resolve_dream_item", { reportId, itemId: it.id, verdict: "accept" });
  ctx.think(`${written.length} derived writes, ${merged.length} merges, ${kept.length} items${dropped ? `, ${dropped} more counted` : ""}.`);
  return { written, merged, items: kept, dropped };
}

// Claude rewords the contradiction and pattern items of one report, at most cap a night, each call metered; at the cap,
// with no provider or no answer, the template text stays. Async, so the day job runs it after the synchronous dream.
const WORDING = "Reword this finding from a water treatment works' overnight review for the engineer who reviews it at the start of shift. Keep every id, asset tag, value and step number exactly as given; add no facts and no names. One or two plain sentences.";
export async function wordDream({ ont, reportId, spend = null, ask = askClaude, cap = WORDING_CAP }) {
  const r = ont.get(reportId), un = unnamer(ont), done = new Map();
  for (const it of (r?.items || []).filter((i) => ["contradiction", "pattern"].includes(i.category) && !i.worded).slice(0, cap)) {
    if (spend && !spend.allow()) break;
    const text = await ask({ system: WORDING, question: it.why, onUsage: (u) => spend?.record({ kind: "claude", usd: costOf(u) }) }).catch(() => null);
    if (typeof text === "string" && text.trim()) done.set(it.id, un(text.trim()).slice(0, 600));
  }
  // the report may have moved on while Claude answered (a person resolved an item): only the words change
  if (done.size) ont.upsert({ id: reportId, type: "DreamReport", items: ont.get(reportId).items.map((i) => (done.has(i.id) ? { ...i, why: done.get(i.id), worded: true } : i)) });
  return done.size;
}
