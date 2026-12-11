// Attach and capture (floor story design §3): a file from the Ask box or the Plant panel goes to /api/media as base64 JSON,
// and what the ask captured is shown with its notice and a Withdraw (Archive, the default, or Delete). Pure, so node --test
// can load it; app.js reads the files and wires the events.

// FileReader's data URL in, the media route's body out; a browser type's parameters (codecs=opus) are not part of it
export const fileToUpload = (name, type, base64) => ({ contentType: String(type || "").split(";")[0].trim().toLowerCase(), contentBase64: String(base64 || "").replace(/^data:[^,]*,/, ""), name });

export function capturedHtml(captured, notice, esc) {
  if (!captured?.length) return "";
  return `<div class="panel capture" role="status"><p>${esc(notice)}</p><ul class="list">${captured.map((c) => `<li><div>Candidate note <a href="#/object/${esc(c.noteId)}">${esc(c.noteId)}</a> <span class="meta">from ${esc(c.mediaId)}</span></div>
    <div class="meta">${consentWords(c)}</div>
    ${c.consent === "beyond" ? withdrawConsentHtml(c.noteId, esc) : ""}
    <form class="btns" data-withdraw="${esc(c.noteId)}"><label class="sr" for="wd-${esc(c.noteId)}">How to withdraw ${esc(c.noteId)}</label><select id="wd-${esc(c.noteId)}" data-mode><option value="archive" selected>Archive (keeps the note withdrawn)</option><option value="delete">Delete (leaves nothing)</option></select><button class="btn">Withdraw</button></form></li>`).join("")}</ul></div>`;
}

// POPIA s72: shown beside every Attach, before any file is sent (the model reading it is outside South Africa)
export const ATTACH_NOTICE = "Attached files are read by Google Gemini or Claude, outside South Africa (POPIA s72). The files stay stored in South Africa.";
export const CONSENT_LABEL = "My attached files may also be used beyond this site (training, a sector library), with my name removed and only after a second engineer's review.";
const consentWords = (c) => (c.consent === "beyond" ? "You allowed use beyond this site, with your name removed, after a second engineer's review." : "For use on this site only.");
// a note's reach past the site, in words (consent, then the second review)
export function beyondText(n) {
  if (n.consent !== "beyond") return "On this site only: the contributor did not consent to use beyond it.";
  if (n.beyond) return `Cleared to leave the site: second review by a ${String(n.beyond.role ?? "second engineer").replace(/_/g, " ")} on ${String(n.beyond.at).slice(0, 10)}.`;
  return `The contributor consented to use beyond this site: ${n.group === "verify" ? "verify it on site first, then a second engineer reviews it." : "it needs a second engineer's review."}`;
}

// the contributor's own control to take back permission beyond the site (the server refuses anyone else); shown only where consent is "beyond"
export const withdrawConsentHtml = (noteId, esc) => `<button type="button" class="btn" data-consent-off="${esc(noteId)}">Withdraw permission to use beyond this site</button>`;
