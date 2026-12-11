import { test } from "node:test";
import assert from "node:assert/strict";
import { createAudit } from "../audit.mjs";
import { readOnlySession, createOpcuaGateway } from "../opcua/gateway.mjs";
import { createFakeSession } from "../opcua/fake-session.mjs";

const POLL = 60000, T0 = Date.parse("2026-01-01T00:00:00.000Z");
const ENDPOINT = "opc.tcp://user:hunter2pw@plc.local:4840/path";
const row = (n, scale = 1, offset = 0) => ({ nodeId: `ns=2;s=n${n}`, sensorId: `S${n}`, unit: "u", scale, offset });

// A fake clock, a fake server and a gateway, wired together.
function rig({ rows = [row(1, 0.1, 2)], values = { "ns=2;s=n1": 100 }, status = {}, opts = {} } = {}) {
  let ms = T0, failing = false, connects = 0, connectFails = false;
  const iso = () => new Date(ms).toISOString();
  const nodes = new Map(Object.entries(values).map(([k, v]) => [k, () => ({ value: v, status: status[k] })]));
  nodes.set("ns=2;s=extra", () => ({ value: 1 }));
  const fake = createFakeSession({ nodes, fail: () => failing, clock: iso });
  const audit = createAudit();
  const gw = createOpcuaGateway({
    connect: async () => { connects++; if (connectFails) throw new Error("no route"); return fake; },
    rows, audit, endpoint: ENDPOINT, now: iso, pollMs: POLL, staleAfter: 3, ...opts
  });
  return { fake, gw, audit, nodes, tick: (d) => { ms += d; }, fail: (f) => { failing = f; }, failConnect: (f) => { connectFails = f; }, connects: () => connects };
}

test("a write attempt is refused", async () => {
  const { fake, gw } = rig();
  const s = readOnlySession(fake);
  for (const o of [s, gw]) {
    assert.equal(o.write, undefined);
    assert.equal(o.call, undefined);
    assert.throws(() => { "use strict"; o.write = () => {}; }, TypeError);
    assert.ok(Object.isFrozen(o));
  }
  assert.deepEqual(Object.keys(s).sort(), ["close", "read"]);
  await gw.poll();
  await gw.stop();
  assert.deepEqual([...new Set(fake.calls)].sort(), ["close", "read"]);
});

test("a poll scales values and stamps source and sync time", async () => {
  const { gw, tick } = rig();
  await gw.poll();
  const at = new Date(T0).toISOString();
  assert.deepEqual(gw.latest("S1"), { value: 12, at, quality: "good", source: "opcua", syncedAt: at });
  assert.equal(gw.sourceOf("S1"), "opcua");
  assert.equal(gw.sourceOf("other"), null);
  tick(POLL); await gw.poll();
  assert.equal(gw.samples("S1").length, 2);
  assert.deepEqual(gw.samples("S1")[0], { t: T0, v: 12 });
  await gw.stop();
});

test("unmapped nodes are ignored", async () => {
  const { gw, fake } = rig();
  await gw.poll();
  assert.ok(!fake.requested.includes("ns=2;s=extra"));
  assert.equal(gw.status().unmapped, 0);
  assert.equal(gw.status(new Set(["S1", "S9", "S10"])).unmapped, 2);
  assert.equal(gw.status(new Set(["S1"])).mapped, 1);
  assert.equal(gw.status(new Set(["S9"])).mapped, 0);
  await gw.stop();
});

test("bad status code is not a reading", async () => {
  const { gw } = rig({ status: { "ns=2;s=n1": "Bad" } });
  await gw.poll();
  assert.equal(gw.latest("S1"), null);
  assert.equal(gw.samples("S1").length, 0);
  assert.equal(gw.status().bad, 1);
  await gw.stop();
});

test("uncertain status and non-numeric values are not readings either", async () => {
  const r = rig({ rows: [row(1), row(2)], values: { "ns=2;s=n1": 5, "ns=2;s=n2": "x" }, status: { "ns=2;s=n1": "Uncertain" } });
  await r.gw.poll();
  assert.equal(r.gw.status().bad, 2);
  assert.equal(r.gw.latest("S1"), null);
  await r.gw.stop();
});

test("stale after 3 missed intervals", async () => {
  const { gw, tick, fail } = rig();
  await gw.poll();
  fail(true);
  tick(3 * POLL); await gw.poll();
  assert.ok(gw.latest("S1"), "exactly 3 intervals is not yet stale");
  tick(1); await gw.poll();
  assert.equal(gw.latest("S1"), null);
  assert.equal(gw.status().stale, 1);
  fail(false); tick(POLL); await gw.poll();
  assert.ok(gw.latest("S1"));
  assert.equal(gw.status().stale, 0);
  await gw.stop();
});

