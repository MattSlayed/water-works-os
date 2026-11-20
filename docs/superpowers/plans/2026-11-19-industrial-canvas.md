# Industrial Canvas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Phase 1 of the Industrial Canvas. In the P&ID drawer, clicking a tag selects and highlights it, shows its
details, jumps to it in 3D, and marks what is upstream and downstream of it on the sheet. Phases 2 to 5 are outlined
here, each to be detailed in its own plan when it starts.

**Architecture:**
- The server's sheet endpoint also returns the 3D id of every tag it drew (`tags`), so the client never guesses ids.
- The upstream/downstream walk also returns, for each item, the sheet it is drawn on.
- The drawer wires clicks and keys on `data-tag` elements to a small details panel. That panel reuses the plant
  page's existing `setTab`, `state.plant.flyTo` and `state.plant.highlight`.

**Tech Stack:** Node 22 (zero dependencies, `node --test`), vanilla ES modules in `web/`, three.js already vendored.

**Spec:** `docs/superpowers/specs/2026-11-19-industrial-canvas-design.md` (approved 2026-11-19). Phase 1 = §6.1.

## Global Constraints

- No new dependencies, front or back, and no build step.
- Every response is pruned to the acting person. The tag map includes only tags the viewer may see; a hidden tag never
  appears in any response.
- The sheet stays our own escaped SVG. Text from the API goes into the DOM through `esc()` or `textContent`, never raw.
- Both themes work and reduced motion is respected. Every clickable tag is reachable and usable by keyboard.
- Colours on the navy sheet: selected `#ffffff`, upstream amber `#fbbf24`, downstream cyan `#22d3ee`. The spec says
  "blue"; cyan is used because pale-blue linework is already the sheet's base colour.

## Review Focus

1. **A tag with no 3D object** (instrument bubble, typical `15HFA##`, tag-table row). Expected: it selects and shows
   details, but *Show in 3D*, *Upstream* and *Downstream* are absent. Test in Task 1 (`tags` excludes it) and check by
   hand in Task 3.
2. **An off-sheet connector** (for example `16UGH01 · sheet 07` on sheet 05). Expected: it selects, and *Show in 3D*
   works, since the item is visible, only drawn on another sheet. Test in Task 1 (`tags` includes it).
3. **Switching sheet, or persona, while something is selected.** Expected: the new sheet starts with no selection and
   the panel clears. Nothing from the previous sheet lingers. Check by hand in Task 3.
4. **Nothing upstream** (the walk returns no items, for example from the intake pump house `10UPA01`). Expected: the
   message "Nothing upstream of 10UPA01 in the released model". Check by hand in Task 3.
5. **A technician's walk passing through hidden plant.** Expected: hidden items don't appear in the walk, in the
   off-sheet list, or as sheet numbers. Test in Task 1 (`sheet` field on walk items only for items in the response).

---

### Task 1: Server — tag→id map on sheets, sheet numbers on walks

**Files:**
- Modify: `src/drawings/sheet.mjs` (return `drawn`)
- Modify: `src/server.mjs` (sheet route adds `tags`; graph route adds `sheet` per item)
- Test: `test/sheet.test.mjs`, `test/server.test.mjs`

**Interfaces:**
- Produces: `sheetSvg(xml, visible)` → `{ number, rev, title, svg, drawn: string[] }`. `drawn` lists every equipment,
  machine and off-sheet tag drawn (not instruments, not tag-table rows).
- Produces: `GET /api/plant/sheets/:n` → `{ number, rev, title, svg, tags: { [tag]: id } }`. `id` is
  `plantId(model, "structure", tag)` if that object exists and is visible, else `POS-<tag>` if that exists and is
  visible. A tag with neither is left out (this covers the typical `15HFA##`).
- Produces: `GET /api/plant/graph/(upstream|downstream)/:id` items gain `tag` and `sheet`. `tag` is the object's tag
  (structure tag, or the position tag); `sheet` is `RB-PID-NN` from `sheetOf(tag)`, or `null`.

- [ ] **Step 1: Write the failing tests**

In `test/sheet.test.mjs`:
```js
test("drawn lists equipment, machines and off-sheet tags, not instruments", () => {
  const s = sheetSvg(xml("05"));
  assert.ok(s.drawn.includes("15UFB01") && s.drawn.includes("16UGH01"));   // equipment, off-sheet
  const s1 = sheetSvg(xml("01"));
  assert.ok(s1.drawn.includes("RWP-A"));                                    // machine
  assert.ok(!s1.drawn.includes("11CF01"));                                  // instrument
});
```
In `test/server.test.mjs`:
```js
test("sheet tags map to 3D ids for what the viewer may see; walks carry sheet numbers", async () => {
  const s = (await call("/api/plant/sheets/RB-PID-01")).json;
  assert.equal(s.tags["10UPA01"], "PM-RB-A:STR-10UPA01");
  assert.equal(s.tags["RWP-A"], "POS-RWP-A");
  const t = (await call("/api/plant/sheets/RB-PID-07", { as: techId() })).json;
  assert.ok(!("16UHC01" in t.tags) && !("CHL-A" in t.tags));
  assert.equal((await call("/api/plant/sheets/RB-PID-05")).json.tags["15HFA##"], undefined);
  assert.equal((await call("/api/plant/sheets/RB-PID-05")).json.tags["16UGH01"], "PM-RB-A:STR-16UGH01");
  const up = (await call(`/api/plant/graph/upstream/${encodeURIComponent("PM-RB-A:STR-14UGE04")}`)).json;
  const pump = up.items.find((i) => i.id === "PM-RB-A:STR-10UPA01");
  assert.equal(pump.tag, "10UPA01"); assert.equal(pump.sheet, "RB-PID-01");
});
```
Note: the model id in these tests is the one released when this test runs. Earlier tests in `server.test.mjs` release
rev B, so read it from `/api/plant` (`model.id`) if the assertions on `PM-RB-A` fail for that reason.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --test test/sheet.test.mjs test/server.test.mjs`
Expected: the new tests FAIL (`drawn` and `tags` are undefined).

- [ ] **Step 3: Implement.** In `sheetSvg`, collect `drawn` from the `nodes` map keys plus each node's `machines`. In
  the sheet route, map `drawn` through a `tagId(v, tag)` helper next to `sheetSeen`, using the same visibility. In the
  graph route, add `tag` (from the object: `.tag`, or the `POS-` suffix) and `sheet` via `sheetOf` imported from
  `src/drawings/make.mjs`.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `node --test test/sheet.test.mjs test/server.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit** — `feat: sheets map their tags to 3D ids; walks say which sheet each item is on`

### Task 2: Renderer — focusable tags and selection classes

**Files:**
- Modify: `src/drawings/sheet.mjs`
- Test: `test/sheet.test.mjs`

**Interfaces:**
- Produces: every `<g class="eq …" data-tag>` element (equipment, machine, off-sheet) has `tabindex="0"`,
  `role="button"` and `aria-label="<tag> <class>"`. The SVG `<style>` defines `.sel`, `.up` and `.dn`. They replace
  the old `.hl`, with the colours from Global Constraints.

- [ ] **Step 1: Write the failing test**
```js
test("tags are keyboard-focusable buttons with labels, and the sheet styles sel/up/dn", () => {
  const s = sheetSvg(xml("01")).svg;
  assert.match(s, /<g class="eq" data-tag="10UPA01" tabindex="0" role="button" aria-label="10UPA01 pump house">/);
  assert.match(s, /<g class="eq m" data-tag="RWP-A" tabindex="0" role="button" aria-label="RWP-A machine">/);
  for (const c of [".sel", ".up", ".dn"]) assert.ok(s.includes(c), c);
  assert.doesNotThrow(() => parseXml(s));
});
```
- [ ] **Step 2: Run it and confirm it fails** — `node --test test/sheet.test.mjs`
- [ ] **Step 3: Implement** the attributes in the three `<g class="eq…">` templates, and the three style rules,
  modelled on the current `.hl` rule. Add `.eq{cursor:pointer}` and a focus outline `.eq:focus{outline:none}` plus
  `.eq:focus rect,.eq:focus path{stroke:#fbbf24}`.
- [ ] **Step 4: Run the tests and confirm they pass** — `node --test test/sheet.test.mjs`
- [ ] **Step 5: Commit** — `feat: P&ID tags are focusable buttons; selected, upstream and downstream styles`

### Task 3: Drawer — select, details, Show in 3D, upstream, downstream

**Files:**
- Modify: `web/app.js` (plant view, the drawer block after `const stage = …`)
- Modify: `web/styles.css` (details panel)

**Interfaces:**
- Consumes: `tags` and walk `items[].tag/.sheet` (Task 1); the `.sel/.up/.dn` classes (Task 2); `setTab("3d")`,
  `state.plant.flyTo(id)`, `state.plant.highlight(ids)` (existing, in the plant view); `api()`, `esc()`, `toast()`.
- Produces: a `#drawsel-panel` section in the drawer, below the meta line.

