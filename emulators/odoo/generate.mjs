// The Riverbend Odoo emulator's dataset (plan phase A1): 18 months of CMMS/ERP history, 2025-04-15 to 2026-10-14.
// generateOdoo(seed) -> { db, models } is deterministic per seed, on its own mulberry32 stream. It is a superset of the
// WaterOS seed (rulings 1, 7): the frozen tables below are copied from createSystem({ seed: 7 }) and cross-checked by
// test/odoo-generate.test.mjs. Every name and number is invented.
import { HSC_STEPS_D, HSC_STEPS_C, sopBody, OEM, JSA, MSDS, VALVE_SOPS, PROCESS, PPE } from "./docs.mjs";

export const START = "2025-04-15", END = "2026-10-14";
export const PLANTED = ["sleeve_stockout_midstrip", "wrong_wear_ring_qty", "loto_near_miss_flush", "repeat_seal_blocked_flush", "millwright_retires",
  "permit_waits", "lifting_near_miss", "over_band_ring_left", "valve_actuator_no_spare", "competency_lapse_late"];
const DAY = 864e5, HOUR = 36e5;
const T0 = Date.parse(`${START}T00:00:00Z`), T1 = Date.parse(`${END}T23:59:59Z`);
const at = (s) => Date.parse(s.length === 10 ? `${s}T00:00:00Z` : `${s.replace(" ", "T")}Z`);
const dt = (t) => new Date(t).toISOString().slice(0, 19).replace("T", " ");
const ymd = (t) => new Date(t).toISOString().slice(0, 10);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- frozen WaterOS tables (createSystem({ seed: 7 })) ----
// id|name|role|clearance|shift|supervisor
const PEOPLE = `P-001|Precious Sithole|works_manager|manager|DAY|
P-002|Megan Ismail|reliability_engineer|engineer|DAY|
P-003|Gift Venter|reliability_engineer|engineer|DAY|
P-004|Refilwe Ndlovu|planner|supervisor|DAY|
P-005|Dineo Khumalo|lab_analyst|operator|DAY|
P-006|Tshepo Pretorius|lab_analyst|operator|DAY|
P-007|Zanele Naidoo|lab_analyst|operator|DAY|
P-008|Werner Jacobs|shift_supervisor|supervisor|A|
P-009|Dineo Molefe|shift_supervisor|supervisor|B|
P-010|Gift Naidoo|shift_supervisor|supervisor|C|
P-011|Yusuf Zulu|shift_supervisor|supervisor|D|
P-012|Ayanda Pillay|process_controller|operator|A|
P-013|Andile Botha|process_controller|operator|B|
P-014|Musa Zulu|process_controller|operator|C|
P-015|Refilwe Mahlangu|process_controller|operator|D|
P-016|Lerato Molefe|process_controller|operator|A|
P-017|Hendrik Ndlovu|process_controller|operator|B|
P-018|Palesa Pretorius|process_controller|operator|C|
P-019|Zanele Coetzee|process_controller|operator|D|
P-020|Sipho Ismail|process_controller|operator|A|
P-021|Ayanda Naidoo|process_controller|operator|B|
P-022|Werner Naidoo|process_controller|operator|C|
P-023|Megan Coetzee|process_controller|operator|D|
P-024|Musa Mthembu|process_controller|operator|A|
P-025|Aisha Smit|process_controller|operator|B|
P-026|Pieter Dlamini|process_controller|operator|C|
P-027|Gift Ismail|process_controller|operator|D|
P-028|Nomsa Dlamini|millwright|technician|DAY|P-009
P-029|Werner Pretorius|millwright|technician|DAY|P-009
P-030|Zanele Zulu|millwright|technician|DAY|P-009
P-031|Hendrik van Wyk|millwright|technician|DAY|P-009
P-032|Musa Pretorius|fitter|technician|DAY|P-008
P-033|Zanele Botha|fitter|technician|DAY|P-008
P-034|Refilwe Botha|fitter|technician|DAY|P-008
P-035|Musa Smit|electrician|technician|DAY|P-008
P-036|Dineo Sithole|electrician|technician|DAY|P-008
P-037|Yusuf Jacobs|electrician|technician|DAY|P-008
P-038|Precious Zulu|instrument_technician|technician|DAY|P-008
P-039|Yusuf Mahlangu|instrument_technician|technician|DAY|P-008
P-040|Lwazi Jacobs|safety_officer|supervisor|DAY|
P-041|Dineo Ismail|contractor|technician|DAY|
P-042|Gift Venter|contractor|technician|DAY|
P-043|Lerato Khumalo|accounts_clerk|operator|DAY|P-044
P-044|Thandi Mokoena|finance_officer|supervisor|DAY|P-001
P-045|Ayanda Mthembu|it_admin|operator|DAY|P-001`;
const JOHAN = "P-046"; // the retired senior millwright: an emulator-only person (ruling 13)

// id|tag|template|zone|criticality|installed|state|kks|name
const ASSETS = `AST-30819|RWP-A|centrifugal_pump|Z01|A|2010-08-16|running|10PAC10AP001|Raw-water pump A
AST-98455|RWP-B|centrifugal_pump|Z01|A|2013-08-11|running|10PAC10AP002|Raw-water pump B
AST-42245|RWP-C|centrifugal_pump|Z01|A|2014-04-10|isolated|10PAC10AP003|Raw-water pump C
AST-74253|DP-1|dosing_pump|Z03|B|2014-01-16|running|13QCA10AP001|Coagulant dosing pump 1
AST-88656|DP-2|dosing_pump|Z03|B|2018-08-18|running|13QCA10AP002|Coagulant dosing pump 2
AST-87620|CL-1|clarifier_drive|Z04|B|2016-06-16|running|14HTE10AM001|Clarifier 1 drive
AST-74141|CL-2|clarifier_drive|Z04|B|2010-05-15|running|14HTE20AM001|Clarifier 2 drive
AST-88108|CL-3|clarifier_drive|Z04|B|2011-08-14|running|14HTE30AM001|Clarifier 3 drive
AST-76091|CL-4|clarifier_drive|Z04|B|2023-05-16|out of service|14HTE40AM001|Clarifier 4 drive
AST-68842|BWP-A|centrifugal_pump|Z05|B|2016-05-11|running|15PAC10AP001|Backwash pump A
AST-55776|BWP-B|centrifugal_pump|Z05|B|2015-07-16|running|15PAC10AP002|Backwash pump B
AST-94421|BLW-A|blower|Z05|B|2013-03-14|running|15QAA10AN001|Air-scour blower A
AST-99021|BLW-B|blower|Z05|B|2021-04-13|running|15QAA10AN002|Air-scour blower B
AST-50676|CHL-A|dosing_pump|Z06|A|2011-06-16|running|16QCB10AP001|Chlorinator A
AST-98512|CHL-B|dosing_pump|Z06|A|2013-05-13|running|16QCB10AP002|Chlorinator B
AST-80576|HLP-A|centrifugal_pump|Z07|A|2016-05-14|running|20PAC10AP001|High-lift pump A
AST-85704|HLP-B|centrifugal_pump|Z07|A|2014-08-18|running|20PAC10AP002|High-lift pump B
AST-35766|HLP-C|centrifugal_pump|Z07|A|2011-04-17|running|20PAC10AP003|High-lift pump C
AST-92504|HLP-D|centrifugal_pump|Z07|A|2013-07-15|standby|20PAC10AP004|High-lift pump D
AST-50170|HLP-E|centrifugal_pump|Z07|A|2011-05-18|running|20PAC10AP005|High-lift pump E
AST-44323|SLP-A|centrifugal_pump|Z08|B|2022-01-10|running|17PAC10AP001|Sludge pump A
AST-94429|GEN-1|generator|Z10|B|2013-02-12|running|30XKA10|Standby generator
AST-SMP-RAW|SMP-RAW|sample_point|Z01|C||in service||Raw-water sample point (intake jetty)
AST-FLT-F01|F01|filter|Z05|B|2008-04-01|running|15HFA01|Filter F01
AST-FLT-F02|F02|filter|Z05|B|2008-04-01|running|15HFA02|Filter F02
AST-FLT-F03|F03|filter|Z05|B|2008-04-01|running|15HFA03|Filter F03
AST-FLT-F04|F04|filter|Z05|B|2008-04-01|running|15HFA04|Filter F04
AST-FLT-F05|F05|filter|Z05|B|2008-04-01|running|15HFA05|Filter F05
AST-FLT-F06|F06|filter|Z05|B|2008-04-01|running|15HFA06|Filter F06
AST-FLT-F07|F07|filter|Z05|B|2008-04-01|running|15HFA07|Filter F07
AST-FLT-F08|F08|filter|Z05|B|2008-04-01|running|15HFA08|Filter F08
AST-RES-1|RES-1|reservoir|Z07|A||in service||Clear-water reservoir 1
AST-RES-2|RES-2|reservoir|Z07|A||in service||Clear-water reservoir 2`;

// id|kind|tag|state|priority|assignee|planned|closed|hours|title
const WORK_ORDERS = `WO-26001|CM|CL-3|closed|P4|P-039|2026-08-10|2026-08-16|9|Corrective: Clarifier 3 drive
WO-26002|PM|CL-3|closed|P3|P-037|2026-08-10|2026-08-10|7|Planned inspection: Clarifier 3 drive
WO-26003|PM|BLW-B|closed|P3|P-038|2026-05-10|2026-05-12|2|Planned inspection: Air-scour blower B
WO-26004|PM|BLW-B|closed|P2|P-032|2026-01-10|2026-01-11|8|Planned inspection: Air-scour blower B
WO-26005|CM|HLP-B|closed|P4|P-034|2026-07-10|2026-07-18|11|Corrective: High-lift pump B
WO-26006|CM|BLW-A|closed|P3|P-038|2026-09-10|2026-09-17|6|Corrective: Air-scour blower A
WO-26007|PM|CL-4|closed|P4|P-036|2026-05-10|2026-05-13|9|Planned inspection: Clarifier 4 drive
WO-26008|CM|HLP-B|closed|P3|P-037|2026-07-10|2026-07-10|9|Corrective: High-lift pump B
WO-26009|PM|SLP-A|closed|P4|P-037|2026-04-10|2026-04-14|6|Planned inspection: Sludge pump A
WO-26010|CM|SLP-A|closed|P3|P-030|2026-02-10|2026-02-15|6|Corrective: Sludge pump A
WO-26011|PM|BLW-A|closed|P3|P-038|2026-07-10|2026-07-10|3|Planned inspection: Air-scour blower A
WO-26012|PM|HLP-D|closed|P2|P-035|2026-08-10|2026-08-13|10|Planned inspection: High-lift pump D
WO-26013|PM|DP-2|closed|P3|P-029|2026-05-10|2026-05-18|2|Planned inspection: Coagulant dosing pump 2
WO-26014|PM|CHL-A|closed|P4|P-039|2026-02-10|2026-02-16|2|Planned inspection: Chlorinator A
WO-26015|PM|DP-2|closed|P2|P-033|2026-03-10|2026-03-11|3|Planned inspection: Coagulant dosing pump 2
WO-26016|CM|BWP-B|closed|P3|P-035|2026-09-10|2026-09-14|5|Corrective: Backwash pump B
WO-26017|PM|RWP-B|closed|P3|P-038|2026-06-10|2026-06-10|4|Planned inspection: Raw-water pump B
WO-26018|PM|RWP-B|closed|P4|P-028|2026-07-10|2026-07-16|11|Planned inspection: Raw-water pump B
WO-26019|CM|BWP-A|closed|P3|P-028|2026-08-10|2026-08-12|10|Corrective: Backwash pump A
WO-26020|PM|DP-1|closed|P4|P-032|2026-08-10|2026-08-14|9|Planned inspection: Coagulant dosing pump 1
WO-26021|CM|HLP-A|closed|P2|P-039|2026-03-10|2026-03-17|5|Corrective: High-lift pump A
WO-26022|CM|BWP-B|closed|P2|P-028|2026-08-10|2026-08-12|10|Corrective: Backwash pump B
WO-26023|CM|HLP-D|closed|P3|P-031|2026-08-10|2026-08-13|2|Corrective: High-lift pump D
WO-26024|PM|BWP-B|closed|P3|P-034|2026-02-10|2026-02-12|8|Planned inspection: Backwash pump B
WO-26025|CM|SLP-A|closed|P4|P-038|2026-01-10|2026-01-16|10|Corrective: Sludge pump A
WO-26026|CM|BWP-A|closed|P4|P-032|2026-09-10|2026-09-11|6|Corrective: Backwash pump A
WO-26027|PM|RWP-B|closed|P2|P-030|2026-08-10|2026-08-13|4|Planned inspection: Raw-water pump B
WO-26028|CM|SLP-A|closed|P4|P-031|2026-04-10|2026-04-12|7|Corrective: Sludge pump A
WO-26029|CM|BLW-A|closed|P2|P-038|2026-08-10|2026-08-18|9|Corrective: Air-scour blower A
WO-26030|PM|RWP-A|closed|P3|P-028|2026-02-10|2026-02-11|10|Planned inspection: Raw-water pump A
WO-26031|PM|RWP-C|closed|P4|P-033|2026-06-10|2026-06-17|11|Planned inspection: Raw-water pump C
WO-26032|PM|CL-3|closed|P3|P-039|2026-01-10|2026-01-17|6|Planned inspection: Clarifier 3 drive
WO-26033|CM|BLW-A|closed|P3|P-028|2026-07-10|2026-07-16|3|Corrective: Air-scour blower A
WO-26034|PM|DP-1|closed|P2|P-031|2026-06-10|2026-06-18|7|Planned inspection: Coagulant dosing pump 1
WO-26035|CM|HLP-C|closed|P3|P-038|2026-07-10|2026-07-14|9|Corrective: High-lift pump C
WO-26036|PM|CL-4|closed|P2|P-029|2026-08-10|2026-08-11|4|Planned inspection: Clarifier 4 drive
WO-26037|PM|HLP-C|closed|P3|P-034|2026-05-10|2026-05-11|2|Planned inspection: High-lift pump C
WO-26038|CM|RWP-A|closed|P2|P-035|2026-03-10|2026-03-15|4|Corrective: Raw-water pump A
WO-26039|PM|BWP-B|closed|P4|P-031|2026-02-10|2026-02-16|6|Planned inspection: Backwash pump B
WO-26040|CM|CHL-B|closed|P2|P-037|2026-08-10|2026-08-15|8|Corrective: Chlorinator B
WO-26041|CM|HLP-A|closed|P2|P-028|2025-08-04|2025-08-06|9|High DE vibration on HLP-A
WO-26042|CM|HLP-B|closed|P2|P-030|2026-03-02|2026-03-03|6|HLP-B: replaced mechanical seal
WO-26043|PM|HLP-B|open|P3|P-028|2026-10-20||2|HLP-B: 6-monthly inspection and overhaul
WO-26044|CM|DP-2|in_progress|P2|P-032|2026-10-14||3|DP-2 losing prime intermittently`;
// EXE-H01..H06 as-found readings: [bore, sleeve OD, ring clearance]
const EXE = { "WO-26018": [110.01, 64.982, 0.487], "WO-26019": [110.026, 64.977, 0.531], "WO-26022": [110.02, 64.993, 0.474],
  "WO-26005": [110.018, 64.979, 0.484], "WO-26008": [110.026, 64.979, 0.508], "WO-26009": [110.02, 64.981, 0.506] };
