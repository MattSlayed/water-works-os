# Industrial Canvas: shared boards for engineers and agents

Status: **draft, 2026-11-19**, for approval. Prior art: Cognite's Industrial Canvas (Cognite Data Fusion), from the two
product videos of 2025-03-03. Builds on the P&ID drawer (`src/drawings/sheet.mjs`, `/api/plant/sheets`) and saved state
(`src/state.mjs`, ADR 0001).

## 1. Intent

Engineers pull together everything about one plant problem into one place: the P&ID sheet with the item marked, the 3D
view, live trends, work orders, root-cause drafts, figures, notes. They work on it in two ways:

- **At different times.** Someone starts a board. Others pick it up on their own shift, comment, and are told when
  someone @mentions them.
- **Together in a boardroom.** One big screen and one person driving, planning or executing. Some people follow on
  their own laptops.

The board is also **the agent's working context**. When someone asks the Site Agent on a board, the agent gets the board
(its items, highlights and comments) and answers on it, so the people and the agent build the board together. Finished
boards stay linked to what they are about, so later runs can find what was concluded. That makes them memory, not
throwaway screens.

The first behaviour asked for: **clicking a tag on a P&ID sheet highlights it, with an option to go to it in 3D.**

## 2. Goals, non-goals, anti-goals

**Goals**
- Click a tag on a sheet (drawer or board): it highlights, a small panel offers *Show in 3D*, *Upstream*, *Downstream*
  and *Open on canvas*.
- Selecting a tag on a board highlights it on every card that shows it: sheet, 3D, records.
- "Open on canvas" from an alert, a root-cause draft, a work order, a project, a 3D selection or a sheet tag opens a
  board **already filled** around that item. A blank board is also possible.
- Boards are saved, audited, shared, and update live for everyone who has them open.
- Comments with @mentions that notify the person mentioned.
- Ask the Site Agent on the board. Its answer becomes a card with citations, and each cited item can be added as a card.
- From a card: *raise an issue* and *draft a work order*, through the existing actions.
- Boardroom mode: full screen and larger.

**Non-goals (for now)**
- Live cursors, typing indicators, co-editing the same text.
- Freehand drawing and shape tools beyond cards, text notes and straight arrows between cards.
- The agent speaking unprompted. It answers only when asked; unprompted suggestions are a later switch.
- Acting from the board beyond raise issue and draft work order. Setpoints, permits and the like stay in their screens.
- Mobile layout beyond reading a board.

**Anti-goals (a failure even if it works)**
- A shared board that shows anyone something above their clearance, in a card, a title, a comment or an agent answer.
- The board becoming a side door around approvals: everything still goes through the action service and its rules,
  and nothing writes to the control system.
- The agent reading what the person asking may not see.
- A board too slow to drive in a meeting (target: pan and zoom at 60 fps with 30 cards, one of them live 3D).

## 3. Constraints

- **Front end:** vanilla ES modules in `web/`, no build, vendored three.js and no new libraries. **Back end:** Node,
  zero required dependencies.
- **Clearance:** every response is pruned to the acting person with `ont.view(viewer)`, as everywhere else.
- **State:** boards and comments are ontology objects, so `src/state.mjs` saves them and the audit log records each change.
- **Hosting:** one Cloud Run instance (`--max-instances 1`), so live updates can use the existing per-viewer SSE
  broadcast (`src/server.mjs`, `broadcast`).
- **POPIA:** asking the agent sends board text to Claude across the border, which is the disclosure already in place.
  The board shows a one-line notice by its Ask box.
- **Accessibility:** cards are real DOM, reachable by keyboard and labelled. It must work in both themes (CSS tokens in
  `web/styles.css`) and respect reduced motion.

## 4. Approaches

- **A. DOM cards on a pannable, zoomable surface (chosen).** Cards are positioned elements inside one transformed
  layer, built the way the rest of the app is, and each reuses an existing renderer (P&ID SVG, trend charts,
  `mountPlant`, record panels). It is quick because it is mostly reuse, accessible, and keeps text crisp. It gives up
  freehand drawing and rich connectors. Only one card runs live 3D at a time; the others show a still until clicked.
- **B. A whiteboard library (tldraw, Excalidraw).** This would be polished at once, but both are React. That means
  adding a build step and React to a no-build app, tldraw's licence, and still custom-building every plant card.
  Rejected.