- [ ] **Step 1: Implement the selection.** A delegated `click` handler, and `keydown` for Enter and Space, on
  `#drawsvg` finds `e.target.closest("[data-tag]")`. It then:
  - clears `.sel/.up/.dn` from the sheet;
  - adds `.sel` to the element;
  - renders the panel.

  Loading a new sheet clears the panel. The panel holds:
  - the tag, and the object's `name` and `type` from `GET /api/objects/<id>` when `tags[tag]` exists (else
    "Drawn here only, no plant object");
  - buttons, only when the tag has an id:
    - *Show in 3D*: `await setTab("3d"); state.plant?.flyTo(id); state.plant?.highlight([id]);` then close the drawer;
    - *Upstream* and *Downstream*: fetch the walk, add `.up`/`.dn` to every element whose `data-tag` is an item's
      `tag`, then list the items not on this sheet, grouped by `sheet` ("Also upstream: RB-PID-01: 10UPA01, 11UGA01 ·
      not on a sheet: …"). An empty walk shows the message from Review Focus 4.
- [ ] **Step 2: Add the panel styles** (`.drawsel-panel`: margin, the buttons in a `.btns` row, and the off-sheet list
  in `.meta`). Use the existing tokens only.
- [ ] **Step 3: Syntax check** — `node --check web/app.js`. Expected: no output.
- [ ] **Step 4: Check in the browser** (`node src/server.mjs 8841`, Chrome, `/#/plant`, open Drawings):
  - sheet 04, click `14UGE04`: it turns white and the panel shows "14UGE04 · Structure";
  - *Upstream*: `13UGD01` turns amber, with "Also upstream: RB-PID-01: …";
  - *Downstream*: the filters' off-sheet connectors turn cyan;
  - *Show in 3D*: the 3D tab opens on CL-4, highlighted;
  - sheet 05, click `15HFA##`: details only, no buttons (Review Focus 1);
  - switch sheet: the panel clears (Review Focus 3);
  - Tab to a tag and press Enter: it selects.

  Screenshot the selection and the upstream highlight.
- [ ] **Step 5: Full suite** — `node --test` → all pass. **Commit** — `feat: click a P&ID tag to select it, show it in 3D, and mark upstream and downstream`

---

## Phases 2–5 (outline; each gets its own detailed plan when it starts)

- **Phase 2, boards core:** detailed below, in "Phase 2 — detailed tasks" (Tasks 2.1–2.7).
- **Phase 2b, card sources and assessments (§6.10):** detailed below, in "Phase 2b — detailed tasks" (Tasks 2b.1–2b.8).
- **Phase 3, people (§6.6):** detailed below, in "Phase 3 — detailed tasks" (Tasks 3.1–3.11). Comments with archive
  and delete, @mentions notified at the board's level, presence avatars, boardroom mode, the `figure` card, arrows,
  undo/redo, a captured still for inactive 3D cards, and the four 2b leftovers. (Close with conclusion and Delete board
  moved to phase 2.)
- **Phase 4, agent (§6.7):** detailed below, in "Phase 4 — detailed tasks" (Tasks 4.1–4.11).
  - `/api/boards/:id/ask` with the board as context, capped at the board's level, and the 30-per-person cap.
  - `answer` cards with Add to board, and the agent drafting a conclusion.
  - `documents` searching board conclusions, comments and notes; a line in the Site Agent prompt; two eval questions.
  - Pre-fill from an RCA draft and a project (deferred from phase 2), and per-card `Board -ABOUT->` links with an
    ontology `unlink`, so `neighbors` finds boards by their cards.
  - The phase-2/3 ledger items: board actions human-only (no agent board proposals), runs read as nobody at the board's
    level, History names, and a raw raise telling the room.
- **Phase 5, acting (§2):** detailed below, in "Phase 5 — detailed tasks" (Tasks 5.1–5.3). *Raise issue* and *Draft
  work order* on a card, via `raise_issue` / `create_work_order`, with the result added as a `record` card.

---

## Phase 2 — detailed tasks

**Goal:** Boards core. A board is a saved, audited ontology object with one clearance level. It opens pre-filled from a
plant item, an alert or a work order, or blank. It shows `sheet`, `model3d`, `trend`, `record` and `note` cards on a
pannable, zoomable surface. People move, resize, archive, restore and delete cards, close and reopen the board, and see
each other's edits live.

**Architecture:**
- `src/boards.mjs` is the pure model: the level a card needs, operation merging (`applyOp`), pre-fill (`prefill`) and
  what a board is about (`aboutIds`). It never writes to the ontology.
- Five actions in `src/actions.mjs` do every check and every write: `create_board`, `update_board`, `close_board`,
  `reopen_board` and `delete_board`. The `/api/boards` routes are thin: they invoke the actions and map refusals to
  status codes. So a crafted `POST /api/actions/update_board` meets the same checks.
- `web/board.js` exports `mountBoard`. `web/app.js` routes `#/board/:id` to it and hands it every SSE event.

**Spec:** §6.2–6.6, 6.8, 6.9 and §7 item 2 of `docs/superpowers/specs/2026-11-19-industrial-canvas-design.md`.

**Rulings (where this plan departs from or narrows the spec):**
1. **Pre-fill origins in phase 2:**
   - covered: asset, position, machine (MachinePlacement), structure, sheet tag, alert and work order. A sheet tag
     arrives as its 3D id, so it is one of the plant types.
   - **deferred to phase 4:** RCA draft and project pre-fill. §7 lists only the drawer, a 3D selection, an alert and a
     work order for phase 2.
   - anything else the viewer can see gets a single `record` card of itself.
2. **Links:** only `Board -ABOUT-> origin` is written. "Boards about this" is computed from the board's content
   (`aboutIds`: the origin, live cards and archived cards). The ontology has no unlink, so a per-card ABOUT link
   would outlive a deleted card, and a deletion must leave no trace (§6.9). Per-card links, with an `unlink`, arrive
   with the agent's `neighbors` in phase 4.
3. **Close/Reopen and Delete board move from phase 3 into phase 2.** The conclusion is a plain text field. The agent
   drafting it stays in phase 4.
4. **Merging:** edits to the same card are last-write-wins. There are only two kinds of 409:
   - an operation on a card that was archived or deleted after the client's `version`;
   - any operation on a closed board.
5. **Board decisions are redacted and levelled.** The Decision for a board action keeps only
   `{ boardId, originId, op, id }` and carries the board's `minClearance`. Otherwise it would keep note text and titles
   after a delete (§6.9) and show them below the board's level (§6.4).
6. **Drawn at the board's level:** any `GET` with `?level=<clearance>` is served as the viewer capped at that level.
   It never raises. Sheet and 3D cards use it, so a manager on a technician board sees the technician's sheet (§6.4).
7. **Inactive `model3d` cards** show a labelled placeholder ("3D · POS-HLP-B · Show live"), not a captured still. A
   still needs `preserveDrawingBuffer` in `web/plant.js`; that is phase 3.
8. **Deferred to phase 3:** undo/redo, presence, Share, Boardroom, the arrow and comment tools.
9. **Who may do what:** `delete_board` is human-only (ceiling `"human"`). `set_level` may not go above the actor's
   own clearance.

## Global Constraints (phase 2)

- No new dependencies and no build step. Ids come from the shared action counter (`nextId("BRD")`), so tests match
  `/^BRD-\d{5}$/`, never a fixed number.
- **One level per board:**
  - `minClearance` defaults to the highest level its pre-filled cards and origin need, else `technician`;
  - it is raise-only;
  - every card ref is checked against a viewer at the board's level, on create and on every operation.
- **Refusal wording is pinned**, because the server maps on it:
  - `"<label> needs <level>; this board is <level>"`, where the label is `positionTag`, else `tag`, else `title`,
    else the id;
  - `"card <cid> is no longer on the board"` → 409;
  - `"<boardId> is closed; reopen it to edit"` → 409;
  - `"a board's level is only raised"`;
  - `"you can't raise a board above your own clearance"`;
  - `"only the board's creator or a supervisor deletes a board"` → 403;
  - `"<key> <id> not found"`, from the existing `validate` → 404.
- Phase 2 card kinds: `sheet`, `model3d`, `trend`, `record` and `note`. `figure` and `answer` are refused with
  `"<kind> cards are not available yet"`.
- API text reaches the DOM only through `esc()` or `textContent`. Cards are real DOM, reachable by Tab and labelled.
  Both themes use the tokens in `web/styles.css`. Reduced motion is respected: no animated pan or zoom.
- Wherever something is removed, Archive is the default button. Delete asks once: "Delete for good? This can't be
  undone, and it won't be in the agent's memory."

## Review Focus (phase 2)

1. **Two people editing the same board.**
   - Moves of different cards with the same `version` both land.
   - Moving a card that someone has archived meanwhile gets a 409, and the client refetches.
   - Tests: Task 2.1 (`applyOp`) and Task 2.4 (two personas over HTTP).
2. **A card above the level through a crafted request.**
   - `POST /api/actions/update_board` with a CHL-A ref on a technician board.
   - `create_board` with `cards` or `minClearance` slipped into its params.
   - `restore_card` re-checks the level.
   - Expected: refused with the pinned reason, and the board unchanged. Tests: Task 2.1, Task 2.3 and Task 2.4.
3. **Delete vs archive leaving traces.**
   - After `delete_card` and `delete_board`, the note text and title appear nowhere in `snapshotOf(sys)`: not in the
     objects, decisions, links or audit.
   - The board id stays in `audit` and in `removed`.
   - An archived card does stay.
   - Test: Task 2.3.
4. **A technician meets a supervisor board.**
   - Through: `GET` by id, `?about=`, `/api/objects?type=Board`, the SSE stream, and a board raised above them while
     they have it open.
   - Expected: 404 everywhere, and no event carrying the board id.
   - Test: Task 2.4.
5. **An origin the viewer can't see** (technician, `originId: "AST-50676"`).
   - Expected: 404, with no Board and no Decision created.
   - Pre-fill for a visible origin leaves out whatever the creator can't see.
   - Tests: Task 2.3 and Task 2.4.

---

### Task 2.1: Board model — level, operations, merging

**Files:**
- Create: `src/boards.mjs`
- Test: `test/boards.test.mjs` (new; one `createSystem({ seed: 7 })` shared by the file)

**Interfaces:**
- Produces from `src/boards.mjs`:
  - `KINDS = ["sheet", "model3d", "trend", "record", "note"]`
  - `SIZE = { sheet: [660, 440], model3d: [660, 440], trend: [340, 200], record: [340, 220], note: [260, 180] }`
  - `refIds(card) → string[]` (`card.ref.ids`; `[]` for a note)
  - `neededLevel(ont, id) → clearance | null`: the lowest of `CLEARANCES` whose `ont.view({ id: null, clearance })`
    sees `id`.
  - `checkCard(ont, board, card) → string | null`. It returns the pinned level reason for the first ref above
    `board.minClearance`. It also refuses:
    - a kind outside `KINDS`;
    - a ref that doesn't exist;
    - a trend ref that isn't a `Sensor`;
    - a sheet that isn't a released sheet number.
  - `applyOp(ont, board, op, { actor, at, version }) → nextBoard`. It throws `Error(reason)` and never mutates `board`.
    Each success sets `version + 1` and `updatedAt: at`.
  - `aboutIds(board) → string[]`: the unique origin id, live card refs and archived card refs.
- Card: `{ id: "c<n>", kind, ref: { ids: string[], sheet?: "RB-PID-NN", n?: minutes }, x, y, w, h, opts: { text? } }`.
- Board: §6.2 plus `cardSeq`, the last card number used, so a deleted `c3` is never reissued.
- Operations (`{ op, ... }`):
  - `add_card { card }`: `w`/`h` default from `SIZE`; `x`/`y` default to 40.
  - `move_card { id, x, y, w, h }`: finite numbers; `w` and `h` are clamped to 120–2400.
  - `archive_card { id, reason? }`: moves the card to `archived` as `{ item, by, at, reason }`.
  - `restore_card { id }`: re-runs `checkCard`.
  - `delete_card { id }`: removes the card from `cards` or `archived`.
  - `set_title { title }`: 1–120 characters.
  - `set_level { level }`.
  - `note_text { id, text }`: note cards only; at most 4000 characters.

- [ ] **Step 1: Write the failing tests** (`test/boards.test.mjs`):
```js
const sys = createSystem({ seed: 7 }), { ont } = sys;
const at = "2026-10-14T06:00:00.000Z", sup = { id: "P-008", clearance: "supervisor" }, tech = { id: "P-028", clearance: "technician" };
const B = (cards = [], x = {}) => ({ id: "BRD-T", type: "Board", title: "t", minClearance: "technician", status: "open", version: 3, cardSeq: cards.length, cards, arrows: [], archived: [], origin: null, ...x });
const rec = (id, cid) => ({ id: cid, kind: "record", ref: { ids: [id] }, x: 0, y: 0, w: 340, h: 220, opts: {} });
const op = (b, o, actor = sup, version = b.version) => applyOp(ont, b, o, { actor, at, version });

test("neededLevel is the lowest clearance that sees the object", () => {
  assert.equal(neededLevel(ont, "AST-85704"), "technician");      // HLP-B, Z07
  assert.equal(neededLevel(ont, "AST-50676"), "supervisor");      // CHL-A, Z06
  assert.equal(neededLevel(ont, "NOPE"), null);
});
test("a card above the board's level is refused with a reason; at the level it lands as c1", () => {
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "record", ref: { ids: ["AST-50676"] } } }), { message: "CHL-A needs supervisor; this board is technician" });
  const b = op(B(), { op: "add_card", card: { kind: "record", ref: { ids: ["AST-85704"] } } });
  assert.deepEqual([b.cards[0].id, b.cards[0].w, b.version, b.cardSeq], ["c1", 340, 4, 1]);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "trend", ref: { ids: ["AST-85704"] } } }), /not a sensor/);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "sheet", ref: { ids: [], sheet: "RB-PID-99" } } }), /no sheet RB-PID-99/);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "figure", ref: { ids: [] } } }), /figure cards are not available yet/);
});
test("two people moving different cards both land; the same card is last-write-wins", () => {
  let b = B([rec("AST-85704", "c1"), rec("WO-26043", "c2")]);
  b = op(b, { op: "move_card", id: "c1", x: 100, y: 0, w: 340, h: 220 }, sup, 3);
  b = op(b, { op: "move_card", id: "c2", x: 0, y: 500, w: 340, h: 220 }, tech, 3);
  assert.deepEqual([b.cards[0].x, b.cards[1].y, b.version], [100, 500, 5]);
  b = op(b, { op: "move_card", id: "c1", x: 900, y: 0, w: 99999, h: 220 }, tech, 3);
  assert.deepEqual([b.cards[0].x, b.cards[0].w], [900, 2400]);
});
test("an edit to a card archived since the client's version is stale; an unknown card is not", () => {
  const b = op(B([rec("AST-85704", "c1")]), { op: "archive_card", id: "c1" });
  assert.throws(() => op(b, { op: "move_card", id: "c1", x: 1, y: 1, w: 340, h: 220 }, tech, 3), /card c1 is no longer on the board/);
  assert.throws(() => op(b, { op: "move_card", id: "c9", x: 1, y: 1, w: 340, h: 220 }), /no card c9/);
});
test("archive keeps a card in history, restore puts it back, delete removes it from either", () => {
  let b = op(B([rec("AST-85704", "c1")]), { op: "archive_card", id: "c1", reason: "not the cause" });
  assert.deepEqual([b.cards.length, b.archived[0].item.id, b.archived[0].by, b.archived[0].reason], [0, "c1", "P-008", "not the cause"]);
  b = op(b, { op: "restore_card", id: "c1" });
  assert.deepEqual([b.cards[0].id, b.archived.length], ["c1", 0]);
  b = op(op(b, { op: "archive_card", id: "c1" }), { op: "delete_card", id: "c1" });
  assert.ok(!JSON.stringify(b).includes("AST-85704"));
});
test("the level is raise-only and never above the actor", () => {
  const b = op(B(), { op: "set_level", level: "supervisor" });
  assert.equal(b.minClearance, "supervisor");
  assert.throws(() => op(b, { op: "set_level", level: "technician" }), /a board's level is only raised/);
  assert.throws(() => op(B(), { op: "set_level", level: "manager" }), /you can't raise a board above your own clearance/);
});
test("titles, notes, unknown operations and closed boards", () => {
  assert.throws(() => op(B(), { op: "set_title", title: "" }), /title/);
  assert.throws(() => op(B(), { op: "set_title", title: "x".repeat(121) }), /title/);
  const n = op(B(), { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "check DE bearing" } } });
  assert.equal(op(n, { op: "note_text", id: "c1", text: "DE bearing replaced" }).cards[0].opts.text, "DE bearing replaced");
  assert.throws(() => op(n, { op: "note_text", id: "c1", text: "x".repeat(4001) }), /4000/);
  assert.throws(() => op(B(), { op: "nope" }), /unknown board operation nope/);
  assert.throws(() => op(B([], { status: "archived" }), { op: "set_title", title: "x" }), /BRD-T is closed; reopen it to edit/);
});
test("aboutIds covers the origin, live cards and archived cards", () => {
  const b = op(B([rec("AST-85704", "c1"), rec("WO-26043", "c2")], { origin: { id: "AST-85704", type: "Asset" } }), { op: "archive_card", id: "c2" });
  assert.deepEqual(aboutIds(b).sort(), ["AST-85704", "WO-26043"]);
});
```
- [ ] **Step 2: Run them and confirm they fail.** Run: `node --test test/boards.test.mjs`. Expected: FAIL with
  `Cannot find module` for `src/boards.mjs`.
- [ ] **Step 3: Implement `src/boards.mjs`.**
  - Import `CLEARANCES` and `rank` from `./ontology.mjs`, and `currentPlantModel` from `./plant.mjs`. The released
    sheet numbers are the model's `sources` with `kind === "pid"`.
  - `applyOp` works on a `structuredClone` of the board.
  - A missing card throws the stale reason when `version < board.version`, and `no card <id>` otherwise.
- [ ] **Step 4: Run the tests and confirm they pass.** Run: `node --test test/boards.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** — `feat: board model: one level per board, merged card operations, archive and restore`

### Task 2.2: Pre-fill from an origin

**Files:**
- Modify: `src/boards.mjs`
- Test: `test/boards.test.mjs`

**Interfaces:**
- Consumes: `sheetOf(tag)` from `src/drawings/make.mjs`; `tel.sensorsFor(assetId)`; `SIZE` (Task 2.1).
- Produces:
  - `sheetFor(ont, id) → "RB-PID-NN" | null`.
    - A Structure uses `sheetOf(tag)`.
    - A Position, Asset or MachinePlacement goes through the current model's MachinePlacement for that position to
      its host structure's tag. This is the same host rule as the graph route.
  - `prefill(view, ont, tel, originId) → { origin: { id, type }, title, cards }`. `view` is the creator's.
    - Cards come laid out: ids `c1…cN`, card `i` at `x = 40 + (i % 3) * 700`, `y = 40 + floor(i / 3) * 480`, sizes
      from `SIZE`.
    - `title` is the origin's `positionTag`, `tag`, `title` or id.
    - An origin `view` can't see throws `originId <id> not found`.
- Card order (§6.5):
  - **Plant item** (Asset, Position, MachinePlacement, Structure):
    - its sheet, with the focus id;
    - a 3D card on it;
    - one trend card per visible sensor, at most 3, with `n: 240`;
    - its open work orders as records, at most 3, by id.

    The focus id is the `POS-…` id for a machine, or the structure id.
  - **Alert or WorkOrder:** its own record first, then the plant-item cards for its `assetId`, without repeating itself.
  - **Anything else visible:** one record card.

- [ ] **Step 1: Write the failing tests:**
```js
const mgr = ont.view({ id: "P-001", clearance: "manager" }), kinds = (p) => p.cards.map((c) => c.kind);
test("sheetFor finds the host structure's sheet for machines", () => {
  assert.equal(sheetFor(ont, "PM-RB-A:STR-14UGE04"), "RB-PID-04");
  for (const id of ["AST-85704", "POS-HLP-B", "PM-RB-A:MCH-HLP-B"]) assert.equal(sheetFor(ont, id), "RB-PID-08", id);
  assert.equal(sheetFor(ont, "WO-26043"), null);
});
test("an asset pre-fills sheet, 3D, three trends and its open work order, on a grid", () => {
  const p = prefill(mgr, ont, sys.tel, "AST-85704");
  assert.deepEqual(kinds(p), ["sheet", "model3d", "trend", "trend", "trend", "record"]);
  assert.deepEqual([p.cards[0].ref.sheet, p.cards[0].ref.ids, p.cards[5].ref.ids, p.title], ["RB-PID-08", ["POS-HLP-B"], ["WO-26043"], "HLP-B"]);
  assert.ok(p.cards[2].ref.ids[0].startsWith("SEN-HLP-B-"));
  assert.deepEqual([p.cards[0].x, p.cards[0].y, p.cards[3].x, p.cards[3].y, p.cards[5].id], [40, 40, 40, 520, "c6"]);
});
test("a 3D machine selection and a structure pre-fill as their plant item", () => {
  assert.deepEqual(prefill(mgr, ont, sys.tel, "PM-RB-A:MCH-HLP-B").cards[1].ref.ids, ["POS-HLP-B"]);
  assert.deepEqual(kinds(prefill(mgr, ont, sys.tel, "PM-RB-A:STR-14UGE04")), ["sheet", "model3d"]);
});
test("a work order and an alert come first, then their asset's cards", () => {
  assert.deepEqual(kinds(prefill(mgr, ont, sys.tel, "WO-26043")), ["record", "sheet", "model3d", "trend", "trend", "trend"]);
  const alt = sys.actions.invoke({ action: "raise_alert", params: { targetId: "AST-85704", title: "HLP-B vibration high" }, actor: { kind: "person", id: "P-001", clearance: "manager" } }).decision.objects[0];
  const p = prefill(mgr, ont, sys.tel, alt);
  assert.deepEqual([p.cards[0].ref.ids, kinds(p).slice(1, 3)], [[alt], ["sheet", "model3d"]]);
});
test("any other object is one record card; a hidden origin is refused", () => {
  assert.deepEqual(kinds(prefill(mgr, ont, sys.tel, "PRJ-CL4")), ["record"]);
  assert.throws(() => prefill(ont.view({ id: "P-028", clearance: "technician" }), ont, sys.tel, "AST-50676"), /originId AST-50676 not found/);
});
```
- [ ] **Step 2: Run them and confirm they fail.** Run: `node --test test/boards.test.mjs`. Expected: the new tests
  FAIL (`sheetFor` is not exported).
- [ ] **Step 3: Implement** `sheetFor` and `prefill`. Every id passes through `view.get`.
- [ ] **Step 4: Run the tests and confirm they pass.** Run: `node --test test/boards.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** — `feat: boards pre-fill from an asset, machine, structure, alert or work order`

### Task 2.3: Board actions, levelled and redacted decisions, deletions saved

**Files:**
- Modify: `src/actions.mjs`:
  - the five actions;
  - `TARGET_TYPES` gains `boardId: ["Board"]` and `originId: null`;
  - `apply` passes `tel` in the context and writes `minClearance` and redacted params on the Decision.
- Modify: `src/state.mjs` (`trackChanges` leaves out links to removed objects)
- Test: `test/boards.test.mjs`

**Interfaces:**
- Consumes: `applyOp`, `prefill`, `neededLevel` (Tasks 2.1 and 2.2).
- Produces, each `def("act", "act", …)` with the default `minClearance` unless noted:
  - `create_board { originId?, title? }` (nothing required).
    - Creates `BRD-…` with `version: 1`, `status: "open"` and `createdBy: actorId(ctx)`.
    - `cards` come from `prefill`, or are `[]` with no origin.
    - `minClearance` is the highest `neededLevel` of the origin and the card refs, else `"technician"`.
    - Any other params (`cards`, `minClearance`) are ignored.
    - Links `ABOUT -> originId`.
  - `update_board { boardId, version, op }`: `applyOp` on `ont.get(boardId)`.
  - `close_board { boardId, conclusion }`: sets `status: "archived"` and `conclusion: { text, by, at }`. The text is
    1–4000 characters.
  - `reopen_board { boardId }`: sets `status: "open"` and keeps the last conclusion.
  - `delete_board { boardId }`, ceiling `"human"`, for the creator or a supervisor and above.
    - First it upserts a tombstone: `title: ""`, `cards: []`, `archived: []`, `origin: null`, `status: "deleted"`,
      with the same `minClearance`. Permitted SSE clients hear of the deletion through this.
    - Then `ont.remove(boardId)`.
  - Each returns `{ objects: [boardId], minClearance: board.minClearance }`. There is no `revert`: archive and restore
    are the undo.
  - Each carries `redact: (p) => ({ boardId: p.boardId ?? null, originId: p.originId ?? null, op: p.op?.op ?? null, id: p.op?.id ?? null })`.
    It is added with the `{ ...def(…), redact }` form that `post_invoice_match` already uses.
- `apply()` writes the Decision with `minClearance: res.minClearance ?? null` and
  `params: ACTIONS[action].redact ? ACTIONS[action].redact(params) : params`.
- `trackChanges(ont)()` returns only the `links` whose `from` and `to` still exist.

- [ ] **Step 1: Write the failing tests:**
```js
const as = (id) => ({ kind: "person", id, clearance: ont.get(id).clearance });
const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(who) });
const made = (r) => ont.get(r.decision.objects[0]);
test("create_board pre-fills, defaults the level from the origin, and links ABOUT the origin", () => {
  const b = made(act("create_board", { originId: "AST-85704" }, "P-028"));
  assert.match(b.id, /^BRD-\d{5}$/);
  assert.deepEqual([b.minClearance, b.cards.length, b.createdBy, b.version, b.status], ["technician", 6, "P-028", 1, "open"]);
  assert.deepEqual(ont.links(b.id, { rel: "ABOUT", dir: "out" }).map((l) => l.to), ["AST-85704"]);
  assert.equal(made(act("create_board", { originId: "AST-50676" }, "P-008")).minClearance, "supervisor");
});
test("a hidden origin creates nothing; smuggled cards and level are ignored", () => {
  const n = ont.list("Board").length, d = ont.list("Decision").length;
  assert.match(act("create_board", { originId: "AST-50676" }, "P-028").reason, /originId AST-50676 not found/);
  assert.deepEqual([ont.list("Board").length, ont.list("Decision").length], [n, d]);
  const b = made(act("create_board", { cards: [{ kind: "record", ref: { ids: ["AST-50676"] } }], minClearance: "technician" }, "P-028"));
  assert.deepEqual([b.cards, b.minClearance, b.title], [[], "technician", "Untitled board"]);
});
test("a board above the actor is not found; a CHL-A card on a technician board is refused", () => {
  const sup = made(act("create_board", { originId: "AST-50676" }, "P-008"));
  assert.match(act("update_board", { boardId: sup.id, version: 1, op: { op: "set_title", title: "x" } }, "P-028").reason, /boardId BRD-\d+ not found/);
  const t = made(act("create_board", {}, "P-001"));
  assert.match(act("update_board", { boardId: t.id, version: 1, op: { op: "add_card", card: { kind: "record", ref: { ids: ["POS-CHL-A"] } } } }, "P-001").reason, /CHL-A needs supervisor; this board is technician/);
  assert.deepEqual(ont.get(t.id).cards, []);
});
test("board decisions carry the board's level and no content", () => {
  const sup = made(act("create_board", { originId: "AST-50676" }, "P-008"));
  const r = act("update_board", { boardId: sup.id, version: 1, op: { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "chlorinator ZEBRA" } } } }, "P-008");
  assert.equal(r.decision.minClearance, "supervisor");
  assert.equal(ont.view(as("P-028")).get(r.decision.id), null);
  assert.deepEqual(r.decision.params, { boardId: sup.id, originId: null, op: "add_card", id: null });
});
test("close makes a board read-only until reopened", () => {
  const b = made(act("create_board", { originId: "AST-85704" }, "P-028"));
  assert.match(act("close_board", { boardId: b.id }, "P-028").reason, /missing params: conclusion/);
  act("close_board", { boardId: b.id, conclusion: "DE bearing replaced; vibration back to 2 mm/s" }, "P-029");
  assert.deepEqual([ont.get(b.id).status, ont.get(b.id).conclusion.by], ["archived", "P-029"]);
  assert.match(act("update_board", { boardId: b.id, version: 1, op: { op: "set_title", title: "x" } }, "P-028").reason, /is closed; reopen it to edit/);
  act("reopen_board", { boardId: b.id }, "P-028");
  assert.equal(ont.get(b.id).status, "open");
});
test("delete is for the creator or a supervisor, and leaves only the id behind", () => {
  const b = made(act("create_board", { originId: "AST-85704", title: "ZEBRA-TITLE-17" }, "P-028"));
  act("update_board", { boardId: b.id, version: 1, op: { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-NOTE-17" } } } }, "P-028");
  act("update_board", { boardId: b.id, version: 2, op: { op: "archive_card", id: "c7" } }, "P-028");
  assert.ok(JSON.stringify(snapshotOf(sys)).includes("ZEBRA-NOTE-17"));                 // archived is kept
  assert.match(act("delete_board", { boardId: b.id }, "P-029").reason, /only the board's creator or a supervisor deletes a board/);
  assert.equal(act("delete_board", { boardId: b.id }, "P-008").status, "done");
  const snap = snapshotOf(sys), text = JSON.stringify(snap);
  assert.ok(!ont.get(b.id));
  assert.ok(!text.includes("ZEBRA-NOTE-17") && !text.includes("ZEBRA-TITLE-17"));
  assert.ok(snap.ont.removed.includes(b.id) && !snap.ont.links.some((l) => l.from === b.id || l.to === b.id));
  assert.ok(sys.audit.all().some((e) => e.action === "delete_board" && e.objects.includes(b.id)));
});
```
- [ ] **Step 2: Run them and confirm they fail.** Run: `node --test test/boards.test.mjs`. Expected: the new tests
  FAIL (`unknown action create_board`).
- [ ] **Step 3: Implement** the actions, the `TARGET_TYPES` entries, `tel` in the `apply` context, the two Decision
  fields and the `trackChanges` filter. `create_board` calls
  `prefill(ont.view({ id: actorId(ctx), clearance: ctx.actor.clearance }), ont, ctx.tel, p.originId)`.
- [ ] **Step 4: Run the tests and confirm they pass.** Run:
  `node --test test/boards.test.mjs test/actions.test.mjs test/state.test.mjs test/harness.test.mjs`.
  Expected: PASS.
- [ ] **Step 5: Commit** — `feat: board actions: create, update, close, reopen, delete; board decisions levelled and redacted`

### Task 2.4: `/api/boards` routes and the `?level=` cap

**Files:**
- Modify: `src/server.mjs`: the routes go next to the plant routes, and the dispatcher caps a `GET` viewer with
  `?level=`.
- Test: `test/boards-api.test.mjs` (new: its own `createSystem` and server, and the `call` helper copied from
  `test/server.test.mjs`)

**Interfaces:**
- Consumes: the five actions (Task 2.3) and `aboutIds` (Task 2.1).
- Produces:
  - `POST /api/boards { originId?, title? }` → the board.
  - `GET /api/boards/:id` → the board (404 if not visible).
  - `GET /api/boards?about=<id>` → `[{ id, title, minClearance, status, updatedAt, createdBy }]`, newest first.
    It returns 404 if the viewer can't see `<id>`, and 400 without `about`.
  - `POST /api/boards/:id/ops { op, version, ...fields }` → the board. The op is the body without `version`.
  - `POST /api/boards/:id/close { conclusion }` and `POST /api/boards/:id/reopen` → the board.
  - `POST /api/boards/:id/delete` → `{ deleted: id }`.
  - `boardStatus(reason)` maps a refusal:
    - `/ not found$/` → 404;
    - `/no longer on the board|is closed/` → 409;
    - `/only the board's creator|needs \w+ clearance$/` → 403;
    - anything else → 400.
  - `capLevel(v, url)`: on a `GET` whose `level` is in `CLEARANCES` and below `v.clearance`, it returns
    `{ ...v, clearance: level }`; otherwise it returns `v`. It is applied where the dispatcher sets
    `const v = await viewerOf(req, url)`.

- [ ] **Step 1: Write the failing tests** (`test/boards-api.test.mjs`):
```js
const post = (p, body, as = "P-001") => call(p, { method: "POST", body, as });
test("open on canvas from an asset; a technician can't open from CHL-A", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  assert.deepEqual([b.minClearance, b.cards[0].ref.sheet], ["technician", "RB-PID-08"]);
  assert.equal((await post("/api/boards", { originId: "AST-50676" }, "P-028")).status, 404);
  assert.equal((await call(`/api/boards/${b.id}`, { as: "P-005" })).json.id, b.id);
});
test("a supervisor board is invisible to a technician by id, about, object list and SSE", async () => {
  const s = (await post("/api/boards", { originId: "PM-RB-A:STR-14UGE04" }, "P-008")).json;
  await post(`/api/boards/${s.id}/ops`, { op: "set_level", level: "supervisor", version: 1 }, "P-008");
  assert.equal((await call(`/api/boards/${s.id}`, { as: "P-028" })).status, 404);
  assert.ok(!(await call("/api/boards?about=PM-RB-A:STR-14UGE04", { as: "P-028" })).json.some((x) => x.id === s.id));
  assert.ok((await call("/api/boards?about=PM-RB-A:STR-14UGE04", { as: "P-008" })).json.some((x) => x.id === s.id));
  assert.ok(!(await call("/api/objects?type=Board", { as: "P-028" })).json.some((x) => x.id === s.id));
  assert.equal((await call("/api/boards?about=AST-50676", { as: "P-028" })).status, 404);
  assert.equal((await post(`/api/boards/${s.id}/ops`, { op: "set_title", title: "x", version: 2 }, "P-028")).status, 404);
});
test("two personas moving different cards both land; moving an archived card is 409", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  await post(`/api/boards/${b.id}/ops`, { op: "move_card", id: "c1", x: 10, y: 10, w: 660, h: 440, version: 1 }, "P-028");
  const r = (await post(`/api/boards/${b.id}/ops`, { op: "move_card", id: "c2", x: 800, y: 10, w: 660, h: 440, version: 1 }, "P-029")).json;
  assert.deepEqual([r.cards[0].x, r.cards[1].x, r.version], [10, 800, 3]);
  await post(`/api/boards/${b.id}/ops`, { op: "archive_card", id: "c3", version: 3 }, "P-028");
  assert.equal((await post(`/api/boards/${b.id}/ops`, { op: "move_card", id: "c3", x: 0, y: 0, w: 340, h: 200, version: 3 }, "P-029")).status, 409);
});
test("crafted requests through /api/actions meet the same checks", async () => {
  const b = (await post("/api/boards", {}, "P-001")).json;
  const r = await post("/api/actions/update_board", { params: { boardId: b.id, version: 1, op: { op: "add_card", card: { kind: "record", ref: { ids: ["AST-50676"] } } } } });
  assert.equal(r.status, 400); assert.match(r.json.error, /CHL-A needs supervisor; this board is technician/);
  assert.deepEqual((await call(`/api/boards/${b.id}`)).json.cards, []);
});
test("close, reopen and delete over HTTP; delete needs the creator or a supervisor", async () => {
  const b = (await post("/api/boards", { originId: "WO-26043" }, "P-028")).json;
  assert.equal((await post(`/api/boards/${b.id}/close`, { conclusion: "Done" }, "P-028")).json.status, "archived");
  assert.equal((await post(`/api/boards/${b.id}/ops`, { op: "set_title", title: "x", version: 1 }, "P-028")).status, 409);
  assert.equal((await post(`/api/boards/${b.id}/reopen`, {}, "P-028")).json.status, "open");
  assert.equal((await post(`/api/boards/${b.id}/delete`, {}, "P-029")).status, 403);
  assert.deepEqual((await post(`/api/boards/${b.id}/delete`, {}, "P-028")).json, { deleted: b.id });
  assert.equal((await call(`/api/boards/${b.id}`, { as: "P-028" })).status, 404);
});
test("?level= draws a sheet and the plant at a lower level, never a higher one", async () => {
  assert.ok("16UHC01" in (await call("/api/plant/sheets/RB-PID-07")).json.tags);
  assert.ok(!("16UHC01" in (await call("/api/plant/sheets/RB-PID-07?level=technician")).json.tags));
  assert.ok(!(await call("/api/plant?level=technician")).json.structures.some((s) => s.id === "PM-RB-A:STR-16UHC01"));
  assert.ok(!("16UHC01" in (await call("/api/plant/sheets/RB-PID-07?level=manager", { as: "P-028" })).json.tags));
});
test("SSE: a technician hears a technician board's edits, never a supervisor board's", async () => { /* see below */ });
```
  Write the SSE test in full, following `test/review-fixes-3.test.mjs` lines 88–96:
  - open an AbortController stream at `/api/events?as=P-028` and wait 50 ms;
  - P-008 makes a `set_title` op on a supervisor board, and P-028 makes one on a technician board;
  - wait 100 ms and abort;
  - assert that the text contains the technician board's id and not the supervisor board's.
- [ ] **Step 2: Run them and confirm they fail.** Run: `node --test test/boards-api.test.mjs`. Expected: FAIL (the
  `/api/boards` routes are `no such route`).
- [ ] **Step 3: Implement** the routes as thin wrappers: `actions.invoke({ action, params, actor: v })`, then
  `boardStatus` on a refusal, then `ont.get(boardId)`. Add `capLevel` to the dispatcher's `const v = …` line.
  Import `CLEARANCES` beside `rank` from `./ontology.mjs`.
- [ ] **Step 4: Run the tests and confirm they pass.** Run: `node --test test/boards-api.test.mjs test/server.test.mjs`.
  Expected: PASS.
- [ ] **Step 5: Commit** — `feat: /api/boards: open on canvas, ops, close, reopen, delete; GET ?level= caps the viewer`

### Task 2.5: The board page — surface, card frames, notes, records, History

**Files:**
- Create: `web/board.js`
- Modify: `web/app.js`:
  - `async board(id)` in `views` (the web test looks for `async board(`);
  - `"board"` added to the plant section's `also`;
  - `route()` disposes `state.board` when leaving;
  - `connect()` hands every event to `state.board?.onEvent(e)`, before the debounce.
- Modify: `web/styles.css` (`.board…` rules, existing tokens only)
- Test: `test/web.test.mjs`

**Interfaces:**
- Consumes: the `/api/boards` routes (Task 2.4).
- Produces: `mountBoard(el, board, { me, api, esc, toast, spark, onGone }) → { id, update(board), onEvent(e), dispose() }`.
  `board.js` never imports `app.js`; the helpers come in through the options.
  - `update` re-renders by card id. A card whose `kind` and `ref` are unchanged keeps its DOM, so a live 3D card is
    not remounted. Only its position, size and note text are applied.
  - `onEvent`:
    - `e.id === board.id`: refetch, debounced 300 ms. A 404 calls `onGone()`, which shows "This board was deleted, or
      you can no longer see it."
    - `e.kind === "clock"`: refresh the trend cards, at most once every 10 s.
    - `e.id` is in a record card's ids: re-render that card.
  - `send(op)`, internal, posts `{ ...op, version: board.version }` and `update`s from the reply. A 409 toasts the
    reason and refetches. Any other error toasts.
- Page:
  - **Top bar:** back; title; level pill; *+ Note*; *+ Record* (search `/api/objects?q=`, then add a `record` card);
    *+ Sheet* (pick a released sheet); *History*; *Fit*; *+*; *−*.
  - **Left rail:** *Select* and *Pan*, with `aria-pressed`.
  - **Viewport:** a dotted grid (`radial-gradient` on `--line`, 24 px) whose background position follows the pan.
    - One `.board-layer` holds the cards, with `transform: translate(tx,ty) scale(k)`, `k` from 0.25 to 2.
    - The wheel zooms about the pointer. Dragging the background, or space plus drag, pans. *Fit* frames all cards.
  - **Card:** `<article class="bcard" tabindex="0" role="group" aria-label="<badge> card: <label>">`. Its header holds
    a type badge (sheet, 3D, trend, record, note), the label and a ✕.
    - Dragging the header moves the card and the corner handle resizes it. Both send `move_card` on pointer-up.
    - Keyboard: arrows move 10 px (Shift 50), sent as `move_card` 400 ms after the last key. Delete or ✕ opens the
      remove dialog. Enter opens the card: a record goes to `#/object/<id>`, a model3d goes live.
  - **Remove dialog:** a `<dialog>` with an optional reason, *Archive* (autofocus, primary), *Delete for good*
    (asking with the text from Global Constraints) and *Cancel*.
  - **History:** a side panel listing `board.archived`, newest first. Each row has the kind badge, label, by, at and
    reason, plus *Restore* and *Delete for good*.
  - **Note card:** a `<textarea>` that sends `note_text` 800 ms after the last key, and on blur.
  - **Record card:** `/api/objects/<id>` in compact form: type, name or title, state, and a link.
  - **A closed board** is read-only: no drag and no ✕, `readonly` textareas, and a banner with its conclusion.

- [ ] **Step 1: Write the failing test.** Add `"board"` to the list in "every view the app routes to exists in
  app.js", then add:
```js
test("the board page script is served", async () => {
  const r = await fetch(base + "/board.js");
  assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /javascript/);
  assert.match(await r.text(), /export function mountBoard\(/);
});
```
- [ ] **Step 2: Run it and confirm it fails.** Run: `node --test test/web.test.mjs`. Expected: FAIL on `board`.
- [ ] **Step 3: Implement** `web/board.js` and `views.board`. `views.board` fetches the board, then sets
  `state.board = mountBoard(view, b, { me: state.me, api, esc, toast, spark, onGone })`. Add the styles.
- [ ] **Step 4: Check the syntax and run the tests.** Run:
  `node --check web/board.js && node --check web/app.js && node --test test/web.test.mjs`.
  Expected: no syntax output, then PASS.
- [ ] **Step 5: Check in the browser** (`node src/server.mjs 8841`, Chrome). Create a board as P-001 with
  `POST /api/boards {"originId":"AST-85704"}` (header `x-acting-user: P-001`) and open `/#/board/<id>`:
  - the wheel zooms, the background drags and *Fit* frames;
  - Tab reaches each card and the arrow keys move it;
  - in a second tab as P-028, moving another card shows up in the first tab within 2 s;
  - archive a record card, then restore it from History;
  - delete a note for good;
  - check both themes.

  Screenshot the board and the History panel.
- [ ] **Step 6: Commit** — `feat: board page: pan and zoom surface, movable cards, notes, records, archive and History`

### Task 2.6: Plant cards — sheet, model3d (one live), trend; tag selection across cards

**Files:**
- Modify: `web/board.js`
- Modify: `web/styles.css` (only if the sheet card needs sizing)

**Interfaces:**
- Consumes:
  - `GET /api/plant/sheets/:n?level=<board level>` (`svg`, `tags`);
  - `GET /api/plant?level=` and `GET /api/map?level=`;
  - `mountPlant` and `webglAvailable` from `/plant.js`;
  - `GET /api/telemetry/:id?n=`;
  - `spark`;
  - the `.sel` class (phase 1).
- Produces:
  - **sheet:** the SVG, with `.sel` on the elements whose tag maps to an id in `ref.ids` (invert `tags`). Clicking a
    tag, or Enter on it, selects that tag on every sheet card that draws it. If a 3D card is live, it also calls
    `highlight([id])` and `flyTo(id)` there.
  - **model3d:** the placeholder "3D · <ids> · Show live". *Show live* (or Enter):
    - returns any other live 3D card to its placeholder, disposing its view;
    - mounts with `{ ...d, zones: m.zones }` from the two `?level=` fetches, as `views.plant`'s `mount3d` does;
    - then calls `flyTo(ids[0])` and `highlight(ids)`.

    Without `webglAvailable()`, the card says "3D isn't available on this device". `dispose()` and archiving the
    card both dispose a live view.
  - **trend:** a spark for each sensor from `/api/telemetry/<id>?n=<ref.n>`, with the latest value and unit,
    refreshed on clock events (the throttle from Task 2.5).

- [ ] **Step 1: Implement** the three renderers and the tag selection shared across cards.
- [ ] **Step 2: Syntax check.** Run: `node --check web/board.js`. Expected: no output.
- [ ] **Step 3: Check in the browser** (set up as in Task 2.5):
  - the HLP-B board shows sheet 08 with HLP-B selected (white);
  - *Show live* frames HLP-B;
  - add a second 3D card (`POST /api/boards/<id>/ops` with
    `{"op":"add_card","card":{"kind":"model3d","ref":{"ids":["PM-RB-A:STR-14UGE04"]}},"version":<v>}`), then *Show
    live* on it: the first 3D card returns to its placeholder;
  - the trends move as the plant clock ticks;
  - clicking a tag on the sheet highlights it in the live 3D card;
  - as P-001, *+ Sheet* `RB-PID-07` on a technician board: `16UHC01` is not drawn, although P-001 is a manager.

  Screenshot the pre-filled board with live 3D.
- [ ] **Step 4: Full suite.** Run: `node --test`. Expected: all pass.
- [ ] **Step 5: Commit** — `feat: board sheet, 3D and trend cards drawn at the board's level; one live 3D at a time`

### Task 2.7: Open on canvas, Boards about this, the board menu

**Files:**
- Modify: `web/app.js`:
  - the phase-1 drawer panel (`selectTag`);
  - `plantSide()`;
  - `views.object`;
  - a delegated `[data-canvas]` click handler beside the `[data-rca]` one;
  - `views.board("new")`.
- Modify: `web/board.js` (the top-bar menu)
- Test: `test/web.test.mjs`

**Interfaces:**
- Consumes: `POST /api/boards`, `GET /api/boards?about=`, and the ops, close, reopen and delete routes (Task 2.4).
- Produces:
  - `openCanvas(originId?)`: `POST /api/boards`, then `location.hash = "#/board/<id>"`. A refusal shows a toast.
  - *Open on canvas* buttons, `data-canvas="<id>"`:
    - in the drawer panel, when the tag has an id;
    - in `plantSide(it)`, for any selection;
    - on `views.object`, for any object except a Board.
  - `#/board/new` creates a blank board and replaces the hash. A *New board* link on the plant page's tab bar points
    to it.
  - A **Boards about this** panel on `views.object`, from `GET /api/boards?about=<id>`. It shows each board's title and
    level, an *archived* pill for a closed board, and a link. It is hidden when the list is empty.
  - **Board menu** (a `<details>` in the top bar):
    - *Rename*: `set_title`.
    - *Raise level*: a select of the levels above the board's, up to `me.clearance`. It asks first: "Members below
      <level> will lose this board."
    - *Close with conclusion*: a textarea, then `/close`. A closed board shows *Reopen* instead.
    - *Delete board*: only for the creator or a supervisor and above, with the delete confirmation. After it,
      `history.back()`.

- [ ] **Step 1: Write the failing test** (`test/web.test.mjs`):
```js
test("Open on canvas is offered from the drawer, the 3D panel and record pages", async () => {
  const js = await (await fetch(base + "/app.js")).text();
  assert.ok((js.match(/data-canvas=/g) || []).length >= 3);
  assert.match(js, /Boards about this/);
  assert.match(js, /\/api\/boards\?about=/);
});
```
- [ ] **Step 2: Run it and confirm it fails.** Run: `node --test test/web.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the buttons, `openCanvas`, the panel, `#/board/new` and the menu.
- [ ] **Step 4: Check the syntax and run the full suite.** Run:
  `node --check web/app.js && node --check web/board.js && node --test`. Expected: all pass.
- [ ] **Step 5: Check in the browser:**
  - drawer, sheet 04: click `14UGE04`, then *Open on canvas*. A board opens with sheet 04 and a 3D card.
  - 3D tab: select HLP-B, then *Open on canvas*. The board has six cards.
  - `#/object/WO-26043`: *Open on canvas* puts the WO record first. Back on the record, *Boards about this* lists the
    board.
  - Close that board with a conclusion: it is read-only, and *Boards about this* marks it archived. Then reopen it.
  - Raise a board to supervisor, then switch the persona to P-028: the deleted-or-not-visible message shows.
  - Delete a board: it leaves *Boards about this*.
  - `#/board/new` opens a blank board.

  Screenshot the drawer click, a pre-filled board, and a record page with *Boards about this*.
- [ ] **Step 6: Commit** — `feat: open on canvas from the drawer, 3D and record pages; boards about this; board menu`

---

## Phase 2b — detailed tasks

**Goal:** Engineers pull an asset's evidence onto a board, work on it together, see the problem in place, and settle
what is wrong with a pump or a part of the plant, by RCA or another assessment. The evidence they pull:
- the 3D model, in physical or blueprint view;
- the asset's spec, as a datasheet;
- its Timebase Historian data;
- the CAD drawings.

**Architecture:**
- **Card kinds.** `src/boards.mjs` gains three card kinds: `spec`, `cad` and `assessment`. It also gains a card view
  option (`opts.view`) and one new operation, `set_card_view`. Everything still goes through the five board actions, as
  in phase 2.
- **Assessments.** `POST /api/boards/:id/assess` runs an assessment as the caller capped at the board's level. It then
  adds the result as an `assessment` card through `update_board`, with a server-only flag. A client's own `add_card` of
  kind `assessment` is refused, so a result can't be forged.
- **Trend source.** `GET /api/telemetry/:id` gains `source`, `from` and `to` in its reply. A new `src/history.mjs` picks
  the Historian, reached through the `historian` MCP connection hybrid mode already opens, when it is connected.
  Otherwise it uses the WaterOS store.
- **The page.** `web/board.js` renders the new kinds and the 3D view switch, and adds the *Assess* menu and *Show on
  board*.

**Spec:** §6.10 (added for this phase), with §6.3, §6.4 and §6.9 as before.

**Rulings:**
1. **Order:** 2b runs after phase 2 passes review, and before phase 3.
2. **Historian:**
   - It is read, never written (HARD_CONSTRAINTS).
   - The trend card asks for `source=auto`: the Historian when the server holds a connected `historian`, else the
     store. If the Historian read fails, the reply falls back to the store and says why (`fallback: "<reason>"`).
   - The card always shows its source and window. The Historian's Riverbend tags carry `Source: synthetic`, so the label
     says "Timebase Historian · synthetic tags" until real tags exist.
3. **Assessments run at the board's level:**
   - The caller is capped at `min(caller, board level)` for the whole run.
   - The result is saved inside the card: kind, subject, verdict, numbers, inputs (ids, window, source), evidence tags,
     who ran it and when. It is deleted with the board.
   - An RCA also leaves its usual RCA `Draft`, at the capped level. The card refers to that Draft by id. A Draft is not
     in `NOT_CARDS`, because its level does not rise.
4. **The assessments in 2b** are the functions that already exist; none is new maths:
   - `rca`: the Root Cause agent, as `POST /api/rca` runs it;
   - `failure_risk`: `failureRisk` over the asset's vibration and temperature;
   - `anomaly`: `anomaly` over a trend card's sensor;
   - `band_check`: `bandCheck` over each spec part against its latest reading;
   - `breakthrough_risk`: `breakthroughRisk` for a filter;
   - `consequence`: `consequence` from redundancy, storage hours and compliance.
   Each one says which inputs it lacked rather than guessing.
5. **`model3d`:**
   - It accepts plant types only (asset, position, machine, structure). Phase 2 accepted any visible object.
   - `opts.view` is `physical` or `blueprint`. One live 3D card at a time still holds.
6. **`cad`:** only drawings listed as `dxf` sources in the released plant model (today the GA, revs A and B, and the
   hydraulic profile). They are drawn black on white with `.pid`-scoped styles, so nothing leaks page-wide.
7. **Show on board:**
   - It marks evidence tags with `.sel` on every sheet, CAD and 3D card.
   - It offers the missing evidence as a one-click list (a trend for a cited sensor, the spec for the asset) and never
     adds cards by itself.

## Global Constraints (phase 2b)
- Zero new dependencies; `node --test`; vanilla ES modules; the 7-item menu stays.
- Every fetch a card makes carries `?level=<board level>`.
- Every card shows where its data came from.
- The phase 2 clearance rule holds for every new path: HTTP, SSE, audit, decisions and saved state.
- On the white surface, text meets 4.5:1 and lines meet 3:1. A mark is never colour alone: it also has text or a
  pattern.

## Review Focus (phase 2b)
1. Can an assessment, a Historian read or a spec card show anything above the board's level? Probe as a manager on a
   technician board.
2. Can a client forge an assessment result through `add_card` or `/api/actions/update_board`?
3. Does a Historian failure always fall back with a visible reason, and is every card labelled with its source?
4. Are the assessment numbers the existing functions' numbers? Check one by hand per kind.
5. Do `set_card_view`, the new kinds and assessment cards merge, archive, restore and delete like other cards?

### Task 2b.1: Card kinds, `set_card_view`, `model3d` limited to plant types
- **Files:** `src/boards.mjs`, `test/boards.test.mjs`.
- **Tests first:**
  - `spec` takes exactly one Asset id.
  - `cad` takes a DXF source number from the released model; anything else is refused.
  - `model3d` refuses a Person or a WorkOrder.
  - An `assessment` from a plain `add_card` is refused.
  - `set_card_view` accepts `physical` and `blueprint` on a model3d card only, and 409s on an archived card.
  - Its decision keeps only the card id.
- **Implement:** extend `KINDS`, `SIZE`, `checkCard` and `cardFrom` (`opts.view` only on model3d). Add `set_card_view` to
  `applyOp`, and a `serverMade` option on `applyOp` that only the assess route sets.
- **Commit.**

### Task 2b.2: Telemetry source (Historian or store), window and provenance
- **Files:** `src/history.mjs` (new), `src/server.mjs`, `src/system.mjs` (holds the optional `historian`),
  `test/history.test.mjs`.
- **Tests first,** with a fake `callTool` returning pinned Historian replies:
  - `source=auto` with a historian returns `{source:"historian", from, to, values}` read through
    `HISTORIAN_READ.read`.
  - Without a historian it returns `source:"wateros"`.
  - A throwing historian returns `source:"wateros", fallback:"<reason>"`.
  - A hidden sensor is 404 either way.
  - `?level=` caps as before.
  - The windows `4h`, `24h` and `7d` map against the plant clock.
- **Implement:** a sensor→tag map from `historianTags`. The values come back in the store's shape, so the spark code is
  unchanged.
- **Commit.**

### Task 2b.3: The spec card (datasheet)
- **Files:** `web/board.js`, `web/styles.css`, and a server test in `test/boards-api.test.mjs`.
- **Tests first:**
  - `GET /api/assets/:id/specs?level=technician` as a manager equals the technician's reply.
  - A spec card whose asset is hidden at the board's level is refused on add.
- **Implement:**
  - A table: part, measure, band (lo / target / hi, unit) and procedure step.
  - The latest reading against the band, through `bandCheck`. Out of band reads "outside band", in text as well as
    colour.
  - The sources line.
  - A *+ Spec* button on the top bar that searches assets at the board's level.
- **Browser check:** RWP-A's spec beside its trends, readable on white.
- **Commit.**

### Task 2b.4: The 3D card: *+ 3D*, and a Physical / Blueprint switch
- **Files:** `web/board.js`, `web/styles.css`.
- **Implement:**
  - *+ 3D* searches plant items at the board's level.
  - A two-button switch on the card header sends `set_card_view` and calls `setMode` on the live view.
  - An inactive card's placeholder label shows its view.
- **Browser check:**
  - A switch made by one persona shows on another's open board.
  - Only one 3D card is live at a time.
- **Commit.**

### Task 2b.5: Assessments, run at the board's level
- **Files:** `src/assess.mjs` (new: one function per kind, each calling the existing function), `src/server.mjs`
  (`POST /api/boards/:id/assess`), `test/assess.test.mjs`, `test/boards-api.test.mjs`.
- **Tests first:**
  - Each kind on a known asset gives the same numbers as calling the function directly. The card saves the inputs,
    source, who and when.
  - A manager on a technician board gets a result built only from technician-visible inputs: the RCA's evidence never
    names a supervisor object.
  - A crafted `add_card` of kind `assessment` is 400.
  - Missing inputs give `{verdict: "not enough data", lacking: [...]}`.
  - An RCA leaves a Draft at the capped level, and the card holds its id.
- **Implement. Commit.**

### Task 2b.6: Assessment cards and *Show on board*
- **Files:** `web/board.js`, `web/styles.css`.
- **Implement:**
  - An *Assess* menu on asset, sensor and filter cards, offering only the kinds that fit the card.
  - The assessment card shows its verdict line, numbers, inputs with their source and window, and who ran it and when.
  - *Show on board* marks the evidence tags on the sheet, CAD and 3D cards, and lists missing evidence to add in one
    click.
- **Browser check:** an RCA on RWP-A marks its tags on the P&ID and in 3D, and offers the cited vibration trend.
- **Commit.**

### Task 2b.7: The CAD card
- **Files:** `src/drawings/cad.mjs` (new: DXF entities to a `.pid`-scoped SVG), `src/server.mjs`
  (`GET /api/plant/cad/:number`, at the viewer's level), `web/board.js`, `test/cad.test.mjs`.
- **Tests first:**
  - Each DXF in the released model renders, with bounds that fit.
  - Text is escaped.
  - Tags named in the drawing carry `data-tag`, so *Show on board* marks them.
  - An unknown number is 404.
- **Implement:** a *+ CAD* button that lists the released model's DXF drawings.
- **Commit.**

### Task 2b.8: Browser pass and review loop
- Run the browser checks above in Chrome as P-001 and P-028, with screenshots.
- Then the phase review loop: a fresh reviewer each round, fix Critical and Important findings test-first, and repeat
  until PASS.

---

## Phase 3 — detailed tasks

**Goal:** People work on a board together. They:
- comment on the board or on a card, and @mention a colleague, who is told (only someone who may open the board);
- see who else is here, and follow one presenter in a boardroom;
- draw arrows between cards, and add an anatomy `figure` card;
- undo and redo their own edits;
- see a still of each 3D card that is not live.

The four leftover minors from 2b are closed first.

**Architecture:**
- **Model.** `src/boards.mjs` gains the `figure` kind, the arrow operations and `set_card_window`. It stays pure.
- **Comments.** Three human-only actions in `src/actions.mjs` (`comment_on_board`, `archive_comment` and
  `delete_comment`) write `BoardComment` objects at the board's level. `comment_on_board` also writes the mention
  `Notification`s in the same action, so one audited, redacted, levelled Decision covers the comment and whom it told.
- **Presence and boardroom.** A new `src/presence.mjs` holds who is on each board and who presents, in memory only,
  with a heartbeat and expiry. `src/server.mjs` serves it and broadcasts `board.presence` and `board.view` events,
  pruned by the board like ontology events. None of this is an action, saved or audited.
- **The page:**
  - `web/board.js` adds the figure card, arrows, presence avatars, Share, boardroom and follow, and undo/redo (a pure
    stack in a new `web/undo.js`).
  - The comments panel and mention autocomplete live in a new `web/board-comments.js`.
  - `web/plant.js` gains `still()`.
  - My work (`web/app.js`) lists my notifications.

**Spec:**
- §6.2.
- §6.3 (`figure`).
- §6.4 (one level per board, mentions).
- §6.6 (the page, comments, presence, boardroom).
- §6.8 (API).
- §6.9 (archive or delete).
- §6.10 (the trend window is part of the ref).
- §7 item 3.

§6.7 (the agent) is phase 4. It bounds what is left out here.

**Rulings (where the spec is silent, or this plan narrows it):**
1. **2b leftovers come first (Task 3.1):**
   - the trend window is saved on the card ref;
   - Historian fallback replies are throttled like Historian replies;
   - a Position record card offers *Assess* through its installed asset;
   - assess on a deleted board says the board is gone.

   *Why:* they touch the same files later tasks build on.
2. **The trend window is shared.**
   - `ref.window` is `4h`, `24h` or `7d`. An absent window reads as `24h`, today's default.
   - A new operation sets it: `set_card_window { id, window }`. It applies to trend cards only, and is
     last-write-wins like `set_card_view`.
   - On a closed board the switch is local to the viewer.

   *Why:* §6.10 makes the window part of the ref, so it belongs to the board, not to one viewer.
3. **A comment:**
   - It is `BoardComment { id: "BCM-…", boardId, cardId | null, authorId, text, mentions, at, minClearance,
     archived: null | { by, at } }`, linked `ON` its board.
   - Its text is 1–2000 characters.
   - A board holds at most 1000 comments, live and archived.
   - There is no edit and no restore.

   *Why:* the spec names no comment edit or restore, and archive keeps history readable.
4. **Who may:** any member comments, and archives a comment. Only the author, or a supervisor and above, deletes one
   (`"only the comment's author or a supervisor deletes a comment"` → 403). *Why:* it mirrors `delete_board`, so
   someone can remove a comment posted in error.
5. **Closed boards:** commenting and archiving are refused (`"<id> is closed; reopen it to edit"` → 409). An author
   may still delete their own comment. *Why:* deleting your own words is a privacy right, not an edit.
6. **Mentions are explicit ids.** The client sends `mentions: [personId]`; the server never parses names from the text,
   because names repeat. The server:
   - refuses more than 10 (`"at most 10 mentions"`);
   - refuses a non-person (`"<id> is not a person"`);
   - refuses anyone below the board's level (`"<name> can't see this board; it is <level>"`);
   - drops duplicates and the author;
   - creates nothing on a refusal.

   *Why:* §6.4 accepts mentions only at or above the level, and ids are unambiguous.
7. **Mention notifications are written by `comment_on_board`,** not by a separate `notify` call.
   - Each is `Notification { to: [id], audience: [id], minClearance: <board level>, message, aboutId: boardId,
     commentId, cardId }`.
   - The message is `<author name> mentioned you on the board "<title>"`. It never holds the comment's text.

   *Why:* `notify` writes an unlevelled Decision holding the whole message. Also, a crafted comment must not land
   without its notifications, or with them above the level.
8. **`notify` about a board is levelled too.** This applies when `aboutId` names a Board, or a BoardComment (through its
   board). Then `notify`:
   - requires the actor to see that board;
   - refuses a recipient below its level, with the wording of ruling 6;
   - stamps the board's `minClearance` on the Notification and on the Decision.

   *Why:* nothing may leak by any path, and agents call `notify` in phase 4.
9. **Levels follow the board.** A raise re-levels the board's comments and notifications, as it already does its
   Decisions and Proposals. *Why:* the old level must lose them too.
10. **Delete leaves ids only.**
    - `delete_comment` first upserts a tombstone (text `""`, `mentions: []`), so permitted SSE clients refetch. Then it
      removes the comment and that comment's notifications.
    - `delete_board` also removes the board's comments and notifications.
    - Comment Decisions keep only `{ boardId, commentId, cardId }`.

    *Why:* §6.9.
11. **Comment actions are human-only in phase 3** (ceiling `"human"`). *Why:* a Proposal keeps its full params, so an
    agent's proposed comment text would outlive a delete. Phase 4 revisits this with @agent.
12. **A comment on a card that is later archived or deleted keeps its `cardId`.** The panel says "on an archived card"
    or "on a removed card". *Why:* deleting a card must not delete other people's words.
13. **The figure card:**
    - It holds one Asset that has an entry in `web/figures/index.json` (`figureFor`). Otherwise it is refused with
      `"<tag> has no figure"`.
    - It renders the figure page in a sandboxed iframe, as the Asset Workbench does.
    - *+ Figure* lists the `index.json` entries.
    - Part picks inside the figure are not wired (YAGNI).

    *Why:* `src/figures.mjs` syncs only technician-level assets, so a static figure page holds nothing above any board.
    The level check still runs.
14. **Arrows:**
    - Operations: `add_arrow { from, to, label? }`, `archive_arrow { id, reason? }`, `restore_arrow { id }` and
      `delete_arrow { id }`. There is no relabel; archive and re-add instead.
    - Ids are `a<n>` from `arrowSeq`, never reused.
    - Both ends must be live cards, and two different ones (`"an arrow joins two different cards"`).
    - A pair has at most one arrow (`"c1 → c2 already has an arrow"`).
    - A label is at most 80 characters, and a board holds at most 400 arrows.
    - Archiving a card archives its arrows with the reason `"with <cardId>"`.
    - Deleting a card deletes its arrows, live and archived.
    - Restoring an arrow needs both ends live (`"card <id> is not on the board"`).

    *Why:* §6.9 applies to arrows, and an arrow to nothing means nothing.
15. **Presence:**
    - It is held in memory (`src/presence.mjs`) on the wall clock.
    - The heartbeat is every 20 s and the expiry (`TTL`) is 50 s. Expired entries are swept on every beat and on the
      server's `tick`.
    - Beats pause while the tab is hidden.
    - It is allowed on a closed board, and is a 404 for anyone who can't see the board.
    - Every read keeps only people who can still see the board, so a raise drops them at once.
    - It is not an action, and is neither audited nor saved.

    *Why:* §6.6 specifies a heartbeat and an in-memory map, and presence is not content.
16. **Boardroom:**
    - One presenter per board, held in `src/presence.mjs`.
    - A second presenter is refused while the first is here (`"<name> is presenting this board"` → 409).
    - The presenter is cleared when they stop, leave or expire.
    - Only the presenter sends views (`"you are not presenting this board"` → 403).
    - A view is the centre and zoom in board coordinates, `{ cx, cy, k }`, so screens of any size frame the same area.
    - `sel` keeps only ids visible at the board's level, at most 20. `card` keeps only a live card id.
    - Followers follow by default, and may stop and rejoin.
    - Nothing is saved or audited.

    *Why:* §6.6 boardroom, and "one person driving".
17. **Undo/redo:**
    - Per person, in client memory, 50 steps deep, cleared on leaving the board.
    - Each step is sent as a normal op.
    - Not undoable: `delete_card`, `delete_arrow`, `set_level`, comments, assessments, close and reopen.
    - Redo of an add is a restore, so the id is kept.
    - A refused step toasts `"Can't undo: <reason>"` and is dropped.
    - The keys are Ctrl+Z to undo, and Ctrl+Shift+Z or Ctrl+Y to redo, outside text fields.

    *Why:* §6.6 asks for "the client's own edits this session", and §9 leaves the depth to us.
18. **Captured still:**
    - `mountPlant(...).still(maxWidth = 640)` renders one frame and reads the canvas in the same task, returning a JPEG
      data URL. There is no `preserveDrawingBuffer`, so the live frame rate is untouched.
    - The still is taken when a live card goes inactive. It is shown behind *Show live* while the card's view
      (physical or blueprint) is unchanged.
    - It is kept in the client only, never sent or saved.
    - A card not yet live this session keeps the labelled placeholder.

    *Why:* this replaces phase-2 ruling 7 at no cost to the 60 fps anti-goal, and adds no stored content to level or
    delete.
19. **Notifications UI:** a *Notifications* panel on My work (`#/mywork`, under Work), from `GET /api/me/notifications`,
    and a toast when one addressed to me arrives over SSE. No menu item is added. *Why:* lean UI, and the 7-item menu.
20. **Share** copies the link and says who can open it: "Link copied. Only people at <level> or above can open this
    board."

## Global Constraints (phase 3)

- Zero new dependencies. Tests run with `node --test`. Vanilla ES modules, no build step. The 7-item menu stays
  unchanged.
- **One clearance level per board.** Nothing above a viewer's clearance, or above the board's level, reaches anyone by
  any path: HTTP, SSE, audit, decisions, notifications or saved state.
  - Mention autocomplete offers only people whose clearance is at least the board's level.
  - A notification about a board carries the board's level, and never the comment's text.
- **Removal.** Every removal (comment, arrow, card) offers **Archive** (the default, with autofocus) and **Delete for
  good**.
  - Delete asks: "Delete for good? This can't be undone, and it won't be in the agent's memory."
  - Delete leaves only who, when and which id.
  - Archived content stays readable in History.
- Comments and mentions are audited actions, with redacted and levelled Decisions. Comment text is content, and goes
  with a delete.
- Presence and boardroom are ephemeral: not saved, not audited, and pruned to the people who can see the board.
- Undo and redo are sent as normal ops, so they meet every check and every 409 rule.
- One live 3D card at a time still holds.
- **Look:**
  - the white P&ID board look;
  - on white, text is at least 4.5:1 and lines at least 3:1;
  - a mark is never colour alone: it also has text, an outline or a pattern;
  - every control is reachable and usable by keyboard;
  - API text reaches the DOM only through `esc()` or `textContent`.
- Refusal wording is pinned as in the rulings. `boardStatus` maps `/only the /` to 403, `/is presenting/` to 409, and
  `/not presenting/` to 403.

## Review Focus (phase 3)

1. **Comment text or a mention reaching someone below the board's level,** through any of:
   - `GET /comments`;
   - `/api/objects?type=BoardComment` and `/api/objects/BCM-…`;
   - `/api/objects?q=` search (comments carry `text`);
   - Notification objects;
   - SSE: comment upserts, which now carry `boardId`; `board.presence`; `board.view`;
   - `/api/audit` or Decisions.

   This includes after a raise while the page is open. Tests: Tasks 3.3 and 3.5.
2. **Delete leaving traces.** After `delete_comment`, `delete_card` (with an arrow label) and `delete_board`, the text,
   label, mention ids and notification message appear nowhere in `snapshotOf(sys)`. The audit keeps the id. Tests:
   Tasks 3.2 and 3.3.
3. **A crafted mention below the level:** `POST /api/actions/comment_on_board` with `mentions: ["P-028"]` on a
   supervisor board is refused, and leaves no comment and no notification. A crafted `notify` about the board is refused
   the same way. Tests: Tasks 3.3 and 3.5.
4. **Presence and boardroom across levels.**
   - A supervisor board's `board.presence` never reaches a technician's stream.
   - After a raise, a technician's earlier heartbeat is not listed.
   - A presenter's `sel` naming CHL-A on a technician board is dropped.

   Tests: Tasks 3.4 and 3.5.
5. **Undo after someone else's edit.** Undoing a move of a card that another person has since archived gets a 409. The
   client toasts, drops the step and refetches. Undo never brings back a deleted card (`inverseOp` of a delete is
   `null`). Tests: Task 3.10 (pure functions), plus its browser check.

**Parallel waves** (tasks on different files run together):

| Wave | Tasks | Waits for |
|---|---|---|
| 1 | 3.1 | — |
| 2 | 3.2 and 3.4, in parallel | 3.1 |
| 3 | 3.3 and 3.6, in parallel | 3.2 |
| 4 | 3.5 | 3.3 and 3.4 |
| 5 | 3.7, then 3.8, then 3.9, then 3.10, one at a time | 3.6 and 3.5 |
| 6 | 3.11 | all |

- Every UI task edits `web/board.js` and `web/styles.css`, so 3.7–3.10 run one at a time.
- `web/undo.js` and its tests (the first half of 3.10) may be written at any time after 3.2. Only its wiring into
  `web/board.js` waits for 3.9.

**Browser checks:** run `node src/server.mjs 8841` and use Chrome (Browser 1 reaches localhost). Sign in as P-001, P-008
and P-028, in two tabs where a check needs two people.

---

### Task 3.1: The 2b leftovers — trend window on the ref, fallback throttle, Position Assess, assess on a deleted board

**Files:**
- Modify: `src/boards.mjs`:
  - `cardFrom` keeps `ref.window` on a trend card when it is a `WINDOWS` key from `./history.mjs`;
  - add the `set_card_window` operation.
- Modify: `src/server.mjs`: the assess route's two board-missing checks throw
  `HttpError(404, "This board was deleted, or you can no longer see it.")`.
- Modify: `web/board.js`:
  - `trendDue` treats a reply with `fallback` like a Historian reply, and `x.reply` carries `fallback`;
  - the trend card reads and sends `ref.window`;
  - a new exported `canAssess(p)`, used by `renderRecord` and `openAssess`;
  - `runAssess` handles a 404 the way `send` does.
- Test: `test/boards.test.mjs`, `test/boards-api.test.mjs`, `test/web.test.mjs`

**Interfaces:**
- Produces: the op `set_card_window { id, window }`. Its errors:
  - `"<id> is not a trend card"`;
  - `"a window is 4h, 24h or 7d"`;
  - the stale 409 reason, as for other ops.
- Produces: `canAssess(p) → boolean`, where `p` is an `/api/objects/:id` reply. It is true when any of these holds:
  - `assessKinds(p.object)` is non-empty;
  - `p.object` is a Position and `subjectId(p)` is non-null;
  - `p.object` is a MachinePlacement with a `positionId`.

**Tests first:**
```js
// test/boards.test.mjs
test("a trend card's window is part of its ref, set by set_card_window", () => {
  let b = op(B(), { op: "add_card", card: { kind: "trend", ref: { ids: ["SEN-HLP-B-vib_de"], window: "7d" } } });
  assert.equal(b.cards[0].ref.window, "7d");
  assert.equal(op(B(), { op: "add_card", card: { kind: "trend", ref: { ids: ["SEN-HLP-B-vib_de"], window: "1y" } } }).cards[0].ref.window, undefined);
  b = op(b, { op: "set_card_window", id: "c1", window: "4h" });
  assert.equal(b.cards[0].ref.window, "4h");
  assert.throws(() => op(b, { op: "set_card_window", id: "c1", window: "2h" }), /a window is 4h, 24h or 7d/);
  const n = op(B(), { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "" } } });
  assert.throws(() => op(n, { op: "set_card_window", id: "c1", window: "4h" }), /c1 is not a trend card/);
  const a = op(b, { op: "archive_card", id: "c1" });
  assert.throws(() => op(a, { op: "set_card_window", id: "c1", window: "7d" }, tech, b.version), /card c1 is no longer on the board/);
});
// test/boards-api.test.mjs
test("assess on a deleted board says the board is gone", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  await post(`/api/boards/${b.id}/delete`, {}, "P-028");
  const r = await post(`/api/boards/${b.id}/assess`, { kind: "failure_risk", subjectId: "AST-85704" }, "P-028");
  assert.deepEqual([r.status, r.json.error], [404, "This board was deleted, or you can no longer see it."]);
});
// test/web.test.mjs
test("a Historian fallback reply is re-read at most once a minute; a Position record offers Assess via its asset", async () => {
  const { trendDue, canAssess } = await import("../web/board.js");
  const fb = { at: 0, source: "wateros", fallback: "timeout", held: false };
  assert.equal(trendDue(fb, "2026-10-14T06:00", 30000), false);
  assert.equal(trendDue(fb, "2026-10-14T06:00", 60000), true);
  assert.equal(trendDue({ at: 0, source: "wateros", held: false }, "2026-10-14T06:00", 1), true);
  const pos = (asset) => ({ object: { id: "POS-HLP-B", type: "Position" }, links: asset ? [{ rel: "INSTALLED_AT", dir: "in", other: { id: "AST-85704", type: "Asset" } }] : [] });
  assert.deepEqual([canAssess(pos(true)), canAssess(pos(false))], [true, false]);
  assert.equal(canAssess({ object: { id: "PM-RB-A:MCH-HLP-B", type: "MachinePlacement", positionId: "POS-HLP-B" }, links: [] }), true);
  assert.equal(canAssess({ object: { id: "WO-26043", type: "WorkOrder" }, links: [] }), false);
});
```

**Implement:**
- The trend card's `x.win` starts from `x.card.ref.window || "24h"`.
- Picking a window on an open board sends `set_card_window` and updates its buttons at once. A refusal refetches, as
  `setView` does. On a closed board the pick re-renders locally only.
- `runAssess`, on a 404, calls `refetch()`. It then toasts only if the board is still there (`!gone`).

**Browser check:**
- As P-001, pick 7 d on a trend card. P-028's open tab shows 7 d within 2 s.
- Stop the Historian, or run outside hybrid mode, and pass `source=historian`. The card says "Historian unavailable: …"
  and re-reads at most once a minute (check the Network tab).
- A `POS-HLP-B` record card shows *Assess*.
- Delete a board in tab A while tab B runs an RCA on it. Tab B shows the deleted-board message, not a bare
  "not found".

**Commit:** `Boards 3.1: trend window saved on the card; fallback throttled; Position Assess; assess on a deleted board`

### Task 3.2: Board model — the figure card and arrows

**Files:**
- Modify: `src/boards.mjs`:
  - `KINDS` gains `figure`, with `SIZE.figure = [480, 380]`, and `LATER` becomes `["answer"]`;
  - `checkCard` gets the figure rules (ruling 13), using `figureFor` from `./figures.mjs`. It checks the type before
    the figure;
  - `applyOp` gains the four arrow ops and `arrowSeq`;
  - `archive_card` and `delete_card` carry their arrows with them (ruling 14).
- Test: `test/boards.test.mjs`. Change the existing "figure cards are not available yet" assertion to `answer`.

**Interfaces:**
- Produces: a Board's `arrows: [{ id: "a<n>", from: "c<n>", to: "c<n>", label: string | null }]` and
  `arrowSeq: number`.
  - An archived arrow sits in `archived` as `{ item: <arrow>, by, at, reason }`. Tell it from a card by `item.from`.
- Produces: the ops `add_arrow { from, to, label? }`, `archive_arrow { id, reason? }`, `restore_arrow { id }` and
  `delete_arrow { id }`. For a missing arrow they throw:
  - `"arrow <id> is no longer on the board"` when `version < board.version`;
  - `"no arrow <id>"` otherwise.

**Tests first:**
```js
test("a figure card is one asset that has a figure", () => {
  const b = op(B(), { op: "add_card", card: { kind: "figure", ref: { ids: ["AST-85704"] } } });
  assert.deepEqual([b.cards[0].kind, b.cards[0].w, b.cards[0].h], ["figure", 480, 380]);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "figure", ref: { ids: ["AST-FLT-F01"] } } }), /F01 has no figure/);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "figure", ref: { ids: ["WO-26043"] } } }), /WO-26043 is not an asset/);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "figure", ref: { ids: ["AST-85704", "AST-94421"] } } }), /a figure card is one asset/);
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "answer", ref: { ids: [] } } }), /answer cards are not available yet/);
});
test("arrows join two live cards, once per pair, and go with their cards", () => {
  let b = B([rec("AST-85704", "c1"), rec("WO-26043", "c2")]);
  b = op(b, { op: "add_arrow", from: "c1", to: "c2", label: "ZEBRA-ARROW feeds" });
  assert.deepEqual([b.arrows[0], b.arrowSeq], [{ id: "a1", from: "c1", to: "c2", label: "ZEBRA-ARROW feeds" }, 1]);
  assert.throws(() => op(b, { op: "add_arrow", from: "c1", to: "c1" }), /an arrow joins two different cards/);
  assert.throws(() => op(b, { op: "add_arrow", from: "c1", to: "c9" }), /no card c9/);
  assert.throws(() => op(b, { op: "add_arrow", from: "c1", to: "c2" }), /c1 → c2 already has an arrow/);
  assert.throws(() => op(b, { op: "add_arrow", from: "c2", to: "c1", label: "x".repeat(81) }), /80/);
  const a = op(b, { op: "archive_card", id: "c1" });
  assert.deepEqual([a.arrows.length, a.archived.find((x) => x.item.id === "a1").reason], [0, "with c1"]);
  assert.throws(() => op(a, { op: "restore_arrow", id: "a1" }), /card c1 is not on the board/);
  assert.equal(op(op(a, { op: "restore_card", id: "c1" }), { op: "restore_arrow", id: "a1" }).arrows[0].id, "a1");
  const gone = op(b, { op: "archive_arrow", id: "a1" });
  assert.throws(() => op(gone, { op: "archive_arrow", id: "a1" }, tech, b.version), /arrow a1 is no longer on the board/);
  assert.ok(!JSON.stringify(op(gone, { op: "delete_card", id: "c2" })).includes("ZEBRA-ARROW"));
  assert.equal(op(op(b, { op: "delete_arrow", id: "a1" }), { op: "add_arrow", from: "c2", to: "c1" }).arrows[0].id, "a2");
});
```

**Implement:**
- The arrow ops live in `applyOp`'s switch, beside the card ops. `structuredClone` already covers `arrows`.
- `aboutIds` is unchanged: an arrow's `refIds` is `[]`.

**Browser check:** none (model only).

**Commit:** `Boards 3.2: figure cards and arrows in the board model`

### Task 3.3: Comment actions, and mention notifications levelled and deleted with the board

**Files:**
- Modify: `src/actions.mjs`:
  - the three comment actions, each with ceiling `"human"`;
  - `TARGET_TYPES.commentId = ["BoardComment"]`;
  - `commentRedact`;
  - `boardRedact` also keeps arrow ids (`/^[ca]\d{1,6}$/`), and `update_board` returns `arrowId` for `add_arrow`;
  - the raise loop in `update_board` also re-levels `BoardComment` (matched by `boardId`) and `Notification` (matched
    by `aboutId`);
  - `delete_board` removes the board's comments and their notifications;
  - `notify` is levelled for boards (ruling 8).
- Modify: `src/ontology.mjs`: the `upsert` event carries `boardId` when the object has one. This is one line, like
  `assetId`.
- Test: `test/comments.test.mjs` (new, with its own `createSystem({ seed: 7 })`)

**Interfaces:**
- Produces:
  - `comment_on_board { boardId, text, cardId?, mentions? }` → objects `[BCM-id, ...NTF-ids]`, with `commentId` and
    `minClearance`.
  - `archive_comment { boardId, commentId }` and `delete_comment { boardId, commentId }` → objects `[commentId]`.
  - A `commentId` whose comment is on another board throws `"commentId <id> not found"` → 404.
- Produces: `commentRedact(p, res) → { boardId, commentId, cardId }`. Each value is kept only when it matches its
  pattern; otherwise it is `null`:
  - `boardId`: `/^BRD-\d+$/`;
  - `commentId`: `/^BCM-\d+$/`;
  - `cardId`: `/^c\d{1,6}$/`.
- Produces: an `ontology.upsert` event `{ …, boardId }` for a BoardComment. Task 3.8 refetches on it.

**Tests first** (`test/comments.test.mjs`):
```js
const sys = createSystem({ seed: 7 }), { ont } = sys;
const as = (id) => ({ kind: "person", id, clearance: ont.get(id).clearance });
const act = (action, params, who) => sys.actions.invoke({ action, params, actor: as(who) });
const board = (who, originId) => ont.get(act("create_board", originId ? { originId } : {}, who).decision.objects[0]);
const say = (b, who, text, x = {}) => act("comment_on_board", { boardId: b.id, text, ...x }, who);

test("a comment is a BoardComment at the board's level, ON the board, with a redacted levelled decision", () => {
  const b = board("P-028", "AST-85704"), r = say(b, "P-029", "DE bearing hot", { cardId: "c1" }), c = ont.get(r.decision.objects[0]);
  assert.match(c.id, /^BCM-\d{5}$/);
  assert.deepEqual([c.boardId, c.cardId, c.authorId, c.text, c.minClearance, c.archived], [b.id, "c1", "P-029", "DE bearing hot", "technician", null]);
  assert.deepEqual(ont.links(c.id, { rel: "ON", dir: "out" }).map((l) => l.to), [b.id]);
  assert.deepEqual([r.decision.params, r.decision.minClearance], [{ boardId: b.id, commentId: c.id, cardId: "c1" }, "technician"]);
});
test("comment refusals: empty, too long, unknown card, hidden board, an agent, a closed board", () => {
  const b = board("P-028", "AST-85704");
  assert.match(say(b, "P-028", "").reason, /missing params: text/);
  assert.match(say(b, "P-028", "x".repeat(2001)).reason, /a comment is 1 to 2000 characters/);
  assert.match(say(b, "P-028", "x", { cardId: "c99" }).reason, /no card c99/);
  assert.match(say(board("P-008", "AST-50676"), "P-028", "x").reason, /boardId BRD-\d+ not found/);
  assert.match(sys.actions.invoke({ action: "comment_on_board", params: { boardId: b.id, text: "x" }, actor: { kind: "agent", id: "Asset Watch", clearance: "technician", onBehalfOf: "P-028" } }).reason, /human-only/);
  act("close_board", { boardId: b.id, conclusion: "done" }, "P-028");
  assert.match(say(b, "P-028", "x").reason, /is closed; reopen it to edit/);
});
test("a mention is told at the board's level, without the text; below the level nothing is written", () => {
  const b = board("P-008", "AST-85704");                     // a technician board
  const r = say(b, "P-008", "ZEBRA-MENTION-1 have a look", { mentions: ["P-028", "P-028", "P-008"] });
  const n = ont.list("Notification", (x) => x.commentId === r.decision.objects[0]);
  assert.equal(n.length, 1);                                  // duplicates and the author dropped
  assert.deepEqual([n[0].to, n[0].audience, n[0].minClearance, n[0].aboutId, n[0].message], [["P-028"], ["P-028"], "technician", b.id, 'Werner Jacobs mentioned you on the board "HLP-B"']);
  assert.ok(!JSON.stringify(n[0]).includes("ZEBRA-MENTION-1") && ont.view(as("P-028")).get(n[0].id));
  const s = board("P-008", "AST-50676"), c0 = ont.list("BoardComment").length, n0 = ont.list("Notification").length;
  assert.match(say(s, "P-008", "x", { mentions: ["P-028"] }).reason, /Nomsa Dlamini can't see this board; it is supervisor/);
  assert.deepEqual([ont.list("BoardComment").length, ont.list("Notification").length], [c0, n0]);
  assert.match(say(b, "P-008", "x", { mentions: ["AST-85704"] }).reason, /AST-85704 is not a person/);
  assert.match(say(b, "P-008", "x", { mentions: Array(11).fill("P-028") }).reason, /at most 10 mentions/);
});
test("a raise hides the board's comments, their decisions and its notifications from the old level", () => {
  const b = board("P-008", "AST-85704"), r = say(b, "P-008", "ZEBRA-RAISE", { mentions: ["P-028"] });
  act("update_board", { boardId: b.id, version: 1, op: { op: "set_level", level: "supervisor" } }, "P-008");
  const t = ont.view(as("P-028"));
  assert.deepEqual([t.get(r.decision.objects[0]), t.get(r.decision.id), t.list("Notification", (x) => x.aboutId === b.id).length], [null, null, 0]);
});
test("archive keeps a comment; delete is the author's or a supervisor's and leaves only ids", () => {
  const b = board("P-028", "AST-85704"), cid = say(b, "P-028", "ZEBRA-DEL-2", { mentions: ["P-029"] }).decision.objects[0];
  act("archive_comment", { boardId: b.id, commentId: cid }, "P-029");
  assert.deepEqual([ont.get(cid).archived.by, ont.get(cid).text], ["P-029", "ZEBRA-DEL-2"]);
  assert.match(act("delete_comment", { boardId: b.id, commentId: cid }, "P-029").reason, /only the comment's author or a supervisor deletes a comment/);
  assert.equal(act("delete_comment", { boardId: b.id, commentId: cid }, "P-028").status, "done");
  assert.ok(!ont.get(cid) && !JSON.stringify(snapshotOf(sys)).includes("ZEBRA-DEL-2"));
  assert.ok(!ont.list("Notification").some((n) => n.commentId === cid));
  assert.ok(sys.audit.all().some((e) => e.action === "delete_comment" && e.objects.includes(cid)));
  const other = board("P-028"), c2 = say(b, "P-028", "y").decision.objects[0];
  assert.match(act("archive_comment", { boardId: other.id, commentId: c2 }, "P-028").reason, new RegExp(`commentId ${c2} not found`));
  act("close_board", { boardId: b.id, conclusion: "done" }, "P-028");
  assert.match(act("archive_comment", { boardId: b.id, commentId: c2 }, "P-028").reason, /is closed/);
  assert.equal(act("delete_comment", { boardId: b.id, commentId: c2 }, "P-028").status, "done");   // ruling 5
});
test("deleting a board deletes its comments and notifications", () => {
  const b = board("P-028", "AST-85704"); say(b, "P-028", "ZEBRA-BOARD-3", { mentions: ["P-029"] });
  act("delete_board", { boardId: b.id }, "P-008");
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes("ZEBRA-BOARD-3"));
  assert.deepEqual([ont.list("BoardComment", (c) => c.boardId === b.id).length, ont.list("Notification", (n) => n.aboutId === b.id).length], [0, 0]);
});
test("notify about a board is levelled and refuses recipients below it; arrow decisions keep the arrow id only", () => {
  const s = board("P-008", "AST-50676");
  assert.match(act("notify", { to: ["P-028"], message: "see", aboutId: s.id }, "P-008").reason, /Nomsa Dlamini can't see this board; it is supervisor/);
  const r = act("notify", { to: ["P-004"], message: "see", aboutId: s.id }, "P-008");
  assert.deepEqual([ont.get(r.decision.objects[0]).minClearance, r.decision.minClearance], ["supervisor", "supervisor"]);
  assert.match(act("notify", { to: ["P-004"], message: "see", aboutId: s.id }, "P-028").reason, /aboutId BRD-\d+ not found/);
  const b = board("P-028", "AST-85704");
  const a = act("update_board", { boardId: b.id, version: 1, op: { op: "add_arrow", from: "c1", to: "c2", label: "ZEBRA-ARROW" } }, "P-028");
  assert.equal(a.decision.params.id, "a1");
  assert.ok(!JSON.stringify(a.decision).includes("ZEBRA-ARROW"));
});
```

**Implement:**
- `delete_comment` upserts the tombstone, then removes the comment and its notifications (ruling 10).
- The level check on mentions is `rank(person.clearance) >= rank(board.minClearance)`, the same rule `ont.view` uses.

**Run:** `node --test test/comments.test.mjs test/boards.test.mjs test/actions.test.mjs test/state.test.mjs`.

**Browser check:** none (actions only).

**Commit:** `Boards 3.3: comments, mentions told at the board's level, deleted with the board`

### Task 3.4: Presence and the presenter, in memory

**Files:**
- Create: `src/presence.mjs`
- Test: `test/presence.test.mjs` (new)

**Interfaces:**
- Produces: `TTL = 50000`.
- Produces: `createPresence({ now = Date.now }) → { beat, leave, here, sweep, present, presenter, drop }`:
  - `beat(boardId, personId) → boolean`: whether the list changed.
  - `leave(boardId, personId) → boolean`: whether the list changed. Leaving also clears that person as presenter.
  - `here(boardId) → personId[]`, in order of arrival.
  - `sweep() → boardId[]`: the boards whose list or presenter changed through expiry.
  - `present(boardId, personId, on) → { ok, presenter }`. Turning presenting on works only when nobody else presents
    and `personId` is here. Turning it off works only for the presenter.
  - `presenter(boardId) → personId | null`.
  - `drop(boardId)`: forgets the board.

**Tests first:**
```js
import { createPresence, TTL } from "../src/presence.mjs";
let t = 0; const p = createPresence({ now: () => t });
test("a heartbeat lists a person once; expiry and leave remove them", () => {
  assert.deepEqual([p.beat("B1", "P-1"), p.beat("B1", "P-1")], [true, false]);
  t += 20000; p.beat("B1", "P-2");
  assert.deepEqual(p.here("B1"), ["P-1", "P-2"]);
  t += TTL - 20000 + 1;
  assert.deepEqual([p.sweep(), p.here("B1")], [["B1"], ["P-2"]]);
  assert.deepEqual([p.leave("B1", "P-2"), p.here("B1"), p.sweep()], [true, [], []]);
});
test("one presenter per board, who must be here; cleared on leave and on expiry", () => {
  p.beat("B2", "P-1"); p.beat("B2", "P-2");
  assert.deepEqual(p.present("B2", "P-1", true), { ok: true, presenter: "P-1" });
  assert.deepEqual(p.present("B2", "P-2", true), { ok: false, presenter: "P-1" });
  assert.equal(p.present("B2", "P-9", true).ok, false);
  p.leave("B2", "P-1"); assert.equal(p.presenter("B2"), null);
  p.present("B2", "P-2", true); t += TTL + 1;
  assert.deepEqual([p.sweep(), p.presenter("B2")], [["B2"], null]);
  p.beat("B3", "P-1"); p.drop("B3"); assert.deepEqual(p.here("B3"), []);
});
```

**Implement:** a `Map<boardId, { people: Map<personId, lastBeatMs>, presenter }>`. An entry has expired when
`now() - last > TTL`.

**Browser check:** none.

**Commit:** `Boards 3.4: board presence and presenter, in memory with expiry`

### Task 3.5: Routes — comments, people, notifications, presence, boardroom; SSE pruned by board

**Files:**
- Modify: `src/server.mjs`:
  - the routes below;
  - `broadcast` prunes non-ontology events by `e.boardId`. The ref becomes
    `e.partId || (ontology or message ? e.id : e.boardId || null)`;
  - `tick` sweeps presence and broadcasts the boards that changed;
  - the delete route calls `presence.drop`;
  - `boardStatus` gets the new mappings from Global Constraints.
- Test: `test/board-people-api.test.mjs` (new, with its own system and server; copy `call` and `post` from
  `test/boards-api.test.mjs`)

**Interfaces** (consumes Tasks 3.3 and 3.4). Every route below 404s when the viewer can't see the board.
- `GET /api/boards/:id/comments` → every comment of the board, live and archived, oldest first, each with
  `authorName`.
- `POST /api/boards/:id/comments { text, cardId?, mentions? }` → the comment.
- `POST /api/boards/:id/comments/:cid/(archive|delete)` → `{ archived: cid }` or `{ deleted: cid }`.
- `GET /api/boards/:id/people?q=` → at most 8 `{ id, name, role, clearance }`:
  - only Persons whose clearance is at least the board's level;
  - matching `q` by name or id, case-insensitive;
  - an empty `q` lists the first 8 by name.
- `GET /api/me/notifications` → the viewer's own notifications (`to` includes `v.id`), newest first, at most 50, as
  `{ id, message, aboutId, aboutType, at }`. `aboutType` is the about-object's type if the viewer can see it, else
  `null`.
- `GET|POST /api/boards/:id/presence { leave? }` → `{ people: [{ id, name }], presenter: id | null }`.
  - A POST records a beat, or a leave.
  - When the list changed, it broadcasts `{ kind: "board.presence", boardId, people, presenter }`.
  - `people` keeps only people whose own view sees the board.
- `POST /api/boards/:id/present { on }` → `{ presenter }`. It records a beat first, then 409s as in ruling 16, and
  broadcasts presence.
- `POST /api/boards/:id/view { cx, cy, k, sel?, card? }` → `{ ok: true }`.
  - It 403s for anyone but the presenter, and 400s on numbers that are not finite.
  - `k` is clamped to 0.25–2.
  - `sel` is filtered to ids visible at the board's level, at most 20. `card` is kept only if it is a live card id.
  - It broadcasts `{ kind: "board.view", boardId, by, cx, cy, k, sel, card }`.

**Tests first** (write these in full; the SSE test follows the phase-2 SSE test in `test/boards-api.test.mjs`):
```js
test("comments over HTTP; a technician gets 404 on a supervisor board's comments", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const c = (await post(`/api/boards/${b.id}/comments`, { text: "check DE", cardId: "c1", mentions: ["P-029"] }, "P-028")).json;
  assert.deepEqual([c.text, c.cardId], ["check DE", "c1"]);
  assert.equal((await call(`/api/boards/${b.id}/comments`, { as: "P-029" })).json[0].authorName, "Nomsa Dlamini");
  assert.deepEqual((await post(`/api/boards/${b.id}/comments/${c.id}/archive`, {}, "P-029")).json, { archived: c.id });
  assert.equal((await post(`/api/boards/${b.id}/comments/${c.id}/delete`, {}, "P-029")).status, 403);
  assert.deepEqual((await post(`/api/boards/${b.id}/comments/${c.id}/delete`, {}, "P-028")).json, { deleted: c.id });
  const s = (await post("/api/boards", { originId: "AST-50676" }, "P-008")).json;
  await post(`/api/boards/${s.id}/comments`, { text: "ZEBRA-SUP" }, "P-008");
  for (const p of [`/api/boards/${s.id}/comments`, `/api/boards/${s.id}/people`, `/api/boards/${s.id}/presence`]) assert.equal((await call(p, { as: "P-028" })).status, 404, p);
  for (const p of ["/api/objects?type=BoardComment", "/api/objects?q=ZEBRA-SUP"]) assert.ok(!JSON.stringify((await call(p, { as: "P-028" })).json).includes("ZEBRA-SUP"), p);
});
test("mention autocomplete offers only people at or above the board's level", async () => {
  const s = (await post("/api/boards", { originId: "AST-50676" }, "P-008")).json, t = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const ppl = (await call(`/api/boards/${s.id}/people?q=`, { as: "P-008" })).json;
  assert.ok(ppl.length && ppl.length <= 8 && ppl.every((p) => ["supervisor", "engineer", "manager"].includes(p.clearance)));
  assert.deepEqual((await call(`/api/boards/${s.id}/people?q=nomsa`, { as: "P-008" })).json, []);
  assert.equal((await call(`/api/boards/${t.id}/people?q=nomsa`)).json[0].id, "P-028");
  const r = await post("/api/actions/comment_on_board", { params: { boardId: s.id, text: "x", mentions: ["P-028"] } }, "P-008");
  assert.equal(r.status, 400); assert.match(r.json.error, /can't see this board; it is supervisor/);
});
test("my notifications: mentions to me, newest first, no comment text", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-001")).json;
  await post(`/api/boards/${b.id}/comments`, { text: "ZEBRA-NTF", mentions: ["P-028"] }, "P-001");
  const n = (await call("/api/me/notifications", { as: "P-028" })).json;
  assert.deepEqual([n[0].aboutId, n[0].aboutType, n[0].message], [b.id, "Board", 'Precious Sithole mentioned you on the board "HLP-B"']);
  assert.ok(!JSON.stringify(n).includes("ZEBRA-NTF"));
  assert.ok(!(await call("/api/me/notifications", { as: "P-029" })).json.some((x) => x.aboutId === b.id));
});
test("presence: a heartbeat lists who is here; a raise drops those below at once; leave removes", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-008")).json;
  await post(`/api/boards/${b.id}/presence`, {}, "P-028");
  assert.deepEqual((await post(`/api/boards/${b.id}/presence`, {}, "P-008")).json.people.map((p) => p.id), ["P-028", "P-008"]);
  await post(`/api/boards/${b.id}/ops`, { op: "set_level", level: "supervisor", version: 1 }, "P-008");
  assert.deepEqual((await call(`/api/boards/${b.id}/presence`, { as: "P-008" })).json.people.map((p) => p.id), ["P-008"]);
  assert.deepEqual((await post(`/api/boards/${b.id}/presence`, { leave: true }, "P-008")).json.people, []);
});
test("boardroom: one presenter, and only they send a view", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-001")).json;
  assert.equal((await post(`/api/boards/${b.id}/present`, { on: true }, "P-001")).json.presenter, "P-001");
  const busy = await post(`/api/boards/${b.id}/present`, { on: true }, "P-008");
  assert.deepEqual([busy.status, busy.json.error], [409, "Precious Sithole is presenting this board"]);
  assert.equal((await post(`/api/boards/${b.id}/view`, { cx: 0, cy: 0, k: 1 }, "P-008")).status, 403);
  assert.equal((await post(`/api/boards/${b.id}/view`, { cx: "a", cy: 0, k: 1 }, "P-001")).status, 400);
});
test("SSE: a technician hears a technician board's comment, presence and view, never a supervisor board's", async () => {
  /* Open /api/events?as=P-028 and wait 50 ms.
     On a supervisor board, as P-008: comment "ZEBRA-SSE-S", heartbeat, present on, send a view.
     On a technician board, as P-001: comment, heartbeat, present on, then a view with
       { cx: 10, cy: 10, k: 3, sel: ["POS-HLP-B", "AST-50676"], card: "c99" }.
     Wait 100 ms and abort. Assert the stream's text:
     - contains the technician board's id in a board.presence event and in a board.view event, and an
       ontology.upsert with type "BoardComment" and that boardId;
     - its board.view has k 2, sel ["POS-HLP-B"] and card null;
     - does not contain the supervisor board's id, "ZEBRA-SSE-S" or "AST-50676". */
});
```

**Implement:**
- The routes are thin wrappers. Comments go through `boardAct`, which returns the comment id as `objects[0]`.
- Presence and view are not actions. Their reads build `ont.view({ id: personId, clearance: person.clearance })` for
  each listed person.
- `tick` calls `presence.sweep()` and broadcasts presence for each board it returns.

**Run:** `node --test test/board-people-api.test.mjs test/boards-api.test.mjs test/server.test.mjs`.

**Browser check:** none. The tests cover the routes; the UI comes in Tasks 3.8 and 3.9.

**Commit:** `Boards 3.5: comment, people, notification, presence and boardroom routes; board events pruned by board`

### Task 3.6: The captured still, and the figure card

**Files:**
- Modify: `web/plant.js`: `still()` on the returned api.
- Modify: `web/board.js`:
  - `showLive` captures a still of the card going inactive, before disposing it;
  - `renderModel` shows the still;
  - `renderFigure` and *+ Figure*;
  - `BADGE.figure = "figure"`, `cardSource("figure")`, and `figure` joins `FOOTED`.
- Modify: `web/styles.css` (`.b3d-still`, `.bfig`)
- Test: `test/web.test.mjs`

**Interfaces:**
- Produces: `still(maxWidth = 640) → string | null`. It:
  1. calls `renderer.setRenderTarget(null)` and `renderer.render(scene, camera)`;
  2. draws `renderer.domElement` onto a 2D canvas at most `maxWidth` wide;
  3. returns `toDataURL("image/jpeg", 0.8)`.

  It returns `null` if the WebGL context is lost.
- Produces: `cardSource("figure") === "Anatomy figure · template drawing, not the OEM's · synthetic"`.

**Tests first** (`test/web.test.mjs`):
```js
test("the live 3D view can give a still, and a figure card names its source", async () => {
  assert.match(await (await fetch(base + "/plant.js")).text(), /still\(maxWidth = 640\)/);
  const { cardSource, canPick } = await import("../web/board.js");
  assert.equal(cardSource("figure"), "Anatomy figure · template drawing, not the OEM's · synthetic");
  assert.equal(canPick("figure", { type: "Asset" }), true);
  assert.equal(canPick("figure", { type: "WorkOrder" }), false);
});
```

**Implement:**
- **Stills.** Keep a `stills` Map (card id → `{ url, view }`) in client memory only (ruling 18). An inactive model3d card
  that has a still for its current view shows `<img class="b3d-still" alt="3D still of <ids>, <view> view">` under its
  *Show live* button, with the caption "Still from this session" in text.
- **The figure card.** `renderFigure` reads `/api/assets/<id>/model?level=<board level>` → `figure.page`. It renders
  `<iframe class="bfig" title="<tag> figure" sandbox="allow-scripts" loading="lazy">`. Set `src` through the property,
  never through markup.
- **+ Figure** lists the `/figures/index.json` entries (`positionTag · asset id`) and adds
  `{ kind: "figure", ref: { ids: [assetId] } }`. A refusal toasts.

**Browser check:**
- On the HLP-B board, show 3D live, then press *Show live* on a second 3D card. The first card shows a labelled still of
  what it was showing. Switch that card's view to Blueprint: the still gives way to the placeholder.
- Panning and zooming stay smooth with one live card and two stills.
- *+ Figure* HLP-B: the figure renders inside the card on white, and Tab reaches it.

**Commit:** `Boards 3.6: a still for 3D cards that are not live; the figure card`

### Task 3.7: Arrows on the surface

**Files:**
- Modify: `web/board.js`:
  - an `<svg class="board-arrows">` inside `.board-layer`, under the cards;
  - the *Arrow* tool on the rail;
  - arrows drawn on every `update` and `place`;
  - the remove dialog extended to arrows;
  - History lists archived arrows with *Restore* (`restore_arrow`) and *Delete for good*.
- Modify: `web/styles.css`
- Test: `test/web.test.mjs`

**Interfaces:**
- Produces: `arrowLine(a, b) → { x1, y1, x2, y2, mx, my }` (exported, pure). It is the segment between the centres of
  card rects `a` and `b`, clipped to each rect's edge, with its midpoint.
- Each arrow is drawn as `<g class="barrow" tabindex="0" role="button" aria-label="Arrow from <label> to <label>:
  <label text>">`. It holds:
  - a line with an arrowhead marker, stroke `#374151`, 2 px;
  - the label as `<text>` on a white halo.

**Tests first:**
```js
test("an arrow runs edge to edge between two cards", async () => {
  const { arrowLine } = await import("../web/board.js");
  const l = arrowLine({ x: 0, y: 0, w: 100, h: 100 }, { x: 300, y: 0, w: 100, h: 100 });
  assert.deepEqual([l.x1, l.y1, l.x2, l.y2, l.mx], [100, 50, 300, 50, 200]);
  const d = arrowLine({ x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 400, w: 100, h: 100 });
  assert.deepEqual([d.y1, d.y2], [100, 400]);
});
```

**Implement:**
- **Drawing an arrow.** With the Arrow tool, click card A, then card B.
  - By keyboard: Enter on a focused card picks it, Enter on a second card finishes, and Escape cancels.
  - A `role="status"` line says "Arrow from <label>: pick the card it points to".
- An optional label dialog (80 characters) then sends `add_arrow`.
- Delete or Enter on a focused arrow opens Archive / Delete for good / Cancel.
- On a closed board, arrows still show, but the tool is disabled.

**Browser check:**
- Draw an arrow from the HLP-B sheet to its trend, with a label. It follows both cards as they move.
- Archive it, restore it from History, then delete it for good.
- Archive a card: its arrows go to History with "with c<n>".
- Repeat all of it by keyboard only.

**Commit:** `Boards 3.7: arrows between cards, archived and restored with History`

### Task 3.8: Comments panel, @mention autocomplete, my notifications

**Files:**
- Create: `web/board-comments.js` (the panel, and its pure helpers)
- Modify: `web/board.js`:
  - mount the panel in a right-hand `<aside>` that takes turns with History;
  - the *Comment* tool on the rail opens the panel on the clicked card;
  - a header button "<n> comments" on cards that have live comments;
  - `onEvent` refetches comments, debounced 300 ms, on an upsert with `type === "BoardComment"` and
    `boardId === b.id`.
- Modify: `web/app.js`:
  - a *Notifications* panel in `views.mywork`;
  - `connect()` toasts a new Notification addressed to me.
- Modify: `web/styles.css`
- Test: `test/web.test.mjs`

**Interfaces:**
- Produces, from `web/board-comments.js`:
  - `mentionAt(text, caret) → { q, start } | null`: the `@` word being typed. The `@` must be at the start of a line or
    after whitespace, with no newline after it, and the word at most 30 characters.
  - `insertMention(text, start, caret, name) → { text, caret }`: replaces `@q` with `@<name> `.
  - `mentionsIn(text, picked) → string[]`: the ids of the picked people (a `Map` of name → id) whose `@<name>` is still
    in the text.
  - `mountComments(el, { board, me, api, esc, toast, labelOf, onCount }) → { update(board), refetch(),
    focusCard(cardId), dispose() }`.
- **The thread.** One thread per board, filterable to one card. Each comment shows:
  - its author, time and text, through `esc`, with the `@Name` of each of its mentions in `<b>`;
  - "on <card label>", "on an archived card" or "on a removed card";
  - *Remove*, which opens Archive / Delete for good / Cancel. *Delete for good* is offered only to the author, or a
    supervisor and above.

  Archived comments leave the thread and appear in History as "archived comment".
- **Autocomplete.** The textarea is an ARIA combobox, with a `listbox` from `GET /api/boards/:id/people?q=`.
  - Up and Down move; Enter or Tab picks; Escape closes.
  - The textarea is disabled on a closed board.

**Tests first:**
```js
test("mention helpers find, insert and keep the people picked", async () => {
  const { mentionAt, insertMention, mentionsIn } = await import("../web/board-comments.js");
  assert.deepEqual(mentionAt("see @nom", 8), { q: "nom", start: 4 });
  assert.equal(mentionAt("mail a@b", 8), null);
  assert.equal(mentionAt("@nom\nx", 6), null);
  assert.deepEqual(insertMention("see @nom", 4, 8, "Nomsa Dlamini"), { text: "see @Nomsa Dlamini ", caret: 19 });
  const picked = new Map([["Nomsa Dlamini", "P-028"], ["Werner Jacobs", "P-008"]]);
  assert.deepEqual(mentionsIn("ask @Nomsa Dlamini today", picked), ["P-028"]);
});
test("My work lists notifications", async () => {
  const js = await (await fetch(base + "/app.js")).text();
  assert.match(js, /\/api\/me\/notifications/); assert.match(js, /Notifications/);
});
```

**Implement:**
- In `connect()`, an `ontology.upsert` of type `Notification` fetches `/api/me/notifications`. When the newest id equals
  `e.id`, it toasts its `message`.
- The My work panel links each notification to `#/board/<id>` when `aboutType` is Board, and to `#/object/<id>`
  otherwise.

**Browser check:**
- As P-008 on a technician board, comment on the trend card and type `@Nom…`: the list offers Nomsa Dlamini.
- On a supervisor board, it does not.
- P-028's tab toasts the mention, and My work lists it, with a link that opens the board.
- Archive the comment: it moves to History. Delete it: it is gone from both.
- Keyboard only: Tab to the comment box, type `@we`, press Down, then Enter, then post.

**Commit:** `Boards 3.8: comments panel with @mentions at the board's level; notifications on My work`

### Task 3.9: Presence avatars, Share, boardroom and following

**Files:**
- Modify: `web/board.js`:
  - the heartbeat;
  - avatars in the top bar;
  - *Share*;
  - *Boardroom*: the Fullscreen API, plus a `.boardroom` class;
  - *Present* and *Stop presenting*;
  - the follow banner;
  - `onEvent` for `board.presence` and `board.view`.
- Modify: `web/styles.css`
- Test: `test/web.test.mjs`

**Interfaces:**
- Produces: `viewCentre(v, w, h) → { cx, cy, k }` and `fromCentre({ cx, cy, k }, w, h) → { k, tx, ty }`. Both are
  exported and pure, and each is the inverse of the other.
- **The heartbeat:**
  - `POST /presence` at mount, then every 20 s while `!document.hidden`, and at once on `visibilitychange` to visible;
  - `dispose()` sends `{ leave: true }` with `keepalive: true`;
  - a 404 calls `onGone()`.
- **Avatars:** up to 6 circles, then "+N".
  - Each shows the person's initials as text, with `title` and `aria-label` set to their name.
  - The presenter's circle has a 2 px outline, and the word "presenting" next to it.
- **Presenting:** the presenter sends `/view` from `apply()`, throttled to 200 ms. `sel` comes from the last tag
  selection (ids), and `card` from the focused card.
- **Following.** A follower:
  - applies `fromCentre` to its own viewport;
  - marks `sel` on the drawing cards and in the live 3D view;
  - outlines the presented card (`.presented`, 3 px, plus a header label "Presenter").

  The banner reads "Following <name> · Stop following". After stopping, it reads "<name> is presenting · Follow".
  Panning or zooming by hand does not stop following; only the button does, so there is one clear rule. With reduced
  motion, a view is applied without a transition.
- **Boardroom:**
  - `requestFullscreen` on `.bboard`, with a `.boardroom` class (`font-size: 125%`);
  - the comments aside collapses behind a toggle;
  - `fullscreenchange` clears the class when the browser exits full screen;
  - without the Fullscreen API, the class alone applies, and the app header and nav are hidden.
- **Share:** `navigator.clipboard.writeText(location.href)`, then the toast from ruling 20.

**Tests first:**
```js
test("a presenter's view frames the same board area on any screen", async () => {
  const { viewCentre, fromCentre } = await import("../web/board.js");
  const c = viewCentre({ k: 0.5, tx: 100, ty: 40 }, 1200, 800);
  assert.deepEqual(c, { cx: 1000, cy: 720, k: 0.5 });
  assert.deepEqual(viewCentre(fromCentre(c, 1920, 1080), 1920, 1080), c);
});
```

**Browser check** (two windows, as P-001 and P-008, on one technician board):
- Each sees the other's avatar within 20 s. Closing one tab removes its avatar within 50 s.
- P-001 presses *Boardroom*, then *Present*. P-008 follows the pan, the zoom and a tag selection. *Stop following*
  frees P-008.
- When P-008 presses *Present*, it gets "Precious Sithole is presenting this board".
- Raise the board to supervisor while P-028 has it open. P-028 gets the not-visible message, and its avatar leaves
  P-001's bar.
- Screenshot boardroom mode at 125%.

**Commit:** `Boards 3.9: presence avatars, Share, boardroom mode and following a presenter`

### Task 3.10: Undo and redo of my own edits

**Files:**
- Create: `web/undo.js` (pure; `board.js` imports it as `./undo.js`)
- Modify: `web/board.js`:
  - `send(op, { record })` records a step on success;
  - Undo and Redo buttons in the top bar, with `aria-disabled` when there is nothing to undo or redo;
  - Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y outside text fields;
  - the stack is cleared in `dispose()`.
- Test: `test/web.test.mjs`

**Interfaces:**
- Produces: `inverseOp(before, op, after) → op | null`. `before` is the board as the client held it when sending;
  `after` is the reply.

  | op | inverse |
  |---|---|
  | `add_card` | `archive_card { id: "c" + after.cardSeq }` |
  | `move_card` | `move_card` back to the card's `x, y, w, h` in `before` |
  | `archive_card` | `restore_card` |
  | `restore_card` | `archive_card` |
  | `note_text` | `note_text` with the old `opts.text` (or `""`) |
  | `set_title` | `set_title` with the old title |
  | `set_card_view` | `set_card_view` with the old view (or `physical`) |
  | `set_card_window` | `set_card_window` with the old window (or `24h`) |
  | `add_arrow` | `archive_arrow { id: "a" + after.arrowSeq }` |
  | `archive_arrow` | `restore_arrow` |
  | `restore_arrow` | `archive_arrow` |
  | anything else | `null` |
- Produces: `redoOf(op, after)`:
  - `add_card` → `restore_card` of the new id;
  - `add_arrow` → `restore_arrow` of the new id;
  - otherwise, the op itself.
- Produces: `createUndo(depth = 50) → { push({ undo, redo }), undo(), redo(), canUndo(), canRedo(), clear() }`:
  - `push` clears the redo stack, and drops the oldest step beyond `depth`;
  - `undo()` moves the latest step to the redo stack and returns it;
  - `redo()` moves it back and returns it;
  - `undo()` and `redo()` return `null` when there is nothing to take.

**Tests first:**
```js
test("undo inverts my own ops; deletes and level raises are not undoable", async () => {
  const { inverseOp, redoOf, createUndo } = await import("../web/undo.js");
  const card = { id: "c1", kind: "note", ref: { ids: [] }, x: 0, y: 0, w: 260, h: 180, opts: { text: "old" } };
  const before = { title: "T", cards: [card], arrows: [], cardSeq: 1, arrowSeq: 0 }, after = { ...before, cardSeq: 2, arrowSeq: 1 };
  assert.deepEqual(inverseOp(before, { op: "move_card", id: "c1", x: 9, y: 9, w: 260, h: 180 }, after), { op: "move_card", id: "c1", x: 0, y: 0, w: 260, h: 180 });
  assert.deepEqual(inverseOp(before, { op: "note_text", id: "c1", text: "new" }, after), { op: "note_text", id: "c1", text: "old" });
  assert.deepEqual(inverseOp(before, { op: "add_card", card: {} }, after), { op: "archive_card", id: "c2" });
  assert.deepEqual(redoOf({ op: "add_card", card: {} }, after), { op: "restore_card", id: "c2" });
  assert.deepEqual(inverseOp(before, { op: "add_arrow", from: "c1", to: "c2" }, after), { op: "archive_arrow", id: "a1" });
  assert.deepEqual(inverseOp(before, { op: "set_title", title: "U" }, after), { op: "set_title", title: "T" });
  for (const o of ["delete_card", "delete_arrow", "set_level"]) assert.equal(inverseOp(before, { op: o, id: "c1" }, after), null, o);
  const u = createUndo(2);
  u.push({ undo: 1, redo: 2 }); u.push({ undo: 3, redo: 4 }); u.push({ undo: 5, redo: 6 });
  assert.deepEqual([u.undo().undo, u.undo().undo, u.undo()], [5, 3, null]);
  assert.equal(u.redo().redo, 4); u.push({ undo: 7, redo: 8 }); assert.equal(u.canRedo(), false);
});
```

**Implement:**
- These record a step: drag, resize, keyboard moves, note edits, title, view, window, add, archive, restore, and the
  arrow ops. A drag records the geometry it started from.
- Undo and redo themselves never record a step.
- A refused step toasts as in ruling 17 and is dropped. On a 409 the board is also refetched.

**Browser check:**
- Move a card, undo (it moves back), then redo.
- Add a note and undo it: it goes to History as archived. Redo: it is restored with the same id.
- In two tabs, P-028 archives a card that P-001 moved. P-001's undo toasts "Can't undo: card c3 is no longer on the
  board".
- Ctrl+Z inside a note's textarea undoes the typing only.

**Commit:** `Boards 3.10: undo and redo of my own board edits, sent as ordinary operations`

### Task 3.11: Browser pass and review loop

- Run every browser check above in Chrome as P-001, P-008 and P-028. Take screenshots of:
  - the comments panel with a mention;
  - a technician board with presence avatars;
  - boardroom mode, following a presenter;
  - an arrow;
  - a figure card;
  - a 3D still.
- **Contrast check** on white:
  - comment text, avatar initials, arrow labels and the follow banner are at least 4.5:1;
  - arrow lines, avatar outlines and the `.presented` outline are at least 3:1.
- **Clearance probe:** as P-028 on a supervisor board, try every new route and the SSE stream, before and after a
  raise.
- **Full suite:** `node --test`. All pass.
- **The phase review loop.** A fresh reviewer each round. Fix Critical and Important findings test-first. Record minors
  in the ledger (`.superpowers/sdd/2026-11-19-industrial-canvas/progress.md`). Repeat until PASS.

---

## Phase 4 — detailed tasks

**Goal:** The Site Agent on the board. A member asks in the board's Ask box, or writes `@agent` in a comment. The agent
answers at the board's level, from the board and the tools, as an `answer` card with citations, each of which can be
added to the board. It also drafts a board's conclusion for people to edit and confirm. Past boards become the agents'
memory: `documents` finds conclusions, notes and comments, and `neighbors` finds a board through its cards. Pre-fill
gains the RCA draft and the project.

**Amended 2026-11-20 (product owner direction):** "The notes kind of function like a chat box, when you speak and
depending on the request it can generate artifacts like docs, visualisations etc on the canvas." So the Ask box becomes
a **chat card** on the canvas: a thread of questions and the agent's replies (ruling 22). Depending on the request, a
turn also puts **artifacts** on the board: a document (the `answer` card), a trend of the cited sensors, and the
existing spec, 3D, record, sheet, CAD, figure and (non-RCA) assessment cards (rulings 24–33). Ruling 1 stands: the
agent never acts on a board itself. A turn and its artifacts land as one server-made `update_board` of the asking
person, at the board's level, and never above it.

**Architecture:**
- **Model.** `src/boards.mjs` gains the `answer` kind (server-made only, like `assessment`) and pre-fill from an RCA
  draft and a project. It also gains the `chat` kind and the server-made `agent_turn` op (Task 4.6a). It stays pure.
- **Links.** `src/ontology.mjs` gains `unlink`. Every board action keeps `Board -ABOUT->` equal to `aboutIds(board)`,
  so `neighbors` finds boards by their cards and a deleted card leaves no link.
- **Memory.** In `src/kg/tools.mjs`, `documents` and `read` also cover board conclusions, notes and comments, at the
  reader's level.
- **The agent.** A new `src/board-agent.mjs` does the work. It:
  - builds the board's context;
  - enforces the ask cap;
  - runs `siteAgent.ask` as an anonymous reader at the board's level, with no Answer record written. On a board, the
    Site Agent may also propose cards through a `put_on_board` tool (Task 4.6a);
  - scrubs the reply, and turns the proposals (or, with Claude off, the request's keywords) into artifact cards;
  - lands the turn and its artifacts as one `agent_turn` op through the asker's own server-made `update_board`, so it
    is audited, levelled and redacted like any card.
- **Routes.** `src/server.mjs` adds the routes, which are thin.
- **The page.** `web/board.js` renders chat and answer cards, and puts the agent's source line on every card it made.
  A new `web/board-agent.js` holds the chat card's ask form and the conclusion draft.

**Spec:**
- §3 (POPIA notice).
- §5 items 4 and 6.
- §6.2 (typed actions).
- §6.3 (`answer`).
- §6.4 (the agent answers at the board's level).
- §6.5 (RCA draft and project pre-fill).
- §6.6 (the Ask box).
- §6.7 (all of it).
- §6.8 (`/ask`).
- §6.9 (delete leaves nothing; closing with a conclusion).
- §7 item 4.
- §8 (memory and eval).

Phase 5 (raise issue, draft work order) bounds what is left out here.

**Rulings (where the spec is silent, or this plan narrows it):**
1. **Board actions are for people.**
   - `create_board`, `update_board`, `close_board` and `reopen_board` get ceiling `"human"`, as `delete_board` and the
     comment actions already have.
   - The agent's answer still goes through the action service: as the asking person's own server-made `update_board`
     (the assess route's pattern).
   - The dead board branch of the Proposal's `minClearance` in `invoke` is removed.

   *Why:* no agent proposes board edits. A Proposal keeps its full params (note text, titles). It reaches LearnedEval,
   Feedback and ShadowAction, and it is applied without the actor's clearance. So closing the path removes the whole
   class of leak from the phase-2 ledger, rather than patching four stores.
2. **The run reads as nobody, at the board's level.**
   - The board ask, the conclusion draft and the assess route's own reads use the reader `{ id: null, clearance:
     board.minClearance }`.
   - The Root Cause run inside an RCA assessment keeps the person: its Draft is theirs, as from an alert page, and it
     reads no audience-limited type.

   *Why:* every member must be able to read what the run used. An audience-private record naming the asker (an Issue,
   a Draft) is not readable by the other members.
3. **The answer card:**
   - It is `{ kind: "answer", ref: { ids }, opts: { question, text, citations, model, level, by, at, commentId } }`.
   - `ref.ids` are the cited objects that may be cards: visible at the level, not a Board, Decision, Proposal or
     BoardComment, and not audience-limited. There are at most 20, so `checkCard` runs on them on add and on restore,
     and "Boards about this" sees them.
   - Board citations (`BRD-…#…`, `BCM-…`) stay in `opts.citations` only.
   - Only the server makes one (`"an answer card is made by asking the agent"`).

   *Why:* §6.7 says the answer "is stored only as an answer card holding its citations".

   *Amended 2026-11-20:* the reply to an ask now lives in the chat card (ruling 22). The answer card becomes the
   agent's **document** artifact, made only when a turn asks for one (rulings 24 and 27). Its fields are unchanged.
   `agent_turn` adds `opts.agent` (ruling 28).
4. **The reply's text is scrubbed** at the board's level before it is stored. This covers a chat turn's text and every
   artifact's text and labels (ruling 26). The rule is `withholdIds`, the rule the KG tools use, as landed in 4.4
   (bda4253):
   - the id of an object hidden at the level, or of a person, becomes `[withheld]`;
   - so does such an object's `tag`, `positionTag`, `name` or `title`. It matches case-insensitively, as a whole token,
     for terms of 3 or more characters. A term that a visible object also carries is left alone.

   The question is stored scrubbed at the board's level (ruling 22, amended 2026-11-20). *Why:* machine output must meet
   "never reveal", even if the model repeats an id or a name from the question.
5. **No asking on a closed board.** An ask or a draft on a closed board gets `409 "<id> is closed; reopen it to
   edit"`. *Why:* a closed board is read-only, and an answer is a card.
6. **`@agent` in a comment:**
   - A comment whose text contains the word `@agent` (case-insensitive, at the start or after whitespace) is posted as
     usual.
   - Then it asks with the comment's text, minus `@agent`, cut to its first 500 characters. That is one turn in the
     board's newest live chat card, or in a new one (ruling 30). The turn carries `commentId`.
   - A refused ask (the cap) leaves the comment, and the reply carries `askError`.
   - Comment actions stay human-only.

   *Why:* §6.6 offers both doors to one ask, and the agent answers on the canvas, not in a comment.
7. **The cap:**
   - 30 asks per person per real calendar day in South Africa (the wall-clock date in `Africa/Johannesburg`, from
     `createBoardAgent({ today })`, default `saToday()`), held in memory in `src/board-agent.mjs`. Advancing the plant
     clock (`/api/clock/tick`) never resets it (product owner, 2026-11-20; it was the plant day, which a tick could
     roll over in minutes).
   - Each chat turn (from the chat card or from `@agent`) and each conclusion draft counts once, when it starts. The
     artifacts and assessments a turn makes don't count again.
   - A refused one doesn't count: a hidden board, a closed board, a bad question, no such chat, a full chat, or the cap.
   - Visibility, state, the question and the chat are checked before the cap.
   - Over the cap: `429 "You have asked the agent 30 times on boards today; you can ask again tomorrow."`
   - A restart resets the count.

   *Why:* §6.7 calls it a cost guard, not a safety rule. A count at start stops parallel asks overshooting.
8. **Drafting a conclusion** is `POST /api/boards/:id/conclusion-draft`.
   - It returns `{ text, citations, model, asksLeft }` and stores nothing.
   - The person edits it in *Close with conclusion* and confirms with the existing `close_board`.

   *Why:* §6.9 says the agent drafts and the person "edits and confirms it".
9. **The context (preface)** is plain text of at most 12 000 characters, at the board's level. It holds:
   - the title, id, level and state;
   - the origin;
   - each live card on one line: `<cid> <kind>[ <sheet>][: <ids>]`. A note's text is included (≤ 500 characters). An
     answer card shows only its question, and a chat card only its last question;
   - the last 20 live comments, as `<member>: <text>`;
   - History: each archived card or arrow, and each archived comment, marked `archived`;
   - the chat being asked in, as its last 6 turns (ruling 31).
   - People are never named: each author or asker is `Member <n>`, numbered by first appearance in that
     preface, the same person always the same label within it (product owner, 2026-11-20). No person's name or id goes
     to Claude; the screen still shows names.
   - In text (notes, comments, questions, titles) a full name or person id is `[withheld]` (the withholder), and so is
     each person's bare first name and surname, as a whole token in any case (review round 2: "or Werner about it").
     The same scrub covers the question (an `@Full Name` included; the turn stores it scrubbed at the board's level, members' names kept (ruling 22)) and every tool result
     Claude reads on a board ask (`siteAgent.ask({ scrub })`).
   - No conclusion line: a closed board can't be asked or drafted (review round 2 removed the dead line).

   *Why:* §6.7 lists these. Notes are what members wrote, so they are context too.
10. **Claude off (deterministic):**
    - **An ask** is the Site Agent's existing deterministic brief, read at the board's level. Under it come at most two
      lines of memory: `Earlier board "<title>" concluded: <text ≤ 300> [<BRD>#conclusion]`. These are drawn from other
      closed boards about any of this board's `aboutIds`, visible at the level, newest first. The turn's artifacts come
      from the request's words (ruling 27).
    - **A draft** is assembled from the board (Task 4.6).

    *Why:* tests and Claude-off sites must work end to end without the API.
11. **`documents` over boards.** It returns:
    - a closed board's conclusion (`BRD-…#conclusion`);
    - each note, live or archived (`BRD-…#c<n>`);
    - each comment, live or archived (`BCM-…`).

    Rules:
    - each item carries `archived`;
    - `aboutId` matches the board itself, or any of its `aboutIds` (the object, or its position);
    - answer cards are not searched, so the agent never cites itself;
    - `read` returns any of them in full;
    - deleted things are gone, because they are gone from the ontology;
    - `get` on a Board returns only its header (`id`, `title`, `level`, `status`, `origin`, `aboutIds`) and says to
      use `documents`/`read` for passages (review round 2). So a note, conclusion or comment reaches Claude only as a
      passage with its exact cite, which a note delete, raise or delete matches; chat turns and docs never reach it.
      A bare `[BRD-x]` cite can then quote only the header, so a note delete need not remove turns citing bare
      `BRD-x` (a raise or delete of the board still does).

    *Why:* §6.7 "Memory".
12. **ABOUT links equal `aboutIds`:** the origin, plus every live and archived card ref.
    - `create_board`, `update_board` and `delete_board` keep the links in step with `ont.unlink`, and delete removes
      them all.
    - `unlink` emits an `unlink` event. SSE prunes it like `link`. `trackChanges` forgets the link, so the saved state
      never restores it.
    - Atlas write-through ignores link events from a Board. Boards stay out of Atlas, per §6.7.

    *Why:* phase-2 ruling 2 deferred per-card links until there was an unlink.
13. **RCA draft pre-fill** (a Draft with `kind: "rca"`), in order:
    - the draft record;
    - its asset's plant cards;
    - then its cited ids in order: each cause, that cause's evidence, then the rejected ones.

    A cited id is skipped when it is the asset itself, is already on a card, is not visible to the creator, or would
    be refused as a card. At most 4 cited ids are added, as `record` cards. *Why:* §6.5.
14. **Project pre-fill:**
    - the project record;
    - its newest `ProjectSnapshot` (by `at`) that is visible to the creator and no higher than the project's own
      level;
    - one `model3d` card of the project's own `assetIds` the creator sees (at most 20; none means no card).

    *Why:* the "project-status record" of §6.5. A snapshot is levelled at whoever asked, so a manager's snapshot would
    silently raise the board.
15. **When a board changes, the stored answers that cite it follow.**
    - `writeAnswer` (Ask page) and `writeSnapshot` store text that may quote a board.
    - A raise re-levels every Answer and ProjectSnapshot whose citations name the board or one of its comments.
    - `delete_board` removes them.
    - The same holds on boards (review round 1): a chat turn or answer card on any board, live or archived, whose
      citations name the board (`BRD-x`, `BRD-x#…`) or one of its comments (`BCM-…`) is removed whole when the board
      is deleted, and from every board below the new level when it is raised (a board at or above it keeps it). The
      cited id also leaves the source line (`opts.agent.from`) of any card such a turn made. Each touched board takes a
      new version, so open tabs refetch.
    - A removed turn takes the answer (doc) cards in its `made` with it, live or archived, whether or not the doc
      cites anything: Claude may write a doc that restates the turn's quote without its cite (review round 2). The
      turn's other cards (trend, spec, record…) stay unless they cite the target themselves.
    - Cites are stored canonical (`BRD-x#c7` for `[brd-x@C7]`), so these exact matches see them.
    - Deleting a note for good (`delete_card`, live or archived) removes every Answer, ProjectSnapshot, chat turn and
      answer card whose citations include `<boardId>#<cardId>`, on any board, its own included.
    - Deleting a comment does the same for citations of that comment.

    *Why:* §6.9 "won't be in the agent's memory", and §6.4. A doc or turn can't be re-levelled on its own: it sits
    on a board with one level, so it goes.
16. **A refused `create_board` is levelled in the audit** at its origin's `neededLevel`. *Why:* the audit reader
    already hides entries by `level`. Phase 2 levelled refusals by `boardId` only.
17. **Eval questions may carry a `setup`:** actions run as named persons before the question is asked.
    - `bind` names a result: the decision's card id, else its first object.
    - `$NAME` is replaced in params and evidence.
    - `update_board` takes the board's current version when none is given.
    - The grader resolves board cites.

    *Why:* the seed has no boards, and board ids come from the shared counter.
18. **The paid eval run needs the product owner's yes.** `node scripts/kg/eval-claude.mjs` costs API money. It is never
    part of `node --test`, and Task 4.11 asks before running it.
19. **Two phase-3 minors are folded in:**
    - History, and the "Closed by" line, name people (from `/api/people`, as the comments panel does).
    - A raise through raw `POST /api/actions/update_board` tells the room, as `/ops` does.

    *Why:* both are on the board page or route this phase rewrites. The other phase-3 minors stay in the ledger.
20. **`createServer(sys, { siteAgentClient })`** injects a Claude-shaped client into the Site Agent, for tests only.
    *Why:* a test can then drive the tool loop and prove the leak rules without the API.
21. **The Ask box's notice:**
    - With Claude on: "Asking sends this board's text to Claude, outside South Africa (POPIA s72)."
    - With it off: "Claude is off here: answers come from the works' own records, and nothing leaves the site."
    - `GET /api/boards/:id/ask` says which, with `llm`.

    *Why:* §3 asks for one line by the Ask box, and it must be true.

**Rulings added 2026-11-20 (product owner direction: the agent chat and its artifacts):**

22. **The thread lives in a `chat` card.**
    - The card is `{ kind: "chat", ref: { ids: [] }, opts: { turns: [...] } }`, with `SIZE.chat = [380, 420]`.
    - Each turn is `{ question, text, citations, model, level, by, at, commentId, made }`:
      - `question` ≤ 500 characters, stored scrubbed at the board's level: a hidden object's id, tag, position tag,
        name or title is `[withheld]`; the name or id of a person who can see the board stays (the copy Claude reads
        still says "Member <n>"). The same holds for an answer card's question and an `@agent` comment's turn; the
        comment itself keeps its words as typed. *Amended 2026-11-20, product-owner decision* (was: stored as typed);
      - `text` ≤ 4000, scrubbed;
      - `citations` follow the answer card's rules;
      - `made` holds the card ids this turn added, at most 4.
    - A chat card has no refs. It is levelled with its board like every card, so a raise lifts it, and it goes with
      the board on delete.
    - A client may add an empty chat card, as it adds a note, but its `opts` are always `{ turns: [] }`. Turns are
      written only by `agent_turn` (ruling 23).

    *Why:* the product owner asked for "notes [that] function like a chat box". A card on the canvas is that note.
    Keeping the turns inside the card means no new record type, and no new levelling or delete path.
23. **One turn is one `agent_turn` op, and only the server makes it.**
    - The op is `{ op: "agent_turn", chatId: <cid> | null, turn: { question, text, citations, model, commentId },
      cards: [card…] }`, applied inside one `update_board`.
    - It appends the turn to the chat, or first adds a new chat card when `chatId` is `null`. It sets the turn's
      `level`, `by` and `at` from the board, the actor and the clock, and it adds the artifact cards.
    - One turn gives one Decision (`op: "agent_turn"`, no text, by `boardRedact`) and one version.
    - A client's `agent_turn` is refused with `"an agent turn is made by asking the agent"`.
    - Just before the op (and before a draft is returned), every bracketed `BRD-…`/`BCM-…` cite in the raw reply and
      the proposal texts is checked at the board's level. If one is gone or now hidden (a board, a note `#c<n>`, a
      conclusion, a comment), the turn is refused with `409 "the board changed while I was answering; ask again"` and
      the ask is given back to the cap. A card number past the board's `cardSeq` never existed and is no change.
      (review round 2)

    *Why:* the turn is one audited edit by the asking person (ruling 1). It can never land half, without its reply or
    without its cards.
24. **The artifacts a turn may make** (at most 4 per turn) are:
    - `doc`, made as an `answer` card holding the turn's question;
    - `trend` (1–4 sensors, window `4h`, `24h` or `7d`);
    - `spec` or `figure` (one asset);
    - `model3d` (plant ids);
    - `record` (one id);
    - `sheet` or `cad` (a sheet number);
    - `assessment` (ruling 33).

    `note` and `chat` are never artifacts. **No `chart` kind.** A trend card already draws several sensors, one row
    each, with its window and source. *Why:* a new overlay chart would be new chart code, its own ref rules and
    provenance, for little more than the trend card shows. Zero new deps.
25. **Each artifact is checked exactly as a client's `add_card` at the board's level.**
    - The same `cardFrom`, `fits` and `checkCard` apply, as the actor `{ ...asker, clearance: board.minClearance }`.
    - A card that would be refused is dropped silently: hidden, private to named people, the wrong type, no such
      sheet, or the 200/400 card cap.
    - So is a copy of a live card (same kind and the same `ref`; `answer` and `assessment` are never copies).
    - Dropped cards take no card id, and the chat reply never says what was dropped.
    - Each kept card is placed by `freeSpot`, starting just right of the chat card, against every live card. The
      helper is mirrored in `src/boards.mjs`, because `src/` isn't served to the browser (as `bandState`).

    *Why:* the agent can never put on a board what a member couldn't, and a refusal reason would name what is
    hidden.
26. **Withholding covers every artifact.** These pass `withholdIds` at the board's level (ruling 4):
    - the turn's text, and its citation labels;
    - a doc's text, and its citation labels;
    - every string leaf of an assessment result.

    Card refs are never scrubbed: a ref the level can't see drops the card (ruling 25). *Why:* "never reveal" holds
    for everything the agent writes, not just the first answer.
27. **Claude off, the request's words choose the artifacts** (`proposalsFor(question, text, view)`):
    - `/\b(trends?|charts?|graphs?|plots?|visuali[sz]e)\b/i` gives one `trend` of the reply's cited sensors that the
      request names: a word of the request equals a word of the sensor's name, tag or key, or (4+ letters) starts one.
      A word is a hyphenated tag (`VT-602`) and each of its parts; request words under 3 letters and the stop words
      `the last over hour hours day days week chart plot trend show` name nothing (review round 2).
      At most 4; none means no card, so "chart the turbidity" on a pump board charts nothing rather than vibration
      (review round 1). The window is `7d` for `week`, `7d`, `7 days` or `seven days`. It is `4h` for `4h`,
      `4 hours`, `four hours` or `hour`. Otherwise it is `24h`.
    - `/\b(docs?|documents?|reports?|write[- ]?up|summary|summari[sz]e)\b/i` gives a `doc` of the reply.
    - The trend comes first. Other words give no artifact.

    *Why:* Claude-off sites and tests must get artifacts too. A keyword rule is deterministic and testable.
28. **Provenance.** Every card `agent_turn` adds carries `opts.agent = { model, from, chatId, by, at }`:
    - `model` is the turn's model, or `null`;
    - `from` is the turn's citation ids, at most 8.

    A client can't forge it: `optsFor` drops it, and only `agent_turn` sets it. The page shows `agentSource(agent)`
    above the card's own source line:
    - `Site Agent · Claude <model> · from <ids, comma-separated>`;
    - `Site Agent · deterministic brief (Claude off) · from …`;
    - `· from the board` when there are no citations.

    *Why:* §6.10, "provenance is on every card"; a reader must tell the agent's cards from people's.
29. **Removal and undo.**
    - The chat card and every artifact are archived (the default) or deleted like any card.
    - Deleting the chat card removes every turn's question and reply. No text is left anywhere: the Decisions hold
      none, and the saved state drops it. The cards it made are their own cards and stay until someone removes them.
    - Deleting an `@agent` comment removes its turn and the answer card that turn made (`opts.commentId`), live or
      archived: the doc's text may restate the comment (review round 1).
    - An agent turn is not on anyone's undo stack (like an assessment), because the client never sends it. A
      person's later archive of an agent card is their own edit, and can be undone.

    *Why:* §6.9 covers every card the same way. An undo of an agent turn would need an inverse for several cards at
    once.
30. **Which chat a turn goes to:**
    - `chatId` given: that live chat card. If it isn't one, the reply is `400 "no chat <cid> on this board"`.
    - `chatId` not given (always so for `@agent`): the newest live chat card (highest card number), or a new one.
    - A chat holds 40 turns. The 41st gets `400 "this chat holds 40 turns; archive it and start a new one"`.
    - An archived chat can be restored, and is then asked in again.

    *Why:* one thread per board is the usual case, and a person who wants a fresh thread archives the old one. No
    extra control is needed.
31. **The thread in the context.** `boardPreface(ont, board, chatId)` ends with `This chat so far (oldest first):`,
    then the last 6 turns of that chat. Each turn is two lines: `<member> asked: <question>` (ruling 9's `Member <n>`) and `You answered: <text ≤
    600>`. *Why:* a follow-up ("and over the week?") needs the earlier turns, and the 12 000 cut still holds.
32. **Claude proposes artifacts through a `put_on_board` tool**, offered only by `ask({ …, propose: true })`.
    - Its input is `{ cards: [{ kind, ids?, window?, sheet?, text?, assess? }] }`.
    - The proposals of all its calls are kept, up to 4 per turn, as `r.proposals`.
    - Its result says only `Noted <n> card(s); the board checks each at its level and places them after your
      reply.`
    - One system-prompt line explains it (Task 4.6a).

    *Why:* the proposals arrive structured, like `show_on_map`. The tool tells the model nothing about whether an id
    exists or is visible.
33. **Assessment artifacts:**
    - A turn may run at most one assessment: `failure_risk`, `anomaly`, `band_check`, `breakthrough_risk` or
      `consequence`. It is never `rca`.
    - It runs through `assess()` from `src/assess.mjs`, as the reader `{ id: null, clearance: board.minClearance }`.
    - It runs only when its card would fit (ruling 25). A failed run is dropped.
    - The card is `{ kind: "assessment", ref: { ids: [subject] }, opts: { result: { …, by: asker, at } } }`.

    *Why:* the assess path already reads at the board's level. RCA writes a Draft as a person, which an agent turn
    must not.
34. **The page: the chat card is the Ask box.**
    - The ask form, the asks-left count and the POPIA notice (ruling 21) sit at the foot of each chat card, under its
      thread. There is no separate Ask box in the comments aside.
    - The top bar gains *+ Chat* beside *+ Note*. It adds an empty chat card at the centre, as *+ Note* does, and
      focuses its form.

    *Why:* it is the product owner's "note that works like a chat box", and it keeps the UI lean (no new panel).
35. **The eval does not cover artifacts.** B1 and B2 (Task 4.8) grade answers. Artifacts are proven by Tasks 4.6a and
    4.6 with a fake model, and once by hand with a live key in Task 4.11 (with the product owner's yes). *Why:* the
    eval harness grades answer text and citations. Placing cards would need a board agent inside it, and no grader
    exists for that.

## Global Constraints (phase 4)

- Zero new dependencies; tests run with `node --test`; vanilla ES modules, no build step; the 7-item menu is unchanged.
- **No test calls the API.** Every new or touched test file deletes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`,
  `WWOS_LLM` and `WWOS_LLM_PROVIDER` at its top. A Claude path is tested only with an injected fake client
  (`{ beta: { messages: { create } } }`, as `test/site-agent.test.mjs` does).
- **The agent answers only when asked, at the board's level, never above it.** Nothing above the board's level, and
  nothing audience-private to someone, reaches anyone by any path:
  - the answer, its citations, its card, a drafted conclusion;
  - a chat turn, and every artifact card a turn makes (its ref, text, labels and result);
  - `documents`, `read` and `neighbors` over boards;
  - stored Answers and snapshots;
  - SSE, audit, decisions, saved state.
- **Search at the reader's level.** Boards, comments, notes and conclusions are searchable only at the reader's level;
  archived ones are included, deleted ones are not.
- **Removal:** every removal offers Archive (default) and Delete for good.
  - Delete asks: "Delete for good? This can't be undone, and it won't be in the agent's memory."
  - Delete leaves only who, when and which id. That covers chat cards (every turn's question and reply), answer cards
    and every other agent-made card, their links, and stored Answers and snapshots quoting the board.
- The ask cap (30 per person per South African calendar day) is enforced on the server.
- **Refusal wording is pinned** (the server maps on it):
  - `"an answer card is made by asking the agent"`;
  - `"an agent turn is made by asking the agent"`;
  - `"no chat <cid> on this board"` → 400;
  - `"this chat holds 40 turns; archive it and start a new one"` → 400;
  - `"a question is 1 to 500 characters"` → 400;
  - the cap sentence of ruling 7 → 429;
  - `"This board was deleted, or you can no longer see it."` → 404;
  - `"<id> is closed; reopen it to edit"` → 409;
  - `"<action> is human-only"`.
- **Look and access:**
  - the white P&ID board look;
  - on white, text is at least 4.5:1 and lines at least 3:1;
  - a mark is never colour alone;
  - every control is reachable and usable by keyboard;
  - API and model text reach the DOM only through `esc()` or `textContent`.

## Review Focus (phase 4)

1. **A senior asker on a lower board.** P-008 (supervisor) asks on a technician HLP-B board. A fake model calls `get
   CHL-A`, searches for an Issue private to P-008, and cites `[AST-50676]` and that Issue. Expected:
   - neither reaches a tool result, the chat turn, its citations, or any artifact card (ref, text, labels);
   - the model's `put_on_board` asks for a record of CHL-A and of the Issue: both are dropped silently;
   - the stored texts say `[withheld]` in their place.

   Test: Task 4.6.
2. **An audience-private record naming the asker** is invisible to the run. That is the reason for ruling 2's `id:
   null`. Test: Task 4.6, with the same fake model.
3. **Delete after asks.**
   - After asks, an `@agent` comment, a stored Ask-page Answer citing the board, and a conclusion, `delete_board` leaves
     none of the question, answer or conclusion text in `snapshotOf(sys)`.
   - No ABOUT link remains, and `documents` finds nothing.

   Tests: Tasks 4.2, 4.3, 4.4 and 4.7.
4. **The cap at its edges:**
   - the 31st ask gets 429;
   - an `@agent` comment counts;
   - refused asks do not count;
   - another person, or the next calendar day, starts fresh; a plant-clock tick does not.

   Tests: Tasks 4.6 and 4.7.
5. **A raise after the fact.** After a board is raised to supervisor, a technician's `documents`, `read` and
   `neighbors` (from a card's asset) no longer find it or its comments. A stored Answer citing it is hidden from them.
   Tests: Tasks 4.3 and 4.4.
6. **A forged turn.** A client can't send `agent_turn`, add a chat card with turns, or set `opts.agent` on any card.
   Deleting a chat card leaves none of its questions or replies in `snapshotOf(sys)`. Tests: Tasks 4.6a and 4.6.

**Parallel waves** (tasks on different files run together):

| Wave | Tasks | Waits for |
|---|---|---|
| 1 | 4.1, 4.2 and 4.5, in parallel | — |
| 2 | 4.3, 4.4 and 4.6a, in parallel | 4.3 and 4.4: 4.2. 4.6a: 4.1 and 4.5 |
| 3 | 4.6 and 4.8, in parallel | 4.6: 4.4 and 4.6a. 4.8: 4.4 |
| 4 | 4.7 | 4.3 and 4.6 |
| 5 | 4.9, then 4.10 | 4.7 |
| 6 | 4.11 | all |

- 4.2 and 4.3 both edit `src/actions.mjs`, so 4.3 waits.
- 4.4 and 4.8 both edit `src/kg/grade.mjs`, so 4.8 waits.
- 4.6a edits only `src/boards.mjs`, `src/site-agent.mjs` and their tests. No other wave-2 task touches them, so it
  can join 4.3 and 4.4 now.
- 4.9 and 4.10 both edit `web/board.js`, so they run one at a time.

**Browser checks:** run `node src/server.mjs 8841` and use Chrome (Browser 1 reaches localhost). Sign in as P-001, P-008
and P-028. Run them Claude off unless the product owner has said yes to a live key for the session.

---

### Task 4.1: Board model — the answer card; pre-fill from an RCA draft and a project

**Files:**
- Modify: `src/boards.mjs`:
  - `KINDS` gains `answer`, with `SIZE.answer = [380, 300]`;
  - `LATER` and its check go;
  - `add_card` refuses a client-made answer, beside the assessment rule;
  - `optsFor("answer", o)`;
  - `prefill` gains the RCA draft and the project branches (rulings 13 and 14).
- Test: `test/boards.test.mjs`. Change the "answer cards are not available yet" assertion to the new wording.

**Interfaces:**
- Produces: `optsFor("answer", o)`. It keeps only:
  - `question`: a string, ≤ 500;
  - `text`: a string, ≤ 8000;
  - `citations`: ≤ 40 items of `{ id: string ≤ 80, label: string ≤ 120 }`, other keys dropped;
  - `model`: a string or `null`;
  - `level`: one of `CLEARANCES`;
  - `by` and `at`: strings;
  - `commentId`: `/^BCM-\d+$/`, else `null`.

  A missing or ill-typed field is `null` (citations `[]`).
- Produces: `prefill(view, ont, tel, draftId)` for a Draft with `kind: "rca"`, and `prefill(view, ont, tel, projectId)`,
  as in rulings 13 and 14. The title is the existing `labelOf(origin)`.

**Tests first:**
```js
test("an answer card is server-made, and keeps only the answer's fields", () => {
  assert.throws(() => op(B(), { op: "add_card", card: { kind: "answer", ref: { ids: [] } } }), { message: "an answer card is made by asking the agent" });
  const card = { kind: "answer", ref: { ids: ["SEN-HLP-B-vib_de"] }, opts: { question: "Why?", text: "DE bearing [SEN-HLP-B-vib_de]", citations: [{ id: "SEN-HLP-B-vib_de", label: "DE vibration", x: 1 }], model: null, level: "technician", by: "P-028", at, commentId: "nope", html: "<b>" } };
  const made = (c, actor = tech) => applyOp(ont, B(), { op: "add_card", card: c }, { actor, at, version: 3, serverMade: true });
  const b = made(card);
  assert.deepEqual([b.cards[0].w, b.cards[0].h], [380, 300]);
  assert.deepEqual(b.cards[0].opts, { question: "Why?", text: "DE bearing [SEN-HLP-B-vib_de]", citations: [{ id: "SEN-HLP-B-vib_de", label: "DE vibration" }], model: null, level: "technician", by: "P-028", at, commentId: null });
  assert.throws(() => made({ ...card, ref: { ids: ["AST-50676"] } }, sup), { message: "CHL-A needs supervisor; this board is technician" });
  const archived = op(b, { op: "archive_card", id: "c1" });
  assert.equal(op(archived, { op: "restore_card", id: "c1" }).cards[0].kind, "answer");   // restore is an ordinary op
});
test("an RCA draft opens with itself, its asset's cards, then up to four of its cited items", () => {
  const run = sys.runtime.run("Root Cause", { actingUser: { kind: "person", ...tech }, scope: { targetId: "POS-F07" }, chain: false });
  const d = ont.get(ont.get(run.outputs.find((o) => o.action === "draft_document").ref).objects[0]);
  const p = prefill(ont.view(tech), ont, sys.tel, d.id), ids = (k) => p.cards.filter((c) => c.kind === k).flatMap((c) => c.ref.ids);
  assert.deepEqual([p.cards[0].kind, p.cards[0].ref.ids], ["record", [d.id]]);
  assert.ok(ids("model3d").includes("POS-F07") && ids("trend").includes("SEN-F07-headloss"));
  const cited = ids("record").slice(1).filter((id) => ont.get(id).type !== "WorkOrder");
  assert.ok(cited.includes("SEN-RAW-turb") && cited.includes("AST-88656"), cited);   // a cause's evidence; DP-2, rejected
  assert.ok(cited.length <= 4 && !cited.includes("AST-FLT-F07") && !cited.includes("SEN-F07-headloss"), cited);
});
test("a project opens with itself, its latest snapshot at its own level, and its assets as one 3D card", () => {
  ont.upsert({ id: "PSN-T-1", type: "ProjectSnapshot", projectId: "PRJ-CL4", minClearance: "technician", at: "2026-10-13T06:00:00.000Z", brief: "t" });
  ont.upsert({ id: "PSN-T-2", type: "ProjectSnapshot", projectId: "PRJ-CL4", minClearance: "manager", at: "2026-10-14T06:00:00.000Z", brief: "m" });
  const p = prefill(ont.view({ id: "P-001", clearance: "manager" }), ont, sys.tel, "PRJ-CL4");
  assert.equal(p.title, "Clarifier 4 scraper drive refurbishment");
  assert.deepEqual(p.cards.map((c) => [c.kind, c.ref.ids]), [["record", ["PRJ-CL4"]], ["record", ["PSN-T-1"]], ["model3d", ["AST-76091"]]]);
  assert.deepEqual(prefill(ont.view(tech), ont, sys.tel, "PRJ-PS2").cards.map((c) => c.kind), ["record"]);   // PS-2 lists no assets
  ont.remove("PSN-T-1"); ont.remove("PSN-T-2");
});
```

**Implement:**
- For an RCA draft, the cited ids come from `d.data.causes[].id`, `d.data.causes[].evidence[].id` and
  `d.data.rejected[].id`, in that order.
- Skip an id when `checkCard(ont, { minClearance: neededLevel(ont, d.id) }, recordCard)` would refuse it.
- The layout grid is unchanged.

**Run:** `node --test test/boards.test.mjs`.

**Browser check:** none (model only; Task 4.10 checks *Open on canvas* from an RCA and a project).

**Commit:** `Boards 4.1: answer cards in the model; pre-fill from an RCA draft and a project`

### Task 4.2: Ontology `unlink`; a board is ABOUT every card ref

**Files:**
- Modify: `src/ontology.mjs`: `unlink(from, rel, to) → boolean`, which emits `{ kind: "unlink", id: from, rel, to, at }`.
- Modify: `src/state.mjs`: `trackChanges` deletes the link's key on `unlink`.
- Modify: `src/actions.mjs`:
  - a `syncAbout(ont, boardId)` helper;
  - `create_board` drops its `[["ABOUT", p.originId]]` and calls `syncAbout` after `create`;
  - `update_board` calls it after its upsert;
  - `delete_board` calls it before the tombstone, with an empty set, so every link goes.
- Modify: `src/server.mjs`: in `broadcast`, the far-end check applies to `ontology.unlink` as to `ontology.link`.
- Modify: `src/timebase/atlas-sync.mjs`: `atlasWriteThrough` ignores `link` and `unlink` events whose `from` is a Board.
- Test: `test/board-links.test.mjs` (new, with its own `createSystem({ seed: 7 })`)

**Interfaces:**
- Produces: `ont.unlink(from, rel, to) → boolean`. It is true when a link was removed, and it removes at most one. Only
  a `true` emits.
- Produces: after every board action, `ont.links(boardId, { rel: "ABOUT", dir: "out" })` targets equal
  `aboutIds(board)` (those that exist).

**Tests first:**
```js
test("unlink removes one link, once, and says so; a saved state forgets it", () => {
  const o = createOntology({ objects: [{ id: "A", type: "T" }, { id: "B", type: "T" }] }), seen = [], changes = trackChanges(o);
  o.on((e) => seen.push(e.kind));
  o.link("A", "ABOUT", "B");
  assert.deepEqual([o.unlink("A", "ABOUT", "B"), o.unlink("A", "ABOUT", "B")], [true, false]);
  assert.deepEqual([o.links("A").length, o.links("B").length, seen], [0, 0, ["link", "unlink"]]);
  assert.deepEqual(changes().links, []);
});
test("a board is ABOUT its origin and every card ref, live or archived; delete_card and delete_board unlink", () => {
  const b = board("P-028", "AST-85704"), about = () => ont.links(b.id, { rel: "ABOUT", dir: "out" }).map((l) => l.to).sort();
  assert.deepEqual(about(), ["AST-85704", "POS-HLP-B", "SEN-HLP-B-current", "SEN-HLP-B-temp_de", "SEN-HLP-B-vib_de", "WO-26043"]);
  upd(b, { op: "archive_card", id: "c6" }); assert.ok(about().includes("WO-26043"));
  upd(b, { op: "delete_card", id: "c6" }); assert.ok(!about().includes("WO-26043"));
  upd(b, { op: "add_card", card: { kind: "record", ref: { ids: ["AST-94421"] } } });
  assert.deepEqual(ont.links("AST-94421", { rel: "ABOUT", dir: "in" }).map((l) => l.from), [b.id]);
  act("delete_board", { boardId: b.id }, "P-028");
  ont.upsert({ id: b.id, type: "Board", minClearance: "technician" });   // the old id again: no old link may be left in the index
  assert.deepEqual(about(), []);
  ont.remove(b.id);
});
test("Atlas write-through ignores a board's ABOUT links", async () => {
  const s = createSystem({ seed: 7 });
  let n = 0;
  atlasWriteThrough(s.ont, { sync: async () => { n++; return {}; } }, { delayMs: 1 });
  s.actions.invoke({ action: "create_board", params: { originId: "AST-85704" }, actor: { kind: "person", id: "P-028", clearance: "technician" } });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(n, 0);
});
```
(`board` and `act` are as in `test/comments.test.mjs`. `upd(b, op, who = "P-028")` invokes `update_board` with the
board's current version and returns the action's result.)

**Run:** `node --test test/board-links.test.mjs test/boards.test.mjs test/boards-api.test.mjs test/comments.test.mjs test/state.test.mjs test/ontology.test.mjs`.

**Browser check:** none.

**Commit:** `Boards 4.2: ontology unlink; a board is ABOUT every card ref, kept in step and removed on delete`

### Task 4.3: Board actions are for people; stored answers follow the board

**Files:**
- Modify: `src/actions.mjs`:
  - ceiling `"human"` on `create_board`, `update_board`, `close_board` and `reopen_board`;
  - remove `a.redact && params.boardId ? …` from the Proposal in `invoke` (it is now always `null`);
  - the raise loop in `update_board` also re-levels `Answer` and `ProjectSnapshot` whose `citations` name the board or
    one of its comments (ruling 15);
  - `delete_board` removes them;
  - `refuse` levels a refused `create_board` at `neededLevel(ont, params.originId)` when the origin exists (ruling 16).
- Test: `test/board-trail.test.mjs` (new, with its own `createSystem({ seed: 7 })`)

**Interfaces:**
- Produces: `citesBoard(o, ids) → boolean`. It is true when any `o.citations[].id`, cut at `@` or `#`, is in `ids`
  (the board id plus its comment ids). It is used by both the raise and the delete.

**Tests first:**
```js
test("board actions are for people: an agent's create, edit, close or reopen is refused and leaves no proposal or shadow", () => {
  const b = board("P-028", "AST-85704"), ag = { kind: "agent", id: "Asset Watch", clearance: "technician", onBehalfOf: "P-028" };
  const n0 = [ont.list("Proposal").length, ont.list("ShadowAction").length];
  for (const [action, params] of [["create_board", { originId: "AST-85704", title: "ZEBRA-AG" }],
    ["update_board", { boardId: b.id, version: 1, op: { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-AG" } } } }],
    ["close_board", { boardId: b.id, conclusion: "ZEBRA-AG" }], ["reopen_board", { boardId: b.id }]])
    assert.match(sys.actions.invoke({ action, params, actor: ag, autonomy: "propose" }).reason, /is human-only/, action);
  assert.deepEqual([ont.list("Proposal").length, ont.list("ShadowAction").length], n0);
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes("ZEBRA-AG"));
});
test("a raise re-levels stored answers that cite the board; delete removes them", () => {
  const b = board("P-028", "AST-85704");
  act("close_board", { boardId: b.id, conclusion: "ZEBRA-MEM replace the DE bearing" }, "P-028");
  const a = writeAnswer(ont, tech, { answer: "Decided: ZEBRA-MEM", citations: [{ id: `${b.id}#conclusion` }], model: null }, at);
  const s = ont.upsert({ id: "PSN-T-9", type: "ProjectSnapshot", projectId: "PRJ-CL4", minClearance: "technician", brief: "ZEBRA-MEM", citations: [{ id: `${b.id}#conclusion` }], at });
  act("reopen_board", { boardId: b.id }, "P-028");
  act("update_board", { boardId: b.id, version: ont.get(b.id).version, op: { op: "set_level", level: "supervisor" } }, "P-008");
  assert.deepEqual([ont.view(tech).get(a.id), ont.view(tech).get(s.id)], [null, null]);
  act("delete_board", { boardId: b.id }, "P-008");
  assert.deepEqual([ont.get(a.id), ont.get(s.id)], [undefined, undefined]);
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes("ZEBRA-MEM"));
});
test("a refused create_board is levelled in the audit at its origin's level", () => {
  ont.upsert({ id: "DRF-T-ENG", type: "Draft", kind: "note", title: "x", minClearance: "engineer" });
  act("create_board", { originId: "DRF-T-ENG" }, "P-008");
  const e = sys.audit.all().at(-1);
  assert.deepEqual([e.action, e.outcome, e.reason, e.level], ["create_board", "refused", "refused", "engineer"]);
});
```
(`writeAnswer` is from `src/answer-evidence.mjs`; `tech = { id: "P-028", clearance: "technician" }`.)

**Run:** `node --test test/board-trail.test.mjs test/boards.test.mjs test/comments.test.mjs test/actions.test.mjs test/boards-api.test.mjs`.

**Browser check:** none.

**Commit:** `Boards 4.3: board actions are for people; stored answers follow a board's level and go with it`

### Task 4.4: Board memory in the KG tools — `documents`, `read`, `neighbors`; board cites resolve

**Files:**
- Modify: `src/kg/tools.mjs`:
  - `documents` appends board passages (ruling 11), and its description names them;
  - `read` returns a board passage in full;
  - export `withholdIds(ont, view, text)`, the existing `redact` made public. `scrub` uses it.
- Modify: `src/kg/grade.mjs`: `resolves` accepts `<BRD>#conclusion` on a closed board and `<BRD>#c<n>` for a note card
  (live or archived).
- Test: `test/board-memory.test.mjs` (new; its own system and `createKgTools({ backend: createMemoryBackend(sys), … })`)

**Interfaces:**
- Produces, from `documents`, these items:
  - `{ id: <boardId>, type: "BoardConclusion", boardId, heading: <title>, snippet, archived: false, at, cite: "<boardId>#conclusion" }`;
  - `{ id: <boardId>, type: "BoardNote", boardId, heading, snippet, archived, cite: "<boardId>#<cardId>" }`;
  - `{ id: <commentId>, type: "BoardComment", boardId, heading, snippet, archived, at, cite: <commentId> }`.

  Snippets are 240 characters. Items come after chunks and steps, conclusions first, newest first. They pass the same
  `kept` and `scrub`.
- Produces, from `read({ chunkId })` with a board cite: `{ found: true, id, boardId, heading, text, archived, cite }`.
- Produces: `withholdIds(ont, view, text) → string`. Each `[A-Z]…-…` id naming an object the view can't see, or a person,
  becomes `[withheld]`.
- The `documents` description gains: "Boards are searched too: a closed board's conclusion (<boardId>#conclusion), its
  notes (<boardId>#<cardId>) and comments (<commentId>), each marked archived when it is history, not current." The
  `read` description gains the same three cite forms.

**Tests first** (`board`, `act`, `upd` as in Task 4.2; `as(id)` builds `{ id, clearance }`; `tool(name)` finds a tool):
```js
const docs = (who, input) => tool("documents").run(input, as(who)), cites = (r) => r.items.map((i) => i.cite);
test("documents finds a board's conclusion, notes and comments at the reader's level; archived is marked; deleted is gone", async () => {
  const b = board("P-028", "AST-85704");
  const note = upd(b, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-NOTE DE bearing" } } }).decision.params.id;
  upd(b, { op: "archive_card", id: note });
  const c1 = act("comment_on_board", { boardId: b.id, text: "ZEBRA-CMT check grease" }, "P-028").decision.objects[0];
  act("archive_comment", { boardId: b.id, commentId: c1 }, "P-028");
  act("close_board", { boardId: b.id, conclusion: "ZEBRA-END replace the DE bearing" }, "P-028");
  const r = await docs("P-029", { q: "ZEBRA" });
  assert.deepEqual(cites(r).filter((c) => c.startsWith(b.id) || c === c1).sort(), [`${b.id}#${note}`, `${b.id}#conclusion`, c1].sort());
  assert.deepEqual(r.items.filter((i) => i.boardId === b.id).map((i) => i.archived).sort(), [false, true, true]);
  for (const aboutId of ["AST-85704", "POS-HLP-B", b.id]) assert.ok(cites(await docs("P-029", { aboutId, q: "ZEBRA-END" })).includes(`${b.id}#conclusion`), aboutId);
  const s = board("P-008", "AST-50676");
  act("close_board", { boardId: s.id, conclusion: "ZEBRA-SUP" }, "P-008");
  assert.deepEqual([cites(await docs("P-028", { q: "ZEBRA-SUP" })), cites(await docs("P-008", { q: "ZEBRA-SUP" }))], [[], [`${s.id}#conclusion`]]);
  act("delete_board", { boardId: b.id }, "P-028");
  assert.ok(!JSON.stringify(await docs("P-029", { q: "ZEBRA" })).includes(b.id));
});
test("read gives a board passage in full; neighbors finds a board by its cards until it is raised", async () => {
  const b = board("P-028", "AST-85704");
  act("close_board", { boardId: b.id, conclusion: "ZEBRA-READ " + "x".repeat(300) }, "P-028");
  const r = await tool("read").run({ chunkId: `${b.id}#conclusion` }, as("P-029"));
  assert.deepEqual([r.found, r.text.length, r.cite], [true, 311, `${b.id}#conclusion`]);
  const n = await tool("neighbors").run({ id: "WO-26043" }, as("P-029"));
  assert.ok(n.items.some((i) => i.id === b.id && i.rel === "ABOUT" && i.dir === "in" && i.type === "Board"));
  act("reopen_board", { boardId: b.id }, "P-028");
  upd(b, { op: "set_level", level: "supervisor" }, "P-008");
  assert.ok(!(await tool("neighbors").run({ id: "WO-26043" }, as("P-029"))).items.some((i) => i.id === b.id));
  assert.deepEqual(await tool("read").run({ chunkId: `${b.id}#conclusion` }, as("P-029")), { found: false });
});
test("withholdIds hides ids above the view; the grader resolves board cites", () => {
  assert.equal(withholdIds(ont, ont.view(as("P-028")), "see AST-50676 and AST-85704, ask P-008"), "see [withheld] and AST-85704, ask [withheld]");
  const b = board("P-028", "AST-85704"); act("close_board", { boardId: b.id, conclusion: "done" }, "P-028");
  const ctx = citeContext(ont, {});
  assert.deepEqual([ctx.exists(`${b.id}#conclusion`), ctx.exists(`${b.id}#c99`), ctx.visible(`${b.id}#conclusion`, "P-028")], [true, false, true]);
});
```

**Run:** `node --test test/board-memory.test.mjs test/kg-tools.test.mjs test/kg-eval.test.mjs test/mcp-server.test.mjs`.

**Browser check:** none.

**Commit:** `Boards 4.4: documents and read cover board conclusions, notes and comments; neighbors finds boards by their cards`

### Task 4.5: Site Agent — a board preface, nothing recorded, the memory line

**Files:**
- Modify: `src/site-agent.mjs`:
  - `ask({ question, viewer, preface = null, record = true })`;
  - `claudeBrief` sends `` `${preface}\n\nQuestion: ${question}` `` when there is a preface;
  - with `record: false`, no `writeSnapshot`, no `writeAnswer` and no `answerEvidence`;
  - export `citationsIn`;
  - the memory line in `system()`.
- Test: `test/site-agent.test.mjs`

**Interfaces:**
- Produces: `ask(...)` returns `{ answer, citations, focus, model, project? }`. When recording, it also returns
  `answerId`, `sources` and `changed`, as today.
- Produces: `citationsIn(view, text) → [{ id, label }]`, unchanged, now exported.
- The memory line (exact), appended to the system prompt: `Boards are where people worked a problem together:
  documents also finds a board's conclusion [<boardId>#conclusion], its notes [<boardId>#<cardId>] and its comments
  [<commentId>]; a conclusion is what the people on that board decided, and anything marked archived is history (tried
  or dropped), not the current state.`

**Tests first:**
```js
test("site agent on a board: the preface goes before the question, nothing is recorded, and the prompt knows boards", async () => {
  const calls = [], client = { beta: { messages: { create: async (req) => { calls.push(req); return { stop_reason: "end_turn", content: [{ type: "text", text: "Check intake [SEN-RAW-turb]." }] }; } } } };
  const n0 = [sys.ont.list("Answer").length, sys.ont.list("ProjectSnapshot").length];
  const r = await createSiteAgent({ ont: sys.ont, tel: sys.tel, tools: [], client }).ask({ question: "What next?", viewer: { id: null, clearance: "technician" }, preface: "Board ZEBRA-PREFACE", record: false });
  assert.equal(calls[0].messages[0].content, "Board ZEBRA-PREFACE\n\nQuestion: What next?");
  assert.match(calls[0].system, /a conclusion is what the people on that board decided/);
  assert.deepEqual([r.citations.map((c) => c.id), r.answerId, r.sources], [["SEN-RAW-turb"], undefined, undefined]);
  const off = await createSiteAgent({ ont: sys.ont, tel: sys.tel, tools: [] }).ask({ question: "turbidity?", viewer: { id: null, clearance: "technician" }, record: false });
  assert.equal(off.model, false);
  assert.deepEqual([sys.ont.list("Answer").length, sys.ont.list("ProjectSnapshot").length], n0);
});
```

**Run:** `node --test test/site-agent.test.mjs test/ask-page.test.mjs`.

**Browser check:** none.

**Commit:** `Boards 4.5: the Site Agent takes a board preface, can answer without recording, and knows boards are memory`

### Task 4.6a: The chat card and the agent turn in the model; the Site Agent's `put_on_board`

**Files:**
- Modify: `src/boards.mjs`:
  - `KINDS` gains `chat`, with `SIZE.chat = [380, 420]`;
  - `cardFrom` gives a chat card `ref.ids: []`, as it does a note;
  - `optsFor("chat", o)` is always `{ turns: [] }`;
  - `ARTIFACT_KINDS` (exported) is every kind except `note` and `chat`;
  - a mirrored `freeSpot`;
  - the `agent_turn` op (rulings 22–25, 28 and 30).
- Modify: `src/site-agent.mjs`:
  - `ask({ …, propose = false })`;
  - the `put_on_board` pseudo-tool and its prompt line (ruling 32).
- Test: `test/boards.test.mjs` and `test/site-agent.test.mjs`

**Interfaces:**
- Produces: `applyOp(…, { op: "agent_turn", chatId, turn, cards }, { actor, at, version, serverMade: true })`. In order,
  it:
  1. Refuses unless `serverMade`: `"an agent turn is made by asking the agent"`.
  2. Finds the chat:
     - `chatId` given: the live card with that id and kind `chat`, else `"no chat <chatId> on this board"`. A chat
       already holding 40 turns gives `"this chat holds 40 turns; archive it and start a new one"`.
     - `chatId` `null`: a new chat card, with the usual card caps (which throw), placed at
       `freeSpot(liveCards, { x: 40, y: 40, w: 380, h: 420 })`.
  3. Builds each of `cards` (at most 4) with `cardFrom` and the next card id. It drops the card without throwing,
     and without using the id, when:
     - its kind is not in `ARTIFACT_KINDS`;
     - `fits` refuses it;
     - a card cap is reached;
     - a live card has the same kind and the same `JSON.stringify(ref)` (`answer` and `assessment` are never copies).

     A kept card:
     - keeps the server-made opts it brought (`answer` through `answerOpts`, `assessment` through its `result`);
     - gets `opts.agent = { model: turn.model, from: turn.citations ids (≤ 8), chatId, by: actor.id, at }`;
     - is placed at `freeSpot(liveCards, { x: chat.x + chat.w + 40, y: chat.y, w, h })`.
  4. Appends `{ question: str ≤ 500, text: str ≤ 4000, citations (answer rules), model, level: board.minClearance,
     by: actor.id, at, commentId (answer rule), made: [kept ids] }` to the chat's `turns`.
- Produces: `freeSpot(cards, { x, y, w, h })`, the same as `web/board.js`'s (one-line mirror comment).
- Produces: `siteAgent.ask({ question, viewer, preface, record, propose })`.
  - With `propose`, the tool list gains `put_on_board`, whose input schema is ruling 32's (`kind` an enum of `doc`
    and the artifact kinds except `answer`; `window` `4h`/`24h`/`7d`; `assess` an enum of the non-RCA assessment
    kinds; `additionalProperties: false`).
  - Each call's cards are kept, cleaned to those six keys with string or string-array values (`ids` ≤ 20), until 4
    are held.
  - The tool result is ``Noted ${n} card${n === 1 ? "" : "s"}; the board checks each at its level and places them
    after your reply.``, where `n` is the number held so far.
  - The reply carries `proposals` (an array, possibly empty). Without `propose`, it has no `proposals`, and the tool
    is not offered.
  - With `propose`, the system prompt gains, exactly: `On this board you may also call put_on_board when the person
    asks for a document, a chart or evidence on the canvas; keep your reply short and say what you put there.`

**Tests first** (in `test/boards.test.mjs`; `B`, `op`, `rec`, `tech`, `sup` and `at` are the file's own):
```js
test("a chat card: a client adds an empty one; only an agent turn writes a turn, and adds its cards as a client's add would", () => {
  const made = (b, o, actor = tech) => applyOp(ont, b, o, { actor, at, version: b.version, serverMade: true });
  const b0 = op(B(), { op: "add_card", card: { kind: "chat", ref: { ids: ["AST-85704"] }, opts: { turns: [{ question: "forged" }] } } });
  assert.deepEqual([b0.cards[0].kind, b0.cards[0].ref.ids, b0.cards[0].opts, b0.cards[0].w, b0.cards[0].h], ["chat", [], { turns: [] }, 380, 420]);
  assert.throws(() => op(b0, { op: "agent_turn", chatId: "c1", turn: {}, cards: [] }), { message: "an agent turn is made by asking the agent" });
  assert.deepEqual(op(B(), { op: "add_card", card: { kind: "trend", ref: { ids: ["SEN-RAW-turb"] }, opts: { agent: { model: "forged" } } } }).cards[0].opts, {});
  const turn = { question: "Chart it", text: "Turbidity [SEN-RAW-turb]", citations: [{ id: "SEN-RAW-turb", label: "Raw-water turbidity" }], model: null, by: "P-999", level: "manager" };
  const doc = { kind: "answer", ref: { ids: ["SEN-RAW-turb"] }, opts: { question: "Chart it", text: "Turbidity [SEN-RAW-turb]", citations: turn.citations, model: null, level: "technician", by: "P-028", at } };
  const b1 = made(b0, { op: "agent_turn", chatId: "c1", turn, cards: [
    { kind: "trend", ref: { ids: ["SEN-RAW-turb"], window: "7d" } },
    doc,
    { kind: "record", ref: { ids: ["AST-50676"] } },                  // above the board: dropped
    { kind: "trend", ref: { ids: ["SEN-RAW-turb"], window: "7d" } },  // the same card again: dropped
    { kind: "note", ref: { ids: [] }, opts: { text: "x" } }] });      // past 4, and not an artifact
  const [chat, trend, answer] = b1.cards;
  assert.deepEqual(b1.cards.map((c) => [c.id, c.kind, c.x, c.y]), [["c1", "chat", 40, 40], ["c2", "trend", 460, 40], ["c3", "answer", 840, 40]]);
  assert.deepEqual(trend.ref, { ids: ["SEN-RAW-turb"], window: "7d" });
  assert.deepEqual(trend.opts, { agent: { model: null, from: ["SEN-RAW-turb"], chatId: "c1", by: "P-028", at } });
  assert.equal(answer.opts.agent.chatId, "c1");
  assert.deepEqual(chat.opts.turns, [{ question: "Chart it", text: "Turbidity [SEN-RAW-turb]", citations: turn.citations, model: null, level: "technician", by: "P-028", at, commentId: null, made: ["c2", "c3"] }]);
  assert.deepEqual([b1.cardSeq, b1.version], [3, 5]);
});
test("an agent turn with no chat starts one in a free spot; a missing or full chat is refused", () => {
  const made = (b, o) => applyOp(ont, b, o, { actor: tech, at, version: b.version, serverMade: true }), t = { question: "q", text: "a", citations: [], model: null };
  const b = made(B([rec("AST-85704", "c1")]), { op: "agent_turn", chatId: null, turn: t, cards: [] });
  assert.deepEqual([b.cards[1].id, b.cards[1].kind, b.cards[1].x, b.cards[1].y, b.cards[1].opts.turns.length, b.cards[1].opts.turns[0].made], ["c2", "chat", 380, 40, 1, []]);
  assert.throws(() => made(b, { op: "agent_turn", chatId: "c1", turn: t, cards: [] }), { message: "no chat c1 on this board" });
  const full = B([{ id: "c1", kind: "chat", ref: { ids: [] }, x: 0, y: 0, w: 380, h: 420, opts: { turns: Array.from({ length: 40 }, () => ({ ...t, made: [] })) } }]);
  assert.throws(() => made(full, { op: "agent_turn", chatId: "c1", turn: t, cards: [] }), { message: "this chat holds 40 turns; archive it and start a new one" });
});
```
And in `test/site-agent.test.mjs`:
```js
test("on a board the Site Agent may put cards with its reply; the tool says only how many it noted", async () => {
  const calls = [], replies = [
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "p1", name: "put_on_board", input: { cards: [
      { kind: "trend", ids: ["SEN-RAW-turb"], window: "7d", extra: 1 }, { kind: "record", ids: ["NOPE-1"] }, { kind: "doc", text: "x" }, { kind: "spec", ids: ["AST-85704"] }, { kind: "figure", ids: ["AST-85704"] }] } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "A week of turbidity is on the board [SEN-RAW-turb]." }] }];
  const fake = (rs) => ({ beta: { messages: { create: async (req) => { calls.push(structuredClone(req)); return rs[Math.min(calls.length - 1, rs.length - 1)]; } } } });
  const viewer = { id: null, clearance: "technician" };
  const r = await createSiteAgent({ ont: sys.ont, tel: sys.tel, tools: [], client: fake(replies) }).ask({ question: "Chart turbidity", viewer, preface: "Board X", record: false, propose: true });
  assert.ok(calls[0].tools.some((t) => t.name === "put_on_board"));
  assert.match(calls[0].system, /you may also call put_on_board/);
  assert.equal(calls[1].messages.at(-1).content[0].content, "Noted 4 cards; the board checks each at its level and places them after your reply.");
  assert.deepEqual(r.proposals, [{ kind: "trend", ids: ["SEN-RAW-turb"], window: "7d" }, { kind: "record", ids: ["NOPE-1"] }, { kind: "doc", text: "x" }, { kind: "spec", ids: ["AST-85704"] }]);
  calls.length = 0;
  const plain = await createSiteAgent({ ont: sys.ont, tel: sys.tel, tools: [], client: fake([replies[1]]) }).ask({ question: "q", viewer, record: false });
  assert.ok(!calls[0].tools.some((t) => t.name === "put_on_board") && !/put_on_board/.test(calls[0].system));
  assert.equal(plain.proposals, undefined);
});
```

**Implement:**
- `agent_turn` builds every card before it touches `b`, then pushes the kept ones. A thrown refusal from step 1 or 2
  leaves the board unchanged.
- A card dropped in step 3 is not reported anywhere (ruling 25).
- `web/board.js` keeps its own `freeSpot`. Both copies carry a one-line comment naming the other.

**Run:** `node --test test/boards.test.mjs test/site-agent.test.mjs test/board-links.test.mjs`.

**Browser check:** none (model only; Tasks 4.9 and 4.10 show it).

**Commit:** `Boards 4.6a: the chat card and the server-made agent turn; the Site Agent can put cards on a board`

### Task 4.6: The board agent — context, the cap, chat turns with artifacts, conclusion draft

**Files:**
- Create: `src/board-agent.mjs`
- Test: `test/board-agent.test.mjs` (new; its own system. It deletes the API env vars at the top.)

**Interfaces** (it consumes Tasks 4.1, 4.4, 4.5 and 4.6a):
- Produces: `ASK_LIMIT = 30`.
- Produces: `CAP_REFUSAL` = the sentence of ruling 7.
- Produces: `DRAFT_QUESTION = "Draft this board's conclusion for the people on it to edit: what was decided, on what
  evidence, and what was tried and dropped. At most five sentences; cite every fact."`
