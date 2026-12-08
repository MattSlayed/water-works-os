// /api/boards (Industrial Canvas phase 2): open on canvas, ops, close, reopen, delete, and GET ?level=.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";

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

test("assess on a deleted board says the board is gone", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  await post(`/api/boards/${b.id}/delete`, {}, "P-028");
  const r = await post(`/api/boards/${b.id}/assess`, { kind: "failure_risk", subjectId: "AST-85704" }, "P-028");
  assert.deepEqual([r.status, r.json.error], [404, "This board was deleted, or you can no longer see it."]);
});
test("open on canvas from an asset; a technician can't open from CHL-A", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  assert.deepEqual([b.minClearance, b.cards[0].ref.sheet], ["technician", "RB-PID-08"]);
  assert.equal((await post("/api/boards", { originId: "AST-50676" }, "P-028")).status, 404);
  assert.equal((await call(`/api/boards/${b.id}`, { as: "P-005" })).json.id, b.id);
});
test("a supervisor board is invisible to a technician by id, about, object list and SSE", async () => {
  const s = (await post("/api/boards", { originId: "PM-RB-A:STR-14UGE04" }, "P-008")).json;
  await post(`/api/boards/${s.id}/ops`, { op: "set_level", level: "supervisor", version: 1 }, "P-008");
  assert.equal((await call(`/api/boards/${s.id}`, { as: "P-028" })).status, 404);
  assert.ok(!(await call("/api/boards?about=PM-RB-A:STR-14UGE04", { as: "P-028" })).json.some((x) => x.id === s.id));
  assert.ok((await call("/api/boards?about=PM-RB-A:STR-14UGE04", { as: "P-008" })).json.some((x) => x.id === s.id));
  assert.ok(!(await call("/api/objects?type=Board", { as: "P-028" })).json.some((x) => x.id === s.id));
  assert.equal((await call("/api/boards?about=AST-50676", { as: "P-028" })).status, 404);
  assert.equal((await post(`/api/boards/${s.id}/ops`, { op: "set_title", title: "x", version: 2 }, "P-028")).status, 404);
});
test("two personas moving different cards both land; moving an archived card is 409", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  await post(`/api/boards/${b.id}/ops`, { op: "move_card", id: "c1", x: 10, y: 10, w: 660, h: 440, version: 1 }, "P-028");
  const r = (await post(`/api/boards/${b.id}/ops`, { op: "move_card", id: "c2", x: 800, y: 10, w: 660, h: 440, version: 1 }, "P-029")).json;
  assert.deepEqual([r.cards[0].x, r.cards[1].x, r.version], [10, 800, 3]);
  await post(`/api/boards/${b.id}/ops`, { op: "archive_card", id: "c3", version: 3 }, "P-028");
  assert.equal((await post(`/api/boards/${b.id}/ops`, { op: "move_card", id: "c3", x: 0, y: 0, w: 340, h: 200, version: 3 }, "P-029")).status, 409);
});
test("crafted requests through /api/actions meet the same checks", async () => {
  const b = (await post("/api/boards", {}, "P-001")).json;
  const r = await post("/api/actions/update_board", { params: { boardId: b.id, version: 1, op: { op: "add_card", card: { kind: "record", ref: { ids: ["AST-50676"] } } } } });
  assert.equal(r.status, 400); assert.match(r.json.error, /CHL-A needs supervisor; this board is technician/);
  assert.deepEqual((await call(`/api/boards/${b.id}`)).json.cards, []);
});
test("close, reopen and delete over HTTP; delete needs the creator or a supervisor", async () => {
  const b = (await post("/api/boards", { originId: "WO-26043" }, "P-028")).json;
  assert.equal((await post(`/api/boards/${b.id}/close`, { conclusion: "Done" }, "P-028")).json.status, "archived");
  assert.equal((await post(`/api/boards/${b.id}/ops`, { op: "set_title", title: "x", version: 1 }, "P-028")).status, 409);
  assert.equal((await post(`/api/boards/${b.id}/reopen`, {}, "P-028")).json.status, "open");
  assert.equal((await post(`/api/boards/${b.id}/delete`, {}, "P-029")).status, 403);
  assert.deepEqual((await post(`/api/boards/${b.id}/delete`, {}, "P-028")).json, { deleted: b.id });
  assert.equal((await call(`/api/boards/${b.id}`, { as: "P-028" })).status, 404);
});
test("?level= draws a sheet and the plant at a lower level, never a higher one", async () => {
  assert.ok("16UHC01" in (await call("/api/plant/sheets/RB-PID-07")).json.tags);
  assert.ok(!("16UHC01" in (await call("/api/plant/sheets/RB-PID-07?level=technician")).json.tags));
  assert.ok(!(await call("/api/plant?level=technician")).json.structures.some((s) => s.id === "PM-RB-A:STR-16UHC01"));
  assert.ok(!("16UHC01" in (await call("/api/plant/sheets/RB-PID-07?level=manager", { as: "P-028" })).json.tags));
});
test("SSE: a technician hears a technician board's edits, never a supervisor board's", async () => {
  const s = (await post("/api/boards", { originId: "AST-50676" }, "P-008")).json, t = (await post("/api/boards", {}, "P-028")).json;
  assert.equal(s.minClearance, "supervisor");
  const ctl = new AbortController(), res = await fetch(`${base}/api/events?as=P-028`, { signal: ctl.signal });
  const reader = res.body.getReader(), dec = new TextDecoder();
  let text = "";
  const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); } } catch {} })();
  await new Promise((r) => setTimeout(r, 50));
  await post(`/api/boards/${s.id}/ops`, { op: "set_title", title: "ZEBRA supervisor", version: 1 }, "P-008");
  await post(`/api/boards/${t.id}/ops`, { op: "set_title", title: "technician", version: 1 }, "P-028");
  await new Promise((r) => setTimeout(r, 100));
  ctl.abort();
  await pump;
  assert.ok(text.includes(t.id), "the technician board's edit reaches the technician");
  assert.ok(!text.includes(s.id) && !text.includes("ZEBRA"), "nothing of the supervisor board does");
});
test("the audit log leaves out a board above its reader, and that board's decisions", async () => {
  const m = (await post("/api/boards", {}, "P-001")).json;
  await post(`/api/boards/${m.id}/ops`, { op: "set_level", level: "manager", version: 1 }, "P-001");
  const has = async (as) => JSON.stringify((await call("/api/audit", { as })).json.entries).includes(m.id);
  assert.deepEqual([await has("P-001"), await has("P-008")], [true, false]);
});
test("a refused board edit keeps a hidden board's title out of the audit log, before and after delete", async () => {
  const m = (await post("/api/boards", { title: "ZZSECRETTITLE" }, "P-001")).json, t = (await post("/api/boards", {}, "P-001")).json;
  await post(`/api/boards/${m.id}/ops`, { op: "set_level", level: "manager", version: 1 }, "P-001");
  const r = await post("/api/actions/update_board", { params: { boardId: t.id, version: 1, op: { op: "add_card", card: { kind: "record", ref: { ids: [m.id] } } } } });
  assert.equal(r.status, 400); assert.match(r.json.error, /ZZSECRETTITLE/, "the person who tried still learns why");
  const leaks = async () => JSON.stringify((await call("/api/audit", { as: "P-008" })).json.entries).includes("ZZSECRETTITLE");
  assert.equal(await leaks(), false);
  await post(`/api/boards/${m.id}/delete`, {}, "P-001");
  assert.equal(await leaks(), false);
  assert.ok(!JSON.stringify(sys.audit.all()).includes("ZZSECRETTITLE"), "nor anywhere in the saved chain");
});
test("raising a board hides its earlier decisions from the old level", async () => {
  const b = (await post("/api/boards", {}, "P-028")).json;
  await post(`/api/boards/${b.id}/ops`, { op: "set_title", title: "x", version: 1 }, "P-028");
  await post(`/api/boards/${b.id}/ops`, { op: "set_level", level: "manager", version: 2 }, "P-001");
  assert.ok(!JSON.stringify((await call("/api/objects?type=Decision", { as: "P-028" })).json).includes(b.id));
  assert.ok(JSON.stringify((await call("/api/objects?type=Decision", { as: "P-001" })).json).includes(b.id));
});
test("a board, its decisions and proposals can't be a card, so a later raise leaves nothing behind", async () => {
  const a = (await post("/api/boards", {}, "P-028")).json, t = (await post("/api/boards", {}, "P-028")).json;
  const dec = (await call("/api/objects?type=Decision", { as: "P-028" })).json.find((d) => (d.objects || []).includes(a.id));
  for (const id of [a.id, dec.id]) {
    const r = await post(`/api/boards/${t.id}/ops`, { op: "add_card", card: { kind: "record", ref: { ids: [id] } }, version: 1 }, "P-028");
    assert.equal(r.status, 400); assert.match(r.json.error, /can't sit on a board/);
  }
});
test("a refused edit on a deleted manager board stays hidden from a supervisor", async () => {
  const m = (await post("/api/boards", {}, "P-001")).json;
  await post(`/api/boards/${m.id}/ops`, { op: "set_level", level: "manager", version: 1 }, "P-001");
  await post(`/api/boards/${m.id}/ops`, { op: "add_card", card: { kind: "nope" }, version: 2 }, "P-001");
  await post(`/api/boards/${m.id}/delete`, {}, "P-001");
  assert.ok(!JSON.stringify((await call("/api/audit", { as: "P-008" })).json.entries).includes(m.id));
});
test("a card kind like __proto__ is refused by name, not with a JS error", async () => {
  const t = (await post("/api/boards", {}, "P-028")).json;
  const r = await post(`/api/boards/${t.id}/ops`, { op: "add_card", card: { kind: "__proto__" }, version: 1 }, "P-028");
  assert.equal(r.status, 400); assert.match(r.json.error, /unknown card kind/);
});
test("a board, decision or proposal can't be the origin of a board either", async () => {
  const a = (await post("/api/boards", {}, "P-028")).json;
  const dec = (await call("/api/objects?type=Decision", { as: "P-028" })).json.find((d) => (d.objects || []).includes(a.id));
  for (const id of [a.id, dec.id]) assert.equal((await post("/api/boards", { originId: id }, "P-028")).status, 400);
});
test("a deleted board's id stays out of a lower reader's audit, whatever named it and whatever level it had", async () => {
  const a = (await post("/api/boards", {}, "P-001")).json;
  await post(`/api/boards/${a.id}/ops`, { op: "set_level", level: "manager", version: 1 }, "P-001");
  await post("/api/boards", { originId: a.id }, "P-001"); // refused, names a as originId
  const b = (await post("/api/boards", {}, "P-001")).json;
  await post(`/api/boards/${b.id}/ops`, { op: "set_level", level: "supervisor", version: 1 }, "P-001");
  await post(`/api/boards/${b.id}/ops`, { op: "add_card", card: { kind: "nope" }, version: 2 }, "P-001"); // refused at supervisor
  await post(`/api/boards/${b.id}/ops`, { op: "set_level", level: "manager", version: 2 }, "P-001");
  for (const x of [a, b]) await post(`/api/boards/${x.id}/delete`, {}, "P-001");
  const text = JSON.stringify((await call("/api/audit", { as: "P-004" })).json.entries);
  assert.ok(!text.includes(a.id) && !text.includes(b.id));
});
test("a record private to named people can't go on a board, and the creator gets the board back pruned", async () => {
  const r = await post("/api/boards", { originId: "EXE-H01" }, "P-028");
  assert.equal(r.status, 400); assert.match(r.json.error, /private to the people named on it/);
  const t = (await post("/api/boards", {}, "P-028")).json;
  const c = await post(`/api/boards/${t.id}/ops`, { op: "add_card", card: { kind: "record", ref: { ids: ["EXE-H01"] } }, version: 1 }, "P-028");
  assert.equal(c.status, 400); assert.match(c.json.error, /private to the people named on it/);
});
// phase 2b: the spec card reads specs at the board's level
test("specs at ?level=technician as a manager equal the technician's; a spec card on a hidden asset is refused", async () => {
  for (const id of ["AST-30819", "AST-50676"]) {
    const m = await call(`/api/assets/${id}/specs?level=technician`, { as: "P-001" }), t = await call(`/api/assets/${id}/specs`, { as: "P-028" });
    assert.deepEqual([m.status, m.json], [t.status, t.json], id);
  }
  assert.equal((await call("/api/assets/AST-50676/specs?level=technician", { as: "P-001" })).status, 404);
  const b = (await post("/api/boards", {}, "P-001")).json;
  const r = await post(`/api/boards/${b.id}/ops`, { op: "add_card", card: { kind: "spec", ref: { ids: ["AST-50676"] } }, version: 1 }, "P-001");
  assert.equal(r.status, 400); assert.match(r.json.error, /needs supervisor/);
  assert.equal((await post(`/api/boards/${b.id}/ops`, { op: "add_card", card: { kind: "spec", ref: { ids: ["AST-30819"] } }, version: 1 }, "P-001")).status, 200);
});
test("a spec carries its measure's latest field reading at the viewer's level; a hidden reading stays hidden", async () => {
  const tech = { id: "P-028", kind: "person", clearance: "technician" };
  assert.equal(sys.actions.invoke({ action: "record_reading", params: { targetId: "PRT-HLP-B-09", measure: "sleeve od", value: 64.9, unit: "mm" }, actor: tech }).status, "done");
  const sleeve = (j) => j.specs.find((s) => s.measure === "Sleeve OD");
  const t = (await call("/api/assets/AST-85704/specs", { as: "P-028" })).json;
  assert.deepEqual([sleeve(t).latest.value, sleeve(t).latest.source], [64.9, "field"]);
  sys.ont.upsert({ id: "RDG-ZZHID", type: "Reading", minClearance: "manager", targetId: "PRT-HLP-B-09", assetId: "AST-85704", measure: "Sleeve OD", value: 99, unit: "mm", at: "2099-01-01T00:00:00Z", source: "field" });
  assert.equal(sleeve((await call("/api/assets/AST-85704/specs?level=technician", { as: "P-001" })).json).latest.value, 64.9);
  assert.equal(sleeve((await call("/api/assets/AST-85704/specs", { as: "P-001" })).json).latest.value, 99);
  assert.ok(t.specs.some((s) => s.latest === null), "a measure with no reading says so");
});
test("a spec card's latest reading skips a non-numeric one, as band_check does", async () => {
  sys.ont.upsert({ id: "RDG-ZZNAN", type: "Reading", minClearance: "technician", targetId: "PRT-HLP-B-09", assetId: "AST-85704", measure: "Sleeve OD", value: "n/a", unit: "mm", at: "2099-06-01T00:00:00Z", source: "field" });
  const sleeve = (await call("/api/assets/AST-85704/specs?level=technician", { as: "P-001" })).json.specs.find((s) => s.measure === "Sleeve OD");
  assert.ok(Number.isFinite(Number(sleeve.latest.value)), JSON.stringify(sleeve.latest));
  assert.notEqual(sleeve.latest.id, "RDG-ZZNAN");
});
