// The water works' own hard constraints, inherited by every agent after the core's four.
// A write is in disinfection when its chemical, target or asset sits in Z06.
export const inDisinfection = (ont, p) => [p.chemicalId, p.targetId, p.assetId].some((id) => id && (ont.get(id) || {}).zoneId === "Z06");

export const HARD_CONSTRAINTS_WATER = [
  { id: "chlorine-propose", text: "It only proposes chlorine dosing changes.", caps: ({ ont, action, params }) => ["request_setpoint_change", "propose_dose_change"].includes(action) && inDisinfection(ont, params) },
  { id: "reg3630-cover", text: "It keeps to the Reg. 3630 shift-cover rules." }
];