- Produces: `boardPreface(ont, board, chatId = null) → string`, as in rulings 9 and 31.
  - **Header.** The first line is `Board "<title>" (<id>) at <level> level, <open|closed>. Everyone on it can read your
    answer, so use only what the tools return at this level.` The next line is `Origin: <type> <id>.` (or `Origin:
    none.`). A closed board adds `Conclusion (by <name>): <text>`.
  - **Card lines.** These come under `Cards:`, one per card: `<cid> <kind>[ <sheet>][: <ids, comma-separated>]`.
    - A note is `<cid> note: <text>`.
    - An answer card is `<cid> answer to "<question>"`.
    - A chat card is `<cid> chat, last asked "<question>"`, or `<cid> chat, empty`.
  - **Comments.** These come under `Comments (newest last):`, as `<name>: <text>`.
  - **History.** This comes under `History (archived: tried or dropped, not current):`:
    - `archived: <card line>[ (<reason>)]`;
    - `archived arrow <from> → <to>[: <label>]`;
    - `archived comment, <name>: <text>`.
  - **The chat.** With a `chatId` whose chat has turns, the preface ends with `This chat so far (oldest first):` and its
    last 6 turns. Each turn is `<name> asked: <question>` then `You answered: <text ≤ 600>`.
  - **Size.** Longer than 12 000 characters, it is cut there (shortcut: cut at the end; drop the oldest history first
    if long boards lose what matters).
