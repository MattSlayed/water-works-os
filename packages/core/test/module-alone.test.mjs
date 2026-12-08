// Each module alone (platform design §6.11): core, the Water pack and that module with its requirements, no legacy.
// The count pins in test/ hold only while src/register.mjs loads every module, so this never runs them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const DIR = path.join(ROOT, "packages", "modules");
const ids = fs.existsSync(DIR) ? fs.readdirSync(DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];

for (const id of ids) test(`the ${id} module loads alone on core and the Water pack`, () => {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { loadExtensions, loadModules, AGENT_SPECS, ACTIONS, ROUTES, SCHEDULES } from "@novatek/core";
    import base from "@novatek/core/base-ops/index.mjs";
    import water from "@novatek/pack-water";
    const mods = [], seen = new Set();
    const add = async (id) => { if (seen.has(id)) return; seen.add(id); const m = (await import("@novatek/module-" + id)).default; for (const q of m.requires || []) await add(q); mods.push(m); };
    await add(${JSON.stringify(id)});
    loadExtensions([base, water]);
    const { failed } = loadModules(mods, { pack: water });
    const known = [...base.agents, ...water.agents].map((a) => a.spec.name);
    console.log(JSON.stringify({ failed, extraAgents: AGENT_SPECS.map((s) => s.name).filter((n) => !known.includes(n)),
      extraActions: Object.keys(ACTIONS).filter((k) => !(k in base.actions) && !(k in water.actions)),
      routes: ROUTES.map((x) => x.module), schedules: SCHEDULES.map((x) => x.module),
      own: { ids: mods.map((m) => m.id), agents: mods.flatMap((m) => (m.agents || []).map((a) => a.spec.name)), actions: mods.flatMap((m) => Object.keys(m.actions || {})) } }));`], { encoding: "utf8", cwd: ROOT });
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.deepEqual(o.failed, []);
  assert.deepEqual(o.extraAgents.filter((n) => !o.own.agents.includes(n)), []);
  assert.deepEqual(o.extraActions.filter((k) => !o.own.actions.includes(k)), []);
  assert.deepEqual([...o.routes, ...o.schedules].filter((m) => !o.own.ids.includes(m)), []);
  assert.deepEqual(o.extraAgents.sort(), o.own.agents.sort(), "every agent the module brings is registered");
});
