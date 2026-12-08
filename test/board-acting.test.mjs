// Acting from a board (Industrial Canvas phase 5): raise an issue or draft a work order from a card, as the person, with
// the result carded only when the board's level may see it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { actDraft } from "../web/board.js";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

let srv, base, sys;
before(async () => {
  sys = createSystem({ seed: 7 });
  srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

const call = async (path, { as = "P-001", method = "GET", body } = {}) => {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(as ? { "x-acting-user": as } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};
const post = (p, body, as = "P-001") => call(p, { method: "POST", body, as });
const count = (type) => sys.ont.list(type).length;

test("a technician raises an issue on an asset card of a technician board: made as them, carded beside it", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json, from = b.cards[1];
  const r = await post(`/api/boards/${b.id}/act`, { action: "raise_issue", title: "  HLP-B: DE bearing noisy ", assetId: "AST-85704", from: from.id }, "P-028");
  const iss = sys.ont.get(r.json.made), card = r.json.cards.find((c) => c.id === r.json.cardId);
  assert.deepEqual([r.status, iss.type, iss.title, iss.raisedBy, iss.assetId, iss.audience, card.kind, card.ref.ids, r.json.note, r.json.version],
    [200, "Issue", "HLP-B: DE bearing noisy", "P-028", "AST-85704", null, "record", [iss.id], null, b.version + 1]);
  assert.ok(card.x >= from.x + from.w && card.y === from.y, "placed just right of the card it came from");
  // through the action service, as the person: their Decision, and the board's own add
  assert.equal(sys.ont.list("Decision", (d) => d.action === "raise_issue" && d.objects.includes(iss.id) && d.actorId === "P-028").length, 1);
  assert.ok((await call(`/api/boards?about=${iss.id}`, { as: "P-029" })).json.some((x) => x.id === b.id), "Boards about this finds it");
  assert.ok(!JSON.stringify(iss).includes(b.id), "the record never names the board");
});

test("a work order drafted with a priority; an issue needs no asset; a closed board refuses and makes nothing", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const r = await post(`/api/boards/${b.id}/act`, { action: "create_work_order", title: "Replace DE bearing", assetId: "AST-85704", priority: "P1" }, "P-028");
  const wo = sys.ont.get(r.json.made);
  assert.deepEqual([r.status, wo.type, wo.priority, wo.state, wo.source, r.json.cards.some((c) => c.ref.ids?.includes(wo.id))], [200, "WorkOrder", "P1", "requested", null, true]);
  assert.equal(sys.ont.get((await post(`/api/boards/${b.id}/act`, { action: "create_work_order", title: "x", assetId: "AST-85704" }, "P-028")).json.made).priority, "P3");
  const free = await post(`/api/boards/${b.id}/act`, { action: "raise_issue", title: "Board smells of oil" }, "P-028");
  assert.deepEqual([free.status, sys.ont.get(free.json.made).assetId], [200, null]);
  const noAsset = await post(`/api/boards/${b.id}/act`, { action: "create_work_order", title: "x" }, "P-028");
  assert.deepEqual([noAsset.status, noAsset.json.error], [400, "missing params: assetId"]);
  await post(`/api/boards/${b.id}/close`, { conclusion: "done" }, "P-028");
  const [i, w] = [count("Issue"), count("WorkOrder")];
  const shut = await post(`/api/boards/${b.id}/act`, { action: "raise_issue", title: "late", assetId: "AST-85704" }, "P-028");
  assert.deepEqual([shut.status, shut.json.error, count("Issue"), count("WorkOrder")], [409, `${b.id} is closed; reopen it to edit`, i, w]);
});

test("a result above the board's level is made but not carded, and the person is told", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-001")).json;
  assert.equal(b.minClearance, "technician");
  const r = await post(`/api/boards/${b.id}/act`, { action: "create_work_order", title: "ZEBRA-CHL dosing pump", assetId: "AST-50676" }, "P-001");
  const wo = sys.ont.get(r.json.made);
  assert.deepEqual([r.status, wo.type, wo.assetId, r.json.cardId, r.json.version], [200, "WorkOrder", "AST-50676", null, b.version]);
  assert.equal(r.json.note, `${wo.id} is made, but it needs supervisor clearance and this board is technician, so it is not on the board.`);
  const seen = JSON.stringify((await call(`/api/boards/${b.id}`, { as: "P-028" })).json);
  assert.ok(!seen.includes(wo.id) && !seen.includes("ZEBRA-CHL"));
  assert.equal(sys.ont.list("Decision", (d) => d.action === "update_board" && d.params?.boardId === b.id).length, 0, "no board edit was even tried");
  assert.ok(!sys.audit.all().some((e) => e.action === "update_board" && e.objects?.includes(b.id)), "nor a refused line");
});

test("a viewer below the board's level gets 404 and nothing is made; so does a missing board", async () => {
  const s = (await post("/api/boards", { originId: "AST-50676" }, "P-008")).json;
  assert.equal(s.minClearance, "supervisor");
  const n = count("Issue");
  const r = await post(`/api/boards/${s.id}/act`, { action: "raise_issue", title: "x", assetId: "AST-85704" }, "P-028");
  assert.deepEqual([r.status, r.json.error, count("Issue")], [404, "This board was deleted, or you can no longer see it.", n]);
  assert.equal((await post("/api/boards/BRD-99999/act", { action: "raise_issue", title: "x" }, "P-028")).status, 404);
  // the action's own rule: an asset the person can't see is not found, and nothing is made
  const t = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const hid = await post(`/api/boards/${t.id}/act`, { action: "raise_issue", title: "x", assetId: "AST-50676" }, "P-028");
  assert.deepEqual([hid.status, count("Issue")], [404, n]);
});