- **C. One canvas/SVG scene for the whole board.** It is smooth at hundreds of cards, but a screen reader sees one
  image, and text, scroll and hit-testing must be rebuilt per card. It only pays at a scale boards won't reach. Rejected.

## 5. Decided

From the conversation:
1. Boards serve both async and boardroom use. **Live board updates and presence avatars, no live cursors.**
2. **A board starts from something** ("Open on canvas"), pre-filled. Blank boards are allowed.
3. **See and agree**, plus *raise issue* and *draft work order* from a card.
4. **The board is agent context.** The agent answers **only when asked**: @agent in a comment, or the board's Ask box.
5. **Approach A.**
6. **One clearance level per board** (6.4). Everyone at or above it sees the whole board; nothing is pruned per viewer
   within a board.
7. **Archive or delete, archive is always offered** (6.9). Archived things stay in the board's history, where people
   can see them and the agent can read them as context. Delete is still there for anyone who wants it gone.

## 6. Design

### 6.1 Step 1 first: click a tag on a sheet (drawer)
- Click an element with `data-tag` in the drawer's SVG. Add the `hl` class to it, clear the previous highlight, and
  show a small panel in the drawer: the tag, its type and name (from `/api/objects/:id` via the tag-to-id mapping
  below), and the buttons *Show in 3D*, *Upstream*, *Downstream*, *Open on canvas*.
- *Show in 3D* switches the plant page to its 3D tab, then `state.plant.flyTo(id)` and `highlight([id])`.
- *Upstream* and *Downstream* call `/api/plant/graph/(upstream|downstream)/:id` and highlight every returned item
  present on the sheet, in amber (upstream) or blue (downstream). Items off this sheet are listed by sheet number.
- **Tag to id:** a structure is `plantId(model, "structure", tag)`, a machine is `POS-<tag>`, a line is
  `plantId(model, "line", line)`. The sheet endpoint adds a `{ tag: id }` map to its response, built from the same
  `sheetSeen` lookup, so the client never guesses ids.

### 6.2 Board object
```
Board  { id: "BRD-00001", type: "Board", title, minClearance, status: "open" | "archived", conclusion: null | { text, by, at },
         origin: { id, type } | null, createdBy, at, updatedAt, version,
         cards: [{ id: "c1", kind, ref, x, y, w, h, opts }],      // kinds below
         arrows: [{ id: "a1", from: "c1", to: "c2", label }],
         archived: [{ item: <card|arrow>, by, at, reason }] }      // archived things, kept (6.9)
BoardComment { id: "BCM-00001", type: "BoardComment", boardId, cardId | null, authorId, text, mentions: [personId], at,
               minClearance, archived: null | { by, at } }
```
- Links: `Board -ABOUT-> origin`, `Board -ABOUT-> each card ref`, and `BoardComment -ON-> Board`. These give "Boards
  about this" on any record, and let agents find past boards through `neighbors`.
- **Edits are operations, merged on the server** (my call): `add_card`, `move_card {id, x, y, w, h}`, `archive_card`,
  `delete_card`, `restore_card`, `add_arrow`, `archive_arrow`, `delete_arrow`, `set_title`, `set_level` (raise only),
  and `note_text`. A client sends one operation at a time with the version it saw. The server applies it to the
  current board, so two people moving different cards don't clash. Two edits to the same card resolve last-write-wins
  on that card only. Each operation is one `update_board` action, which is audited.
- **Who may edit:** anyone who can see the board (my call). An archived board is read-only until reopened.
- Typed actions: `create_board`, `update_board`, `comment_on_board`, `archive_comment`, `delete_comment`,
  `close_board`, `reopen_board`, `delete_board`. Agents use the same actions, through the action service.

### 6.3 Card kinds
| kind | ref | renders with | live |
|---|---|---|---|
| `sheet` | sheet number + highlighted tags | `sheetSvg` (drawer endpoint) | no |
| `model3d` | focus ids | `mountPlant`; **one live at a time**, others a still image until clicked | yes |
| `trend` | sensor id(s), window | existing chart code, extending as the plant clock ticks | yes |
| `record` | any object id (work order, alert, issue, RCA draft, asset, project) | existing object payload, compact | on change |
| `figure` | asset id | `web/figures` (anatomy figures) | no |
| `note` | text | plain text, editable by anyone with edit access | no |
| `answer` | agent answer: text + citations | answer renderer from the Site Agent panel; each citation has *Add to board* | no |

