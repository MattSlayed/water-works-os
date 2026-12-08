// Move files with `git mv` and keep every reference to them true.
//   node scripts/mv.mjs <from> <to> [<from> <to> ...]      (a pair may be a directory)
// Every .mjs under src/ test/ scripts/ apps/ packages/ emulators/ is rewritten: static and dynamic imports
// (package specifiers across workspace packages, relative inside one), `new URL(..., import.meta.url)`, and
// path.join/resolve calls rooted at this file's own directory. Nothing else is touched.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCAN = ["src", "test", "scripts", "apps", "packages", "emulators"];
const px = path.posix;

// ---- references ------------------------------------------------------------------------------------------

const DIRNAME = String.raw`(?:path\.dirname\(\s*fileURLToPath\(\s*import\.meta\.url\s*\)\s*\)|import\.meta\.dirname)`;
const DIRNAME_VAR = new RegExp(String.raw`\b(?:const|let|var)\s+([\w$]+)\s*=\s*${DIRNAME}`, "g");
const LITERAL = /\s*,\s*(?:"([^"\\\n]*)"|'([^'\\\n]*)')(?=\s*[,)])/y;
const STRINGS = String.raw`(?:\s*,\s*(?:"[^"\n]*"|'[^'\n]*'))+`;
// const X = path.resolve(<dirname>, "..")  or  fileURLToPath(new URL("..", import.meta.url)): X is a folder above this file
const aboveVar = (base) => new RegExp(String.raw`\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:path\.(?:resolve|join)\(\s*(?:${base})(${STRINGS})\s*\)|fileURLToPath\(\s*new\s+URL\(\s*(?:"([^"\n]*)"|'([^'\n]*)')\s*,\s*import\.meta\.url\s*\)\s*\))`, "g");
const escName = (n) => String.raw`\b${n.replace(/\$/g, "\\$")}\b`;
// the `d` flag gives each group's [start, end], so a ref can point at the exact text to replace
// an import may follow a block comment on its line
const STATIC_IMPORT = /(?:^|;|\*\/)[ \t]*(?:import|export)\b[^;"'`()=]*?\bfrom\s*(["'])([^"'\n]+)\1/gmd;
const SIDE_EFFECT_IMPORT = /(?:^|;|\*\/)[ \t]*import\s*(["'])([^"'\n]+)\1/gmd;
// a template specifier counts up to its first `${`
const DYNAMIC_IMPORT = /(?<![.\w$])import\s*\(\s*(?:(["'])([^"'\n]+)\1|`([^`$\n]*)(?:\$\{[^`]*)?`)\s*[,)]/gd;
const NEW_URL = /new\s+URL\(\s*(?:"([^"\\\n]*)"|'([^'\\\n]*)'|`((?:[^`\\]|\\.)*)`)\s*,\s*import\.meta\.url\s*\)/gd;

/**
 * Every reference in `text`, in source order: { start, end, value, kind }.
 * kind "import" | "dynamic": value is the specifier; start..end is the text between the quotes.
 * kind "url": value is the path, or a template literal's text before its first `${`; start..end is that text.
 * kind "path": value is the literal segments joined with "/"; start..end spans the quoted run, quotes included.
 *   When the call is rooted at a variable that sits above this file, `offset` is that climb ("..") and value starts with it.
 */
export function refsOf(text) {
  const refs = [];
  const add = (kind, value, [start, end], extra) => refs.push({ start, end, value, kind, ...extra });
  for (const m of text.matchAll(STATIC_IMPORT)) add("import", m[2], m.indices[2]);
  for (const m of text.matchAll(SIDE_EFFECT_IMPORT)) add("import", m[2], m.indices[2]);
  for (const m of text.matchAll(DYNAMIC_IMPORT)) { const g = m[2] === undefined ? 3 : 2; if (m[g]) add("dynamic", m[g], m.indices[g]); }
  for (const m of text.matchAll(NEW_URL)) {
    const g = [1, 2, 3].find((i) => m[i] !== undefined);
    const value = g === 3 ? m[3].split("${")[0] : m[g];
    if (value && !/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(value)) add("url", value, [m.indices[g][0], m.indices[g][0] + value.length]);
  }
  // each name that can root a join, with how far above this file's folder it points ("" = the folder itself)
  const roots = new Map([...text.matchAll(DIRNAME_VAR)].map((m) => [m[1], ""]));
  const plain = [...roots.keys()].map(escName);
  for (const m of text.matchAll(aboveVar(["(?:" + DIRNAME + ")", ...plain].join("|")))) {
    const lits = m[2] === undefined ? [m[3] ?? m[4]] : [...m[2].matchAll(/"([^"\n]*)"|'([^'\n]*)'/g)].map((l) => l[1] ?? l[2]);
    // only a climb ("..", "../.."): any other folder name could be moved on its own, and then the join is not ours to re-point
    if (lits.every((l) => /^(?:\.\.\/?)+$/.test(l))) roots.set(m[1], px.normalize(lits.join("/")).replace(/\/$/, ""));
  }
  const bases = [DIRNAME, ...[...roots.keys()].map(escName)].join("|");
  // path.join/resolve, or a bare join/resolve that this file imports from node:path
  const bare = [...text.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*["'](?:node:)?path["']/g)]
    .flatMap((m) => m[1].split(",").map((s) => s.trim()).filter((s) => s === "join" || s === "resolve"));
  const fns = [String.raw`\bpath\.(?:join|resolve)`, ...(bare.length ? [String.raw`(?<![.\w$])(?:${bare.join("|")})`] : [])].join("|");
  const call = new RegExp(String.raw`(?:${fns})\(\s*(${bases})`, "g");
  for (const m of text.matchAll(call)) {
    const segs = [];
    let start = -1, end = -1;
    LITERAL.lastIndex = m.index + m[0].length;
    for (let l; (l = LITERAL.exec(text)); ) {
      segs.push(l[1] ?? l[2]);
      if (start < 0) start = l.index + l[0].indexOf(l[1] === undefined ? "'" : '"');
      end = l.index + l[0].length;
    }
    const offset = roots.get(m[1]) ?? "";
    if (segs.length) add("path", [offset, ...segs].filter(Boolean).join("/"), [start, end], offset ? { offset } : undefined);
  }
  return refs.sort((a, b) => a.start - b.start);
}

/** `join(ROOT, "seg"` / `resolve(REPO, "seg"` for the first segments of moved paths that refsOf could not follow, so a rewrite left them stale */
export function staleRoots(text, segs) {
  const known = refsOf(text).filter((r) => r.kind === "path");
  const re = new RegExp(String.raw`\b(?:join|resolve)\(\s*(?:ROOT|REPO)\s*,\s*["'](?:${segs.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})["']`, "g");
  return [...text.matchAll(re)].filter((m) => !known.some((r) => r.start >= m.index && r.start <= m.index + m[0].length)).map((m) => m[0]);
}

// ---- workspace and path helpers -------------------------------------------------------------------------------

/** { "@novatek/core": "packages/core", ... } from the root package.json `workspaces` */
export function workspaceMap(root = REPO) {
  const read = (p) => { try { return JSON.parse(fs.readFileSync(path.join(root, p), "utf8")); } catch { return null; } };
  const map = {};
  for (const w of read("package.json")?.workspaces ?? []) {
    const dirs = w.endsWith("/*")
      ? fs.readdirSync(path.join(root, w.slice(0, -2)), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => `${w.slice(0, -2)}/${e.name}`)
      : [w];
    for (const d of dirs) { const name = read(`${d}/package.json`)?.name; if (name) map[name] = d; }
  }
  return map;
}

/** repo-relative posix paths of the .mjs files under `rel` (a folder or one file); node_modules is skipped */
export function walkFiles(root, rel) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) return [];
  if (fs.statSync(full).isFile()) return rel.endsWith(".mjs") ? [rel] : [];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((e) => e.name === "node_modules" ? [] : walkFiles(root, `${rel}/${e.name}`));
}

const inside = (p, dir) => p === dir || p.startsWith(`${dir}/`);
const clean = (p) => px.normalize(p.replace(/\\/g, "/")).replace(/(.)\/$/, "$1");
const mapMove = (p, moves) => {
  const key = Object.keys(moves).filter((k) => inside(p, k)).sort((a, b) => b.length - a.length)[0];
  return key === undefined ? p : moves[key] + p.slice(key.length);
};
const relPath = (from, to) => px.relative(`/${from === "." ? "" : from}`, `/${to === "." ? "" : to}`);

/** repo-relative target of a relative or workspace-package specifier; null for node:, SDKs and the like */
function resolveSpec(spec, dir, pkgs) {
  if (spec.startsWith(".")) return clean(px.join(dir, spec));
  const name = Object.keys(pkgs).find((n) => spec === n || spec.startsWith(`${n}/`));
  return name === undefined ? null : spec === name ? `${pkgs[name]}/index.mjs` : `${pkgs[name]}/${spec.slice(name.length + 1)}`;
}

/** [{ spec, kind, resolved }] for the imports of repo-relative `file`; resolved is null for node: and SDKs */
export function importsOf(file, root = REPO) {
  const pkgs = workspaceMap(root);
  const dir = px.dirname(file);
  return refsOf(fs.readFileSync(path.join(root, file), "utf8"))
    .filter((r) => r.kind === "import" || r.kind === "dynamic")
    .map((r) => ({ spec: r.value, kind: r.kind, resolved: resolveSpec(r.value, dir, pkgs) }));
}

// ---- rewrite -----------------------------------------------------------------------------------------------

/**
 * `text` is the content of `file` (its path BEFORE the move). `moves` maps old path -> new path (a folder key moves
 * everything under it); `pkgs` is workspaceMap(). Each ref is resolved as it was before the move, then re-pointed from the
 * file's new location to the target's new location. Pure; refs that did not move are left byte for byte.
 */
export function rewrite(text, { file, moves, pkgs }) {
  const newFile = mapMove(file, moves);
  const dir = px.dirname(file);
  const pkgAt = (p) => Object.entries(pkgs).find(([, d]) => inside(p, d));
  const edits = [];
  for (const r of refsOf(text)) {
    const isImport = r.kind === "import" || r.kind === "dynamic";
    const target = isImport ? resolveSpec(r.value, dir, pkgs) : clean(px.join(dir, r.value));
    if (target === null) continue;
    const newTarget = mapMove(target, moves);
    // a path rooted at a variable above the file is relative to that folder; the variable's own definition line is re-pointed
    // at the folder's new place (it moves with its folder), so measure from there
    const above = r.offset ? clean(px.join(dir, r.offset)) : null;
    if (newTarget === target && (above === null ? newFile === file : mapMove(above, moves) === above)) continue;
    let rel = relPath(above === null ? px.dirname(newFile) : mapMove(above, moves), newTarget);
    let value;
    if (r.kind === "path") {
      value = rel || ".";
    } else {
      const [tName, tDir] = pkgAt(newTarget) ?? [];
      // a bare package name (its index.mjs) stays bare
      if (isImport && tName && tName !== pkgAt(newFile)?.[0]) value = newTarget === tDir || newTarget === `${tDir}/index.mjs` ? tName : `${tName}/${newTarget.slice(tDir.length + 1)}`;
      else value = !rel || /^\.\.?(\/|$)/.test(rel) ? rel || "." : `./${rel}`;
      if ((r.kind === "url" || r.kind === "dynamic") && r.value.endsWith("/")) value = `${value}/`;
    }
    if (value === (r.offset ? r.value.slice(r.offset.length + 1) : r.value)) continue;
    edits.push({ ...r, text: r.kind === "path" ? value.split("/").map((s) => `"${s}"`).join(", ") : value });
  }
  return edits.reduceRight((out, e) => out.slice(0, e.start) + e.text + out.slice(e.end), text);
}

// ---- CLI ----------------------------------------------------------------------------------------------------

function fail(message) {
  console.error(`mv: ${message}`);
  process.exit(1);
}

function main(args) {
  if (!args.length || args.length % 2) fail("usage: node scripts/mv.mjs <from> <to> [<from> <to> ...]");
  const root = process.cwd();
  const pairs = args.reduce((acc, a, i) => (i % 2 ? (acc[acc.length - 1].push(clean(a)), acc) : [...acc, [clean(a)]]), []);
  for (const [from, to] of pairs) {
    if (!fs.existsSync(path.join(root, from))) fail(`missing: ${from}`);
    if (fs.existsSync(path.join(root, to))) fail(`already exists: ${to}`);
  }
  const moves = Object.fromEntries(pairs);
  const pkgs = workspaceMap(root);
  const files = new Set([...SCAN, ...pairs.map(([from]) => from)].flatMap((d) => walkFiles(root, d)));
  files.delete("test/mv.test.mjs"); // its fixtures are strings that look like references
  const firsts = [...new Set(pairs.map(([from]) => from.split("/")[0]))];
  for (const [from, to] of pairs) {
    fs.mkdirSync(path.dirname(path.join(root, to)), { recursive: true });
    try { execFileSync("git", ["mv", from, to], { cwd: root, stdio: ["ignore", "inherit", "inherit"] }); } catch { fail(`git mv ${from} ${to} failed`); }
  }
  let changed = 0;
  for (const file of files) {
    const at = path.join(root, mapMove(file, moves));
    const text = fs.readFileSync(at, "utf8");
    const out = rewrite(text, { file, moves, pkgs });
    if (out !== text) { fs.writeFileSync(at, out.replace(/\r\n/g, "\n")); changed++; }
    for (const hit of staleRoots(out, firsts)) console.warn(`mv: warning: ${mapMove(file, moves)}: ${hit}... may point at a moved path; check it by hand`);
  }
  console.log(`moved ${pairs.length}, rewrote ${changed} file(s)`);
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) main(process.argv.slice(2));
