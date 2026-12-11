// In-process stand-in for a raw OPC UA session, for tests. write and call exist only so a test can prove they are never reached.
// nodes: Map<nodeId, () => { value, status? }>; fail: () => boolean makes a read throw; clock: () => ISO timestamp.
export function createFakeSession({ nodes = new Map(), fail = () => false, clock = () => new Date().toISOString() } = {}) {
  const calls = [], requested = [], batches = [];
  return {
    calls, requested, batches,
    async read(nodeIds) {
      calls.push("read"); batches.push([...nodeIds]); requested.push(...nodeIds);
      if (fail()) throw new Error("fake read failed");
      return nodeIds.map((nodeId) => {
        const n = nodes.get(nodeId);
        if (!n) return { nodeId, value: null, status: "Bad", sourceTimestamp: clock() };
        const { value, status = "Good" } = n();
        return { nodeId, value, status, sourceTimestamp: clock() };
      });
    },
    async close() { calls.push("close"); },
    async write() { calls.push("write"); },
    async call() { calls.push("call"); }
  };
}
