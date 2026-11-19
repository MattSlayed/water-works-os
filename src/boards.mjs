// Boards (Industrial Canvas spec §6.2–6.5): the pure model. One clearance level per board, card operations merged on
// the server, and what a board is about. It never writes to the ontology; the board actions in src/actions.mjs do.
import { CLEARANCES, rank } from "./ontology.mjs";
import { currentPlantModel } from "./plant.mjs";

export const KINDS = ["sheet", "model3d", "trend", "record", "note"];
export const SIZE = { sheet: [660, 440], model3d: [660, 440], trend: [340, 200], record: [340, 220], note: [260, 180] };
const LATER = ["figure", "answer"];

export const refIds = (card) => (card.kind === "note" ? [] : card.ref?.ids || []);
export const neededLevel = (ont, id) => CLEARANCES.find((clearance) => ont.view({ id: null, clearance }).get(id)) ?? null;
const labelOf = (o) => o.positionTag || o.tag || o.title || o.id;
const sheets = (ont) => (currentPlantModel(ont)?.sources || []).filter((s) => s.kind === "pid").map((s) => s.number);

// The first reason a card can't sit on this board, or null.
export function checkCard(ont, board, card) {
  if (LATER.includes(card.kind)) return `${card.kind} cards are not available yet`;
  if (!KINDS.includes(card.kind)) return `unknown card kind ${card.kind}`;
  const at = ont.view({ id: null, clearance: board.minClearance });
  for (const id of refIds(card)) {
    const need = typeof id === "string" ? neededLevel(ont, id) : null;
    if (!need) return `no object ${id}`;
    if (!at.get(id)) return `${labelOf(ont.get(id))} needs ${need}; this board is ${board.minClearance}`;
    if (card.kind === "trend" && ont.get(id).type !== "Sensor") return `${id} is not a sensor`;
  }
  if (card.kind === "sheet" && !sheets(ont).includes(card.ref.sheet)) return `no sheet ${card.ref.sheet}`;
  return null;
}

// Only the fields a card has, so nothing else rides in on a request.
function cardFrom(c, id) {
  const kind = String(c?.kind), ref = c?.ref || {}, [w, h] = SIZE[kind] || [340, 220];
  if (!Array.isArray(ref.ids ?? [])) throw new Error("a card's ref.ids is a list");
  return { id, kind, ref: { ids: kind === "note" ? [] : [...(ref.ids || [])], ...(ref.sheet != null ? { sheet: String(ref.sheet) } : {}), ...(Number.isFinite(ref.n) ? { n: ref.n } : {}) },
    x: Number.isFinite(c.x) ? c.x : 40, y: Number.isFinite(c.y) ? c.y : 40, w: Number.isFinite(c.w) ? clamp(c.w) : w, h: Number.isFinite(c.h) ? clamp(c.h) : h,
    opts: kind === "note" ? { text: noteText(c.opts?.text ?? "") } : {} };
}
const clamp = (n) => Math.min(2400, Math.max(120, n));
const noteText = (t) => { if (typeof t !== "string" || t.length > 4000) throw new Error("a note is text of at most 4000 characters"); return t; };

// Applies one operation to a copy of the board. Edits to the same card are last-write-wins; an edit to a card that
// went away after the client's version is stale (409).
export function applyOp(ont, board, op, { actor, at, version }) {
  if (board.status !== "open") throw new Error(`${board.id} is closed; reopen it to edit`);
  const b = structuredClone(board), o = op || {};
  const live = (id) => {
    const c = b.cards.find((x) => x.id === id);
    if (c) return c;
    throw new Error(version < board.version ? `card ${id} is no longer on the board` : `no card ${id}`);
  };
  // a ref the actor can't see is "no object", as if it didn't exist, so a refusal never names what is hidden from them
  const fits = (card) => {
    const hidden = refIds(card).find((id) => !ont.view(actor).get(id));
    const why = hidden !== undefined ? `no object ${hidden}` : checkCard(ont, b, card);
    if (why) throw new Error(why);
  };
  switch (o.op) {
    case "add_card": {
      const card = cardFrom(o.card, `c${(b.cardSeq || 0) + 1}`);
      fits(card);
      b.cards.push(card);
      b.cardSeq = (b.cardSeq || 0) + 1;
      break;
    }
    case "move_card": {
      if (![o.x, o.y, o.w, o.h].every(Number.isFinite)) throw new Error("move_card needs finite x, y, w and h");
      Object.assign(live(o.id), { x: o.x, y: o.y, w: clamp(o.w), h: clamp(o.h) });
      break;
    }
    case "archive_card": {
      const c = live(o.id);
      b.cards = b.cards.filter((x) => x !== c);
      b.archived.push({ item: c, by: actor.id, at, reason: o.reason == null ? null : String(o.reason) });
      break;
    }
    case "restore_card": {
      const a = b.archived.find((x) => x.item.id === o.id);
      if (!a) throw new Error(version < board.version ? `card ${o.id} is no longer on the board` : `no card ${o.id}`);
      fits(a.item);
      b.archived = b.archived.filter((x) => x !== a);
      b.cards.push(a.item);
      break;
    }
    case "delete_card": {
      const n = b.cards.length + b.archived.length;
      b.cards = b.cards.filter((x) => x.id !== o.id);
      b.archived = b.archived.filter((x) => x.item.id !== o.id);
      if (b.cards.length + b.archived.length === n) live(o.id);
      break;
    }
    case "set_title":
      if (typeof o.title !== "string" || !o.title.length || o.title.length > 120) throw new Error("a title is 1 to 120 characters");
      b.title = o.title;
      break;
    case "set_level":
      if (!CLEARANCES.includes(o.level)) throw new Error(`unknown level ${o.level}`);
      if (rank(o.level) < rank(b.minClearance)) throw new Error("a board's level is only raised");
      if (rank(o.level) > rank(actor.clearance)) throw new Error("you can't raise a board above your own clearance");
      b.minClearance = o.level;
      break;
    case "note_text": {
      const c = live(o.id);
      if (c.kind !== "note") throw new Error(`${o.id} is not a note`);
      c.opts = { ...c.opts, text: noteText(o.text) };
      break;
    }
    default:
      throw new Error(`unknown board operation ${o.op}`);
  }
  return { ...b, version: board.version + 1, updatedAt: at };
}

// What a board is about: its origin and every card's refs, archived ones too ("Boards about this").
export const aboutIds = (board) => [...new Set([board.origin?.id, ...board.cards.flatMap(refIds), ...board.archived.flatMap((a) => refIds(a.item))].filter(Boolean))];
