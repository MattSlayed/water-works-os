// Reads every module shares (platform design 6.3a): what corrects a job and what an asset's specs read. Not registered as functions.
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

// The asset's specs, each with the latest numeric field reading the view may see, matched and filtered as band_check
// does (src/assess.mjs). Shared by the Specs tab and asset_context.
// jobs: false skips a job's readings (an outside assistant whose role gets no past jobs, review 2026-11-21)
export function specsWithLatest(view, assetId, { jobs = true } = {}) {
  const readings = view.list("Reading", (r) => r.assetId === assetId && Number.isFinite(Number(r.value)) && (jobs || !(r.executionId || r.workOrderId || view.get(r.targetId)?.type === "Part"))).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const latestOf = (m) => { const r = readings.find((x) => String(x.measure).toLowerCase() === String(m).toLowerCase()); return r ? { id: r.id, value: r.value, unit: r.unit, at: r.at, source: r.source || "field" } : null; };
  return view.list("Spec", (x) => x.assetId === assetId).map((sp) => ({ ...sp, latest: latestOf(sp.measure) }));
}