### 6.4 Clearance: one level per board (decided)
- **Every board has a `minClearance`**, set at creation. It defaults to the clearance of the zone of its origin (the
  highest zone among the pre-filled cards), or `technician` for a blank board. The creator may raise it, never lower it
  below what its cards need.
- **Visibility is the ordinary check:** `ont.view(viewer).get(board.id)` honours `minClearance`, so the SSE broadcast,
  the agent's `get`/`neighbors` tools and "Boards about this" are all correct with no new pruning code. Comments carry
  their board's `minClearance` too.
- **Everyone who can see a board sees all of it:** cards, notes, arrows, comments, answers and history. Nothing is
  pruned per viewer within a board. This is what makes edits, mentions and the agent safe.
- **Adding a card above the board's level is refused** with a reason ("CHL-A needs supervisor; this board is
  technician"). The server checks every card ref against a viewer at the board's level, on create and on every edit.
  Sheet cards are drawn at the board's level, so a technician board's sheet never shows the chlorine house.
- **@mentions** autocomplete and are accepted only for people at or above the board's level, so a notification never
  carries text to someone who can't open the board.
- **The agent answers at the board's level.** It runs as the asker, with clearance capped at the board's
  (`min(asker, board)`), so a manager's question on a technician board gets an answer every member may read.
- Titles and notes are free text written by members, all of whom are at the board's level. No separate rule is needed.

### 6.5 Opening on canvas (pre-fill)
`POST /api/boards { originId }` builds the cards server-side, pruned to the creator:
- **asset, position or machine:** its P&ID sheet (`sheetOf`) with the tag highlighted, a 3D card focused on it, trend
  cards for `tel.sensorsFor(asset)` (at most 3), and its open work orders as records (at most 3).
- **alert:** the alert record, then everything an asset gets for its asset.
- **RCA draft:** the RCA record first, then everything for its asset, plus the RCA's cited items as records (at most 4).
- **work order:** the work order record, plus everything for its asset.
- **project:** the project record, the project-status record, and the project's assets as one 3D card.
- **sheet tag (from the drawer):** everything for that tag.
- Layout is a simple grid, left to right in the order above. People rearrange from there.

### 6.6 The board page `#/board/:id`
- **Top bar:** back, title, the board's clearance level, undo/redo (the client's own edits this session), **+ Add**
  (search through `/api/objects` and add as a card), presence avatars, Share (copies the link), Boardroom (full screen
  plus larger), **History** (6.9), and a menu (rename, raise level, **Close with conclusion**, Delete board).
- **Left tool rail:** select, pan, note, arrow, comment.
- **Surface:** a dotted grid. Pan by dragging the background, or space plus drag. Zoom with the wheel, pinch, or the
  +/− buttons. *Fit* shows all cards.
- **Cards:** drag the header to move, the corner to resize, the ✕ to remove. Keyboard: Tab between cards, arrow keys
  to move, Delete to remove, Enter to open. Each card's header shows a **type badge** (sheet, 3D, trend, record,
  figure, note, answer).
- **Tag selection:** clicking a tag on any card highlights it on every card showing it, and the side panel shows its
  details and the actions *Show in 3D*, *Upstream*, *Downstream*, *Raise issue*, *Draft work order*.
- **Comments panel** on the right: threads for the board or a card, with @mention autocomplete over Persons. A
  mention calls the `notify` action for that person.
- **Ask box** at the foot of the comments panel, or "@agent" in a comment: it runs the Site Agent with the board as
  context (6.7). The answer appears as an `answer` card.
- **Live:** the board subscribes to the existing SSE stream. An `ontology.upsert` for this board, or for one of its
  comments, refetches the board. Presence works by a heartbeat every 20 s (`POST /api/boards/:id/presence`). The
  server keeps an in-memory map and broadcasts who is here, pruned to viewers.
- **Boardroom mode:** the Fullscreen API, app chrome hidden, `font-size` scaled to 125%, and the comments panel
  collapsible.

