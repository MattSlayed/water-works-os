// The competence the water works asks: by zone hazard (level 1) and by asset template (the job's trade).
// shortcut: chemical (Z03, Z09) and electrical (Z10) are not gated: the seed holds no competence for them beyond the
// electrician's trade; add one here when HR records it.
export const HAZARD_COMPETENCE_WATER = { chlorine: "gas-safety:chlorine" };
// shortcut: one trade per template; a job of another trade on the same asset needs a field on the work order.
export const TRADE_FOR = { centrifugal_pump: "millwright", blower: "millwright", clarifier_drive: "millwright", dosing_pump: "fitter" };

// The competence a job asks of its assignee: the asset's trade, level 3 for a P1 (the Scheduler's rule, Phase G2); null
// for the lab's raw-water sampling round, which is no trade's. Project jobs are seeded, not started from a work order.
// The core's gate asks it through HOOKS.jobCompetence.
export const jobCompetence = (asset, wo) => (asset?.template === "raw_sampling" ? null : { type: `trade:${TRADE_FOR[asset?.template] || "fitter"}`, level: wo.priority === "P1" ? 3 : 2 });