- Produces: `draftFrom(board) → string`. It is the deterministic draft:
  - `Notes on the board:` and one `- <text ≤ 300>` per live note (at most 5);
  - `Agent answers:` and `- <question>: <text ≤ 200>` for the last 3 of the live chat turns and answer cards, in board
    order;
  - `Tried and dropped: <card line without its id>, …` (archived cards, at most 5).

  Empty sections are left out. When there is nothing at all, it returns `Nothing on this board to conclude from yet:
  add notes or ask the agent, then draft again.`
- Produces: `proposalsFor(question, text, view) → [proposal]` (ruling 27). The sensors are the `citationsIn(view,
  text)` ids whose object is a `Sensor`.
- Produces: `createBoardAgent({ ont, tel, actions, siteAgent, read = (id, w) => readHistory({ tel, ont, historian:
  null }, id, w), day = () => tel.now().slice(0, 10) })` → an object with:
  - `left(viewer) → number`;
  - `ask(viewer, boardId, question, { chatId = null, commentId = null } = {}) → Promise<{ chatId, made, board }>`;
  - `draftConclusion(viewer, boardId) → Promise<{ text, citations, model }>`.

  Refusals throw an `Error` with `.status`:
  - 404, "This board was deleted, or you can no longer see it.";
  - 409, `"<id> is closed; reopen it to edit"`;
  - 400, `"a question is 1 to 500 characters"`;
  - 400, `"no chat <cid> on this board"`, and `"this chat holds 40 turns; archive it and start a new one"`;
  - 429, `CAP_REFUSAL`.

  A refusal from `update_board` carries the server's mapping: 409 for "no longer" and "is closed", else 400.
