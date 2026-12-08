// Phase E review round 3: a bare name beside a hyphen, digit or underscore, a person id in any spelling, and a surname
// with a particle never reach Claude (C1); a short note copied whole is refused (M2); a withdrawn note's notifications go (M3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { unnamer, forClaude } from "../src/kg/tools.mjs";
import { jobCompetence } from "../src/functions.mjs";

// a valid competence for the job, so a test about something else can assign anyone (Phase G2)
const qualify = (o, pid, wo) => { const type = jobCompetence(o.get(o.get(wo).assetId), o.get(wo)).type; o.upsert({ id: `CMP-T-${pid}-${type}`, type: "Competency", personId: pid, competency: type, level: 3, validFrom: "2023-01-01", validTo: "2028-12-31" }); };

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

test("review 3, C1: the unnamer takes a name beside a hyphen, digit or underscore, any spelling of a person id, and a particle surname", () => {
  const s = createSystem({ seed: 7 }), o = s.ont, un = unnamer(o);
  const p = (id) => o.get(id).name;
  const [first, last] = [p("P-028").split(" ")[0], p("P-028").split(" ").at(-1)];
  const vw = o.list("Person", (x) => / van /i.test(x.name))[0];
  const cases = [`the ${first}-style wipe`, `ex-${last} gauge`, `${first}2 says`, `${first}_notes`, "ask p-030 first", "P-030-approved", "per P030", vw && `see ${vw.name.split(" ").at(-1)}`, vw && `see van  ${vw.name.split(" ").at(-1)}`].filter(Boolean);
  for (const c of cases) {
    const out = un(c);
    assert.ok(out.includes("[withheld]"), `${c} -> ${out}`);
    assert.doesNotMatch(out, new RegExp(`${first}|${last}|P-?030`, "i"), `${c} -> ${out}`);
  }
  // equipment words, priorities and plant ids are left alone
  for (const keep of ["HLP-B", "priority P3", "PRT-HLP-B-09", "PTW-00068", "step 8 at 25 min", "pump P&ID"]) assert.equal(un(keep), keep);
  // forClaude carries it to every string
  assert.doesNotMatch(JSON.stringify(forClaude(o, o.view({ id: null, clearance: "manager" }))({ a: [`${first}-approved`] })), new RegExp(first, "i"));
});

test("review 3, M2: a short note above the procedure's level, copied whole, is refused", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const P = (id) => ({ kind: "person", id, clearance: o.get(id).clearance });
  const chl = o.list("Asset", (a) => a.positionTag === "CHL-A")[0];
  const proc = o.list("Procedure", (x) => x.state === "released" && x.template === chl.template)[0];
  const n = s.actions.invoke({ action: "add_knowledge_note", params: { assetId: chl.id, text: "Bypass code is 4471", step: 1 }, actor: P("P-009") });
  assert.equal(n.status, "done", n.reason);
  const steps = proc.steps.map((st, i) => (i === 0 ? { ...st, text: `${st.text}. Bypass code is 4471.` } : st));
  const r = s.actions.invoke({ action: "propose_procedure_version", params: { procedureId: proc.id, steps, reason: "tidy" }, actor: P("P-002") });
  assert.equal(r.status, "refused");
  assert.match(r.reason, /carries a note above/);
});

test("review 3, M3: withdrawing a verified note takes the notifications it sent", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  const P = (id) => ({ kind: "person", id, clearance: o.get(id).clearance });
  const act = (who, action, params) => { const r = s.actions.invoke({ action, params, actor: P(who) }); assert.equal(r.status, "done", `${action}: ${r.reason}`); return r.decision; };
  const wo = act("P-009", "create_work_order", { assetId: "AST-92504", title: "HLP-D sleeve" }).objects[0];
  qualify(o, "P-029", wo); // schedule_work checks the competence (Phase G2); this test is about the notifications
  act("P-009", "schedule_work", { workOrderId: wo, assigneeId: "P-029" });
  const add = act("P-028", "add_knowledge_note", { assetId: "AST-85704", text: "sleeve oval, not undersize: measure the OD at three points", step: 8 });
  const kn = add.objects[0];
  act("P-002", "verify_knowledge_note", { noteId: kn, scope: "family" });
  assert.ok(o.list("Notification", (x) => x.aboutId === kn).length, "Werner was told");
  assert.equal(s.actions.reverse(add.id, P("P-028")).status, "done");
  assert.equal(o.list("Notification", (x) => x.aboutId === kn).length, 0);
});

test("review 4, C1: an isiZulu prefix or a CamelCase join hides no name, and a person id goes in any separator", () => {
  const s = createSystem({ seed: 7 }), o = s.ont, un = unnamer(o);
  const [first, last] = [o.get("P-028").name.split(" ")[0], o.get("P-028").name.split(" ").at(-1)];
  for (const c of [`u${first} uthi akukho`, `no${first}`, `ku${first}`, `ka${last}`, `${first}${last}`, `@${first}Z`]) {
    const out = un(c);
    assert.doesNotMatch(out, new RegExp(`${first}|${last}`), `${c} -> ${out}`);
  }
  for (const c of ["P 030", "P_030", "P.030", "P\u2013030", "P-0030"]) assert.equal(un(`ask ${c} first`), "ask [withheld] first", c);
  for (const keep of ["assetId", "workOrderId", "positionTag", "KnowledgeNote", "PRT-HLP-B-09", "priority P3", "P&ID"]) assert.equal(un(keep), keep);
});

