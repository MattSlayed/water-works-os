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
