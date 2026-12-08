// The Riverbend backwash story end to end: the steward sees the pattern, the FDE accepts it, the works manager releases v2,
// Process Watch holds a 0.38 backwash but still alerts, and the adapters' view shows the two versions side by side.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { shadowRecord } from "@novatek/core/harness.mjs";
import { packStatus } from "../src/context-pack.mjs";

const SYSU = { kind: "person", id: "SYSTEM", clearance: "manager", role: "system" };
const FDE = "P-047", MGR = "P-001";
const act = (sys, actor, action, params) => sys.actions.invoke({ action, params, actor: { kind: "person", clearance: sys.ont.get(actor).clearance, id: actor } });
const pw = (sys) => sys.runtime.run("Process Watch", { actingUser: { id: MGR, clearance: "manager" }, chain: false });
const backwashes = (sys) => sys.ont.list("Proposal", (p) => p.action === "request_setpoint_change" && p.actorId === "Process Watch" && !p.seeded);

test("the Riverbend backwash story, end to end", async () => {
  const sys = createSystem({ seed: 7 });
  assert.equal(shadowRecord(sys.ont, "Process Watch").cases, 0, "the seeded history is not a track record");
  const srv = createServer(sys);
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const adapt = async (as) => (await fetch(`${base}/api/agents/Process%20Watch/adapt`, { headers: { "x-acting-user": as } })).json();
  try {
    // the steward sees six holds and four fires and puts 0.42 to every c-author holder, the FDE included
    sys.runtime.run("Agent Steward", { actingUser: SYSU, chain: false });
    const sug = sys.ont.list("Suggestion", (s) => s.signal === "agent-pattern" && s.personId === FDE)[0];
    assert.deepEqual(sug.proposal.params.params, { backwashMinRisk: 0.42 });
    assert.equal((await adapt(FDE)).suggestion.id, sug.id);

    // the FDE accepts it: a person's own propose, tested 10 of 10
    const p = act(sys, FDE, "propose_agent_release", { ...sug.proposal.params, fromSuggestion: sug.id });
    assert.equal(p.status, "done", JSON.stringify(p));
    const id = p.decision.objects[0];
    assert.deepEqual([sys.ont.get(id).version, sys.ont.get(id).tests.passed, sys.ont.get(id).tests.total], [2, 10, 10]);

    // the works manager releases with the hash from the adapt payload
    const draft = (await adapt(MGR)).drafts.find((d) => d.id === id);
    assert.ok(draft.hash && draft.fromSuggestion);
    const r = act(sys, MGR, "release_agent_release", { releaseId: id, hash: draft.hash });
    assert.equal(r.status, "done", JSON.stringify(r));
    assert.equal(sys.ont.get(id).state, "released");
    assert.equal(packStatus(sys.ont).behind, true, "the pack no longer matches the released agent skill");

    // Process Watch under v2: a risk in [0.35, 0.42) still raises the alert but makes no backwash proposal
    const run = pw(sys);
    const risks = run.calls.filter((c) => c.tool === "fn:breakthroughRisk").map((c) => c.result.score);
    assert.ok(risks.some((s) => s >= 0.35 && s < 0.42), `fixture: a filter risk sits in [0.35, 0.42): ${risks}`);
    assert.ok(sys.ont.list("Alert").some((a) => /filter breakthrough risk/.test(a.title)));
    assert.equal(backwashes(sys).filter((x) => x.snapshot.risk < 0.42).length, 0, "no backwash is proposed below 0.42");
    // no filter in this seed reaches 0.42, so a later reading of 0.50 is written the way Process Watch would under v2
    const f = sys.ont.list("Asset", (a) => a.assetClass === "Rapid gravity filter")[0];
    const held = [{ id: "PRP-STORY-1", type: "Proposal", action: "request_setpoint_change", actorId: "Process Watch", actorKind: "agent", state: "open", releaseId: id,
      params: { targetId: f.positionId, setpoint: "initiate backwash", value: "now", assetId: f.id }, snapshot: { filter: f.positionTag, risk: 0.5, hoursToLimit: 3 } }];
    sys.ont.upsert(held[0]);

    // a process controller approves it; it counts for v2, and v1 keeps its six rejected of ten
    const pc = sys.ont.list("Person", (x) => x.role === "process_controller")[0];
    const ok = sys.actions.resolve(held[0].id, { verdict: "approve", by: { kind: "person", id: pc.id, clearance: pc.clearance } });
    assert.equal(ok.status, "done", JSON.stringify(ok));
    const pv = (await adapt("P-002")).perVersion, n = (v) => pv.find((x) => x.version === v);
    assert.deepEqual([n(1).proposals, n(1).rejected, n(1).seeded], [10, 6, 10]);
    assert.deepEqual([n(2).proposals, n(2).approved, n(2).rejected, n(2).seeded], [1, 1, 0, 0]);

    // every step left an audit row
    const rows = sys.audit.all();
    for (const [action, outcome] of [["propose_agent_release", "done"], ["release_agent_release", "done"]]) assert.ok(rows.some((x) => x.action === action && x.outcome === outcome && x.actor), `${action} audited`);
    assert.ok(rows.some((x) => x.action === "record_suggestion" && x.outcome === "done"), "the steward's suggestion audited");
    assert.ok(rows.some((x) => x.action === "raise_alert" && x.actor === "Process Watch"), "the alert Process Watch still raised audited");
    assert.ok(rows.some((x) => x.action === "request_setpoint_change" && x.outcome === "done" && x.approvedBy === pc.id), "the approval audited");
    assert.equal(sys.audit.verify(), true);
  } finally { srv.close(); }
});
