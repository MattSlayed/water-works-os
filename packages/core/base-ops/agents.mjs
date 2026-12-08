// The base layer's agent (platform design §6.3a): Permit Guard checks people in hazardous zones, expired permits and the
// safety pack before an isolation step. The job's safety pack comes from the host (HOOKS.safetyPack); without it, no check.
import { HAZARD_COMPETENCE, HOOKS } from "../registry.mjs";

const v = (s) => ({ version: "1.0.0", owner: "P-002", ...s }); // P-002, a reliability engineer, owns the default agents (agents design §4.1)
const SPECS = [
  v({ name: "Permit Guard", scopeKeys: [], whenToUse: "Use it to check who is in a hazardous zone without the competence or permit for it.", purpose: "Check people in hazardous zones against competence and permits", trigger: { kind: "event", on: "Presence or permit change" }, tools: ["raise_alert", "notify"], autonomy: { raise_alert: "act", notify: "act" } }),
];

const LOGIC = {
  "Permit Guard"(ctx) {
    const comps = ctx.list("Competency");
    // a presence that starts after plant now is not yet anyone in the zone (fix wave 1, T4)
    for (const pr of ctx.list("Presence", (p) => !p.since || Date.parse(p.since) <= Date.parse(ctx.now))) {
      const zone = ctx.get(pr.zoneId);
      const needed = zone && HAZARD_COMPETENCE[zone.hazard];
      if (!needed) continue;
      const chk = ctx.fn("competenceCheck", { id: pr.personId }, comps, { type: needed, level: 1 }, ctx.today);
      if (chk.ok) continue;
      if (ctx.list("Alert", (a) => a.targetId === pr.id && a.state === "active").length) continue;
      ctx.think(`${pr.personId} in ${zone.id} (${zone.hazard}) without ${needed}: ${chk.reasons.join("; ")}.`);
      ctx.act("raise_alert", { targetId: pr.id, title: `${pr.personId} in ${zone.name} without ${needed}`, severity: "high", evidence: [pr.id] });
      const hosts = ctx.list("Person", (p) => p.role === "shift_supervisor" || p.role === "safety_officer").map((p) => p.id);
      ctx.act("notify", { to: hosts, message: `Escort or remove ${pr.personId} from ${zone.name}.`, aboutId: pr.id });
    }
    // an open permit past its expiry covers no work: flagged once, not again while its alert is active or acknowledged (fix wave 2, U0)
    for (const pt of ctx.list("Permit", (p) => p.state === "open" && ctx.fn("permitExpired", p, ctx.now))) {
      if (ctx.list("Alert", (a) => a.targetId === pt.id && ["active", "acknowledged"].includes(a.state)).length) continue;
      const title = `${pt.id} expired ${pt.expires.slice(0, 10)} and is still open: it covers no work until it is renewed or closed`;
      ctx.think(title);
      ctx.act("raise_alert", { targetId: pt.id, title, severity: "high", evidence: [pt.id] });
    }
    // a running job whose next step takes the isolation needs a complete safety pack (Phase C ruling 6); no person is named
    const sups = ctx.list("Person", (p) => p.role === "shift_supervisor").map((p) => p.id);
    for (const ex of ctx.list("Execution", (e) => e.state === "running")) {
      const wo = ctx.get(ex.workOrderId), asset = ctx.get(ex.assetId), pr = ctx.get(ex.procedureId);
      const todo = (ex.steps || []).find((s) => s.state === "todo"), st = todo && pr && pr.steps.find((s) => s.step === todo.step);
      if (!wo || !asset || ["closed", "cancelled"].includes(wo.state) || !st?.requires?.isolation) continue;
      const pack = HOOKS.safetyPack?.(ctx, asset, { workOrderId: wo.id, today: ctx.today, now: ctx.now });
      if (!pack) continue;
      if (!pack.gaps.length || ctx.list("Alert", (a) => a.targetId === wo.id && a.state === "active" && /safety pack/.test(a.title)).length) continue;
      const title = `${pack.tag} ${wo.id}: safety pack incomplete before step ${st.step}: ${pack.gaps.join("; ")}`;
      ctx.think(title);
      ctx.act("raise_alert", { targetId: wo.id, title, severity: "high", evidence: [wo.id] });
      if (sups.length) ctx.act("notify", { to: sups, message: title, aboutId: wo.id });
    }
  },
};

export const BASE_AGENTS = SPECS.map((spec) => ({ spec, logic: LOGIC[spec.name] }));