const VALVE_ROLES = [["inlet", "butterfly"], ["outlet", "control"], ["drain", "gate"], ["backwash", "butterfly"], ["air", "butterfly"], ["waste", "gate"]];

// ---- reference data ----
const ROLE = { // role -> [job title, department]
  works_manager: ["Works Manager", "Management"], reliability_engineer: ["Reliability Engineer", "Engineering"], planner: ["Maintenance Planner", "Maintenance Planning"],
  lab_analyst: ["Laboratory Analyst", "Laboratory"], shift_supervisor: ["Shift Supervisor", "Operations"], process_controller: ["Process Controller", "Operations"],
  millwright: ["Millwright", "Mechanical Maintenance"], senior_millwright: ["Senior Millwright", "Mechanical Maintenance"], fitter: ["Fitter", "Mechanical Maintenance"],
  electrician: ["Electrician", "Electrical and Instrumentation"], instrument_technician: ["Instrument Technician", "Electrical and Instrumentation"],
  safety_officer: ["Safety Officer", "SHEQ"], contractor: ["Contract Fitter", "Contractors"], accounts_clerk: ["Accounts Clerk", "Finance"],
  finance_officer: ["Finance Officer", "Finance"], it_admin: ["IT Administrator", "IT"]
};
const TRADE = { millwright: "millwright", senior_millwright: "millwright", fitter: "fitter", contractor: "fitter", electrician: "electrician", instrument_technician: "instrumentation" };
const DEPT_HEAD = { Management: "P-001", Engineering: "P-002", "Maintenance Planning": "P-004", Laboratory: "P-005", Operations: "P-008", "Mechanical Maintenance": "P-009",
  "Electrical and Instrumentation": "P-008", SHEQ: "P-040", Contractors: "P-004", Finance: "P-044", IT: "P-045" };
// the WaterOS process controllers' registration class and expiry (CMP-009..040)
const REG3630 = { "P-012": 2, "P-013": 2, "P-014": 2, "P-015": 3, "P-016": 2, "P-017": 2, "P-018": 3, "P-019": 2, "P-020": [4, "2026-10-01"], "P-021": 2, "P-022": [4, "2026-10-01"],
  "P-023": [4, "2026-10-01"], "P-024": 4, "P-025": 4, "P-026": 3, "P-027": 2 };
const CONFINED = { "P-042": "2027-06-30", "P-028": "2027-06-30", "P-033": "2027-06-30", "P-034": "2027-06-30", "P-030": "2027-12-31", "P-031": "2026-10-24", "P-032": "2027-06-30" };
const SUPPLIERS = [["Vaal Pump & Valve (Pty) Ltd", "vaal"], ["Highveld Chemicals CC", "highveld"], ["Riverside Electrical Supplies", "riverside"], ["Gauteng Lab Consumables (Pty) Ltd", "gautenglab"],
  ["Bronkhorst Engineering Works", "bronkhorst"], ["Sedibeng Safety Gear", "sedibeng"], ["Magalies Fleet Services", "magalies"], ["Tswaing Industrial Hardware", "tswaing"],
  ["Hydrava (Pty) Ltd", "hydrava"], ["Aerowerk SA", "aerowerk"], ["Dosatec", "dosatec"], ["Sedimax", "sedimax"], ["Valvetek Actuation", "valvetek"], ["Genpro Power", "genpro"]];
// code|name|uom|price ZAR|lead days|seller|min|max|opening|bin|old WaterOS codes
const PRODUCTS = `STK-4102|Coupling element set (HSC 350-500)|Units|4850|10|vaal|1|3|2|A-01-1|STK-4102
STK-4104|Bearing housing DE (HSC 350-500)|Units|38500|56|hydrava|0|1|1|C-01-1|STK-4104
STK-4105|Bearing 6312 C3, drive end (HSC 350-500)|Units|2150|7|vaal|2|6|4|A-01-2|STK-4105
STK-4106|Bearing 6310 C3, non-drive end (HSC 350-500)|Units|1680|7|vaal|2|6|4|A-01-3|STK-4106
STK-4107|Shaft, 1.4021 (HSC 350-500)|Units|46200|70|hydrava|0|1|1|C-01-2|STK-4107
STK-4108|Shaft sleeve, hard-faced 1.4462 (HSC 350-500)|Units|6900|35|hydrava|2|6|4|A-03-2|STK-4108
STK-4109|Mechanical seal, SiC/carbon (HSC 350-500)|Units|18750|28|hydrava|3|8|6|A-02-1|STK-4109
STK-4111|Impeller, duplex 1.4517 (HSC 350-500)|Units|92400|84|hydrava|0|1|1|C-02-1|STK-4111
STK-4112|Wear ring, bronze CC491K (HSC 350-500)|Units|4350|35|hydrava|2|6|4|A-03-1|STK-4112
STK-4114|Casing gasket, aramid 0.8 mm (HSC 350-500)|Units|1250|14|hydrava|2|6|4|A-02-2|STK-4114
STK-4116|O-ring kit (HSC 350-500)|Units|980|14|hydrava|2|8|6|A-02-3|
STK-4202|V-belt set SPB x4 (RL 125)|Units|1850|5|tswaing|1|4|3|B-01-1|STK-4102
STK-4206|Bearing set (RL 125)|Units|6400|21|aerowerk|1|2|2|B-01-2|STK-4106
STK-4207|Inlet filter element (RL 125)|Units|1450|10|aerowerk|2|6|4|B-01-3|STK-4107
STK-4208|Pressure relief valve 75 kPa (RL 125)|Units|5200|28|aerowerk|0|1|1|B-02-1|STK-4108
STK-4304|Diaphragm, PTFE-faced EPDM (DM 400)|Units|3650|21|dosatec|2|6|4|B-03-1|STK-4104
STK-4306|Check valve ball and seat kit (DM 400)|Units|1150|10|dosatec|3|10|6|B-03-2|STK-4106,STK-4107
STK-4308|Pulsation damper bladder (DM 400)|Units|2400|21|dosatec|0|2|1|B-03-3|STK-4108
STK-4402|Worm gearbox oil ISO VG 460, 20 L|Units|2950|5|tswaing|2|6|4|D-01-1|
STK-4403|Torque limiter shear pin set (CD 30)|Units|380|10|sedimax|2|8|6|D-01-2|STK-4103
STK-4404|Slewing ring (CD 30)|Units|165000|120|sedimax|0|1|1|C-03-1|STK-4104
STK-4405|Desiccant breather|Units|650|7|tswaing|2|6|4|D-01-3|
STK-4501|Electric actuator EA-60 (filter valves)|Units|28600|21|riverside|0|0|0|E-01-1|
STK-4502|Butterfly valve seat, EPDM DN300|Units|3200|21|vaal|1|4|3|E-01-2|
STK-4503|Gate valve gland packing set DN150|Units|450|7|vaal|2|8|6|E-01-3|
STK-4504|Control valve trim and seal kit DN250|Units|7800|28|vaal|1|3|2|E-02-1|
STK-4505|Actuator limit switch kit|Units|1350|10|riverside|2|6|4|E-02-2|
STK-4506|Valve positioner (control valves)|Units|14200|28|riverside|0|1|1|E-02-3|
STK-4601|Anti-seize compound, copper, 500 g|Units|420|3|tswaing|2|6|4|F-01-1|
STK-4602|Thread-locker, medium strength, 50 ml|Units|260|3|tswaing|3|10|6|F-01-2|
STK-4603|Solvent degreaser, 5 L|Units|380|3|highveld|2|6|4|F-01-3|
STK-4604|Gasket compound, non-hardening, 100 g|Units|210|3|tswaing|2|6|4|F-02-1|
STK-4605|Bearing grease, lithium complex EP2, 18 kg|Units|1950|5|tswaing|1|3|2|F-02-2|
STK-4606|Starter battery 12 V 200 Ah (G500)|Units|4800|7|magalies|1|2|2|F-02-3|`;
const BOM = {
  centrifugal_pump: [["STK-4102", 1], ["STK-4105", 1], ["STK-4106", 1], ["STK-4108", 2], ["STK-4109", 2], ["STK-4112", 2], ["STK-4114", 1], ["STK-4116", 1], ["STK-4104", 1], ["STK-4107", 1], ["STK-4111", 1]],
  blower: [["STK-4202", 1], ["STK-4206", 1], ["STK-4207", 1], ["STK-4208", 1]],
  dosing_pump: [["STK-4304", 1], ["STK-4306", 2], ["STK-4308", 1]],
  clarifier_drive: [["STK-4402", 2], ["STK-4403", 1], ["STK-4404", 1], ["STK-4405", 1]],
  valve_butterfly: [["STK-4501", 1], ["STK-4502", 1], ["STK-4505", 1]],
  valve_control: [["STK-4501", 1], ["STK-4504", 1], ["STK-4505", 1], ["STK-4506", 1]],
  valve_gate: [["STK-4501", 1], ["STK-4503", 1], ["STK-4505", 1]],
  generator: [["STK-4606", 2]]
};
// template -> [category name, make partner, model, team]
const CATEGORY = {
  centrifugal_pump: ["Split-case pump HSC 350-500", "hydrava", "HSC 350-500", "mech"], blower: ["Rotary lobe blower RL 125", "aerowerk", "RL 125", "mech"],
  dosing_pump: ["Diaphragm dosing pump DM 400", "dosatec", "DM 400", "mech"], clarifier_drive: ["Clarifier scraper drive CD 30", "sedimax", "CD 30", "mech"],
  valve_butterfly: ["Butterfly valve DN300, actuated", "valvetek", "BFV-300 / EA-60", "ei"], valve_control: ["Control valve DN250, actuated", "valvetek", "CV-250 / EA-60", "ei"],
  valve_gate: ["Gate valve DN150, actuated", "valvetek", "GV-150 / EA-60", "ei"], filter: ["Rapid gravity filter", null, "RGF 8 x 12 m", "mech"],
  reservoir: ["Clear-water reservoir", null, "20 ML covered", "mech"], generator: ["Diesel generator G500", "genpro", "G500", "ei"], sample_point: ["Sample point", null, "Grab sample", "mech"]
};
const ZONE = { Z01: "Raw water intake and pump station", Z03: "Coagulation and flocculation", Z04: "Clarification", Z05: "Filtration", Z06: "Disinfection",
  Z07: "Clear water and high-lift", Z08: "Sludge handling", Z10: "MCC and electrical" };
const MCC = { Z01: "MCC-1", Z03: "MCC-3", Z04: "MCC-3", Z05: "MCC-3", Z06: "MCC-5", Z07: "MCC-2", Z08: "MCC-4", Z10: "MCC-0" };

// Johan's know-how, cycled through his pump jobs: the tribal knowledge that leaves with him
const JOHAN_NOTES = [
  "Measure the sleeve OD at 3 points, 120 apart. These sleeves go oval, not undersize, and one reading lies.",
  "Rig the beam over the motor end first, otherwise the upper casing swings into the guard rail when it comes off the dowels.",
  "Rod the seal-flush orifice every seal job; on the high-lift pumps they choke with lime and the seal runs hot.",
  "Both wear rings, always. Double suction: there is one each side of the impeller. Order 2 per pump.",
  "Break the split joint with the jacking screws, never wedges, or you mark the joint face and it weeps.",
  "Torque the split joint in three passes, crossing from the middle out, 560 at the end. Anti-seize on the studs."
];

