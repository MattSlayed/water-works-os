// Boards (Industrial Canvas spec §6.2–6.5): the pure model. One clearance level per board, card operations merged on
// the server, and what a board is about. It never writes to the ontology; the board actions in src/actions.mjs do.
import { CLEARANCES, rank, PEOPLE } from "@novatek/core/ontology.mjs";
import { currentPlantModel } from "./plant.mjs";
import { sheetOf } from "./drawings/make.mjs";
import { WINDOWS } from "./history.mjs";
import { figureFor } from "./figures.mjs";

export const KINDS = ["sheet", "model3d", "trend", "record", "note", "spec", "cad", "assessment", "figure", "answer", "chat", "procedure", "safety", "idea"];
export const SIZE = { sheet: [660, 440], model3d: [660, 440], trend: [340, 200], record: [340, 220], note: [260, 180], spec: [340, 320], cad: [660, 440], assessment: [340, 260], figure: [480, 380], answer: [380, 300], chat: [380, 420], procedure: [440, 480], safety: [440, 480], idea: [340, 260] };
// what an agent turn may put on a board (plan phase 4, ruling 24)
export const ARTIFACT_KINDS = KINDS.filter((k) => k !== "note" && k !== "chat");
// their level can rise after they land on a lower board, which would leave their id behind
export const NOT_CARDS = ["Board", "Decision", "Proposal", "BoardComment"];
const NOT_ORIGINS = ["Answer", "ProjectSnapshot"];
const PLANT = ["Asset", "Position", "MachinePlacement", "Structure", "Valve"];
const VIEWS = ["physical", "blueprint"];

export const refIds = (card) => (card.kind === "note" ? [] : card.ref?.ids || []);
// a record limited to named people is in no one's view without an id; it counts at the manager's level, as before (Phase D review 1)
export const neededLevel = (ont, id) => CLEARANCES.find((clearance) => ont.view({ id: null, clearance }).get(id)) ?? (Array.isArray(ont.get(id)?.audience) ? "manager" : null); // an empty audience too (review 2, M-2)
// a procedure is read at the lowest level of itself and its template's assets (Phase E review 1, C1)
export const procedureLevel = (ont, pr) => [pr.id, ...ont.list("Asset", (a) => a.template === pr.template).map((a) => a.id)].map((id) => neededLevel(ont, id)).reduce((a, c) => (rank(c) < rank(a) ? c : a));
const labelOf = (o) => o.positionTag || o.tag || o.title || o.id;
const sheets = (ont) => (currentPlantModel(ont)?.sources || []).filter((s) => s.kind === "pid").map((s) => s.number);
const dxfs = (ont) => (currentPlantModel(ont)?.sources || []).filter((s) => /\.dxf$/i.test(s.file)).map((s) => s.number);

// The first reason a card can't sit on this board, or null.
export function checkCard(ont, board, card) {
  if (!KINDS.includes(card.kind)) return `unknown card kind ${card.kind}`;
  const at = ont.view({ id: null, clearance: board.minClearance });
  for (const id of refIds(card)) {
    const need = typeof id === "string" ? neededLevel(ont, id) : null;
    if (!need) return `no object ${id}`;
    if (ont.get(id).audience?.length) return `${labelOf(ont.get(id))} is private to the people named on it; it can't go on a board`;
    if (!at.get(id)) return `${labelOf(ont.get(id))} needs ${need}; this board is ${board.minClearance}`;
    if (NOT_CARDS.includes(ont.get(id).type) || PEOPLE.has(ont.get(id).type)) return `a ${ont.get(id).type} can't sit on a board`;
    if (card.kind === "trend" && ont.get(id).type !== "Sensor") return `${id} is not a sensor`;
    if (["spec", "figure", "safety"].includes(card.kind) && ont.get(id).type !== "Asset") return `${id} is not an asset`;
    if (card.kind === "model3d" && !PLANT.includes(ont.get(id).type)) return `${id} is not a plant item`;
  }
  if (["spec", "figure", "safety"].includes(card.kind) && refIds(card).length !== 1) return `a ${card.kind} card is one asset`;
  if (card.kind === "figure" && !figureFor(refIds(card)[0])) return `${labelOf(ont.get(refIds(card)[0]))} has no figure`;
  // the parts a figure lights (Phase D ruling 7): its own asset's, each visible at the board's level
  for (const id of card.kind === "figure" ? card.opts?.parts || [] : []) {
    if (!at.get(id)) return `no object ${id}`;
    if (ont.get(id).type !== "Part" || ont.get(id).assetId !== refIds(card)[0]) return `${id} is not a part of ${labelOf(ont.get(refIds(card)[0]))}`;
  }
  // a procedure card is the procedure and the asset it is run on, which the Start job and the spec bands need (Phase B ruling 9)
  if (card.kind === "procedure") {
    const [p, a] = refIds(card).map((id) => ont.get(id));
    if (refIds(card).length !== 2 || p.type !== "Procedure" || a.type !== "Asset") return "a procedure card is one procedure and its asset";
    if (p.template !== a.template) return `${p.id} is not ${labelOf(a)}'s procedure`;
    // a superseded one still renders the current release; a draft or a withdrawn one was never the job's (review 1, M4)
    if (!["released", "superseded"].includes(p.state)) return `${p.id} is ${p.state || "not released"}; a procedure card shows a released procedure`;
  }
  if (card.kind === "sheet" && !sheets(ont).includes(card.ref.sheet)) return `no sheet ${card.ref.sheet}`;
  if (card.kind === "cad" && !dxfs(ont).includes(card.ref.sheet)) return `no drawing ${card.ref.sheet}`;
  return null;
}

