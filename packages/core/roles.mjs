// People as roles and records as clearance levels, shared by the harness and the modules.
import { CLEARANCES, rank } from "./ontology.mjs";

// A person as a label: their role, never a name or id (Phase E ruling 6); null for anything else
export const roleOf = (ont, id) => { const p = id && ont.get(id); return ["Person", "Participant"].includes(p?.type) ? String(p.role || p.label || p.type).replace(/_/g, " ") : null; };
// a record limited to named people is in no one's view without an id; it counts at the manager's level, as before (Phase D review 1)
export const neededLevel = (ont, id) => CLEARANCES.find((clearance) => ont.view({ id: null, clearance }).get(id)) ?? (Array.isArray(ont.get(id)?.audience) ? "manager" : null); // an empty audience too (review 2, M-2)
// a procedure is read at the lowest level of itself and its template's assets (Phase E review 1, C1)
export const procedureLevel = (ont, pr) => [pr.id, ...ont.list("Asset", (a) => a.template === pr.template).map((a) => a.id)].map((id) => neededLevel(ont, id)).reduce((a, c) => (rank(c) < rank(a) ? c : a));
