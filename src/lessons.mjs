// Lessons at the step (floor story spec §6): a verified, live KnowledgeNote with a procedure step is offered to the next
// person at that step on every asset its reach covers. No new flag: verification is what makes a note a lesson.
import { verifiedLive } from "./brief.mjs";
import { isStale, competenceCounts } from "./functions.mjs";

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

// Leaving the site (eon-borrow R3). A lesson on site needs one verifier; to leave it also needs the contributor's consent
// "beyond" and a second engineer's review: someone other than the latest verifier, whose basis was recorded.
export const BEYOND_NOTICE = "Notes cleared to leave the site: each verified on site, reviewed again by a second engineer, and shared with its contributor's consent. People show as roles and plant tags are removed. Exporting them is the employer's decision.";

// What a person's sign-off rests on that day: role, clearance and the Competency records that count (the one competence rule)
export const basisOf = (ont, personId, onDate) => {
  const p = ont.get(personId);
  return { role: p?.role ?? null, clearance: p?.clearance ?? null, competencies: ont.list("Competency", (c) => c.personId === personId && competenceCounts(c, onDate)).map((c) => c.id).sort() };
};

export const leavesSite = (n, now) => verifiedLive(n) && n.consent?.scope === "beyond" && !!n.beyond && n.beyond.reviewedBy !== n.verifiedBy && !isStale(n, now);

// Why this person may not give the second review, or null when they may (clearance is the action's own bar). One list for
// the action and for the Knowledge Hub's "mayReviewBeyond".
export function beyondRefusal(ont, n, personId, now) {
  if (n?.type !== "KnowledgeNote") return "note not found";
  if (n.state === "withdrawn") return `${n.id} is withdrawn`;
  if (!n.verified) return `${n.id} is not verified on site yet`;
  if (isStale(n, now)) return `${n.id} is due for re-verification first`;
  if (n.consent?.scope !== "beyond") return "the contributor did not consent to use beyond the site";
  if (n.verifiedBy === personId) return "a second reviewer is someone other than the engineer who verified it";
  if ((n.contributorId ?? n.authorId) === personId) return "the contributor does not review their own capture";
  if (n.beyond) return `${n.id} is already reviewed for use beyond the site`;
  if (!basisOf(ont, personId, now.slice(0, 10)).competencies.length) return "a reviewer needs a competence that counts today";
  return null;
}

// What leaves: roles, the class, the step and the words, never a name or a person id. shortcut: a tag-shaped token only is
// removed; an engineer still reads the words before they leave.
// A whole tag token: letters then hyphen segments, or a plant tag of digits, letters, digits. A hyphenated token goes only
// when it has a digit, is all capitals, or starts with a known tag prefix in any case; ordinary hyphenated words stay.
// shortcut: the prefix list is written out (no single source in the ontology); extend it when a new record or position type appears.
const TAG_PREFIX = new Set("PRT AST POS SEN WO ALT PRP PRC DOC PTW RWP BWP BLW CHL HLP SLP GEN DP CL RES".split(" "));
const TAG = /\b[A-Za-z]{1,6}(?:-[A-Za-z0-9_]+)+\b|\b\d{1,3}[A-Za-z]{2,5}\d{1,4}(?:-[A-Za-z0-9]+)*\b/g;
const stripTags = (t) => String(t).replace(TAG, (m) => (/\d/.test(m) || m === m.toUpperCase() || TAG_PREFIX.has(m.split("-")[0].toUpperCase()) ? "[tag removed]" : m));
export const exportNote = (n, view) => ({
  id: n.id, text: stripTags(n.text), template: view.get(n.assetId)?.template ?? null, procedureId: n.procedureId ?? null, step: n.step ?? null,
  contributorRole: n.contributorRole ?? null, consentAt: n.consent.at,
  reviews: [{ role: n.verifierBasis?.role ?? null, at: n.verifiedAt }, { role: n.beyond.basis?.role ?? null, at: n.beyond.at }]
});