// Only the fields a card has, so nothing else rides in on a request.
function cardFrom(c, id) {
  if (!c || typeof c !== "object") throw new Error("add_card needs a card");
  const kind = String(c?.kind), ref = c?.ref || {}, [w, h] = (KINDS.includes(kind) && SIZE[kind]) || [340, 220];
  if (!Array.isArray(ref.ids ?? [])) throw new Error("a card's ref.ids is a list");
  if ((ref.ids || []).length > 20) throw new Error("a card holds at most 20 records");
  return { id, kind, ref: { ids: kind === "note" || kind === "chat" ? [] : [...(ref.ids || [])], ...((kind === "sheet" || kind === "cad") && ref.sheet != null ? { sheet: String(ref.sheet).slice(0, 40) } : {}), ...(Number.isFinite(ref.n) ? { n: Math.min(20160, Math.max(1, Math.round(ref.n))) } : {}), ...(kind === "trend" && Object.hasOwn(WINDOWS, ref.window) ? { window: ref.window } : {}) },
    x: Number.isFinite(c.x) ? pos(c.x) : 40, y: Number.isFinite(c.y) ? pos(c.y) : 40, w: Number.isFinite(c.w) ? clamp(c.w) : w, h: Number.isFinite(c.h) ? clamp(c.h) : h,
    opts: optsFor(kind, c.opts) };
}
const optsFor = (kind, o) => kind === "note" ? { text: noteText(o?.text ?? "") }
  : kind === "model3d" && VIEWS.includes(o?.view) ? { view: o.view }
  : kind === "figure" && Array.isArray(o?.parts) ? { parts: o.parts.filter((x) => typeof x === "string").slice(0, 20).map((x) => x.slice(0, 80)) }
  : kind === "assessment" && o?.result ? { result: o.result }
  : kind === "answer" ? answerOpts(o)
  : kind === "idea" ? ideaOpts(o)
  : kind === "chat" ? { turns: [] } : {}; // a chat's turns are written only by agent_turn
const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : null);
// every cite a raise or delete follows (a board, comment, snapshot or answer), bounded by the text's length; others
// fill what is left of 40, in order
const TRACKED = /^(BRD|BCM|PSN|ANS)-/;
const capCites = (cs) => { let room = 40 - cs.filter((c) => TRACKED.test(c.id)).length; return cs.filter((c) => TRACKED.test(c.id) || room-- > 0); };
// the agent's answer (plan phase 4, ruling 3): only its own fields, each bounded; a missing or ill-typed one is null
const answerOpts = (o) => ({ question: str(o?.question, 500), text: str(o?.text, 8000),
  citations: Array.isArray(o?.citations) ? capCites(o.citations.filter((c) => typeof c?.id === "string")).map((c) => ({ id: c.id.slice(0, 80), label: str(c.label, 120) })) : [],
  model: str(o?.model, 80), level: CLEARANCES.includes(o?.level) ? o.level : null, by: str(o?.by, 80), at: str(o?.at, 40),
  commentId: typeof o?.commentId === "string" && /^BCM-\d+$/.test(o.commentId) ? o.commentId : null });
