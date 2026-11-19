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

- **Phase 2, boards core (spec §6.2–6.6, 6.9):**
  - `src/boards.mjs`: the Board model, the default level, and operation merging.
  - Actions `create_board`, `update_board`, `close_board`, `reopen_board`, `delete_board` in `src/actions.mjs`.
  - The `/api/boards` routes, and pre-fill by origin type.
  - The `#/board/:id` page in a new `web/board.js`: pan/zoom surface; `sheet`, `model3d`, `trend`, `record` and
    `note` cards; archive, restore and delete with History; live refresh via SSE; "Open on canvas" in the drawer
    panel; and "Boards about this" on records.
- **Phase 3, people (§6.6):**
  - `BoardComment` with `comment_on_board`, `archive_comment` and `delete_comment`; @mention autocomplete limited to
    the board's level, and `notify`.
  - Presence heartbeat and avatars, boardroom mode, the `figure` card, arrows, and Close with conclusion.
- **Phase 4, agent (§6.7):**
  - `/api/boards/:id/ask` with the board as context, capped at the board's level, and the 30-per-person cap.
  - `answer` cards with Add to board, and the agent drafting a conclusion.
  - `documents` searching board conclusions, comments and notes; a line in the Site Agent prompt; two eval questions.
- **Phase 5, acting (§2):** *Raise issue* and *Draft work order* on a card, via `raise_issue` / `create_work_order`,
  with the result added as a `record` card.
