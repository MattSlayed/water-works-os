// Write the plant's ICM context pack, rendered for one person, as a folder for Claude Projects or Claude Code (Phase H2).
// Usage: node scripts/context-pack.mjs --as P-0xx --out <dir> [--persona <persona>] [--draft]
// It writes the released pack. --draft writes, for an author, the pack as the graph holds it now, headed as a draft; it is
// never the default and never served. It reads WWOS_STATE_FILE when set (the running server's saved state); else the fresh seed.
import fs from "node:fs";
import path from "node:path";
import { createSystem } from "../src/system.mjs";
import { loadState } from "../src/state.mjs";
import { servedPack, draftPack } from "../src/context-pack.mjs";

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const as = arg("--as"), out = arg("--out"), persona = arg("--persona") ?? null, draft = process.argv.includes("--draft");
if (!as || !out) { console.error("usage: node scripts/context-pack.mjs --as P-0xx --out <dir> [--persona <persona>] [--draft]"); process.exit(2); }

const file = process.env.WWOS_STATE_FILE;
const sys = createSystem({ seed: 7, state: file ? loadState(file, 7) : null });
const p = sys.ont.get(as);
if (p?.type !== "Person") { console.error(`unknown person ${String(as).slice(0, 20)}`); process.exit(2); }

const viewer = { id: p.id, kind: "person", clearance: p.clearance, role: p.role };
let files, said;
try {
  if (draft) { files = draftPack(sys.ont, viewer); said = "DRAFT, not released"; }
  else { const pk = servedPack(sys.ont, viewer, { persona }); files = pk.files; said = `v${pk.version} (${pk.state}${pk.behind ? ", behind the knowledge graph" : ""})`; }
} catch (e) { console.error(e.message); process.exit(1); }
const root = path.resolve(out);
for (const [rel, text] of Object.entries(files)) {
  const dest = path.resolve(root, rel);
  if (!dest.startsWith(root + path.sep)) { console.error(`refused: ${rel} is outside ${root}`); process.exit(1); }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text);
}
console.log(`context pack ${said}: ${Object.keys(files).length} files in ${root}`);