// a brainstorm's idea (floor story Task 9): its own fields, each bounded; what it would take and who would approve it, by role
const ideaOpts = (o) => ({ title: str(o?.title, 120), text: str(o?.text, 1000), cites: answerOpts({ citations: o?.cites }).citations.slice(0, 12),
  takes: str(o?.takes, 300), approverRole: str(o?.approverRole, 80) });
const clamp = (n) => Math.min(2400, Math.max(120, n)), pos = (n) => Math.min(1e6, Math.max(-1e6, n));
// The first spot at or right of the wanted one that overlaps no card. Mirrors freeSpot in web/board.js (src/ isn't served).
export function freeSpot(cards, { x, y, w, h }) {
  const hit = (px) => cards.find((c) => px < c.x + c.w && c.x < px + w && y < c.y + c.h && c.y < y + h);
  for (let i = 0, c; i <= cards.length && (c = hit(x)); i++) x = c.x + c.w + 40;
  return { x, y };
}
// a reason is kept whole or refused: one cut at 500 would leave part of a hidden term the scrub can't match (Phase E review 10)
const reasonText = (r) => { if (r == null) return null; const s = String(r); if (s.length > 500) throw new Error("a reason is at most 500 characters"); return s; };
const noteText = (t) => { if (typeof t !== "string" || t.length > 4000) throw new Error("a note is text of at most 4000 characters"); return t; };

