// The Riverbend document register held in the Odoo emulator: SOPs, OEM manual chapters, JSAs, MSDS, valve SOPs and the
// process flows (plan phase A1). Synthetic text; every number is invented but internally consistent with the bands.
export const PPE = "Safety boots, hard hat, safety glasses, cut-resistant gloves. Hearing protection near running plant; face shield when breaking seal-flush or chemical lines.";

// SOP rev D for the HSC 350-500 overhaul. [text, hazard, ppe, {permit, isolation, reading}, minutes, hold]
export const HSC_STEPS_D = [
  ["Prepare the job pack: read the job history and the as-found trend, confirm the spares are reserved (2 wear rings, 2 shaft sleeves, 2 mechanical seals, 1 casing gasket, 1 O-ring kit), the lifting beam certificate is in date and the JSA is signed.", null, null, { permit: false, isolation: false }, 20, "Hold point H1: job pack complete (supervisor)"],
  ["With the pump running on duty, record DE and NDE vibration, DE bearing temperature, discharge pressure and motor current.", "Rotating parts, noise", "Hearing protection", { permit: false, isolation: false, reading: ["de-vibration", "mm/s"] }, 15, null],
  ["Start the standby pump, then request the permit to work and apply every isolation on the equipment's isolation list: MCC feeder locked and tagged, SCADA auto-start inhibit, suction and discharge valves closed and locked, non-return valve holding, seal-flush supply closed, casing drained and vented to zero pressure. Do the zero-energy test (try start, local and SCADA).", "LOTO, stored pressure, electrical", null, { permit: true, isolation: true }, 30, "Hold point H2: permit issuer verifies the isolation"],
  ["Remove the coupling guard. Check soft foot at each motor foot (limit 0.05 mm) and record the as-found alignment.", "Pinch points", null, { permit: true, isolation: true }, 25, null],
  ["Disconnect the seal-flush pipework and instrument tubing. Remove the casing split-joint nuts and break the joint with the jacking screws, never with wedges.", "Residual water in the flush line", "Face shield", { permit: true, isolation: true }, 25, null],
  ["Lift the upper casing (410 kg) with the lifting beam rigged over the motor end first (beam SWL 2 t, certificate in date). Land it on timber bearers. Nobody under the load.", "Heavy lift", "Hard hat, gloves; rigger competent", { permit: true, isolation: true }, 45, null],
  ["Lift the rotating assembly (185 kg) out onto the V-block stand.", "Heavy lift", "Rigger competent", { permit: true, isolation: true }, 20, null],
  ["Measure the DE bearing housing bore (band 110.000-110.035 mm).", null, null, { permit: true, isolation: true, reading: ["de-bore-diameter", "mm"] }, 15, null],
  ["Measure each shaft sleeve OD at three points, 120 degrees apart (band 64.970-65.000 mm). A sleeve can be oval rather than undersize: replace both sleeves if any point is out of band.", null, null, { permit: true, isolation: true, reading: ["sleeve-od", "mm"] }, 20, null],
  ["Inspect both mechanical seals' faces. Rod out the seal-flush orifice and prove flow at the drain before refitting. Replace both seals.", "Residual water in the flush line", "Face shield", { permit: true, isolation: true }, 30, null],
  ["Measure the diametral clearance of both wear rings (band 0.40-0.60 mm; replace at 0.60). Replace both rings together. Out of band with no spare: stop and get an engineer's deviation.", null, null, { permit: true, isolation: true, reading: ["diametral-clearance", "mm"] }, 20, "Hold point H3: out-of-band reading needs an engineer's deviation"],
  ["Reassemble: new casing gasket (0.8 mm aramid, cut to the casing profile), anti-seize on the split-joint studs. Lower the upper casing onto the dowels. Torque the M24 grade 8.8 split-joint nuts to 560 N·m in three passes (50 %, 80 %, 100 %), crossing from the middle out.", "Heavy lift, pinch points", null, { permit: true, isolation: true }, 45, null],
  ["Align to 0.05 mm offset and 0.05 mm per 100 mm angularity; coupling gap 4.0 ± 0.5 mm. Refit the coupling guard.", null, null, { permit: true, isolation: true }, 30, null],
  ["Remove the isolations in reverse order under the permit, with the seal flush on before the start. Run for 2 h: DE vibration at most 2.8 mm/s, DE bearing at most 80 °C, no seal leak.", "Rotating parts, stored energy restored", "Hearing protection", { permit: true, isolation: false, reading: ["de-vibration", "mm/s"] }, 30, "Hold point H4: run test accepted (supervisor)"],
  ["Close out: record the as-found and as-left readings, parts used and notes on the work order. Technician and supervisor sign off; the engineer signs any deviation; the permit is closed.", null, null, { permit: false, isolation: false }, 15, "Sign-off"]
];

