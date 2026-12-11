// Teach It Once (eon-borrow R4): a person on site says or types the steps of a job, one photo each; the words become a
// candidate procedure an engineer verifies, never one a job follows before then.

// Said before a voice note is read: it goes to Gemini, outside South Africa (POPIA s72); the recording stays in South Africa.
export const TEACH_NOTICE = "Reading your voice note sends it to Google Gemini, outside South Africa (POPIA s72). The recording itself stays stored in South Africa.";

const MARKER = /\bstep\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b[\s,;:.-]*/gi;
const BREAK = /(?<=[.!?])\s+|\b(?:then|next|after that|finally)\b[\s,;:-]*/i;

// Spoken or typed words to a list of steps: split on "step <n>" markers when there are any, else on sentence ends and the
// words then, next, after that, finally. shortcut: "next" in "next to the motor" also splits; the person checks the list.
export function stepsFromTranscript(text) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return [];
  const parts = /\bstep\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i.test(t) ? t.split(MARKER) : t.split(BREAK);
  return parts
    .map((s) => (s ?? "").trim().replace(/^(?:firstly|first|and)\b[\s,;:-]*/i, "").replace(/[\s,;:-]+$/, ""))
    .filter(Boolean)
    .map((s) => { const c = s[0].toUpperCase() + s.slice(1); return (/[.!?]$/.test(c) ? c : `${c}.`).slice(0, 500); })
    .slice(0, 30);
}
