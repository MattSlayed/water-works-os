import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createAudit, AUDIT_VERSION } from "../audit.mjs";

const legacyChainFixture = () =>
  structuredClone(JSON.parse(readFileSync(new URL("./fixtures/audit-v1.json", import.meta.url), "utf8")));

test("new records are v2 with the six trace fields", () => {
  const a = createAudit(); const r = a.append({ kind: "x", trace: { action: "notify" } });
  assert.equal(r.v, 2); assert.equal(AUDIT_VERSION, 2);
  assert.deepEqual(Object.keys(r.trace).sort(), ["action", "approval", "context", "observed", "outcome", "policy"]);
  assert.equal(r.trace.observed, null); assert.equal(r.trace.action, "notify");
});
test("an entry cannot overwrite v or the normalized trace", () => {
  const r = createAudit().append({ v: 1, trace: { outcome: "done" } });
  assert.equal(r.v, 2); assert.equal(Object.keys(r.trace).length, 6);
});
test("a saved v1 chain followed by v2 records verifies; tampering a v1 record fails", () => {
  const chain = createAudit(legacyChainFixture()); chain.append({ kind: "new" });
  assert.equal(chain.verify(), true);
  const bad = legacyChainFixture(); bad[0].kind = "edited";
  assert.equal(createAudit(bad).verify(), false);
});
