// Phase G (plan 2026-11-20, odoo-emulator-and-gaps, "Phase G").
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { createServer } from "@novatek/server/server.mjs";
import { createKgTools } from "../src/kg/tools.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { createSiteAgent } from "../src/site-agent.mjs";
import { prefill } from "../src/boards.mjs";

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
    const unstamp = (d) => { if (!d || typeof d !== "object" || Array.isArray(d)) return d; const { plantTime, ...rest } = d; assert.equal(typeof plantTime, "string", "every MCP result says the plant time (fix wave 1, T3)"); return rest; };
    let srv, base;
    before(async () => { srv = createServer(sys); await new Promise((r) => srv.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${srv.address().port}`; });
    after(() => srv.close());
    const call = async (as, name, args) => {
      const res = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", "x-acting-user": as }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      return unstamp(JSON.parse((await res.json()).result.content[0].text));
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

// G1a review: what Claude stores after reading a private record keeps that record's audience; person ids in any spelling
describe("G1a review", () => {
  const setup = () => {
    const sys = createSystem({ seed: 7 }), ont = sys.ont;
    const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel: sys.tel, crosswalk: {} });
    const run = (name, input, viewer) => tools.find((t) => t.name === name).run(input, viewer);
    // a stubbed Claude that makes these tool calls, then answers
    const ask = (viewer, calls, text) => {
      let n = 0;
      const client = { beta: { messages: { create: async () => { const c = calls[n++]; return c ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: `t${n}`, name: c[0], input: c[1] }] } : { stop_reason: "end_turn", content: [{ type: "text", text }] }; } } } };
      return createSiteAgent({ ont, tel: sys.tel, tools, client }).ask({ question: "how is it going?", viewer });
    };
    return { sys, ont, run, ask };
  };
  const who = (ont, id) => ({ id, kind: "person", clearance: ont.get(id).clearance });
  const gone = async (run, id, viewers) => { for (const v of viewers) assert.deepEqual(await run("get", { id }, v), { found: false }, `${v.id} reads ${id}`); };

  test("C1: a project snapshot built from a group chat keeps the chat's audience", async () => {
    const { ont, run, ask } = setup();
    // the planner is in the CL-4 group chat; the answer paraphrases the message and cites only the project
    const r = await ask(who(ont, "P-004"), [["project_status", { projectId: "PRJ-CL4" }], ["get", { id: "MSG-H04" }]], "CL-4: the gearbox oil seal leaked on removal [PRJ-CL4].");
    const psn = ont.list("ProjectSnapshot").at(-1);
    assert.deepEqual(psn.audience, ont.get("CHN-GRP-CL4").audience);
    assert.deepEqual(ont.get(r.answerId).audience, ont.get("CHN-GRP-CL4").audience);
    const outsider = who(ont, "P-008"), boardSup = { id: null, clearance: "supervisor" }, boardMgr = { id: null, clearance: "manager" };
    for (const id of [psn.id, r.answerId]) await gone(run, id, [outsider, boardSup, boardMgr]);
    assert.ok(!(await run("neighbors", { id: "PRJ-CL4" }, outsider)).items.some((i) => i.id === psn.id));
    assert.equal((await run("get", { id: psn.id }, who(ont, "P-009"))).found, true, "another member of the chat reads it");
  });

  test("C1: a technician's snapshot built from their own job reaches no other technician", async () => {
    const { ont, run, ask } = setup();
    await ask(who(ont, "P-028"), [["project_status", { projectId: "PRJ-CL4" }], ["get", { id: "EXE-PRJ-1" }]], "Your CL-4 job is at step 2 [PRJ-CL4].");
    const psn = ont.list("ProjectSnapshot").at(-1);
    assert.deepEqual(psn.audience, ont.get("EXE-PRJ-1").audience);
    await gone(run, psn.id, [who(ont, "P-031"), { id: null, clearance: "technician" }]);
    assert.equal((await run("get", { id: psn.id }, who(ont, "P-028"))).found, true);
  });

  test("C2: an answer built from a private chat, citing only the asset, stays with the chat's people", async () => {
    const { ont, run, ask } = setup();
    const hlpb = ont.list("Asset", (a) => a.positionTag === "HLP-B")[0].id;
    const r = await ask(who(ont, "P-028"), [["get", { id: "MSG-H11" }]], `You said the DE bearing sounds worn and the housing is warm [${hlpb}].`);
    assert.deepEqual(ont.get(r.answerId).audience, ["P-028"]);
    await gone(run, r.answerId, [{ id: null, clearance: "manager" }, who(ont, "P-009"), who(ont, "P-029")]);
    assert.ok(!(await run("neighbors", { id: hlpb }, { id: null, clearance: "manager" })).items.some((i) => i.id === r.answerId));
    assert.equal((await run("get", { id: r.answerId }, who(ont, "P-001"))).found, true, "a manager with an id reads it");
    // two chats with no one in common: only a manager with an id
    const r2 = await ask(who(ont, "P-001"), [["get", { id: "MSG-H11" }], ["events", { kinds: ["Message"] }]], "Two chats.");
    assert.deepEqual(ont.get(r2.answerId).audience, []);
    await gone(run, r2.answerId, [who(ont, "P-028"), { id: null, clearance: "manager" }]);
    // a Claude answer that read nothing private is the asker's (and a manager's), at the asker's level (fix wave 2, U1)
    const r3 = await ask(who(ont, "P-028"), [["get", { id: "HLP-B" }]], `HLP-B [${hlpb}].`);
    assert.deepEqual([ont.get(r3.answerId).audience, ont.get(r3.answerId).minClearance], [["P-028"], "technician"]);
  });

  test("C2: an older stored answer citing a chat or job gives a board reader no text", async () => {
    const { ont, run } = setup();
    ont.upsert({ id: "ANS-OLD", type: "Answer", at: "2026-10-14T06:00:00Z", minClearance: "manager", by: "Site Agent", model: "m", answer: "the housing is warm", citations: [{ id: "MSG-H11", label: "Message" }] });
    const got = await run("get", { id: "ANS-OLD" }, { id: null, clearance: "manager" });
    assert.ok(!JSON.stringify(got).includes("housing is warm"));
    assert.equal((await run("get", { id: "ANS-OLD" }, who(ont, "P-001"))).item.answer, "the housing is warm");
  });

  test("I1: a person id in any spelling reaches Claude withheld; plant ids and priorities stay", async () => {
    const { ont, run } = setup();
    const mgr = who(ont, "P-001");
    const spellings = ["P - 031", "P -031", "P--031", "P #031", "P(031)", "P,031", "P=031", "P+031", "P|031", "P\t031", "P\n031", "P−031", "P 031", "Ｐ-031", "P-０３１", "p031", "P 031", "P31"];
    let i = 0;
    for (const s of spellings) {
      const id = `MSG-I1-${++i}`;
      ont.upsert({ id, type: "Message", channelId: "CHN-P-030", direction: "in", from: "P-030", at: "2026-10-14T06:00:00Z", text: `ask ${s} now`, media: [], audience: ["P-030"] });
      assert.match((await run("get", { id }, mgr)).item.text, /^ask \[withheld\]\)? now$/, JSON.stringify(s)); // "P(031)" keeps its ")"
    }
    ont.upsert({ id: "EXE-H04", type: "Execution", steps: ont.get("EXE-H04").steps.map((s, k) => (k === 0 ? { ...s, note: "call P - 034" } : s)) });
    assert.equal((await run("get", { id: "EXE-H04" }, mgr)).item.steps[0].note, "call [withheld]");
    const keep = "priority P3, pump P1 and P2, HLP-B, PRT-HLP-B-09, 10PAC10AP001, P&ID, pH 7.2, step 8 at 25 min";
    ont.upsert({ id: "MSG-I1-KEEP", type: "Message", channelId: "CHN-P-030", direction: "in", from: "P-030", at: "2026-10-14T06:00:00Z", text: keep, media: [], audience: ["P-030"] });
    assert.equal((await run("get", { id: "MSG-I1-KEEP" }, mgr)).item.text, keep);
  });

  test("M1: a phone number in a message or step note reaches Claude withheld", async () => {
    const { ont, run } = setup();
    const mgr = who(ont, "P-001");
    ont.upsert({ id: "MSG-M1", type: "Message", channelId: "CHN-P-030", direction: "in", from: "P-030", at: "2026-10-14T06:00:00Z", text: `the crew lead is on ${ont.get("CHN-P-031").address} or 060 000 1031; reading 110.01 on 2026-10-14`, media: [], audience: ["P-030"] });
    assert.equal((await run("get", { id: "MSG-M1" }, mgr)).item.text, "the crew lead is on [withheld] or [withheld]; reading 110.01 on 2026-10-14");
  });
});

// G1a review round 2: plant pressures stay readable, more id spellings go, unaudienced records fail closed
describe("G1a review 2", () => {
  const setup = () => {
    const sys = createSystem({ seed: 7 }), ont = sys.ont;
    const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel: sys.tel, crosswalk: {} });
    const run = (name, input, viewer) => tools.find((t) => t.name === name).run(input, viewer);
    let i = 0;
    // a manager reads a fresh message in P-030's chat as Claude would
    const said = async (text) => { const id = `MSG-R2-${++i}`; ont.upsert({ id, type: "Message", channelId: "CHN-P-030", direction: "in", from: "P-030", at: "2026-10-14T06:00:00Z", text, media: [], audience: ["P-030"] }); return (await run("get", { id }, { id: "P-001", clearance: "manager" })).item.text; };
    return { sys, ont, run, said };
  };

  test("I-1: pressure readings and a visible plant tag are kept", async () => {
    const { ont, said } = setup();
    for (const keep of ["discharge P 12 bar, suction P 2 bar", "P = 45 kPa at the HLP header", "P: 12 bar", "P > 25 bar trip", "P=40 kPa", "P 30 bar on the hydro test",
      "inlet P 18 bar, outlet P 14 bar", "P-20 kPa vacuum", "P 12.5 bar", "header P=22bar", "Ph 7.2, P 16 bar", "P 16 barg", "P ≥ 30",
      // the Phase E keep-lists
      "HLP-B", "priority P3", "PRT-HLP-B-09", "PTW-00068", "step 8 at 25 min", "pump P&ID", "pH 7.2", "10PAC10AP001", "Rotary piston pump"]) assert.equal(await said(keep), keep);
    ont.upsert({ id: "AST-R2-P12", type: "Asset", name: "Booster pump", positionTag: "P-12" });
    assert.equal(await said("Pump P-12 tripped"), "Pump P-12 tripped", "a plant tag the reader sees is a tag, not a person");
  });

  test("I-1: every person-id spelling is still withheld", async () => {
    const { said } = setup();
    for (const s of ["P-031", "p031", "P 031", "P - 031", "P -031", "P--031", "P #031", "P(031)", "P,031", "P=031", "P = 031", "P+031", "P|031", "P\t031", "P\n031", "P−031", "P 031",
      "Ｐ-031", "P-０３１", "P-٠٣١", "P31", "P 31", "P_031", "P:031", "P-0031", "P-030-approved", "per P030",
      // review 2, M-a
      "P-00031", "P----031", "P - - - 031", "\u{1D40F}-031", "ℙ-031", "Ⓟ-031", "P-①③", "P-³¹", "callP-031"]) {
      const out = await said(`ask ${s} now`);
      assert.match(out, /\[withheld\]/, JSON.stringify(s));
      assert.doesNotMatch(out, /0?31|①|³|３|٣/, `${JSON.stringify(s)} -> ${out}`);
    }
  });

  test("M-c: a chat, message or job with no audience reads as audience [] (a manager with an id only)", async () => {
    const { ont, run } = setup();
    ont.upsert({ id: "MSG-R2-OPEN", type: "Message", channelId: "CHN-P-030", direction: "in", from: "P-030", at: "2026-10-14T06:00:00Z", text: "no audience", media: [] });
    ont.upsert({ id: "EXE-R2-OPEN", type: "Execution", workOrderId: null, assetId: null, personId: "P-030", state: "running", steps: [] });
    for (const id of ["MSG-R2-OPEN", "EXE-R2-OPEN"]) {
      for (const v of [{ id: null, clearance: "technician" }, { id: null, clearance: "manager" }, { id: "P-030", clearance: "technician" }, { id: "P-004", clearance: "supervisor" }]) assert.deepEqual(await run("get", { id }, v), { found: false }, `${v.id} ${id}`);
      assert.equal((await run("get", { id }, { id: "P-001", clearance: "manager" })).found, true);
    }
    assert.ok(!(await run("events", { kinds: ["Message", "Execution"] }, { id: "P-030", clearance: "technician" })).items.some((i) => /R2-OPEN/.test(i.id)));
  });

  test("M-d: a stored answer always records its audience; an older model answer without one gives a nobody reader no text", async () => {
    const { sys, ont, run } = setup();
    const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel: sys.tel, crosswalk: {} });
    const client = { beta: { messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "Nothing private." }] }) } } };
    const r = await createSiteAgent({ ont, tel: sys.tel, tools, client }).ask({ question: "hi", viewer: { id: "P-028", clearance: "technician" } });
    assert.deepEqual(ont.get(r.answerId).audience, ["P-028"]); // a Claude answer is the asker's below manager (fix wave 2, U1)
    ont.upsert({ id: "ANS-R2-OLD", type: "Answer", at: "2026-10-14T06:00:00Z", minClearance: "technician", by: "Site Agent", model: "m", answer: "the housing is warm", citations: [] });
    assert.ok(!JSON.stringify(await run("get", { id: "ANS-R2-OLD" }, { id: null, clearance: "manager" })).includes("housing is warm"));
    assert.equal((await run("get", { id: "ANS-R2-OLD" }, { id: "P-028", clearance: "technician" })).item.answer, "the housing is warm");
  });

  test("M-e: a snapshot with an empty audience is not prefilled onto a project board", () => {
    const { sys, ont } = setup();
    ont.upsert({ id: "PRJ-CL4", type: "Project", minClearance: "manager" }); // a manager-level project, so the level check lets it by
    ont.upsert({ id: "PSN-PRJ-CL4-90", type: "ProjectSnapshot", projectId: "PRJ-CL4", at: "2026-10-14T06:00:00Z", minClearance: "technician", by: "Site Agent", model: "m", areas: {}, brief: "two chats", citations: [], audience: [] });
    const ids = prefill(ont.view({ id: "P-001", clearance: "manager" }), ont, sys.tel, "PRJ-CL4").cards.flatMap((c) => c.ref?.ids || []);
    assert.ok(!ids.includes("PSN-PRJ-CL4-90"), JSON.stringify(ids));
  });
});
