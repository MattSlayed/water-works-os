// Fix wave 1, T5 (after live round 1): the context pack and prompt wording. Cites in square brackets per line, plant time,
// routes and skills that agree, deviations, an operations persona for process controllers, the approving role in the
// Process Watch skill, a citeable agents/<slug>.md, and the Site Agent's alert, past-job and permit recipes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSystem } from "../src/system.mjs";
import { buildPack, servedPack, packPaths, packSources, PERSONAS, TOOL_ROUTES } from "../src/context-pack.mjs";
import { PACK_PERSONAS } from "../web/context-pack.js";
import { V1_SKILL, skillFor } from "../src/agent-release.mjs";
import { approverRoleOf } from "@novatek/core/harness.mjs";
import { createSiteAgent } from "../src/site-agent.mjs";

for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];

const sys = createSystem({ seed: 7 });
const as = (id) => { const p = sys.ont.get(id); return { id, kind: "person", role: p.role, clearance: p.clearance }; };
const manager = as(sys.ont.list("Person", (p) => p.role === "works_manager")[0].id), controller = as("P-012");
const pack = buildPack(sys.ont, manager);
const toolsOf = (p) => [...pack[`personas/${p}/AGENT.md`].split("## Tools, in this order")[1].split("##")[0].matchAll(/^\d+\. `(\w+)`/gm)].map((m) => m[1]);
const skillsOf = (p) => [...pack[`personas/${p}/CONTEXT.md`].matchAll(/`skills\/([\w-]+)\.md`/g)].map((m) => m[1]);
const approver = approverRoleOf("request_setpoint_change");

test("cites: square brackets, several ids per bracket, one per bullet and row, summaries and proposals, pack rules by file", () => {
  const l0 = pack["CLAUDE.md"];
  for (const s of ["[ID]", "[ID#chunk]", "comma-separated", "table row", "heading", "summar", "proposal", "[pack:_config/hard-constraints.md]"]) assert.ok(l0.includes(s), `CLAUDE.md lacks ${s}`);
  for (const p of PERSONAS) assert.match(pack[`personas/${p}/AGENT.md`], /in \[brackets\].*(bullet|row).*(summar|proposal)/s, p);
});

test("dates: the pack says dates are plant time, given in every tool result, and late is judged against it", () => {
  assert.match(pack["CLAUDE.md"], /plant time/i);
  assert.match(pack["CLAUDE.md"], /plantTime/);
  assert.match(pack["CLAUDE.md"], /late/);
});

test("routes and skills agree: every skill a persona reads starts with a tool on that persona's route", () => {
  for (const p of PERSONAS) for (const s of skillsOf(p)) {
    const first = pack[`skills/${s}.md`].match(/^1\. `(\w+)`/m)?.[1];
    assert.ok(first && toolsOf(p).includes(first), `${p} reads ${s}, which starts with ${first}, off its route ${toolsOf(p)}`);
  }
  assert.match(pack["skills/past-jobs.md"], /^1\. `asset_context`/m);
  assert.equal(toolsOf("artisan")[0], "asset_context");
});

test("search's route says what search does: words, type or kind, types to list one type, and more", () => {
  for (const s of ["word", "type", "kind", "types", "more"]) assert.ok(TOOL_ROUTES.search.includes(s), s);
});

test("check-a-permit looks for zone and project permits, and a kind of plant means every asset of that kind", () => {
  const t = pack["skills/check-a-permit.md"];
  assert.match(t, /zone/);
  assert.match(t, /project/);
  assert.match(t, /"the clarifier"/);
  assert.match(t, /every asset/);
  assert.match(pack["personas/safety/AGENT.md"], /`search`/, "a plant-wide permit question has a route");
});

test("spares defines on hand, reserved and free, and the cite is the part's", () => {
  const t = pack["skills/spares.md"];
  for (const s of ["onHand", "reserved", "free", "part"]) assert.ok(t.includes(s), s);
});

test("past jobs names the doer's role, and an outside role without job history gets past jobs withheld and says so", () => {
  const t = pack["skills/past-jobs.md"];
  assert.match(t, /by role/);
  assert.match(t, /asFound/);
  assert.match(t, /withheld/);
  assert.match(t, /say so/);
});

test("deviations: what a deviation record is and how to find one", () => {
  const all = Object.values(pack).join("\n");
  assert.match(all, /deviation is its own record/i);
  assert.match(all, /`events` with kinds \[Deviation\]/);
});

test("an operations persona for process controllers and shift supervisors, with a backwash skill naming the approving role", () => {
  assert.ok(PERSONAS.includes("operations"));
  assert.deepEqual(PACK_PERSONAS, PERSONAS);
  const a = pack["personas/operations/AGENT.md"];
  assert.match(a, /Mapped roles: `process_controller`, `shift_supervisor`\./);
  assert.deepEqual(toolsOf("operations"), ["readings", "events", "asset_context", "documents", "get"]);
  assert.ok(skillsOf("operations").includes("backwash-now"));
  const s = pack["skills/backwash-now.md"];
  assert.match(s, /backwash/);
  assert.match(s, /agents\/process-watch\.md/);
  assert.ok(s.includes(approver), `the skill names the ${approver}`);
  // a process controller is served the persona, the skill and the agent file it points to
  const files = servedPack(sys.ont, controller, { persona: "operations" }).files;
  for (const p of ["personas/operations/AGENT.md", "skills/backwash-now.md", "agents/process-watch.md"]) assert.ok(files[p], p);
});

test("the Process Watch skill names the approving role, in v1 and in the steward's template", () => {
  assert.ok(V1_SKILL["Process Watch"].includes(approver));
  const old = "# Process Watch\n\n- Propose a backwash when the risk reaches 0.35.\n- Never write to the control system.\n";
  assert.ok(skillFor("Process Watch", old, { backwashMinRisk: 0.42 }).includes(approver));
});

test("the agents/<slug>.md header carries a cite that resolves for anyone served the pack", () => {
  const head = pack["agents/process-watch.md"].split("\n")[0];
  const cite = head.match(/\[pack:([^\]]+)\]/)?.[1];
  assert.equal(cite, "agents/process-watch.md");
  assert.ok(packPaths(packSources(sys.ont)).includes(cite));
  assert.ok(servedPack(sys.ont, controller).files[cite].startsWith(head));
});

test("the Site Agent prompt: a recipe for summarising alerts, past jobs by role, and zone and project permits", async () => {
  const calls = [];
  const client = { beta: { messages: { create: async (req) => { calls.push(req); return { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }; } } } };
  await createSiteAgent({ ont: sys.ont, tel: sys.tel, tools: [], client }).ask({ question: "Summarise today's alerts", viewer: as("P-004"), record: false });
  const sys0 = calls[0].system;
  assert.match(sys0, /summar[a-z]* (of )?(today's )?alerts[^\n]*readings[^\n]*six sentences[^\n]*cite/i);
  assert.match(sys0, /who did it by role/);
  assert.match(sys0, /zone or project permit/);
  assert.match(sys0, /"the clarifier"/);
  assert.match(sys0, /late/);
});
