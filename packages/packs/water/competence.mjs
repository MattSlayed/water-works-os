// The competence the water works asks: by zone hazard (level 1) and by asset template (the job's trade).
// shortcut: chemical (Z03, Z09) and electrical (Z10) are not gated: the seed holds no competence for them beyond the
// electrician's trade; add one here when HR records it.
export const HAZARD_COMPETENCE_WATER = { chlorine: "gas-safety:chlorine" };
// shortcut: one trade per template; a job of another trade on the same asset needs a field on the work order.
export const TRADE_FOR = { centrifugal_pump: "millwright", blower: "millwright", clarifier_drive: "millwright", dosing_pump: "fitter" };
