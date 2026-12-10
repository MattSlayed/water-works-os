// Where an asset sits in the released plant model (src/asset-place.mjs) and where each link came from (R6),
// as /api/assets/:id/model carries it. A reviewer is shown by role, never by name or person id.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";

const boot = async () => {
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
  const sys = createSystem({ seed: 7 });
  const srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const get = async (path, as = "P-001") => { const res = await fetch(base + path, { headers: { "x-acting-user": as } }); return { status: res.status, json: await res.json().catch(() => null) }; };
  return { sys, get, close: () => srv.close() };
};

test("HLP-B sits in 20UMC01, fed by two stores, nothing after it, four machines beside it, all confirmed", async () => {
  const { sys, get, close } = await boot();
  try {
    const p = (await get("/api/assets/AST-85704/model")).json.place;
    assert.equal(p.rev, "A");
    const by = "reliability_engineer"; // P-002's role; the card never carries the name or the id
    assert.deepEqual(p.here, { tag: "HLP-B", structure: "20UMC01 · pump house (rev A)", source: "confirmed", sheet: "RB-GA-001", by, at: "2025-01-30" });
    assert.deepEqual(p.upstream[0], { id: "PM-RB-A:STR-20UBA01", tag: "20UBA01", name: "20UBA01 · reservoir covered (rev A)", assetId: null, via: "RB-L-311", kind: "flow", source: "confirmed", sheet: "RB-LL-001", by, at: "2025-01-30" });
    assert.deepEqual(p.upstream.map((x) => [x.tag, x.via]), [["20UBA01", "RB-L-311"], ["20UBA02", "RB-L-312"]]);
    assert.deepEqual(p.downstream, []);
    assert.deepEqual(p.coupled.map((x) => [x.tag, x.assetId, x.source]), [["HLP-A", "AST-80576", "confirmed"], ["HLP-C", "AST-35766", "confirmed"], ["HLP-D", "AST-92504", "confirmed"], ["HLP-E", "AST-50170", "confirmed"]]);
    assert.ok(!JSON.stringify(p).includes("Megan") && !JSON.stringify(p).includes("P-002"));
    const dp2 = (await get(`/api/assets/${sys.ont.list("Asset", (a) => a.positionTag === "DP-2")[0].id}/model`)).json.place;
    assert.deepEqual(dp2.downstream.map((x) => [x.tag, x.via, x.kind]), [["11UGA01", "RB-L-501", "injection"]]);
    assert.deepEqual(dp2.coupled.map((x) => x.tag), ["DP-1"]);
    assert.equal((await get("/api/assets/AST-FLT-F01/model")).json.place, null);
  } finally { close(); }
});

test("each link says where it came from, and a hidden neighbour is left out", async () => {
  const { sys, get, close } = await boot();
  try {
    const pm = sys.ont.get("PM-RB-A");
    sys.ont.upsert({ id: pm.id, type: "PlantModel", cells: pm.cells
      .map((c) => c.key === "RB-L-312|from" ? { ...c, reviewed: null } : c.key === "RB-L-311|to" ? { ...c, grade: "INFERRED", reviewed: null } : c)
      .map((c) => { if (c.key !== "HLP-D|structure") return c; const { grade, ...rest } = c; return { ...rest, reviewed: null }; }) // unreviewed and ungraded: nothing records where it came from
      .filter((c) => c.key !== "HLP-A|structure") });
    sys.ont.upsert({ id: "PM-RB-A:STR-20UBA02", type: "Structure", minClearance: "manager" });
    const p = (await get("/api/assets/AST-85704/model")).json.place;
    assert.deepEqual(p.upstream.map((x) => [x.tag, x.source, x.sheet, x.by, x.at]), [["20UBA01", "found", "RB-LL-001", null, null], ["20UBA02", "system", "RB-LL-001", null, null]]);
    const a = p.coupled.find((x) => x.tag === "HLP-A"), c = p.coupled.find((x) => x.tag === "HLP-C");
    assert.deepEqual([a.source, a.sheet, a.by, a.at], [null, null, null, null]);
    assert.equal(c.source, "confirmed");
    const d = p.coupled.find((x) => x.tag === "HLP-D");
    assert.deepEqual([d.source, d.sheet, d.by, d.at], [null, null, null, null]); // never "found by the platform" without a grade to say so
    assert.deepEqual((await get("/api/assets/AST-85704/model", "P-028")).json.place.upstream.map((x) => x.tag), ["20UBA01"]);
  } finally { close(); }
});