test("only the three actions (Phase C added request_permit), only the listed fields", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-008")).json;
  const before = [count("Issue"), count("WorkOrder"), count("Decision")];
  for (const action of ["request_setpoint_change", "update_board", "change_asset_state", undefined]) {
    const r = await post(`/api/boards/${b.id}/act`, { action, title: "x", assetId: "AST-85704", targetId: "AST-85704", setpoint: "flow", value: 1 }, "P-008");
    assert.deepEqual([r.status, r.json.error], [400, "a board raises an issue, drafts a work order or requests a permit, nothing else"]);
  }
  for (const title of ["", "   ", "x".repeat(201), 42]) assert.deepEqual((await post(`/api/boards/${b.id}/act`, { action: "raise_issue", title }, "P-008")).json.error, "a title is 1 to 200 characters");
  assert.deepEqual((await post(`/api/boards/${b.id}/act`, { action: "create_work_order", title: "x", assetId: "AST-85704", priority: "P9" }, "P-008")).json.error, "priority is P1, P2, P3 or P4");
  assert.deepEqual([count("Issue"), count("WorkOrder"), count("Decision")], before);
  // Phase C ruling 8: workOrderId is now a listed field, so one not on the asset is refused
  assert.deepEqual((await post(`/api/boards/${b.id}/act`, { action: "raise_issue", title: "x", assetId: "AST-85704", workOrderId: "WO-1" }, "P-008")).status, 400);
  const r = await post(`/api/boards/${b.id}/act`, { action: "raise_issue", title: "x", assetId: "AST-85704", audience: ["P-008"], evidence: ["SECRET"], source: "SECRET" }, "P-008");
  const iss = sys.ont.get(r.json.made);
  assert.deepEqual([iss.audience, iss.evidence, iss.workOrderId, r.json.cards.some((c) => c.ref.ids?.includes(iss.id))], [null, [], null, true]);
});

test("actDraft: an asset is itself; an alert or sensor its assetId; a position its installed asset; the title is the record's own", () => {
  assert.deepEqual(actDraft({ object: { id: "AST-1", type: "Asset", positionTag: "HLP-B", name: "High-lift pump B" }, links: [] }), { assetId: "AST-1", title: "HLP-B: ", label: "HLP-B" });
  assert.deepEqual(actDraft({ object: { id: "ALT-1", type: "Alert", assetId: "AST-1", title: "DE vibration high" }, links: [] }), { assetId: "AST-1", title: "DE vibration high", label: "ALT-1" });
  assert.deepEqual(actDraft({ object: { id: "SEN-1", type: "Sensor", assetId: "AST-1", name: "DE vibration" }, links: [] }), { assetId: "AST-1", title: "DE vibration: ", label: "DE vibration" });
  const pos = { object: { id: "POS-HLP-B", type: "Position", tag: "HLP-B" }, links: [{ rel: "INSTALLED_AT", dir: "in", other: { id: "AST-1", type: "Asset" } }] };
  assert.deepEqual(actDraft(pos), { assetId: "AST-1", title: "HLP-B: ", label: "HLP-B" });
  assert.deepEqual(actDraft({ object: { id: "PM-RB-A:STR-14UGE04", type: "Structure", tag: "14UGE04" }, links: [] }), { assetId: null, title: "14UGE04: ", label: "14UGE04" });
});

// Phase 5 review round 1: an id given as a list skipped the zone and the board's level check (zoneOf can't key on an
// array), so a supervisor asset's work order was carded on a technician board. Only partIds is a list.
test("an assetId sent as a list is refused, on the board route and the actions route, and nothing is made", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const wo = count("WorkOrder"), iss = count("Issue"), v = sys.ont.get(b.id).version;
  for (const assetId of [["AST-50676"], ["AST-85704", "AST-50676"], ["AST-85704"]]) {
    for (const action of ["create_work_order", "raise_issue"]) {
      const r = await post(`/api/boards/${b.id}/act`, { action, title: "probe", assetId });
      assert.ok(r.status >= 400, `${action} ${JSON.stringify(assetId)}: ${r.status}`);
    }
  }
  const a = await post("/api/actions/create_work_order", { params: { assetId: ["AST-50676"], title: "probe" } });
  assert.notEqual(a.json?.status, "done");
  assert.equal(count("WorkOrder"), wo); assert.equal(count("Issue"), iss); assert.equal(sys.ont.get(b.id).version, v);
});

test("work-order fields the route doesn't list are dropped: kind, source, by, actor", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const r = await post(`/api/boards/${b.id}/act`, { action: "create_work_order", title: "fields", assetId: "AST-85704", kind: "PM", source: "forged", by: "P-001", actor: { id: "P-001", clearance: "manager" } }, "P-028");
  assert.equal(r.status, 200);
  const o = sys.ont.get(r.json.made);
  assert.notEqual(o.kind, "PM"); assert.notEqual(o.source, "forged");
});

// Phase 5 review round 2 (minor, same class): a notify's aboutId as a list skipped the board-level rule and stored an unlevelled notice
test("a notify whose aboutId is a list is refused", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-008")).json;
  const n = count("Notification");
  const r = await post("/api/actions/notify", { params: { to: [], message: "hi", aboutId: [b.id] } }, "P-008");
  assert.notEqual(r.json?.status, "done");
  assert.equal(count("Notification"), n);
});
