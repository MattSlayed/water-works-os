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

// ---------- Teach It Once (eon-borrow R4): the form on the asset page's Procedure tab, and the candidate on the procedure page ----------
// POPIA s72: shown beside "Read my steps", before any call (the same words as src/teach.mjs)
export const TEACH_NOTICE = "Reading your voice note sends it to Google Gemini, outside South Africa (POPIA s72). The recording itself stays stored in South Africa.";
export const teachStepsHtml = (steps, esc, from = 0) => steps.map((t, k) => { const i = from + k; return `<li><label class="field">Step ${i + 1}<textarea data-tstep="${i}" rows="2" maxlength="500">${esc(t)}</textarea></label><label class="field">One photo for this step (optional)<input type="file" accept="image/jpeg,image/png" capture="environment" data-tphoto="${i}"></label></li>`; }).join("");
export const teachHtml = (tag, esc) => `<details class="teach"><summary>Teach it once: speak the steps of a job on ${esc(tag)}</summary>
  <p class="meta">It becomes a candidate procedure, never released, until an engineer verifies it.</p>
  <p class="meta">${esc(TEACH_NOTICE)}</p>
  <label class="field">Voice note (optional: without one, type the steps)<input type="file" id="tvoice" accept="audio/*" capture></label>
  <div class="btns"><button type="button" class="btn" id="tiread">Read my steps</button></div>
  <p class="meta" id="tmsg" role="status"></p>
  <ol class="list" id="tsteps"></ol>
  <div class="btns"><button type="button" class="btn" id="tadd">Add a step</button><button type="button" class="btn primary" id="tsend">Submit for an engineer to verify</button></div></details>`;

const when = (iso) => String(iso ?? "").slice(0, 10);
const uncoveredHtml = (list, esc, lead) => `<p><b>Class steps with a hazard or a reading this procedure does not cover</b> (${esc(lead)}):</p><ul class="list">${list.map((s) => `<li>${esc(s.text)}${s.hazard ? ` <span class="meta">Hazard: ${esc(s.hazard)}</span>` : ""}${s.reading ? ` <span class="meta">Reading: ${esc(s.reading.measure)}${s.reading.partName ? ` on ${esc(s.reading.partName)}` : ""}</span>` : ""}</li>`).join("")}</ul>`;
// the candidate (or verified) taught procedure on the procedure page: what it is, what was said, and the engineer's Verify
export function taughtHtml(p, rawUrl, esc) {
  if (p?.source !== "teach-it-once") return "";
  const by = `a ${esc(String(p.contributorRole ?? "person").replace(/_/g, " "))}`, stale = !!p.taughtStale, verified = p.state === "verified", unc = p.uncovered || [];
  const lead = verified
    ? `<p><b>Taught on site</b> and verified by an engineer, ${esc(when(p.verifiedAt))}; taught by ${by} on ${esc(when(p.created))}. It serves this asset only; the class procedure is unchanged. To change the class procedure, propose a version of it. A person approves that separately.</p>`
    : `<p><b>Candidate procedure</b>, taught on site by ${by} on ${esc(when(p.created))}.</p><p>Not released and not used for any job: an engineer verifies it first.</p>`;
  const staleNote = stale ? `<p><b>Stale</b>: the class procedure has moved on since this was verified. Jobs on this asset follow the class procedure until an engineer verifies it again.</p>` : "";
  const carried = verified && !stale ? (p.steps || []).filter((s) => s.classStep != null) : [];
  const taught = (p.steps || []).filter((s) => s.classStep == null);
  const photo = (s) => (s.photo ? (s.photo.raw ? ` <a href="${esc(rawUrl(s.photo.id))}">Photo for step ${esc(s.step)}</a>` : ` <span class="meta">Photo not available to you</span>`) : "");
  return `<section class="panel taught">${lead}${staleNote}
    <ol>${taught.map((s) => `<li>${esc(s.text)}${photo(s)}</li>`).join("")}</ol>
    ${carried.length ? `<p><b>Carried in from the class procedure</b>: its safety steps stay in force on this asset.</p><ul class="list">${carried.map((s) => `<li>${esc(s.text)}${s.hazard ? ` <span class="meta">Hazard: ${esc(s.hazard)}</span>` : ""}</li>`).join("")}</ul>` : ""}
    ${unc.length && (!verified || stale) ? uncoveredHtml(unc, esc, "they are carried in when you verify") : ""}
    ${p.voice?.raw ? `<p><a href="${esc(rawUrl(p.voice.id))}">Play the voice note</a></p>` : ""}
    ${p.transcript ? `<details><summary>What was said</summary><p>${esc(p.transcript)}</p></details>` : ""}
    ${p.mayVerifyTaught ? `<div class="btns"><button class="btn primary" id="tverify">${stale ? "Verify again against the current class procedure" : "Verify this procedure"}</button></div>` : ""}</section>`;
}

// Teach and procedure-page helpers (final review items 6-9), pure so they can be tested without a browser
// Read my steps replaces the rows only when every row is empty (no text, no photo); otherwise it appends, so nothing typed or chosen is lost
export const readMode = (rows) => (rows.every((r) => !String(r.text).trim() && !r.photo) ? "replace" : "append");
export const procSuffix = (p) => (p.version != null ? `v${p.version}` : p.state === "candidate" ? "(candidate)" : "(taught on site)");
export const procFrom = (p, doc) => (doc ? doc.title : p.documentId || "taught on site");
export const versionLabel = (v) => (v.version != null ? `v${v.version}` : v.title || v.id);
// one neutral line for a procedure that is hidden or missing: it does not say which
export const NOT_OPEN = "This procedure is not open to you or does not exist.";