test("review 5: a capitalised prefix, an inner-capital surname, a known-as name, an accent or a planted NUL hides no name", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  o.upsert({ id: "P-901", type: "Person", name: "Pieter McDonald", clearance: "technician", aliases: ["Piet"] });
  o.upsert({ id: "P-902", type: "Person", name: "Anri le Roux", clearance: "technician" });
  const un = unnamer(o), first = o.get("P-028").name.split(" ")[0];
  const accented = first.replace(/e/, "\u00e9");
  for (const c of [`U${first} uthe sleeve`, `O${first} babekhona`, "ask McDonald", "ask Piet first", "LeRoux", "le  Roux", accented, `${first.slice(0, 3)}\u0000${first.slice(3)}`, `${first.slice(0, 3)}\u200b${first.slice(3)}`, "ask P30", "P#030", "P/030", "P\u2011030"]) {
    const out = un(c);
    assert.match(out, /\[withheld\]/, `${c} -> ${out}`);
    assert.doesNotMatch(out, new RegExp(`${first}|McDonald|Piet|Roux|P.?0?30`, "i"), `${c} -> ${out}`);
  }
  for (const keep of ["assetId", "workOrderId", "Rotary piston pump", "priority P3", "PRT-HLP-B-09", "P&ID", "pH 7.2", "10PAC10AP001"]) assert.equal(un(keep), keep);
});

test("review 6: a particle surname joined without a space, a decomposed accent, a curly apostrophe or a wide character hides no name", () => {
  const s = createSystem({ seed: 7 }), o = s.ont;
  o.upsert({ id: "P-903", type: "Person", name: "Sean O'Neill", clearance: "technician" });
  const un = unnamer(o), vw = o.list("Person", (x) => / van /i.test(x.name))[0], first = o.get("P-028").name.split(" ")[0];
  const sur = vw.name.split(" ").slice(1).join(" "), joined = sur.replace(/\s+/g, "");
  for (const c of [`${joined} said`, `per ${joined.toLowerCase()}`, `${vw.name.split(" ")[0].toLowerCase()}.${joined.toLowerCase()}@riverbend.co.za`, first.replace(/e/, "e\u0301"), "ask O\u2019Neill", `\u{2F800}\u{2F800}\u{2F800} ask ${first} now`]) {
    const out = un(c);
    assert.doesNotMatch(out, new RegExp(`${joined}|${first}|Neill`, "i"), `${c} -> ${out}`);
  }
  assert.equal(un(`\u{2F800}\u{2F800} ask ${first} now`).endsWith("ask [withheld] now"), true);
});

test("review 7: an invisible character inside a hidden tag, name or id never rebuilds it for Claude or on screen", async () => {
  const { withholder } = await import("../src/kg/tools.mjs");
  const s = createSystem({ seed: 7 }), o = s.ont, tech = o.view({ id: "P-028", clearance: "technician" });
  const chl = o.list("Asset", (a) => a.positionTag === "CHL-B")[0];
  assert.ok(chl && !tech.get(chl.id), "CHL-B is above a technician");
  const name = chl.name, cut = (x) => `${x.slice(0, 2)}\u00ad${x.slice(2)}`;
  for (const text of [`Isolate ${cut("CHL-B")} first`, `Isolate ${cut(name)} first`, `see ${chl.id.slice(0, 4)}\u200b${chl.id.slice(4)}`, `Isolate CH\u0301L-B`]) {
    const toClaude = JSON.stringify(forClaude(o, tech)({ t: text })), onScreen = withholder(o, tech)(text);
    for (const out of [toClaude, onScreen]) assert.doesNotMatch(out, new RegExp(`CHL-B|${name}|${chl.id}`, "i"), `${text} -> ${out}`);
  }
});

test("review 8: a hidden tag never reaches Claude as an object key, and a snippet is cut after it is scrubbed", async () => {
  const { createKgTools } = await import("../src/kg/tools.mjs");
  const { createMemoryBackend } = await import("@novatek/core/kg/backend-memory.mjs");
  const s = createSystem({ seed: 7 }), o = s.ont, tech = { id: "P-028", clearance: "technician" };
  const tools = createKgTools({ backend: createMemoryBackend(s), ont: o, tel: s.tel, crosswalk: {} }), t = (n) => tools.find((x) => x.name === n);
  const pm = o.list("PlantModel")[0];
  const got = JSON.stringify(await t("get").run({ id: pm.id }, tech));
  for (const tag of ["CHL-A", "CHL-B", "GEN-1"]) assert.ok(!got.includes(`"${tag}"`), `${tag} as a key in ${got.slice(0, 120)}`);
  assert.doesNotMatch(JSON.stringify(forClaude(o, o.view(tech))({ "CHL-B": { grade: "x" } })), /CHL-B/);
  // a board comment naming a hidden asset just before the snippet's end
  const gen = o.list("Asset", (a) => a.positionTag === "GEN-1")[0];
  const board = s.actions.invoke({ action: "create_board", params: { originId: "AST-85704" }, actor: { kind: "person", ...tech } }).decision.objects[0];
  const text = `${"x".repeat(236)} ${gen.name} ${gen.id} GEN-1 tail`;
  assert.equal(s.actions.invoke({ action: "comment_on_board", params: { boardId: board, text }, actor: { kind: "person", ...tech } }).status, "done");
  const docs = JSON.stringify(await t("documents").run({ about: board }, tech));
  for (const bit of [gen.name.slice(0, 6), gen.id.slice(0, 6), "GEN-"]) assert.ok(!docs.includes(bit), `${bit} in a snippet`);
});

