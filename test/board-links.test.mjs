// Ontology unlink, and a board ABOUT every card ref (Industrial Canvas plan, phase 4, Task 4.2, ruling 12; spec §6.2, §6.9).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOntology } from "@novatek/core/ontology.mjs";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { trackChanges, snapshotOf } from "../src/state.mjs";
import { atlasWriteThrough } from "../src/timebase/atlas-sync.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const sys = createSystem({ seed: 7 }), { ont } = sys;
const as = (id) => ({ kind: "person", id, clearance: ont.get(id).clearance });
const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(who) });
const board = (who, originId) => ont.get(act("create_board", originId ? { originId } : {}, who).decision.objects[0]);
const upd = (b, op, who = "P-028") => act("update_board", { boardId: b.id, version: ont.get(b.id).version, op }, who);

test("unlink removes one link, once, and says so; a saved state forgets it", () => {
  const o = createOntology({ objects: [{ id: "A", type: "T" }, { id: "B", type: "T" }] }), seen = [], changes = trackChanges(o);
  o.on((e) => seen.push(e.kind));
  o.link("A", "ABOUT", "B");
  assert.deepEqual([o.unlink("A", "ABOUT", "B"), o.unlink("A", "ABOUT", "B")], [true, false]);
  assert.deepEqual([o.links("A").length, o.links("B").length, seen], [0, 0, ["link", "unlink"]]);
  assert.deepEqual(changes().links, []);
});
test("a board is ABOUT its origin and every card ref, live or archived; delete_card and delete_board unlink", () => {
  const b = board("P-028", "AST-85704"), about = () => ont.links(b.id, { rel: "ABOUT", dir: "out" }).map((l) => l.to).sort();
  assert.deepEqual(about(), ["AST-85704", "POS-HLP-B", "SEN-HLP-B-current", "SEN-HLP-B-temp_de", "SEN-HLP-B-vib_de", "WO-26005", "WO-26008", "WO-26042", "WO-26043"]);   // the History card too (Phase B4)
  upd(b, { op: "archive_card", id: "c6" }); assert.ok(about().includes("WO-26043"));
  upd(b, { op: "delete_card", id: "c6" }); assert.ok(!about().includes("WO-26043"));
  upd(b, { op: "add_card", card: { kind: "record", ref: { ids: ["AST-94421"] } } });
  assert.deepEqual(ont.links("AST-94421", { rel: "ABOUT", dir: "in" }).map((l) => l.from), [b.id]);
  act("delete_board", { boardId: b.id }, "P-028");
  ont.upsert({ id: b.id, type: "Board", minClearance: "technician" });   // the old id again: no old link may be left in the index
  assert.deepEqual(about(), []);
  ont.remove(b.id);
});
test("a removed link does not come back after a restart, and a deleted board leaves none in the saved state", () => {
  const b = board("P-028", "AST-85704"), gone = board("P-028", "AST-85704");
  upd(b, { op: "delete_card", id: "c6" });
  act("delete_board", { boardId: gone.id }, "P-028");
  const saved = JSON.parse(JSON.stringify(snapshotOf(sys)));
  const mine = (id) => saved.ont.links.filter((l) => l.from === id).map((l) => l.to);
  assert.ok(mine(b.id).length && !mine(b.id).includes("WO-26043"));
  assert.deepEqual(mine(gone.id), []);
  const again = createSystem({ seed: 7, state: saved }).ont;
  assert.deepEqual(again.links(b.id, { rel: "ABOUT", dir: "out" }).map((l) => l.to).sort(), ont.links(b.id, { rel: "ABOUT", dir: "out" }).map((l) => l.to).sort());
  assert.ok(!again.links(b.id, { rel: "ABOUT", dir: "out" }).some((l) => l.to === "WO-26043"));
});
test("Atlas write-through ignores a board's ABOUT links", async () => {
  const s = createSystem({ seed: 7 });
  let n = 0;
  atlasWriteThrough(s.ont, { sync: async () => { n++; return {}; } }, { delayMs: 1 });
  s.actions.invoke({ action: "create_board", params: { originId: "AST-85704" }, actor: { kind: "person", id: "P-028", clearance: "technician" } });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(n, 0);
});
test("SSE leaves out an unlink whose far end the reader can't see", async () => {
  const s = createSystem({ seed: 7 }), srv = createServer(s);
  await new Promise((r) => srv.listen(0, r));
  const ctl = new AbortController(), res = await fetch(`http://127.0.0.1:${srv.address().port}/api/events?as=P-028`, { signal: ctl.signal });
  const reader = res.body.getReader(), dec = new TextDecoder();
  let text = "";
  const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); } } catch {} })();
  try {
    await new Promise((r) => setTimeout(r, 50));
    s.ont.link("AST-85704", "ABOUT", "AST-50676"); s.ont.unlink("AST-85704", "ABOUT", "AST-50676");   // CHL-A is supervisor
    s.ont.link("AST-85704", "ABOUT", "AST-94421"); s.ont.unlink("AST-85704", "ABOUT", "AST-94421");
    await new Promise((r) => setTimeout(r, 100));
  } finally { ctl.abort(); await pump; srv.close(); }
  assert.ok(text.includes('"ontology.unlink"') && text.includes("AST-94421"), "a visible unlink reaches the technician");
  assert.ok(!text.includes("AST-50676"), "a hidden far end does not");
});
