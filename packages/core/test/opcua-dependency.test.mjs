import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));

test("the OPC UA client is optional and pinned", () => {
  assert.equal(pkg.optionalDependencies["node-opcua-client"], "2.192.0");
  // the in-memory key provider: the version the client itself pins (no 2.192.0 of this package exists)
  assert.equal(pkg.optionalDependencies["node-opcua-common"], "2.190.0");
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}).filter((k) => k.startsWith("node-opcua")), []);
  // the server is for tests only: a local fake PLC, never shipped
  assert.equal(pkg.devDependencies["node-opcua-server"], "2.192.0");
});
