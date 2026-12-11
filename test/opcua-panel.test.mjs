// The plant data link panel on the Works console: where it lives, what it says, and that nothing else in the shell grew.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

let srv, base, js;
before(async () => {
  srv = createServer(createSystem({ seed: 7 }));
  await new Promise((r) => srv.listen(0, r));
  base = `http://127.0.0.1:${srv.address().port}`;
  js = (await (await fetch(base + "/app.js")).text()).replace(/\r\n/g, "\n");
});
after(() => srv.close());

// the pure renderer, lifted out of app.js with the page's own esc
const render = (o) => {
  const esc = js.slice(js.indexOf("const esc = "), js.indexOf("\n", js.indexOf("const esc = ")));
  const fn = js.slice(js.indexOf("const opcuaPanelHtml"), js.indexOf("\n};\n", js.indexOf("const opcuaPanelHtml")) + 3);
  return new Function(`${esc}\n${fn}\nreturn opcuaPanelHtml;`)()(o);
};
const text = (h) => h.replace(/<\/li>/g, "\n").replace(/<[^>]+>/g, "");

test("the panel is inside the console view", () => {
  const i = js.indexOf("  async console()");
  const view = js.slice(i, js.indexOf("\n  async ", i + 10));
  assert.ok(view.indexOf("opcuaPanelHtml(c.opcua)") > view.indexOf("view.innerHTML ="), "rendered inside the console view's markup");
  assert.ok(view.indexOf("opcuaPanelHtml(c.opcua)") < view.indexOf("bindMap(view)"));
  assert.ok(js.slice(js.indexOf("const opcuaPanelHtml"), i).includes('aria-label="Plant data link"'));
});

test("no new view method or menu item", async () => {
  const at4db28ec = "ask console overview refreshOverview map region refreshRegion assets plant board refreshPlant plantmodels asset work agents run rca proposals knowledge compliance ontology search object chat issues projects project procedures procedure mywork studio catalogue intakes audit".split(" ");
  assert.deepEqual([...js.matchAll(/^  async (\w+)\(/gm)].map((m) => m[1]), at4db28ec);
  const html = await (await fetch(base + "/")).text();
  assert.deepEqual([...html.matchAll(/data-nav="(\w+)"/g)].map((m) => m[1]), ["ask", "console", "plant", "work", "projects", "records", "agents"]);
  assert.ok((await (await fetch(base + "/sw.js")).text()).includes('"wwos-shell-v10"'));
});

test("not configured: one line, no link detail", () => {
  const h = render(null);
  assert.ok(h.includes("Plant data link · OPC UA, read only"));
  assert.ok(h.includes("No OPC UA server configured."));
  assert.ok(!h.includes("Link:"));
});

test("configured: pinned lines, state as a word, warnings only when there is something to warn about", () => {
  const o = { state: "reading", endpoint: "plc.local:4840", lastReadAt: null, mapped: 6, unmapped: 40, stale: 0, bad: 0, nextTryAt: null };
  let t = text(render(o));
  for (const s of ["Link: reading", "Last read: never", "Sensors mapped: 6 · not mapped: 40", "Stale: 0"]) assert.ok(t.includes(s), s);
  assert.ok(!t.includes("Bad quality") && !t.includes("Next try"));
  t = text(render({ ...o, state: "backing off", lastReadAt: "2026-12-11T08:00:00.000Z", stale: 2, bad: 1, nextTryAt: "2026-12-11T08:01:00.000Z" }));
  for (const s of ["backing off", "Last read: 2026-12-11T08:00:00.000Z", "Stale: 2", "Bad quality: 1", "Next try: 2026-12-11T08:01:00.000Z"]) assert.ok(t.includes(s), s);
  assert.ok(text(render({ ...o, state: "lab: unencrypted" })).includes("lab: unencrypted"));
});

test("backing off does not hide the unencrypted warning", () => {
  const o = { state: "backing off", lab: true, endpoint: "plc.local:4840", lastReadAt: null, mapped: 1, unmapped: 0, stale: 0, bad: 0, nextTryAt: "t" };
  const t = text(render(o));
  assert.ok(t.includes("backing off") && t.includes("lab: unencrypted"));
  assert.ok(!text(render({ ...o, lab: false })).includes("lab: unencrypted"));
});

test("every server string is escaped", () => {
  const h = render({ state: "<b>x</b>", endpoint: '"><img src=x>', lastReadAt: "<i>", mapped: "<u>", unmapped: 0, stale: 0, bad: 0, nextTryAt: null });
  assert.ok(!/<(b>x|img|i>|u>)/.test(h));
});

test("the console payload feeds the panel: null without OPC UA", async () => {
  const r = await fetch(base + "/api/console", { headers: { "x-acting-user": "P-001" } });
  assert.equal((await r.json()).opcua, null);
});