### 6.7 The agent on the board
- `POST /api/boards/:id/ask { question }` builds the context:
  - the board title, origin and level, and the conclusion if closed;
  - each card as `kind + ref ids + highlighted tags`;
  - the last 20 comments as `author: text`;
  - the history (archived cards and comments) as a short list marked *archived*, so the agent knows what was tried
    and dropped.

  It passes this to `siteAgent.ask` as a preface to the question. The agent runs as the asker, **capped at the
  board's level** (6.4).
- The answer is stored only as an `answer` card holding its citations. It writes no Answer or project-snapshot record
  (my call). *Add to board* on a citation adds that item as a `record` card.
- **Memory (my call):** the `documents` tool also searches board conclusions, comments and notes, archived ones
  included. Each is cited `BRD-…#conclusion`, `BCM-…`, or `BRD-…#c3`, pruned by the board's level like any other
  object. Past boards are also reachable through `neighbors`, by `Board -ABOUT->` their refs. One line in the Site
  Agent's system prompt tells it boards exist, what a conclusion is, and that archived items are history, not current
  state. Deleted things are gone and are not in memory. Copying boards into Atlas is out of scope; hybrid mode reads
  the graph from memory.
- **Cost (my call):** at most 30 board asks per person per plant day, enforced on the server, with a clear refusal
  message. There is no model call on board edits.
- **The chat and its artifacts (2026-11-20, product owner direction).** "The notes kind of function like a chat box,
  when you speak and depending on the request it can generate artifacts like docs, visualisations etc on the canvas."
  - **The chat card.** The Ask box is a `chat` card on the canvas. It holds a thread: each question, the agent's reply
    with its citations, and the cards that reply made. A member adds one with *+ Chat*, or `@agent` starts one. The
    turns live inside the card, so the card is levelled with its board, and deleting it leaves none of its text.
  - **Artifacts.** Depending on the request, a turn also puts cards on the board:
    - a document (an `answer` card);
    - a trend of the cited sensors over a chosen window (several sensors make one trend card, so there is no separate
      chart kind);
    - spec, 3D, record, sheet, CAD and figure cards;
    - a non-RCA assessment.

    With Claude off, the request's words choose them (a chart, or a report).
  - **The rules.** The agent never edits a board itself. A turn and its cards land as one server-made edit by the
    asking person, at the board's level. Each card is checked exactly as a member's add would be. One that would be
    refused (above the level, or private to named people) is dropped without a word, and nothing above the board's
    level is ever written. Every turn counts toward the 30-a-day cap. Each card made says "Site Agent · <model or
    deterministic> · from <sources>". It can be archived or deleted like any card. An agent turn is not undoable.
    Details: plan phase 4, rulings 22–35.

### 6.9 Archive or delete (decided)
- **Removing anything offers both, with Archive as the default button.** This applies to a card, an arrow, a comment
  or a whole board. *Archive* keeps it in the board's history. *Delete* removes it for good, after a confirmation that
  says it can't be undone and won't be in the agent's memory.
- **Archived** cards and arrows move to `board.archived` with who, when and an optional reason. An archived comment
  gets `archived` set. Both stay readable in **History** (a timeline in the top bar), and *Restore* puts a card back.
- **Deleted** things are removed from the board and the state file. The audit log keeps that a deletion happened (who,
  when, which id) but not the content.
- **Who may delete (my call):** any member may delete a card, an arrow or their own comment. Deleting a whole board is
  for its creator or a supervisor and above. Archiving is open to every member.
- **Close with conclusion:** a member writes "what we decided", or asks the agent to draft it from the board and
  then edits and confirms it. Closing sets `status: "archived"` and makes the board read-only. It stays in "Boards
  about this", in search, and in the agent's memory. *Reopen* is allowed and audited.
- Archived content is labelled as such wherever it appears: on the board, in History, and in the agent's context and
  citations.

### 6.8 API
```
GET  /api/plant/sheets/:n            + tags: { tag: id } (step 1)
POST /api/boards                     { originId? , title? } → board (pre-filled)
GET  /api/boards?about=<id>          boards about an object, pruned
GET  /api/boards/:id                 board (404 below its level)
POST /api/boards/:id/ops             { op, version, ... }          → update_board (merged; 409 only on a stale same-card edit)
POST /api/boards/:id/comments        { text, cardId? }             → comment_on_board (+ notify mentions at the level)
POST /api/boards/:id/comments/:cid/(archive|delete)                → archive_comment / delete_comment
POST /api/boards/:id/(close|reopen)  { conclusion }                → close_board / reopen_board
POST /api/boards/:id/delete                                        → delete_board (creator or supervisor+)
POST /api/boards/:id/ask             { question }                  → answer card (30 per person per plant day)
POST /api/boards/:id/presence        heartbeat
```
All writes are JSON, carry the acting person (as other writes do), are audited, and are refused for a viewer who may
not see the board.

