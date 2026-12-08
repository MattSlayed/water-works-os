import { test } from "node:test";
import assert from "node:assert/strict";

test("one viewer map: the tools and the core share viewFor", async () => assert.equal((await import("../src/kg/tools.mjs")).viewFor, (await import("@novatek/core/kg/privacy.mjs")).viewFor));
