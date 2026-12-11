// The water agents (platform design §6.4): Process Watch, Shift Cover and Drop Pack, with their logic.
import { breakthroughRisk, isAnalyser } from "./functions.mjs";

const v = (s) => ({ version: "1.0.0", owner: "P-002", ...s }); // P-002, a reliability engineer, owns the default agents (agents design §4.1)
const SPECS = [
  v({ name: "Process Watch", scopeKeys: [], whenToUse: "Use it to check the filters, dosing and disinfection across the plant right now.", purpose: "Watch filters, dosing and disinfection; alert on breakthrough risk and dose loss; propose backwash", trigger: { kind: "schedule", every: "5 min" }, tools: ["raise_alert", "request_setpoint_change"], autonomy: { raise_alert: "act", request_setpoint_change: "propose" } }),
  v({ name: "Shift Cover", purpose: "Check Reg. 3630 process-controller class and lapsing competence for the next shift", trigger: { kind: "schedule", every: "daily and on roster change" }, tools: ["draft_document", "notify", "raise_alert"], autonomy: { draft_document: "act", notify: "act", raise_alert: "act" } }),
  v({ name: "Drop Pack", purpose: "Keep the Blue Drop evidence pack current and list gaps", trigger: { kind: "schedule", every: "daily" }, tools: ["draft_document"], autonomy: { draft_document: "act" } }),
];

// Process Watch alerts at this breakthrough risk; a backwash waits for the released backwashMinRisk
const ALERT_RISK = 0.35;
// Did the filter's risk fall below the alert line at any minute since `since`? Then a rise is a new episode (fix wave 1, T4).
// shortcut: replays the 1-minute historian, about one breakthroughRisk per minute since the alert; fine for a day's backlog
function fellBelow(ctx, tag, since) {
  const m = Math.max(0, Math.round((Date.parse(ctx.now) - Date.parse(since)) / 60000));
  const t = ctx.history(`SEN-${tag}-turb`, 240 + m), h = ctx.history(`SEN-${tag}-headloss`, 240 + m);
  const win = (a, back) => a.slice(Math.max(0, a.length - back - 240), a.length - back);
  for (let back = 1; back < m && back < t.length; back++) if (breakthroughRisk({ turbidity: win(t, back), headloss: win(h, back) }).score < ALERT_RISK) return true;
  return false;
}

const addDays = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

