// The water pack's hard constraints, through the core harness. Boots the system, as propose_dose_change is still legacy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../../../../src/system.mjs";
import { checkWrite } from "@novatek/core/harness.mjs";

test("a dose change in disinfection caps at propose through the pack's constraint", () => {
  const sys = createSystem({ seed: 7 }); const chem = sys.ont.list("Chemical", (c) => c.zoneId === "Z06")[0];
  const r = checkWrite({ ont: sys.ont, tel: sys.tel, actor: { kind: "agent", id: "Process Watch", clearance: "engineer" }, action: "propose_dose_change", params: { chemicalId: chem.id, change: "+0.1" }, evidence: [], spec: null, now: sys.tel.now() });
  assert.equal(r.level, "propose"); assert.ok(r.caps.includes("chlorine-propose"));
  assert.deepEqual(r.checked, ["no-control-write", "human-only-releases", "chlorine-propose", "money-propose", "permit-holder"]);
});
