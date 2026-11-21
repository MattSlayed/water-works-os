// In-memory ontology store. The interface mirrors the production graph service (graph-mcp over Neo4j),
// so an adapter can replace this file without touching callers.
// shortcut: in-memory, single process; upgrade to the Neo4j/Graphiti adapter for a real tenant.

export const CLEARANCES = ["technician", "operator", "supervisor", "engineer", "manager"];
export const rank = (c) => CLEARANCES.indexOf(c);
// POPIA: the types that hold people data; only the people tool returns them, and none sits on a board
// A Grant (assignment grants sight, G2 review round 4) names a person, so it is people data too.
export const PEOPLE = new Set(["Person", "Competency", "Presence", "Participant", "Channel", "Message", "Execution", "Feedback", "Grant"]);

const nowIso = () => new Date().toISOString();
const appProv = (id) => ({ source: "APP", source_uri: `app://${id}`, source_version: "v1", extracted_at: nowIso(), confidence: 1 });

export function createOntology({ objects = [], links = [] } = {}) {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const out = new Map(); // id -> links from id
  const inc = new Map(); // id -> links to id
  const listeners = [];
  const index = (l) => {
    (out.get(l.from) || out.set(l.from, []).get(l.from)).push(l);
    (inc.get(l.to) || inc.set(l.to, []).get(l.to)).push(l);
  };
  links.forEach(index);
  const emit = (e) => listeners.forEach((fn) => fn(e));

  // The zone an object belongs to, for pruning: its own zone, or the zone of what it is about.
  const zoneOf = (o) => {
    if (!o) return null;
    if (o.type === "Zone") return o.id;
    if (o.zoneId) return o.zoneId;
    for (const k of ["assetId", "processUnitId", "positionId", "partId"]) {
      if (o[k] && byId.has(o[k]) && o[k] !== o.id) return zoneOf(byId.get(o[k]));
    }
    return null;
  };

  const matches = (o, q) => {
    const hay = [o.id, o.name, o.tag, o.positionTag, o.title, o.text, o.kks, o.serial].filter(Boolean).join(" ").toLowerCase();
    return hay.includes(q);
  };

  // shape: what a viewer reads of a visible object (the view trims a note's reach below)
  function makeReader(visible, shape = (o) => o) {
    const get = (id) => {
      const o = byId.get(id);
      return o && visible(o) ? shape(o) : null;
    };
    const list = (type, pred) => {
      const res = [];
      for (const o of byId.values()) if ((!type || o.type === type) && visible(o)) { const s = shape(o); if (!pred || pred(s)) res.push(s); }
      return res;
    };
    const search = (q, limit = 20) => {
      const s = String(q || "").trim().toLowerCase();
      if (!s) return [];
      const hits = list(null, (o) => matches(o, s));
      const exact = (o) => [o.id, o.tag, o.positionTag].some((x) => x && x.toLowerCase() === s) ? 0 : 1;
      return hits.sort((a, b) => exact(a) - exact(b)).slice(0, limit);
    };
    const linksOf = (id, { rel, dir = "both" } = {}) => {
      if (!get(id)) return [];
      const ls = [...(dir !== "in" ? out.get(id) || [] : []), ...(dir !== "out" ? inc.get(id) || [] : [])];
      return ls.filter((l) => (!rel || l.rel === rel) && get(l.from) && get(l.to));
    };
    const neighbors = (id, rel) => linksOf(id, { rel }).map((l) => get(l.from === id ? l.to : l.from));
    return { get, list, search, links: linksOf, neighbors, zoneOf: (id) => zoneOf(byId.get(id)) };
  }

  const all = makeReader(() => true);

  // person id -> the object ids their Grants cover, rebuilt when a Grant changes (G2 review round 4)
  let grantIndex = null;
  const grantsOf = (pid) => {
    if (!grantIndex) {
      grantIndex = new Map();
      for (const g of byId.values()) if (g.type === "Grant") for (const id of g.objects || []) (grantIndex.get(g.to) || grantIndex.set(g.to, new Set()).get(g.to)).add(id);
    }
    return grantIndex.get(pid);
  };
  const upsert = (obj) => {
    if (!obj || !obj.id || !obj.type) throw new Error("upsert needs id and type");
    const prev = byId.get(obj.id);
    if (obj.type === "Grant" || prev?.type === "Grant") grantIndex = null;
    const next = { ...(prev || {}), ...obj, prov: obj.prov || (prev && prev.prov) || appProv(obj.id) };
    byId.set(obj.id, next);
    emit({ kind: "upsert", id: obj.id, type: next.type, ...(next.assetId ? { assetId: next.assetId } : {}), ...(next.boardId ? { boardId: next.boardId } : {}), at: nowIso() }); // assetId: a board refreshes only its own spec card
    return next;
  };
  const link = (from, rel, to, props, prov) => {
    if (!byId.has(from) || !byId.has(to)) throw new Error(`link endpoint missing: ${from} -${rel}-> ${to}`);
    const l = { from, rel, to, ...(props ? { props } : {}), prov: prov || appProv(`${from}/${rel}/${to}`) };
    index(l);
    emit({ kind: "link", id: from, rel, to, at: nowIso() });
    return l;
  };
  // Removes at most one link; only a removal emits.
  const unlink = (from, rel, to) => {
    const l = (out.get(from) || []).find((x) => x.rel === rel && x.to === to);
    if (!l) return false;
    for (const [m, k] of [[out, from], [inc, to]]) { const ls = m.get(k); ls.splice(ls.indexOf(l), 1); }
    emit({ kind: "unlink", id: from, rel, to, at: nowIso() });
    return true;
  };
  const remove = (id) => {
    if (byId.get(id)?.type === "Grant") grantIndex = null;
    byId.delete(id);
    emit({ kind: "remove", id, at: nowIso() });
  };

  // Assignment grants sight (product owner ruling, G2 review round 3): an object a Grant record gives this viewer (a
  // person with an id) is seen though its zone is above them; so are the open permits and isolation points of a granted
  // asset. Only the zone is lifted: an object's own minClearance and audience still hold. The Grants are private records
  // (audience: the grantee), never fields on the plant objects (review round 4, I-3).
  const granted = (o, id) => {
    const mine = grantsOf(id);
    return !!mine && (mine.has(o.id) || ((o.type === "IsolationPoint" || (o.type === "Permit" && o.state === "open")) && mine.has(o.assetId)));
  };
  // A viewer sees an object unless it sits in a zone above the viewer's clearance, or names an audience the viewer is not in.
  // { grants: false }: what the viewer sees by right alone, for the gate that decides whether a grant is needed
  const view = (viewer, { grants = true } = {}) => {
    const r = rank(viewer && viewer.clearance);
    const visible = (o) => {
      if (o.minClearance && rank(o.minClearance) > r) return false;
      // a manager sees every audience; nobody (no id, as the board agent reads) is in none (Phase D review 1)
      if (o.audience && (r < rank("manager") || !viewer?.id) && !o.audience.includes(viewer && viewer.id)) return false;
      if (grants && viewer?.id && granted(o, viewer.id)) return true;
      // An object spanning several zones (a plant Line) is hidden if any of them is above the viewer.
      if (o.zones && o.zones.some((zid) => byId.has(zid) && rank(byId.get(zid).clearance) > r)) return false;
      const z = zoneOf(o);
      if (!z) return true;
      const zone = byId.get(z);
      return !zone || rank(zone.clearance) <= r;
    };
    // a verified note reaches assets above some of its readers (product owner, 2026-11-21): each reads only the reach they
    // may see, on every path that reads through a view (review 2026-11-21: two routes spread the raw note)
    const shape = (o) => (Array.isArray(o.reach) ? { ...o, reach: o.reach.filter((id) => { const x = byId.get(id); return !!x && visible(x); }) } : o);
    return Object.freeze(makeReader(visible, shape));
  };

  return { ...all, upsert, link, unlink, remove, view, on: (fn) => listeners.push(fn) };
}
