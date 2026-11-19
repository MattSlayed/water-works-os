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
- **Phase 3, people (§6.6):**
  - `BoardComment` with `comment_on_board`, `archive_comment` and `delete_comment`; @mention autocomplete limited to
    the board's level, and `notify`.
  - Presence heartbeat and avatars, boardroom mode, the `figure` card, arrows, undo/redo, and a captured still for
    inactive 3D cards. (Close with conclusion and Delete board moved to phase 2.)
- **Phase 4, agent (§6.7):**
  - `/api/boards/:id/ask` with the board as context, capped at the board's level, and the 30-per-person cap.
  - `answer` cards with Add to board, and the agent drafting a conclusion.
  - `documents` searching board conclusions, comments and notes; a line in the Site Agent prompt; two eval questions.
  - Pre-fill from an RCA draft and a project (deferred from phase 2), and per-card `Board -ABOUT->` links with an
    ontology `unlink`, so `neighbors` finds boards by their cards.
- **Phase 5, acting (§2):** *Raise issue* and *Draft work order* on a card, via `raise_issue` / `create_work_order`,
  with the result added as a `record` card.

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