// SOP rev C as WaterOS holds it (packages/packs/water/generate.mjs T.centrifugal_pump.steps): superseded by rev D
export const HSC_STEPS_C = [
  "Confirm the permit to work and the isolation are in place", "Record DE and NDE vibration and bearing temperature with the machine running",
  "Check for soft foot at each motor foot with a feeler gauge (limit 0.05 mm)", "Remove the coupling guard and inspect the coupling elements",
  "Check shaft alignment with the laser tool (limit 0.05 mm offset)", "Withdraw the back pull-out unit", "Measure the DE bearing housing bore against the band",
  "Inspect the shaft sleeve for scoring and measure the OD", "Inspect the mechanical seal faces", "Measure impeller to wear-ring clearance", "Reassemble, realign, run and record vibration"
];

export const sopBody = (title, rev, steps) => [
  `${title}`, `Revision ${rev}. Applies to every Hydrava HSC 350-500 horizontal split-case (double-suction) pump at Riverbend: RWP-A/B/C, BWP-A/B, HLP-A to E, SLP-A.`,
  `PPE (all steps): ${PPE}`,
  "Spares per pump (corrected BOM): 2 wear rings STK-4112, 2 shaft sleeves STK-4108, 2 mechanical seals STK-4109, 1 casing gasket STK-4114, 1 O-ring kit STK-4116.",
  "Special tools: outside micrometers 50-75 mm, bore gauge 100-125 mm, feeler gauges, dial indicator, laser alignment tool, torque wrench 200-800 N·m, lifting beam SWL 2 t with certificate, jacking screws.",
  "Isolation: use the equipment's isolation list (document ISOLATION <tag>); the seal-flush supply and the SCADA auto-start inhibit are on every list.",
  ...steps.map(([text, hazard, ppe, req, minutes, hold], i) => `Step ${i + 1}. ${text}${hazard ? ` Hazard: ${hazard}.` : ""}${ppe ? ` PPE: ${ppe}.` : ""}${req.permit ? " Permit required." : ""}${req.isolation ? " Isolation in place." : ""} About ${minutes} min.${hold ? ` ${hold}.` : ""}`),
  "Sign-off: technician (work done as written), supervisor (hold points H1, H2, H4), reliability engineer (any deviation at H3)."
].join("\n");

