// Plan 2026-11-20 Phase B4 (ruling 11): history on boards. A History card of the last three closed jobs, the Past jobs
// filter, and a work order's assignee named only to a viewer who holds that person; the board agent gets labels only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSystem } from "../src/system.mjs";
import { prefill } from "../src/boards.mjs";
import { boardPreface } from "../src/board-agent.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { lastClosed } from "../web/board-agent.js";
import { recordHtml } from "../web/board.js";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const tech = { id: "P-028", clearance: "technician" }, mgr = { id: "P-001", clearance: "manager" };

test("a new asset board keeps its open work order and adds one History card of the last three closed jobs, newest first", () => {
  const { ont, tel } = createSystem({ seed: 7 });
  const p = prefill(ont.view(mgr), ont, tel, "AST-85704"), recs = p.cards.filter((c) => c.kind === "record");
  assert.deepEqual(recs.map((c) => c.ref.ids), [["WO-26043"], ["WO-26005", "WO-26008", "WO-26042"]]);
  // a closed job private to named people, or above the creator's view, is left out
  ont.upsert({ id: "WO-26005", type: "WorkOrder", audience: ["P-001"] });
  ont.upsert({ id: "WO-26008", type: "WorkOrder", minClearance: "manager" });
  ont.upsert({ id: "WO-T-1", type: "WorkOrder", assetId: "AST-85704", state: "closed", closed: "2025-01-02", title: "old" });
  assert.deepEqual(prefill(ont.view(tech), ont, tel, "AST-85704").cards.filter((c) => c.kind === "record").map((c) => c.ref.ids), [["WO-26043"], ["WO-26042", "WO-T-1"]]);
});

test("a work order's board has the History card too, without the origin", () => {
  const { ont, tel } = createSystem({ seed: 7 });
  const p = prefill(ont.view(mgr), ont, tel, "WO-26005");
  assert.deepEqual(p.cards.filter((c) => c.kind === "record").map((c) => c.ref.ids), [["WO-26005"], ["WO-26043"], ["WO-26008", "WO-26042"]]);
});

test("Past jobs lists the asset's closed work orders newest first", () => {
  const wos = [{ id: "WO-1", state: "closed", closed: "2026-03-03" }, { id: "WO-2", state: "open", planned: "2026-12-01" }, { id: "WO-3", state: "closed", closed: "2026-07-18" },
    { id: "WO-4", state: "cancelled", closed: "2026-09-01" }, { id: "WO-5", state: "closed", closed: "2026-07-18" }, { id: "WO-6", state: "closed", closed: "2026-08-01", audience: ["P-1"] }];
  assert.deepEqual(lastClosed(wos).map((w) => w.id), ["WO-5", "WO-3", "WO-1"]);
  const src = readFileSync(new URL("../web/board.js", import.meta.url), "utf8"), dlg = src.slice(src.indexOf("async function addDialog"), src.indexOf("// ---- the board menu"));
  assert.match(dlg, /data-past/);
  assert.match(dlg, /lastClosed\(/);
});

test("a record card names a work order's assignee only when the viewer's own view holds that person", () => {
  const wo = { id: "WO-26005", type: "WorkOrder", title: "Corrective: High-lift pump B", state: "closed", closed: "2026-07-18", assigneeId: "P-034" };
  assert.match(recordHtml([{ id: wo.id, object: wo, who: "Sipho Mokoena" }], esc), /<p>assigned to Sipho Mokoena<\/p>/);
  assert.ok(!/assigned|P-034/.test(recordHtml([{ id: wo.id, object: wo, who: null }], esc)));
  assert.match(recordHtml([{ id: wo.id, object: wo, who: "Sipho Mokoena" }, { id: "WO-2", object: { ...wo, id: "WO-2" } }], esc), /closed · closed 2026-07-18 · assigned to Sipho Mokoena<\/span>/);
  // the name is read at the viewer's own view (no ?level=), the record at the board's
  const src = readFileSync(new URL("../web/board.js", import.meta.url), "utf8"), fn = src.slice(src.indexOf("async function renderRecord"), src.indexOf("function renderNote"));
  assert.match(fn, /api\(`\/api\/objects\/\$\{enc\(pid\)\}`\)/);
});

test("the board agent gets the History card as ids only: no assignee's name or id", async () => {
  const sys = createSystem({ seed: 7 }), { ont } = sys;
  const b = ont.get(sys.actions.invoke({ action: "create_board", params: { originId: "AST-85704" }, actor: { kind: "person", ...tech } }).decision.objects[0]);
  assert.ok(b.cards.some((c) => c.ref.ids.join() === "WO-26005,WO-26008,WO-26042"));
  const assignees = ["WO-26005", "WO-26008", "WO-26042"].map((id) => ont.get(ont.get(id).assigneeId));
  const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel: sys.tel, crosswalk: {} });
  const nobody = { id: null, clearance: b.minClearance }; // a board ask reads as nobody at the board's level
  const read = JSON.stringify([boardPreface(ont, b), ...(await Promise.all(["WO-26005", "WO-26008", "WO-26042"].map((id) => tools.find((t) => t.name === "get").run({ id }, nobody))))]);
  assert.match(read, /WO-26005, WO-26008, WO-26042/);
  for (const p of assignees) { assert.ok(!read.includes(p.name), p.name); assert.ok(!read.includes(p.id), p.id); }
});
