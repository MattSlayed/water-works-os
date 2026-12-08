// The records an answer rests on, for the Ask page: each citation's status (from the project indicators the viewer can
// see), what it says, and its dates for the timeline. Read through ont.view, so a record the viewer cannot see never shows.
import { projectIndicators } from "./project-indicators.mjs";
import { rank } from "@novatek/core/ontology.mjs";

const RANK = { red: 3, amber: 2, green: 1, none: 0 };
const SEVERITY = { high: "red", medium: "amber", low: "green" };
const worst = (xs) => xs.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), "none");
const day = (t) => (t ? String(t).slice(0, 10) : null);

function titleOf(o) {
  if (o.type === "Permit") return `${o.kind ? o.kind[0].toUpperCase() + o.kind.slice(1) : "Work"} permit`;
  return o.title || o.name || o.criterion || o.heading || o.type;
}

function datesOf(view, o, now) {
  const today = day(now);
  const out = [];
  const add = (at, label, done, status) => { if (day(at)) out.push({ at: day(at), label, done: !!done, ...(status && { status }) }); };
  // a milestone is rated on its own (confirmed, overdue, to come), not by the project's worst area
  if (o.type === "Project") for (const m of o.milestones || []) add(m.due, `${m.id} ${m.title}`, m.confirmedAt, m.confirmedAt ? "green" : m.due < today ? "amber" : "none");
  if (o.type === "Permit") { add(o.opened, "Opened", true); const gone = o.expires && o.expires < now; add(o.expires, gone ? "Expired" : "Expires", gone); }
  if (o.type === "Requirement") {
    // a met requirement's date is when its evidence lapses; an unmet one's is when it falls due
    const valid = view.links(o.id, { rel: "EVIDENCES", dir: "in" }).map((l) => view.get(l.from)?.validTo).filter((v) => v && v >= today).sort().pop();
    if (valid) add(valid, "Evidence lapses", false); else add(o.dueBy, day(o.dueBy) < today ? "Overdue" : "Due", false);
  }
  if (o.type === "Alert") add(o.at, "Raised", true);
  if (o.type === "Document") { add(o.at, o.kind === "progress-report" ? "Report" : "Dated", true); add(o.validTo, o.validTo < today ? "Lapsed" : "Valid to", o.validTo < today); }
  if (o.type === "Chunk") add(view.get(o.documentId)?.at, "Report", true);
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

export function answerEvidence(ont, tel, viewer, citations = []) {
  if (!citations.length) return [];
  const view = ont.view(viewer), now = tel.now();
  // cite -> the indicator items resting on it, across every live project the viewer can see
  const byCite = new Map(), projects = new Map();
  for (const p of view.list("Project", (x) => x.state !== "closed")) {
    const ind = projectIndicators(ont, tel, viewer, p.id);
    if (!ind) continue;
    projects.set(p.id, ind);
    for (const [area, a] of Object.entries(ind.areas)) for (const i of a.items) {
      if (i.cite === p.id) continue; // people and capacity items cite the project; it is rated as a whole below
      byCite.set(i.cite, [...(byCite.get(i.cite) || []), { ...i, area }]);
    }
  }
  return citations.map((c, k) => {
    const id = String(c.id).split(/[@#]/)[0], o = view.get(id), [from, to] = (String(c.id).split("@")[1] || "").split("..");
    // a windowed sensor cite is dated by its window (D-5)
    const dates = o ? [...datesOf(view, o, now), ...(from && to ? [{ at: day(from), label: "Window from", done: true }, { at: day(to), label: "Window to", done: true }] : [])] : [];
    const base = { n: k + 1, id: c.id, type: o?.type || "Record", title: o ? titleOf(o) : c.label || c.id, status: "none", note: "", area: null, dates };
    if (!o) return base;
    const ind = projects.get(id);
    if (ind) {
      const m = ind.header.milestones;
      return { ...base, status: worst(Object.values(ind.areas).map((a) => a.status)), note: `${m.confirmed} of ${m.total} milestones confirmed${m.overdue.length ? `, ${m.overdue.length} overdue` : ""}` };
    }
    const items = byCite.get(id) || [];
    if (items.length) {
      const top = items.reduce((a, b) => (RANK[b.status] > RANK[a.status] ? b : a));
      return { ...base, status: top.status, note: top.text, area: top.area };
    }
    if (o.type === "Alert") return { ...base, status: SEVERITY[o.severity] || "none", note: `${o.severity} alert, ${o.state}` };
    // a sensor is rated by its latest reading against its alarm band: red outside it, green inside (D-5)
    const l = o.type === "Sensor" && (o.alarmHi != null || o.alarmLo != null) ? tel.latest(id) : null;
    if (l) {
      const out = (o.alarmHi != null && l.value > o.alarmHi) || (o.alarmLo != null && l.value < o.alarmLo);
      const band = [o.alarmLo != null && `below ${o.alarmLo}`, o.alarmHi != null && `above ${o.alarmHi}`].filter(Boolean).join(" or ");
      return { ...base, status: out ? "red" : "green", note: `${l.value}${o.unit ? ` ${o.unit}` : ""}, alarm ${band}` };
    }
    return base;
  });
}

// Every answer goes back into the KG, linked to what it cites. It never stores the question (a question can name a
// person). It is kept at the asker's own level, never above what they could see, so they can open it again (fix wave 2,
// U1). An answer that may quote a private record (any Claude answer, which reads through the asker's tools, or one citing
// a record with an audience) is, below manager, for the asker and the people in every audience it read: their id goes in
// its audience, so a peer at the same level does not read it. One resting on a record seen only by grant is the asker's.
// The audience a stored Claude output keeps: everyone in every audience of the records it read or cites (a chat, a
// job, an Issue, an earlier answer), so no one outside any of them reads it, nor a nobody (board) reader; [] leaves a
// manager with an id only; null when it read nothing private (G1a review, C1 and C2)
export const audienceOf = (ont, ids) => {
  const all = [...new Set(ids.map((id) => String(id).split(/[@#]/)[0]))]// a chat, message or job with no audience counts as [] (review 2, M-c)
    .map((id) => { const o = ont.get(id); return o?.audience ?? (["Channel", "Message", "Execution"].includes(o?.type) ? [] : undefined); }).filter(Array.isArray);
  return all.length ? all.reduce((a, b) => a.filter((x) => b.includes(x))) : null;
};
export function writeAnswer(ont, viewer, { answer, citations, model, audience = null, read = [] }, at) {
  const ids = [...new Set(citations.map((c) => String(c.id).split(/[@#]/)[0]))].filter((id) => ont.get(id));
  const byRight = ont.view(viewer, { grants: false });
  // a grant lifts a zone for the asker alone, so an answer resting on a record read or cited only by grant is the
  // asker's alone: a peer in a shared audience may not see that zone (U1 fix round 1)
  const byGrant = [...read.map((id) => String(id).split(/[@#]/)[0]), ...ids].some((id) => ont.get(id) && !byRight.get(id));
  const quotesPrivate = !!model || ids.some((id) => ont.get(id).audience);
  const minClearance = viewer.clearance;
  if (byGrant) audience = [viewer.id];
  else if (quotesPrivate && rank(viewer.clearance) < rank("manager")) audience = [...new Set([...(audience || []), viewer.id])];
  // the next number after the highest kept: a removed newest answer's number is used again (an older removed one's never)
  const n = Math.max(0, ...ont.list("Answer").map((x) => Number(x.id.slice(4)) || 0)) + 1;
  const a = ont.upsert({ id: `ANS-${n}`, type: "Answer", at, minClearance, by: "Site Agent", model, answer, citations, audience }); // null too: a stored answer always says it was checked (review 2, M-d)
  for (const id of ids) ont.link(a.id, "CITES", id);
  return a;
}
