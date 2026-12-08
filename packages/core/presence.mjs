// Who is on each board, and who presents it (Industrial Canvas §6.6, phase-3 rulings 15 and 16).
// Held in memory only: not an action, never saved, never audited. Ids only; the server prunes every read by the board's
// level and each person's clearance, so a raise drops people at once without touching this map.

export const TTL = 50000; // ms without a beat before someone is gone; the page beats every 20 s

export function createPresence({ now = Date.now } = {}) {
  const boards = new Map(); // boardId → { people: Map<personId, lastBeatMs> in order of arrival, presenter }

  // Drops the board's expired people (and with them the presenter); true when the list changed.
  function expire(boardId) {
    const b = boards.get(boardId);
    if (!b) return false;
    const t = now(), before = b.people.size;
    for (const [id, last] of b.people) if (t - last > TTL) b.people.delete(id);
    if (!b.people.has(b.presenter)) b.presenter = null;
    if (!b.people.size) boards.delete(boardId);
    return b.people.size !== before;
  }

  return {
    beat(boardId, personId) {
      const swept = expire(boardId);
      if (!boards.has(boardId)) boards.set(boardId, { people: new Map(), presenter: null });
      const people = boards.get(boardId).people, arrived = !people.has(personId);
      people.set(personId, now());
      return swept || arrived;
    },
    leave(boardId, personId) {
      const b = boards.get(boardId);
      if (!b?.people.delete(personId)) return false;
      if (b.presenter === personId) b.presenter = null;
      if (!b.people.size) boards.delete(boardId);
      return true;
    },
    here: (boardId) => [...(boards.get(boardId)?.people.keys() ?? [])],
    sweep: () => [...boards.keys()].filter(expire),
    present(boardId, personId, on) {
      expire(boardId); // a presenter who has gone quiet must not block the next one
      const b = boards.get(boardId), cur = b?.presenter ?? null;
      const ok = on ? b?.people.has(personId) && (cur === null || cur === personId) : cur === personId;
      if (ok) b.presenter = on ? personId : null;
      return { ok: !!ok, presenter: b?.presenter ?? null };
    },
    presenter: (boardId) => boards.get(boardId)?.presenter ?? null,
    drop: (boardId) => { boards.delete(boardId); },
  };
}
