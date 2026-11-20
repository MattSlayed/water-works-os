// Offline (plan 2026-11-20, Phase D rulings 14-16): the job pack, offline reads, and the queue of step ticks and field
// notes. Every browser object comes in as an argument, so node tests run it. The service worker (web/sw.js) holds only
// the app's own files; a person's data is only ever here, under that person.
export const QUEUED = ["complete_step", "add_knowledge_note"];
export const OFFLINE_READ = "You're offline, and this isn't in your offline pack.";
export const OFFLINE_WRITE = "You're offline: this needs a connection.";
// one pack per person and signed-in email, so neither a switch of person nor another sign-in ever reads it
export const packName = (who) => `wwos-pack:${who.signedIn || "-"}:${who.id}`;
const enc = encodeURIComponent;

// What "Take offline" reads first (ruling 14): the board, its comments, the board's asset's SOP, safety pack, specs and
// spares at the board's level, each record card's records, each procedure or safety card's asset, and my own reads.
export function packUrls(board, subject) {
  const lv = `?level=${enc(board.minClearance)}`, b = `/api/boards/${enc(board.id)}`;
  const assets = [subject, ...board.cards.filter((c) => c.kind === "procedure").map((c) => c.ref.ids[1]), ...board.cards.filter((c) => ["safety", "spec", "figure"].includes(c.kind)).map((c) => c.ref.ids[0])].filter(Boolean);
  return [...new Set([b, `${b}/comments`, `${b}/ask`, "/api/me", "/api/console", "/api/people", "/api/me/notifications", "/api/executions",
    ...assets.flatMap((a) => [`/api/assets/${enc(a)}/context${lv}`, `/api/assets/${enc(a)}/specs${lv}`, `/api/assets/${enc(a)}/model${lv}`, `/api/objects/${enc(a)}${lv}`]),
    ...board.cards.filter((c) => c.kind === "record").flatMap((c) => c.ref.ids.map((id) => `/api/objects/${enc(id)}${lv}`)),
    ...board.cards.filter((c) => (c.kind === "sheet" || c.kind === "cad") && c.ref.sheet).map((c) => `/api/plant/${c.kind === "cad" ? "cad" : "sheets"}/${enc(c.ref.sheet)}${lv}`)])];
}

// An execution with my queued ticks marked "queued", so the procedure card shows them and offers the step after.
export function withQueued(ex, queued) {
  const steps = new Set(queued.filter((q) => q.action === "complete_step" && q.params?.executionId === ex.id).map((q) => Number(q.params.step)));
  return steps.size ? { ...ex, steps: ex.steps.map((s) => (s.state === "todo" && steps.has(s.step) ? { ...s, state: "queued" } : s)) } : ex;
}

// api(path, { method, body, keepalive }): the app's one door to the server. who(): { id, signedIn } at call time.
// onState(): the badge redraws; onSync({ synced, refused }): a replay finished.
export function createOfflineApi({ fetch, caches, store, who, onState = () => {}, onSync = () => {} }) {
  const get = (k, d) => { try { const v = store.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const set = (k, v) => { try { if (v == null) store.removeItem(k); else store.setItem(k, JSON.stringify(v)); } catch { /* storage off: nothing kept */ } };
  const mine = (w) => (x) => x.who === w.id && (x.signedIn || null) === (w.signedIn || null);
  let down = false, syncing = null;
  const forced = () => get("wwos.workOffline", false) === true;
  const fail = (msg) => Object.assign(new Error(msg), { status: 503, offline: true });

  async function offline(path, method, body, w) {
    if (method === "GET") {
      const hit = caches && (await (await caches.open(packName(w))).match(path));
      if (!hit) throw fail(OFFLINE_READ);
      return hit.json();
    }
    const action = /^\/api\/actions\/([^/?]+)$/.exec(path)?.[1];
    if (!QUEUED.includes(action)) throw fail(OFFLINE_WRITE);
    set("wwos.queue", [...get("wwos.queue", []), { key: `${Date.now()}-${Math.random()}`, who: w.id, signedIn: w.signedIn || null, action, params: body?.params || {}, at: new Date().toISOString() }]);
    onState();
    return { status: "queued" };
  }

  async function api(path, { method = "GET", body, keepalive = false } = {}) {
    const w = who();
    if (forced()) return offline(path, method, body, w);
    let res;
    try { res = await fetch(path, { method, keepalive, headers: { "x-acting-user": w.id, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); }
    catch { if (!down) { down = true; onState(); } return offline(path, method, body, w); }
    if (down) { down = false; onState(); sync(); }
    // while the person's pack is on, every read of theirs refreshes it; a read refused now leaves it (ruling 14)
    if (method === "GET" && caches && get(`wwos.pack.${packName(w)}`, null)) {
      const c = await caches.open(packName(w));
      if (res.ok) await c.put(path, res.clone()); else if ([401, 403, 404].includes(res.status)) await c.delete(path);
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(json.error || res.statusText), { status: res.status });
    return json;
  }

  // Take offline: the pack is on from here, so the reads below and every later read of this person's are kept.
  async function take(board, subject) {
    const w = who();
    set(`wwos.pack.${packName(w)}`, { boardId: board.id, at: new Date().toISOString() });
    let n = 0;
    for (const u of packUrls(board, subject)) { try { await api(u); n++; } catch { /* not there at this level: not packed */ } }
    onState();
    return n;
  }
  async function drop() { const w = who(); set(`wwos.pack.${packName(w)}`, null); if (caches) await caches.delete(packName(w)); onState(); }

  // The current person's queue, in order, through the actions as its maker (ruling 16). A refusal is kept; a network
  // failure or a server error leaves the rest for later.
  // Working offline, nothing replays. syncing is cleared in a later microtask, so an empty run (which ends at once) frees it too.
  function sync() {
    if (forced()) return Promise.resolve({ synced: 0, refused: [] });
    if (syncing) return syncing;
    syncing = (async () => {
      const w = who(), out = { synced: 0, refused: [] };
      {
        for (const item of get("wwos.queue", []).filter(mine(w))) {
          let res;
          try { res = await fetch(`/api/actions/${enc(item.action)}`, { method: "POST", headers: { "x-acting-user": item.who, "content-type": "application/json" }, body: JSON.stringify({ params: item.params }) }); }
          catch { down = true; break; }
          if (res.status >= 500) break;
          set("wwos.queue", get("wwos.queue", []).filter((x) => x.key !== item.key));
          if (res.ok) out.synced++;
          else {
            const r = { ...item, reason: (await res.json().catch(() => ({}))).error || res.statusText };
            set("wwos.refused", [...get("wwos.refused", []), r]);
            out.refused.push(r);
          }
        }
      }
      onState();
      if (out.synced || out.refused.length) onSync(out);
      return out;
    })().finally(() => { syncing = null; });
    return syncing;
  }
  const queued = () => get("wwos.queue", []).filter(mine(who()));
  function dismiss(i) {
    const w = who(), r = get("wwos.refused", []), gone = r.filter(mine(w))[i];
    set("wwos.refused", r.filter((x) => x.key !== gone?.key));
    onState();
  }
  function workOffline(on) { set("wwos.workOffline", on ? true : null); onState(); if (!on) sync(); }
  const state = () => {
    const w = who();
    return { offline: forced() || down, forced: forced(), queued: queued().length, refused: get("wwos.refused", []).filter(mine(w)), pack: get(`wwos.pack.${packName(w)}`, null) };
  };
  return { api, take, drop, sync, queued, dismiss, workOffline, state };
}
