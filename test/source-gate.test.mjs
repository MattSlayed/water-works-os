// Source or silence: a permit draft keeps only the lines whose every cite opens for the drafter; the rest are "not written".
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createSystem } from "../src/system.mjs";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const BODY = ["# Permit to work: HLP-B", "", "Stop the pump, then confirm the permit and isolation [PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S02].",
  "Follow the SOP for the casing [DOC-SOP-CENTRIFUGAL_PUMP].", "Wear ear defenders.", "Zone permit in force [PTW-PRJ-2].", "Read the manager's note [DOC-T1].", "Check the made-up clause [DOC-NOPE]."].join("\n");
const boot = () => {
  const { ont, actions } = createSystem({ seed: 7 });
  ont.upsert({ id: "DOC-T1", type: "Document", kind: "SOP", title: "Manager-only note", minClearance: "manager" });
  ont.upsert({ id: "BRD-T1", type: "Board", title: "T1", cards: [{ id: "c1", kind: "note" }], minClearance: "operator" });
  ont.upsert({ id: "CH-T1", type: "Channel", minClearance: "operator", audience: null });
  ont.upsert({ id: "MSG-T1", type: "Message", channelId: "CH-T1", text: "hi", minClearance: "operator", audience: null });
  return { ont, actions, as: (id) => ({ kind: "person", id, clearance: ont.get(id).clearance }) };
};

test("a permit draft keeps only the lines whose source opens for the drafter", () => {
  const { ont, actions, as } = boot();
  const draft = (kind, body, actor) => actions.invoke({ action: "draft_document", params: { kind, title: "Permit draft: HLP-B", body, aboutId: "AST-85704" }, actor });
  const r = draft("permit", BODY, as("P-008"));
  assert.equal(r.status, "done");
  const d = ont.get(r.decision.objects[0]);
  assert.equal(d.body, ["# Permit to work: HLP-B", "", "Stop the pump, then confirm the permit and isolation [PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S02].", "Follow the SOP for the casing [DOC-SOP-CENTRIFUGAL_PUMP].", "Zone permit in force [PTW-PRJ-2]."].join("\n"));
  assert.deepEqual(d.data.notWritten, ["Wear ear defenders.", "Read the manager's note [DOC-T1].", "Check the made-up clause [DOC-NOPE]."]); // hidden reads as missing
  const m = ont.get(draft("permit", BODY, as("P-001")).decision.objects[0]);
  assert.deepEqual(m.data.notWritten, ["Wear ear defenders.", "Check the made-up clause [DOC-NOPE]."]);
  const none = draft("permit", "Wear ear defenders.", as("P-008"));
  assert.equal(none.status, "refused");
  assert.match(none.reason, /not written: no line of the permit draft cites a source you can open/);
  // a fragment that does not exist, a person, a message and a chat are no source; a real step still is; the kind cannot dodge the gate by case
  const bad = ["Step [PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S99].", "Board [BRD-T1#c99].", "Person [P-008].", "Skill [CMP-041].", "Chat [CH-T1].", "Message [MSG-T1].", "Open [PRC-CENTRIFUGAL_PUMP-v3#PRC-CENTRIFUGAL_PUMP-v3-S02]. Card [BRD-T1#c1]."];
  const skipped = ont.get(draft(" Permit ", bad.join("\n"), as("P-001")).decision.objects[0]);
  assert.equal(skipped.kind, "permit");
  assert.deepEqual(skipped.data.notWritten, bad.slice(0, 6));
  assert.equal(skipped.body, bad[6]);
  const h = ont.get(draft("handover", BODY, as("P-008")).decision.objects[0]);
  assert.equal(h.body, BODY); assert.equal(h.data, null);
});

test("notWrittenHtml and the Work page", async () => {
  const { notWrittenHtml } = await import("../web/render.js");
  const h = notWrittenHtml({ data: { notWritten: ["Wear ear defenders.", "<b>x</b>"] } }, esc);
  for (const x of ["Not written: no source (2)", "Wear ear defenders.", "&lt;b&gt;x&lt;/b&gt;"]) assert.ok(h.includes(x), x);
  assert.equal(notWrittenHtml({ data: null }, esc), "");
  const app = fs.readFileSync(new URL("../web/app.js", import.meta.url), "utf8");
  assert.ok(app.slice(app.indexOf("  async work()"), app.indexOf("  async agents()")).includes("notWrittenHtml(d, esc)"));
});
