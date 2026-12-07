// Lessons at the step (floor story spec §6): a verified, live KnowledgeNote with a procedure step is offered to the next
// person at that step on every asset its reach covers. No new flag: verification is what makes a note a lesson.
import { verifiedLive } from "./brief.mjs";

// The lessons at a procedure step for an asset, from the viewer's view; without an assetId, every lesson on the step.
export const lessonsAt = (view, { procedureId, step, assetId = null }) =>
  view.list("KnowledgeNote", (n) => verifiedLive(n) && n.procedureId === procedureId && n.step === step && (!assetId || (n.reach || [n.assetId]).includes(assetId)));

// LESSON_CREDIT, "name" by default: WWOS_LESSON_CREDIT=role credits by role in the UI too. Read per call, so a test or
// a restart switches it without a code change.
const lessonCredit = () => (process.env.WWOS_LESSON_CREDIT === "role" ? "role" : "name");

// Who shared it: a role to a model, always; to a colleague, the name when they can see the Person.
export function creditOf(note, view, { forModel = false } = {}) {
  const p = note.authorId ? view.get(note.authorId) : null, person = p?.type === "Person" ? p : null;
  const role = person?.role ?? view.get(note.promotedTo)?.authorRole; // the verify's Finding keeps the role when the Person is out of view
  const roleText = role ? String(role).replace(/_/g, " ") : "a colleague";
  return !forModel && lessonCredit() === "name" && person?.name ? person.name : roleText;
}

// Each showing counts on the lesson, never on the person (spec §6 "Usage").
export function markShown(ont, noteId) {
  const n = ont.get(noteId);
  if (n?.type === "KnowledgeNote") ont.upsert({ id: n.id, type: n.type, shown: (n.shown || 0) + 1 });
}
