// Attach and capture (floor story design §3): a file from the Ask box or the Plant panel goes to /api/media as base64 JSON,
// and what the ask captured is shown with its notice and a Withdraw (Archive, the default, or Delete). Pure, so node --test
// can load it; app.js reads the files and wires the events.

// FileReader's data URL in, the media route's body out; a browser type's parameters (codecs=opus) are not part of it
export const fileToUpload = (name, type, base64) => ({ contentType: String(type || "").split(";")[0].trim().toLowerCase(), contentBase64: String(base64 || "").replace(/^data:[^,]*,/, ""), name });

export function capturedHtml(captured, notice, esc) {
  if (!captured?.length) return "";
  return `<div class="panel capture" role="status"><p>${esc(notice)}</p><ul class="list">${captured.map((c) => `<li><div>Candidate note <a href="#/object/${esc(c.noteId)}">${esc(c.noteId)}</a> <span class="meta">from ${esc(c.mediaId)}</span></div>
    <form class="btns" data-withdraw="${esc(c.noteId)}"><label class="sr" for="wd-${esc(c.noteId)}">How to withdraw ${esc(c.noteId)}</label><select id="wd-${esc(c.noteId)}" data-mode><option value="archive" selected>Archive (keeps the note withdrawn)</option><option value="delete">Delete (leaves nothing)</option></select><button class="btn">Withdraw</button></form></li>`).join("")}</ul></div>`;
}