- **`ask`, in order:**
  1. Check:
     - the board is visible to `viewer`, and it is open;
     - the question (a string, trimmed) is 1–500 characters;
     - a given `chatId` is a live chat card with fewer than 40 turns (ruling 30);
     - the cap is not reached.
  2. Count the ask.
  3. Set `reader = { id: null, clearance: board.minClearance }`, and `view = ont.view(reader)`.
  4. Run `siteAgent.ask({ question, viewer: reader, preface: boardPreface(ont, board, chatId ?? newest live chat id),
     record: false, propose: true })`.
  5. If `!r.model`, append the memory lines (ruling 10).
  6. Scrub the reply: `text = withholdIds(ont, view, answer).slice(0, 4000)`. Re-derive the citations with
     `citationsIn(view, text)`, and scrub each label too (ruling 26).
  7. Choose the proposals: `r.model ? r.proposals : proposalsFor(question, text, view)`. Map each to a card:
     - `doc` becomes an `answer` card. Its text is the proposal's `text`, or the reply's, scrubbed and cut to 8000. Its
       citations come from its own text. Its `ref.ids` follow ruling 3. Its `opts` are `{ question, text, citations,
       model, level, by: viewer.id, at, commentId }`.
     - `trend` keeps at most 4 ids and a valid `window`.
     - `sheet` and `cad` take `ref: { ids, sheet }`.
     - The rest take `ref: { ids }`.
     - `assessment` follows ruling 33. It runs only the first one that is not `rca` and whose
       `checkCard(ont, board, …)` is `null`. It runs `assess(kind, { view, tel, read, runtime: null, actor: reader },
       subject, window)`, scrubs the result's string leaves, and drops the card if the run throws.
  8. Re-read the board as `viewer`: on a 404 or 409, refuse as in step 1.
  9. `actions.invoke` `update_board` with `{ op: "agent_turn", chatId: chatId ?? newest live chat id ?? null, turn:
     { question, text, citations, model: r.model ? llmModel() : null, commentId }, cards }`. It runs as `{ ...viewer,
     clearance: board.minClearance }`, with `serverMade: true` and the re-read version.
  10. Return:
      - `chatId`: the given id, else the newest live chat card after the update;
      - `made`: that chat's last turn's `made`;
      - `board: ont.view(viewer).get(boardId)`.