export const OEM = [
  ["Hydrava HSC 350-500 manual, chapter 3: masses and lifting", "centrifugal_pump", [
    "Masses: upper casing 410 kg; rotating assembly (shaft, impeller, sleeves, bearings) 185 kg; motor 315 kW 1,650 kg; complete pump on baseplate 2,900 kg.",
    "Lift the upper casing with a spreader beam on the two cast lifting lugs only. Never lift the casing by the nozzles.",
    "Break the split joint with the four jacking screws; wedges damage the joint face. Rig the beam over the drive end first so the casing clears the coupling guard and the hand rail."]],
  ["Hydrava HSC 350-500 manual, chapter 5: dismantling a split-case pump", "centrifugal_pump", [
    "The HSC is a horizontal split-case, double-suction pump: the rotating element is removed by lifting the upper casing, not by withdrawing a back pull-out unit.",
    "Order: isolate and drain, remove coupling guard, disconnect seal-flush and instrument lines, remove split-joint nuts, jack and lift the upper casing, lift the rotating element out.",
    "Each pump carries two wear rings (one per impeller eye), two shaft sleeves and two mechanical seals (drive end and non-drive end)."]],
  ["Hydrava HSC 350-500 manual, chapter 6: clearances and fits", "centrifugal_pump", [
    "Wear ring diametral clearance: new 0.40-0.45 mm; replace at 0.60 mm. Replace both rings together.",
    "Shaft sleeve OD: 65.000/64.970 mm; measure at three points 120 degrees apart; ovality over 0.02 mm means replace.",
    "DE bearing housing bore: 110.000/110.035 mm. Bearings: DE 6312 C3, NDE 6310 C3, shaft fit k5.",
    "Wear ring in casing: interference 0.05-0.10 mm. Sleeve on shaft: H7/g6 with O-ring seal; sleeve nut Loctite medium strength."]],
  ["Hydrava HSC 350-500 manual, chapter 7: torque table", "centrifugal_pump", [
    "Casing split-joint nuts M24 grade 8.8, lubricated with anti-seize: 560 N·m, three passes (50/80/100 %), crossing from the middle out.",
    "Bearing cover bolts M12: 70 N·m. Seal gland nuts M12: 45 N·m (even, in two passes). Motor and pump foot bolts M30: 980 N·m.",
    "Casing gasket: 0.8 mm aramid, cut to the casing profile; never reuse."]],
  ["Hydrava HSC 350-500 manual, chapter 9: spare parts per pump", "centrifugal_pump", [
    "Wear ring x2 (STK-4112), shaft sleeve x2 (STK-4108), mechanical seal x2 (STK-4109), casing gasket x1 (STK-4114), O-ring kit x1 (STK-4116), bearing 6312 C3 x1 (STK-4105), bearing 6310 C3 x1 (STK-4106), coupling element set x1 (STK-4102).",
    "Insurance spares per site: impeller (STK-4111), shaft (STK-4107), bearing housing (STK-4104).",
    "Lead times from Hydrava: 28-35 days for rings, sleeves and seals; 12 weeks for an impeller."]],
  ["Aerowerk RL 125 manual: belts, bearings and relief valve", "blower", [
    "V-belt deflection 8-12 mm at 5 kg mid-span; replace the set when over 12 mm after re-tensioning twice.",
    "Bearing set replacement every 25,000 h; belt guard bolts M10: 40 N·m.", "Pressure relief valve set at 75 kPa; test annually."]],
  ["Dosatec DM 400 manual: diaphragm and check valves", "dosing_pump", [
    "Diaphragm service life 8,000 h. Check valve balls and seats: inspect quarterly; one kit covers the suction and discharge valves.",
    "The stroke-to-delivery table is for 50 Hz drives; at other frequencies check delivery by draw-down.", "Dosing head bolts M8: 12 N·m in a cross pattern."]],
  ["Sedimax CD 30 manual: gearbox and slewing ring", "clarifier_drive", [
    "Worm gearbox oil ISO VG 460, 2 x 20 L; change every 4,000 h or when milky. Fit a desiccant breather.",
    "Slewing ring wear limit: 1.5 mm tilt at the bridge end. Torque limiter shear pins: replace both after a trip."]],
  ["Valvetek filter valves and Actumax EA-60 actuators", "valve_butterfly", [
    "Stroke time open-to-close: butterfly 30-60 s, control 15-35 s, gate 45-90 s. Set the limit-switch cams with the valve on its stops; mark the cam with paint.",
    "Butterfly seat EPDM DN300: replace every 3 years or when passing. Gate valve gland packing DN150: re-pack every 3 years.",
    "Actuator motor thermal trip resets automatically after 15 min; repeated trips mean a binding valve or a failing motor."]]
];