test("review 9: a long note card naming a hidden asset across its cut reaches the board preface scrubbed first", async () => {
  const { boardPreface } = await import("../src/board-agent.mjs");
  const s = createSystem({ seed: 7 }), o = s.ont, tech = { kind: "person", id: "P-028", clearance: "technician" };
  const gen = o.list("Asset", (a) => a.positionTag === "GEN-1")[0];
  const board = s.actions.invoke({ action: "create_board", params: { originId: "AST-85704" }, actor: tech }).decision.objects[0];
  const filler = "The pump tripped twice on the night shift and we checked the suction strainer and the flush line. ";
  let text = filler.repeat(6); text = `${text.slice(0, 500 - 6)} ${gen.name} was running then.`;
  const r = s.actions.invoke({ action: "update_board", params: { boardId: board, version: o.get(board).version, op: { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text } } } }, actor: tech });
  assert.equal(r.status, "done", r.reason);
  const pre = boardPreface(o, o.get(board));
  assert.doesNotMatch(pre, new RegExp(gen.name.slice(0, 5)), "no piece of the hidden name");
});

test("review 10: no text bound for Claude is cut before both scrubs; an over-long archive reason, permit note or @agent question is refused", async () => {
  const { boardPreface, draftFrom } = await import("../src/board-agent.mjs");
  const s = createSystem({ seed: 7 }), o = s.ont, tech = { kind: "person", id: "P-028", clearance: "technician" }, mgr = { kind: "person", id: "P-001", clearance: "manager" };
  const board = s.actions.invoke({ action: "create_board", params: { originId: "AST-85704" }, actor: tech }).decision.objects[0];
  const upd = (op, who = tech) => s.actions.invoke({ action: "update_board", params: { boardId: board, version: o.get(board).version, op }, actor: who });
  const person = o.get("P-028").name.split(" ")[0], filler = "We checked the suction strainer and the flush line on the night shift today. ";
  const at500 = (term) => `${filler.repeat(8).slice(0, 500 - Math.ceil(term.length / 2))}${term} said so.`;
  assert.equal(upd({ op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: at500(person) } } }).status, "done");
  assert.doesNotMatch(boardPreface(o, o.get(board)), new RegExp(person.slice(0, 4)), "a staff name across the note's cut");
  // the deterministic draft scrubs before it cuts
  const d = draftFrom(o.get(board), (x) => x.replace(new RegExp(person, "g"), "[withheld]"));
  assert.doesNotMatch(d, new RegExp(person.slice(0, 4)));
  // an archive reason over 500 characters is refused, not stored cut
  const cid = o.get(board).cards.find((c) => c.kind === "note").id;
  assert.equal(upd({ op: "archive_card", id: cid, reason: "x".repeat(501) }, mgr).status, "refused");
  // a permit request note over 500 characters is refused
  assert.equal(s.actions.invoke({ action: "request_permit", params: { assetId: "AST-85704", note: "y".repeat(501) }, actor: tech }).status, "refused");
});

test("review 11: an earlier board's conclusion in the fallback brief is scrubbed whole before it is cut", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/board-agent.mjs", import.meta.url), "utf8");
  // the memory line runs both scrubs (withholder, then unnamer) before the 300-character cut
  assert.match(src, /concluded: \$\{cut\(unnamer\(ont\)\(withholder\(ont, view\)\(o\.conclusion\.text\)\), 300\)\}/);
  // and the Studio's text box holds what the server reads
  assert.match(readFileSync(new URL("../web/app.js", import.meta.url), "utf8"), /id="st-text" rows="3" maxlength="2000"/);
});

test("review 12: the board agent's cut never ends inside a word, so no fragment of a name or term is left whatever scrubs ran", async () => {
  const { draftFrom } = await import("../src/board-agent.mjs");
  const person = "Zanele", filler = "We checked the suction strainer and the flush line on the night shift today. ";
  const text = `${filler.repeat(5).slice(0, 294)} ${person} said so.`;
  const board = { cards: [{ kind: "note", opts: { text } }], archived: [] };
  const d = draftFrom(board, (s) => s);
  assert.doesNotMatch(d, /\bZan(?!ele)/, "no cut fragment");
  assert.ok(!/\s$/.test(d.split("\n").find((l) => l.startsWith("- ")) || ""), "no trailing space");
});
