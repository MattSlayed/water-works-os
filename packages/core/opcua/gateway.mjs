// Read-only OPC UA gateway: reads mapped nodes in batches, scales, detects stale data, backs off on errors, audits each batch.
// No timer here: stale and backoff are pure functions of now(); the server owns the schedule.

// The only door to a raw session. A frozen object with two functions: nothing to write, call or subscribe with.
export const readOnlySession = (raw) => Object.freeze({
  read: (nodeIds) => raw.read(nodeIds),
  close: () => raw.close()
});

// host and port only: credentials, path and query never reach status or audit
const hostPort = (endpoint) => `opc.tcp://${/^opc\.tcp:\/\/(?:[^@/]*@)?([^/?#]*)/.exec(endpoint)?.[1] ?? "unknown"}`;
const round = (x) => Math.round(x * 1e6) / 1e6;

export function createOpcuaGateway({ connect, rows, audit, endpoint, lab = false, unencrypted = false, now = () => new Date().toISOString(), pollMs, staleAfter = 3, maxBatch = 500, maxBackoffMs = 900000 }) {
  const ref = hostPort(endpoint);
  const byNode = new Map(rows.map((r) => [r.nodeId, r]));
  const cap = Math.max(1, Math.floor((10080 * 60000) / pollMs)); // 7 days of samples
  const data = new Map(); // sensorId -> { samples: [{t, v}], at, syncedAt, received }
  const bad = new Set();
  let session = null, failures = 0, nextTry = null, lastReadAt = null, running = null, stopped = false;
  const ms = () => Date.parse(now());
  const log = (action, outcome, observed) => audit.append({ actor: "OPCUA", actorKind: "system", action, outcome, ref, trace: { observed } });
  const fail = () => { failures++; nextTry = ms() + Math.min(pollMs * 2 ** (failures - 1), maxBackoffMs); };
  const isStale = (d) => ms() - d.received > staleAfter * pollMs;

  async function cycle() {
    if (stopped || (failures > 0 && ms() < nextTry)) return; // backing off: the schedule fires, the gateway waits
    if (!session) {
      try { session = readOnlySession(await connect()); log("opcua_connect", "done", { mapped: rows.length }); }
      catch { log("opcua_connect", "failed", { mapped: rows.length }); return fail(); } // the error text is dropped: it may carry secrets
    }
    let ok = true;
    for (let i = 0; i < rows.length; i += maxBatch) {
      const batch = rows.slice(i, i + maxBatch);
      let results;
      try { results = await session.read(batch.map((r) => r.nodeId)); }
      catch {
        log("opcua_read", "failed", { requested: batch.length, good: 0, bad: 0 });
        const dead = session; session = null; dead.close().catch(() => {}); // reconnect next time
        ok = false; break;
      }
      let good = 0, nope = 0;
      for (const res of results) {
        const r = byNode.get(res.nodeId); // a node we never asked for is ignored
        if (!r) continue;
        if (res.status !== "Good" || typeof res.value !== "number" || !Number.isFinite(res.value)) { bad.add(r.sensorId); nope++; continue; }
        bad.delete(r.sensorId); good++;
        const d = data.get(r.sensorId) ?? { samples: [] };
        d.samples.push({ t: Date.parse(res.sourceTimestamp), v: round(res.value * r.scale + r.offset) });
        if (d.samples.length > cap) d.samples.shift();
        Object.assign(d, { at: res.sourceTimestamp, syncedAt: now(), received: ms() });
        data.set(r.sensorId, d);
      }
      log("opcua_read", "done", { requested: batch.length, good, bad: nope });
    }
    if (ok) { failures = 0; nextTry = ms() + pollMs; lastReadAt = now(); } else fail();
  }

  const gateway = {
    poll: () => (running ??= cycle().finally(() => { running = null; })),
    async stop() { stopped = true; await running?.catch(() => {}); const s = session; session = null; await s?.close(); },
    latest(id) {
      const d = data.get(id);
      if (!d || isStale(d)) return null;
      return { value: d.samples.at(-1).v, at: d.at, quality: "good", source: "opcua", syncedAt: d.syncedAt };
    },
    samples: (id) => (data.get(id)?.samples ?? []).map((s) => ({ ...s })),
    sourceOf: (id) => (rows.some((r) => r.sensorId === id) ? "opcua" : null),
    // visibleSensorIds: the viewer's visible sensors; counts never include what the viewer cannot see
    status(visible) {
      const ids = rows.map((r) => r.sensorId).filter((id) => !visible || visible.has(id));
      const mapped = new Set(ids);
      return {
        state: failures > 0 ? "backing off" : "reading",
        lab: !!lab, unencrypted: !!unencrypted, endpoint: ref, lastReadAt, mapped: ids.length,
        unmapped: visible ? [...visible].filter((id) => !mapped.has(id) && !rows.some((r) => r.sensorId === id)).length : 0,
        stale: ids.filter((id) => data.has(id) && isStale(data.get(id))).length,
        bad: ids.filter((id) => bad.has(id)).length,
        nextTryAt: nextTry === null ? null : new Date(nextTry).toISOString()
      };
    }
  };
  return Object.freeze(gateway);
}