const INTRUSIVE = /^(pump_(overhaul|insp|seal|vibcm|brg|ring2|ringfail|coupling)|blower_(pm|brg|cm)|dosing_.*|clar_.*|valve_(reseal|cm)|gen_cm|filter_pm)$/; // under a permit
const LIFT = /^pump_(overhaul|seal|ring2|ringfail)$/; // the upper casing comes off: a rigged lift

export function generateOdoo(seed = 11) {
  const r = mulberry32(seed);
  const num = (lo, hi) => lo + r() * (hi - lo);
  const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const pick = (a) => a[Math.floor(r() * a.length)];
  const chance = (p) => r() < p;
  const rd = (v, d) => +v.toFixed(d);

  // ---- models ----
  const models = {};
  const m2o = (rel) => ["many2one", rel], o2m = (rel) => ["one2many", rel], m2m = (rel) => ["many2many", rel];
  const def = (name, rel = {}, extra = {}) => { models[name] = { rel, records: [], ...extra }; };
  const add = (name, rec) => { const m = models[name], id = (m.firstId || 1) + m.records.length; m.records.push({ id, ...rec }); return id; };
  const get = (name, id) => models[name].records[id - (models[name].firstId || 1)];
  def("res.partner");
  def("res.users", {}, { firstId: 2 });
  def("hr.department", { manager_id: m2o("hr.employee") });
  def("hr.job", { department_id: m2o("hr.department") });
  def("hr.employee", { department_id: m2o("hr.department"), job_id: m2o("hr.job"), parent_id: m2o("hr.employee"), user_id: m2o("res.users"), employee_skill_ids: o2m("hr.employee.skill") },
    { private: ["private_phone", "private_email", "birthday", "emergency_contact", "emergency_phone"] });
  def("hr.skill.type");
  def("hr.skill", { skill_type_id: m2o("hr.skill.type") });
  def("hr.employee.skill", { employee_id: m2o("hr.employee"), skill_id: m2o("hr.skill"), skill_type_id: m2o("hr.skill.type") });
  def("maintenance.team", { member_ids: m2m("res.users") });
  def("maintenance.stage");
  def("maintenance.equipment.category", { technician_user_id: m2o("res.users") });
  def("maintenance.equipment", { category_id: m2o("maintenance.equipment.category"), maintenance_team_id: m2o("maintenance.team"), technician_user_id: m2o("res.users"), partner_id: m2o("res.partner") }, { types: { x_bom: "json" } });
  def("product.product", { seller_id: m2o("res.partner") }, { types: { x_wwos_erp_no: "json" } });
  def("stock.location", { location_id: m2o("stock.location") });
  def("stock.quant", { product_id: m2o("product.product"), location_id: m2o("stock.location") });
  def("stock.move", { product_id: m2o("product.product"), location_id: m2o("stock.location"), location_dest_id: m2o("stock.location"), x_request_id: m2o("maintenance.request"), purchase_line_id: m2o("purchase.order.line") },
    { types: { product_uom_qty: "float", quantity: "float", price_unit: "float", state: ["draft", "waiting", "confirmed", "assigned", "done", "cancel"] } });
  def("purchase.order", { partner_id: m2o("res.partner"), user_id: m2o("res.users"), order_line: o2m("purchase.order.line"), x_request_id: m2o("maintenance.request") }, { minAccess: "supervisor" });
  def("purchase.order.line", { order_id: m2o("purchase.order"), product_id: m2o("product.product") }, { minAccess: "supervisor" });
  def("maintenance.request", { equipment_id: m2o("maintenance.equipment"), category_id: m2o("maintenance.equipment.category"), maintenance_team_id: m2o("maintenance.team"), stage_id: m2o("maintenance.stage"),
    user_id: m2o("res.users"), owner_user_id: m2o("res.users"), x_parts_used: m2m("stock.move"), x_permit_id: m2o("x_permit") },
    { types: { x_as_found: "json", x_as_left: "json", maintenance_type: ["corrective", "preventive"], priority: ["0", "1", "2", "3"] } });
  def("x_permit", { equipment_id: m2o("maintenance.equipment"), request_id: m2o("maintenance.request"), issuer_id: m2o("hr.employee"), receiver_id: m2o("hr.employee") },
    { types: { isolations: "json", kind: ["general", "electrical", "chemical", "confined_space"], state: ["draft", "issued", "closed"] } });
  def("x_hse.event", { equipment_id: m2o("maintenance.equipment"), request_id: m2o("maintenance.request"), reported_by_id: m2o("hr.employee"), employee_id: m2o("hr.employee") }, { minAccess: "supervisor" });
  def("documents.folder");
  def("documents.document", { folder_id: m2o("documents.folder"), x_equipment_category: m2o("maintenance.equipment.category"), equipment_id: m2o("maintenance.equipment") }, { types: { x_steps: "json", x_points: "json" } });

  // ---- partners ----
  const partner = {};
  add("res.partner", { name: "Riverbend Water Treatment Works", is_company: true, supplier_rank: 0, email: "works@riverbend.example", x_key: "riverbend" });
  for (const [name, key] of SUPPLIERS) partner[key] = add("res.partner", { name, is_company: true, supplier_rank: 1, email: `accounts@${key}.example`, x_key: key });

  // ---- people ----
  const people = PEOPLE.split("\n").map((l) => { const [pid, name, role, clearance, shift, sup] = l.split("|"); return { pid, name, role, clearance, shift, sup: sup || null }; });
  people.push({ pid: JOHAN, name: "Johan Coetzee", role: "senior_millwright", clearance: "technician", shift: "DAY", sup: "P-009", retired: "2026-02-27" });
  const shiftSup = { A: "P-008", B: "P-009", C: "P-010", D: "P-011" };
  for (const p of people) {
    if (p.sup || p.pid === "P-001") continue;
    p.sup = p.role === "process_controller" ? shiftSup[p.shift] : p.role === "contractor" ? "P-004" : "P-001";
  }
  const P = Object.fromEntries(people.map((p) => [p.pid, p]));
  add("res.users", { name: "Administrator", login: "admin", x_access: "manager", active: true, x_wwos_person: false });
  for (const p of people) p.uid = add("res.users", { name: p.name, login: p.retired ? "johan.coetzee" : p.pid.toLowerCase(), x_access: p.clearance, active: !p.retired, x_wwos_person: p.retired ? false : p.pid });
  const depts = {}, hrJob = {};
  for (const [role, [title, dept]] of Object.entries(ROLE)) {
    depts[dept] ??= add("hr.department", { name: dept, manager_id: false });
    hrJob[role] = add("hr.job", { name: title, department_id: depts[dept] });
  }
  for (const p of people) {
    const [, dept] = ROLE[p.role], [first, ...rest] = p.name.split(" ");
    const hire = p.retired ? "1991-03-04" : ymd(at(`${int(1998, 2023)}-01-01`) + int(0, 360) * DAY);
    p.emp = add("hr.employee", {
      name: p.name, x_wwos_person: p.retired ? false : p.pid, job_id: hrJob[p.role], job_title: ROLE[p.role][0], department_id: depts[dept], parent_id: false, user_id: p.uid,
      x_clearance: p.clearance, x_shift: p.shift, x_trade: TRADE[p.role] || false, x_employer: p.role === "contractor" ? "Synthetic Contractor (Pty) Ltd" : "Riverbend Works",
      hire_date: hire, active: !p.retired, departure_date: p.retired || false, departure_reason: p.retired ? "retired" : false,
      departure_description: p.retired ? "Retired after 35 years. No handover notes or job debrief were captured." : false, x_planted: p.retired ? "millwright_retires" : false,
      work_email: `${first}.${rest.join("").replace(/\s/g, "")}@riverbend.example`.toLowerCase(), work_phone: `+27 11 555 ${String(2000 + people.indexOf(p)).padStart(4, "0")}`,
      private_phone: `+27 8${int(1, 4)} ${int(100, 999)} ${int(1000, 9999)}`, private_email: `${first.toLowerCase()}${int(10, 99)}@mail.example`,
      birthday: p.retired ? "1961-01-19" : `${int(1966, 2000)}-${String(int(1, 12)).padStart(2, "0")}-${String(int(1, 28)).padStart(2, "0")}`,
      emergency_contact: `${pick(["M.", "S.", "T.", "L."])} ${rest.join(" ")}`, emergency_phone: `+27 7${int(1, 9)} ${int(100, 999)} ${int(1000, 9999)}`, employee_skill_ids: []
    });
  }
  for (const p of people) if (p.sup) get("hr.employee", p.emp).parent_id = P[p.sup].emp;
  for (const d of models["hr.department"].records) d.manager_id = P[DEPT_HEAD[d.name]].emp;

  // skills: WaterOS's competencies (same keys and expiry) plus the authorisations a CMMS holds
  const stype = { trade: add("hr.skill.type", { name: "Trade" }), safety: add("hr.skill.type", { name: "Safety authorisation" }), reg: add("hr.skill.type", { name: "Regulatory" }), role: add("hr.skill.type", { name: "Role authorisation" }) };
  const SK = [["trade:millwright", "Millwright trade test", "trade"], ["trade:fitter", "Fitter trade test", "trade"], ["trade:electrician", "Electrician trade test", "trade"],
    ["trade:instrumentation", "Instrumentation trade test", "trade"], ["gas-safety:chlorine", "Chlorine gas safety", "safety"], ["reg3630:process-controller", "Process controller (Reg. 3630)", "reg"],
    ["confined-space", "Confined space entry", "safety"], ["c-author", "Procedure author", "role"], ["c-model", "Plant model release", "role"],
    ["loto", "LOTO authorised person", "safety"], ["permit-issuer", "Permit issuer", "safety"], ["permit-receiver", "Permit receiver", "safety"], ["rigging", "Rigging and slinging", "safety"], ["first-aid", "First aid level 1", "safety"]];
  const skill = Object.fromEntries(SK.map(([key, name, t]) => [key, add("hr.skill", { name, x_key: key, skill_type_id: stype[t] })]));
  const grant = (pid, key, level, expiry, from = "2023-01-01") => {
    const id = add("hr.employee.skill", { employee_id: P[pid].emp, skill_id: skill[key], skill_type_id: get("hr.skill", skill[key]).skill_type_id, x_level: level, x_valid_from: from, x_expiry: expiry });
    get("hr.employee", P[pid].emp).employee_skill_ids.push(id);
  };
  for (const p of people) {
    const t = TRADE[p.role];
    if (t) grant(p.pid, `trade:${t}`, p.retired ? 4 : p.pid === "P-028" || p.pid === "P-029" ? 3 : 2, p.pid === "P-029" ? "2026-09-30" : p.retired ? "2026-02-27" : "2028-12-31");
    if ((t && p.role !== "contractor" && !p.retired) || p.role === "process_controller" || p.role === "shift_supervisor") grant(p.pid, "gas-safety:chlorine", 1, "2027-06-30");
    if (p.role === "process_controller") { const c = REG3630[p.pid], [cls, exp] = Array.isArray(c) ? c : [c, "2029-03-31"]; grant(p.pid, "reg3630:process-controller", cls, exp); }
    if (p.role === "shift_supervisor") grant(p.pid, "reg3630:process-controller", 5, "2029-03-31");
    if (CONFINED[p.pid]) grant(p.pid, "confined-space", 1, CONFINED[p.pid]);
    if (p.role === "reliability_engineer") grant(p.pid, "c-author", 1, "2028-12-31");
    if (p.pid === "P-001" || p.pid === "P-003") grant(p.pid, "c-model", 1, "2028-12-31");
    if (t) {
      grant(p.pid, "loto", 1, p.pid === "P-034" ? "2026-07-31" : p.retired ? "2026-02-27" : "2027-11-30", "2024-12-01");
      grant(p.pid, "permit-receiver", 1, p.retired ? "2026-02-27" : "2027-11-30", "2024-12-01");
    }
    if (["millwright", "senior_millwright", "fitter"].includes(p.role)) grant(p.pid, "rigging", 1, p.pid === "P-033" ? "2026-06-15" : p.retired ? "2026-02-27" : "2027-08-31", "2024-09-01");
    if (p.role === "shift_supervisor" || p.role === "safety_officer" || p.role === "planner") grant(p.pid, "permit-issuer", 1, "2027-05-31", "2024-06-01");
    if (p.role === "shift_supervisor" || p.role === "safety_officer" || chance(0.25)) grant(p.pid, "first-aid", 1, chance(0.2) ? "2026-05-31" : "2027-09-30", "2024-06-01");
  }

  // ---- teams, stages, categories, equipment ----
  const pool = (roles) => people.filter((p) => roles.includes(p.role));
  const team = {
    mech: add("maintenance.team", { name: "Mechanical", member_ids: pool(["millwright", "senior_millwright", "fitter", "contractor"]).map((p) => p.uid) }),
    ei: add("maintenance.team", { name: "Electrical and Instrumentation", member_ids: pool(["electrician", "instrument_technician"]).map((p) => p.uid) })
  };
  const STAGES = ["New Request", "Approved", "Planned", "Permit", "In Progress", "Done", "Cancelled"];
  const stage = Object.fromEntries(STAGES.map((name, i) => [name, add("maintenance.stage", { name, sequence: i + 1, done: name === "Done", fold: name === "Done" || name === "Cancelled" })]));
  const cat = {};
  for (const [tpl, [name, make, model, tm]] of Object.entries(CATEGORY)) cat[tpl] = add("maintenance.equipment.category", { name, x_template: tpl, x_model: model, x_make_key: make || false, x_team: tm, technician_user_id: false,
    note: tpl === "centrifugal_pump" ? "BOM corrected 2026-10: 2 wear rings, 2 shaft sleeves and 2 mechanical seals per pump (double suction). Rev 2 listed 1 of each." : false });

  // products and the store
  const prod = {}, prodById = {};
  for (const l of PRODUCTS.split("\n")) {
    const [code, name, uom, price, lead, seller, min, max, open, bin, old] = l.split("|");
    prod[code] = { code, name, price: +price, lead: +lead, seller, min: +min, max: +max, open: +open, bin };
  }
  const LOC = {
    vendor: add("stock.location", { name: "Vendors", complete_name: "Partners/Vendors", usage: "supplier", location_id: false }),
    adjust: add("stock.location", { name: "Inventory adjustment", complete_name: "Virtual Locations/Inventory adjustment", usage: "inventory", location_id: false }),
    maint: add("stock.location", { name: "Maintenance", complete_name: "Virtual Locations/Maintenance", usage: "production", location_id: false }),
    wh: add("stock.location", { name: "WH", complete_name: "WH", usage: "view", location_id: false })
  };
  LOC.stores = add("stock.location", { name: "Stores", complete_name: "WH/Stores", usage: "internal", location_id: LOC.wh });
  for (const l of PRODUCTS.split("\n")) {
    const [code, name, uom, , , seller, , , , , old] = l.split("|"), p = prod[code];
    p.loc = add("stock.location", { name: p.bin, complete_name: `WH/Stores/${p.bin}`, usage: "internal", location_id: LOC.stores, barcode: `WH-${p.bin}` });
    p.id = add("product.product", { name, default_code: code, uom_id: uom, type: "product", standard_price: p.price, list_price: p.price, x_lead_days: p.lead, seller_id: partner[seller],
      x_reorder_min: p.min, x_reorder_max: p.max, x_bin: `WH/Stores/${p.bin}`, x_wwos_erp_no: old ? old.split(",") : [] });
    prodById[p.id] = p;
  }
  const bomLines = (key) => (BOM[key] || []).map(([code, qty]) => ({ product_id: prod[code].id, default_code: code, name: get("product.product", prod[code].id).name, qty }));

  const eq = {}; // tag -> { id, tpl, zone, name, crit }
  const techUid = (pid) => P[pid].uid;
  for (const l of ASSETS.split("\n")) {
    const [aid, tag, tpl, zone, crit, installed, state, kks, name] = l.split("|"), [, make, model, tm] = CATEGORY[tpl];
    const id = add("maintenance.equipment", {
      name, x_tag: tag, x_wwos_asset: aid, x_wwos_valve: false, x_kks: kks || false, category_id: cat[tpl], serial_no: /^AST-\d+$/.test(aid) ? aid.slice(4) : false, model,
      x_make: make ? get("res.partner", partner[make]).name : "Riverbend civil works", partner_id: make ? partner[make] : false, effective_date: installed || false,
      location: `${zone} ${ZONE[zone] || ""}`.trim(), x_zone: zone, x_criticality: crit, x_state: state, maintenance_team_id: team[tm], technician_user_id: false,
      x_bom: bomLines(tpl), x_bom_revision: tpl === "centrifugal_pump" ? "3" : "1", x_filter: false, x_role: false
    });
    eq[tag] = { id, tag, tpl, zone, name, crit };
  }
  for (let f = 1; f <= 8; f++) for (const [role, kind] of VALVE_ROLES) {
    const ff = String(f).padStart(2, "0"), tag = `15AA${ff}-${role}`, tpl = `valve_${kind}`, [cname, make, model] = CATEGORY[tpl];
    const id = add("maintenance.equipment", {
      name: `Filter ${ff} ${role} valve`, x_tag: tag, x_wwos_asset: false, x_wwos_valve: `PM-RB-A:VLV-${tag}`, x_kks: tag, category_id: cat[tpl], serial_no: `VT-08-${int(10000, 99999)}`, model,
      x_make: get("res.partner", partner[make]).name, partner_id: partner[make], effective_date: "2008-04-01", location: "Z05 Filtration, pipe gallery", x_zone: "Z05", x_criticality: role === "outlet" || role === "inlet" ? "B" : "C",
      x_state: "in service", maintenance_team_id: team.mech, technician_user_id: false, x_bom: bomLines(tpl), x_bom_revision: "1", x_filter: `15HFA${ff}`, x_role: role
    });
    eq[tag] = { id, tag, tpl, zone: "Z05", name: `Filter ${ff} ${role} valve`, crit: "B", kind, role };
  }
  // isolation points per equipment (ruling 9 of the gap report's safety list)
  const isoList = (e) => {
    const feeder = `${MCC[e.zone] || "MCC-3"} feeder ${10 + (e.id % 23)}`;
    if (e.tpl === "centrifugal_pump") return [[`${feeder} (${e.tag} motor): lock and tag, rack out`, "electrical"], [`SCADA ${e.tag} auto-start inhibit (duty/standby)`, "control"],
      [`${e.tag} suction valve: close, chain and lock`, "mechanical"], [`${e.tag} discharge valve: close, chain and lock`, "mechanical"], [`${e.tag} non-return valve: confirm holding`, "mechanical"],
      [`${e.tag} casing drain and vent: open to zero pressure`, "process"], [`${e.tag} seal-flush supply valve SF-${e.tag}: close and lock`, "process"], ["Zero-energy test: try start, local and SCADA", "verification"]];
    if (e.tpl === "blower") return [[`${feeder} (${e.tag} motor): lock and tag`, "electrical"], [`SCADA ${e.tag} auto-start inhibit`, "control"], [`${e.tag} discharge isolating valve: close and lock`, "mechanical"], [`${e.tag} blow-off to atmosphere`, "process"], ["Zero-energy test: try start, local and SCADA", "verification"]];
    if (e.tpl === "dosing_pump") return [[`${feeder} (${e.tag} motor): lock and tag`, "electrical"], [`${e.tag} suction isolation valve: close and lock`, "process"], [`${e.tag} discharge isolation valve: close and lock`, "process"], [`${e.tag} dosing line: depressurise and flush with water`, "process"], ["Zero-energy test: try start, local and SCADA", "verification"]];
    if (e.tpl === "clarifier_drive") return [[`${feeder} (${e.tag} drive): lock and tag`, "electrical"], [`SCADA ${e.tag} auto-start inhibit`, "control"], [`${e.tag} scraper bridge: mechanically pinned`, "mechanical"], ["Zero-energy test: try start, local and SCADA", "verification"]];
    if (e.tpl.startsWith("valve_")) return [[`MCC-3 actuator supply ${e.tag}: isolate, lock and tag`, "electrical"], [`SCADA filter 15HFA${e.tag.slice(4, 6)} out of service`, "control"], [`Filter 15HFA${e.tag.slice(4, 6)} drained below the valve`, "process"], ["Zero-energy test: try stroke from SCADA", "verification"]];
    if (e.tpl === "generator") return [["GEN-1 battery isolator: off and locked", "electrical"], ["GEN-1 auto-start inhibit at the ATS panel", "control"], ["GEN-1 fuel supply valve: closed", "process"]];
    if (e.tpl === "filter") return [[`SCADA filter ${e.tag} out of service`, "control"], [`Filter ${e.tag} inlet and outlet valves closed and locked`, "mechanical"], [`Filter ${e.tag} drained`, "process"]];
    return [[`${e.tag}: process isolation per the area operator`, "process"]];
  };
  for (const e of Object.values(eq)) e.iso = isoList(e).map(([point, type]) => ({ point, type }));

  // ---- documents ----
  const folder = Object.fromEntries(["SOPs", "OEM manuals", "JSA", "MSDS", "Isolation lists", "Process flows", "Investigations"].map((n) => [n, add("documents.folder", { name: n })]));
  const doc = (o) => add("documents.document", { folder_id: false, x_kind: false, x_equipment_category: false, equipment_id: false, x_revision: "1", x_status: "current", x_effective_date: "2025-01-15", x_body: "", x_steps: false, x_points: false, x_min_access: false, ...o });
  const hscD = "Split-case pump HSC 350-500: inspection and overhaul (wear rings, sleeves, seals)";
  doc({ name: `SOP-HSC-350-500 rev D: ${hscD}`, folder_id: folder.SOPs, x_kind: "SOP", x_equipment_category: cat.centrifugal_pump, x_revision: "D", x_effective_date: "2026-10-01",
    x_body: sopBody(hscD, "D", HSC_STEPS_D), x_steps: HSC_STEPS_D.map(([text, hazard, ppe, req, minutes, hold], i) => ({ step: i + 1, text, hazard, ppe, requires: { permit: req.permit, isolation: req.isolation, reading: req.reading ? { key: req.reading[0], unit: req.reading[1] } : null }, expectedMinutes: minutes, holdPoint: hold })) });
  doc({ name: "SOP-HSC-350-500 rev C: Horizontal split-case pump: inspection and overhaul", folder_id: folder.SOPs, x_kind: "SOP", x_equipment_category: cat.centrifugal_pump, x_revision: "C", x_status: "superseded", x_effective_date: "2025-02-01",
    x_body: ["Horizontal split-case pump: inspection and overhaul", "Revision C (superseded by rev D on 2026-10-01).", ...HSC_STEPS_C.map((s, i) => `Step ${i + 1}. ${s}`)].join("\n") });
  for (const [name, tpl, lines] of OEM) doc({ name, folder_id: folder["OEM manuals"], x_kind: "OEM", x_equipment_category: cat[tpl], x_revision: "4", x_body: lines.join("\n") });
  for (const [tpl, hazards] of Object.entries(JSA)) for (const c of tpl === "valve" ? ["valve_butterfly", "valve_control", "valve_gate"] : [tpl])
    doc({ name: `JSA template: ${get("maintenance.equipment.category", cat[c]).name}`, folder_id: folder.JSA, x_kind: "JSA", x_equipment_category: cat[c],
      x_body: [`Job safety analysis template, ${get("maintenance.equipment.category", cat[c]).name}.`, ...hazards.map((h, i) => `Hazard ${i + 1}: ${h}. Control: permit, isolation list, competent person, PPE.`), `PPE: ${PPE}`].join("\n") });
  for (const [name, body] of MSDS) doc({ name, folder_id: folder.MSDS, x_kind: "MSDS", x_body: body });
  for (const [name, body] of VALVE_SOPS) for (const c of ["valve_butterfly", "valve_control", "valve_gate"]) doc({ name: `${name} (${get("maintenance.equipment.category", cat[c]).name})`, folder_id: folder.SOPs, x_kind: "SOP", x_equipment_category: cat[c], x_revision: "B", x_body: body });
  for (const [name, body] of PROCESS) doc({ name, folder_id: folder["Process flows"], x_kind: "PROCESS", x_body: body });
  for (const e of Object.values(eq)) if (e.tpl !== "sample_point" && e.tpl !== "reservoir")
    doc({ name: `ISOLATION ${e.tag}: ${e.name}`, folder_id: folder["Isolation lists"], x_kind: "ISOLATION", x_equipment_category: cat[e.tpl], equipment_id: e.id, x_revision: "2", x_points: e.iso,
      x_body: e.iso.map((p, i) => `${i + 1}. ${p.point} [${p.type}]`).join("\n") });

  // ---- the job list: PM schedules, failures, WaterOS's work orders and the planted events ----
  const jobs = [];
  const mill = ["P-028", "P-029", "P-030", "P-031"], fitters = ["P-032", "P-033", "P-034"], elec = ["P-035", "P-036", "P-037"], inst = ["P-038", "P-039"];
  // a lapsed certificate keeps its holder off the matching work, except the planted lapse (ruling 23)
  const LAPSE = { "P-029": ["2026-09-30", /./], "P-033": ["2026-06-15", LIFT], "P-034": ["2026-07-31", INTRUSIVE] }; // trade, rigging, LOTO (the grants above)
  const lapsed = (pid, t, type) => !!LAPSE[pid] && t >= at(LAPSE[pid][0]) && LAPSE[pid][1].test(type);
  const fitTech = (j) => {
    if (j.name || j.planted || !lapsed(j.tech, j.start, j.type)) return;
    j.tech = pick([mill, fitters, elec, inst].find((pool) => pool.includes(j.tech)).filter((pid) => !lapsed(pid, j.start, j.type)));
  };
  const job = (o) => { const j = { parts: [], notes: [], asFound: false, asLeft: false, failure: false, cause: false, planted: false, ...o }; fitTech(j); jobs.push(j); return j; };
  const techFor = (pool, t, johan = 0) => (johan && t < at(P[JOHAN].retired) && chance(johan) ? JOHAN : pick(pool));
  const workHour = (t) => t + (7 + int(0, 2)) * HOUR + int(0, 3) * 15 * 60000;
  const pumps = Object.values(eq).filter((e) => e.tpl === "centrifugal_pump");
  // the planted casing lifts (WO-26042 is HLP-B's third): no generated breakdown in the same weeks on these pumps
  const PLANTED_PUMP = { "HLP-A": ["2025-09-09", "2025-10-21", "2026-01-21"], "HLP-E": ["2025-06-17", "2025-12-03"], "RWP-A": ["2026-05-21"], "RWP-B": ["2026-04-09"], "HLP-C": ["2026-09-22"], "HLP-B": ["2025-06-24", "2025-11-12", "2026-03-03"] };
  const plantedNear = (tag, t) => (PLANTED_PUMP[tag] || []).some((d) => Math.abs(at(d) - t) < 75 * DAY);
  // Every casing lift (overhaul, seal or ring job) renews the seals (ruling 20). Generated overhauls keep 45 days clear of
  // WaterOS's pump work orders and 330 days clear of every other lift; a generated breakdown within 330 days of a lift is
  // not a seal failure.
  const woDates = {}, liftDates = {};
  for (const l of WORK_ORDERS.split("\n")) { const [wo, , tag, , , , planned, closed] = l.split("|"); (woDates[tag] ??= []).push(at(closed || planned)); if (EXE[wo]) (liftDates[tag] ??= []).push(at(closed)); }
  for (const [tag, ds] of Object.entries(PLANTED_PUMP)) for (const d of ds) (liftDates[tag] ??= []).push(at(d));
  const near = (list, t, days) => (list || []).some((x) => Math.abs(x - t) < days * DAY);
  const HORIZON = T1 + 30 * DAY;

  pumps.forEach((e, i) => {
    const lifts = (liftDates[e.tag] ??= []);
    for (let t = T0 + (3 + i * 14) * DAY; t < HORIZON; t += 182 * DAY) job({ eq: e, type: "pump_vib", kind: "preventive", start: workHour(t), hours: rd(num(1.5, 2.5), 1), tech: techFor(mill, t, 0.4) });
    for (let t = T0 + (40 + i * 27) * DAY; t < HORIZON; t += 365 * DAY) if (!near(woDates[e.tag], t, 45) && !near(lifts, t, 330)) lifts.push(job({ eq: e, type: "pump_overhaul", kind: "preventive", start: workHour(t), hours: rd(num(8, 12), 1), tech: techFor(mill, t, 0.55) }).start);
    const n = int(1, 2);
    for (let k = 0; k < n; k++) {
      const t = T0 + num(10, 540) * DAY;
      if (plantedNear(e.tag, t)) continue;
      let type = pick(["pump_seal", "pump_seal", "pump_vibcm", "pump_brg"]);
      if (type === "pump_seal" && near(lifts, t, 330)) type = pick(["pump_vibcm", "pump_brg"]);
      const j = job({ eq: e, type, kind: "corrective", start: workHour(t), tech: techFor(mill, t, 0.5) });
      if (type === "pump_seal") lifts.push(j.start);
    }
  });
  const others = (tpl) => Object.values(eq).filter((e) => e.tpl === tpl);
  others("blower").forEach((e, i) => {
    for (let t = T0 + (20 + i * 30) * DAY; t < HORIZON; t += 91 * DAY) job({ eq: e, type: "blower_pm", kind: "preventive", start: workHour(t), hours: rd(num(2, 4), 1), tech: techFor(mill, t, 0.45) });
    for (let t = T0 + (150 + i * 60) * DAY; t < HORIZON; t += 365 * DAY) job({ eq: e, type: "blower_brg", kind: "preventive", start: workHour(t), hours: rd(num(5, 8), 1), tech: techFor(mill, t, 0.45) });
    for (let k = 0; k < 2; k++) { const t = T0 + num(10, 540) * DAY; job({ eq: e, type: "blower_cm", kind: "corrective", start: workHour(t), tech: techFor(mill, t, 0.4) }); }
  });
  others("dosing_pump").forEach((e, i) => {
    for (let t = T0 + (10 + i * 9) * DAY; t < HORIZON; t += 91 * DAY) job({ eq: e, type: "dosing_pm", kind: "preventive", start: workHour(t), hours: rd(num(1.5, 3), 1), tech: techFor(fitters, t) });
    for (let t = T0 + (100 + i * 45) * DAY; t < HORIZON; t += 365 * DAY) job({ eq: e, type: "dosing_diaphragm", kind: "preventive", start: workHour(t), hours: rd(num(2.5, 4), 1), tech: techFor(fitters, t) });
    for (let k = 0; k < 2; k++) { const t = T0 + num(10, 540) * DAY; job({ eq: e, type: "dosing_cm", kind: "corrective", start: workHour(t), tech: techFor(fitters, t) }); }
  });
  others("clarifier_drive").forEach((e, i) => {
    for (let t = T0 + (30 + i * 21) * DAY; t < HORIZON; t += 182 * DAY) job({ eq: e, type: "clar_pm", kind: "preventive", start: workHour(t), hours: rd(num(3, 5), 1), tech: techFor(mill, t, 0.4) });
    const t = T0 + num(10, 540) * DAY;
    job({ eq: e, type: "clar_cm", kind: "corrective", start: workHour(t), tech: techFor(mill, t, 0.4) });
  });
  Object.values(eq).filter((e) => e.tpl.startsWith("valve_")).forEach((e, i) => {
    for (let t = T0 + ((i * 7) % 365 + 5) * DAY; t < HORIZON; t += 365 * DAY) job({ eq: e, type: "valve_stroke", kind: "preventive", start: workHour(t), hours: rd(num(0.5, 1.5), 1), tech: techFor([...inst, ...elec], t) });
    if (i % 3 === 0) { const t = T0 + (60 + (i * 11) % 420) * DAY; job({ eq: e, type: "valve_reseal", kind: "preventive", start: workHour(t), hours: rd(num(4, 8), 1), tech: techFor(fitters, t) }); }
  });
  for (let k = 0; k < 9; k++) {
    const e = eq[`15AA0${1 + (k * 5) % 8}-${VALVE_ROLES[(k * 7) % 6][0]}`], t = T0 + num(10, 540) * DAY;
    job({ eq: e, type: "valve_cm", kind: "corrective", start: workHour(t), tech: techFor(e.kind === "control" ? inst : elec, t) });
  }
  for (let t = T0 + 16 * DAY; t < HORIZON; t += 30 * DAY) job({ eq: eq["GEN-1"], type: "gen_test", kind: "preventive", start: workHour(t), hours: 1, tech: techFor(elec, t) });
  job({ eq: eq["GEN-1"], type: "gen_cm", kind: "corrective", start: workHour(at("2025-11-18")), tech: "P-035" });
  others("filter").forEach((e, i) => { for (let t = T0 + (45 + i * 40) * DAY; t < HORIZON; t += 365 * DAY) job({ eq: e, type: "filter_pm", kind: "preventive", start: workHour(t), hours: rd(num(4, 6), 1), tech: techFor([...fitters, "P-042"], t) }); }); // confined-space holders
  others("reservoir").forEach((e, i) => { const t = T0 + (200 + i * 30) * DAY; job({ eq: e, type: "res_pm", kind: "preventive", start: workHour(t), hours: rd(num(3, 5), 1), tech: techFor(fitters, t) }); });

  // WaterOS's work orders, with their own ids, dates and hours (ruling 7)
  const CM_TYPE = { centrifugal_pump: "pump_vibcm", blower: "blower_cm", dosing_pump: "dosing_cm", clarifier_drive: "clar_cm" };
  const PM_TYPE = { centrifugal_pump: "pump_insp", blower: "blower_pm", dosing_pump: "dosing_pm", clarifier_drive: "clar_pm" };
  for (const l of WORK_ORDERS.split("\n")) {
    const [wo, kind, tag, state, prio, pid, planned, closed, hours, title] = l.split("|"), e = eq[tag];
    const type = wo === "WO-26043" ? "pump_vib" : wo === "WO-26042" ? "pump_seal" : EXE[wo] ? "pump_overhaul" : kind === "PM" ? PM_TYPE[e.tpl] : CM_TYPE[e.tpl]; // EXE-H01..H06 lifted the casing
    job({ eq: e, type, kind: kind === "PM" ? "preventive" : "corrective", name: wo, title, tech: pid, hours: +hours, priority: prio, fixed: { planned, closed: closed || null, state }, start: at(closed || planned) + 7 * HOUR, exe: EXE[wo] });
  }
  const J = (name) => jobs.find((j) => j.name === name);
  Object.assign(J("WO-26041"), { failure: "VIB-HIGH", cause: "Soft foot (0.15 mm) under the motor NDE foot", asFound: { "de-vibration": 7.8 }, asLeft: { "de-vibration": 2.1 },
    notes: ["Fretting on the DE bearing housing bore at 12 o'clock. Traced to 0.15 mm soft foot under the motor NDE foot; shimmed, realigned, vibration fell from 7.8 to 2.1 mm/s."] });
  Object.assign(J("WO-26042"), { failure: "SEAL-LEAK", cause: "Seal-flush line partly blocked: the seal ran hot and the faces cracked", planted: "repeat_seal_blocked_flush", parts: [["STK-4109", 1], ["STK-4116", 1]],
    notes: ["Seal faces showed thermal cracking; flush line was partly blocked. Cleared the flush line and replaced the seal.", "Third seal on this pump in nine months. The flush line blocks on HLP-x at the orifice: clear it every seal job."] });
  Object.assign(J("WO-26044"), { failure: "DOSE-LOW", cause: "Air in the suction line or a worn suction check-valve ball", parts: [["STK-4306", 1]] });
  Object.assign(J("WO-26043"), { hours: 2 });
  // ISS-H02: the same millwright's SOP issue, a month after this RWP-B lift
  J("WO-26018").notes.push(`${P["P-029"].name} rigged the beam over the motor end first, as after the RWP-A near-miss in May. SOP step 6 still says withdraw the back pull-out unit: it needs changing.`);

  // planted events (ruling 16)
  const plant = (o) => job({ kind: "corrective", ...o });
  plant({ eq: eq["HLP-B"], type: "pump_seal", start: at("2025-06-24 08:10:00"), tech: "P-031", planted: "repeat_seal_blocked_flush", failure: "SEAL-LEAK", cause: "Seal faces glazed; taken as normal wear", notes: ["NDE seal leaking, faces glazed. Replaced seal and O-rings. Ran fine."] });
  plant({ eq: eq["HLP-B"], type: "pump_seal", start: at("2025-11-12 07:40:00"), tech: "P-029", planted: "repeat_seal_blocked_flush", failure: "SEAL-LEAK", cause: "Seal faces worn; put down to dry running after the October outage", notes: ["Seal leaking again on the same side as June. Faces worn. Replaced. Possibly ran dry after the outage."] });
  plant({ eq: eq["HLP-A"], type: "pump_overhaul", kind: "preventive", start: at("2025-09-09 07:15:00"), tech: "P-028", planted: "wrong_wear_ring_qty", forceRing: 0.66, ringQty: 1, ringLeft: 0.64, buyRing: true,
    notes: ["Both wear rings over the limit (0.66 and 0.64). The kit was picked from the BOM, which lists 1 wear ring per pump, so 1 ring came out of stores. Fitted it on the suction side that was worst; the coupling-end ring went back in at 0.64 to make the outage window. Need the other ring fitted."] });
  plant({ eq: eq["HLP-A"], type: "pump_ring2", start: at("2025-10-21 07:20:00"), tech: "P-028", planted: "wrong_wear_ring_qty", hours: 9, failure: "RING-WEAR", cause: "Second wear ring not ordered: BOM rev 2 listed 1 per pump",
    notes: ["Second outage for the same job: fitted the other wear ring. Order 2 per pump, it is double suction."] });
  plant({ eq: eq["HLP-A"], type: "pump_seal", start: at("2026-01-21 07:30:00"), tech: "P-031", planted: "loto_near_miss_flush", noFlushIso: true, failure: "SEAL-LEAK", cause: "Seal faces worn",
    notes: ["When I cracked the seal cover the flush line was still live and sprayed my face shield. Seal-flush valve was not on the permit's isolation list. Closed it and carried on. Replaced seal."] });
  plant({ eq: eq["HLP-E"], type: "pump_overhaul", kind: "preventive", start: at("2025-06-17 07:10:00"), tech: JOHAN, planted: "over_band_ring_left", forceRing: 0.71, ringQty: 0, ringLeft: 0.71,
    notes: ["Rings at 0.71, over the 0.60 limit. Rings were not on the reservation and the outage window closed; supervisor said box it up and run to the next shutdown. Not good."] });
  plant({ eq: eq["HLP-E"], type: "pump_ringfail", start: at("2025-12-03 06:50:00"), tech: "P-030", planted: "over_band_ring_left", hours: 16, failure: "RING-WEAR", cause: "Wear rings left in service at 0.71 mm in June wiped on the impeller",
    parts: [["STK-4112", 2], ["STK-4111", 1], ["STK-4109", 2], ["STK-4114", 1], ["STK-4116", 1]], asFound: { "de-vibration": 7.4, "diametral-clearance": 0.95 }, asLeft: { "de-vibration": 1.9, "diametral-clearance": 0.43 },
    notes: ["Loss of head and DE vibration 7.4. Both rings wiped, impeller eye rubbed. Fitted the insurance impeller, 2 rings, 2 seals."] });
  plant({ eq: eq["RWP-B"], type: "pump_seal", start: at("2026-04-09 07:05:00"), tech: "P-030", planted: "millwright_retires", hours: 14, sleeve: true, sleeveOd: 64.958, failure: "SEAL-LEAK", cause: "Sleeve scored under the seal face",
    notes: ["Seal leaking, sleeve scored. Sleeve read 64.958 at one point and 64.991 at the other side: 3 hours re-measuring and phoning around. It was oval, not undersize: measure at 3 points.", "Johan always did these. Nobody wrote down how."] });
  plant({ eq: eq["RWP-A"], type: "pump_overhaul", kind: "preventive", start: at("2026-05-21 07:15:00"), tech: "P-029", planted: "lifting_near_miss",
    notes: ["Upper casing swung toward the guard rail as it came off the dowels: the beam was rigged over the pump end. Stopped, re-rigged over the motor end. Rig the beam over the motor end first."] });
  plant({ eq: eq["HLP-C"], type: "pump_seal", start: at("2026-09-22 07:10:00"), tech: "P-031", planted: "sleeve_stockout_midstrip", sleeve: true, sleeveOd: 64.951, midStrip: "STK-4108", failure: "SEAL-LEAK", cause: "Sleeve scored under the seal face",
    notes: [`Shaft sleeve scored. No spare sleeve in stores although the system showed {gone}; pump left stripped for a week. Check stock before you strip the pump. Stripped with ${P["P-030"].name}.`] });
  plant({ eq: eq["15AA03-outlet"], type: "valve_cm", start: at("2026-06-08 08:30:00"), tech: "P-036", planted: "valve_actuator_no_spare", hours: 6, failure: "ACT-FAIL", cause: "Actuator motor winding burnt out",
    parts: [["STK-4501", 1]], emergency: { supplier: "riverside", lead: 21, late: 5 }, notes: ["Outlet valve will not stroke, actuator motor burnt out. No spare actuator on site: F03 out of service, outlet on the manual handwheel until the new one comes."] });
  plant({ eq: eq["BWP-B"], type: "pump_coupling", start: at("2026-10-02 07:30:00"), tech: "P-029", planted: "competency_lapse_late", failure: "VIB-HIGH", cause: "Coupling elements worn", parts: [["STK-4102", 1]], notes: ["Coupling elements worn, replaced. Aligned 0.04 mm."] });
  plant({ eq: eq["BLW-B"], type: "blower_cm", start: at("2026-10-06 07:30:00"), tech: "P-029", planted: "competency_lapse_late", failure: "BELT-WEAR", cause: "Belts stretched", parts: [["STK-4202", 1]], notes: ["Belts stretched past adjustment, new set fitted, deflection 10 mm."] });
  // repeated permit waits: seven generated correctives whose issuer was not on site (Saturday call-outs), on equipment no
  // other planted story touches
  const plantedEq = new Set(jobs.filter((j) => j.planted).map((j) => j.eq));
  const pw = jobs.filter((j) => j.kind === "corrective" && !j.name && !j.planted && !plantedEq.has(j.eq) && /^(pump_seal|pump_vibcm|blower_cm|clar_cm|valve_cm)$/.test(j.type) && j.start < T1 - 7 * DAY).sort((a, b) => a.start - b.start);
  for (let k = 0; k < 7; k++) {
    const j = pw[Math.floor((k + 0.5) * pw.length / 7)], d = new Date(j.start), sat = j.start + ((6 - d.getUTCDay() + 7) % 7) * DAY;
    Object.assign(j, { start: Math.min(sat, T1 - 3 * DAY), planted: "permit_waits", permitWait: rd(num(3.5, 8), 1), issuer: "P-010", issuerOff: true });
  }
  // ---- readings, failures and parts per job ----
  const FAIL = {
    pump_seal: ["SEAL-LEAK", ["Seal faces worn (normal wear)", "Seal ran dry on start-up after an outage", "O-rings hardened with age"], [5, 7.5]],
    pump_vibcm: ["VIB-HIGH", ["Misalignment or soft foot under the motor feet", "DE bearing wear", "Impeller imbalance or damage", "Cavitation from low suction head"], [4, 9]],
    pump_brg: ["BRG-TEMP", ["Over-greasing or wrong grease", "DE bearing wear", "Misalignment loading the bearing"], [3, 8]],
    pump_coupling: ["VIB-HIGH", ["Coupling elements worn"], [3, 5]],
    blower_cm: ["BELT-WEAR", ["Belt misalignment or wear", "Bearing wear", "Blocked inlet filter"], [2, 6]],
    dosing_cm: ["DOSE-LOW", ["Air in the suction line or loss of prime", "Worn check valve balls or seats", "Diaphragm failure"], [1.5, 4]],
    clar_cm: ["TORQUE-HIGH", ["Sludge blanket too high", "Obstruction on the scraper", "Slewing ring wear"], [2, 6]],
    valve_cm: ["ACT-FAIL", ["Actuator limit switch out of adjustment", "Actuator motor thermal trip on a binding valve", "Valve passing when closed", "Gland packing leak"], [2, 6]],
    gen_cm: ["GEN-START", ["Starter batteries at end of life"], [2, 3]]
  };
  const CAUSE_PARTS = { "DE bearing wear": [["STK-4105", 1], ["STK-4605", 1]], "Misalignment loading the bearing": [], "Coupling elements worn": [["STK-4102", 1]], "Belt misalignment or wear": [["STK-4202", 1]],
    "Bearing wear": [["STK-4206", 1]], "Blocked inlet filter": [["STK-4207", 1]], "Air in the suction line or loss of prime": [], "Worn check valve balls or seats": [["STK-4306", 1]], "Diaphragm failure": [["STK-4304", 1]],
    "Obstruction on the scraper": [["STK-4403", 1]], "Slewing ring wear": [["STK-4403", 1]], "Actuator limit switch out of adjustment": [["STK-4505", 1]], "Actuator motor thermal trip on a binding valve": [],
    "Starter batteries at end of life": [["STK-4606", 2]], "Gland packing leak": [["STK-4503", 1]] };
  const NOTE = {
    pump_insp: (a) => pick([`DE ${a["de-vibration"]} mm/s on duty. Coupling guard off: elements fine, alignment within 0.05 mm.`, "Soft foot checked at each motor foot, coupling ok, guard refitted.", "Running checks and coupling inspection. Bearings greased."]),
    pump_vib: (a) => pick([`DE ${a["de-vibration"]} mm/s, bearing ${a["de-bearing-temperature"]} °C. Running smooth.`, `Vib on the DE at ${a["de-vibration"]}, keep an eye. Grease ok.`, `Readings taken on duty. All normal, DE ${a["de-vibration"]}.`]),
    blower_pm: () => pick(["Belts checked and re-tensioned. Filter dP fine.", "Guard bolts tight again, soaked overnight. Belts ok.", "Belt deflection read with the tension gauge. Inlet filter cleaned."]),
    dosing_pm: () => pick(["Check valves cleaned, balls fine. Draw-down done.", "Suction ball worn, replaced kit. Primed and checked delivery by draw-down.", "Bled air at the high point of the suction line. Delivery ok."]),
    dosing_diaphragm: () => "Diaphragm replaced, hours reset. Delivery checked by draw-down, not from the table.",
    clar_pm: () => pick(["Gearbox oil changed, clean. Slewing ring tilt within limit.", "Oil a bit milky, changed oil and breather.", "Torque trend flat. Shear pins ok."]),
    valve_stroke: (a) => `Stroked from SCADA and local: ${a["stroke-time"]} s, seat ${a["seat-leakage"]}.${a["seat-leakage"] === "fail" ? " Raised for reseal." : ""}`,
    valve_reseal: () => pick(["Seat replaced, limit cams marked with paint and reset. Stroke and leak test passed.", "Re-packed the gland, stroke ok.", "Trim and seals replaced, positioner re-calibrated."]),
    gen_test: () => pick(["Test run 30 min on load. Started first time.", "Test run ok, battery voltage 25.6 V.", "Ran on test, small oil weep on the sump plug, tightened."]),
    filter_pm: () => pick(["Media depth fine, no mud balls. Nozzles ok.", "Some cracking along the wall; reported to process.", "Media topped up 50 mm."]),
    res_pm: () => "External inspection: roof hatches locked, vents clear, no cracks."
  };
  const pumpState = {};
  for (const e of pumps) pumpState[e.tag] = { ring: num(0.42, 0.5), sleeve: num(64.984, 64.996), bore: num(110.004, 110.018), t: T0 };
  const advance = (s, t) => { const months = Math.max(0, (t - s.t) / (30.4 * DAY)); s.ring += months * num(0.006, 0.011); s.sleeve -= months * num(0.0008, 0.0016); s.bore += months * num(0.0003, 0.0009); s.t = t; };
  const running = (s, high) => ({ "de-vibration": rd(high ? num(4.6, 7.5) : 1.4 + (s.ring - 0.4) * 5 + num(0, 0.8), 1), "de-bearing-temperature": Math.round(high ? num(72, 88) : num(55, 70)) });
  let johanNote = 0;
  for (const j of [...jobs].sort((a, b) => a.start - b.start)) {
    const e = j.eq, fail = FAIL[j.type] || (j.exe && j.kind === "corrective" ? FAIL.pump_vibcm : null);
    if (fail && !j.failure) { j.failure = fail[0]; j.cause = pick(fail[1]); }
    if (!j.hours) j.hours = rd(num(...(fail ? fail[2] : [8, 12])), 1); // the planted overhauls take an overhaul's hours
    if (j.cause && !j.parts.length && CAUSE_PARTS[j.cause]) j.parts = CAUSE_PARTS[j.cause].map((x) => [...x]);
    if (e.tpl === "centrifugal_pump") {
      const s = pumpState[e.tag];
      advance(s, j.start);
      if (j.forceRing) s.ring = j.forceRing;
      if (j.type === "pump_vib" || j.type === "pump_insp") j.asFound = running(s, false);
      else if (j.type === "pump_overhaul") {
        if (j.exe) [s.bore, s.sleeve, s.ring] = j.exe; // WaterOS's recorded readings (EXE-H01..H06)
        j.asFound = j.exe ? { "de-bore-diameter": j.exe[0], "sleeve-od": j.exe[1], "diametral-clearance": j.exe[2] }
          : { ...running(s, false), "de-bore-diameter": rd(s.bore, 3), "sleeve-od": rd(s.sleeve, 3), "diametral-clearance": rd(s.ring, 3) };
        const rings = j.ringQty ?? (s.ring > 0.58 ? 2 : 0), sleeves = s.sleeve < 64.972 || (!j.exe && chance(0.1)) ? 2 : 0;
        j.parts.push(["STK-4109", 2], ["STK-4114", 1], ["STK-4116", 1], ["STK-4601", 1]);
        if (rings) j.parts.push(["STK-4112", rings]);
        if (sleeves) { j.parts.push(["STK-4108", sleeves]); s.sleeve = num(64.992, 64.999); }
        if (chance(0.3)) j.parts.push(["STK-4105", 1], ["STK-4106", 1]);
        s.ring = j.ringLeft ?? (rings ? num(0.41, 0.45) : s.ring);
        if (j.buyRing) j.ringPoAfter = true;
        j.asLeft = j.exe ? { ...j.asFound } : { "de-vibration": rd(num(1.3, 2.4), 1), "sleeve-od": rd(s.sleeve, 3), "diametral-clearance": rd(s.ring, 3) };
        if (!j.planted) j.notes.unshift(`${j.cause ? `${j.cause}. ` : ""}Lifted the upper casing. Rings ${j.asFound["diametral-clearance"]}, sleeves ${j.asFound["sleeve-od"]}, bore ${j.asFound["de-bore-diameter"]}. ${rings ? "Replaced both rings." : "Rings in band."}${sleeves ? " Replaced both sleeves." : ""} New seals, gasket. Torqued and aligned.`);
      } else if (j.type === "pump_seal") {
        j.asFound = { ...running(s, false), "sleeve-od": rd(j.sleeveOd ?? s.sleeve, 3) };
        if (!j.parts.length) j.parts.push(["STK-4109", 1], ["STK-4116", 1]);
        if (j.sleeve || s.sleeve < 64.972) { if (!j.midStrip) j.parts.push(["STK-4108", 2]); s.sleeve = num(64.992, 64.999); }
        j.asLeft = { "de-vibration": rd(num(1.3, 2.4), 1), "sleeve-od": rd(s.sleeve, 3) };
        if (!j.notes.length) j.notes.push(pick(["Seal leaking on the NDE, faces worn. Replaced seal and O-rings.", "Replaced the leaking seal. Flush flow checked.", "Seal weeping, replaced. Sleeve fine."]));
      } else if (j.type === "pump_ring2") { j.parts.push(["STK-4112", 1], ["STK-4114", 1], ["STK-4116", 1]); j.asFound = { "diametral-clearance": rd(s.ring, 3) }; s.ring = 0.43; j.asLeft = { "diametral-clearance": 0.43 }; }
      else if (j.type === "pump_ringfail") s.ring = 0.43;
      else if (j.type === "pump_vibcm" || j.type === "pump_brg" || j.type === "pump_coupling") {
        if (!j.asFound) { j.asFound = running(s, true); j.asLeft = running(s, false); }
        if (!j.notes.length) j.notes.push(`${j.cause}. ${j.type === "pump_brg" ? "Bearing" : "DE vibration"} back in band after the work.`);
      }
      // every casing lift issues seals, a casing gasket, an O-ring kit and anti-seize (ruling 20)
      if (LIFT.test(j.type)) for (const code of ["STK-4109", "STK-4114", "STK-4116", "STK-4601"]) if (!j.parts.some(([c]) => c === code)) j.parts.push([code, 1]);
      if (j.tech === JOHAN && !j.exe) j.notes.push(JOHAN_NOTES[johanNote++ % JOHAN_NOTES.length]);
    } else if (j.type === "blower_pm") {
      e.belt = (e.belt ?? num(9, 10.5)) + num(0.8, 1.8);
      j.asFound = { "belt-deflection": rd(e.belt, 1) };
      if (e.belt > 12) { j.parts.push(["STK-4202", 1]); e.belt = num(8.5, 9.5); }
      j.parts.push(["STK-4207", 1]);
      j.asLeft = { "belt-deflection": rd(e.belt, 1) };
    } else if (j.type === "blower_brg") j.parts.push(["STK-4206", 1], ["STK-4605", 1]);
    else if (j.type === "dosing_pm") { j.asFound = { delivery: rd(num(110, 126), 1) }; j.asLeft = { delivery: rd(num(116, 124), 1) }; if (chance(0.5)) j.parts.push(["STK-4306", 1]); }
    else if (j.type === "dosing_diaphragm") { j.asFound = { "service-life": Math.round(num(6900, 8700)) }; j.asLeft = { "service-life": 0 }; j.parts.push(["STK-4304", 1]); }
    else if (j.type === "clar_pm") { j.asFound = { "drive-torque": Math.round(num(38, 76)) }; j.parts.push(["STK-4402", 2]); if (chance(0.3)) j.parts.push(["STK-4405", 1]); }
    else if (j.type === "valve_stroke") {
      const [lo, hi] = { butterfly: [30, 60], control: [15, 35], gate: [45, 90] }[e.kind];
      e.stroke = (e.stroke ?? num(lo + 2, (lo + hi) / 2)) + num(0, (hi - lo) * 0.15);
      j.asFound = { "stroke-time": Math.round(e.stroke), "seat-leakage": chance(0.12) ? "fail" : "pass" };
    } else if (j.type === "valve_reseal") {
      j.asFound = { "seat-leakage": chance(0.5) ? "fail" : "pass" }; j.asLeft = { "seat-leakage": "pass" }; e.stroke = undefined;
      j.parts.push([{ butterfly: "STK-4502", control: "STK-4504", gate: "STK-4503" }[e.kind], 1], ["STK-4505", 1]);
    }
    if (!j.notes.length && NOTE[j.type]) j.notes.push(NOTE[j.type](j.asFound || {}));
    if (!j.notes.length && j.cause) j.notes.push(`${j.cause}. Fixed and tested.`);
  }
  const PERMIT_KIND = (j) => (j.type.startsWith("dosing") ? "chemical" : j.type === "filter_pm" ? "confined_space" : j.type === "gen_cm" || j.type === "valve_cm" ? "electrical" : "general");
  const TITLE = {
    pump_vib: "6-monthly vibration survey", pump_insp: "planned inspection (running readings, coupling and alignment)", pump_overhaul: "annual overhaul (wear rings, sleeves, seals)", pump_seal: "mechanical seal leaking", pump_vibcm: "high DE vibration", pump_brg: "high DE bearing temperature",
    pump_ring2: "fit the second wear ring", pump_ringfail: "loss of head and high vibration", pump_coupling: "coupling elements worn", blower_pm: "quarterly inspection (belts, inlet filter)", blower_brg: "annual bearing service",
    blower_cm: "high vibration and belt squeal", dosing_pm: "quarterly check-valve service", dosing_diaphragm: "annual diaphragm replacement", dosing_cm: "low dose flow", clar_pm: "6-monthly gearbox oil and slewing ring inspection",
    clar_cm: "high drive torque", valve_stroke: "annual stroke test", valve_reseal: "3-yearly reseal", valve_cm: "valve fails to stroke", gen_test: "monthly test run", gen_cm: "failed to start on test",
    filter_pm: "annual media and underdrain inspection", res_pm: "annual reservoir inspection"
  };

  // ---- stock: a time-ordered ledger per product (ruling 10) ----
  const ledger = {}, onOrder = {};
  const ladd = (code, t, d) => { const L = (ledger[code] ??= []); let i = L.length; while (i > 0 && L[i - 1][0] > t) i--; L.splice(i, 0, [t, d]); };
  const onHand = (code, t) => (ledger[code] || []).reduce((s, [x, d]) => (x <= t ? s + d : s), 0);
  const headroom = (code, t) => { let run = onHand(code, t), min = run; for (const [x, d] of ledger[code] || []) if (x > t) { run += d; min = Math.min(min, run); } return min; };
  const pending = (code, t) => (onOrder[code] || []).filter((o) => o.t > t).reduce((s, o) => s + o.qty, 0);
  let inN = 0, outN = 0, poN = 0;
  const move = (o) => add("stock.move", { name: get("product.product", prod[o.code].id).name, reference: o.reference, origin: o.origin || false, product_id: prod[o.code].id, product_uom_qty: o.qty, quantity: (o.state || "done") === "done" ? o.qty : 0,
    location_id: o.from, location_dest_id: o.to, date: dt(o.t), state: o.state || "done", x_request_id: o.request || false, purchase_line_id: o.line || false, price_unit: prod[o.code].price, x_note: o.note || false });
  for (const p of Object.values(prod)) if (p.open) { move({ code: p.code, qty: p.open, from: LOC.adjust, to: p.loc, t: T0, reference: `Opening inventory ${START}` }); ladd(p.code, T0, p.open); }
  const buyer = P["P-004"].uid;
  const buy = (code, qty, t, o = {}) => {
    const p = prod[code], lead = o.lead ?? p.lead, late = o.late ?? (chance(0.22) ? int(2, 12) : 0), rcv = t + (lead + late) * DAY;
    const name = `P${String(++poN).padStart(5, "0")}`, sup = partner[o.supplier || p.seller], price = rd(p.price * (o.emergency ? 1.35 : 1), 2);
    const poId = add("purchase.order", { name, partner_id: sup, user_id: buyer, date_order: dt(t), date_planned: dt(t + lead * DAY), x_received_date: rcv <= T1 ? dt(rcv) : false,
      state: rcv <= T1 ? "done" : "purchase", receipt_status: rcv <= T1 ? "full" : "pending", origin: o.origin || `OP/${code}`, order_line: [], amount_untaxed: rd(price * qty, 2), amount_total: rd(price * qty * 1.15, 2),
      x_lead_days: lead, x_late_days: rcv <= T1 ? late : false, x_emergency: !!o.emergency, x_request_id: o.request || false, x_planted: o.planted || false, notes: o.note || false });
    const line = add("purchase.order.line", { order_id: poId, product_id: p.id, name: get("product.product", p.id).name, product_qty: qty, qty_received: rcv <= T1 ? qty : 0, price_unit: price, price_subtotal: rd(price * qty, 2), date_planned: dt(t + lead * DAY) });
    get("purchase.order", poId).order_line.push(line);
    if (rcv <= T1) { move({ code, qty, from: LOC.vendor, to: p.loc, t: rcv, reference: `WH/IN/${String(++inN).padStart(5, "0")}`, origin: name, line }); ladd(code, rcv, qty); }
    else move({ code, qty, from: LOC.vendor, to: p.loc, t: rcv, reference: `WH/IN/${String(++inN).padStart(5, "0")}`, origin: name, line, state: "assigned" });
    (onOrder[code] ??= []).push({ t: rcv, qty, name });
    return rcv;
  };
  // planned work is kitted ahead: a short kit gets a normal PO placed to land 3 days before the job (ruling 21)
  const ensure = (code, qty, t) => {
    const short = qty - headroom(code, t);
    if (short <= 0) return t;
    const p = prod[code], when = Math.max(T0 + HOUR, t - (p.lead + 3) * DAY);
    return buy(code, Math.max(short, p.max - onHand(code, when) - pending(code, when)), when, { late: 0 }) + HOUR;
  };
  const reorder = (code, t) => {
    const p = prod[code], proj = onHand(code, t) + pending(code, t);
    const when = t + rd(num(0.5, 2), 2) * DAY;
    if (p.max > 0 && proj <= p.min && when <= T1) buy(code, p.max - proj, when);
  };

  // ---- run the jobs in time order: stages, permits, parts, records ----
  const elapsed = (h) => (h <= 10 ? h : h + 14 * Math.floor(h / 10)) * HOUR;
  const daySup = (t) => ["P-008", "P-009", "P-010", "P-011"][Math.floor(t / DAY) % 4];
  const operators = pool(["process_controller"]).map((p) => p.pid);
  let mrN = 0, ptwN = 1000;
  for (const j of [...jobs].sort((a, b) => a.start - b.start || (a.name || "").localeCompare(b.name || ""))) {
    const e = j.eq, fx = j.fixed;
    const cancelled = !fx && !j.planted && j.kind === "preventive" && chance(0.03);
    // every job but an unplanted breakdown has its kit ahead; a generated PM moves to the kit's arrival
    if (!cancelled && j.start <= T1 && !(fx && fx.state !== "closed") && (j.kind === "preventive" || j.planted || fx)) {
      let ready = j.start;
      for (const [code, qty] of j.parts) if (code !== j.midStrip && !j.emergency) ready = Math.max(ready, ensure(code, qty, j.start));
      if (j.midStrip) ensure(j.midStrip, 2, j.start); // the system shows sleeves on the shelf
      if (ready > j.start && !fx && !j.planted) { j.start = workHour(Math.ceil(ready / DAY) * DAY); fitTech(j); }
    }
    const S0 = j.start;
    const corrective = j.kind === "corrective", lead = corrective ? num(2, 40) * HOUR : num(10, 21) * DAY;
    let requested = Math.max(S0 - lead, T0 + HOUR); // the window opens on ${START}; older PMs were raised before it
    if (fx) requested = Math.min(at(fx.planned) + 8 * HOUR, S0 - 6 * HOUR, T1 - 9 * DAY) - num(1, 5) * DAY;
    if (requested > T1) continue; // not yet raised at the clock
    const plannedAt = fx ? Math.min(at(fx.planned) + 6 * HOUR, S0 - HOUR, T1 - 6 * DAY) : requested + num(0.5, 0.85) * (S0 - requested);
    const approved = requested + num(0.1, 0.9) * (plannedAt - requested);
    const intrusive = INTRUSIVE.test(j.type);
    const open = fx ? fx.state === "open" : S0 > T1;
    const inProgressFixed = fx && fx.state === "in_progress";
    const name = j.name || `MR/${new Date(S0).getUTCFullYear()}/${String(++mrN).padStart(4, "0")}`;
    const id = add("maintenance.request", {
      name, x_subject: j.title || `${e.tag}: ${TITLE[j.type]}`, description: j.title || `${e.name}: ${TITLE[j.type]}`, maintenance_type: j.kind, equipment_id: e.id, category_id: cat[e.tpl],
      maintenance_team_id: get("maintenance.equipment", e.id).maintenance_team_id, stage_id: false, priority: { P1: "3", P2: "2", P3: "1", P4: "0" }[j.priority] || (corrective ? "2" : "1"),
      user_id: techUid(j.tech), owner_user_id: corrective ? P[pick(operators)].uid : buyer, request_date: ymd(requested), schedule_date: dt(S0), close_date: false, duration: 0,
      x_requested_at: dt(requested), x_approved_at: approved <= T1 ? dt(approved) : false, x_planned_at: plannedAt <= T1 ? dt(plannedAt) : false, x_permit_issued_at: false, x_started_at: false, x_done_at: false, x_cancelled_at: false,
      x_job_type: j.type, x_as_found: false, x_as_left: false, x_failure_code: j.failure || false, x_root_cause: j.cause || false, x_parts_used: [], x_tech_notes: false,
      x_permit_ref: false, x_permit_id: false, x_downtime_h: 0, x_parts_wait_h: 0, x_planted: j.planted || false
    });
    const rec = get("maintenance.request", id); // the stored record: everything below updates it in place
    if (cancelled) { Object.assign(rec, { stage_id: stage.Cancelled, x_cancelled_at: dt(Math.min(plannedAt + DAY, T1)), x_planned_at: false, x_tech_notes: pick(["Cancelled: plant could not be released.", "Cancelled: combined with the next outage."]) }); continue; }
    if (open && !inProgressFixed) { rec.stage_id = rec.x_planned_at ? stage.Planned : rec.x_approved_at ? stage.Approved : stage["New Request"]; j.reserve = id; continue; }
    // permit
    let started = S0 + num(0, 0.3) * HOUR, permit = null;
    if (intrusive) {
      const wait = j.permitWait ?? num(0.2, 1.3), issued = S0 + wait * HOUR, receiver = j.tech, issuer = j.issuer || (j.type === "filter_pm" ? "P-040" : daySup(S0));
      started = issued + num(0.1, 0.3) * HOUR;
      const isos = e.iso.filter((p) => !(j.noFlushIso && /seal-flush/i.test(p.point)));
      permit = { name: j.name === "WO-26042" ? "PTW-0391" : `PTW-${++ptwN}`, kind: PERMIT_KIND(j), equipment_id: e.id, request_id: id, x_requested_at: dt(S0), issued_at: dt(issued), closed_at: false, state: "issued",
        issuer_id: P[issuer].emp, receiver_id: P[receiver].emp, x_wait_h: rd(wait, 1), x_issuer_on_site: !j.issuerOff,
        isolations: isos.map((p, k) => ({ ...p, lock_no: `L-${String(100 + ((e.id * 7 + k) % 300)).padStart(3, "0")}`, applied_by_id: P[issuer].emp, verified: true })),
        x_note: j.issuerOff ? "Issuer not on site (Saturday call-out); receiver waited at the plant." : false, x_planted: ["permit_waits", "loto_near_miss_flush", "competency_lapse_late"].includes(j.planted) ? j.planted : false };
      rec.x_permit_issued_at = dt(issued);
    }
    if (inProgressFixed) started = Math.max(started, S0 + HOUR);
    rec.x_started_at = dt(started);
    // parts, issued at the start (a mid-strip find two hours in)
    let ready = started;
    const issue = (code, qty, t) => {
      if (fx) qty = Math.min(qty, Math.max(0, headroom(code, t))); // WaterOS's dates are fixed: issue what there was
      if (!qty) return;
      if (headroom(code, t) >= qty) {
        rec.x_parts_used.push(move({ code, qty, from: prod[code].loc, to: LOC.maint, t, reference: `WH/OUT/${String(++outN).padStart(5, "0")}`, origin: name, request: id })); ladd(code, t, -qty);
      } else {
        // a breakdown short of parts waits for the open order if it lands before an emergency order would
        const em = j.emergency || (j.midStrip ? { supplier: "vaal", lead: 5, late: 2 } : {}), forced = j.emergency || j.midStrip === code;
        const emLead = em.lead ?? Math.max(2, Math.round(prod[code].lead * 0.5));
        const due = forced ? null : (onOrder[code] || []).filter((o) => o.t > t && o.t <= T1).sort((a, b) => a.t - b.t).find((o) => headroom(code, o.t) >= qty);
        let rcv, po;
        if (due && due.t <= t + 2 * HOUR + emLead * DAY) [rcv, po] = [due.t, due.name];
        else {
          rcv = buy(code, qty + Math.max(0, prod[code].min), t + 2 * HOUR, { emergency: true, request: id, origin: name, planted: forced ? j.planted : false, supplier: em.supplier, lead: emLead, late: em.late });
          po = `P${String(poN).padStart(5, "0")}`;
        }
        if (rcv + HOUR <= T1) { rec.x_parts_used.push(move({ code, qty, from: prod[code].loc, to: LOC.maint, t: rcv + HOUR, reference: `WH/OUT/${String(++outN).padStart(5, "0")}`, origin: name, request: id })); ladd(code, rcv + HOUR, -qty); }
        if (!j.planted) j.notes.push(`No ${get("product.product", prod[code].id).name} in stores: ${po === due?.name ? "waited for the open order" : "emergency order"} ${po}, ${e.tag} out of service until it came.`);
        ready = Math.max(ready, rcv + HOUR);
      }
      reorder(code, t);
    };
    if (inProgressFixed) j.reserve = id;
    else {
      for (const [code, qty] of j.parts) issue(code, qty, started);
      if (j.midStrip) {
        const t = started + 2 * HOUR, gone = Math.max(0, Math.min(onHand(j.midStrip, t), headroom(j.midStrip, t)));
        j.notes = j.notes.map((n) => n.replace("{gone}", gone));
        if (gone) { move({ code: j.midStrip, qty: gone, from: prod[j.midStrip].loc, to: LOC.adjust, t, reference: `Cycle count ${prod[j.midStrip].bin}`, note: `Bin ${prod[j.midStrip].bin} found empty during the ${e.tag} strip; system showed ${gone}` }); ladd(j.midStrip, t, -gone); }
        issue(j.midStrip, 2, t + HOUR);
      }
    }
    // close-out
    let done = ready > started ? ready + elapsed(j.hours * 0.6) : started + elapsed(j.hours);
    if (fx && fx.closed) done = Math.min(Math.max(done, started + j.hours * HOUR), at(fx.closed) + 23.5 * HOUR);
    rec.x_parts_wait_h = ready > started ? rd((ready - started) / HOUR, 1) : 0;
    rec.duration = j.hours;
    rec.x_as_found = j.asFound;
    rec.x_tech_notes = j.notes.join("\n") || false;
    if (permit) { rec.x_permit_ref = permit.name; rec.x_permit_id = add("x_permit", permit); }
    if (inProgressFixed || done > T1) { rec.stage_id = stage["In Progress"]; continue; }
    Object.assign(rec, { stage_id: stage.Done, x_done_at: dt(done), close_date: ymd(done), x_as_left: j.asLeft, x_downtime_h: intrusive ? rd((done - S0) / HOUR, 1) : 0 });
    if (permit) Object.assign(get("x_permit", rec.x_permit_id), { closed_at: dt(done + 0.25 * HOUR), state: "closed" });
    if (j.ringPoAfter) buy("STK-4112", 1, done + DAY, { lead: 35, late: 0, planted: "wrong_wear_ring_qty", origin: name, request: id, note: "Quantity from BOM rev 2: 1 wear ring per pump" });
  }
  // WaterOS's open isolation on RWP-C (PTW-0412)
  add("x_permit", { name: "PTW-0412", kind: "general", equipment_id: eq["RWP-C"].id, request_id: false, x_requested_at: "2026-10-14 07:10:00", issued_at: "2026-10-14 07:30:00", closed_at: false, state: "issued",
    issuer_id: P["P-008"].emp, receiver_id: P["P-031"].emp, x_wait_h: 0.3, x_issuer_on_site: true, isolations: [{ point: "MCC-1 feeder 7", type: "electrical", lock_no: "L-007", applied_by_id: P["P-031"].emp, verified: true }], x_note: false, x_planted: false });
  // reservations for open and in-progress work, against what is on the shelf
  const reserved = {};
  for (const j of jobs.filter((x) => x.reserve).sort((a, b) => a.start - b.start)) for (const [code, qty] of j.parts) {
    const q = Math.min(qty, onHand(code, T1) - (reserved[code] || 0));
    if (q <= 0) continue;
    reserved[code] = (reserved[code] || 0) + q;
    get("maintenance.request", j.reserve).x_parts_used.push(move({ code, qty: q, from: prod[code].loc, to: LOC.maint, t: Math.max(j.start, T1), reference: `WH/OUT/${String(++outN).padStart(5, "0")}`, origin: get("maintenance.request", j.reserve).name, request: j.reserve, state: "assigned" }));
  }
  for (const p of Object.values(prod)) add("stock.quant", { product_id: p.id, location_id: p.loc, quantity: onHand(p.code, T1), reserved_quantity: reserved[p.code] || 0, in_date: dt(T0) });
  // ---- HSE events ----
  const reqOf = (key) => models["maintenance.request"].records.filter((x) => x.x_planted === key);
  let hseN = 0;
  const hse = (o) => { const d = o.date.slice(0, 4); return add("x_hse.event", { name: `HSE-${d}-${String(++hseN).padStart(3, "0")}`, state: "closed", equipment_id: false, request_id: false, employee_id: false, x_planted: false, ...o }); };
  const loto = reqOf("loto_near_miss_flush")[0], lift = models["maintenance.request"].records.find((x) => x.x_planted === "lifting_near_miss");
  hse({ date: loto.x_started_at, category: "near_miss", severity: "high", equipment_id: loto.equipment_id, request_id: loto.id, reported_by_id: P["P-031"].emp, employee_id: P["P-031"].emp, x_planted: "loto_near_miss_flush",
    description: "On releasing the HLP-A seal cover, seal-flush water at line pressure (about 3 bar) sprayed the fitter's face shield. The seal-flush supply valve was open: it was not on the permit's isolation list.",
    root_cause: "Isolation list written from memory; no equipment-specific isolation list; the seal flush is a separate pressure source.", corrective_action: "Equipment isolation lists issued for every pump, with the seal flush and SCADA auto-start inhibit on each." });
  hse({ date: lift.x_started_at, category: "near_miss", severity: "high", equipment_id: lift.equipment_id, request_id: lift.id, reported_by_id: P["P-029"].emp, employee_id: P["P-029"].emp, x_planted: "lifting_near_miss",
    description: "While lifting the upper casing of RWP-A (410 kg) the load swung toward the guard rail as it came off the dowels. The lifting beam had been rigged over the pump end. No contact, nobody under the load.",
    root_cause: "SOP rev C step 6 said 'withdraw the back pull-out unit' and gave no rigging order; the motor-end-first practice was never written down.", corrective_action: "SOP rev D: lift the upper casing with the beam rigged over the motor end first; lifting masses added." });
  hse({ date: "2026-10-09 10:20:00", category: "competency", severity: "low", reported_by_id: P["P-040"].emp, employee_id: P["P-029"].emp, x_planted: "competency_lapse_late", request_id: reqOf("competency_lapse_late")[0].id,
    description: "Permit audit found the millwright trade certificate of the receiver on two jobs (BWP-B coupling, BLW-B belts) expired on 2026-09-30. Both jobs were signed off after expiry.",
    root_cause: "No expiry check when assigning work or issuing permits; the reminder went to a shared mailbox.", corrective_action: "Re-test booked; competency checked at assignment." });
  const hseMore = [
    ["2025-05-14 10:05:00", "first_aid", "low", "HLP-D", "Slip on the wet floor of the high-lift pump house beside a weeping gland; bruised knee.", "Housekeeping; gland leak not reported."],
    ["2025-07-02 13:40:00", "first_aid", "low", "DP-1", "Coagulant splash on the forearm while breaking the dosing head joint; rinsed at the safety shower.", "Line not fully depressurised before opening."],
    ["2025-08-21 09:15:00", "near_miss", "medium", "CHL-B", "Chlorine leak alarm at drum change, 2 ppm at the detector; area evacuated, valve re-seated.", "Drum valve gasket not replaced."],
    ["2025-10-08 11:30:00", "first_aid", "low", "BWP-A", "Hand laceration on the coupling guard's sharp edge.", "Damaged guard edge not dressed."],
    ["2025-12-15 15:10:00", "near_miss", "medium", "CL-2", "Spanner dropped from the clarifier bridge to the walkway below.", "No tool lanyard on the bridge."],
    ["2026-02-04 07:55:00", "near_miss", "low", null, "Delivery truck reversed toward a pedestrian at the stores gate.", "No banksman for deliveries."],
    ["2026-04-28 14:25:00", "property_damage", "low", "BLW-A", "Blower belt guard bent when dropped during removal.", "Guard removed single-handed."],
    ["2026-06-30 08:40:00", "near_miss", "medium", "15AA05-drain", "Fitter stepped back toward an open filter bay with the handrail removed.", "Barrier not replaced after the reseal."],
    ["2026-08-19 12:00:00", "environmental", "low", "SLP-A", "Sludge spill of about 200 L at the sludge pump during a seal change; contained in the bund.", "Suction valve passing."],
    ["2026-09-03 10:10:00", "near_miss", "medium", "MCC", "MCC-2 panel door found open and unattended during fault finding.", "Two-person rule not followed."]
  ];
  for (const [date, category, severity, tag, description, root_cause] of hseMore)
    hse({ date, category, severity, equipment_id: tag && eq[tag] ? eq[tag].id : false, reported_by_id: P[pick(["P-040", "P-008", "P-009", "P-010", "P-011"])].emp, description, root_cause, corrective_action: "Toolbox talk held; action closed by the safety officer." });
  for (const ev of models["x_hse.event"].records.filter((x) => x.x_planted))
    doc({ name: `Investigation report ${ev.name}: ${ev.category.replace("_", " ")}`, folder_id: folder.Investigations, x_kind: "INVESTIGATION", x_min_access: "supervisor", x_effective_date: ev.date.slice(0, 10),
      x_body: [`Event: ${ev.description}`, `Root cause: ${ev.root_cause}`, `Action: ${ev.corrective_action}`].join("\n") });

  // ---- lifting register (Phase G2): beams, chain blocks and slings by zone or equipment, with their load-test
  // certificates. Its own stream, defined last, so no earlier draw or id moves. Readable at every access level, like
  // the equipment; WaterOS prunes it by zone.
  const lr = mulberry32(seed + 0x11f7), certNo = () => `LEC-${2024 + Math.floor(lr() * 3)}-${1000 + Math.floor(lr() * 9000)}`;
  def("x_lifting.equipment", { equipment_id: m2o("maintenance.equipment") }, { types: { x_kind: ["beam", "chain_block", "sling"], x_swl_t: "float" } });
  for (const [name, x_tag, x_kind, x_swl_t, x_zone, tag, cert, x_cert_expiry] of [
    ["High-lift pump house lifting beam", "LB-Z07-01", "beam", 2, "Z07", null, true, "2027-03-31"], // SOP rev D step 6: beam SWL 2 t, in date
    ["Raw-water pump house lifting beam", "LB-Z01-01", "beam", 2, "Z01", null, true, "2027-05-31"],
    ["High-lift pump house chain block", "CB-Z07-01", "chain_block", 2, "Z07", null, true, "2027-03-31"],
    ["Backwash pump chain block", "CB-Z05-01", "chain_block", 1, "Z05", null, true, "2026-08-31"], // lapsed before the clock
    ["Sludge pump round sling", "SL-Z08-01", "sling", 1, "Z08", "SLP-A", false, false] // no certificate on file
  ]) add("x_lifting.equipment", { name, x_tag, x_kind, x_swl_t, x_zone, equipment_id: tag ? eq[tag].id : false, x_cert_no: cert ? certNo() : false, x_cert_expiry });

  // each isolation line has an id and the time it was applied (its permit's issue), as Odoo's lines do (G1b review 5);
  // numbered in record order, no draw, so nothing else moves
  let line = 0;
  for (const p of models.x_permit.records) p.isolations = (p.isolations || []).map((i) => ({ ...i, id: ++line, applied_at: p.issued_at || p.x_requested_at }));
  // create_date / write_date: the record's first and last timestamps up to the clock (rulings 3, 22)
  const NOW = `${END} 23:59:59`, DT = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;
  for (const m of Object.values(models)) for (const rec of m.records) {
    const ts = Object.values(rec).filter((v) => typeof v === "string" && DT.test(v) && v <= NOW).sort();
    rec.create_date = ts[0] || `${START} 00:00:00`;
    rec.write_date = ts.at(-1) || rec.create_date;
  }
  return { db: "riverbend", now: NOW, models };
}
