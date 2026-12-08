// The Root Cause routes, mounted under /api/m/root-cause (the server keeps the old /api/rca paths as aliases).
const fail = (status, message) => Object.assign(new Error(message), { status });

export const routes = [
  // runs the agent as the viewer and returns the report it drafted
  { method: "POST", path: "/run", handler: async ({ sys, viewer, body }) => {
    const b = await body(), { ont } = sys;
    if (!b.targetId || !ont.view(viewer).get(b.targetId)) throw fail(404, "not found");
    const r = sys.runtime.run("Root Cause", { actingUser: viewer, scope: { targetId: b.targetId }, chain: false, trigger: { kind: "console", by: viewer.id } });
    const out = r.outputs.find((o) => o.action === "draft_document" && o.status === "done");
    if (!out) throw fail(400, (r.refusals[0] || {}).reason || r.error || "no report");
    return ont.view(viewer).get(ont.get(out.ref).objects[0]);
  } },
  { method: "GET", path: "/reports/:id", handler: ({ sys, viewer, params: [id] }) => {
    const d = sys.ont.view(viewer).get(id);
    if (!d || d.type !== "Draft" || d.kind !== "rca") throw fail(404, "not found");
    return d;
  } }
];
