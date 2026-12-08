// The Specs tab's routes, mounted under /api/m/specs (the server keeps the old /api/assets/:id/specs paths as aliases).
import { PROFILES } from "@novatek/core";
import { catalogueAllows } from "@novatek/core/registry.mjs";
import { correctionsFor, specsWithLatest } from "@novatek/core/base-ops/reads.mjs";
import { triage } from "./agents.mjs";

const notFound = () => Object.assign(new Error("not found"), { status: 404 });

// May this viewer read a source's own text? Mail, files and sheets by IT's catalogue for their role; a chat message
// or a document by whether they can see it. Anyone who can see a spec sees its citations (job brief design §4.2).
const readsSource = (ont, v, src) => {
  if (!src) return false;
  if (["m365.mail", "m365.files", "google.sheets"].includes(src.kind)) return catalogueAllows(ont, { kind: src.kind, op: "read", role: (ont.get(v.id) || {}).role }).ok;
  return !!ont.view(v).get(src.id);
};
// a candidate stores a citation only; its line is read from the source when someone allowed to read it asks
const sourceText = ({ ont, connectors: c }, src) => {
  if (!src || !c) return null;
  if (src.kind === "m365.mail") { const m = c.m365.mail.list(PROFILES.specs.mailbox).find((x) => x.id === src.id); return m ? String((m.body || {}).content || "").split(/\n/)[src.lineNo || 0] || null : null; }
  if (src.kind === "m365.files") { const a = c.attachment(src.id); return a && a.textLayer ? a.textLayer.split("\n")[src.lineNo || 0] || null : null; }
  if (src.kind === "google.sheets") { const [range, row] = String(src.id).split("#"); const r = (c.google.sheets.values(range).values || [])[Number(row) - 1]; return r ? r.join(" · ") : null; }
  if (src.kind === "chat") { const m = ont.get(src.id); return m ? m.text : null; }
  return null;
};
const textFor = (sys, v, src) => (readsSource(sys.ont, v, src) ? sourceText(sys, src) : null);
const cite = (sys, v, c) => ({ id: c.id, sourceId: c.source.id, title: c.source.title, kind: c.source.kind, at: c.source.at, authorId: c.source.authorId, authority: c.authority, grade: c.grade, verdict: c.verdict, reason: c.reason,
  lo: c.lo, hi: c.hi, target: c.target, unit: c.unit, text: textFor(sys, v, c.source) });

function specsPayload(sys, v, assetId) {
  const { ont } = sys, view = ont.view(v), asset = view.get(assetId);
  if (!asset) throw notFound();
  const specs = specsWithLatest(view, assetId).map((sp) => {
    const p = ont.list("Proposal", (x) => x.action === "update_spec" && x.state === "open" && x.params.specId === sp.id).sort((a, b) => String(b.created).localeCompare(String(a.created)))[0];
    const c = p && ont.get(p.params.candidateId);
    return { ...sp, pending: p ? { proposalId: p.id, lo: p.params.lo, hi: p.params.hi, target: p.params.target, why: p.params.why, flag: p.params.flag || null,
        sourceTitle: c ? c.source.title : null, at: c ? c.source.at : null, text: c ? textFor(sys, v, c.source) : null } : null,
      sources: ont.list("SpecCandidate", (x) => x.specId === sp.id && x.verdict === "supports" && !(sp.sourceRefs || []).some((r) => r.id === x.source.id)).map((x) => cite(sys, v, x)) };
  });
  const open = view.list("WorkOrder", (w) => w.assetId === assetId && !["closed", "cancelled"].includes(w.state)).sort((a, b) => String(b.planned).localeCompare(String(a.planned)))[0];
  // a correction made on a project shows where it came from
  const corrections = correctionsFor(view, asset).map((c) => ({ ...c, inheritedFrom: c.fromId && (ont.get(c.fromId) || {}).type === "Project" ? c.fromId : null }));
  return { asset: { id: asset.id, positionTag: asset.positionTag, template: asset.template || null }, specs, corrections, candidates: view.list("SpecCandidate", (x) => x.subject === assetId).map((x) => cite(sys, v, x)), workOrderId: open ? open.id : null };
}

export const routes = [
  { method: "GET", path: "/assets/:id", handler: ({ sys, viewer, params }) => specsPayload(sys, viewer, params[0]) },
  { method: "POST", path: "/assets/:id/recheck", handler: ({ sys, viewer, params: [id] }) => {
    if (!sys.ont.view(viewer).get(id)) throw notFound();
    const r = triage(sys, { assetId: id }, viewer.id); // runs as the site manager; the trigger names who asked
    return { runId: r && r.id, proposals: sys.ont.list("Proposal", (p) => p.action === "update_spec" && p.state === "open" && p.params.assetId === id).map((p) => p.id) };
  } }
];
