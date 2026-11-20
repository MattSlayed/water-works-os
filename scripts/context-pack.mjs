// Write the plant's ICM context pack, rendered for one person, as a folder for Claude Projects or Claude Code (Phase H2).
// Usage: node scripts/context-pack.mjs --as P-0xx --out <dir> [--persona <persona>]
// It reads WWOS_STATE_FILE when set (the running server's saved state, so the released pack); else the fresh seed.
import fs from "node:fs";
import path from "node:path";
import { createSystem } from "../src/system.mjs";
import { loadState } from "../src/state.mjs";
import { servedPack } from "../src/context-pack.mjs";

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const as = arg("--as"), out = arg("--out"), persona = arg("--persona") ?? null;
if (!as || !out) { console.error("usage: node scripts/context-pack.mjs --as P-0xx --out <dir> [--persona <persona>]"); process.exit(2); }

const file = process.env.WWOS_STATE_FILE;
const sys = createSystem({ seed: 7, state: file ? loadState(file, 7) : null });
const p = sys.ont.get(as);
if (p?.type !== "Person") { console.error(`unknown person ${String(as).slice(0, 20)}`); process.exit(2); }

const root = path.resolve(out), pack = servedPack(sys.ont, { id: p.id, kind: "person", clearance: p.clearance, role: p.role }, { persona });
for (const [rel, text] of Object.entries(pack.files)) {
  const dest = path.resolve(root, rel);
  if (!dest.startsWith(root + path.sep)) { console.error(`refused: ${rel} is outside ${root}`); process.exit(1); }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text);
}
console.log(`context pack v${pack.version} (${pack.state}${pack.behind ? ", behind the knowledge graph" : ""}): ${Object.keys(pack.files).length} files in ${root}`);
