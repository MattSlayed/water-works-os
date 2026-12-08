// Rollups (floor story design §4, product owner ruling 1): "Z07 today" or "Riverbend today" at one clearance level, by
// asset: the topics captured and the counts of captures, verified notes and open cases. Built only from what a nobody
// at that level may see, and topics only: no person id, no name, no question text. Derived and rebuildable, so it is
// written directly, one id per place, level and day, upserted on every rebuild.
import { searchWords } from "@novatek/core/ontology.mjs";
import { unnamer, verifiedNow, withholder } from "@novatek/core/kg/privacy.mjs";

const live = (n) => !["withdrawn", "merged"].includes(n.state) && n.status !== "deprecated"; // a merged duplicate counts once, in the note it went into
const OPEN_CASE = (i) => !["done", "dropped", "withdrawn"].includes(i.state);

export function buildRollups(ont, { at, levels = ["operator", "supervisor", "manager"], audit = null }) {
  const day = String(at).slice(0, 10), un = unnamer(ont), made = [];
  // topics only from verified notes: a rollup is open to every role, and a candidate or unverified note is a past job's to an
  // outside viewer without job history (R2, review fix round 1); the counts still include them
  for (const level of levels) {
    const view = ont.view({ id: null, clearance: level }), w = withholder(ont, view);
    // a cluster label (the dream's) when the note has one, else its first five significant words, with any name, and any object
    // above this level, withheld first: the stored words are stemmed, so a withhold at read time could not match them
    const topicOf = (n) => (typeof n.topic === "string" && n.topic ? un(w(n.topic)) : searchWords(un(w(String(n.text ?? "")))).filter((x) => x !== "withheld").slice(0, 5).join(" "));
    const itemOf = (a) => {
      const notes = view.list("KnowledgeNote", (n) => n.assetId === a.id && live(n)), cases = view.list("Issue", (i) => i.assetId === a.id && OPEN_CASE(i));
      return { assetId: a.id, topics: [...new Set(notes.filter(verifiedNow).map(topicOf).filter(Boolean))], captures: notes.filter((n) => n.source === "capture").length,
        verified: notes.filter(verifiedNow).length, cases: cases.length, cites: [...notes, ...cases].map((o) => o.id) };
    };
    const items = view.list("Asset").map(itemOf).filter((i) => i.cites.length);
    const places = [{ kind: "site", o: view.get("SITE-RB"), items }, ...view.list("Zone").map((z) => ({ kind: "zone", o: z, items: items.filter((i) => ont.get(i.assetId).zoneId === z.id) }))];
    for (const { kind, o, items: its } of places) {
      if (!o) continue;
      const id = `ROL-${level}-${o.id}-${day}`;
      if (!its.length && !ont.get(id)) continue; // an empty place gets no rollup, unless today's had something that has since gone
      const tagOf = (i) => ont.get(i.assetId).positionTag || i.assetId;
      ont.upsert({ id, type: "Rollup", place: { kind, id: o.id }, level, minClearance: level, at, title: `${o.name} today`,
        text: its.map((i) => `${tagOf(i)}: ${i.topics.join("; ") || "no topics"} (${i.captures} captures, ${i.verified} verified, ${i.cases} cases)`).join("\n"), items: its });
      made.push(id);
    }
  }
  if (audit) audit.append({ actor: "SYSTEM", actorKind: "system", action: "build_rollups", outcome: "done", objects: made });
  return made;
}

// A rollup is rebuilt the moment anything it cites (a note, a case, an item's asset) changes or goes, so a clearance raised,
// a note withdrawn or a case closed never lingers in a stored rollup's topics, text or embedding (review fix round 3).
// shortcut: an object only named inside a cited note's words is not tracked, so raising that object's clearance waits for the
// next rebuild; track mentioned ids here if objects' clearances start moving after capture.
export function keepRollupsFresh(ont) {
  const cited = new Map(); // object id -> ids of the rollups citing it; a stale entry costs one extra rebuild, nothing more
  const track = (r) => r?.type === "Rollup" && (r.items || []).forEach((i) => [i.assetId, ...i.cites].forEach((c) => (cited.get(c) || cited.set(c, new Set()).get(c)).add(r.id)));
  ont.list("Rollup").forEach(track);
  ont.on((e) => {
    if (e.kind === "upsert" && e.type === "Rollup") return void track(ont.get(e.id));
    if (!["upsert", "remove"].includes(e.kind) || !cited.has(e.id)) return;
    const levelsAt = new Map(); // a rollup keeps its own time and level when rebuilt
    for (const rid of cited.get(e.id)) { const r = ont.get(rid); if (r) (levelsAt.get(r.at) || levelsAt.set(r.at, new Set()).get(r.at)).add(r.level); }
    for (const [at, levels] of levelsAt) buildRollups(ont, { at, levels: [...levels] });
  });
}
