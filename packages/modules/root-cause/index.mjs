// The Root Cause module (platform design §6.4): the Root Cause agent and its report routes. The graph is core's; the
// pack's profiles["root-cause"] and FUNCTIONS.travelWindow give what flows and how long it takes.
import { rank as clearanceRank } from "@novatek/core/ontology.mjs";
import { rootCause, rcaSummary } from "./rca.mjs";
import { routes } from "./routes.mjs";

const spec = { version: "1.0.0", owner: "P-002", name: "Root Cause", delegable: true, scopeKeys: ["targetId", "alertId"], whenToUse: "Use it to explain why an alert fired or an asset misbehaves, with ranked causes and their evidence.", purpose: "Explain an alert: rank the local and upstream causes from the process graph, the region and history, with their evidence and the hypotheses rejected", trigger: { kind: "event", on: "Alert ranked high" }, tools: ["draft_document"], autonomy: { draft_document: "act" } };

function logic(ctx) {
  const targetId = ctx.scope.alertId || ctx.scope.targetId, t = targetId && ctx.get(targetId);
  if (!t) return ctx.think("Nothing in scope to explain.");
  const r = rootCause(ctx, { targetId, at: ctx.scope.at });
  ctx.think(`${r.verdict}: ${r.causes.map((c) => `${c.label} (${c.kind})`).join(", ") || r.why}.`);
  // levelled by what it cites, as Work Pack is, so the engineers it is for read it (fix wave 3, V1); never below any cite
  const cited = [targetId, r.symptom?.id, r.symptom?.sensorId, ...r.causes.flatMap((c) => [c.id, ...(c.evidence || []).map((e) => e.id)]), ...r.rejected.flatMap((x) => [x.id, ...(x.peers || [])])];
  const level = cited.map((id) => id && ctx.levelOf(id)).filter(Boolean).reduce((a, c) => (clearanceRank(c) > clearanceRank(a) ? c : a), "technician");
  ctx.act("draft_document", { kind: "rca", title: `Root cause: ${t.title || t.name || targetId}`, body: rcaSummary(r), aboutId: targetId, assetId: r.symptom ? r.symptom.id : null, minClearance: level, data: r });
}

export default {
  id: "root-cause", version: "1.0.0", core: "^0.1.0", name: "Root Cause", painPoint: "The same fault keeps coming back",
  requires: [], needs: ["processGraph"], agents: [{ spec, logic }], routes
};
