# UI track: the floor story, end to end (Playwright MCP)

Run by the live loop's UI agents with the Playwright MCP tools (`browser_navigate`, `browser_snapshot`, `browser_click`,
`browser_type`, `browser_select_option`, `browser_file_upload`, `browser_take_screenshot`). Not run by npm. It walks the
ten steps of the spec story (docs/superpowers/specs/2026-11-21-site-agent-floor-story-design.md, "The floor story the
slice must reproduce") through the web console as the people in it, and records a pass or a fail with a screenshot for
each step.

## Setup

1. Start a fresh server, no saved state, on a free loopback port (never 18841), with every paid key unset:
   `env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN -u WWOS_LLM -u WWOS_LLM_PROVIDER -u WWOS_GEMINI_API_KEY
   -u WWOS_GEMINI_PROVIDER -u WWOS_EMBED_URL WWOS_STATE_FILE= node apps/server/server.mjs 18960`. The Site Agent then answers
   deterministically and the captures are stored as "needs a transcript". The product meter has only a monthly cap per
   site and does not enforce the live harness caps ($1 a round, $5 in total), so this track makes no paid calls.
2. Paid perception and synthesis are graded only by Tracks E and F, under the harness meter. Here, grade the
   deterministic answers and the "needs a transcript" path.
3. The artefacts are `scripts/live/fixtures/floor-story/` (all synthetic, see its README). Upload them with
   `browser_file_upload` using their absolute paths.
4. The acting person is the `#role` select in the header. Switch it with `browser_select_option` before each step.
5. Write the result to `.superpowers/live/round-N/UI-floor-story.json`: `{ steps: [{ n, title, pass, evidence,
   screenshot }] }`. A screenshot is evidence, never a score on its own.

## Checks on every step

- The left menu still has exactly 7 items (`[data-nav]`): ask, console, plant, work, projects, records, agents. No new
  top-level view, no side tabs.
- No person's name appears in a rollup, a pattern, a dream item or a capture notice. Contributors are credited only on
  a verified lesson.
- A removal offers Archive (the default) and Delete.

## Steps

1. **Capture** (as P-028, millwright). Go to `#/ask`. Attach `voice-note.wav` and `gauge-photo.png` with the file input
   in `#askf`. Type "soft foot again on B, shimmed the drive end 0.2 mm, check the base bolts after a start" and send.
   Pass: the answer shows the capture notice, a link to each candidate note, and a Withdraw form whose select defaults
   to Archive.
2. **Perception** (as P-028). Open the candidate note from the notice (`#/object/<KN id>`), or Records > Knowledge.
   Pass: it says it needs a transcript, and the file is listed by name for P-028. (A real transcript holding "soft foot"
   is Track F's check.)
3. **Candidate knowledge** (as P-028, then P-012). The note is a candidate with its media, transcript, model and the
   contributor by role. As P-012 (process controller), the raw recording link is not offered; the transcript line ("needs
   a transcript" here) is.
4. **Delegation** (as P-028). Ask "Why is HLP-B vibrating?". Then open Console > Works console > Agent activity. Pass: the Site Agent run
   is at the top with Root Cause and Technician Copilot runs indented beneath it, each "· delegated", acting for P-028.
   Open the Site Agent run (`#/run/<id>`): its "Delegated runs" list names them.
5. **Brainstorm** (as P-002, reliability engineer). Open a board (Plant > a board), comment "@agent brainstorm how to
   stop HLP-B soft foot coming back". Pass: at most four idea cards appear on the canvas, each with a cite, and a
   separate "already tried" list from closed boards (or a line saying there is none).
6. **Verification** (as P-002). Records > Knowledge, the capture note: choose its scope and verify it. Pass: it moves to
   verified.
7. **Lesson** (as P-029, another millwright, on an HLP pump job at the matching step). Work > Mine, open the job's
   step view. Pass: "Lesson for this step" shows the note's text and "shared by" its contributor.
8. **Rollup** (as P-008, shift supervisor, then P-001). Console > Works console > Start of shift. Pass: P-008 reads "Z07 today" style
   topics by asset (for example "HLP-B: soft foot recurring, 1 capture, 1 verified") and no names; P-001 reads the
   site rollup.
9. **Dream** (as P-001 run it, as P-002 review it). Agents > Plant Dream, run it (or the day job runs it). As P-002 open
   Agents > Agents, the `#dream` panel, or Console > Works console > Start of shift. Pass: merges are listed with Undo merge; the
   contradiction item says "a person decides" and has no auto action; Accept, Dismiss and Edit work on an open item.
   As P-043 (accounts clerk) the report summary is not shown.
10. **Record** (as P-001). Agents > Audit log. Pass: rows for upload_media, the capture, the asks, the delegated runs,
    the verification, the brainstorm cards and the dream report, each with an object you can open.