### 6.10 Card sources and assessments (phase 2b, added 2026-11-19)
The point of a board is that engineers pull an asset's evidence onto one surface, work on it together, see the problem
in place, and settle what is wrong with a pump or a part of the plant: by RCA or another assessment.

| kind | ref | renders with | live |
|---|---|---|---|
| `model3d` (extended) | plant ids; `opts.view`: `physical` or `blueprint` | `mountPlant` and its `setMode` | yes |
| `spec` | an asset id | `GET /api/assets/:id/specs` at the board's level: each part's measure, band, unit, procedure step, and the latest reading against the band | on change |
| `trend` (extended) | sensor id, window (4 h, 24 h, 7 d), source | Timebase Historian when connected, else the WaterOS store; the card always says which, and the window | yes |
| `cad` | a DXF drawing in the released plant model (GA, hydraulic profile) | `parseDxf` drawn black on white, like the sheet | no |
| `assessment` | the kind, its subject, and a saved result | made by the server, never by a client: RCA, failure risk, anomaly, band check, filter breakthrough risk, consequence | no |

- **Assessments run at the board's level.** The person who runs one is capped at the board's level, so its inputs and
  result never hold more than the board may show. The result is saved in the card with its inputs, the data source and
  window, who ran it and when. So it goes with the board on delete, like any card, and it is archived with the board.
  An RCA also leaves its usual RCA draft, as it does from an alert page.
- **Show on board:** an assessment names the tags and sensors it rests on. *Show on board* marks them on every sheet,
  CAD and 3D card, and offers the missing evidence as cards (a trend for a cited sensor, the spec for the asset).
- **Provenance is on every card.** Synthetic data is labelled synthetic. The Historian is read, never written.

## 7. Phasing (each phase ships and is usable on its own)
1. **Sheet interaction (drawer):** click to highlight, details panel, Show in 3D, upstream and downstream on the sheet.
2. **Boards core:** the Board object, board level and operations; the page; the card kinds `sheet`, `model3d`,
   `trend`, `record` and `note`; pan/zoom/move/resize; archive, restore and delete of cards, with History; Open on
   canvas from the drawer, a 3D selection, an alert and a work order; live refresh; and "Boards about this" on records.
3. **People:** comments (archive and delete), @mentions with notifications at the board's level, presence avatars,
   boardroom mode, the `figure` card, arrows, Close with conclusion / Reopen, and Delete board.
4. **Agent:** the Ask box and @agent at the board's level; `answer` cards; Add to board; the agent drafting a
   conclusion; the ask cap; `documents` covering board conclusions, comments and notes (archived included, deleted
   not); and the memory line in the prompt.
5. **Acting:** raise issue and draft work order from a card, with the result added as a card.

Phase **2b** (card sources and assessments, §6.10) runs after phase 2 and before phase 3.

## 8. Testing
- Unit: the board level, which covers the default from the origin, a card above the level refused, raise-only, a
  mention below the level refused, and the agent capped at the level. Also: pre-fill per origin type, the tag-to-id
  map, operation merging (two people moving different cards both land), archive/restore, and delete (gone from the
  board and the state file; the audit keeps the id only).
- Server: every endpoint as a manager and as a technician. A technician gets a 404 for a supervisor board and never
  receives a chlorine-house card on a technician board. Writes are refused without access, and a closed board is
  read-only. Audit entries are written.
- Memory: `documents` finds a closed board's conclusion and an archived comment, and does not find a deleted one.
- Eval: two new questions in `data/eval-questions.json` that need board context ("what did the CL-4 board decide?").
- Browser: drive the board in Chrome; screenshot the drawer click, a pre-filled board, and boardroom mode.

## 9. Left to the builder
Exact card sizes and the grid, chart styling, the shape of the presence avatars, the undo stack's depth, the wording of
empty states, and the order of pre-fill cards within the limits above.
