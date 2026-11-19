// Undo and redo of my own board edits (plan phase 3, ruling 17). Pure: web/board.js sends each step as an ordinary
// operation, so it meets every server check. Not undoable: deletes, level raises, comments, assessments, close and reopen.

// The op that undoes op. before: the board as the client held it when sending; after: the server's reply.
export function inverseOp(before, op, after) {
  const c = before.cards.find((x) => x.id === op.id);
  switch (op.op) {
    case "add_card": return { op: "archive_card", id: `c${after.cardSeq}` };
    case "archive_card": return { op: "restore_card", id: op.id };
    case "restore_card": return { op: "archive_card", id: op.id };
    case "add_arrow": return { op: "archive_arrow", id: `a${after.arrowSeq}` };
    case "archive_arrow": return { op: "restore_arrow", id: op.id };
    case "restore_arrow": return { op: "archive_arrow", id: op.id };
    case "set_title": return { op: "set_title", title: before.title };
    case "move_card": return c ? { op: "move_card", id: c.id, x: c.x, y: c.y, w: c.w, h: c.h } : null;
    case "note_text": return c ? { op: "note_text", id: c.id, text: c.opts?.text ?? "" } : null;
    case "set_card_view": return c ? { op: "set_card_view", id: c.id, view: c.opts?.view || "physical" } : null;
    case "set_card_window": return c ? { op: "set_card_window", id: c.id, window: c.ref?.window || "24h" } : null;
    default: return null;
  }
}
// The op that redoes op: an add comes back as a restore, so the card or arrow keeps its id.
export const redoOf = (op, after) => op.op === "add_card" ? { op: "restore_card", id: `c${after.cardSeq}` }
  : op.op === "add_arrow" ? { op: "restore_arrow", id: `a${after.arrowSeq}` } : op;

// Two stacks of steps ({ undo, redo, ... }); a new step clears redo, and the oldest beyond depth is dropped.
export function createUndo(depth = 50) {
  const done = [], undone = [];
  return {
    push(s) { done.push(s); if (done.length > depth) done.shift(); undone.length = 0; },
    undo() { const s = done.pop() ?? null; if (s) undone.push(s); return s; },
    redo() { const s = undone.pop() ?? null; if (s) done.push(s); return s; },
    // a step the server refused leaves both stacks
    drop(s) { for (const a of [done, undone]) { const i = a.indexOf(s); if (i >= 0) a.splice(i, 1); } },
    canUndo: () => done.length > 0,
    canRedo: () => undone.length > 0,
    clear() { done.length = 0; undone.length = 0; },
  };
}
