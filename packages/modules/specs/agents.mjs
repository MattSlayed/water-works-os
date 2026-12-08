// The Spec Triage agent (job brief design §5). Its mailbox, mail-address rule, sheet and tables are the pack's
// profiles.specs; the site manager is the person whose role is SITE.managerRole.
import { PROFILES, SITE, roleOf } from "@novatek/core";
import { correctionsFor } from "@novatek/core/base-ops/reads.mjs";
import { matchAssets, readValue, authorityOf, rank, decide } from "./specs.mjs";

const spec = { version: "1.0.0", owner: "P-002", name: "Spec Triage", purpose: "Read mail, files, sheets, drawings and chat for asset specs; propose one answer for the site manager to confirm", trigger: { kind: "schedule", every: "each plant day" },
  tools: ["record_spec_candidates", "update_spec", "withdraw_spec_change"], autonomy: { record_spec_candidates: "act", update_spec: "propose", withdraw_spec_change: "act" }, approver: "P-001",
  reads: [{ source: "connector:m365.mail" }, { source: "connector:m365.files" }, { source: "connector:google.sheets" }] };

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
// Spec Triage's sources, one line each: the site's mailbox, the Engineering folders, the profile's sheet and the site chat.
function specSourceLines(ctx, people, P) {
  const out = [];
  for (const m of ctx.connector("m365.mail").list(P.mailbox)) {
    const from = m.from.emailAddress.address, author = people.find((p) => P.mailOf(p) === from.toLowerCase());
    String((m.body || {}).content || "").split(/\n/).forEach((line, lineNo) => out.push({ line, source: { kind: "m365.mail", id: m.id, lineNo, at: m.receivedDateTime, authorId: author ? author.id : null, title: m.subject, from } }));
  }
  for (const f of ctx.connector("m365.files").list("Engineering")) {
    const a = f.attachmentId && ctx.attachment(f.attachmentId);
    if (!a || !a.textLayer) continue;
    const path = f.parentReference.path.replace("/drive/root:/", ""), dated = (a.textLayer.match(/^Date: (\S+)/m) || [])[1];
    a.textLayer.split("\n").forEach((line, lineNo) => out.push({ line, source: { kind: "m365.files", id: a.id, lineNo, at: dated || f.createdDateTime, authorId: null, title: f.name, path, text: a.textLayer } }));
  }
  // the sheet's column for the profile's measure; its header names the unit
  const { range, measure } = P.sheet, rows = ctx.connector("google.sheets").values(range).values || [];
  const head = rows[0] || [], col = head.findIndex((h) => new RegExp(esc(measure), "i").test(h)), when = head.findIndex((h) => /updated/i.test(h));
  if (col >= 0) rows.slice(1).forEach((row, i) => out.push({ line: row[0], cell: row[col], unit: P.measures[measure].units.find((u) => new RegExp(`\\b${esc(u)}\\b`).test(head[col])) || null,
    source: { kind: "google.sheets", id: `${range}#${i + 2}`, at: row[when] || null, authorId: null, title: `${range.split("!")[0]}, row ${row[0]}` } }));
  for (const m of ctx.list("Message", (x) => x.direction === "in" && x.text)) out.push({ line: m.text, source: { kind: "chat", id: m.id, at: m.at, authorId: m.from, title: `chat from the ${roleOf(ctx, m.from) || "works chat"}`, from: m.from } }); // a role, never a name (fix wave 2, U1)
  return out;
}

