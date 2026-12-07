// Write the plant's ICM context pack, rendered for one person, as a folder for Claude Projects or Claude Code (Phase H2).
// Usage: node scripts/context-pack.mjs --as P-0xx --out <dir> [--persona <persona>] [--draft] [--force]
// It writes the released pack. --draft writes the latest proposed draft (engineers and above), every file headed as a
// draft, for review before release; never the default and never served. A non-empty --out is refused unless --force,
// which first removes only the pack's own files. It reads WWOS_STATE_FILE when set (the running server's saved state);
// else the fresh seed.
import fs from "node:fs";
import path from "node:path";
import { createSystem } from "../src/system.mjs";
import { loadState } from "../src/state.mjs";
import { servedPack, draftView, packPaths, packSources } from "../src/context-pack.mjs";

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const flag = (k) => process.argv.includes(k);
const as = arg("--as"), out = arg("--out"), persona = arg("--persona") ?? null, draft = flag("--draft"), force = flag("--force");
if (!as || !out) { console.error("usage: node scripts/context-pack.mjs --as P-0xx --out <dir> [--persona <persona>] [--draft] [--force]"); process.exit(2); }

const file = process.env.WWOS_STATE_FILE;
const sys = createSystem({ seed: 7, state: file ? loadState(file, 7) : null });
const p = sys.ont.get(as);
if (p?.type !== "Person") { console.error(`unknown person ${String(as).slice(0, 20)}`); process.exit(2); }

const viewer = { id: p.id, kind: "person", clearance: p.clearance, role: p.role };
let pk;
try { pk = draft ? draftView(sys.ont, viewer, { persona }) : servedPack(sys.ont, viewer, { persona }); } catch (e) { console.error(e.message); process.exit(1); }

const root = path.resolve(out), refuse = (why) => { console.error(`refused: ${why}`); process.exit(1); };
const inside = (rel) => { const d = path.resolve(root, rel); if (!d.startsWith(root + path.sep)) refuse(`${rel} is outside ${root}`); return d; };
const nonEmpty = fs.existsSync(root) && fs.readdirSync(root).length > 0;
if (nonEmpty && !force) refuse(`${root} is not empty; pass --force to replace the pack's files in it`);
fs.mkdirSync(root, { recursive: true });
const realRoot = fs.realpathSync(root);
// The pack's folders, shallow first. None may be a link (a symlink or a junction) or resolve outside --out: nothing is
// removed or written through one.
// the pack's own files: the static ones, the released agents' and any this pack holds (a draft may add one)
const PATHS = [...new Set([...packPaths(packSources(sys.ont)), ...Object.keys(pk.files)])];
const dirs = [...new Set(PATHS.flatMap((rel) => { const parts = rel.split("/").slice(0, -1); return parts.map((_, i) => parts.slice(0, i + 1).join("/")); }))].sort((a, b) => a.length - b.length);
const checkFolders = () => { for (const d of dirs) {
  const full = inside(d);
  if (!fs.existsSync(full) && !fs.lstatSync(full, { throwIfNoEntry: false })) continue;
  if (fs.lstatSync(full).isSymbolicLink()) refuse(`${d} is a linked folder`);
  if (!fs.realpathSync(full).startsWith(realRoot + path.sep)) refuse(`${d} resolves outside ${root}`);
} };
checkFolders();
if (nonEmpty) {
  for (const rel of PATHS) fs.rmSync(inside(rel), { force: true });
  // then the pack's own folders, deepest first, once empty
  for (const d of [...dirs].reverse()) { const full = inside(d); if (fs.existsSync(full) && !fs.readdirSync(full).length) fs.rmdirSync(full); }
}
for (const [rel, text] of Object.entries(pk.files)) {
  const dest = inside(rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const real = fs.realpathSync(path.dirname(dest));
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) refuse(`${rel} resolves outside ${root}`);
  fs.writeFileSync(dest, text);
}
console.log(`context pack v${pk.version} (${draft ? "DRAFT, not released" : `${pk.state}${pk.behind ? ", behind the knowledge graph" : ""}`}): ${Object.keys(pk.files).length} files in ${root}`);
