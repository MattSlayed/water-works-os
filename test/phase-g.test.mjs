// Phase G (plan 2026-11-20, odoo-emulator-and-gaps, "Phase G").
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "../src/server.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "../src/kg/backend-memory.mjs";
import { createSiteAgent } from "../src/site-agent.mjs";

// G1a: Messages, Channels and Executions are KG records for a viewer whose own view holds them (product owner, 2026-11-20)
describe("G1a", () => {
  const sys = createSystem({ seed: 7 }), ont = sys.ont;
  const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel: sys.tel, crosswalk: {} });
  const run = (name, input, viewer) => tools.find((t) => t.name === name).run(input, viewer);
  const who = (id) => ({ id, clearance: ont.get(id).clearance });
  const tech = who("P-028"), crewSup = who("P-009"), planner = who("P-004"), mgr = who("P-001"), board = { id: null, clearance: "manager" };
  // a private chat naming two other people by name, alias spelling and id
  const p29 = ont.get("P-029").name, p31 = ont.get("P-031").name;
  ont.upsert({ id: "MSG-G1A", type: "Message", channelId: "CHN-P-030", direction: "in", from: "P-030", at: "2026-10-14T06:00:00Z",
    text: `HLP-B seal weeping again; ${p29} saw it too, ask ${p31.split(" ")[0]} (P-031) for the gauge.`, media: [], audience: ["P-030"] });
  ont.link("MSG-G1A", "IN", "CHN-P-030");
  const NAMES = ont.list("Person").flatMap((p) => [p.name, ...p.name.split(/\s+/).filter((w) => w.length >= 4)]);
  const leak = (v) => { const s = JSON.stringify(v); return [...NAMES.filter((n) => new RegExp(`(?<!\\p{L})${n}(?!\\p{L})`, "iu").test(s)), ...(s.match(/\bP-0\d\d\b/g) || [])]; };
  const ids = (r) => r.items.map((i) => i.id).sort();
  const execsOf = (v) => ids({ items: ont.view(v).list("Execution") });

  test("a technician reads their own chats and jobs as records, and no one else's", async () => {
    const ex = await run("get", { id: "EXE-H01" }, tech);
    assert.equal(ex.found, true);
    assert.equal(ex.item.by, "millwright");
    assert.ok(!("personId" in ex.item) && !("audience" in ex.item));
    for (const s of ex.item.steps) assert.deepEqual(Object.keys(s).sort(), ["inBand", "minutes", "note", "state", "step", "value"]);
    assert.ok(ex.item.steps.some((s) => s.value != null && typeof s.inBand === "boolean"), "a reading step is judged against its band");
    const m = await run("get", { id: "MSG-H11" }, tech);
    assert.equal(m.item.text, ont.get("MSG-H11").text);
    assert.equal(m.item.from, "millwright");
    const ch = (await run("get", { id: "CHN-P-028" }, tech)).item;
    assert.ok(ch && !("address" in ch) && !("members" in ch), "a chat's phone number and member ids stay out");
    for (const id of ["EXE-H04", "MSG-H01", "CHN-P-030", "MSG-G1A", "CHN-GRP-CL4"]) assert.deepEqual(await run("get", { id }, tech), { found: false }, id);
    assert.deepEqual(ids(await run("events", { kinds: ["Execution"] }, tech)), execsOf(tech));
    assert.deepEqual(ids(await run("events", { kinds: ["Execution"] }, tech)), ["EXE-H01", "EXE-H02", "EXE-H03", "EXE-PRJ-1"]);
    assert.ok((await run("events", { kinds: ["Message"] }, tech)).items.every((i) => ont.get(i.id).channelId === "CHN-P-028"));
    assert.deepEqual(leak(await run("events", { kinds: ["Execution", "Message"] }, tech)), []);
    assert.ok(!(await run("search", { q: "seal weeping", limit: 100 }, tech)).items.some((i) => i.id === "MSG-G1A"));
  });

  test("a manager reads others' message text with every name and person id as a label", async () => {
    const m = await run("get", { id: "MSG-G1A" }, mgr);
    assert.equal(m.found, true);
    assert.match(m.item.text, /HLP-B seal weeping again; \[withheld\] saw it too, ask \[withheld\] \(\[withheld\]\)/);
    assert.equal(m.item.from, "millwright");
    assert.ok((await run("search", { q: "seal weeping" }, mgr)).items.some((i) => i.id === "MSG-G1A"));
    const all = await run("events", { kinds: ["Execution", "Message"] }, mgr);
    assert.equal(all.items.filter((i) => i.type === "Execution").length, ont.list("Execution").length);
    assert.ok(all.items.some((i) => i.id === "MSG-H01" && i.from === "Contractor site agent"));
    const out = [all, m, await run("get", { id: "CHN-GRP-CL4" }, mgr), await run("neighbors", { id: "CHN-P-030" }, mgr), await run("search", { q: "MSG", limit: 100 }, mgr)];
    for (const id of ont.list("Execution").map((e) => e.id)) out.push(await run("get", { id }, mgr));
    assert.deepEqual(leak(out), []);
  });

  test("below manager, only the records whose audience names you (the UI's rule)", async () => {
    // the planner sees the project jobs he is named on, not the shift crew's jobs or anyone's private chat
    assert.deepEqual(ids(await run("events", { kinds: ["Execution"] }, planner)), execsOf(planner));
    assert.ok(execsOf(planner).length > 0 && !execsOf(planner).includes("EXE-H01"));
    for (const id of ["EXE-H01", "MSG-H11", "MSG-G1A", "CHN-P-028"]) assert.deepEqual(await run("get", { id }, planner), { found: false }, id);
    // the crew's shift supervisor sees their jobs (performance data), never their private chats
    assert.equal((await run("get", { id: "EXE-H01" }, crewSup)).found, true);
    for (const id of ["MSG-H11", "CHN-P-028", "MSG-G1A"]) assert.deepEqual(await run("get", { id }, crewSup), { found: false }, id);
    assert.ok(!(await run("events", { kinds: ["Message"] }, crewSup)).items.some((i) => ["CHN-P-028", "CHN-P-030"].includes(ont.get(i.id).channelId)));
  });

  test("the board agent (no id) reads none of them, even at manager", async () => {
    for (const id of ["EXE-H01", "MSG-H11", "MSG-G1A", "CHN-P-028", "CHN-GRP-CL4"]) assert.deepEqual(await run("get", { id }, board), { found: false }, id);
    assert.deepEqual((await run("events", { kinds: ["Execution", "Message"] }, board)).items, []);
    assert.ok(!(await run("search", { q: "MSG", limit: 100 }, board)).items.some((i) => /^(MSG|EXE|CHN)-/.test(i.id)));
  });

  test("people records and notifications stay out of every tool", async () => {
    for (const id of ["P-028", "CMP-001", "PRS-001", "PAR-001", "FBK-H01", ...ont.list("Notification").map((n) => n.id)]) assert.deepEqual(await run("get", { id }, mgr), { found: false }, id);
  });

  test("the Site Agent's Claude gets the same records, scrubbed, at the asker's view", async () => {
    const ask = async (viewer, id) => {
      const sent = [];
      let n = 0;
      const client = { beta: { messages: { create: async (req) => {
        sent.push(JSON.stringify(req.messages));
        return n++ === 0 ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "get", input: { id } }] } : { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] };
      } } } };
      await createSiteAgent({ ont, tel: sys.tel, tools, client }).ask({ question: "what did the crew say about HLP-B?", viewer, record: false });
      return sent.at(-1);
    };
    const m = await ask(mgr, "MSG-G1A");
    assert.match(m, /seal weeping again; \[withheld\] saw it too/);
    assert.deepEqual(leak(m), []);
    assert.match(await ask(tech, "MSG-G1A"), /\\"found\\":false/);
    assert.match(await ask(tech, "EXE-H01"), /\\"by\\":\\"millwright\\"/);
  });

  describe("over MCP", () => {
    let srv, base;
    before(async () => { srv = createServer(sys); await new Promise((r) => srv.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${srv.address().port}`; });
    after(() => srv.close());
    const call = async (as, name, args) => {
      const res = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": as }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      return JSON.parse((await res.json()).result.content[0].text);
    };
    test("the same rule", async () => {
      assert.equal((await call("P-028", "get", { id: "EXE-H01" })).item.by, "millwright");
      assert.deepEqual(await call("P-028", "get", { id: "EXE-H04" }), { found: false });
      assert.deepEqual(await call("P-004", "get", { id: "MSG-G1A" }), { found: false });
      const m = await call("P-001", "get", { id: "MSG-G1A" });
      assert.match(m.item.text, /\[withheld\] saw it too/);
      assert.deepEqual(leak([m, await call("P-001", "events", { kinds: ["Execution", "Message"] })]), []);
    });
  });
});
