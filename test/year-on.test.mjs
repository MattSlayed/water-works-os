// Phase F year-on report: the 18 months of Odoo data measured, and each planted event mapped to a WaterOS capability.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { generateOdoo, PLANTED } from "../emulators/odoo/generate.mjs";
import { yearOn, toMarkdown, ASSUMPTIONS } from "../scripts/year-on.mjs";

const data = generateOdoo(11);
const R = yearOn(data), md = toMarkdown(R);

test("year-on: prose carries no internal keys or code literals", () => {
  const CITED = new Set(["request_permit", "verify_knowledge_note", "asset_context", "raise_deviation", "propose_procedure_version", "reserve_parts", "raise_purchase_requisition", "schedule_work"]); // action/tool names cited on purpose
  const keys = [...md.matchAll(/\b[a-z]+_[a-z0-9_]+\b/g)].map((m) => m[0]).filter((k) => !CITED.has(k));
  assert.deepEqual(keys, [], "internal key in report");
  assert.doesNotMatch(md, /[{}]|\basFound\b|\bstockMoves\b/, "code literal in report");
});
const recs = (m) => data.models[m].records;
const near = (a, b) => assert.ok(Math.abs(a - b) <= 1, `${a} vs ${b}`);
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);

test("deterministic: two runs give the same result and the same markdown", () => {
  const again = yearOn(generateOdoo(11));
  assert.deepEqual(again, R);
  assert.equal(toMarkdown(again), md);
});

test("every planted event is mapped to a capability that exists in the code", () => {
  assert.deepEqual(R.events.map((e) => e.key).sort(), [...PLANTED].sort());
  for (const e of R.events) {
    assert.ok(e.capability.name && e.mechanism && e.what && e.reason, e.key);
    assert.ok(["high", "medium", "low"].includes(e.confidence), e.key);
    assert.ok(e.capability.refs.length, e.key);
    for (const [file, needle] of e.capability.refs) assert.ok(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8").includes(needle), `${e.key}: ${needle} in ${file}`);
  }
});

test("baseline matches the data", () => {
  const done = recs("maintenance.request").filter((r) => r.x_done_at);
  near(R.baseline.totals.hours, sum(done, (r) => r.duration));
  near(R.baseline.totals.downtimeH, sum(done, (r) => r.x_downtime_h));
  near(R.baseline.permits.waitH, sum(recs("x_permit"), (p) => p.x_wait_h));
  assert.equal(R.baseline.permits.count, recs("x_permit").length);
  assert.equal(R.baseline.stockouts.emergencyPos, recs("purchase.order").filter((p) => p.x_emergency).length);
  assert.equal(sum(Object.values(R.baseline.hse), (c) => c.count), recs("x_hse.event").length);
  assert.equal(R.baseline.competency.jobsAfterLapse.length, 2); // the planted late lapse, and nothing else
  assert.ok(R.baseline.formerStaff.jobs > 0 && R.baseline.formerStaff.knowHowLines >= 4);
});

test("every number traces to data or to a labelled assumption", () => {
  for (const a of Object.values(ASSUMPTIONS)) assert.ok(a.label && "value" in a, JSON.stringify(a));
  assert.deepEqual(R.assumptions, ASSUMPTIONS);
  const names = new Set(["maintenance.request", "x_permit", "x_hse.event", "purchase.order"].flatMap((m) => recs(m).map((r) => r.name)));
  const L = ASSUMPTIONS.labourZarPerH.value;
  for (const e of [...R.events, ...R.patterns]) {
    for (const id of e.records) assert.ok(names.has(id), `${e.key}: ${id} is a record`);
    const l = e.loss;
    near(l.zar, l.hours * L + l.downtimeZar + l.partsZar + l.premiumZar);
    const share = e.share ?? ASSUMPTIONS.share.value[e.confidence];
    ["conservative", "likely"].forEach((k, i) => {
      near(e.avoided[k].hours, l.hours * share[i]);
      near(e.avoided[k].downtimeH, l.downtimeH * share[i]);
      near(e.avoided[k].zar, l.zar * share[i]);
    });
  }
  // the whole-job losses are those jobs' own booked hours and downtime
  const mr = Object.fromEntries(recs("maintenance.request").map((r) => [r.name, r]));
  for (const e of R.events.filter((x) => x.loss.rule === "jobs")) {
    near(e.loss.hours, sum(e.loss.jobs, (n) => mr[n].duration));
    near(e.loss.downtimeH, sum(e.loss.jobs, (n) => mr[n].x_downtime_h));
  }
  const pw = R.events.find((e) => e.key === "permit_waits");
  near(pw.loss.hours, sum(recs("x_permit").filter((p) => p.x_planted === "permit_waits"), (p) => p.x_wait_h));
});

test("totals add up", () => {
  const all = [...R.events, ...R.patterns];
  for (const k of ["conservative", "likely"]) for (const f of ["hours", "downtimeH", "zar"]) near(R.totals[k][f], sum(all, (e) => e.avoided[k][f]));
  assert.ok(R.totals.conservative.zar <= R.totals.likely.zar);
  assert.equal(R.totals.risksAvoided.length, R.events.filter((e) => e.risk).length + sum(R.patterns, (p) => p.risks || 0));
});

test("names no person: roles only, and the retiree is former staff", () => {
  const out = md + JSON.stringify(R);
  for (const n of new Set([...recs("hr.employee"), ...recs("res.users")].map((p) => p.name).filter((n) => n !== "Administrator"))) assert.ok(!out.includes(n), n);
  assert.ok(!/Johan|Coetzee/.test(out));
  assert.ok(!/\bP-0\d\d\b/.test(out), "no person ids");
  assert.match(md, /former staff/);
});

test("labelled a simulation on synthetic data, with the summary first", () => {
  assert.match(md.split("\n").slice(0, 6).join("\n"), /simulation on synthetic data/i);
  assert.match(md, /## Executive summary/);
  assert.ok(md.indexOf("## Executive summary") < md.indexOf("## Baseline"));
});