test("backoff doubles on failure and resets on success", async () => {
  const { gw, tick, fail } = rig({ opts: { maxBackoffMs: 5 * POLL } });
  await gw.poll();
  assert.equal(gw.status().state, "reading");
  fail(true);
  const gaps = [];
  let at = T0;
  for (let i = 0; i < 5; i++) {
    const due = Date.parse(gw.status().nextTryAt); // each attempt waits for the window to end
    tick(due - at); at = due; await gw.poll();
    const s = gw.status();
    assert.equal(s.state, "backing off");
    gaps.push(Date.parse(s.nextTryAt) - at);
  }
  assert.deepEqual(gaps, [1, 2, 4, 5, 5].map((n) => n * POLL));
  fail(false); const due = Date.parse(gw.status().nextTryAt); tick(due - at); await gw.poll();
  assert.equal(gw.status().state, "reading");
  assert.equal(Date.parse(gw.status().nextTryAt) - due, POLL);
  await gw.stop();
});

test("a failed connect backs off and is audited as failed", async () => {
  const { gw, audit, failConnect, tick } = rig();
  failConnect(true);
  await gw.poll();
  assert.equal(gw.status().state, "backing off");
  assert.equal(audit.all()[0].action, "opcua_connect");
  assert.equal(audit.all()[0].outcome, "failed");
  failConnect(false); tick(POLL); await gw.poll();
  assert.equal(gw.status().state, "reading");
  await gw.stop();
});

test("batches never exceed maxBatch", async () => {
  const rows = Array.from({ length: 1201 }, (_, i) => row(i));
  const { gw, fake } = rig({ rows, values: {}, opts: { maxBatch: 500 } });
  await gw.poll();
  assert.equal(fake.calls.filter((c) => c === "read").length, 3);
  assert.ok(fake.batches.every((b) => b.length <= 500));
  await gw.stop();
});

test("every connect and read batch is audited, without values or secrets", async () => {
  const { gw, audit, tick } = rig();
  await gw.poll(); tick(POLL); await gw.poll();
  const all = audit.all();
  assert.equal(all.filter((e) => e.action === "opcua_connect").length, 1);
  assert.equal(all.filter((e) => e.action === "opcua_read").length, 2);
  for (const e of all) {
    assert.equal(e.actor, "OPCUA");
    assert.equal(e.actorKind, "system");
    assert.ok(["done", "failed"].includes(e.outcome));
    assert.equal(e.ref, "opc.tcp://plc.local:4840");
  }
  assert.deepEqual(all.at(-1).trace.observed, { requested: 1, good: 1, bad: 0 });
  assert.equal(audit.verify(), true);
  const text = JSON.stringify(all) + JSON.stringify(gw.status());
  for (const secret of ["hunter2pw", "user:", "/path"]) assert.ok(!text.includes(secret), secret);
  await gw.stop();
});

test("a transport error never reaches the audit or status", async () => {
  const { gw, audit, nodes } = rig();
  nodes.set("ns=2;s=n1", () => { throw new Error("password=hunter2pw"); });
  await gw.poll();
  assert.equal(gw.status().state, "backing off");
  assert.ok(!JSON.stringify([audit.all(), gw.status()]).includes("hunter2pw"));
  assert.equal(audit.all().at(-1).outcome, "failed");
  await gw.stop();
});

test("lab mode and an unencrypted link are flags beside the state word, never folded into it", async () => {
  const { gw } = rig({ opts: { lab: true, unencrypted: true } });
  await gw.poll();
  assert.deepEqual([gw.status().state, gw.status().lab, gw.status().unencrypted], ["reading", true, true]);
  await gw.stop();
  const signed = rig({ opts: { lab: true } }).gw;
  await signed.poll();
  assert.deepEqual([signed.status().state, signed.status().lab, signed.status().unencrypted], ["reading", true, false]);
  await signed.stop();
});

test("lab stays flagged while backing off", async () => {
  const { gw, failConnect } = rig({ opts: { lab: true } });
  failConnect(true);
  await gw.poll();
  const st = gw.status();
  assert.equal(st.state, "backing off");
  assert.equal(st.lab, true);
  await gw.stop();
});

test("backoff is enforced: polls inside the window make no attempt, then it retries", async () => {
  const { gw, tick, failConnect, connects } = rig();
  failConnect(true);
  await gw.poll(); await gw.poll();
  assert.equal(connects(), 1);
  tick(POLL / 2); await gw.poll();
  assert.equal(connects(), 1, "still inside the window");
  tick(POLL / 2); await gw.poll();
  assert.equal(connects(), 2, "window over");
  failConnect(false); tick(POLL * 2); await gw.poll();
  assert.equal(gw.status().state, "reading");
  await gw.poll(); // a success is not a failure: the next poll right after is not skipped
  assert.equal(gw.samples("S1").length, 2);
});
