// The Water pack's actions: requests for the process controller, the compliance pack and the raw-water sampling round.
import { ACTIONS, def } from "@novatek/core/registry.mjs";
import { create, setProps, nextId, actorId, oneJob, cancelJobs } from "@novatek/core/base-ops/write.mjs";
import { openExecution } from "../../../src/actions-legacy.mjs"; // Plan 2: workforce (openExecution)
import { currentProcedure } from "../../../src/functions.mjs"; // Plan 2: asset-health and workforce

// The lab analyst who takes raw-water samples: lab analysts work days, so the first on the roster.
const samplerOf = (ont) => ont.list("Person", (x) => x.role === "lab_analyst").sort((a, b) => a.id.localeCompare(b.id))[0];

export const WATER_ACTIONS = {
  // A recorded request for the process controller. Nothing is written to a control system (BR-06).
  request_setpoint_change: { ...def("act", "propose", ["targetId", "setpoint", "value"], (ont, p, ctx) => {
    const r = create(ont, { id: nextId("SPR"), type: "SetpointRequest", targetId: p.targetId, setpoint: p.setpoint, value: p.value, unit: p.unit || null, state: "requested", at: ctx.now() });
    return { objects: [r.id], revert: () => setProps(ont, r.id, { state: "withdrawn" }) };
  }), effect: "Records a request for the process controller to change the setpoint; nothing is written to the control system.", approverRole: "process controller", answeredBy: ["shift supervisor", "works manager"], approverText: "a process controller, a shift supervisor or the works manager", asks: ["targetId", "setpoint", "value", "unit"] },
  submit_compliance_pack: def("act", "human", ["framework"], (ont, p, ctx) => {
    const s = create(ont, { id: nextId("SUB"), type: "Submission", framework: p.framework, state: "submitted", at: ctx.now() });
    return { objects: [s.id] };
  }, "manager"),
  propose_dose_change: { ...def("act", "propose", ["chemicalId", "change"], (ont, p, ctx) => {
    const r = create(ont, { id: nextId("DCH"), type: "DoseChange", chemicalId: p.chemicalId, change: String(p.change), reason: p.reason ? String(p.reason) : null, detectionId: p.detectionId || null, state: "requested", at: ctx.now() }, [["FOR", p.chemicalId]]);
    return { objects: [r.id], revert: () => setProps(ont, r.id, { state: "withdrawn" }) };
  }), effect: "Records a dosing change for the process controller to make; nothing is written to the control system.", approverRole: "process controller", answeredBy: ["shift supervisor", "works manager"], approverText: "a process controller, a shift supervisor or the works manager", asks: ["chemicalId", "change"] },
  start_sampling_round: { ...def("act", "propose", ["detectionId"], (ont, p, ctx) => {
    const det = ont.get(p.detectionId), who = samplerOf(ont), point = ont.get("AST-SMP-RAW");
    if (det.status !== "suggested") throw new Error(`${det.id} is already ${det.status}; no sampling round needed`);
    const proc = currentProcedure(ont.list("Procedure"), point && point.template);
    if (!who || !proc) throw new Error("no lab analyst or no released sampling procedure");
    oneJob(ont, point); // a sampling point takes one round at a time, like any asset (review 2, M-1)
    const wo = create(ont, { id: nextId("WO-N"), type: "WorkOrder", assetId: point.id, title: `Raw-water grab sample for ${det.id}`, kind: "sampling", priority: "P2", state: "scheduled", requested: ctx.now(), assigneeId: who.id, source: det.id }, [["TARGETS", point.id], ["ASSIGNED_TO", who.id]]);
    const { ex, revert } = openExecution(ont, wo, who.id, proc, ctx.now());
    const st = proc.steps[0], area = ont.get(det.aoiId);
    const msg = ACTIONS.send_message.apply(ont, { channelId: `CHN-${who.id}`, text: `Sampling round ${wo.id}: satellite ${det.kind} suggested in the ${area ? area.name.toLowerCase() : det.aoiId} (${det.sceneId}, index not calibrated). Step 1/${proc.steps.length}: ${st.text}. Reply with the turbidity in NTU.` }, ctx);
    return { objects: [wo.id, ex.id, ...msg.objects], audience: [...new Set([...ex.audience, actorId(ctx)])], revert: () => { revert(); setProps(ont, wo.id, { state: "cancelled" }); cancelJobs(ont, wo.id); } };
  }, "supervisor"), effect: "Sends the lab analyst a raw-water sampling job by chat." }
};