const LOGIC = {
  "Process Watch"(ctx) {
    // the alert and the backwash are checked apart, and every skip says why (fix wave 1, T4)
    const minRisk = ctx.param("backwashMinRisk");
    for (const f of ctx.list("Asset", (a) => a.assetClass === "Rapid gravity filter")) {
      const tag = f.positionTag, turb = ctx.history(`SEN-${tag}-turb`, 240), hl = ctx.history(`SEN-${tag}-headloss`, 240);
      const r = ctx.fn("breakthroughRisk", { turbidity: turb, headloss: hl });
      if (r.score < ALERT_RISK) continue;
      ctx.think(`${tag} breakthrough risk ${r.score}; hours to 1 NTU ${r.hoursToLimit}.`);
      const severity = r.score > 0.6 ? "high" : "medium";
      // the newest unresolved alert covers this episode, unless the risk has risen to high since or (once acknowledged) fell below the alert line
      const cur = ctx.list("Alert", (a) => a.assetId === f.id && ["active", "acknowledged"].includes(a.state)).sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1);
      const raise = !cur || (severity === "high" && cur.severity !== "high") || (cur.state === "acknowledged" && fellBelow(ctx, tag, cur.at));
      if (raise) ctx.act("raise_alert", { targetId: f.id, title: `${tag} filter breakthrough risk`, severity, score: r.score, evidence: [`SEN-${tag}-turb`, `SEN-${tag}-headloss`] });
      else ctx.think(`${tag}: alert ${cur.id} (${cur.state}) covers this episode, not re-raised.`);
      // an open backwash, or one rejected since this episode's alert, covers the backwash (fix wave 1, T4 fix round 1)
      const since = raise ? ctx.now : cur.at, bws = ctx.list("Proposal", (p) => p.action === "request_setpoint_change" && p.assetId === f.id);
      const open = bws.find((p) => p.state === "open"), rejected = bws.find((p) => p.state === "rejected" && p.resolvedAt && Date.parse(p.resolvedAt) >= Date.parse(since));
      if (r.score < minRisk) ctx.think(`${tag} backwash held: risk ${r.score} below the released backwashMinRisk ${minRisk}.`);
      else if (open) ctx.think(`${tag} backwash already proposed in ${open.id}, not proposed again.`);
      else if (rejected) ctx.think(`${tag} backwash rejected in ${rejected.id} this episode, not proposed again.`);
      else ctx.act("request_setpoint_change", { targetId: f.positionId, setpoint: "initiate backwash", value: "now", assetId: f.id }, { evidence: [`SEN-${tag}-turb`], risk: r, snapshot: { filter: tag, risk: r.score, hoursToLimit: r.hoursToLimit } });
    }
    for (const p of ctx.list("Asset", (a) => a.template === "dosing_pump" && a.state === "running")) {
      const flow = ctx.history(`SEN-${p.positionTag}-flow`, 240);
      if (!flow.length) continue;
      const sorted = [...flow].sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)];
      if (Math.min(...flow) < 0.5 * median) {
        const on = ctx.list("Alert", (a) => a.assetId === p.id && a.state === "active")[0];
        if (on) { ctx.think(`${p.positionTag}: alert ${on.id} already active, not re-raised.`); continue; }
        ctx.think(`${p.positionTag} dose flow dipped to ${Math.min(...flow).toFixed(0)} L/h against a median of ${median.toFixed(0)}.`);
        ctx.act("raise_alert", { targetId: p.id, title: `${p.positionTag} dose flow dropping intermittently`, severity: "medium", evidence: [`SEN-${p.positionTag}-flow`] });
      }
    }
    for (const id of ["SEN-FIN-cl", "SEN-FIN-ph"]) {
      const s = ctx.get(id), l = ctx.latest(id);
      if (s && l && ((s.alarmLo != null && l.value < s.alarmLo) || (s.alarmHi != null && l.value > s.alarmHi))) {
        const on = ctx.list("Alert", (a) => a.targetId === id && a.state === "active")[0];
        if (on) ctx.think(`${s.name}: alert ${on.id} already active, not re-raised.`);
        else ctx.act("raise_alert", { targetId: id, title: `${s.name} out of band: ${l.value} ${s.unit}`, severity: "high", evidence: [id] });
      }
    }
  },

  "Shift Cover"(ctx) {
    const shifts = ctx.list("Shift").sort((a, b) => a.start.localeCompare(b.start));
    const next = shifts.find((s) => s.start >= ctx.now) || shifts[shifts.length - 1];
    const crew = ctx.list("Person", (p) => p.shift === next.crew && ["process_controller", "shift_supervisor"].includes(p.role));
    // only records that count under competenceCheck (a legacy record, or one with all three proofs), as every other gate reads them
    const comps = ctx.list("Competency", (c) => c.competency === "reg3630:process-controller").filter((c) => ctx.fn("competenceCounts", c, c.validTo));
    // a competence covers the shift only if it holds to the day the shift ends: one lapsing mid-shift is no cover (fix wave 3, V5)
    const end = String(next.end || next.start).slice(0, 10);
    const valid = (p) => comps.filter((c) => c.personId === p.id && c.validTo >= ctx.today && c.validTo >= end).map((c) => c.regClass || 0);
    const best = Math.max(0, ...crew.flatMap(valid));
    const lines = [`Shift ${next.id} crew ${next.crew}: highest valid process-controller class ${best}; works minimum ${next.minClass}.`];
    // the crew's own Reg. 3630 competences: lapsing within 30 days, or already lapsed (fix wave 1, T4)
    for (const c of comps.filter((c) => crew.some((p) => p.id === c.personId)).sort((a, b) => a.validTo.localeCompare(b.validTo))) {
      const renewed = comps.some((x) => x.personId === c.personId && x.validTo >= ctx.today && (x.regClass || 0) >= (c.regClass || 0));
      if (c.validTo < ctx.today && !renewed) lines.push(`${c.competency} class ${c.regClass || 0} for ${c.personId} lapsed on ${c.validTo}.`);
      else if (c.validTo >= ctx.today && c.validTo <= addDays(ctx.today, 30)) lines.push(`${c.competency} class ${c.regClass || 0} for ${c.personId} lapses on ${c.validTo}.`);
    }
    const gap = best < next.minClass;
    if (gap) {
      lines.push("GAP: minimum class not covered.");
      const sups = ctx.list("Person", (p) => p.role === "shift_supervisor").map((p) => p.id);
      // the shift's active alert covers the gap: a rerun neither raises a second nor notifies again (fix wave 3, V5)
      const on = ctx.list("Alert", (a) => a.targetId === next.id && a.state === "active")[0];
      if (on) ctx.think(`Shift ${next.id}: alert ${on.id} already active, not re-raised.`);
      else {
        ctx.act("raise_alert", { targetId: next.id, title: `Shift ${next.id} below minimum process-controller class`, severity: "high" });
        ctx.act("notify", { to: sups, message: lines[0], aboutId: next.id });
      }
    }
    // at supervisor level, so the shift supervisors it is for open it (fix wave 1, T1); a rerun withdraws the draft before it
    ctx.act("draft_document", { kind: "cover", title: `Cover check ${next.id}`, body: lines.join("\n"), aboutId: next.id, minClearance: "supervisor", supersede: true, data: { shiftId: next.id, best, min: next.minClass, gap } });
  },

  "Drop Pack"(ctx) {
    const items = dropPackEvidence(ctx);
    const body = items.map((i) => `${i.status.toUpperCase()} ${i.requirementId}: ${i.detail}`).join("\n");
    ctx.act("draft_document", { kind: "drop-pack", title: "Blue Drop evidence pack", body, data: { items } });
  }
};