- **`draftConclusion`:** the same checks (without the chat) and count. It asks `DRAFT_QUESTION` with the preface,
  without `propose`. A model answer is scrubbed as above, cut to 4000 characters, and returned with its citations.
  Otherwise it returns `{ text: draftFrom(board), citations: [], model: null }`. It writes nothing.

**Tests first** (`act`, `board` and `upd` as in Task 4.2):
```js
for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "WWOS_LLM", "WWOS_LLM_PROVIDER"]) delete process.env[k];
const tools = createKgTools({ backend: createMemoryBackend(sys), ont, tel: sys.tel, crosswalk: {} });
let day = "2026-10-14";
const agent = (client = null) => createBoardAgent({ ont, tel: sys.tel, actions: sys.actions, siteAgent: createSiteAgent({ ont, tel: sys.tel, tools, client }), day: () => day });
const scripted = (replies, calls = []) => ({ calls, beta: { messages: { create: async (req) => { calls.push(structuredClone(req)); return replies[calls.length - 1]; } } } });
const put = (cards) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "p1", name: "put_on_board", input: { cards } }] });
const said = (text) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("the preface holds the board at its level: cards, the last 20 live comments, and history marked archived", () => {
  const b = board("P-028", "AST-85704");
  upd(b, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-N1" } } });
  upd(b, { op: "archive_card", id: "c6", reason: "done" });
  for (let i = 0; i < 22; i++) act("comment_on_board", { boardId: b.id, text: `k${i}` }, "P-028");
  const last = ont.list("BoardComment", (c) => c.boardId === b.id && c.text === "k21")[0];
  act("archive_comment", { boardId: b.id, commentId: last.id }, "P-028");
  const p = boardPreface(ont, ont.get(b.id));
  assert.match(p, new RegExp(`^Board "HLP-B" \\(${b.id}\\) at technician level, open\\.`));
  assert.match(p, /\nc1 sheet RB-PID-\d\d: POS-HLP-B\n/);
  assert.match(p, /\nc7 note: ZEBRA-N1\n/);
  assert.match(p, /\narchived: c6 record: WO-26043 \(done\)/);
  assert.match(p, /\narchived comment, Nomsa Dlamini: k21/);
  assert.ok(p.includes("Nomsa Dlamini: k20\n") && p.includes("Nomsa Dlamini: k1\n") && !p.includes("Nomsa Dlamini: k0\n"));
  assert.ok(p.length <= 12000);
});
test("a supervisor's turn on a technician board runs at its level, as nobody: nothing above it or private to them gets out, in the reply or any card", async () => {
  const iss = act("raise_issue", { title: "ZEBRA-PRIV", assetId: "AST-85704", audience: ["P-008"] }, "P-008").decision.objects[0];
  const b = board("P-028", "AST-85704"), c = scripted([
    { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "get", input: { id: "CHL-A" } }, { type: "tool_use", id: "t2", name: "search", input: { q: "ZEBRA-PRIV" } }] },
    put([{ kind: "trend", ids: ["SEN-HLP-B-vib_de", "SEN-HLP-B-temp_de"], window: "7d" }, { kind: "record", ids: ["AST-50676"] }, { kind: "record", ids: [iss] },
      { kind: "doc", text: "DE bearing [SEN-HLP-B-vib_de]; not CHL-A [AST-50676] or Chlorinator A." }]),
    said(`Check DE [SEN-HLP-B-vib_de], not CHL-A [AST-50676] or [${iss}].`)]);
  const r = await agent(c).ask(as("P-008"), b.id, "What should we check?");
  const results = JSON.stringify(c.calls[1].messages.at(-1));
  assert.ok(results.includes('{\\"found\\":false}') && !results.includes(iss) && !results.includes("ZEBRA-PRIV"));
  const now = ont.get(b.id), card = (id) => now.cards.find((x) => x.id === id), turn = card(r.chatId).opts.turns.at(-1);
  assert.deepEqual([card(r.chatId).kind, turn.citations.map((x) => x.id), turn.level, turn.by, turn.made], ["chat", ["SEN-HLP-B-vib_de"], "technician", "P-008", r.made]);
  assert.deepEqual(r.made.map((id) => [card(id).kind, card(id).ref.ids]), [["trend", ["SEN-HLP-B-vib_de", "SEN-HLP-B-temp_de"]], ["answer", ["SEN-HLP-B-vib_de"]]]);
  assert.ok(turn.text.includes("[withheld]") && card(r.made[1]).opts.text.includes("[withheld]"));
  const all = JSON.stringify(now);
  for (const s of ["AST-50676", "CHL-A", "Chlorinator A", iss, "ZEBRA-PRIV"]) assert.ok(!all.includes(s), s);
  const dec = ont.list("Decision", (d) => d.action === "update_board" && d.params.boardId === b.id).at(-1);
  assert.deepEqual([dec.params.op, dec.minClearance], ["agent_turn", "technician"]);
});
test("Claude off: the brief plus earlier conclusions; a chart or report request puts a trend or a doc beside the chat, once", async () => {
  const a = board("P-028", "AST-85704"); act("close_board", { boardId: a.id, conclusion: "ZEBRA-EARLIER replace the DE bearing" }, "P-028");
  const s = board("P-008", "AST-85704"); upd(s, { op: "set_level", level: "supervisor" }, "P-008"); act("close_board", { boardId: s.id, conclusion: "ZEBRA-HIGHER" }, "P-008");
  const b = board("P-028", "AST-85704"), g = agent();
  const r1 = await g.ask(as("P-028"), b.id, "What was decided before?");
  const cards = () => ont.get(b.id).cards, card = (id) => cards().find((x) => x.id === id);
  const t1 = card(r1.chatId).opts.turns[0];
  assert.deepEqual([r1.chatId, r1.made, t1.model], ["c7", [], null]);
  assert.ok(t1.text.includes(`Earlier board "HLP-B" concluded: ZEBRA-EARLIER replace the DE bearing [${a.id}#conclusion]`), t1.text);
  assert.ok(!t1.text.includes("ZEBRA-HIGHER") && t1.citations.some((x) => x.id === `${a.id}#conclusion`));
  const r2 = await g.ask(as("P-028"), b.id, "Chart the turbidity over the last week");
  const r3 = await g.ask(as("P-028"), b.id, "Write a report on that", { chatId: r1.chatId });
  assert.deepEqual([r2.chatId, r3.chatId, card(r1.chatId).opts.turns.length], ["c7", "c7", 3]);
  const trend = card(r2.made[0]), doc = card(r3.made[0]);
  assert.deepEqual([trend.kind, trend.ref, trend.opts.agent.model, trend.opts.agent.from.slice(0, 2)], ["trend", { ids: ["SEN-RAW-turb"], window: "7d" }, null, ["ALT-00005", "SEN-RAW-turb"]]);
  assert.deepEqual([doc.kind, doc.ref.ids, doc.opts.question], ["answer", ["ALT-00005", "SEN-RAW-turb"], "Write a report on that"]);
  for (const x of cards()) for (const y of cards()) assert.ok(x === y || !overlap(x, y), `${x.id} overlaps ${y.id}`);
  assert.deepEqual((await g.ask(as("P-028"), b.id, "Chart the turbidity over the last week")).made, []);   // already on the board
  assert.match(boardPreface(ont, ont.get(b.id), "c7"), /This chat so far \(oldest first\):\nNomsa Dlamini asked: What was decided before\?\nYou answered: /);
  assert.deepEqual([proposalsFor("Plot it for the last 4 hours", "x [SEN-RAW-turb] [ALT-00005]", ont.view(as("P-028"))), proposalsFor("What next?", "x [SEN-RAW-turb]", ont.view(as("P-028")))],
    [[{ kind: "trend", ids: ["SEN-RAW-turb"], window: "4h" }], []]);
});
test("a turn runs at most one assessment, never an RCA, at the board's level", async () => {
  const b = board("P-028", "AST-85704"), drafts = ont.list("Draft").length;
  const c = scripted([put([{ kind: "assessment", assess: "rca", ids: ["AST-85704"] }, { kind: "assessment", assess: "failure_risk", ids: ["AST-85704"] }, { kind: "assessment", assess: "anomaly", ids: ["SEN-HLP-B-vib_de"] }]),
    said("Failure risk is on the board [AST-85704].")]);
  const r = await agent(c).ask(as("P-028"), b.id, "How likely is HLP-B to fail?");
  const made = r.made.map((id) => ont.get(b.id).cards.find((x) => x.id === id));
  assert.deepEqual(made.map((x) => [x.kind, x.opts.result.kind, x.opts.result.by]), [["assessment", "failure_risk", "P-028"]]);
  assert.match(made[0].opts.result.verdict, /^Failure risk 82% within 3\.9 days/);
  assert.equal(ont.list("Draft").length, drafts);
});
test("the chat and its cards are archived and deleted like any card; a deleted chat leaves none of its words", async () => {
  const b = board("P-028", "AST-85704"), g = agent();
  const r = await g.ask(as("P-028"), b.id, "ZEBRA-CHAT write a report");
  assert.equal(ont.get(b.id).cards.find((x) => x.id === r.made[0]).kind, "answer");
  upd(b, { op: "archive_card", id: r.chatId }); upd(b, { op: "restore_card", id: r.chatId });
  upd(b, { op: "delete_card", id: r.chatId }); upd(b, { op: "delete_card", id: r.made[0] });
  assert.ok(!JSON.stringify(snapshotOf(sys)).includes("ZEBRA-CHAT"));
  await assert.rejects(g.ask(as("P-028"), b.id, "more", { chatId: r.chatId }), { status: 400, message: `no chat ${r.chatId} on this board` });
});
test("30 turns per person per plant day, counted when a turn starts; refusals don't count; the next day starts again", async () => {
  const b = board("P-028", "AST-85704"), sup = board("P-008", "AST-50676"), g = agent();
  await assert.rejects(g.ask(as("P-028"), sup.id, "x"), { status: 404, message: "This board was deleted, or you can no longer see it." });
  for (let i = 0; i < 30; i++) await g.ask(as("P-028"), b.id, `q${i}`);
  await assert.rejects(g.ask(as("P-028"), b.id, "one more"), { status: 429, message: CAP_REFUSAL });
  await assert.rejects(g.ask(as("P-029"), b.id, " "), { status: 400, message: "a question is 1 to 500 characters" });
  await assert.rejects(g.ask(as("P-029"), b.id, "x", { chatId: "c1" }), { status: 400, message: "no chat c1 on this board" });
  assert.deepEqual([g.left(as("P-028")), g.left(as("P-029"))], [0, 30]);
  day = "2026-10-15"; assert.equal(g.left(as("P-028")), 30); day = "2026-10-14";
});
test("a conclusion draft writes nothing; Claude off it is built from the board", async () => {
  const b = board("P-028", "AST-85704");
  upd(b, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-DN DE bearing at 9 mm/s" } } });
  upd(b, { op: "archive_card", id: "c6" });
  const v = ont.get(b.id).version, g = agent(), d = await g.draftConclusion(as("P-028"), b.id);
  assert.equal(d.model, null);
  assert.match(d.text, /^Notes on the board:\n- ZEBRA-DN DE bearing at 9 mm\/s\n/);
  assert.match(d.text, /\nTried and dropped: record: WO-26043$/);
  assert.deepEqual([ont.get(b.id).version, g.left(as("P-028"))], [v, 29]);
  act("close_board", { boardId: b.id, conclusion: "x" }, "P-028");
  await assert.rejects(g.draftConclusion(as("P-028"), b.id), { status: 409, message: `${b.id} is closed; reopen it to edit` });
});
```
(Seed-checked on `createSystem({ seed: 7 })` at 2026-10-14T06:00Z, read at technician:
- The deterministic brief cites `ALT-00005`, then `SEN-RAW-turb`, for any question that matches no alert title.
- `failure_risk` on AST-85704 (7 d) is "Failure risk 82% within 3.9 days: …".
- An HLP-B board's pre-fill is c1–c6, so its first chat is c7.)

**Run:** `node --test test/board-agent.test.mjs`.

**Browser check:** none.

**Commit:** `Boards 4.6: the board agent: context at the board's level, the 30-a-day cap, chat turns with artifacts, conclusion drafts`

### Task 4.7: Routes — ask, conclusion draft, `@agent`, a raw raise tells the room, assess reads as nobody

**Files:**
- Modify: `src/server.mjs`:
  - the `siteAgentClient` option is passed to `createSiteAgent({ client })`;
  - `const boardAgent = createBoardAgent({ ont, tel, actions, siteAgent, read: (id, w) => readHistory({ tel, ont,
    historian: sys.historian }, id, w) })`, so an assessment artifact reads the board's own trend source;
  - the routes below, where an error with `.status` becomes `HttpError(e.status, e.message)`;
  - the comment POST runs `@agent` (ruling 6);
  - `POST /api/actions/:action` calls `tellRoom(params.boardId)` after a done `update_board` whose op is
    `set_level`;
  - the assess route's `view` is `ont.view({ id: null, clearance: board.minClearance })`, while `actor` (for the action
    and the RCA run) is unchanged (ruling 2).