// Job brief design §5: read every source, tie each line to an asset, rank the candidates for each spec, and propose
// one answer when they differ from what is confirmed. It never writes a Spec; the site manager confirms.
function logic(ctx) {
  const P = PROFILES.specs, tables = { measures: P.measures, units: P.units }, site = { managerRole: SITE.managerRole, mailOf: P.mailOf };
  const people = ctx.list("Person").map((p) => ({ id: p.id, name: p.name, role: p.role }));
  const specs = ctx.list("Spec", (x) => !ctx.scope.assetId || x.assetId === ctx.scope.assetId);
  const withSpec = new Set(specs.map((x) => x.assetId));
  const assets = ctx.list("Asset", (a) => a.positionTag).map((a) => ({ id: a.id, positionTag: a.positionTag, kks: (ctx.get(a.positionId) || {}).kks || null, name: a.name, template: a.template }));
  const cands = [];
  for (const src of specSourceLines(ctx, people, P)) {
    const hits = matchAssets(src.line, assets).filter((h) => withSpec.has(h.assetId));
    if (!hits.length) continue;
    const v = src.cell !== undefined ? readValue(src.cell, { ...tables, measure: P.sheet.measure, unit: src.unit }) : readValue(src.line, tables);
    if (!v) continue;
    const authority = authorityOf(src.source, people, site);
    for (const h of hits) {
      const a = assets.find((x) => x.id === h.assetId), sp = specs.find((x) => x.assetId === h.assetId && x.key === v.key);
      if (!sp) continue;
      cands.push({ id: `SCD-${src.source.id.replace(/[^\w-]+/g, "_")}-${a.positionTag}`, subject: a.id, specId: sp.id, key: v.key, lo: v.lo, hi: v.hi, target: v.target, unit: v.unit, condition: v.condition,
        source: { kind: src.source.kind, id: src.source.id, lineNo: src.source.lineNo ?? null, at: src.source.at, authorId: src.source.authorId, title: src.source.title },
        authority, grade: h.tie ? "AMBIGUOUS" : v.grade, matchedBy: h.matchedBy, verdict: null, reason: null });
    }
  }
  const proposals = [];
  for (const sp of specs) {
    const mine = cands.filter((c) => c.specId === sp.id);
    if (!mine.length) continue;
    const asset = assets.find((a) => a.id === sp.assetId);
    // what the site manager rejected, or edited to something else, is not proposed again from the same source
    const rejected = ctx.list("Proposal", (p) => p.action === "update_spec" && ["rejected", "edited"].includes(p.state) && p.params.specId === sp.id)
      .map((p) => ({ sourceId: p.params.sourceId, value: p.params.sourceValue ?? null, lo: p.params.lo, hi: p.params.hi }));
    const { winner, passedOver } = rank(mine, { corrections: correctionsFor(ctx, asset), rejected });
    for (const po of passedOver) Object.assign(mine.find((c) => c.id === po.candidateId), { verdict: "passed over", reason: po.reason });
    if (!winner) continue;
    const sensor = ctx.sensorsFor(sp.assetId).find((x) => x.unit === sp.unit && Array.isArray(x.range));
    const d = decide(winner, sp, { ratedRange: sensor ? sensor.range : null });
    if (d.kind === "agrees") { winner.verdict = "supports"; ctx.think(`${sp.id}: ${winner.source.title} agrees with v${sp.version}.`); continue; }
    // the confirmed spec is the site manager's own word as of its confirmation: an older source does not reopen it
    if (String(winner.source.at) <= String(sp.confirmedAt)) { winner.verdict = "passed over"; winner.reason = "older than the confirmed spec"; ctx.think(`${sp.id}: ${winner.source.title} is older than v${sp.version}.`); continue; }
    winner.verdict = "winner";
    proposals.push({ sp, winner, d, passedOver });
  }
  if (cands.length) ctx.act("record_spec_candidates", { candidates: cands });
  // a spec change the sources no longer support is withdrawn, so the brief and the queue never show a stale value
  for (const sp of specs) {
    const want = proposals.find((x) => x.sp.id === sp.id);
    for (const p of ctx.list("Proposal", (x) => x.action === "update_spec" && x.state === "open" && x.params.specId === sp.id))
      if (!want || p.params.lo !== want.d.lo || p.params.hi !== want.d.hi || p.params.fromVersion !== sp.version) ctx.act("withdraw_spec_change", { proposalId: p.id, reason: want ? "a newer source supersedes it" : "the sources no longer support it" });
  }
  for (const { sp, winner, d, passedOver } of proposals) {
    if (ctx.list("Proposal", (p) => p.action === "update_spec" && p.state === "open" && p.params.specId === sp.id && p.params.lo === d.lo && p.params.hi === d.hi).length) { ctx.think(`${sp.id}: already waiting for the site manager.`); continue; }
    const why = winner.authority === "manager" ? `The site manager's newest instruction: ${winner.source.title} (${String(winner.source.at).slice(0, 10)}).` : `The highest authority, newest: ${winner.source.title} (${String(winner.source.at).slice(0, 10)}).`;
    ctx.act("update_spec", { specId: sp.id, assetId: sp.assetId, lo: d.lo, hi: d.hi, target: d.target, unit: sp.unit, condition: winner.condition, candidateId: winner.id, sourceId: winner.source.id, sourceValue: winner.target ?? winner.lo, fromVersion: sp.version, why, flag: d.flag,
      passedOver: passedOver.map((po) => { const c = mine(po.candidateId); return { candidateId: po.candidateId, title: c.source.title, value: c.target ?? c.lo, reason: po.reason }; }) });
  }
  function mine(id) { return cands.find((c) => c.id === id); }
}

export const SPEC_TRIAGE = { spec, logic };

// Runs Spec Triage as the site manager, the one person who confirms what it proposes; the trigger names who asked. Null with no site manager.
export function triage(sys, scope = null, by = null) {
  const sm = SITE.managerRole ? sys.ont.list("Person").find((p) => p.role === SITE.managerRole) : null;
  return sm ? sys.runtime.run("Spec Triage", { actingUser: { id: sm.id, kind: "person", clearance: sm.clearance, role: sm.role }, chain: false, scope, trigger: { kind: scope ? "manual" : "schedule", by } }) : null;
}
