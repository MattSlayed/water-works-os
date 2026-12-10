// The three control words (agents design: who decides) as the engine's own rule, on /api/agents, and on the dials, approvals and recommendations.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { controlMode } from "@novatek/core/registry.mjs";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// a fresh system and server per mutating test; the read-only test shares one
const boot = async () => {
  const sys = createSystem({ seed: 7 });
  const srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, path, as, body) => {
    const res = await fetch(base + path, { method, headers: { ...(as ? { "x-acting-user": as } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  return { sys, get: (path, as = "P-001") => call("GET", path, as), put: (path, body, as = "P-002") => call("PUT", path, as, body), close: () => srv.close() };
};
let shared;
before(async () => { shared = await boot(); });
after(() => shared.close());

test("controlMode: the engine's own rule, in three words", () => {
  const live = (enabled = true) => ({ mode: "bounded", tools: [{ action: "raise_alert", enabled }] });
  assert.equal(controlMode("raise_alert", "act", live()), "policy");
  assert.equal(controlMode("raise_alert", "propose", null), "approves");
  assert.equal(controlMode("raise_alert", "notify", null), "decides");
  assert.equal(controlMode("raise_alert", "act", { mode: "assisted" }), "approves");
  assert.equal(controlMode("draft_document", "draft", { mode: "assisted" }), "policy");
  assert.equal(controlMode("raise_alert", "act", { mode: "shadow" }), "decides");
  assert.equal(controlMode("raise_alert", "act", live(false)), "decides");
  assert.equal(controlMode("schedule_work", "act", null), "approves"); // its ceiling is propose
  assert.equal(controlMode("open_permit", "act", null), "decides");   // human-only
  assert.equal(controlMode("no_such_action", "act", null), "decides");
  assert.equal(controlMode("raise_alert", "act", { state: "paused" }), "decides"); // the engine refuses every act of a paused or retired agent
  assert.equal(controlMode("raise_alert", "act", { state: "retired" }), "decides");
});

test("/api/agents carries each action's control word, and a dial change returns the new one", async () => {
  const ag = (await shared.get("/api/agents")).json, by = (n) => ag.find((a) => a.name === n).control;
  assert.deepEqual(by("Scheduler"), { schedule_work: "approves" });
  assert.deepEqual(by("Asset Watch"), { raise_alert: "policy" });
  assert.deepEqual(by("Site Agent"), { draft_document: "policy" });
  assert.deepEqual(by("Parts Readiness"), { reserve_parts: "policy", raise_purchase_requisition: "approves" });
  const { CONTROL } = await import("../web/render.js");
  for (const a of ag) for (const id of Object.values(a.control)) assert.ok(Object.hasOwn(CONTROL, id), `${a.name}: ${id}`);
  const own = await boot();
  try {
    const dial = (level) => own.put("/api/agents/Asset%20Watch/autonomy", { action: "raise_alert", level });
    const r = await dial("notify");
    assert.equal(r.status, 200); assert.equal(r.json.control.raise_alert, "decides");
    assert.deepEqual((await own.get("/api/agents")).json.find((a) => a.name === "Asset Watch").control, { raise_alert: "decides" });
    assert.equal((await dial("propose")).json.control.raise_alert, "approves");
  } finally { own.close(); }
});

test("the words, the legend, and where they show", async () => {
  const { controlPill, controlLegendHtml } = await import("../web/render.js"), { recsHtml } = await import("../web/overview.js");
  assert.ok(controlPill("policy", esc).includes(">policy decides<") && controlPill("policy", esc).includes('class="cw cw-policy"'));
  assert.equal(controlPill("nope", esc), "");
  const key = controlLegendHtml(esc);
  for (const x of ["A person decides and acts; the agent may only point it out.", "The agent proposes; nothing happens until a person approves it.", "The agent acts on its own within its set limits, and every act is recorded.", "nothing turns a proposal into an act"]) assert.ok(key.includes(x), x);
  const r = recsHtml({ items: [{ kind: "proposal", id: "P", href: "#/proposals", severity: "medium", tag: null, title: "Schedule work", line: "x", at: null }, { kind: "alert", id: "A", href: "#", severity: "high", tag: null, title: "T", line: "y", at: null }], counts: { proposals: 1, alerts: 1, mine: 0 } }, esc);
  assert.ok(r.includes(">a person approves<") && r.includes(">a person decides<") && r.includes("What the control words mean"));
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), ag = app.slice(app.indexOf("  async agents()"), app.indexOf("  async proposals()")), pr = app.slice(app.indexOf("  async proposals()"));
  for (const x of ["controlPill(a.control[t], esc)", "controlLegendHtml(esc)", "r.control[s.dataset.action]"]) assert.ok(ag.includes(x), x);
  for (const x of ['controlPill("approves", esc)', "controlLegendHtml(esc)"]) assert.ok(pr.includes(x), x);
});