export const JSA = {
  centrifugal_pump: ["Isolation of a pump on duty/standby (stored pressure, auto-start)", "Lifting the upper casing and the rotating element", "Breaking seal-flush lines under residual pressure", "Manual handling of components over 20 kg", "Noise near running pumps"],
  blower: ["Auto-start of the standby blower", "Belt drive pinch points", "Hot casing surfaces", "Noise over 90 dB(A)"],
  dosing_pump: ["Chemical splash (coagulant, hypochlorite)", "Residual pressure in dosing lines", "Chlorine gas exposure in Z06 (gas-safety competence required)"],
  clarifier_drive: ["Working on the bridge over open water", "Confined space in the centre column", "Gearbox oil handling"],
  valve: ["Filter must be drained and out of service", "Actuator electrical supply", "Falling into an open filter bay", "Heavy valve components"]
};

export const MSDS = [
  ["Anti-seize compound, copper (MSDS)", "Copper/graphite in grease. Skin irritant on prolonged contact; wear nitrile gloves. Not for stainless-on-stainless in potable wetted parts. Spill: wipe up, dispose as oily waste."],
  ["Thread-locker, medium strength (MSDS)", "Anaerobic methacrylate. Skin sensitiser; avoid skin contact, wear gloves and glasses. Ventilate. Cures in 24 h."],
  ["Solvent degreaser (MSDS)", "Hydrocarbon solvent, flammable (flash point 40 °C). No hot work within 10 m. Use in ventilated areas; vapour causes drowsiness. Chemical-resistant gloves."],
  ["Gasket compound, non-hardening (MSDS)", "Solvent-based sealing paste. Flammable vapour while curing; ventilate. Avoid eye contact."]
];

export const VALVE_SOPS = [
  ["SOP: filter valve stroke test", "Annual. With the filter out of service on SCADA: stroke the valve open and closed from SCADA and locally; time each stroke (butterfly 30-60 s, control 15-35 s, gate 45-90 s); check the limit-switch feedback matches the position; check seat leakage by the downstream drain (pass/fail). Record stroke-time and seat-leakage. Hazards: falling into an open bay; actuator supply live."],
  ["SOP: filter valve reseal", "Every 3 years or when passing. Permit and isolation: filter drained, actuator supply isolated and locked, SCADA filter out of service. Remove the actuator (28 kg, lift with the gantry), replace the seat (butterfly), trim and seals (control) or gland packing (gate). Refit, reset the limit-switch cams, stroke test and leak test. Hold point: stroke time in band before the filter returns to service."]
];

export const PROCESS = [
  ["Process: work request to close-out", "1 Request: anyone raises a request on the equipment (operator, technician, Asset Watch). 2 Approve: the planner approves or rejects within one working day (P1 within 1 h). 3 Plan: the planner sets the date, the crew, the spares (reserved in stores) and the documents. 4 Permit: the receiver requests the permit; the shift supervisor issues it after verifying the isolation. 5 Execute: work to the SOP, record as-found and as-left at the hold points. 6 Close: parts used, hours, failure code and root cause, notes; the permit is closed. 7 Debrief: what would you tell the next person? Notes go to the reliability engineer for the knowledge base."],
  ["Process: permit to work", "The receiver requests the permit at the job location. The issuer (shift supervisor or safety officer, permit issuer competence) must be on site: they walk the isolation list with the receiver, apply locks and tags, do the zero-energy test and sign. Isolations are removed only by the issuer at close-out. Every equipment has an isolation list (document ISOLATION <tag>); add anything missing before the permit is issued."],
  ["Process: goods issue and reservation", "Planned jobs reserve their spares when planned; stores picks them to the job shelf. Parts are issued against the work order at job start. Unplanned shortages: the planner raises an emergency purchase order and the job waits. Reorder points (min/max) per stock item; cycle counts quarterly per bin."]
];