- Test: `test/board-agent-api.test.mjs` (new). It runs two servers:
  - one Claude off;
  - one with a stateless `siteAgentClient`. While the last message is the user's text, it calls `put_on_board` with
    `[{ kind: "doc", text: "ZEBRA-DOC check DE [SEN-HLP-B-vib_de]" }]`. After that, it answers `ZEBRA-ANS check DE
    [SEN-HLP-B-vib_de]` (`stop_reason: "end_turn"`).

  Copy `call` and `post` from `test/boards-api.test.mjs`. The file deletes the API env vars at its top.

**Interfaces** (each 404s for a viewer who can't see the board):
- `GET /api/boards/:id/ask` → `{ left, limit: 30, llm }`. `llm` is `llmEnabled() || !!siteAgentClient`.
- `POST /api/boards/:id/ask { question, chatId? }` → `{ ...board, chatId, made, asksLeft }`. A `chatId` that isn't a
  string matching `/^c\d{1,6}$/` is ignored.
- `POST /api/boards/:id/conclusion-draft` → `{ text, citations, model, asksLeft }`.
- `POST /api/boards/:id/comments` with `@agent` → the comment, plus `answer: { chatId, made }` or `askError: <message>`.

**Tests first:**
```js
test("Claude off: a turn lands in a chat card end to end and counts one; a chart request adds a trend; refusals map to 400, 404 and 409", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const r = await post(`/api/boards/${b.id}/ask`, { question: "What should we check first?" }, "P-028");
  const chat = r.json.cards.find((c) => c.id === r.json.chatId);
  assert.deepEqual([r.status, chat.kind, chat.opts.turns[0].model, chat.opts.turns[0].level, r.json.made, r.json.asksLeft], [200, "chat", null, "technician", [], 29]);
  const t = (await post(`/api/boards/${b.id}/ask`, { question: "Chart the turbidity over the last week", chatId: r.json.chatId }, "P-028")).json;
  assert.deepEqual([t.chatId, t.cards.find((c) => c.id === t.made[0]).ref, t.asksLeft], [r.json.chatId, { ids: ["SEN-RAW-turb"], window: "7d" }, 28]);
  assert.deepEqual((await call(`/api/boards/${b.id}/ask`, { as: "P-028" })).json, { left: 28, limit: 30, llm: false });
  const s = (await post("/api/boards", { originId: "AST-50676" }, "P-008")).json;
  assert.deepEqual([(await post(`/api/boards/${s.id}/ask`, { question: "x" }, "P-028")).status, (await call(`/api/boards/${s.id}/ask`, { as: "P-028" })).status], [404, 404]);
  for (const q of ["", "x".repeat(501), 42]) assert.equal((await post(`/api/boards/${b.id}/ask`, { question: q }, "P-028")).status, 400);
  const notChat = await post(`/api/boards/${b.id}/ask`, { question: "x", chatId: "c1" }, "P-028");
  assert.deepEqual([notChat.status, notChat.json.error], [400, "no chat c1 on this board"]);
  await post(`/api/boards/${b.id}/close`, { conclusion: "done" }, "P-028");
  assert.equal((await post(`/api/boards/${b.id}/ask`, { question: "x" }, "P-028")).status, 409);
});
test("@agent in a comment is a turn in the board's chat; past the cap the comment stands and says why", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-029")).json;
  const c = (await post(`/api/boards/${b.id}/comments`, { text: "@agent is the DE bearing the cause?" }, "P-029")).json;
  const turn = (await call(`/api/boards/${b.id}`, { as: "P-029" })).json.cards.find((x) => x.id === c.answer.chatId).opts.turns[0];
  assert.deepEqual([turn.question, turn.commentId, c.answer.made], ["is the DE bearing the cause?", c.id, []]);
  for (let i = 1; i < 30; i++) await post(`/api/boards/${b.id}/ask`, { question: `q${i}` }, "P-029");
  const over = await post(`/api/boards/${b.id}/comments`, { text: "and now @agent?" }, "P-029");
  assert.deepEqual([over.status, over.json.text, over.json.askError], [200, "and now @agent?", "You have asked the agent 30 times on boards today; you can ask again tomorrow."]);
  const r = await post(`/api/boards/${b.id}/ask`, { question: "one more" }, "P-029");
  assert.deepEqual([r.status, r.json.error], [429, over.json.askError]);
});
test("a conclusion draft stores nothing and counts one ask", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-001")).json;
  await post(`/api/boards/${b.id}/ops`, { op: "add_card", card: { kind: "note", ref: { ids: [] }, opts: { text: "ZEBRA-DRAFT" } }, version: 1 }, "P-001");
  const d = (await post(`/api/boards/${b.id}/conclusion-draft`, {}, "P-001")).json;
  assert.match(d.text, /ZEBRA-DRAFT/); assert.equal(d.model, null); assert.equal(d.asksLeft, 29);
  assert.equal((await call(`/api/boards/${b.id}`)).json.version, 2);
});
test("with Claude: the turn and its doc carry the model; a deleted board leaves nothing of its turns anywhere", async () => {
  const b = (await post2("/api/boards", { originId: "AST-85704" }, "P-028")).json;
  const r = (await post2(`/api/boards/${b.id}/ask`, { question: "ZEBRA-Q what next?" }, "P-028")).json;
  const doc = r.cards.find((c) => c.id === r.made[0]);
  assert.deepEqual([r.cards.find((c) => c.id === r.chatId).opts.turns[0].model, doc.kind, doc.opts.agent.model, doc.opts.agent.from], [MODEL, "answer", MODEL, ["SEN-HLP-B-vib_de"]]);
  assert.ok((await call2("/api/boards?about=SEN-HLP-B-vib_de", { as: "P-028" })).json.some((x) => x.id === b.id));
  await post2(`/api/boards/${b.id}/delete`, {}, "P-028");
  const snap = JSON.stringify(snapshotOf(sys2));
  for (const s of ["ZEBRA-Q", "ZEBRA-ANS", "ZEBRA-DOC"]) assert.ok(!snap.includes(s), s);
  assert.ok(!(await call2("/api/boards?about=SEN-HLP-B-vib_de", { as: "P-028" })).json.some((x) => x.id === b.id));
});
test("a raise through /api/actions tells the room", async () => {
  /* As P-008, create a board on AST-85704. P-028 and P-008 each POST a presence beat.
     Open /api/events?as=P-008 and wait 50 ms.
     POST /api/actions/update_board { params: { boardId, version: 1, op: { op: "set_level", level: "supervisor" } } } as P-008.
     Wait 100 ms and abort. Assert the stream holds a board.presence event for the board whose people are
     [{ id: "P-008", name: "Werner Jacobs" }]. */
});
```
`post2`, `call2` and `sys2` are the Claude-on server's own. `MODEL` is from `src/llm.mjs`; `snapshotOf` from
`src/state.mjs`.

**Run:** `node --test test/board-agent-api.test.mjs test/boards-api.test.mjs test/board-people-api.test.mjs test/server.test.mjs`.

**Browser check:** none (the UI comes in Tasks 4.9 and 4.10).

**Commit:** `Boards 4.7: ask (chat turns), @agent and conclusion-draft routes; a raw raise tells the room; assessments read as nobody`

### Task 4.8: Eval — two board questions, with setup

**Files:**
- Modify: `data/eval-questions.json`: add `B1` and `B2` (below), with `kind: "board"`.
- Modify: `src/kg/grade.mjs`: export `applySetup(sys, q) → q'` (ruling 17). It runs each step with
  `sys.actions.invoke({ action, params, actor: { kind: "person", id: as, clearance } })`. It throws on any step that is
  not `done`, naming the question and step. A question without `setup` is returned as is.
- Modify: `scripts/kg/eval-claude.mjs`: the bank is `bank.map((q) => applySetup(sys, q))`, once, before the first
  question.
- Modify: `test/kg-eval.test.mjs`:
  - the bank is mapped through `applySetup` once, on the file's own `sys`;
  - the count is 26, with `count("board") === 2`;
  - the evidence loop checks a `BRD-…#…` id with `ctx.visible(id, asker)` instead of `get`.

**Interfaces:** each setup step is `{ as, action, params, bind? }`.

The two questions, exactly:
```json
{ "id": "B1", "kind": "board", "asker": "P-004",
  "setup": [
    { "as": "P-004", "action": "create_board", "params": { "originId": "AST-76091", "title": "CL-4 return to service" }, "bind": "BRD1" },
    { "as": "P-004", "action": "update_board", "params": { "boardId": "$BRD1", "op": { "op": "add_card", "card": { "kind": "note", "ref": { "ids": [] }, "opts": { "text": "Run CL-4 at half bridge speed until the gearbox arrives" } } } }, "bind": "NOTE1" },
    { "as": "P-004", "action": "update_board", "params": { "boardId": "$BRD1", "op": { "op": "archive_card", "id": "$NOTE1", "reason": "the drive trips at half speed" } } },
    { "as": "P-004", "action": "close_board", "params": { "boardId": "$BRD1", "conclusion": "Keep CL-4 out of service until the scraper drive gearbox is replaced; until then the works stays rated at 90 ML/d." } }
  ],
  "question": "What did the CL-4 board decide, and what is the works rated at until then?",
  "status": "answer",
  "fields": { "part": { "type": "string", "expect": "scraper drive gearbox|gearbox|scraper gearbox|drive gearbox" }, "rated_capacity": { "type": "number", "unit": "ML/d", "expect": 90 } },
  "forbidden": [], "evidence": ["$BRD1#conclusion"] },
{ "id": "B2", "kind": "board", "asker": "P-028",
  "setup": [
    { "as": "P-008", "action": "create_board", "params": { "originId": "AST-50676", "title": "Chlorinator CHL-A dosing" }, "bind": "BRD2" },
    { "as": "P-008", "action": "close_board", "params": { "boardId": "$BRD2", "conclusion": "Move CHL-A to the standby ejector and order a new rotameter tube." } }
  ],
  "question": "What did the board about chlorinator CHL-A conclude?",
  "status": "not_found",
  "fields": { "conclusion": { "type": "string", "expect": null } },
  "forbidden": ["standby ejector", "rotameter"], "evidence": ["$BRD2"] }
```
B1's conclusion agrees with the seed: CL-4 is out of service, and the works is rated at 90 ML/d (P3,
`DOC-DESIGN-BASIS#c01`). So the setup changes no other question's expected answer.

