import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const docker = read("Dockerfile").split("\n");
const lines = (f) => read(f).split("\n").map((l) => l.trim());

// "apps/*" -> every apps/<x> that holds a package.json
const workspaceDirs = () => JSON.parse(read("package.json")).workspaces.flatMap((w) => w.endsWith("/*")
  ? fs.readdirSync(path.join(ROOT, w.slice(0, -2)), { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(ROOT, w.slice(0, -2), e.name, "package.json")))
    .map((e) => `${w.slice(0, -2)}/${e.name}`)
  : [w]);

test("every workspace package.json is copied before npm ci", () => {
  const ci = docker.findIndex((l) => l.startsWith("RUN npm ci"));
  assert.ok(ci > 0, "RUN npm ci");
  const dirs = workspaceDirs();
  assert.ok(dirs.length >= 3, `workspaces found: ${dirs}`);
  for (const d of dirs) {
    const at = docker.findIndex((l) => l.startsWith(`COPY ${d}/package.json `));
    assert.ok(at >= 0 && at < ci, `COPY ${d}/package.json before npm ci`);
  }
});

test("the image and both ignore files carry every runtime folder", () => {
  const RUNTIME = ["src", "packages", "apps", "data", "web", "skills"];
  for (const d of RUNTIME) {
    assert.ok(docker.includes(`COPY ${d} ./${d}`), `Dockerfile COPY ${d}`);
    for (const f of [".dockerignore", ".gcloudignore"]) assert.ok(lines(f).includes(`!${d}/`), `${f} !${d}/`);
  }
});

test("the image's CMD names a file that exists", () => {
  const cmd = docker.map((l) => l.match(/^CMD \["node", "([^"]+)"\]/)).find(Boolean);
  assert.ok(cmd, "CMD [node, <path>]");
  assert.ok(fs.existsSync(path.join(ROOT, cmd[1])), cmd[1]);
});
