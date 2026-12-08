// The registration import graph (Plan 1 global constraints): no cycle ties the action table to the harness or the context
// pack, and the closure of src/register.mjs holds no shim and no cycle, so registration never reads a binding too early.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { importsOf, walkFiles } from "../../../scripts/mv.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const notTest = (f) => !/(^|\/)test\//.test(f);
const FILES = ["packages", "src", "apps"].flatMap((d) => walkFiles(ROOT, d)).filter(notTest);
const NODES = new Set(FILES);
const EDGES = new Map(FILES.map((f) => [f, [...new Set(importsOf(f, ROOT).filter((i) => i.kind === "import" && NODES.has(i.resolved)).map((i) => i.resolved))]]));

// strongly connected components (Tarjan) of the graph limited to `nodes`
function sccs(nodes = NODES) {
  const index = new Map(), low = new Map(), stack = [], on = new Set(), out = [];
  let n = 0;
  const visit = (v) => {
    index.set(v, n); low.set(v, n++); stack.push(v); on.add(v);
    for (const w of EDGES.get(v).filter((x) => nodes.has(x))) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
    }
    if (low.get(v) === index.get(v)) { const c = []; let w; do { w = stack.pop(); on.delete(w); c.push(w); } while (w !== v); out.push(c); }
  };
  for (const v of nodes) if (!index.has(v)) visit(v);
  return out;
}
function closure(start) {
  const seen = new Set([start]), todo = [start];
  while (todo.length) for (const w of EDGES.get(todo.pop())) if (!seen.has(w)) { seen.add(w); todo.push(w); }
  return seen;
}
// a guard that names a file must fail when that file moves, or it passes on an empty answer
const named = (...fs) => { for (const f of fs) assert.ok(NODES.has(f), `${f} moved: re-point this guard`); };
const joined = (as, b) => { named(...as, b); return sccs().filter((c) => c.includes(b) && as.some((a) => c.includes(a))); };

test("no cycle joins actions and context-pack", () => assert.deepEqual(joined(["src/actions.mjs", "src/actions-legacy.mjs"], "src/context-pack.mjs"), []));
test("no cycle joins actions and the harness", () => assert.deepEqual(joined(["src/actions.mjs", "src/actions-legacy.mjs"], "packages/core/harness.mjs"), []));
test("no cycle joins agents and kg/tools", () => assert.deepEqual(joined(["src/agents.mjs", "src/agents-legacy.mjs"], "src/kg/tools.mjs"), []));
test("the registration closure holds no shim and no cycle", () => {
  const shims = ["src/register.mjs", "src/actions.mjs", "src/agents.mjs", "src/kg/tools.mjs", "src/system.mjs", "apps/server/server.mjs"];
  named(...shims);
  const c = closure("src/register.mjs"); c.delete("src/register.mjs");
  for (const f of shims) assert.ok(!c.has(f), f);
  assert.deepEqual(sccs(c).filter((s) => s.length > 1), []);
});