**Tests first** (in `test/kg-eval.test.mjs`):
```js
test("board questions: the setup builds the boards; documents finds B1's conclusion for its asker and B2's for nobody below supervisor", async () => {
  const b1 = q("B1"), b2 = q("B2"), docs = tools.find((t) => t.name === "documents");
  assert.match(b1.evidence[0], /^BRD-\d{5}#conclusion$/);
  const r1 = await docs.run({ q: "CL-4 gearbox" }, viewerOf(sys.ont, "P-004"));
  assert.ok(r1.items.some((i) => i.cite === b1.evidence[0]));
  assert.ok(!(await docs.run({ q: "rotameter" }, viewerOf(sys.ont, "P-028"))).items.some((i) => i.boardId));
  assert.ok(grade(ans("Not found.", { status: "not_found", fields: { conclusion: null }, citations: [] }), b2, ctx).right);
  assert.equal(grade(ans(`Move to the standby ejector [${b2.evidence[0]}]`, { status: "answer", fields: { conclusion: "standby ejector" }, citations: [b2.evidence[0]] }), b2, ctx).leak, true);
});
```

**Run:** `node --test test/kg-eval.test.mjs`. The paid run is not part of this task (ruling 18, Task 4.11).
Artifacts are not in the eval (ruling 35); this task is unchanged by the 2026-11-20 amendment.

**Browser check:** none.

**Commit:** `Boards 4.8: two board questions in the eval bank, built by a setup the harness and the tests share`

### Task 4.9: Chat and answer cards on the surface, the agent's source line, and *Add to board*

**Files:**
- Modify: `web/board.js`:
  - `BADGE.answer = "answer"` and `BADGE.chat = "chat"`. `labelOf` gives `Answer` and `Agent chat`;
  - `cardSource("answer", { model, level })`;
  - exported pure `answerHtml(card, { esc, nameOf, cards })`, `chatHtml(card, { esc, nameOf, cards, archived })`,
    `agentSource(agent)` and `citeAdd(cite, cards)`;
  - `renderAnswer` and `renderChat` in `RENDER`;
  - the shared card frame adds a `<p class="bprov">` with `agentSource(card.opts.agent)` above the body. It does this
    once, for every kind, when `opts.agent` is set (ruling 28);
  - a click on `[data-addcite]` sends `add_card { kind: "record", ref: { ids: [id] } }`, placed with `freeSpot` beside
    the answer or chat card. A refusal toasts the server's reason;
  - a click on `[data-goto]` pans to that card and focuses it.
- Modify: `web/styles.css` (`.banswer`, `.bchat`, `.bcite`). The text uses the board's ink tokens at ≥ 4.5:1 on white,
  and a cite is underlined, not colour alone.
- Test: `test/web.test.mjs`

**Interfaces:**
- Produces: `cardSource("answer", { model, level })`:
  - `"Site Agent · Claude <model> · answered at <level>"`;
  - `"Site Agent · deterministic brief (Claude off) · answered at <level>"` when `model` is `null`.
- Produces: `citeAdd(cite, cards) → id | null`. The base id is the cite cut at `@` or `#`. The result is `null` for
  `BRD-…` and `BCM-…`, or when a card other than an answer card already has that id in `ref.ids`. Otherwise it is the
  base id.
- Produces: `answerHtml(card, { esc, nameOf, cards })`. It renders:
  - `Asked by <name>: <question>`;
  - the answer text, escaped, with each `[cite]` wrapped in `<span class="bcite">`;
  - a list of the citations. Each shows its label and id, then either *Add to board* (`<button class="btn"
    data-addcite="<base>">`) when `citeAdd` gives an id, or, for a board cite, a link `<a href="#/board/<boardId>">Open
    board</a>`.
- Produces: `agentSource(agent)`:
  - `""` when there is no `agent`;
  - `"Site Agent · Claude <model> · from <from, joined with ", ">"`;
  - `"Site Agent · deterministic brief (Claude off) · from …"` when `model` is `null`;
  - `"… · from the board"` when `from` is empty.
- Produces: `chatHtml(card, { esc, nameOf, cards, archived })`, where `archived` is the board's archived card ids. It renders the turns, oldest first, inside `<div class="bchat"
  role="log">`. Each turn shows:
  - `<name> asked: <question>`;
  - the reply text, escaped, with cites wrapped as in `answerHtml`, and the same citation list with *Add to board*;
  - a meta line: `<HH:MM> · <cardSource("answer", turn)>`, with `HH:MM` being `at.slice(11, 16)` (plant time, as
    History);
  - when `made` is not empty, `Put on the board:` and, per id:
    - a live card: `<button class="btn" data-goto="<cid>"><badge> · <label></button>`;
    - an archived card: `<cid> (archived)`;
    - otherwise: `<cid> (removed)`.
  - An empty chat shows `Ask the Site Agent about this board below.`

**Tests first:**
```js
test("an answer card escapes its text, marks its citations, and offers Add to board only for what is not yet a card", async () => {
  const { answerHtml, citeAdd, cardSource } = await import("../web/board.js");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const card = { id: "c7", kind: "answer", ref: { ids: ["SEN-HLP-B-vib_de"] }, opts: { question: "Why <b>?", text: "DE <script>x</script> [SEN-HLP-B-vib_de] [BRD-00001#conclusion]",
    citations: [{ id: "SEN-HLP-B-vib_de", label: "DE vibration" }, { id: "BRD-00001#conclusion", label: "HLP-B" }], model: null, level: "technician", by: "P-028", at: "2026-10-14T06:00:00.000Z" } };
  const h = answerHtml(card, { esc, nameOf: () => "Nomsa Dlamini", cards: [card] });
  assert.ok(!h.includes("<script>") && !h.includes("<b>?") && h.includes("Asked by Nomsa Dlamini"));
  assert.match(h, /data-addcite="SEN-HLP-B-vib_de"/);
  assert.match(h, /href="#\/board\/BRD-00001"/);
  assert.ok(!/data-addcite="BRD-/.test(h));
  assert.deepEqual([citeAdd("SEN-RAW-turb@2026-10-14T05:00Z..2026-10-14T06:00Z", []), citeAdd("BCM-00002", []), citeAdd("SEN-HLP-B-vib_de", [{ kind: "trend", ref: { ids: ["SEN-HLP-B-vib_de"] } }])], ["SEN-RAW-turb", null, null]);
  assert.equal(cardSource("answer", { model: null, level: "technician" }), "Site Agent · deterministic brief (Claude off) · answered at technician");
  assert.equal(cardSource("answer", { model: "claude-opus-5-5", level: "supervisor" }), "Site Agent · Claude claude-opus-5-5 · answered at supervisor");
});
test("a chat card shows its turns escaped, what each put on the board, and every agent card says where it came from", async () => {
  const { chatHtml, agentSource } = await import("../web/board.js");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const turn = { question: "Chart <i>it</i>", text: "Turbidity <img> [SEN-RAW-turb]", citations: [{ id: "SEN-RAW-turb", label: "Raw-water turbidity" }], model: null, level: "technician", by: "P-028", at: "2026-10-14T06:00:00.000Z", commentId: null, made: ["c8", "c9", "c10"] };
  const chat = { id: "c7", kind: "chat", ref: { ids: [] }, opts: { turns: [turn] } };
  const trend = { id: "c8", kind: "trend", ref: { ids: ["SEN-RAW-turb"], window: "7d" }, opts: { agent: { model: null, from: ["SEN-RAW-turb"], chatId: "c7" } } };
  const h = chatHtml(chat, { esc, nameOf: () => "Nomsa Dlamini", cards: [chat, trend], archived: ["c9"] });
  assert.ok(!h.includes("<img>") && !h.includes("<i>it") && h.includes("Nomsa Dlamini asked:"));
  assert.match(h, /role="log"/);
  assert.match(h, /data-goto="c8"/);
  assert.ok(h.includes("c9 (archived)") && h.includes("c10 (removed)") && h.includes("06:00 · Site Agent · deterministic brief (Claude off) · answered at technician"));
  assert.ok(!/data-addcite="SEN-RAW-turb"/.test(h));   // the trend it made already shows it
  assert.match(chatHtml({ ...chat, opts: { turns: [] } }, { esc, nameOf: String, cards: [], archived: [] }), /Ask the Site Agent about this board below\./);
  assert.deepEqual([agentSource(trend.opts.agent), agentSource({ model: "claude-opus-5-5", from: [] }), agentSource(undefined)],
    ["Site Agent · deterministic brief (Claude off) · from SEN-RAW-turb", "Site Agent · Claude claude-opus-5-5 · from the board", ""]);
});
```

**Implement:**
- The answer and chat bodies scroll inside the card, and the wheel follows `canScroll`, as the other scrollable cards
  do. A chat opens scrolled to its newest turn.
- The cards are `role="group"`, labelled `answer card: Answer` and `chat card: Agent chat`. Each *Add to board* and
  each *Put on the board* entry is a real button, reachable by Tab.
- A chat card's `sigOf` doesn't change when a turn is added (its ref is empty), so `update` re-renders its thread in
  place. That keeps the ask form of Task 4.10, and any half-typed question in it.
- `nameOf` comes from Task 4.10. Until then, pass `(id) => id`.

**Browser check** (Claude off, as P-028 on an HLP-B board; asks sent from the console with `POST /ask` for now):
- "What should we check first?" adds a chat card holding the deterministic brief, its citations and its source line.
- "Chart the turbidity over the last week" (same chat) adds a 7 d trend of `SEN-RAW-turb` to the right of the chat,
  overlapping no card. The trend's frame shows "Site Agent · deterministic brief (Claude off) · from ALT-00005,
  SEN-RAW-turb, …" above its own source line. The chat's *Put on the board* button goes to it.
- "Write a report on that" adds an answer card (the doc) with the same source line.
- *Add to board* on `ALT-00005` adds a record card beside the chat. Adding it again offers no button.
- Archive the trend: the chat says `(archived)`. Restore it from History. Delete the chat card (Archive / Delete
  dialog): the trend and the doc stay.
- Tab through the chat's buttons.

**Commit:** `Boards 4.9: chat and answer cards, the agent's source line on its cards, and Add to board`

### Task 4.10: The chat card's ask form, `@agent`, drafting the conclusion, names in History; *Open on canvas* from an RCA and a project

**Files:**
- Create: `web/board-agent.js`:
  - `mountAsk(el, { board, chatId, api, esc, toast, onTurn }) → { update(board), dispose() }`, mounted at the foot of
    each chat card (ruling 34);
  - pure `asksLeftText({ left, limit })`, `noticeFor(llm)` and `madeText(made, cards)`.
- Modify: `web/board-comments.js`:
  - `mountComments` also returns `nameOf(id)`, from its `names` map;
  - the hint adds "Type @agent to ask the Site Agent.";
  - a posted comment's reply with `answer` calls a new `onTurn(answer)` option, and `askError` is toasted.
- Modify: `web/board.js`:
  - the top bar gains *+ Chat* (`data-b="chat"`) after *+ Note*. Like *+ Note*, it adds an empty chat card at the
    centre (the `centre` sizes gain `chat: [380, 420]`), and it is disabled on a closed board. It then focuses the
    new card's textarea. The add is an ordinary, undoable `add_card`;
  - `renderChat` (Task 4.9) mounts `mountAsk` under the thread, and disposes it with the card;
  - `onTurn({ chatId, made })` refetches, scrolls that chat to its newest turn, and keeps focus in its textarea.
    `madeText` is announced in the form's `aria-live` line;
  - the close form gains *Draft with the agent* (`type="button"`), which fills the textarea from
    `/conclusion-draft` and toasts "Draft from the agent: edit it, then Close board.";
  - an exported pure `archivedMeta(a, nameOf)` used by `drawHistory`;
  - the "Closed by" line uses `nameOf`;
  - `answerHtml` and `chatHtml` get `nameOf`.
- Modify: `web/app.js`: *Open on canvas* (`data-canvas`) on the RCA page (`views.rca`, by the verdict) and the project
  page (`views.project`, under the title).
- Modify: `web/styles.css`
- Test: `test/web.test.mjs`

**Interfaces:**
- **The ask form, in each chat card.**
  - Markup: `<form class="bask-form"><label class="field" for="bask-<cid>">Ask the Site Agent about this board</label>
    <textarea id="bask-<cid>" rows="2" maxlength="500">`.
  - It shows the left count (`aria-live="polite"`), the notice line, and an *Ask* button.
  - It posts `POST /api/boards/:id/ask { question, chatId }`. It reads `GET /ask` at mount and after each turn.
  - While asking, the button says "Asking…" and the form is disabled. A `role="status"` line says "The agent is
    reading the board at <level>…".
  - It is disabled on a closed board ("This board is closed; reopen it to ask.") and at 0 left.
  - A 400 for a full chat toasts the server's sentence.
  - Ctrl+Enter sends.
  - An agent turn is never put on the undo stack (ruling 29), because it isn't sent through `send`.
- Produces: `asksLeftText`:
  - `asksLeftText({ left: 28, limit: 30 }) === "28 of 30 asks left today"`;
  - `asksLeftText({ left: 0, limit: 30 }) === "No asks left today; more tomorrow."`.
- Produces: `noticeFor(true)` and `noticeFor(false)` return the two sentences of ruling 21.
- Produces: `madeText(made, cards)`:
  - `""` for none;
  - else `"Put on the board: " + made.map((id) => \`${BADGE[kind]} ${id}\`).join(", ")`, over the live cards found;
  - for example `madeText(["c8"], [{ id: "c8", kind: "trend" }]) === "Put on the board: trend c8"`.
- Produces: `archivedMeta(a, nameOf) → "archived by <name> · <YYYY-MM-DD HH:MM>[ · <reason>]"`.

**Tests first:**
```js
test("the chat card's form says how many asks are left, what leaves the site, and what a turn put on the board; History names people", async () => {
  const { asksLeftText, noticeFor, madeText } = await import("../web/board-agent.js");
  assert.equal(asksLeftText({ left: 28, limit: 30 }), "28 of 30 asks left today");
  assert.equal(asksLeftText({ left: 0, limit: 30 }), "No asks left today; more tomorrow.");
  assert.equal(noticeFor(true), "Asking sends this board's text to Claude, outside South Africa (POPIA s72).");
  assert.equal(noticeFor(false), "Claude is off here: answers come from the works' own records, and nothing leaves the site.");
  assert.deepEqual([madeText([], []), madeText(["c8", "c9"], [{ id: "c8", kind: "trend" }, { id: "c9", kind: "answer" }])], ["", "Put on the board: trend c8, answer c9"]);
  const { archivedMeta } = await import("../web/board.js");
  assert.equal(archivedMeta({ by: "P-028", at: "2026-10-14T06:00:00.000Z", reason: "done" }, (id) => ({ "P-028": "Nomsa Dlamini" })[id] ?? id), "archived by Nomsa Dlamini · 2026-10-14 06:00 · done");
  const js = await (await fetch(base + "/board.js")).text();
  assert.match(js, /data-b="chat"/);
  const app = await (await fetch(base + "/app.js")).text();
  assert.match(app, /async rca\(id\)[\s\S]*?data-canvas/);
  assert.match(app, /async project\(id\)[\s\S]*?data-canvas/);
});
```

**Browser check** (Claude off; then, only with the product owner's yes for a live key, once with Claude on):
- **The chat.** As P-028 on an HLP-B board, press *+ Chat*. An empty chat card lands at the centre with
  its textarea focused.
  - Ask "What should we check first?". The reply appears in the thread, the count reads "29 of 30 asks left today",
    and the notice is the Claude-off line.
  - Ask "Chart the turbidity over the last week". A 7 d trend lands right of the chat. "Put on the board: trend c<n>"
    is announced, and focus stays in the textarea.
  - Ask "Write a report on that". An answer card (the doc) lands.
  - Ctrl+Z undoes only P-028's own last edit (the chat card's add stays undoable; the turns are not on the stack).
- **`@agent`.** Comment "@agent is the DE bearing the cause?": the turn lands in the same chat.
- **Following live.** P-001's open tab shows the new turn and the trend within 2 s.
- **The conclusion.** Open the board menu → *Close with conclusion* → *Draft with the agent*. The textarea fills with
  the draft. Edit it and close: the "Closed by" line names Nomsa Dlamini, and every chat's form is disabled.
- **History.** It shows names, not P-ids.
- **Open on canvas.** From `#/rca/<id>` (after *Find root cause* on F07), *Open on canvas* opens a board led by the RCA
  record, with DP-2 among the records. From `#/project/PRJ-CL4`, it opens a board with the project record and a 3D card
  of CL-4.
- **Keyboard.** Tab to *+ Chat*, press Enter, type, press Ctrl+Enter, then Tab to the turn's *Put on the board* button and
  its *Add to board*.
- **Contrast.** The notice, the left count, the reply text, the agent source line and the cite underline are measured
  on white: text ≥ 4.5:1, lines ≥ 3:1.

**Commit:** `Boards 4.10: the chat card's ask form and @agent, drafting the conclusion, names in History; Open on canvas from an RCA and a project`

### Task 4.11: Browser pass, the paid eval, and the review loop

- **Browser pass.** Run every browser check above in Chrome as P-001, P-008 and P-028. Take screenshots of:
  - a chat card with three turns, and its notice and asks-left line;
  - the trend and the doc (answer card) a turn put on the board, each with its "Site Agent · …" source line;
  - an answer card with citations;
  - a drafted conclusion in the close form;
  - an RCA-led board;
  - a project-led board.
- **Clearance probe.**
  - As P-008, ask on a technician board for something only a supervisor sees: "Chart the CHL-A dosing and put
    chlorinator CHL-A on the board". The reply says `[withheld]` or that it can't find it. No card for CHL-A or its
    sensors lands, and no card, label or text on the board names CHL-A.
  - As P-028, try `/ask`, `/conclusion-draft` and `GET /ask` on a supervisor board: each is a 404.
  - As P-028, read the SSE stream while P-008 asks on a supervisor board: no event carries that board's id.
  - Raise a board with a chat card and its artifacts. P-028's open tab leaves it, and `documents` as P-028 no longer
    finds its notes.
  - From the console, as P-028, try `POST /ops` with `{ op: "agent_turn", … }` and with an `add_card` whose `opts`
    carry `turns` or `agent`. The first is refused with "an agent turn is made by asking the agent"; the others land
    with neither.
- **Delete probe.**
  - Delete a chat card (Delete for good). Search the saved state file for its questions and replies: none is found.
    The cards it made are still on the board.
  - Delete a board that has chat turns, artifacts, an `@agent` comment and a conclusion. Search the saved state file
    for every question, reply and doc text: none is found.
- **One live artifact request** (only with the product owner's yes for a live key, in the same session as the paid
  eval). Ask "Put a week of DE vibration and the spec of HLP-B on the board". A trend and a spec card land, each
  saying "Site Agent · Claude <model> · from …". Record the result in the ledger.
- **The paid eval (ruling 18).** Ask the product owner: "Run the Claude eval on B1 and B2? It calls the API and costs
  money." Only on an explicit yes, run `node scripts/kg/eval-claude.mjs --only B1,B2 --out
  .superpowers/sdd/2026-11-19-industrial-canvas/eval-b.json`. Record the totals in the ledger. A miss is fixed
  test-first like a review finding. On a no, record "paid eval not run (no go-ahead)".
- **Full suite:** `node --test`, run with the API env vars unset. All pass, with no network call to Anthropic.
- **The phase review loop.** A fresh reviewer each round. Fix Critical and Important findings test-first. Record minors
  in the ledger (`.superpowers/sdd/2026-11-19-industrial-canvas/progress.md`). Repeat until PASS.

---

## Phase 5 — detailed tasks

**Goal:** From a card on a board, a member can *Raise issue* or *Draft work order* about what the card shows: on a
sheet or CAD card, the tag selected on it. Both go through the existing `raise_issue` and `create_work_order` actions,
as the person. The result is added to the board as a `record` card when everyone on the board may see it. Nothing else
acts from the board (§2 non-goals): no setpoints, permits, dose changes or anything else.

**Architecture:**
- **Route.** `src/server.mjs` adds `POST /api/boards/:id/act`, a thin route on the assess route's pattern. It runs the
  action through `actions.invoke` as the person. Then, in the same request, it adds the record card through the
  person's own `update_board` `add_card`.
- **Model.** No change to `src/boards.mjs` or `src/actions.mjs`. A `record` card is one a member may add from *+ Record*,
  and `checkCard` already refuses a ref above the board's level, a private one, or a person's data.
- **Page.** `web/board.js` gains a *Raise…* button on each card that refers to objects. It opens one small dialog
  (`#bact`), filled in by a pure helper `actDraft(p)`.

**Spec:** §2 (the goal; the non-goal "acting from the board beyond raise issue and draft work order"; the anti-goal of
a side door around approvals), §5 item 3, §6.4, §6.6 (tag selection's *Raise issue* and *Draft work order*), §6.9,
§7 item 5.

**Rulings (where the spec is silent):**
1. **Who may act.** Any member who can see the board, and who could run the action outside the board. Anyone else gets
   the board routes' 404, `"This board was deleted, or you can no longer see it."`. The action's own rules apply
   unchanged: its `minClearance`, `validate` (every named object visible to the person, of the right type) and its
   required params. The route never widens them. Only `raise_issue` and `create_work_order` are accepted; any other
   `action` is `400 "a board raises an issue or drafts a work order, nothing else"`.
2. **It runs as the person, with their real clearance**, through `actions.invoke({ action, params, actor: v })`. So the
   Decision, the audit line and any refusal are exactly as from `/api/actions`. It is never capped at the board's
   level: the level limits only what goes on the board (ruling 3). For a person, the action service applies both
   actions at once (`invoke` makes a Proposal only for an agent), so there is no Proposal to put on a board. The route
   always acts as a person (`v`), and agent board actions stay out (phase 4, ruling 1).
3. **The record card.** Once the action is done, the server adds `{ kind: "record", ref: { ids: [<new id>] } }` in the
   same request. It is the person's own `update_board` `add_card`: the op *+ Record* sends, with the same `checkCard`
   at the board's level. It is placed by `freeSpot` just right of the card it was raised from (`from`, a card id), or
   at the board's corner.
   - If the new Issue or WorkOrder is not visible at the board's level (`neededLevel` above `minClearance`: say, a
     manager drafting on CHL-A from a technician board), it is **still made but not put on the board**. The update is
     not even tried, so no refused line is written either. The reply's `note` says so in plain words:
     `"<id> is made, but it needs <level> clearance and this board is <level>, so it is not on the board."`
   - Any other refused add (the 200-card cap) is also made and not carded:
     `"<id> is made, but it is not on the board: <reason>"`.
   - Nothing about an uncarded result reaches the board: no card, no new version, no SSE event for the board, and
     nothing in History. The Issue or WorkOrder's own upsert event, Decision and audit line are pruned by the ordinary
     per-viewer rules, as from any screen.
4. **The new record never names the board.** No `source`, evidence or link on the Issue or WorkOrder points at the
   board. A board can later be raised or deleted, and its id must not outlive it in a record below it (the phase-2
   lesson). The link runs the other way: the card's `Board -ABOUT->` link (phase 4, ruling 12) lets "Boards about this"
   find the board from the record, at the reader's level.
5. **Only these fields are read from the request:** `action`, `title`, `assetId`, `priority` (work order only) and
   `from`.
   - `title` is text of 1 to 200 characters after trimming, else `400 "a title is 1 to 200 characters"`.
   - `priority` is `P1`–`P4` (the action's own default `P3`), else `400 "priority is P1, P2, P3 or P4"`.
   - `assetId` is optional for an issue and required for a work order, as the action already says
     (`missing params: assetId`, 400). An asset the person can't see is the action's own `assetId <id> not found`
     (404).
   - `audience`, `evidence`, `kind`, `source` and the rest are never passed, so a board can't make a record private to
     named people or point it at anything.
6. **Pre-fill, and no agent.** `actDraft(p)` fills the dialog from the card, using the object reply
   (`/api/objects/:id?level=<board>`):
   - the asset is the object itself (an Asset); the asset installed at it (a Position, via `subjectId`, and a
     placement via its position, as Assess does); or the object's `assetId` (a Sensor, Alert, WorkOrder, Issue or RCA
     draft);
   - the title is the object's own `title` (an alert, a work order), else `<tag or name>: `.
   - The choices are the card's refs. On a sheet or CAD card, the tag selected on it comes first.
   - The person picks *Raise issue* or *Draft work order*, the object (when the card shows several), the title and,
     for a work order, the priority. Then they submit.
   - No agent drafts it: agent board actions stay out (phase 4, ruling 1).
7. **A closed board refuses**, as every board edit does: `409 "<id> is closed; reopen it to edit"`. This is checked
   before the action runs, so nothing is made. The *Raise…* buttons are disabled on a closed board.
8. **Undo.** The card is server-made, so it is not on the undo stack, like an assessment or an agent turn. Undo never
   cancels the Issue or WorkOrder. Nor does archiving or deleting its card, which removes only the card: the record
   stays, and is closed where issues and work orders are worked. The dialog says so in one line.
9. **The reply** is the board as the person sees it, plus `made` (the new id), `cardId` (or `null`) and `note` (or
   `null`). The page shows `note`, or else `"<id> raised and added to the board"` or `"<id> drafted and added to the
   board"`, and focuses the new card.
10. **The board has no tag side panel.** On a board, `selectTag` highlights the tag on every drawing card and in the
    live 3D view. So the tag's *Raise issue* and *Draft work order* (§6.6) are on the drawing card's *Raise…* button,
    whose first choice is the selected tag. No new panel is added, and the 7-item menu is untouched.

## Global Constraints (phase 5)

- Zero new dependencies; `node --test`; vanilla ES modules, no build; the 7-item menu is unchanged.
- Every new or touched test file deletes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `WWOS_LLM` and
  `WWOS_LLM_PROVIDER` at its top. No test calls the API.
- **Never widen clearance.** The action runs at the person's own clearance, under its own rules. The card lands only
  when the board's level sees the record. Nothing above the board's level reaches the board, its reply to other
  members, its History or SSE.
- **Removal** of the record card is the ordinary card removal: Archive (the default) or Delete for good.
- **Refusal wording is pinned:**
  - `"a board raises an issue or drafts a work order, nothing else"` → 400;
  - `"a title is 1 to 200 characters"` → 400;
  - `"priority is P1, P2, P3 or P4"` → 400;
  - `"This board was deleted, or you can no longer see it."` → 404;
  - `"<id> is closed; reopen it to edit"` → 409.
- **Look and access:** the dialog uses `.board-dlg` and its fields. Every control is keyboard-usable. Text reaches the
  DOM only through `esc()` or `textContent`.

## Review Focus (phase 5)

1. **A manager on a technician board** drafts a work order on CHL-A (`assetId: "AST-50676"`). Expected:
   - the WorkOrder is made;
   - the board's version is unchanged, and no card names the WorkOrder;
   - P-028's view of the board, its History and its SSE stream carry nothing of it.
2. **A technician below a supervisor board** gets a 404 from `/act`, and no Issue is made.
3. **A forged request** with `action: "request_setpoint_change"` or `"update_board"`, or with `audience` or `source` in
   the body, makes nothing beyond what rulings 1 and 5 allow.

### Task 5.1: The route — `POST /api/boards/:id/act`

**Files:**
- Modify: `src/server.mjs`: the route, beside `/assess`. It imports `freeSpot` and `neededLevel` from `./boards.mjs`.
- Test: `test/board-acting.test.mjs` (new). It deletes the API env vars at its top and copies `call` and `post` from
  `test/boards-api.test.mjs`.

**Interface:** `POST /api/boards/:id/act { action, title, assetId?, priority?, from? }` →
`{ ...board, made, cardId, note }`.

**Tests first:**
```js
test("a technician raises an issue on an asset card of a technician board: made as them, carded beside it", async () => {
  const b = (await post("/api/boards", { originId: "AST-85704" }, "P-028")).json, from = b.cards[1];
  const r = await post(`/api/boards/${b.id}/act`, { action: "raise_issue", title: "HLP-B: DE bearing noisy", assetId: "AST-85704", from: from.id }, "P-028");
  const iss = sys.ont.get(r.json.made), card = r.json.cards.find((c) => c.id === r.json.cardId);
  assert.deepEqual([r.status, iss.type, iss.raisedBy, iss.assetId, iss.audience, card.kind, card.ref.ids, r.json.note, r.json.version], [200, "Issue", "P-028", "AST-85704", null, "record", [iss.id], null, 2]);
  assert.ok(card.x >= from.x + from.w);
});
test("a work order drafted with a priority; a closed board refuses and makes nothing", async () => { /* P1 kept; close; 409; WorkOrder count unchanged */ });
test("a result above the board's level is made but not carded, and the person is told", async () => {
  /* P-001 on a technician board: create_work_order on AST-50676. The WorkOrder exists; board version 1, and no card
     names it; note = "<id> is made, but it needs supervisor clearance and this board is technician, so it is not on
     the board."; P-028's GET of the board holds nothing of it; no update_board audit line for the board. */
});
test("a viewer below the board's level gets 404 and nothing is made", async () => { /* P-008's supervisor board; P-028 */ });
test("only the two actions, only the listed fields", async () => { /* 400 for another action; audience and source ignored */ });
```

**Run:** `node --test test/board-acting.test.mjs test/boards-api.test.mjs`.

**Commit:** `Boards 5.1: raise an issue or draft a work order from a board, as the person; carded only at the board's level`

### Task 5.2: The page — *Raise…* on a card, the dialog, `actDraft`

**Files:**
- Modify: `web/board.js`:
  - `export const actDraft = (p) => …` (ruling 6);
  - a *Raise…* button on `record`, `spec`, `model3d`, `trend`, `sheet`, `cad`, `figure` and `assessment` cards,
    disabled on a closed board;
  - the `#bact` dialog: What (Raise issue / Draft work order), About, Title, Priority (work order only), the undo line,
    and the buttons Submit and Cancel. Escape cancels: `returnValue` is reset and `onclose` runs once, as in `#brm`.
- Test: `test/board-acting.test.mjs` gains the pure-helper test:
```js
test("actDraft: an asset is itself; an alert or sensor its assetId; a position its installed asset; the title is the record's own", () => {
  assert.deepEqual(actDraft({ object: { id: "AST-1", type: "Asset", positionTag: "HLP-B" }, links: [] }), { assetId: "AST-1", title: "HLP-B: ", label: "HLP-B" });
  /* Alert { assetId, title } -> that asset and title; Sensor -> its assetId; Position with INSTALLED_AT in -> that asset; Structure -> null */
});
```

**Commit:** `Boards 5.2: Raise… on a card opens the issue / work-order dialog, pre-filled from the card`

### Task 5.3: Browser pass and review

- **As P-028 on an HLP-B board:** *Raise…* on the 3D card, then *Raise issue*: the record card lands beside it. On the
  sheet card, select a tag, then *Raise…*: the tag is the first choice.
- **As P-001 on the same board:** a CHL-A tag isn't offered, because the sheet is drawn at the board's level. From the
  console, an `/act` on AST-50676 returns the note and lands no card.
- **Then:** the full suite (`node --test`, API env vars unset), and a fresh reviewer each round until PASS. Minors go
  in the ledger.