export const REFUSED = { parts: "a 3D view shows plant items, and these parts have no figure", level: "not on record at this board's level", full: "the board is full", cant: "it can't sit on this board", there: "it is already on the board", none: "no card was proposed" };
// a brainstorm's "already tried" list (floor story Task 9): ideas from closed boards, each its text and its board
const tried = (xs) => xs.filter((x) => typeof x?.text === "string" && typeof x.boardId === "string").slice(0, 8).map((x) => ({ text: x.text.slice(0, 300), boardId: x.boardId.slice(0, 40) }));
// a reply that says it put something on the board (live run 2026-11-21 D1): with nothing made or refused, the turn says so
const CLAIMS_CARD = /\b(put|placed|added|pinned|dropped)\b[^.]*\b(on|onto|to) (the|this|your) board\b/i;
// a card from an earlier turn mentioned in passing ("the trend I added to the board earlier") is not a claim about this one
// shortcut: words, not tense; if replies still trip it, carry the model's own card intents instead
const EARLIER = /\b(earlier|already|before|previous(ly)?|last turn)\b/i;
const claimsCard = (text) => text.split(/(?<=[.!?])\s+/).some((s) => CLAIMS_CARD.test(s) && !EARLIER.test(s));
// Applies one operation to a copy of the board. Edits to the same card are last-write-wins; an edit to a card that
// went away after the client's version is stale (409). serverMade: only the assess route and the board agent set it.
export function applyOp(ont, board, op, { actor, at, version, serverMade = false }) {
  if (board.status !== "open") throw new Error(`${board.id} is closed; reopen it to edit`);
  const b = structuredClone(board), o = op || {};
  const live = (id) => {
    const c = b.cards.find((x) => x.id === id);
    if (c) return c;
    throw new Error(version < board.version ? `card ${id} is no longer on the board` : `no card ${id}`);
  };
  // archived holds cards and arrows; an arrow is the one with a from
  const isArrow = (x) => x.item.from !== undefined, archivedCards = () => b.archived.filter((x) => !isArrow(x));
  const arrows = () => [...b.arrows, ...b.archived.filter(isArrow).map((x) => x.item)];
  const missingArrow = (id) => (version < board.version ? `arrow ${id} is no longer on the board` : `no arrow ${id}`);
  const liveArrow = (id) => {
    const a = b.arrows.find((x) => x.id === id);
    if (a) return a;
    throw new Error(missingArrow(id));
  };
  // a ref the actor can't see is "no object", as if it didn't exist, so a refusal never names what is hidden from them
  const fits = (card) => {
    const hidden = refIds(card).find((id) => !ont.view(actor).get(id));
    const why = hidden !== undefined ? `no object ${hidden}` : checkCard(ont, b, card);
    if (why) throw new Error(why);
  };
  // why one more card (or n more) can't land, or null
  const full = (n = 0) => (b.cards.length + n >= 200 ? "a board holds at most 200 cards"
    : b.cards.length + n + archivedCards().length >= 400 ? "this board holds 400 cards with its archive; delete some archived cards for good first" : null);
  b.arrows ||= [];
  switch (o.op) {
    case "add_card": {
      if (full()) throw new Error(full());
      const card = cardFrom(o.card, `c${(b.cardSeq || 0) + 1}`);
      // a client can't forge a result; restore still brings an archived one back
      if (card.kind === "assessment" && !serverMade) throw new Error("an assessment card is made by running an assessment");
      if (card.kind === "answer" && !serverMade) throw new Error("an answer card is made by asking the agent");
      if (card.kind === "idea" && !serverMade) throw new Error("an idea card is made by asking the agent to brainstorm");
      fits(card);
      b.cards.push(card);
      b.cardSeq = (b.cardSeq || 0) + 1;
      break;
    }
    case "move_card": {
      if (![o.x, o.y, o.w, o.h].every(Number.isFinite)) throw new Error("move_card needs finite x, y, w and h");
      Object.assign(live(o.id), { x: pos(o.x), y: pos(o.y), w: clamp(o.w), h: clamp(o.h) });
      break;
    }
    case "archive_card": {
      const c = live(o.id);
      b.cards = b.cards.filter((x) => x !== c);
      b.archived.push({ item: c, by: actor.id, at, reason: reasonText(o.reason) });
      // its arrows go with it, and come back one by one with restore_arrow
      for (const a of b.arrows.filter((x) => x.from === c.id || x.to === c.id)) b.archived.push({ item: a, by: actor.id, at, reason: `with ${c.id}` });
      b.arrows = b.arrows.filter((x) => x.from !== c.id && x.to !== c.id);
      break;
    }
    case "restore_card": {
      const a = archivedCards().find((x) => x.item.id === o.id);
      if (!a) throw new Error(version < board.version ? `card ${o.id} is no longer on the board` : `no card ${o.id}`);
      if (b.cards.length >= 200) throw new Error("a board holds at most 200 cards");
      fits(a.item);
      b.archived = b.archived.filter((x) => x !== a);
      b.cards.push(a.item);
      break;
    }
    case "delete_card": {
      if (!b.cards.some((x) => x.id === o.id) && !archivedCards().some((x) => x.item.id === o.id)) live(o.id);
      // the card and every arrow touching it, live or archived, so no label outlives it
      const gone = (x) => x.id === o.id || x.from === o.id || x.to === o.id;
      b.cards = b.cards.filter((x) => x.id !== o.id);
      b.arrows = b.arrows.filter((x) => !gone(x));
      b.archived = b.archived.filter((x) => !gone(x.item));
      // a deleted chat's docs stay (ruling 29) without the question they were asked; their text is the agent's own
      for (const c of [...b.cards, ...b.archived.map((x) => x.item)]) if (c.kind === "answer" && c.opts?.agent?.chatId === o.id) c.opts.question = null;
      break;
    }
    case "add_arrow": {
      if (arrows().length >= 400) throw new Error("a board holds at most 400 arrows");
      if (o.from === o.to) throw new Error("an arrow joins two different cards");
      live(o.from); live(o.to);
      if (b.arrows.some((x) => x.from === o.from && x.to === o.to)) throw new Error(`${o.from} → ${o.to} already has an arrow`);
      if (o.label != null && (typeof o.label !== "string" || o.label.length > 80)) throw new Error("an arrow's label is text of at most 80 characters");
      b.arrowSeq = (b.arrowSeq || 0) + 1;
      b.arrows.push({ id: `a${b.arrowSeq}`, from: o.from, to: o.to, label: o.label || null });
      break;
    }
    case "archive_arrow": {
      const a = liveArrow(o.id);
      b.arrows = b.arrows.filter((x) => x !== a);
      b.archived.push({ item: a, by: actor.id, at, reason: reasonText(o.reason) });
      break;
    }
    case "restore_arrow": {
      const a = b.archived.find((x) => isArrow(x) && x.item.id === o.id);
      if (!a) throw new Error(missingArrow(o.id));
      for (const end of [a.item.from, a.item.to]) if (!b.cards.some((x) => x.id === end)) throw new Error(`card ${end} is not on the board`);
      if (b.arrows.some((x) => x.from === a.item.from && x.to === a.item.to)) throw new Error(`${a.item.from} → ${a.item.to} already has an arrow`);
      b.archived = b.archived.filter((x) => x !== a);
      b.arrows.push(a.item);
      break;
    }
    case "delete_arrow": {
      if (!arrows().some((x) => x.id === o.id)) throw new Error(missingArrow(o.id));
      b.arrows = b.arrows.filter((x) => x.id !== o.id);
      b.archived = b.archived.filter((x) => !(isArrow(x) && x.item.id === o.id));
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
    case "set_card_view": {
      const c = live(o.id);
      if (c.kind !== "model3d") throw new Error(`${o.id} is not a 3D card`);
      if (!VIEWS.includes(o.view)) throw new Error("a view is physical or blueprint");
      c.opts = { ...c.opts, view: o.view };
      break;
    }
    // the window is part of the ref (spec §6.10), so everyone on the board sees the same one
    case "set_card_window": {
      const c = live(o.id);
      if (c.kind !== "trend") throw new Error(`${o.id} is not a trend card`);
      if (!Object.hasOwn(WINDOWS, o.window)) throw new Error("a window is 4h, 24h or 7d");
      c.ref = { ...c.ref, window: o.window };
      break;
    }
    // One chat turn and its artifacts, as one edit by the asking person (plan phase 4, rulings 22–25, 28 and 30).
    // An artifact that a client's add_card would refuse, or a copy of a live card, is dropped silently: a reason
    // would name what is hidden.
    case "agent_turn": {
      if (!serverMade) throw new Error("an agent turn is made by asking the agent");
      let chat = o.chatId == null ? null : b.cards.find((x) => x.id === o.chatId && x.kind === "chat");
      if (o.chatId != null && !chat) throw new Error(`no chat ${o.chatId} on this board`);
      if (chat && chat.opts.turns.length >= 40) throw new Error("this chat holds 40 turns; archive it and start a new one");
      const fresh = [], t = o.turn || {}, a = answerOpts(t);
      let seq = b.cardSeq || 0;
      if (!chat) {
        if (full()) throw new Error(full());
        chat = { ...cardFrom({ kind: "chat" }, `c${++seq}`), ...freeSpot(b.cards, { x: 40, y: 40, w: 380, h: 420 }) };
        fresh.push(chat);
      }
      const refused = []; // said under the turn in fixed words, never naming an object (Phase D ruling 8)
      for (const c of (Array.isArray(o.cards) ? o.cards : []).slice(0, 4)) {
        const no = (why) => refused.push({ kind: KINDS.includes(c?.kind) ? c.kind : "card", why });
        if (!ARTIFACT_KINDS.includes(c?.kind)) { no(REFUSED.cant); continue; }
        if (full(fresh.length)) { no(REFUSED.full); continue; }
        let card;
        try { card = cardFrom(c, `c${seq + 1}`); fits(card); } catch (e) {
          const parts = c.kind === "model3d" && (c.ref?.ids || []).length && c.ref.ids.every((id) => ont.view(actor).get(id)?.type === "Part");
          no(parts ? REFUSED.parts : /^no object|needs \w+; this board is|private to the people/.test(e.message) ? REFUSED.level : REFUSED.cant);
          continue;
        }
        const live = [...b.cards, ...fresh];
        // the same card twice in this turn is dropped; one already on the board before it is said, so no reply claims it new
        const twin = (x) => x.kind === card.kind && JSON.stringify(x.ref) === JSON.stringify(card.ref);
        if (!["answer", "assessment", "idea"].includes(card.kind) && live.some(twin)) { if (b.cards.some(twin)) no(REFUSED.there); continue; }
        seq++;
        fresh.push({ ...card, ...freeSpot(live, { x: chat.x + chat.w + 40, y: chat.y, w: card.w, h: card.h }),
          opts: { ...card.opts, agent: { model: a.model, from: a.citations.slice(0, 8).map((x) => x.id), chatId: chat.id, by: actor.id, at } } });
      }
      if (!refused.length && !fresh.some((x) => x !== chat) && claimsCard(str(t.text, 4000))) refused.push({ kind: "card", why: REFUSED.none });
      b.cards.push(...fresh);
      b.cardSeq = seq;
      chat.opts = { turns: [...chat.opts.turns, { question: a.question, text: str(t.text, 4000), citations: a.citations, model: a.model, level: b.minClearance,
        by: actor.id, at, commentId: a.commentId, made: fresh.filter((x) => x !== chat).map((x) => x.id), ...(refused.length ? { refused } : {}), ...(Array.isArray(t.tried) ? { tried: tried(t.tried) } : {}) }] };
      break;
    }
    default:
      throw new Error(`unknown board operation ${o.op}`);
  }
  return { ...b, version: board.version + 1, updatedAt: at };
}

// What a board is about: its origin and every card's refs, archived ones too ("Boards about this").
export const aboutIds = (board) => [...new Set([board.origin?.id, ...board.cards.flatMap(refIds), ...board.archived.flatMap((a) => refIds(a.item))].filter(Boolean))];

// The P&ID sheet a plant item is drawn on: a structure's own, or a machine's host structure's (as the graph route does).
export function sheetFor(ont, id) {
  const o = ont.get(id), m = currentPlantModel(ont);
  if (!o || !m) return null;
  // a valve, or the asset on one (a synced valve, Phase C ruling 12), is drawn on its filter's sheet
  const valve = o.type === "Valve" ? o : o.type === "Asset" && ont.get(o.positionId)?.type === "Valve" ? ont.get(o.positionId) : null;
  if (valve) { const n = valve.filter && sheetOf(valve.filter); return n ? `RB-PID-${n}` : null; }
  const pos = o.type === "Position" ? o.id : ["Asset", "MachinePlacement"].includes(o.type) ? o.positionId : null;
  const host = o.type === "Structure" ? o : pos && ont.get(ont.list("MachinePlacement", (p) => p.modelId === m.id && p.positionId === pos)[0]?.structureId);
  const n = host && sheetOf(host.tag);
  return n ? `RB-PID-${n}` : null;
}

const isOpen = (w) => !["closed", "cancelled"].includes(w.state);
// Closed work orders newest first (by closing date), none private to named people. Mirrors lastClosed in web/board-agent.js.
const lastClosed = (wos, n = Infinity) => wos.filter((w) => w.state === "closed" && !w.audience?.length)
  .sort((a, b) => String(b.closed || b.planned || "").localeCompare(String(a.closed || a.planned || "")) || b.id.localeCompare(a.id)).slice(0, n);
// A plant item's cards (spec §6.5): its sheet, a 3D card, up to three trends, up to three open work orders, and one
// History card of the last three closed ones the creator sees (2026-11-20 plan, Phase B ruling 11).
function plantCards(view, ont, tel, item, skip) {
  const focus = item.type === "Asset" || item.type === "MachinePlacement" ? item.positionId || item.id : item.id;
  if (!view.get(focus)) return [];
  const at = item.type === "Valve" ? item.id : item.positionId;
  const asset = item.type === "Asset" ? item : at ? view.list("Asset", (a) => a.positionId === at)[0] : null;
  const sheet = sheetFor(ont, item.id);
  // a valve has no sensors of its own: its filter chamber's stand in (Phase C ruling 12)
  const valve = asset && view.get(asset.positionId)?.type === "Valve" ? view.get(asset.positionId) : null;
  const chamber = valve && view.list("Structure", (x) => x.modelId === valve.modelId && x.tag === valve.filter && x.positionId)[0];
  const sensors = !asset ? [] : tel.sensorsFor(asset.id).length || !chamber ? tel.sensorsFor(asset.id) : view.list("Asset", (a) => a.positionId === chamber.positionId).flatMap((a) => tel.sensorsFor(a.id));
  const history = asset ? lastClosed(view.list("WorkOrder", (w) => w.assetId === asset.id && w.id !== skip), 3).map((w) => w.id) : [];
  return [
    ...(sheet ? [{ kind: "sheet", ref: { ids: [focus], sheet } }] : []),
    { kind: "model3d", ref: { ids: [focus] } },
    ...sensors.filter((s) => view.get(s.id)).slice(0, 3).map((s) => ({ kind: "trend", ref: { ids: [s.id], n: 240 } })),
    ...(asset ? view.list("WorkOrder", (w) => w.assetId === asset.id && isOpen(w) && w.id !== skip && !w.audience?.length).sort((a, b) => a.id.localeCompare(b.id)).slice(0, 3).map((w) => ({ kind: "record", ref: { ids: [w.id] } })) : []),
    ...(history.length ? [{ kind: "record", ref: { ids: history } }] : [])
  ];
}

// An RCA draft (§6.5): itself, its asset's cards, then up to four cited ids: each cause, its evidence, then the rejected.
// A cited id must fit a board at the draft's own level, so it never raises the board.
function rcaCards(view, ont, tel, d, record, asset) {
  const head = [record, ...(asset ? plantCards(view, ont, tel, asset) : [])], on = new Set(head.flatMap(refIds));
  const r = d.data || {}, at = { minClearance: neededLevel(ont, d.id) };
  const ids = [...(r.causes || []).flatMap((c) => [c.id, ...(c.evidence || []).map((e) => e.id)]), ...(r.rejected || []).map((x) => x.id)];
  const cited = [...new Set(ids)].filter((id) => typeof id === "string" && id !== d.assetId && !on.has(id) && view.get(id) && !checkCard(ont, at, { kind: "record", ref: { ids: [id] } }));
  return [...head, ...cited.slice(0, 4).map((id) => ({ kind: "record", ref: { ids: [id] } }))];
}

// A project (§6.5): itself, its newest snapshot no higher than the project (a snapshot is levelled at whoever asked,
// so a manager's would silently raise the board), and the assets it lists as one 3D card.
function projectCards(view, ont, p, record) {
  const lvl = rank(neededLevel(ont, p.id));
  // any audience, an empty one too (a manager-only snapshot, G1a review 2, M-e)
  const snap = view.list("ProjectSnapshot", (s) => s.projectId === p.id && !s.audience && rank(neededLevel(ont, s.id)) <= lvl).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  const assets = (p.assetIds || []).filter((id) => PLANT.includes(view.get(id)?.type) && !view.get(id).audience?.length).slice(0, 20);
  return [record, ...(snap ? [{ kind: "record", ref: { ids: [snap.id] } }] : []), ...(assets.length ? [{ kind: "model3d", ref: { ids: assets } }] : [])];
}

// What a new board opens with, from what the creator (view) can see. Cards come laid out on a three-wide grid.
export function prefill(view, ont, tel, originId) {
  const o = view.get(originId);
  if (!o) throw new Error(`originId ${originId} not found`);
  if (NOT_CARDS.includes(o.type)) throw new Error(`a ${o.type} can't be opened on canvas`);
  // a board has one level for everyone on it, so a record limited to named people can't be its subject
  if (o.audience?.length) throw new Error(`${labelOf(o)} is private to the people named on it; it can't go on a board`);
  // nor a person's data; nor a stored Answer or Snapshot, whose level can rise after, leaving the board's origin above it
  if (PEOPLE.has(o.type) || NOT_ORIGINS.includes(o.type)) throw new Error(`a ${o.type} can't be opened on canvas`);
  const record = { kind: "record", ref: { ids: [o.id] } }, asset = o.assetId && view.get(o.assetId);
  const cards = PLANT.includes(o.type) ? plantCards(view, ont, tel, o)
    : ["Alert", "WorkOrder"].includes(o.type) ? [record, ...(asset ? plantCards(view, ont, tel, asset, o.id) : [])]
    : o.type === "Draft" && o.kind === "rca" ? rcaCards(view, ont, tel, o, record, asset)
    : o.type === "Project" ? projectCards(view, ont, o, record)
    : [record];
  return { origin: { id: o.id, type: o.type }, title: labelOf(o),
    cards: cards.map((c, i) => ({ id: `c${i + 1}`, ...c, x: 40 + (i % 3) * 700, y: 40 + Math.floor(i / 3) * 480, w: SIZE[c.kind][0], h: SIZE[c.kind][1], opts: {} })) };
}