export function dropPackEvidence(ctx) {
  const items = [];
  const samples = ctx.list("Sample", (s) => s.point === "Final water"); // raw-water samples (Geo Watch) are not compliance results
  const bad = samples.filter((s) => !s.compliant);
  const pct = samples.length ? Math.round(((samples.length - bad.length) / samples.length) * 1000) / 10 : 0;
  items.push({ requirementId: "REQ-BD-QUAL", status: pct >= 97 ? "met" : "gap", detail: `${pct}% of ${samples.length} final-water results within SANS 241 limits.`, refs: bad.map((s) => s.id) });
  const noResponse = bad.filter((s) => !s.response);
  items.push({ requirementId: "REQ-BD-INC", status: noResponse.length ? "gap" : "met", detail: noResponse.length ? `${noResponse.length} non-compliance(s) without a documented response.` : "Every non-compliance has a response.", refs: noResponse.map((s) => s.id) });
  const analysers = ctx.list("Sensor", isAnalyser);
  const certs = ctx.list("Document", (d) => d.kind === "certificate");
  const missing = analysers.filter((s) => !certs.some((c) => c.sensorId === s.id && c.validTo >= ctx.today));
  items.push({ requirementId: "REQ-BD-CAL", status: missing.length ? "gap" : "met", detail: missing.length ? `No current calibration certificate for: ${missing.map((s) => s.name).join(", ")}.` : "All analysers calibrated.", refs: missing.map((s) => s.id) });
  const shifts = ctx.list("Shift");
  const comps = ctx.list("Competency", (c) => c.competency === "reg3630:process-controller" && c.validTo >= ctx.today && ctx.fn("competenceCounts", c, ctx.today));
  const uncovered = shifts.filter((sh) => {
    const crew = ctx.list("Person", (p) => p.shift === sh.crew);
    return Math.max(0, ...comps.filter((c) => crew.some((p) => p.id === c.personId)).map((c) => c.regClass)) < sh.minClass;
  });
  items.push({ requirementId: "REQ-BD-PROC", status: uncovered.length ? "gap" : "met", detail: uncovered.length ? `Shifts below minimum class: ${uncovered.map((s) => s.id).join(", ")}.` : `All ${shifts.length} shifts covered at the minimum class.`, refs: uncovered.map((s) => s.id) });
  const pms = ctx.list("WorkOrder", (w) => w.kind === "PM");
  const done = pms.filter((w) => w.state === "closed");
  items.push({ requirementId: "REQ-BD-AM", status: pms.length && done.length / pms.length >= 0.9 ? "met" : "gap", detail: `${done.length} of ${pms.length} planned maintenance orders closed.`, refs: [] });
  return items;
}

export const WATER_AGENTS = SPECS.map((spec) => ({ spec, logic: LOGIC[spec.name] }));
