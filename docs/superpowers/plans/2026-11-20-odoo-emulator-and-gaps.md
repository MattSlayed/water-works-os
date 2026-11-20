# Riverbend Odoo emulator and the 16 gaps: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Approved plan:** `~/.claude/plans/you-are-an-experienced-serene-lagoon.md` (phases A to F).
**Gap report:** `docs/superpowers/reports/2026-11-20-artisan-maintenance-story.md` (G1–G16).

**Tech stack:** Node 22, zero dependencies, `node --test`, vanilla ES modules, no build step.

## Phase A1 — Riverbend Odoo emulator

**Goal:** a stand-alone, Odoo-shaped CMMS/ERP service for Riverbend on its own port, speaking Odoo's external
JSON-RPC API, with 18 months of deterministic plant history (2025-04-15 → 2026-10-14). It is a superset of the
WaterOS seed and holds the planted events that the year-on analysis (phase F) measures. Phase A2 (the WaterOS
connector and sync) is built next, by another agent, against this service.

Everything lives under `emulators/odoo/`. Nothing in `src/`, `web/`, the seed or the existing tests changes.

### Rulings

1. **The emulator is a separate system.** It imports nothing from `src/`. The WaterOS people (45), assets (33) and
   work orders (44) it must match are frozen tables in `emulators/odoo/generate.mjs`, copied from
   `createSystem({ seed: 7 })`. The generator test cross-checks them against a live WaterOS system, so drift fails.
   It has its own copy of mulberry32, default seed 11.
2. **Data is generated in memory at server start.** No `data.json` cache, because generation is well under 2 s.
3. **Odoo value conventions.**
   - Datetimes are UTC strings `YYYY-MM-DD HH:MM:SS`; dates are `YYYY-MM-DD`.
   - Empty values read as `false`.
   - A many2one is stored as an id and read as `[id, display_name]`.
   - one2many and many2many fields are id lists.
   - Free-form structures (readings, BOM lines, isolations) are `json` fields.
4. **Users and keys.**
   - `res.users` uid 2 is `admin` (manager access), as in Odoo.
   - Every employee has a user whose login is the lower-case WaterOS person id (`p-028`), with `x_access` = their
     WaterOS clearance.
   - The retired millwright's user is inactive and cannot authenticate.
   - API key = the first 32 hex characters of `sha256("<secret>:<login>")`. The secret is `ODOO_EMU_SECRET`,
     default `riverbend-emulator`.
   - `node emulators/odoo/server.mjs --keys` prints every login and key. The server never logs keys or request bodies.
5. **Record rules** use the WaterOS clearance order (technician < operator < supervisor < engineer < manager).
   - Model-level minimums: `x_hse.event` and `purchase.order` / `purchase.order.line` need supervisor.
   - Record-level: an optional `x_min_access` on any record. A hidden record is absent from search; `read` or
     `write` on it raises AccessError.
   - `hr.employee` private fields (`private_phone`, `private_email`, `birthday`, `emergency_contact`,
     `emergency_phone`) need supervisor. Below that, they are left out of default reads, and naming one in
     `fields` or in a domain raises AccessError.
   - Create and write follow the same rules as read, then the write rules (ruling 18).
   - Archived records (`active=false`) are left out of `search_read` and `search_count` unless
     `context.active_test` is false or the domain names `active`. `read` by id still returns them.
6. **Methods:** only the six in scope: `search_read`, `read`, `search_count`, `fields_get`, `create` and `write`.
   - Domains support `= != in not-in like ilike not-like not-ilike =like =ilike < <= > >=` and prefix `& | !`, with an
     implicit `&`. In the like family `%` and `_` are wildcards and `\` escapes the next character, as in Postgres;
     `like`/`ilike` wrap the value in `%`, `=like`/`=ilike` don't, and the negative ones also match empty values. Odoo's
     `(1, '=', 1)` and `(0, '=', 1)` leaves are TRUE and FALSE.
   - A negative `limit` or `offset` is a ValueError. `display_name` reads on every model and works in domains and `order`.
   - x2many writes take a plain id list or the commands `(6, 0, ids)`, `(4, id)`, `(3, id)` and `(5,)`.
   - Service, method, model and field names are looked up as own properties; `__proto__`, `constructor`, `toString`
     and the like are invalid field names.
   - On a many2one, `=` and `in` compare ids, and `like`/`ilike` compare the display name. Given a name (a string, or a
     list of strings), `=`, `!=`, `in` and `not in` compare the display name: Odoo's name search.
   - On an id list, `=` and `in` mean "contains" (by id, or by display name given strings), `= False` means empty and
     `!= False` non-empty, and the like family matches any linked record's display name.
   - Not supported: `search`, `unlink`, `name_search`, dotted paths and `child_of`. Each raises a clear error.
7. **`maintenance.request.name` is the work-order reference.**
   - All 44 WaterOS work orders appear under their own ids (`WO-26001`…`WO-26044`), with WaterOS's asset,
     assignee, dates and hours. EXE-H01…H06's readings are their as-found values.
   - Emulator-only requests are `MR/2025/0001`-style.
   - The short title is `x_subject`.
8. **Stock codes are unique per real item.**
   - The pump family keeps `STK-41xx`, so the gap report's STK-4108 (sleeve) and STK-4112 (wear ring) stay true.
   - Blowers move to `STK-42xx`, dosing pumps to `43xx`, clarifier drives to `44xx`, valves to `45xx` and
     consumables to `46xx`.
   - `x_wwos_erp_no` lists the old WaterOS code(s) for each product. For example, the blower relief valve
     STK-4208 lists `STK-4108`.
9. **Readings are keyed by the WaterOS Spec key:**
   - the bands: `diametral-clearance`, `sleeve-od`, `de-bore-diameter`, `belt-deflection` and `service-life`;
   - running readings: `de-vibration` and `de-bearing-temperature`;
   - valve readings: `stroke-time` and `seat-leakage`.

   So the sync maps straight onto `SPC-<tag>-<key>`.
10. **Stock is simulated move by move, in time order.**
    - Parts are issued at job start.
    - Planned work is kitted ahead (ruling 21). A breakdown short of parts waits for the open order if it lands first,
      otherwise raises an emergency PO, and the issue waits for the receipt, extending the job and its downtime.
    - Reorder points raise normal POs, some of which arrive late.
    - The planted stock-out is a cycle-count adjustment (bin found empty) followed by the shortage path.
    - `stock.quant` equals the sum of done moves, and reservations equal the sum of assigned moves.
11. **The HSC 350-500 BOM is corrected:** 2 wear rings, 2 shaft sleeves and 2 mechanical seals per pump.
    - SOP rev D puts the running readings before the permit and isolation, and says "lift the upper casing".
    - SOP rev C (the WaterOS text) is kept as a superseded document.
12. **Permits** are `PTW-1001` upwards. WaterOS's open `PTW-0412` (RWP-C) is included as it is.
13. **The 46th employee is Johan Coetzee**, senior millwright, hired 1991, retired 2026-02-27, `active=false`,
    `x_wwos_person=false`.
14. **Valves:** the 48 filter valves are equipment with `x_tag` = the plant tag (`15AA01-outlet`) and
    `x_wwos_valve` = the plant id (`PM-RB-A:VLV-15AA01-outlet`).
    - `AST-SMP-RAW` has no position tag, so its `x_tag` is `SMP-RAW`.
15. **"Now" is 2026-10-14 end of day.** Requests scheduled after that are open (Approved or Planned). Superset WO-26043
    stays open, and WO-26044 stays in progress.
16. **Planted events carry `x_planted`** with a stable key on every record that makes them up (requests, permits,
    POs, HSE events, employees). Keys:
    - `sleeve_stockout_midstrip`
    - `wrong_wear_ring_qty`
    - `loto_near_miss_flush`
    - `repeat_seal_blocked_flush`
    - `millwright_retires`
    - `permit_waits`
    - `lifting_near_miss`
    - `over_band_ring_left`
    - `valve_actuator_no_spare`
    - `competency_lapse_late`
17. **Simplifications from stock Odoo**, each documented here so the sync doesn't expect more.
    - A product has one supplier (`seller_id`), not a `product.supplierinfo` list.
    - A document's text is `x_body`, not an attachment.
    - Isolation lists are `x_points` (json) on an `ISOLATION` document per equipment.
    - SOP rev D also carries `x_steps` (json) in the WaterOS Procedure step shape, so phase A2 can propose it as
      Procedure v4.
    - Investigation reports are an extra `x_kind` (`INVESTIGATION`), held at supervisor level with `x_min_access`.

Added after review round 1 (2026-11-20):

18. **Write rules** (Odoo's model access rights, by WaterOS clearance). Every written field first passes the read
    check of ruling 5, so a private or unknown field is refused.
    - `maintenance.request`: technician and up may create and write. Below supervisor only the work fields: `name`,
      `x_subject`, `description`, `equipment_id`, `maintenance_type`, `priority`, `request_date`, `x_requested_at`,
      `stage_id`, `duration`, `x_tech_notes`, `x_as_found`, `x_as_left`, `x_failure_code`, `x_root_cause`, `x_started_at`,
      `x_done_at`, `close_date`, `x_parts_used`. Assignment and scheduling are a supervisor's.
    - `stock.move`: technician and up may create a goods issue (out of a bin, never into one, and without
      `purchase_line_id` or `price_unit`). Writing a move needs supervisor.
    - `x_permit`: supervisor and up.
    - Every other model (users, employees, documents, quants, POs, equipment, HSE…) is the manager's.
    - Read-only for everyone, managers included: `id`, `display_name`, `create_date`, `write_date` and `x_planted`.
19. **`x_planted` is the phase F answer key.** Readable (the year-on grader reads it), never writable.
20. **Pump work types.** A job that lifts the upper casing is `pump_overhaul`: WaterOS's EXE-H01…H06 work orders
    (WO-26018/19/22/05/08/09, preventive or corrective), the generated annual overhauls and the planted ones. WaterOS's
    other pump PMs are `pump_insp` (running readings, coupling and alignment, under a permit, no lift).
    - Generated overhauls are at least 330 days apart, keep 45 days clear of every WaterOS work order on the pump and
      330 days clear of every fixed casing lift, and take 8–12 h, above SOP rev D's 385 minutes of steps.
    - WO-26009 (EXE-H06) keeps WaterOS's 6 h, below SOP rev D's 6.4 h: WaterOS is the source of its hours.
    - On a split-case pump the seal and ring jobs (`pump_seal`, `pump_ring2`, `pump_ringfail`) lift the upper casing too.
      Every casing lift issues the lift kit: a mechanical seal (at least 1), a casing gasket, an O-ring kit and
      anti-seize. So every lift renews the seals.
    - The 330 days count from every other lift on the pump: WaterOS's EXE work orders, the planted lifts (WO-26042 is
      HLP-B's third) and generated seal jobs. A generated breakdown within 330 days of a lift is not a seal failure,
      because the seals are new. So at seed 11 every seal job is a planted one or WO-26042 (round 2).
21. **Parts.** Every job except an unplanted breakdown is kitted ahead: if the projected stock at the job's start is
    short, a normal PO (late 0) is placed to land 3 days before. A generated PM that still can't be kitted moves to the
    kit's arrival, so no preventive job waits for parts. Planted jobs, permit-wait jobs included, wait only where their
    story is a stock-out (the mid-strip sleeve, the valve actuator). An unplanted breakdown that waits says why in its
    notes, naming the PO. `stock.move` create/write keeps `stock.quant`: an assigned move out of a bin reserves, a done
    move moves the quantity (a new bin gets a quant). A move's `product_uom_qty` is above 0 and its `quantity` is never
    negative, at every access level. A move needs `product_id`, `location_id` and `location_dest_id`. A done move can't
    be cancelled: that raises a UserError, as in Odoo (make a return).
22. **Dates and the clock.** Every generated record has `create_date` and `write_date`: its first and last datetime
    up to "now" (`START 00:00:00` when it has none). The dataset carries `now` = `2026-10-14 23:59:59`; the store's
    clock starts there and moves one second per create or write, so later writes always have a later `write_date`.
    A quant that a move creates or changes takes that write's time as its `create_date` / `write_date`.
23. **Competency lapses keep people off the matching work**, except the planted `competency_lapse_late`:
    P-029's millwright trade (2026-09-30) from all work, P-033's rigging (2026-06-15) from casing lifts and P-034's LOTO
    (2026-07-31) from permit work. A generated job that lands on a lapsed person goes to another of the same trade.
24. **Inherited WaterOS assignments are kept**, so electricians, instrument technicians and fitters hold pump work orders
    (electrical and instrumentation: WO-26008, 26012, 26016, 26017, 26021, 26035, 26038; fitters: WO-26005, 26024, 26031,
    26037). Phase F must not attribute results by trade.
25. **WaterOS's issues and notes line up with the planted jobs.**
    - The HLP-C stock-out is assigned to P-031 (KN-H03's author); its note says it was stripped with P-030, who raised
      ISS-H01.
    - The lifting near-miss is KN-H04's RWP-A lift on 2026-05-21 by P-029. ISS-H02 (RWP-B, 2026-08-14, P-029) follows
      the RWP-B overhaul WO-26018, whose note records P-029 rigging over the motor end and SOP step 6 still being wrong.
    - The wrong-ring overhaul issued 1 ring because the kit was picked from the BOM line (1 off), with more on the
      shelf; the mid-strip note gives the same number as the cycle count.
26. **Accepted, as in Odoo:** a technician sees PO-line prices through `stock.move` (`price_unit`, the
    `purchase_line_id` name); `fields_get` ignores `allfields`; a many2one orders by id, not by its display name.

Added after review round 2 (2026-11-20):

27. **Values are checked on create and write**, at every access level, with a ValidationError as in Odoo.
    - Each type takes its own kind of value. `char`/`text` take a string, `integer`/`float` a finite number, `boolean`
      a boolean, `date`/`datetime` a `YYYY-MM-DD[ HH:MM:SS]` string, `many2one` an integer id, and `selection` one of
      its values. `json` takes anything. `false` empties any field.
    - Selections declared: `maintenance.request` `maintenance_type` and `priority`, `stock.move` `state`, and `x_permit`
      `kind` and `state`. `fields_get` lists their values.
    - Required: `maintenance.request.name`, and `stock.move` `product_id`, `location_id` and `location_dest_id`.
28. **Confined space.** Only the filter inspections (`filter_pm`) are confined-space work, and only holders of the
    certificate do them (the fitters and P-042). A clarifier drive repair (`clar_cm`) is under a general permit.
29. **Planted stories don't overlap.** The 7 `permit_waits` jobs are on equipment that no other planted story uses. No
    generated breakdown falls within 75 days of a planted lift, so HLP-B's seal jobs are exactly the 3 planted ones.
    The `competency_lapse_late` permits carry the key, as do its requests and HSE event.

### Tasks

- [x] **A1.1 Store** (`emulators/odoo/store.mjs`). `createStore(data)` provides `searchRead`, `read`, `searchCount`,
  `fieldsGet`, `create` and `write`, with the domain evaluator and record rules.
  Tests (`test/odoo-emulator.test.mjs`):
  - every operator, including Polish `&`, `|` and `!` and the implicit `&`;
  - many2one by id, and many2one read as `[id, name]`;
  - `limit`, `offset` and `order`;
  - `fields_get` types;
  - create/write round trip;
  - `x_min_access` hiding a record;
  - private fields: omitted, or an AccessError.
- [x] **A1.2 Server** (`emulators/odoo/server.mjs`). `createOdooServer(data)`, `POST /jsonrpc`, `common.version` and
  `authenticate`, and `object.execute_kw`. Errors use Odoo's shape. It also provides `--keys` and a port argument.
  Tests, over HTTP on port 0:
  - authenticate;
  - a bad key gives `false`, and an error on `execute_kw`;
  - a wrong db;
  - search_read;
  - a technician can't read `x_hse.event` or private fields;
  - create/write;
  - an unknown method.
- [x] **A1.3 Generator** (`emulators/odoo/generate.mjs`). `generateOdoo(seed = 11)` builds every model listed in the
  approved plan. Tests (`test/odoo-generate.test.mjs`):
  - same seed, same hash;
  - the 18-month span;
  - 45 + 1 employees matching WaterOS ids and names;
  - every WaterOS asset and all 48 valves by tag;
  - unique `default_code`;
  - quant = the sum of moves, never negative in time order;
  - monotonic stage timelines;
  - the superset jobs with their readings;
  - every planted key;
  - SOP rev D content (readings before isolation, "upper casing") and the BOM's 2 wear rings;
  - size and time bounds.
- [x] **A1.5 Review round 1** (rulings 18–26): write rules, own-property lookups, fuller domains, x2many commands,
  `create_date`/`write_date`, `active_test`, quant-keeping moves; overhauls vs inspections, kits ahead, lapses, the
  issue/note alignment. Tests: a technician key refused over HTTP (escalation, deactivating admin, private fields,
  SOP body, quants, `x_planted`); live drift of every WaterOS work order, EXE reading and competency.
- [x] **A1.6 Review round 2** (rulings 20, 21, 27–29): positive move quantities, required locations, no cancelling a
  done move, value types and required fields, like escapes, `display_name` and names in domains, quant dates; HLP-B's
  fourth seal job and permit waits off planted pumps, confined-space permits to certificate holders, the lift kit on
  every lift and overhaul spacing from every lift, the lapse permits tagged. Tests: negative and string quantities,
  a missing destination and cancelling a done move refused over HTTP; the domain and type cases; the four data
  findings checked over the whole dataset.
- [x] **A1.4 Full suite** green (983 tests before this phase plus the new ones), with no change outside
  `emulators/odoo/`, `test/odoo-*.test.mjs` and this plan.

**Outcome (2026-11-20):**
- Suite: 1006 tests, all passing (983 before plus 23 new).
- Dataset at seed 11: 0.94 MB of JSON, built in about 50 ms. Main counts:
  - 325 maintenance requests;
  - 375 stock moves;
  - 82 purchase orders;
  - 185 permits;
  - 13 HSE events;
  - 112 documents;
  - 46 employees;
  - 81 equipment.
- After review round 1: 1.05 MB, about 50 ms; 322 maintenance requests (MR numbers renumbered, last MR/2026/0278),
  367 stock moves, 80 purchase orders (2 emergency, both planted), 185 permits, 13 HSE events, 112 documents.
- After review round 2: 1.03 MB, about 60 ms; 318 maintenance requests (last MR/2026/0274, 233 with as-found readings),
  350 stock moves, 77 purchase orders (2 emergency, both planted), 182 permits (12 confined-space), 13 HSE events,
  112 documents, 34 quants.

## Phase A2 — WaterOS ↔ Odoo

**Goal:** WaterOS reads the Riverbend Odoo emulator (or a real Odoo with the same models) at start, one way, into
ontology objects with `source: "ODOO"` provenance, and writes back only what WaterOS itself made: new work orders,
their close, and part reservations. Without `WWOS_ODOO_URL` nothing changes.

New files: `src/connectors/odoo.mjs`, `src/odoo-sync.mjs`, `test/odoo-connector.test.mjs`, `test/odoo-sync.test.mjs`.
Small edits:
- `src/state.mjs`: untracked writes.
- `src/connectors/index.mjs` and `src/agents.mjs`: the `erp.stockItems` and `cmms` reads.
- `src/server.mjs`: boot.
- `src/actions.mjs`: a proposed step may say it is not intrusive.

`emulators/odoo/` is not touched.

### Rulings

1. **Client.** `connectOdoo({ url, db, login, key, timeoutMs = 10000 })` speaks Odoo's external JSON-RPC
   (`common.authenticate`, then `object.execute_kw`).
   - An Odoo error becomes an `Error` named `OdooError` carrying Odoo's exception name and message.
   - The key is never put in a message or a log line; any echo of it is redacted.
   - `searchRead` pages by `id` in pages of 200 and always names its fields, so `hr.employee` private fields are never
     fetched.
2. **Boot.**
   - `WWOS_ODOO_URL` turns the sync on. `WWOS_ODOO_DB` defaults to `riverbend`.
   - The service account is `WWOS_ODOO_LOGIN`, default `admin`. The sync reads as an integration user with full
     access, and WaterOS applies its own clearance afterwards.
   - The key is `WWOS_ODOO_KEY`. Only for a loopback URL (`localhost`, `127.0.0.1`, `::1`) is it derived by the
     emulator's documented scheme (A1 ruling 4).
   - The sync runs after `createSystem` and before the start-of-shift agents.
   - Any failure logs one line (no key) and the server starts as today. With no URL, no code path changes.
   - The emulator import that derives a loopback key sits inside that guard: the image ships no `emulators/` folder, so
     there it fails in one line instead of crashing the boot (review round 1, I2).
   - A URL's user and password are dropped before use: the URL is parsed with `new URL()` (a raw `@` or a space in
     the password included) and used without them, since Odoo authenticates by key, so no message can echo them. A
     URL that does not parse turns the sync off in one line (review round 1; round 2, M4).
   - The client authenticates once per connection; concurrent calls share the one `authenticate` (review round 1).
3. **One way, and Odoo never overwrites WaterOS.**
   - An object WaterOS changed after the seed (an id in the change tracker) is never touched.
   - A seed object that Odoo also holds is only filled in: a field is added when WaterOS has none.
   - An object the sync made is updated field by field when Odoo's record changed.
   - The exception is a Competency expiry, where Odoo (HR) is the system of record.
   - An object the sync made that WaterOS then removed stays removed: the sync does not make it again at the next
     start (review round 2, M7).
4. **Provenance.** `{ source: "ODOO", source_uri: "odoo://<model>/<id>", source_version }`.
   - `source_version` is `write_date` when the record has one. The emulator has none, so it falls back to the first 12
     hex characters of a sha256 of the record.
   - A sync-filled seed object keeps its seed provenance.
5. **Sync writes are not saved state.** They are redone at every start, so `trackChanges` ignores writes made inside
   `changes.untracked(fn)`.
   - A later change by a person or an agent to a synced object is tracked and saved as usual. Its fields are then
     WaterOS's, but the sync still lays its own links to it (review round 1, I1).
   - On a restart with saved state, a saved link whose far end the sync makes waits in the tracker (and is saved again
     meanwhile) until the sync has run, then is laid, tracked (review round 1, I1).
   - The SOP suggestions (ruling 13) are real WaterOS objects people answer, so they are tracked. They carry Odoo's
     provenance (`odoo://documents.document/<id>`), as the integration made them (review round 2, M8).
6. **Idempotent.** A second sync emits no ontology event and returns `changed: 0`. Records deleted in Odoo are not
   removed (the emulator has no unlink); that is left for a later phase.
7. **Work orders.** `maintenance.request` maps to `WorkOrder`.
   - Ids: the 44 seeded requests keep their `WO-260xx` ids. Every other name becomes `WO-` + the name with `/` → `-`
     (`MR/2025/0001` → `WO-MR-2025-0001`).
   - Fields: `assetId` from the equipment, `title` = `x_subject`, `kind` CM/PM, and `priority` "3"…"0" → P1…P4.
   - `state`: New Request → requested, Approved → open, Planned or Permit → scheduled, In Progress → in_progress,
     Done → closed, Cancelled → cancelled.
   - Also: `assigneeId` from the user's `x_wwos_person`, `planned`, `closed`, `hours`, `requested`, `failureCode`,
     `rootCause`, `downtimeH`, `partsWaitH` and `permitId` (the permit reference).
8. **Technician notes.** `x_tech_notes` comes in as `WorkOrder.notes` and is shown as it is, like board comments:
   - the KG scrub already withholds WaterOS people's names and ids from Claude;
   - the name of a person WaterOS does not hold (the retired millwright, A1 ruling 13) is replaced with `[withheld]` at
     import, in every free-text field the sync brings in: full name, first name or surname alone, and in the work
     order title and the SOP steps too (review round 1), in any letter case (review round 2, M5). A WaterOS person
     sharing that surname is withheld there as well.

   Mining the notes into Findings or KnowledgeNotes is phase E, not here.
9. **As-found.** One unnamed **AsFound** per request with `x_as_found`, id `AF-<woId>`:
   `{ workOrderId, assetId, at, readings: [{ key, value, specId }], failureCode, rootCause }`.
   - It carries no person id or name: it is not a people type and agents may read it.
   - `specId` is `SPC-<tag>-<key>` when that Spec exists, else null.
   - It is linked FOR its work order.
10. **Stock.**
    - One **StockItem** per `product.product`, with id = `default_code` (`STK-4112`):
      `{ code, name, onHand, reserved, bin, leadDays, supplierId, supplierName, unitPrice }`.
    - `onHand` and `reserved` are the sums of its `stock.quant` rows.
    - `supplierId` is the WaterOS ERP supplier (`SUP-xx`) with the same name, else null.
    - `Part.stockItemId` is set by matching `Part.erpNo` to a product's `x_wwos_erp_no`, only among the products on
      that asset's equipment BOM, because the old codes collide across families.
    - The sync never changes `Part.stock`.
11. **Valve assets.** The 48 valve equipment records become `Asset`s with id `AST-VLV-<x_tag>`.
    - `template` = the category's `x_template` (`valve_butterfly`…) and `assetClass` = the category name.
    - `positionTag` = the tag. Make, model, serial, criticality, state and installed come from the equipment.
    - `positionId` = `x_wwos_valve`, the released plant model's Valve item. `zoneId` = that Valve's zone.
    - Valves have no Position, sensors or procedure, so the PLANT lists, Asset Watch and the brief see no new shape.
      A test runs every start-of-shift agent after a sync.
12. **Documents.** Every `documents.document` becomes a `Document` with id `DOC-ODOO-<id>`.
    - Fields: `kind` = `x_kind` as is (SOP, OEM, JSA, MSDS, PROCESS, ISOLATION, INVESTIGATION), `title`, `revision`,
      `status`, `effective`, `template` (from the category), `assetId` (from the equipment), `body`, and
      `minClearance` = `x_min_access`.
    - It is chunked with `chunkByHeading` (its title as the heading) and linked by HAS_CHUNK. Each chunk carries the
      document's `minClearance` and `assetId`, so a zone that hides the document hides its chunks too (review round 1,
      C1: the CHL-A, CHL-B and GEN-1 isolation lists were readable by a technician).
    - The superseded SOP rev C comes in with `status: "superseded"`.
13. **SOP rev D is put to the authors, not proposed for them** (revised in review round 1, I4; product-owner decision
    2026-11-20). The sync never acts as a person: `propose_procedure_version` is human-only, and filing it as P-002
    made the audit say P-002 proposed it.
    - For a current `SOP` document with `x_steps`, each person holding a current `c-author` competence gets one open
      **Suggestion** (`SUG-ODOO-<doc id>-<person>`, `signal: "odoo-sop"`, audience that person), titled "SOP rev D for
      the centrifugal pump is in the CMMS; review it and propose v4", with the Odoo document as its evidence.
    - It carries `proposal: { procedureId, steps, reason }`, the steps scrubbed (ruling 8) and the reason naming the
      Odoo document. The integration is the identity of record: one audit entry, actor `ODOO`, kind `system`.
    - The holder adopts it by calling `propose_procedure_version` as themselves; in the Agent Studio's "Suggested for
      you", accepting it does that with the prefilled proposal. A manager releases it through the existing flow.
    - Idempotent: a suggestion is made once per person and document; none once a Procedure's reason names the document.
    - The prefilled steps carry all of rev D that the Procedure step shape can (review round 2, M3):
      - `requires` as rev D gives it: step 14 (isolations removed under the permit) is permit only, not
        isolation-locked;
      - the readings, with the part and measure of the Spec for that key (`de-bore-diameter`, `sleeve-od`,
        `diametral-clearance`), and the running readings of steps 2 and 14 (`de-vibration`, no Spec) on the
        Drive-end bearing as "DE vibration". A key with neither is logged and left out;
      - the step's PPE and hold point (H1-H4, sign-off) in the step text, which is what the runner and the procedure
        page show (the shape has no field for them), and the document's "PPE (all steps)" line ahead of step 1.
    - The Agent Studio lists those steps (an expandable list) before the holder proposes. The button is disabled while
      it runs, and a retry after a failed accept only accepts (review round 2, M1).
    - When one holder accepts theirs, the other holders' open suggestions for that document are dismissed with the
      reason "adopted by a colleague"; undoing the accept reopens them (review round 2, M2).
    - `propose_procedure_version` gains one thing: a new step may say `intrusive: false`, and may give its `hazard` and
      `expectedMinutes`. Without that, rev D's readings step (taken with the pump running) would be locked behind the
      permit. A step may also give its `requires` (`permit`, `isolation`, `reading`) outright; a reading must name a
      part of the procedure's machines, or the proposal is refused (review round 2, M3).
14. **Isolation points.** One **IsolationPoint** per `x_points` entry of an ISOLATION document:
    `ISP-<tag>-<nn>` = `{ assetId, documentId, order, point, kind }`.
15. **HSE.** `x_hse.event` → **HseEvent** (id = name), `minClearance: "supervisor"`:
    `{ category, severity, state, at, assetId, workOrderId, description, rootCause, correctiveAction }`.
    It holds no person: the injured or reporting employee is not imported.
16. **Permits.** `x_permit` → `Permit` (id = name, `PTW-1001`…), in the WaterOS permit shape:
    `{ kind, state (issued → open), assetId, zoneId, holderId (the receiver), workOrderId, opened, closed, waitH, note,
    isolations: [{ point, kind, lockNo, state: "applied", verified }] }`.
    - Who applied each lock and who issued the permit are not imported.
    - The seeded open `PTW-0412` is only filled in.
17. **Competencies.** For each `hr.employee.skill` with an expiry, the matching WaterOS Competency (same person, and
    `competency` = the skill's `x_key`) takes Odoo's `validTo` when it differs. Skills WaterOS doesn't track are not
    created, and people are not imported.
18. **Connector reads.**
    - `erp.stockItems()` lists the StockItems.
    - `cmms` gives `workHistory(assetId)`, `asFound(assetId)` and `documents(kind, template)`.
    - Both are in the agents' `READS` allowlist and the IT catalogue lines that already exist.
    - `cmms` reads through the run's view, so clearance holds. Its work history leaves out the assignee and the notes.
    - Purchase orders stay the accounts-payable set already seeded; the Odoo POs are not imported in A2.
19. **Write-back** applies only to what WaterOS made. It runs after the action has succeeded, never blocks, and logs a
    failure in one line.
    - "What WaterOS made" is an object of `APP` provenance. A seed work order (`WO-260xx`, `SYNTH-ERP`) is WaterOS's copy
      of Odoo's, and an Odoo-made one is Odoo's: neither is written (review round 1).
    - `create_work_order` → `maintenance.request` create, named with the WaterOS id, at the stage of the work order's
      state. It is skipped if a request with that name already exists.
    - A change of a WaterOS-made work order's state → `write` the stage: requested → New Request, open → Approved,
      scheduled → Planned, in_progress → In Progress, closed → Done (with the close date), cancelled → Cancelled. So an
      undone create cancels the request and an undone close reopens it (review round 1, I3).
    - `reserve_parts` → one `stock.move` per stock item (state `assigned`, reference `WWOS/<RSV id>`). It is skipped if
      that reference exists. A released reservation (an undone `reserve_parts`) → its moves are written `cancel`, so
      Odoo's quants unreserve.
    - A write lost while Odoo is down: after the sync at the next start, `catchUp()` sends again every create and
      reservation (or release) of what WaterOS made, each skipped when Odoo already has it. A lost stage change is only
      logged, since Odoo may have moved the request on since (review round 1).
    - A work order already closed when its create is caught up is made at Done with its close date (review round 2,
      M6). A lost cancel, like any lost stage change, is only logged: the request stays at its stage in Odoo until
      someone moves it there.
    - Ids (review round 2, C1). The action id counter restarts at 0 on a start without saved state, and a crash between
      the 30 s saves loses its last count. So after the pull it goes past the highest `WO-N-<n>` request name and
      `WWOS/RSV-<n>` move reference Odoo holds (the only WaterOS-minted ids written back): a new work order or
      reservation never takes an id Odoo already has. A request WaterOS wrote back in an earlier boot whose state was
      lost comes in as Odoo's (ruling 7). As defence in depth, an action whose new id is already in the ontology is
      refused, never merged into the object there.
    - `pending()` lets a test wait for the writes.

### Tasks

- [x] **A2.1 Client** (`src/connectors/odoo.mjs`). Tests (`test/odoo-connector.test.mjs`), against the emulator on
  port 0:
  - authenticate and `searchRead` paging;
  - an Odoo error is thrown as `OdooError` with Odoo's name;
  - a bad key is refused, and the key is in no message;
  - a hung server times out.
- [x] **A2.2 Sync** (`src/odoo-sync.mjs`, `src/state.mjs`, `src/actions.mjs`). Tests (`test/odoo-sync.test.mjs`), with
  `createSystem({ seed: 7 })` and the emulator at seed 11:
  - WO-26042's failure code;
  - AsFound for WO-26005 with 0.484 and no person in it;
  - StockItem STK-4112's on-hand = its quant;
  - `PRT-HLP-B-13.stockItemId`;
  - 48 valve Assets on their Valve items;
  - SOP rev D proposed as v4 (draft), with v3 still released;
  - HLP-B isolation points;
  - a technician view sees no HSE event or investigation, and a supervisor does;
  - a second sync changes nothing;
  - a WaterOS change is never overwritten, and an Odoo change to a synced object is pulled;
  - sync writes are not in `changes()`;
  - every start-of-shift agent runs clean after a sync.
- [x] **A2.3 Connector reads** (`erp.stockItems`, `cmms`): through the view, and on the READS allowlist.
- [x] **A2.4 Boot and write-back** (`src/server.mjs` `odooFor`, `src/odoo-sync.mjs` `odooWriteBack`). Tests:
  - no URL → null and no log;
  - a non-loopback URL without a key is off, with one line;
  - a loopback URL syncs;
  - `create_work_order` → the request exists in the emulator under the WaterOS id;
  - a close → stage Done;
  - `reserve_parts` → a stock move;
  - the key appears in no log line.
- [x] **A2.5 Full suite** green (1006 before), with the existing tests untouched.

**Outcome (2026-11-20):**
- Suite: 1022 tests, all passing (1006 before plus 16 new).
- First sync (WaterOS seed 7, emulator seed 11): 2,636 changes in about 150–190 ms. A second sync takes about 90 ms and
  changes nothing.
- What the sync made:
  - 281 work orders (`WO-MR-…`), plus 44 seeded ones filled in;
  - 241 as-found summaries;
  - 34 stock items, and a `stockItemId` on 142 parts;
  - 48 valve assets;
  - 184 permits, plus `PTW-0412` filled in;
  - 13 HSE events;
  - 112 documents with 112 chunks;
  - 353 isolation points;
  - 1 proposed procedure, `PRC-CENTRIFUGAL_PUMP-v4`.
- Competencies changed: 0, because the emulator's expiries already match the seed.
- Memory as two processes after boot: WaterOS about 107 MB working set, the emulator about 58 MB.
- Known limits:
  - ~~On a restart with saved state, a saved link to a synced object is dropped~~ (fixed in review round 1, I1).
  - ~~The emulator does not recompute `stock.quant` when a `stock.move` is created~~ (the emulator keeps quants since
    A1 review round 1).
  - A restart with saved state but no `WWOS_ODOO_URL` leaves the synced objects a person touched (saved in full) as
    orphans: their saved links wait, unlaid but kept, until a start with the URL set makes their far ends again.

**Review round 1 (2026-11-20)**, all fixed test-first in `test/odoo-review-1.test.mjs` (10 tests; the SOP assertions
in `test/odoo-sync.test.mjs` follow the revised ruling 13):
- C1: Odoo document chunks carry the document's `assetId` (ruling 12). A technician no longer reads the CHL-A, CHL-B or
  GEN-1 isolation lists over HTTP, through the KG `read` or through search.
- I1: saved links to synced objects survive restarts; the sync lays its links to WaterOS-changed objects (ruling 5).
- I2: the loopback key derivation is inside the boot guard (ruling 2).
- I3: cancel, undo and reopen reach Odoo; released reservations cancel their moves (ruling 19).
- I4: SOP rev D is a suggestion to each c-author holder, never a proposal filed as a person (ruling 13).
- Minors: one `authenticate` per connection; title, SOP steps and a surname alone scrubbed (ruling 8); seed work
  orders not written back; lost creates caught up at the next start (ruling 19); URL userinfo out of the logs; the
  `connector:cmms` runtime path tested through a stub agent; the skip-if-exists create tested by sending twice.

**Review round 2 (2026-11-20)**, all fixed test-first in `test/odoo-review-2.test.mjs` (12 tests; one assertion in
`test/odoo-sync.test.mjs` narrowed, since the SOP suggestions are now saved with Odoo's provenance):
- C1: a start without saved state reused ids Odoo held (`WO-N-00011` came in as Odoo's, the next work order upserted
  over it, so a technician's RWP-A job carried a supervisor's CHL-A notes, and its write-back was skipped). The counter
  now goes past the ids Odoo holds, and a taken id is refused (ruling 19). Two boots in separate processes now make
  `WO-N-00011` and `WO-N-00012`, each its own request in Odoo.
- Minors: adopt button disabled in flight, retry accepts only (M1); the other holder's suggestion closes (M2); v4
  carries rev D's readings, permit-only step 14, PPE and hold points, and the studio lists the steps (M3); URL user and
  password dropped via `new URL()` (M4); stranger names in any case (M5); a closed work order caught up at Done with its
  close date, lost cancels logged only (M6); removed synced objects stay removed (M7); suggestions carry ODOO
  provenance (M8).

## Phase B — the agents see the whole job (G2, G3, G4, G10, G11, G12)

**Goal.** The board agent and the Technician Copilot read the same picture of an asset (specs, stock, history, safety,
the procedure), the Brief tells the truth about the last job, and the SOP is a button that opens a procedure card
instead of printed chat text. Everything works on the seed alone and gets richer with the Odoo sync.

### Rulings
1. **One shared tool, `asset_context({ asset })`** in `src/kg/tools.mjs`, built from `assetInsight`, `specsPayload`'s
   logic, `jobBrief` and `performanceFor`. `asset` is an Asset id, a Position id or a tag ("HLP-B"); a Position or tag
   resolves to the Asset installed on it. It reads at the caller's view and goes through the same scrub wrapper as
   every tool but `people`. Unknown or unseen: `{ found: false }`.
2. **What it returns:** specs (band, version, latest reading); parts with stock (StockItem on hand, bin, lead time and
   reservations when synced, else `Part.stock` marked as such); open issues; knowledge notes and verified findings from
   this asset and its make-and-model sisters, each with its **source asset tag**; as-found summaries; permit and
   isolation state, the zone hazard and the asset's IsolationPoints; the job brief lines for the asset's open work order;
   the released procedure's steps with hazard, `requires` and expected minutes; and step medians per procedure.
3. **Executions never leave as themselves** (they are people data, `src/ontology.mjs:8`). A done Execution becomes a
   summary like a synced AsFound: date, work order, and each reading's step, measure, value, unit and in-band, with no
   person, no execution id and no free text. The same summary feeds the Brief and the spec card.
4. **Tags work everywhere an asset does.** `events(scope: "HLP-B")` and `documents(aboutId: "HLP-B" | asset id)` resolve
   the tag as in ruling 1; `documents` also follows `GOVERNS` from the asset to its SOP and OEM documents. A procedure
   read through `documents` or `read` carries each step's hazard, `requires` and expected minutes.
5. **Both agents use it.** The site-agent prompt says to call `asset_context` first for any maintenance question about
   an asset. The Copilot's Claude context gains the procedure steps, specs and stock from the same builder (G11).
6. **Brief "last time" (G3)** is the newest *closed* job on this asset by date, a closed work order, a synced AsFound or
   a done Execution, whichever is newest. Its finding is attached only when the finding's `workOrderId` is that job's
   work order; an unlinked finding is not attached to any job. The readings count comes from the person-free summary,
   so the line names no person. The work order's title is quoted whole (no `split(":")`).
7. **Watch-outs name their source.** A note from a sister asset reads "On HLP-C, step 8: …"; a note on this asset keeps
   "Step 8: …".
8. **Chips, not printed answers (G10).** The board chat card and the Asset Workbench Copilot show five chips:
   "What is the SOP for this?", "Create a list of instructions", "Safety pack", "Past jobs", "Spares". None of them
   calls Claude.
   - SOP and instructions: on a board, add a **procedure** card; in the Copilot, show the same step list inline.
   - Past jobs: on a board, add one record card holding the asset's last three closed work orders; in the Copilot,
     list them.
   - Spares: on a board, add one record card holding the asset's stock items (synced) or parts (seed); in the Copilot,
     list part, on hand, bin and lead time from `asset_context`.
   - Safety pack is Phase C: shown disabled with "coming" so the set is stable.
   The app's seven-item main menu is unchanged.
9. **The procedure card** is a new kind `procedure` (`src/boards.mjs` KINDS/SIZE/checkCard/optsFor; `web/board.js`
   BADGE/RENDER/canPick, the add path and the context menu's `menuItems`). Its ref is the released Procedure for the
   board asset's make and model; like every card it can't sit above the board's level. It shows the steps with hazard,
   PERMIT and ISOLATION flags, expected minutes, and the spec band and latest reading for the step's measure.
10. **"Start job" runs as the person.** The card's Start job button calls `start_execution` for the asset's open work
    order as the signed-in person; step ticks go through `complete_step` as that person. Neither the execution nor the
    ticks are stored on the board, and the board agent never sees them.
11. **History on boards (G12).** + Record gains a "Past jobs" filter listing the asset's closed work orders newest
    first. A new asset board keeps its open work orders and adds one History record card with the last three closed
    work orders. A record card shows the assignee's name to a viewer whose view holds that person; the board agent
    still gets labels only (canvas ruling 31).
12. **The asset's open job** (review round 1) is chosen by state, then date: in progress, then scheduled or open, then
    requested; the earlier planned date breaks a tie. `asset_context` returns them in that order as `openWork`
    (id, title, state, planned) and briefs the first.
13. **One running job per asset** (review round 1). `start_execution` refuses a second running Execution on the same
    asset, whichever work order it is on ("DP-2 already has a running job; one job runs on an asset at a time"): a pump
    is not overhauled twice at once. The procedure card shows my running job on the asset first ("Your job on WO: n of
    m steps done"), whatever the brief leads with; with none, one open work order is a Start job button and several
    are a choice of buttons, under the line "One job runs on an asset at a time."
    Revised in review round 2: a running Execution whose work order is closed or cancelled holds nothing, and
    cancelling a work order (`update_work_order` to `cancelled`, or undoing its create) cancels its running Execution,
    steps left as they are; undoing the cancel brings the job back. A step on a job whose work order was cancelled is
    refused ("WO was cancelled") and never closes it. `start_sampling_round` keeps the same rule: a sampling point
    takes one round at a time, so a second detection waits for the round under way. When someone else's job is under
    way, `asset_context` gives `underWay` (the work order, or "another work order" outside the view; no person, no
    Execution) and the card shows "A job is under way on WO" instead of Start buttons. Chat intake (and the Chat Intake
    agent) take the person's latest-started running job.
14. **Review round 1 refinements.** `asset_context`'s brief names no person (the target line reads "…, confirmed)";
    the Brief tab and the job's stored Brief still name the confirmer to the person). Step medians count only runs on
    work orders the viewer can open. A past-job summary says where it came from (`from: "Execution" | "AsFound"`): an
    as-found one reads "n as-found readings, k outside band"; "first time right" is kept for an Execution's as-left
    readings. "Last time … in July 2025" carries the year when it is not the current one. A procedure card's procedure
    is released or superseded (the card renders the current release); a draft or withdrawn one is refused.
15. **Abandon a job** (review round 2). `abandon_execution {executionId, reason}` is supervisor and up, human only: it
    cancels a running Execution (steps and work order left as they are) with an audited Decision carrying the reason,
    reversible while the server holds it like other actions. It is the way out of a job left running after a restart,
    when undoing its start is no longer possible. The procedure card offers "Abandon job" to a supervisor and up when
    someone's job is under way on the asset and their view holds that Execution; the reason is asked for first.

### Tasks
- **B1** `asset_context` and tag resolution (rulings 1–5). Tests: `test/asset-context.test.mjs` (seed alone and synced
  fake: stock from StockItem vs `Part.stock`; source tags; no Execution id, person id or name in the output; caller
  view hides above-level items; "HLP-B" resolves; events and documents by tag; GOVERNS docs; step hazard and minutes);
  `mcp-server.test.mjs` tool count; `site-agent.test.mjs` tool names; Copilot context carries the steps.
- **B2** Brief fixes (rulings 6–7). Tests: `brief.test.mjs` and review-fixes-6 expectations updated deliberately (last
  job WO-26042 not WO-26005, readings counted, title whole, "On HLP-C").
- **B3** Procedure card, chips and Start job (rulings 8–10). Tests: `boards.test.mjs` (kind, size, level check);
  pure web helpers (chip actions, procedure rows).
- **B4** History (ruling 11). Tests: pre-fill History card; Past jobs filter order; assignee shown only when seen.
- [x] **Review round 1** (rulings 12–14). I1: open job by state, `openWork`, card prefers my running job and lists
  several, one running job per asset (`asset-context.test.mjs`, `procedure-card.test.mjs` `jobChoice`). M1 medians at
  the viewer's work orders; M2 no confirmer in `asset_context`; M3 as-found wording (B2 test changed deliberately);
  M4 released or superseded procedure on a card; M5 the Copilot says the asset left the view; M6 the year.
- [x] **Review round 2** (rulings 13, 15), test-first in `test/phase-b-review-2.test.mjs`. I-1: a stale running job no
  longer locks its asset for good: a closed or cancelled work order frees it, a cancel cancels its job, and
  `abandon_execution` clears one after a restart (refused to a technician and to an agent). M-1: one sampling round
  on AST-SMP-RAW at a time; chat intake picks the latest-started running job (`runningJobOf`). M-2: the card shows "A
  job is under way on WO" and, to a supervisor, Abandon job. M-4: a step on a cancelled work order's job is refused.
  M-3, a known limit: the card renders the current release's steps even when my running job follows a superseded
  version, so the step list and the job's step states can disagree until the job ends. A work order cancelled in Odoo
  and synced in leaves its Execution running, but it no longer holds the asset and its steps are refused.
- [x] **Review round 3** (ruling 13), test-first in `test/phase-b-review-3.test.mjs`. I-1: undoing a cancel or an
  abandon is refused while another job holds the asset, so an undo never puts a second running job on it. M-1: closing a
  work order cancels its running job like a cancel; a step on a closed work order is refused; `runningJobOf` skips jobs
  on closed or cancelled work orders. M-2: an abandon's reason must be text.
- [x] **Review round 4** (ruling 13), test-first in the same file. I-1: undoing a job's last step is refused while another
  job holds the asset (all checks run before any write). M-1, a known limit: Odoo cannot close a work order WaterOS has a
  job on. The job's start makes the work order a WaterOS change and the sync keeps WaterOS's state, so the job stays
  running on an in-progress work order and a cancel or Abandon ends it. Whether Odoo's Done should win is a precedence
  decision left for later; the round-2 note about a work order cancelled in Odoo is moot for the same reason.
  **Resolved in Phase G1b:** Odoo's Done and Cancelled now win and end the job.
- [x] **Review round 5** (ruling 13), randomised: `test/one-job-fuzz.test.mjs` runs 150 seeded sequences of starts, steps,
  work-order changes, abandons, sampling rounds and undos, and after every step checks two invariants: at most one live
  job per asset, and no job running on a closed or cancelled work order (a dormant job a reopen would wake). It also
  checks that a refused undo writes nothing. The fixes: a step's undo is refused unless the job is running or done, and
  its last step's undo is refused on a cancelled work order. An abandon's undo is refused on a closed or cancelled work
  order. Undoing a start is refused once the job is no longer running, so a finished job's history stays (M-1). The
  sampling round's undo cancels any other job on its work order. A work-order change's undo is refused if it would put
  a job on a closed work order, or bring back jobs whose work order changed state since. 4,500 further sequences
  (about 235,000 steps) found no violation.
- [x] **Review round 6.** I-1: the round-5 guard refused undoing a plain edit (title, priority) to a work order with a job
  running; only a close or cancel counts its jobs now, and the fuzz test also tries plain edits. M-1: a redone work
  order's past-job summary (asset_context, the Brief's "Last time") is its newest job's. Minor, from before Phase B: the
  Copilot no longer sends Findings' `authorId` and `verifiedBy` to Claude.
- [x] **Review round 7: PASS.** Minors fixed: a redone work order's summary is the job that finished last; undoing a
  plain edit of a then-closed work order is not refused by a job started after a reopen. Carried to Phase C (G9): synced
  valve assets pre-fill a 3D card that `checkCard` refuses ("is not a plant item"); closing a work order with
  `update_work_order` sets no `closed` date, so History sorts it by its planned date.

## Phase C — safety, permits, linking, valves (G1, G6, G7, G8, G9)

**Goal.** A job carries its safety pack (isolation list, step hazards, JSA and PPE, lifting plan, MSDS), and the
intrusive steps stay locked until that pack's isolation is applied in full. A technician can request a permit and link
what they raise to the part and the work order. SOP v4 is released in the app, the OEM chapters are citable, and valve
boards pre-fill like pump boards. Everything works on the seed alone and gets richer with the Odoo sync.

### Rulings
1. **One builder, `safetyPack(src, asset, { workOrderId })`** in `src/safety.mjs`. `src` is a view (anything with `get`
   and `list`), so the pack holds only what its reader may see. `asset_context` (as `safety.pack`), the Work Pack agent,
   Permit Guard and the board's safety card all use it; nothing builds a second pack.
2. **What the pack holds, and where each part comes from:**
   - `workOrderId`: the given work order, else the asset's open job (the `openWork` order, Phase B ruling 12);
   - `permit`: the asset's open permit (id, kind, state; no holder, no issuer);
   - `isolation`: the asset's IsolationPoints (the Odoo isolation list), in order, each marked `applied` against the
     open permit (ruling 5);
   - `pid`: for a valve, the other valves on its filter in the released plant model (tag, kind, normal state), as the
     P&ID draws them. A pump's P&ID draws no isolation valves, so a pump has none;
   - `hazards`: the released procedure's steps that carry a hazard (step, hazard, permit, isolation), and the zone hazard;
   - `jsa` and `ppe`: the current JSA document of the asset's make and model (its "Hazard n" lines) and its "PPE:" line,
     cited by chunk id;
   - `lifting`: the procedure steps whose hazard is a lift, and the sentences of the make and model's current SOP and
     OEM documents that give a mass, a lift or a beam SWL, each cited by chunk id. There is no lifting-equipment
     register, so `certificate` is null and the card says to check the beam's tag;
   - `msds`: the site's MSDS documents, cited by chunk id (the data does not say which compound a job uses);
   - `gaps`: what keeps the pack from being complete: no isolation list, no JSA, no open permit, isolations not applied.
     A pack is complete when it has no gaps.
3. **No person rides along.** The pack names no person and no Execution: the permit's holder and every isolation's
   applier and verifier are left out. It reaches Claude only inside `asset_context`, scrubbed as before.
4. **Two ways to people.** The Work Pack draft carries the pack as `data.safetyPack` and a "Safety:" section in its body.
   The "Safety pack" chip (enabled now) adds a **safety** card: a new card kind holding one asset, levelled like a spec
   card, rendered from `asset_context` at the board's level. In the Technician Copilot the chip shows the same pack
   inline. The toolbar and the board's right-click menu are unchanged: the chip is the way in.
5. **The isolation gate (extended in place).** `isolatedPermit` (actions) and `assetInsight` share one function,
   `isolationOf(permit, points)` in `src/functions.mjs`. With an isolation list, the permit is isolated only when every
   point on it is applied: an applied isolation whose `pointId` is the point's id, or whose text is the point's text
   (synced permits carry the list's text). Without a list the rule is as before (one applied isolation). `stepLock`
   refuses an isolation step with "Step n needs every isolation on the list applied first: k of m not applied".
   `record_isolation` takes an optional `isolationPointId`, which must be one of the permit asset's points; that point's
   text is then recorded. The Asset Workbench's "Open permit and isolate" applies every point on the list when there is
   one.
6. **Permit Guard checks the pack.** Besides people in hazardous zones, for each running job whose next step needs the
   isolation it builds the pack at its own view; with gaps it raises one alert on the work order ("HLP-B WO-…: safety
   pack incomplete before step n: …") and notifies the shift supervisors. The alert names no person.
7. **`request_permit {assetId, workOrderId?, kind?, note?}`**, technician and up, `act` with an agent ceiling of
   `propose`. It makes a `PermitRequest` (`PRQ-…`, state `requested`) and notifies the shift supervisor: the
   requester's own supervisor when that person is a shift supervisor who can see the asset, else every shift supervisor
   who can. If none can, it is refused. A work order must be on the asset, and there is one open request per asset and
   work order. Undo withdraws the request and takes its notifications. `open_permit` on an asset marks its open requests
   `issued` with the permit id (undone with it), and takes an optional `workOrderId`.
8. **Linking from a board.** The board's `/act` route also takes `request_permit`, and passes `partId` (raise issue) and
   `workOrderId` (raise issue, request permit). Each must be on the subject asset and visible at the board's level. The
   Raise dialog offers "Request permit" and two optional selects: Part (the card's Part refs, else the asset's parts) and
   Work order (the asset's open work orders), both from `asset_context` at the board's level.
9. **Assign from the work-order card.** A record card holding one open work order shows "Assign…". It searches the
   people who may open the board (the mention search) and calls `schedule_work` as the person; the server's rules
   decide.
10. **G7: v4 in the app.** The path is the existing one: the c-author holder accepts the suggestion in the Agent Studio,
    which proposes v4; the works manager releases it from Work → Procedures; the procedure card renders the current
    release, so it shows v4. One addition: proposing a version notifies the works managers, so the manager learns of
    it. A notification about an asset or a procedure opens that page.
11. **G8: OEM chapters are citable.** `documents` about an asset also finds the chunks of the documents of its make and
    model (Document `template` = the asset's, held on no other asset), so `documents(aboutId: "HLP-B", q: "torque")`
    finds chapter 7. A citation's label is the document's title. `asset_context` lists the make and model's OEM chapters
    as `manual: [{ heading, cite }]`. The Copilot answers a question about torque, fits, clearances, masses or lifting
    from those chapters' matching lines, cited by chunk id and labelled with the chapter title, and gives Claude the
    matching chapters.
12. **G9: valve boards.** `PLANT` gains `Valve` (`src/boards.mjs`, `web/board.js`). A valve is drawn on its filter's
    sheet. An asset with no sensors of its own takes its filter chamber's (the Asset at the filter's Position), up to
    three. History and open work orders are as for pumps.
13. **A close sets its date.** `update_work_order` to `closed` with no `closed` given sets it to the plant day; undo
    restores what was there.

### Tasks
- [x] **C1** G9 valve boards and the close date (rulings 12–13). Tests in `test/phase-c.test.mjs`: a synced valve's board
  pre-fills its sheet, 3D, chamber trends and history, and every card passes `checkCard`; a close sets the date and its
  undo restores it.
- [x] **C2** The isolation gate and the pack builder (rulings 1–3, 5–6). Tests: after a sync the whole list is needed, the
  seed rule is unchanged, `isolationPointId`; the pack's contents and gaps for HLP-B and a valve; no person in it; a
  hidden point stays hidden; Permit Guard alerts once; the Work Pack's data. `odoo-review-3` applies the whole list
  (changed deliberately).
- [x] **C3** The safety card and chip (ruling 4). Tests: kind, size and level check; the chip enabled; the chip's card; the
  pack's HTML.
- [x] **C4** Permits and linking (rulings 7–9). Tests: request, notify, refusals, undo, issued on open; `/act` with a part
  and a work order; the Assign wiring.
- [x] **C5** OEM chapters (ruling 11). Tests: documents by tag, the label, `manual`, the Copilot's torque answer.
- [x] **C6** SOP v4 over HTTP (ruling 10). Test: accept, propose, notify, release; the context and the card show v4.
- [x] **C7** Full suite green (1149 before).

**Outcome (2026-11-20):**
- Suite: 1165 tests, all passing (1149 before plus 16 new in `test/phase-c.test.mjs`). Five older tests changed
  deliberately: `odoo-review-3` applies RWP-A's whole isolation list (ruling 5); `procedure-card` expects the chip
  enabled and its safety card (ruling 4); `board-acting` expects the third action and refuses a work order not on the
  asset (ruling 8); `web` links an asset notification to its page (ruling 10).
- After a sync, HLP-B's pack has 8 isolation points, 5 JSA hazards and the PPE line, the step hazards, the masses and
  the beam SWL (cited to chapter 3 and SOP rev D) and 4 MSDS; with no permit its one gap is "no open permit". A valve's
  pack lists its filter's other valves from the P&ID and the 28 kg actuator lift.
- Known limits:
  - The gate and Permit Guard count every point on the list, hidden or not, so a refusal or an alert can say "8 of 8"
    to someone who sees 7. Only the count is said, never a hidden point's text.
  - The data has no lifting-equipment register and no link from a compound to a job: the certificate is "not on
    record" and the pack lists every MSDS on file. Masses and the SWL are the documents' own sentences, not parsed.
  - A permit opened on an asset issues every open request on it, whichever work order each names.
  - The shift supervisor told is the requester's own (when a shift supervisor), else all of them; the roster's current
    shift is not read.
  - "Assign…" is offered to everyone on the board; `schedule_work` keeps its technician minimum (unchanged).
  - The Copilot's OEM matching is lexical, like the documents tool.

### Phase C review

- [x] **Review round 1: PASS** (sweeps of 2,742 seed and 7,062 synced checks were clean; 2,890 valve pre-fill cards all
  pass `checkCard`). Browser check passed all 7 steps. Minor fixes, tested first in `test/phase-c.test.mjs`:
  - a board's `/act` link is checked at the board's level with no id, so no one's private work order is linked;
  - closing an already-closed work order keeps its date;
  - the Copilot shows a citation's label with its id ("Chapter 7 … (DOC-ODOO-6#c01)"), not the bare id.
- Known limits:
  - The gate counts a hidden point that the pack leaves out. It reveals only that the point exists, never its
    text, and the sync never puts a point above its asset's level.
  - Permit Guard raises its safety alert once per work order. The alert is not updated as gaps close and does
    not clear when the pack is complete, because no agent action resolves an alert.
  - Permit Guard notifies every shift supervisor, unlike `request_permit`, which checks who can see the asset.
    This is safe while no zone is above supervisor level.
  - Carried to Phase D (G14): the valve's 3D view frames the filter, so the valve is out of view.

## Phase D — UX and offline (G13–G16)

### Board context menu (product owner request, 2026-11-20)

"Add a right click function where they can then select from the right click menu the artifacts they want to input,
like the note." Right-clicking the board surface opens a small menu of what can be added; right-clicking a card opens
that card's own actions. Client only: `web/board.js` and `web/styles.css`, tests in `test/board-context-menu.test.mjs`.

**Rulings:**
1. **The surface menu is the toolbar's adds.** It offers the toolbar's eight kinds, in the same order: Note, Chat,
   Record…, Sheet…, CAD…, Spec…, 3D…, Figure…. A kind with "…" opens the toolbar's own picker. Each choice runs the
   toolbar's add path, so it sends the same `add_card` operation and nothing new reaches the server.
2. **Same permissions as the toolbar.** On a closed board the add items are shown disabled (`aria-disabled`), exactly
   when the toolbar's add buttons are disabled. A board has no separate edit right: anyone whose level may open it may
   edit it, and the server still checks every operation. So "a viewer who can't edit" means a closed board here.
3. **Placement.** A right-click add puts the card's top-left corner at the board point clicked, with pan and zoom
   accounted for. If a card is already there, it goes to the nearest free spot to the right, using `freeSpot` from that
   point. The size is the server's default for the kind (`SIZE` in `src/boards.mjs`). The spot is worked out when the
   card is added, after any picker closes, so a card added meanwhile is not covered. A keyboard open on the surface has
   no point, so the card goes to the centre of the view, as from the toolbar.
4. **Undo.** A right-click add is an ordinary `add_card` with x and y, so Undo archives it and Redo restores it, as
   for any add (ruling 17 of the canvas plan).
5. **The card menu is the card's own actions.** It offers:
   - Comment: opens the comments panel on the card. It stays enabled on a closed board, where comments can still be read.
   - Assess: only on kinds with an Assess button, and only when that button is shown. A record card shows it only once
     its object can be assessed.
   - Raise…: only on kinds with a Raise… button.
   - Remove…: opens the Archive or Delete dialog.

   Assess, Raise… and Remove… are disabled on a closed board, as their buttons are. Each item calls the same function
   as the card's button, so no logic is duplicated.
6. **The browser's own menu stays** on text inputs, textareas and selects, on links, on the live 3D view (its orbit
   controls pan with right-drag), on the figure frame (a separate document), on text that was selected before the
   right-click and holds the clicked element, and outside the surface (the rail and the History and Comments panels).
   A word the right-click itself selects (macOS does this) does not count: the board's menu opens.
7. **Opening and closing.** The menu opens three ways:
   - a right-click;
   - the ContextMenu key or Shift+F10 on a focused card, or on the surface (the surface is now a tab stop);
   - a touch or pen long-press of 500 ms that moves less than 10 px. The long-press cancels the pan or card move it
     started, and swallows the click its release makes, so normal panning is unchanged.

   Every way of opening ends the gesture under it: a pan stops, a card move or resize goes back to where it began, and
   the pointer is let go. This matters because Android Chrome fires its own `contextmenu` at about 400 ms, before the
   500 ms timer, and a macOS Ctrl+click starts a button-0 pan before `contextmenu`. A touch press that opens the
   menu, by our timer or by Android's own `contextmenu`, swallows the click its lift makes; a swallowed click that
   never comes is dropped at the next press or key. A tap's lift ends the timer, so a tap never opens the menu. A
   `contextmenu` that arrives while the menu is open (Windows sends one on the ContextMenu key's release) is
   cancelled, so the browser's menu never shows over ours.

   It closes on Escape, Tab, focus leaving it, a click elsewhere, the wheel, a pan, a window resize, the page or main
   scrolling, or a choice. Focus goes back to where a key open started (a button inside the card, while it is still
   there), else to the card or the surface. A mouse press on the menu keeps focus in it, so a choice is not lost to
   the menu closing on focus leaving it first (Firefox on macOS doesn't focus a clicked button). The surface itself
   never scrolls (focus could scroll it, which would offset the click point and the wheel-zoom anchor), so the
   browser can't reveal a card that keyboard focus lands on outside the view: the board pans instead, centring the
   card as "go to" does, whenever any of it is outside. Focus from a pointer press never pans (the card is under the
   pointer).
8. **Keyboard and screen readers.** The menu is `role="menu"` with `role="menuitem"` buttons. Arrow keys, Home and End
   move between items, Enter or Space chooses one, and focus is always visible. It uses the board's white P&ID tokens
   and adds nothing to the app's main menu.
9. **A new card takes focus.** After an add from the menu or the toolbar, a note's text field takes focus so typing
   can start at once; a chat's question box takes it; any other kind focuses the card. A slow add takes focus only
   while focus is still where the add left it, on the surface, or nowhere, so it never takes it from someone typing
   elsewhere. A failed add focuses nothing.

**Review round 1 (2026-11-20).** The decisions are pure functions in `web/board.js` (`menuTarget`, `clampMenu`,
`chooseItem`, `cancelGesture`, `newFocus`, and `menuItems` taking whether Assess is shown), tested by behaviour;
only the event wiring is checked against the source. Removing any guard fails a test. Accepted as they are:
- A board closed by someone else while the menu is open: a choice goes to the server, which refuses it with a toast.
- Assess in the card menu toggles the Assess panel, as the card's button does.
- A two-finger hold that stays still opens the menu.
- Focus on click in Safari (buttons don't take focus on click there) is not verified.

**Review round 2 (2026-11-20).** Tab to a card outside the view revealed nothing (the scroll reset undid the
browser's reveal): the board now pans to it (ruling 7, `revealPan`). Both pointer opens place an add with
`menuPoint` (the surface's offset on the page counted); the long-press decides with `menuTarget` like the other
opens; arrows go through `menuMove`, focus back through `backTo`, and a slow add's focus through `focusFree`.
Every guard the reviewer's mutation scripts removed now fails a test. The press on the menu is cancelled at
`mousedown`, not `pointerdown`: focus moves as `mousedown`'s default action, and a cancelled `pointerdown` doesn't
stop it in every browser.

### Mentions, 3D, navigation and offline (G13–G16)

**Goal.** A mention says what was asked and opens on the comment; comments thread by reply; a bell holds my
notifications. The board's 3D frames what it shows (a valve too), a part the agent points at lights on the figure, and
a card the agent couldn't add is said. The Asset Workbench opens on the canvas, search rows read clearly and the top bar
suggests as you type. A job can be taken offline: its board, SOP, safety pack, specs and spares read without a
connection, and step ticks and field notes queue and sync as the person who made them. Tests in `test/phase-d.test.mjs`.

**Rulings:**
1. **A mention carries its words.** The mention's notification reads `<author> mentioned you on the board "<title>":
   "<text>"`, the text cut to 200 characters with an ellipsis. It keeps the board's level and the one-person audience,
   is re-levelled by a raise, and goes with a delete of the comment or the board, as before. This replaces the
   Industrial Canvas constraint "never the comment's text" (product owner, G13). No Claude path gains anything: the same
   words are the comment, at the same level, and every Claude path still runs the withholder.
2. **Opening a mention.** `GET /api/me/notifications` adds `commentId` and `cardId` (null when none). A mention links to
   `#/board/<board>/<comment>`: the board opens with its comments panel on the comment's card (or the whole board), the
   comment scrolled into view, marked and focused. A comment that is gone says so in the panel.
3. **Replies.** `comment_on_board` takes `replyTo`: a live (not archived) comment on the same board. A reply to a reply
   joins its root's thread (one level), and sits on the root's card whatever `cardId` is sent. The panel shows each
   root and then its replies, indented, each with Reply on an open board. A reply whose root is archived or gone shows
   at the top level. The agent reads comments as before, oldest first. A reply tells no one by itself; mentions do.
4. **The @agent answer under its comment.** A comment that a chat turn answered (the turn's `commentId`) shows "Agent
   answered in the chat", which goes to that chat card as "Put on the board" does.
5. **The bell.** A bell in the top bar's status group (no menu item) counts my notifications newer than when I last
   opened it, per person, in this browser. It opens a panel with my notifications (as on My work), the writes that
   didn't sync (ruling 16) and the offline controls (ruling 15). A new notification's toast is a link that opens it.
   Switching person redraws the bell from the new person's notifications.
6. **3D on a board frames.** "Show live" and a tag picked on a sheet call `frame()` (the item and its surroundings,
   from above at the current bearing), not `flyTo`. A valve on a line is drawn where its line crosses its filter's
   footprint, 1.5 m outside it (`valveSpot` in `web/terraces.js`), not under the filter's water, so framing
   AST-VLV-15AA01-inlet shows the valve (Phase C carry-over).
7. **Parts light on the figure.** The plant model has no parts, so a 3D card can't hold one. When the agent proposes a
   3D card whose ids are parts of one asset with a figure, the turn makes a figure card of that asset with
   `opts.parts` (those parts, at most 20; each must be a part of the asset visible at the board's level, or the card is
   refused). A figure card lights its first part when it loads (the figure lights one part at a time). Clicking a part
   on a board's figure names it under the figure with "Open isolated in the Workbench" (`#/asset/<asset>/<part>`): the
   Workbench selects the part, shows the 3D model and isolates it. The Workbench's Isolate, pressed on the figure,
   also switches to the 3D model and isolates.
8. **A refused card is said.** The turn keeps `refused: [{ kind, why }]` for each proposed card it did not add, and the
   chat shows "Not put on the board: <kind> (<why>)" under the turn. `why` is one of four fixed phrases and never names
   an object (a refusal could name one above the board): "a 3D view shows plant items, and these parts have no
   figure", "not on record at this board's level", "the board is full", "it can't sit on this board". A card skipped
   because the same card is already there is not a refusal.
9. **The figure picker** starts on the board's asset (`chipSubject`) when it has a figure, else the first in the list.
10. **Open on canvas from the Workbench.** Checked: the Workbench has only "Object view". It gains "Open on canvas",
    which runs the existing `openCanvas`.
11. **Readable search rows.** The board's record picker and the top bar's suggestions show a row as the name, then the
    id and type in the muted mono style, on a full-width button with a hover and focus fill (`searchRowHtml`).
12. **Type-ahead.** The top bar's search box suggests up to 8 objects I may see as I type (2 characters or more; not a
    question or `run …`), through `typeAhead`, the board's debounced search now shared: 250 ms, an answer to an older
    query dropped. It is an ARIA combobox: arrows move, Enter opens the highlighted row (an asset opens its Workbench),
    Escape closes; Enter with nothing highlighted searches as before.
13. **The service worker holds only the app's files.** `web/sw.js` is network-first for same-origin GETs outside
    `/api/` and `/mcp`, and keeps them in `wwos-shell-v1`, so the app loads offline. It never answers `/api/`, `/mcp`
    or the event stream, so it holds no one's data. No build step.
14. **The offline pack is the person's.** "Take offline" on a board stores, in Cache Storage under
    `wwos-pack:<signed-in>:<person>`, what the job needs: the board and its comments, the board's asset's context at
    the board's level (SOP card, safety pack, open work), its specs and its model (parts and stores: the spares), each
    record card's records, my executions and my notifications; and, while the pack is on, every read the app makes for
    that person, so the board's cards read offline as they did. Only `api()` (`createOfflineApi` in `web/offline.js`)
    reads and writes the pack, always under the person (and signed-in email) the request is made as, so another person,
    or a switch of person, never reads it. An answer refused online (401, 403, 404) is deleted from the pack, so a raise
    or a delete takes it out at the next read. "Drop offline pack" deletes it. The pack holds only what the server sent
    that person: nothing above their clearance or the board's level is ever in it.
15. **Offline.** The app is offline when a request can't reach the server, or when "Work offline" (bell panel) is on;
    that switch is also the devtools-free test. Offline, reads come from my pack ("You're offline, and this isn't in
    your offline pack" on a miss), an "Offline" badge in the top bar counts my queued changes, and other writes are
    refused with "You're offline: this needs a connection."
16. **Queued writes.** Offline, a step tick (`complete_step`) and a field note (`add_knowledge_note`, a new "Field note"
    box on the procedure card for my running job's next step) are queued in this browser with the person and
    signed-in email that made them; the procedure card shows a queued tick as queued. When the app is back online
    (a request reaches the server, the browser's online event, or switching back to that person) the queue replays in
    order through `/api/actions`, as the person who made each write, so every role, lock and isolation check runs. A
    refusal is kept and shown to that person (a toast, and "Not synced" in the bell panel until dismissed), never
    dropped; a network failure leaves the rest queued. Only the current person's queue replays.

**Tasks:**
- [x] **D1** G13 server (rulings 1–3): the text in the mention, `commentId`/`cardId` in my notifications, `replyTo`.
  Two older tests change deliberately (`comments`, `board-people-api`: the text is now in the mention).
- [x] **D2** G13 client (rulings 2–5): the comment deep link and focus, threads and Reply, the agent-answer link, the
  bell and the toast link. Pure helpers tested; wiring by source checks.
- [x] **D3** G14 server (rulings 7–8): parts to a figure card with `opts.parts`, `refused` on the turn.
- [x] **D4** G14 client (rulings 6–9): `frame()`, `valveSpot`, the figure's lit part and pick, the Workbench part link
  and isolate, the refused footer, the picker default.
- [x] **D5** G15 (rulings 10–12): Open on canvas, `searchRowHtml`, `typeAhead` in the top bar.
- [x] **D6** G16 (rulings 13–16): `web/sw.js`, `web/offline.js`, Take offline, the queue and its replay, the badge,
  the field note.
- [x] **D7** Full suite green (1167 before).

**Outcome (2026-11-20):**
- Suite: 1187 tests, all passing (1167 before plus 20 in `test/phase-d.test.mjs`). Four older tests changed
  deliberately: `comments` and `board-people-api` expect the mention's words and its ids (ruling 1); `boards` expects
  the turn's `refused` line for a card above the board (ruling 8); `web` reads the Workbench's `asset(arg)` (ruling 7).
- Browser pass on a local server: a mention toasts with its words and opens on its comment, focused, with the reply
  under it; Show live opens the pump house with HLP-B framed; Take offline kept 31 reads; under Work offline the board
  drew from the pack, a switch to P-029 read nothing ("Offline"), a queued tick and field note showed as queued, and on
  reconnect the note landed as P-028 while the tick (no permit) was refused and kept in the bell's "Not synced".
- Fixed during the pass: an empty sync ended before its guard was set, so no later sync ran (tested).
- Known limits:
  - A pack holds what the server sent that person when it was read. Offline it is shown as it was; a raise or a delete
    reaches it only at the next online read (the read is then refused and leaves the pack).
  - The pack and the queue live in this browser's storage, keyed by person and signed-in email. Offline the app can't
    check a sign-in, so whoever holds the browser offline reads the last person's pack; anyone with devtools on it can
    read Cache Storage. Drop offline pack clears it.
  - Only the current person's queue replays; another person's waits until they are selected again. A field note
    queued after a queued tick is filed against the step after it.
  - The live 3D works offline only if the plant model was read while the pack was on (it is, once a 3D card shows its
    source line); the figure pages are static files, kept by the service worker once opened.
  - A figure lights one part at a time (the first of `opts.parts`); the twin isolates one part.
  - The valve sits 1.5 m outside its bed on its line; a valve with no line (drains) keeps its old place beside the bed.
  - The Agent's turns read comments flat; a reply tells no one unless it mentions them.

### Phase D review

- [ ] **Review round 1: FAIL.** I-1: Claude paths could read another person's mention words. A Notification was not people
  data to the KG tools, and a manager-rank viewer with no id (the board agent on a manager board) passed every audience.
  Fixed, test first (`D review 1, I-1`):
  - the KG tools never return a Notification;
  - nobody (no id) is in no audience;
  - `neededLevel` still counts a record limited to named people at the manager's level, so the board refusals and
    audit levels are unchanged.
  Minor: the refused-card regex `needs w+` is fixed.
- Known limits:
  - The bell's seen-time can lag after a person switch mid-fetch; this affects the count only.
  - Booting offline with no `/api/me` in the pack leaves IAP-queued items unmatched. Take offline always packs `/api/me`.
  - A raised board's comments stay in Cache Storage until read again online.
- Browser check: PASS.
  - Mention toast, bell, deep-link focus and indented reply.
  - Agent-answered link.
  - Figure picker defaults to the board's asset.
  - Figure part to Workbench isolated, with Open on canvas.
  - Valve 3D opens the filter building with the valve labelled. It is framed at building scale, so the valve is small.
  - Type-ahead.
  - Offline pack: badge, another person sees nothing, a queued tick is refused on replay and shown under Not synced,
    and a queued field note synced as KN-00081.
  - A figure part is picked only after E explodes the figure. The assembled figure ignores clicks, as its hint says.
- [x] **Review round 2: PASS.** The fix holds: the KG `get` call finds no Notification for any viewer. The ontology change
  regressed nothing: agents, MCP, snapshots, the state saver and Atlas never use a no-id view. Two minor fixes: the
  refused-card regex fix from round 1 now really landed, and a record with an empty audience counts at manager level.
- Open question for the product owner: Claude acting for a manager can still read other people's private Issues,
  Drafts and Suggestions, because a manager sees every audience. Messages, Executions and Notifications are excluded.

## Phase E — tribal knowledge, captured once and used site-wide

**Goal.** What a technician learns on one pump reaches everyone who works on its family, once an engineer has checked
it. Capture: a field note at the step, Chat Intake's "what would you tell the next person", a Debrief run when a work
order closes, and the 18 months of Odoo technician notes mined as candidates. Verify: an engineer's Verify, with a
scope (this asset, its family, the whole site). Distribute: the people with open work in scope, the next Shift
Handover, the brief's watch-outs, `asset_context` (so both agents), the Copilot, the Knowledge Hub, and a Procedure
Steward suggestion that becomes the engineer's own `propose_procedure_version`. Tests in `test/phase-e.test.mjs`.

**Checked in the seed and in Odoo.**
- The family is the asset template. `centrifugal_pump` is the Hydrava HSC 350-500 in both: `src/generate.mjs` (make
  Hydrava, model HSC 350-500) and the Odoo category "Split-case pump HSC 350-500" (`x_template` centrifugal_pump), whose
  SOP rev D says it applies to RWP-A/B/C, BWP-A/B, HLP-A to E and SLP-A. That is 11 pumps, all in technician zones, so
  the RWP pumps share HLP-B's family.
- Megan is P-002 Megan Ismail, a reliability engineer (engineer) holding c-author. Nomsa is P-028 (millwright,
  technician). There is no Thabo in the seed, the Odoo data or the docs: the worked example uses P-029 Werner
  Pretorius, a millwright (technician), on a new HLP-D (AST-92504) work order. HLP-D has no open work order in the seed.
- There is no upload path anywhere (no multipart, no file input). A photo on a field note is not built (limit).
- Chat Intake already asks "What would you tell the next person who does this job?" at the end of a chat job and files
  the reply with `add_knowledge_note` (test `channels`): kept as it is.

**Rulings:**
1. **A note's status.** `draft`: typed by a person (field note, chat reply), as today. `candidate`: extracted by
   WaterOS (a Debrief answer, an Odoo technician note); it reaches no brief, agent or Copilot until verified, and is
   listed in the Knowledge Hub to verify. `stable`: verified. A withdrawn note reaches nothing.
2. **Verify takes a scope.** `verify_knowledge_note { noteId, scope }`, scope `asset` | `family` | `site`, default
   `family`. Engineers only, human-only (unchanged). The note stores `scope` and `reach`, the asset ids it reaches,
   worked out at verification:
   - `asset`: its own asset;
   - `family`: every asset of its asset's template;
   - `site`: every asset at or below the note's level (the whole site, as far as the note's level goes).
   A note with no asset can only be verified for `site`.
3. **Never above the note's level.** The note's level is `neededLevel` of the note (its own `minClearance` and its
   asset's zone). A `family` scope with any asset above that level is refused, naming no asset ("the <template> family
   has assets above this note's level"): a DP-1 note can't go to the dosing-pump family, which holds CHL-A/B in the
   supervisor-only chlorine zone. A `site` scope leaves such assets out rather than refusing. So `reach` names only
   assets anyone who can read the note may see, and the decision's objects are the note and its Finding only.
4. **Who is told.** Verification tells each assignee of a work order that is not closed or cancelled on an asset in
   `reach` (open or upcoming), once per person, only when that person's own view holds the note and the work order:
   `<verifier> verified a field note for <scope>: "<text>" (<note>, from <source tag>). It applies to your <WO> on <tag>…`.
   The notification is the person's (`to`, `audience`), at the note's level, `aboutId` the note. Its undo takes the
   notifications with it. `<scope>` reads "HLP-B only", "the Hydrava HSC 350-500 family" or "the whole site".
5. **Re-verification.** A verified note past its review date can be verified again (the Phase 3 shortcut is lifted):
   a new review event, a new review date, the scope may change, no second Finding. A verified note not yet due is
   refused as before.
6. **Where a note reaches.** One rule, `notesReaching(view, asset)` in `src/brief.mjs`, read at the viewer's view:
   not withdrawn, not a candidate, and its own asset, or in its `reach` when verified, or (unverified) on an asset of
   the same template, as Phase B ruling 7 did. Used by:
   - the brief's watch-outs (verified ones first after this asset's own; a sister's named by its tag; ", verified" in
     the bracket; a note with no step reads "On <tag>: …"; a site note from another template needs no matching
     procedure);
   - `asset_context` notes (so the board agent and the Site Agent), each with `verified`, `scope` and `by`, the
     author's role as a label (never a name or id);
   - the Copilot's insight notes (its "what happened before" lines say "from <tag>" for a sister's).
7. **Odoo technician notes are mined into candidates.** The sync reads each `x_tech_notes` line (already cleaned: a
   person WaterOS does not hold is `[withheld]`, A2 ruling 8) and keeps a line holding advice: a sentence or clause
   that starts with measure, rig, rod, break, torque, check (not "check valve"), order or clear, or that says always or
   never. Lines with the same words on one template are one candidate, on the newest job's asset, with every job as a
   source. The candidate: id `KN-ODOO-<request id>-<line>`, `status: "candidate"`, the current procedure of the
   template and the step whose parts the line names (else no step), `at` the job's done date, Odoo provenance. Its
   author is the work order's assignee, a person; a job by someone WaterOS does not hold (Johan Coetzee, retired) has no
   author id and `authorLabel: "former staff, from Odoo"`. It is redone at each start like the rest of the sync, and a
   verified one is WaterOS's (A2 ruling 3) and kept.
8. **Debrief runs when a work order closes.** Once per work order, as the person whose action closed it: a job's last
   step on chat or over HTTP, or `update_work_order` to closed (`runtime.debriefClosed`). It drafts its questions as
   before. `answer_debrief { documentId, answers }` (human-only; the work order's assignee or a supervisor) stores the
   answers and parses each real answer ("no", "none", "n/a" and blanks are skipped) into a candidate note authored by
   the answerer, at the step it names ("step 8") or the step of the part it names. My work lists my open debriefs with
   a box per question.
9. **Procedure Steward turns verified notes into a suggestion.** For a verified `family` or `site` note on a step of a
   released procedure, the Steward records one Suggestion (`signal: "verified-note"`, key the note id) for each
   current c-author holder, carrying a `proposal`: the procedure's steps with that step's text followed by the note's
   (each step keeps its permit, isolation, reading and minutes), reason `Verified field note <id>: <text>`. Accepting
   it in Studio runs the holder's own `propose_procedure_version`, as the Odoo SOP suggestions do (A2 ruling 13): the
   agent never proposes a version (human-only stays). `record_suggestion` allows the Steward this one signal for a
   c-author holder; every other suggestion is still only for the person whose work it reads. Once per note and person.
10. **Stale notes come up.** The Steward's weekly flag names a procedure's verified notes past their review date; the
    Knowledge Hub lists them under "Due for re-verification" with Verify.
11. **The next Shift Handover** lists the notes verified since the last handover draft (else the last 24 hours) that
    its view holds: `Verified note <id> for <scope>, from <tag>: <text>`.
12. **The Knowledge Hub** (Records, Knowledge; no new menu item) lists notes in four groups (to verify: candidates and
    drafts; due for re-verification; verified; with source tag, step, status, author name for members, the scope and
    how many assets it reaches), corrections and open issues, beside findings and feedback. Engineers get a scope
    choice and Verify on each note to verify or re-verify. `GET /api/knowledge` reads at the viewer's view; an
    author's name is a member's UI only (no Claude path reads it).
13. **The field note at the step** on the procedure card gets a step choice, defaulting to the next step, so a note
    can be filed on any step of the running job.

**Tasks:**
- [x] **E1** Verify with scope, reach, level refusal, notifications, re-verify (rulings 2–5).
- [x] **E2** `notesReaching` in the brief, `asset_context` and the Copilot (ruling 6).
- [x] **E3** Odoo technician notes mined into candidates (ruling 7).
- [x] **E4** Debrief at close and `answer_debrief` (ruling 8).
- [x] **E5** Procedure Steward suggestion and stale flag; Shift Handover lines (rulings 9–11).
- [x] **E6** `/api/knowledge`, the Hub's lists and Verify, My work's debriefs, the field note's step (rulings 12–13).
- [x] **E7** The worked example end to end (Nomsa, Megan, P-029 on HLP-D, the RWP pumps, the step 8 proposal), and
  the full suite green (1189 before).

**Outcome (2026-11-20):**
- Suite: 1209 tests, all passing (1189 before plus 20 in `test/phase-e.test.mjs`). No older test changed.
- The worked example (`E7`, over HTTP): P-028 files the note on HLP-B step 8; P-009 plans an HLP-D job for P-029 and an
  RWP-A job for P-030; P-029 can't verify (403); P-002 verifies for the family; P-029 is told, the note is the first
  watch-out of his HLP-D brief ("On HLP-B, step 8: … (KN-…, verified)."), it is in the RWP-A job's brief and in RWP-A/B/C's
  `asset_context`; the Steward, run from the Agent Hub by P-002, puts step 8 as "Inspect the shaft sleeve for scoring and
  measure the OD. Sleeve oval, not undersize: measure the OD at three points." to P-002 and P-003 once each; P-002
  proposes it as v4 (draft) and the works manager is told.
- With the Odoo emulator synced, 11 candidates are mined, six of them Johan's (no author id, "former staff, from Odoo").
- Fixed during the work: the Steward run by an engineer can't see another author's suggestions, so `record_suggestion`
  itself refuses a second one for the same note and person (test `E7`).
- Known limits:
  - No photo on a field note: there is no upload path to reuse.
  - `reach` is fixed at verification: a pump added to the family later is not in it until the note is verified again.
  - A `site` scope leaves out assets above the note's level rather than refusing; a `family` scope refuses.
  - The miner's advice verbs and the step-from-text rule are tuned to the Riverbend notes (a `shortcut:` comment marks
    them); a lesson naming no part with a six-letter word (the rigging, the split joint, the seal flush) has no step.
  - The Steward's wording is the step's text followed by the note's, deterministic; an author who wants other words
    dismisses it and proposes their own from the released procedure's page.
  - Debrief answers are given on My work only (not on the works chat, which already asks its own end-of-job question).
  - The Studio's "Suggested for you" heading still says each suggestion comes from your own work; a Steward
    suggestion comes from a verified note (its title says so).

### Phase E review

- [x] **Review round 1: FAIL, fixed.** Tests first, in `test/phase-e-review-1.test.mjs` (10). Revised rulings:
  - **C1 (rulings 9, 3).** A procedure is read at the lowest level of itself and its template's assets
    (`procedureLevel` in `src/boards.mjs`; today that is technician for every procedure). The Steward never builds a
    suggestion from a note above that level, and never puts one to a holder below the note's level. `record_suggestion`'s
    Steward exception refuses such a holder. `propose_procedure_version` refuses step text or a reason that carries the
    words of a note above that level, naming nothing ("step 2 carries a note above the level this procedure is read at"),
    so the rule holds whoever drafts the version. A supervisor-zone CHL-A note verified for the dosing-pump family
    reaches DP-1/DP-2 as before (it stays at its own level) but never goes into the procedure.
  - **C2 (rulings 6, 7).** The Copilot's whole Claude context and question go through the withholder and the unnamer
    (`forClaude` in `src/kg/tools.mjs`, where the unnamer now lives, shared with the board agent). A mined Odoo note
    names a held person by role ("Stripped with a millwright."), never by name.
  - **I1 (rulings 5, 11).** A withdrawn note is never verified. The Shift Handover and the Steward pass on only
    `verifiedLive` notes (verified, not withdrawn; `src/brief.mjs`).
  - **I2 (ruling 8).** The Debrief is drafted at the work order's own level, for the job's people (the assignee and the
    closer as its audience), so P-029 answers it when P-009 closes his HLP-D job. `draft_document` lets an agent name a
    level between what the draft is about and its own clearance, never outside that. One E4 line changed: another
    technician (P-029 on Nomsa's job) now gets "not found" instead of "the person who did the job, or a supervisor".
  - Minors: undoing a close withdraws its unanswered Debrief (an answered one is kept: its answers are notes) and the
    next close drafts a new one. A mined lesson's id is its first job's (`KN-ODOO-<first request id>-<line>`), so a
    newer job repeating it is no second note beside a verified one; the six multi-job lessons' ids changed
    (KN-ODOO-136-1 is now KN-ODOO-1-1).
- Known limits:
  - The procedure check matches a note's words as written; a paraphrase passes it, so the Steward's level check is the
    guard for the Steward's own wording.
  - The miner replaces full names only; a bare first name or surname in a mined line stays in the stored text (members
    see it). Corrected in round 2: until then only the Copilot and the board agent ran the unnamer; since round 2 every
    Claude path does (see below).
  - Only the closer and the assignee see a Debrief (and managers); another supervisor can't answer it.
- [x] **Review round 2: FAIL, fixed.** Tests first, in `test/phase-e-review-2.test.mjs` (10). Revised rulings:
  - **K1 (rulings 6, 7).** Every KG tool result but `people` goes through the withholder and the unnamer, in the one
    place the tools wrap results (`scrub` in `src/kg/tools.mjs`), so the Site Agent, MCP, the board agent and the
    `/api/assets/:id/context` chips all drop a bare first name or surname. The Site Agent's own text to Claude (the
    question, its preface, `show_on_map` replies) goes through `forClaude` at the asker's view unless a board passes its
    own reader. Members' own screens (the Knowledge Hub, notes, boards) keep names. `people` stays the one door to people
    data, by name, as before; the Site Agent never offers it.
  - **I-a (rulings 5, 11).** Withdrawing a note, by an undo of `add_knowledge_note` or of `answer_debrief`, also
    withdraws and unverifies the Finding its verify made (`withdrawNote` in `src/actions.mjs`); its undo brings both
    back. Every Finding read that passes text on filters `verified` (asset context, Copilot, RCA); the Knowledge Hub and
    the object page leave out a withdrawn Finding.
  - **I-b (ruling 9).** `propose_procedure_version` checks only live notes above the procedure's level that the
    proposer can see: a note they can't see they can't have copied, and the refusal no longer tells them it exists. A
    copy is a run of the note's whole words, at least 5 words or 25 characters, in any case, spacing or punctuation,
    in any string of any step (text, hazard, a reading's part name) or the reason. A note shorter than that blocks
    nothing.
  - Minors: an agent naming a draft's level must name an `aboutId` that resolves (and an `assetId`, if given, must
    resolve). The sync mines no candidate when a note with the same lesson (family and text) is already held under
    another id, so state saved before the first-job ids keeps KN-ODOO-136-1 and gets no KN-ODOO-1-1.
- Known limits (round 2):
  - A note under 5 words and 25 characters can be copied into a procedure; the Steward's level check still guards its
    own suggestions.
  - The sync's lesson match is on exact text per family; an older note since edited by hand gets a new mined twin.
- [x] **Review round 3** (Phase E), tested first in `test/phase-e-review-3.test.mjs`.
  - C1: a bare name next to a hyphen, digit or underscore ("Zanele-style", "ex-Botha", "Zanele2") passed the unnamer on every
    Claude path. The unnamer now treats a name as a token between non-letters, takes a particle surname whole (any
    spacing) and by its last word, and withholds any spelling of a person id ("p-030", "P030", "P-030-approved").
    Priorities (P1–P4) and plant ids are left alone.
  - M1: cypher rows go through the unnamer too.
  - M2: a note of 3+ words and 15+ characters, copied whole, is refused.
  - M3: withdrawing a note removes the notifications its verify sent. A withdraw is itself a reverse, which nothing undoes,
    so its returned undo is never run.
- Known limits:
  - The unnamer also takes a staff name that is a common word ("Zulu time", "a precious gift"). No equipment word collides.
  - Deliberate Unicode obfuscation of a name or a copied note (zero-width spaces, homoglyphs) passes, the same class
    as a paraphrase.
  - The miner's role substitution keeps the old token rule, so a stored note can keep a hyphenated name. Members
    may read it; Claude never sees it.
- [x] **Review round 4** (Phase E). C1: an isiZulu prefix joined to a name ("uZanele", "noSipho", "kaZulu") hid it
  from the unnamer; this is natural writing, not obfuscation. A lower-to-upper change is now a token edge, which also
  covers CamelCase joins ("ZaneleZulu", "vanWyk"). Person ids are now caught with any separator (space, underscore, dot,
  en dash) and with extra zeros ("P-0030"). Field names ("assetId", "workOrderId") are unchanged, and the
  over-redaction sweep found no equipment word lost.
- Known limits:
  - A tag "P-12" to "P-45" would be read as a person id. No such tag exists in the data.
  - Lowercase joins ("zanelezulu@…") and the Afrikaans diminutive ("Wernertjie") pass.
- [x] **Review round 5** (Phase E): the reviewer judged the design rather than single forms. The unnamer is rebuilt:
  - Matching is case-blind through per-letter classes, with no `i` flag, so case edges hold both ways: lower-to-upper
    ("uZanele", "LeRoux", "ZaneleZulu") and an upper before upper-lower ("UZanele", "OZanele", the capitalised
    isiZulu prefix).
  - Matching runs on a same-length copy with accents folded, and invisible characters (NUL, zero-width, soft hyphen)
    are dropped first, so they can't split a name.
  - Person ids are caught with any dash, `_ . # / :`, or two digits with no separator ("P30").
  - A `Person.aliases` list holds known-as names. The seed fills it with no random draw (Piet, Refi, Johnny, Mari), so
    ids and names are unchanged.
- Known limits:
  - Initials ("HvW", "ZZ").
  - All-caps joins ("ZANELEZULU", "ASK UZANELE").
  - Nicknames not on the aliases list.
  - Inflected forms ("Zaneles").
  - Deliberate Unicode homoglyphs.
  - Real staff data needs its known-as names entered.
- [x] **Review round 6** (Phase E). Important: a particle surname joined without a space ("Vanwyk", "hendrik.vanwyk@…")
  passed; a space in a name now matches any spacing or none, which also catches lowercase full-name joins. Minors fixed:
  - a character whose fold changes length is kept as is, so redaction positions never slide;
  - combining marks and direction or variation marks are dropped before matching;
  - curly apostrophes are matched as straight ones.
- Known limits: all-lowercase isiZulu prefixes ("nozanele"), as the lowercase twin of the all-caps joins; a name that
  is half of a hyphenated first name ("Louise" of "Mari-Louise"). No seed person has either.
- [x] **Review round 7** (Phase E). Important: the unnamer stripped invisible characters after the withholder had run,
  so a soft hyphen or zero-width space inside a hidden tag, name or id ("CHL­-B", pasted from a PDF) rebuilt it in
  plain text for Claude. The withholder now drops them first, which also covers the board-side copy shown on screen.
- Known limits:
  - Claude-bound text loses every combining mark, so decomposed accents and non-Latin scripts degrade. Units are unaffected.
  - The Steward checks an author's clearance against the note's level, not the procedure's. Every procedure is read
    at technician level today.
- [x] **Review round 8** (Phase E).
  - C1: hidden tags reached Claude and MCP as object keys, for example a plant model's `bindings` keyed by "CHL-B".
    The board ask path also ran only the unnamer.
    - The tool scrub and `forClaude` now clean keys too.
    - The board path runs the full Claude scrub (withholder, then unnamer) at the board's level.
  - I1: snippets were cut before they were scrubbed, so a hidden term at the cut leaked in part.
    - The documents tool now scrubs, then cuts.
    - The board preface's chat turns and closed-board memory now scrub before cutting.
- Known limit: the withholder needs a word edge, so a hidden id or tag glued to letters ("xxAST-94429") passes. This is
  the same class as the obfuscation limits.
- [x] **Review round 9** (Phase E). Important: the board preface cut note and answer cards at 500 characters before
  the withholder ran, so a hidden name across the cut leaked in part. `cardLine` now takes the scrub and runs it before
  cutting, for live and archived cards.
- [x] **Review round 10** (Phase E): a systematic map of every truncation on a Claude path. Fixed:
  - An over-long @agent comment is no longer cut to 500 characters before the ask. The ask refuses it ("a question is 1
    to 500 characters") and the comment stands.
  - The board preface's card lines and chat turns run both scrubs (withholder, then unnamer) before cutting.
  - The deterministic draft also scrubs before cutting.
  - An archive reason, or a permit request's note, over 500 characters is refused rather than stored cut.
  - One older test changed on purpose: `boards.test.mjs` "bad input is refused or bounded" now expects the refusal.
- Rule for later code: text bound for Claude is scrubbed whole, then cut. Text that is stored is kept whole or refused,
  never stored cut.
- [x] **Review round 11** (Phase E). Important: the fallback brief stored an earlier board's conclusion cut at 300
  characters after the withholder only, so a split staff name reached the next Claude ask. It now runs both scrubs
  before the cut. Minor: the Studio's text box has `maxlength="2000"`, the length the server reads.
- [x] **Review round 12** (Phase E). Important: with Claude off, the draft conclusion cut a note at 300 characters
  after the withholder only. Once the draft was confirmed, it was stored cut and Claude read the fragment ("Zanel")
  through the KG `read` tool. Fixed at the root: the board agent's `cut` never ends inside a word, so no cut leaves a
  fragment, whichever scrubs ran first.

### Phase F re-run

Report: `docs/superpowers/reports/2026-11-20-rerun.md`. Tests: `test/phase-f-rerun.test.mjs`.

- [x] **Work order closed under an open permit.** WO-26043 closed while PTW-00081 stayed open with 8 isolations
  applied, and nothing said so. Closing is not blocked. When the last `complete_step` or `update_work_order` closes a
  work order and an open permit on its asset has isolations applied, an Alert goes on the work order: "<WO> closed
  with <PTW> still open: hand back the permit and remove the isolations, then close it (close_permit)". The shift
  supervisor(s) who can see both are told, chosen as `request_permit` chooses (the actor's own supervisor, else every
  one who can see). The alert and notifications sit at the higher level of the work order and the permit. The close's
  undo removes them.
- [x] **`schedule_work` told no one.** The assignee is now told "<scheduler> scheduled you on <WO>: <title> (<tag>),
  <window>", only if their own view holds the work order (the tag only if it holds the asset). The undo removes it.
- [x] **Double full stop in the Steward's step text.** `stepWithNote` joins a verified note to its step with one full
  stop.
- Known limits, recorded and not fixed:
  - Isolations have no verifier sign-off: `record_isolation` (API and UI button) sets only `appliedBy`.
  - The board procedure card keeps showing the version it was added with (c10 stayed on v4 after v5 was released).
  - The board agent cites the asset (`[AST-85704]`), not the note id (KN-00114), so the note can't be traced from
    the answer.

## Phase G

### G1b — Odoo wins on status

Tests: `test/phase-g-odoo.test.mjs` (the emulator on port 0).

- [x] **Ruling (product owner, 2026-11-20).** Odoo is the system of primary record, so Odoo wins on a work order's end.
  When Odoo says Done or Cancelled and WaterOS's state differs, Odoo's state and close date are taken. This holds even
  on a work order WaterOS has changed. Every other field keeps the ruling-3 rule: WaterOS's changes are never
  overwritten. A stage that is not Done or Cancelled never overrides a live work order WaterOS changed. (Superseded
  for reopens by "follow Odoo both ways" below.)
- [x] **Mechanism.** Odoo's end goes through `update_work_order`'s own handler, so the running job is cancelled
  (`cancelJobs`), the close date is set (Odoo's, else today), and `permitLeftOpen` raises its alert and tells the
  supervisors. The change is tracked, so it is saved. `update_work_order` only proposes for a non-person actor, so the
  action service has an in-process `asSystem(action, params, id)` that runs the handler as `{ kind: "system", id:
  "ODOO" }`. No route reaches it. The Decision and the audit entry name `ODOO`, `actorKind: "system"`. The boot sync
  (`syncFromOdoo`) collects these ends while it applies, then runs them outside `untracked`. It does this for a work
  order WaterOS changed and for an untouched seed copy; Odoo's own untouched ones take the state as before.
- [x] **Stage poll.** `pollOdooStages(sys, odoo)` makes one `search_read` of `maintenance.request` for WaterOS's open work
  orders and one of `maintenance.stage`. Odoo-made orders are found by request id; WaterOS-made ones and seed copies by
  name. It applies the rule above and returns how many it ended. A second poll finds nothing open to end, so it is
  idempotent. `odooFor` runs it every `WWOS_ODOO_POLL_S` seconds on an unref'd interval: 60 by default, 0 turns it off,
  and anything lower than 5 becomes 5. A value that is not a number logs one warning and uses 60. Only one poll runs at
  a time, and a failed poll logs one line.
- [x] **Write-back scope.** A work order's stage follows WaterOS's state for every work order Odoo holds a request for.
  That covers WaterOS's own (APP), the Odoo-made ones (`odoo://maintenance.request/<id>`, found by that id) and seed
  copies (found by name). So a close or cancel in WaterOS is Odoo's record too, and no sync or restart reopens it.
  Creates and reservations stay APP-only. A close that came from Odoo reads the request, finds the stage already there
  and writes nothing.

**Review round 1** (a fresh reviewer failed a0a1b6f), test-first in `test/phase-g-odoo.test.mjs`:
- [x] **C1, a WaterOS change raced Odoo's end.** A job started (or a reschedule, or a cancel) between Odoo's Done and
  the next poll wrote In Progress over it, and the poll then saw nothing to end. Now `setStage` reads the request
  first. If its stage is Done or Cancelled, WaterOS's state differs, and the write-back did not set that stage itself,
  it writes nothing and applies Odoo's end at once (`odooEnds`). So a job started on a work order Odoo has just closed
  is cancelled straight away, and its person is told. WaterOS's own close is still WaterOS's to undo: the write-back
  remembers the stage it set, including at a create, so undoing that close reopens the request.
- [x] **I1, Odoo's end could be reversed.** `asSystem` decisions are final: `reversible: false`, no undo is kept, and
  so the board's Reverse button does not show. A supervisor's reverse is refused.
- [x] **I2, a lost stage write was never sent again.** `catchUp` now also sends the stage of every work order WaterOS
  ended (each one in saved changes). `setStage` leaves Odoo's own end alone.
- [x] **I3, seed copies were treated unevenly.** A seed work order with a same-name request is now linked: polled,
  ended at the sync even when untouched, and written back. `test/odoo-review-1` now expects a seed close in Odoo.
- [x] **M1/M8.** The poll's busy flag, 5 s minimum and bad-value warning are above. `odooFor` returns `pollEvery`, and
  the test covers default, 0, 2, 30 and a word.
- [x] **M2.** When a system actor ends a running job, the job's person gets a Notification: "Odoo closed <WO>: your job
  <EXE> on it has ended".
- [x] **M5.** A stage is a close when Odoo flags it `done`, whatever it is called. Otherwise its name decides, as
  before. A close is also written to Odoo's `done` stage.
- [x] **M6.** A cancel from a live state under an open, isolated permit raises the same alert as a close, titled
  "<WO> cancelled with <PTW> still open". This applies to anyone's cancel, not only Odoo's.
- [x] **M7.** `asSystem` runs only `update_work_order`, and only as a known system (`ODOO`).

**Review round 2** (failed 0bb5f95: no Critical, 3 Important), test-first in the same file:
- [x] **WaterOS's own stage is saved state.** Each work order keeps `odooStage`, saved with its changes: the stage id
  WaterOS last wrote to the request (at a create or a stage write), and Odoo's `write_date` read straight after. A
  request is "WaterOS's own" while it still holds that stage with that `write_date`. The in-memory map from round 1 is
  gone. This one rule serves C1's guard, the poll and the sync, and it holds across a restart. It resolves M-a (after a
  restart WaterOS's own close counted as Odoo's, and a re-close was blamed on ODOO). It resolves M-f (an Odoo user
  re-setting the same stage was invisible): their write moves `write_date`, so it is Odoo's.
- [x] **I-A, the poll overrode WaterOS's undo of its own close.** The poll skips a request that is WaterOS's own, and the
  sync does the same. The server's tick now runs `writeBack.poll()`, which waits behind the writes already queued, so
  it reads Odoo as WaterOS left it. Calls made while a poll waits share that one poll (M-g: three concurrent calls make
  one read).
- [x] **I-B, `catchUp` re-sent every old end on every restart.** A state change now sets `odooStagePending` on the work
  order (saved). It is cleared only once that state is in Odoo, or Odoo's own end has been taken instead. A later change
  keeps the mark for its own write. `catchUp` resends only the marked ones, so a request an Odoo user reopened after
  WaterOS's close stays reopened.
- [x] **I-C, the open-permit alert named another crew's permit.** `permitLeftOpen` now looks only at a permit that is the
  work order's own or names no work order. It raises nothing while another live work order has a running job on the
  asset. This covers the close path and the cancel path.
- [x] **M-b.** A state change to a work order ended by a system decision (`endedBy: "ODOO"`, set by `asSystem`) is
  refused: "… was closed in Odoo, its system of record; change its state there". Other fields can still be edited.
- [x] **M-c.** Every end Odoo gives a work order WaterOS holds goes through `odooEnds`, untouched ones too, so it is
  decided, flagged and saved. The sync's field patch never carries `state` or `closed` for an end.
- [x] **M-d.** A permit left open is flagged once per end: only a close or cancel from a live state raises it, so
  cancelled then closed raises one alert.
- [x] **M-e.** A stage's name decides first; Odoo's `done` flag counts only for a stage whose name WaterOS doesn't know.
  So a Cancelled stage flagged done is still a cancel, and a close is written to the stage named Done before any other
  done stage.

**Follow Odoo both ways** (product owner correction, 2026-11-20; it replaces the "never reopen" rule):
- [x] **Odoo's reopen is followed.** WaterOS may hold a work order ended (closed or cancelled) while Odoo's request
  is at a live stage. Then WaterOS reopens it to the mapped state through the same system path: `update_work_order` as
  ODOO, final and audited. The close date is cleared and `endedBy` is cleared, so people may change it again. The
  assignee and everyone who had a job on it are told: "Odoo reopened <WO> (<state>); start a new job to work it". A
  cancelled job is not brought back.
  - This covers an end Odoo decided, and also WaterOS's own close that an Odoo user later reopened for rework. Since
    I-B, `catchUp` resends only pending writes, so that reopen is followed, not written over.
  - It is not followed when the stage is WaterOS's own write (`odooStage`), or when WaterOS's end has not reached Odoo
    yet (`odooStagePending`).
  - A live stage still never overrides a live work order.
  - People still can't change the state of a work order Odoo ended (M-b).
- [x] **Poll and sync.** The poll now reads every work order WaterOS changed, ended or not, so it sees Odoo's reopen,
  and Odoo's Cancelled over a Done (this resolves M3 for those). The sync routes a reopen through the same path.
- [x] **No echo.** A state WaterOS takes from Odoo is never written back. Doing so could overwrite a stage Odoo moved
  to since: the write-back used to echo Odoo's Done after a quick Odoo reopen. A setStage also leaves a stage alone
  when Odoo's stage already means the same state (Odoo's Permit for scheduled).
- [x] **Permits: Odoo's close wins** (G2 round-2 finding). A permit WaterOS holds open, changed in WaterOS or not
  (a verified isolation, say), is closed when Odoo closes or cancels it.
  - The close goes through `close_permit` as ODOO (added to the `asSystem` allowlist; it takes Odoo's close time). It
    is final and audited, at the sync and on the poll. The poll reads the permits WaterOS holds open, by name.
  - So a stale open permit no longer keeps intrusive steps unlocked, and no longer blocks a new permit on the asset.
  - A permit is **never reopened from Odoo**: a closed permit staying closed is the safe direction, and a reopen is a
    fresh permit.

**Review round 3** (failed 5ae3276: no Critical, 3 Important), test-first in the same file:
- [x] **1. Ownership by stage only.** `odooStage` now holds just the stage id WaterOS last wrote or agreed to. The
  `write_date` compare is gone, so an Odoo user's edit of another field (description, duration, assignee) no longer
  turns WaterOS's own Done into Odoo's. The poll, the sync and the write-back drop the mark as soon as they read a
  different stage. So an Odoo user's later re-Done (after WaterOS has seen the reopen) is Odoo's.
  - When Odoo's stage already means WaterOS's state, the write-back records it as agreed. Otherwise a later WaterOS
    reopen of a close both agreed on would be shut again.
- [x] **2. Odoo closing a permit under running work.** When a system closes a permit, the people running jobs on the
  asset and the permit's holder are told: "Odoo closed permit <PTW> (<tag>): intrusive steps are locked until a new
  permit is open; N isolation(s) still applied". Only people who can see the permit are told.
  - If isolations are still applied, an alert goes on the permit, "<PTW> closed in Odoo with isolations still applied:
    remove them, or open a new permit for the work under way", and its shift supervisors are told.
  - The job is not cancelled: its intrusive steps lock, which is the safe direction.
- [x] **3. Upgrade.** At each start, before the sync applies anything, `markOldEnds` marks pending each work order with
  all of these: WaterOS ended it by a person's decision (an `update_work_order` end, a last `complete_step`, a reversed
  create); it is in saved changes; Odoo holds its request; and it has no `odooStage`, no pending mark and no
  `endedBy`.
  - So the first start under the reopen rule keeps WaterOS's old ends and sends them once ("WaterOS's end stands"),
    instead of reopening them from Odoo's older stage.
  - **Emulator restart, decided:** a regenerated Odoo puts a request back at its generated stage, and WaterOS's
    `odooStage` no longer matches. If that stage is live, it reads as an Odoo reopen and is followed. That is "Odoo
    wins": a reset Odoo is a new record. Acceptable for the emulator; a real Odoo is not regenerated.
- [x] **Minors.**
  - The open-permit alert is one per work order and permit. A close after a reopen re-raises the resolved alert
    without telling anyone again.
  - Odoo's reopen resolves the alert, and so does any `close_permit` of the permit named. A person's close undoes it.
  - A reopen notice goes only to people who can see the work order.
  - `setStage` reads the request again just before its write, and decides afresh if the stage moved. This narrows the
    race; it doesn't close it.
  - The poll first re-queues every pending stage write, so a write that failed while WaterOS runs is sent within one
    poll, not only at the next start.
  - The poll watches an ended work order WaterOS changed for 90 days after its close; a cancel, which has no date,
    always.
- [x] **A permit's isolations are Odoo's** (G2 round 3, I-1). A WaterOS verify or recorded isolation puts an Odoo
  permit in saved changes. The sync still takes its `isolations` from Odoo, and so does the poll (review 4). So an
  isolation Odoo lifts or un-verifies goes.
  - A WaterOS person's verify carries over only while Odoo lists the very same isolation, still unverified there: the
    same `isoId`, point, kind, lock number and applier. Odoo's line id and applied time are also compared when Odoo
    gives them. Odoo's own verify, once withdrawn, is not carried.
  - *Corrected in review 4:* positional ids alone are **not** safe. Before, a new lock Odoo put in the old one's place
    on the same point, by the same applier, inherited the old verify. The full identity match is what fails safe now.
  - Isolations WaterOS recorded itself (`ISO-…`) are kept.

**Review round 4** (failed 70aed58: no Critical, 3 Important, 1 Minor), test-first in the same file:
- [x] **I-1, a verify carried onto a new lock.** Fixed by the identity match above (the r3 probe case is tested).
  - The isolation mapping is now one helper (`isolationsOf`) shared by the sync and the poll. It keeps Odoo's line id
    (`odooLine`) and applied time (`appliedAt`) when Odoo sends them.
  - The emulator's ids are unchanged (G2's tests key on `PTW-1180/n`).
  - *Limit (closed in review 5):* the emulator then sent neither field. So the same lock number put back by the same
    person on the same point, at the same position, read as the old lock.
- [x] **I-2, a same-state stage move dropped WaterOS's mark.** A stage that means the same state as WaterOS's (a second
  done-flagged stage, say) now moves the mark there as agreed, in the poll, the sync and `setStage`. A later Odoo
  reopen is then followed, not written over.
  - `markOldEnds` is now a true one-time migration. It runs only while the saved flag `MIG-ODOO-STAGE-1` is absent,
    then writes it. The flag is a hidden `Migration` object: manager-only, empty audience, and excluded from the KG
    tools' private set.
  - It also marks only work orders whose latest state decision was a person's, not the system's.
  - And only ones whose Odoo request never held an end (no `x_done_at`, no `close_date`). A request that did either got
    WaterOS's end, or ended itself, so its live stage now is Odoo's later move and is followed (the r2 old-build case).
- [x] **I-3, isolations reached WaterOS only at a start.** The poll reads WaterOS's open permits by name, in any state,
  with their isolations.
  - A closed or cancelled permit closes, as before.
  - An issued one takes `odooIsolations` as a tracked change, so a lift or un-verify locks steps within one poll.
  - Appliers come from Odoo's employees, read afresh in each poll that has a live Odoo permit (review 5 dropped the
    cache).
- [x] **M-1.** Undoing a `close_permit` brings back an open-permit alert only while its work order is still closed or
  cancelled.

**Review round 5** (failed 3164a95: no Critical, 3 Important), test-first in the same file:
- [x] **I-1, a verify carried between two outsiders.** When neither applier is a WaterOS person, both read as
  `appliedBy: null`. Each isolation now also keeps Odoo's own applier id (`odooApplier`), and the identity match
  compares it.
- [x] **I-2, the same lock lifted and put back between two reads.** Two fixes, both tested:
  - (a) The emulator now gives every isolation line an `id` and an `applied_at`. Generated lines are numbered in record
    order with their permit's issue time, so there are no new random draws and the determinism tests hold. A line
    written without an id gets the next id and the write's time; a line that keeps its id keeps its time. The sync maps
    them to `odooLine` and `appliedAt`.
  - (b) **Fail safe by default.** Each permit keeps Odoo's `write_date` from WaterOS's last read (`odooIsoAt`). The sync
    and the poll read it. WaterOS never writes a permit to Odoo, so a moved `write_date` is always an Odoo edit.
  - A WaterOS verify is carried only while that `write_date` is unchanged. So **any Odoo edit of the permit clears
    WaterOS's verifies**: steps lock and a supervisor verifies again, the safe direction. This applies even when line
    ids are present, since a write can reuse an id.
- [x] **I-3, the name cleaner was cached.** The employee cache is gone. Each poll with a live Odoo permit reads
  `hr.employee` once. So a person added in Odoo after the start and named in an isolation's text is withheld (POPIA
  ruling 8). A link Odoo corrects holds at once: the real applier can't verify their own isolation. A dangling applier
  id costs nothing extra.
- Known limits, recorded:
  - Any Odoo edit of a permit (a note, say) clears WaterOS's verifies on it; a supervisor verifies again.
  - A permit saved before round 5 has no `odooIsoAt`, so its WaterOS verifies are dropped at the first read after the
    upgrade (the safe direction).

**Review round 6** (failed 2cf4913: 1 Important regression), test-first in the same file:
- [x] **I-1, the poll froze an Odoo permit.** When only the permit's `write_date` had moved, the poll's write ran as a
  WaterOS change. The permit then counted as WaterOS's, and the sync left its fields alone from then on: the holder and
  the note stopped following Odoo.
  - The poll's isolation write is now untracked, as the sync's is. A WaterOS verify is still saved, because
    `verify_isolation` itself is tracked.
  - Test: Odoo changes the receiver and note → poll (the permit stays untracked) → a restart takes Odoo's holder and
    note, and a later note too.
- [x] **M-1.** An isolation's kind and lock number now go through the name cleaner, like its point, in the sync and
  the poll.
- [x] **Telling people about cleared verifies.** When an Odoo edit clears WaterOS verifies on an open permit (the
  `write_date` gate), the permit's shift supervisors who can see it are told once per Odoo edit: "<PTW> changed in Odoo:
  N isolation verification(s) cleared; verify again before intrusive steps". No person is named.
  - The notice id includes the permit and its `write_date`, so it isn't repeated. It comes from the poll or the sync,
    whichever reads the edit first.

**Review round 7** (passed 2cf72bc; one Minor fixed):
- [x] The sync no longer sends "verify again" notices for a permit Odoo has closed. Before, a permit closed in Odoo
  while WaterOS was down sent them at restart. Now the cleared-verify count is taken only for a permit that stays open.
  Tested.
- Known limits (earlier rounds), recorded:
  - M3 remains for an ended work order WaterOS never changed (not saved state; it is followed at the next start's
    sync) and for one closed more than 90 days ago (its reopen waits for the next start's sync).
  - M4: Odoo's Done with no close date takes today's date in WaterOS, and that date is not written back to Odoo.
  - An Odoo-made work order WaterOS never changed is not saved state. So if Odoo ends it while WaterOS is down, the next
    start makes it already ended: no decision and no open-permit alert. The poll catches it while WaterOS runs.
  - A stage that leaves and comes back between two reads (Done, then a reopen, then Done again) is not seen. Odoo's
    `mail.tracking.value` would show it.
  - Odoo has no compare-and-set, so an Odoo user's change landing between WaterOS's last read and its write is
    written over (review 3, q6a). The next poll reads WaterOS's stage as its own.
  - Every flap of an Odoo stage still sends one job-ended and one reopen notice; only the open-permit alert is deduped.
- [x] **Resolves** Phase B review round 4, M-1 (Odoo could not close a work order WaterOS had a job on).

### G1a — private records in the KG

**Ruling (product owner, 2026-11-20).** Other people's private records are fed into the knowledge graph, so Claude,
reading the KG for someone allowed to see them, can use them. "Allowed" is exactly that person's own `ont.view`, the
rule the UI routes already use (`/api/channels`, `/api/channels/:id/messages`, `/api/executions`); nothing is widened.

| Record | Technician | Supervisor | Manager (with an id) | Board agent (no id) |
|---|---|---|---|---|
| Message, Channel | the chats they are in | the chats they are in | all | none |
| Execution (job) | their own jobs | jobs naming them (their crew's, as shift supervisor; project jobs they run) | all | none |
| Person, Competency, Presence, Participant, Feedback, Notification | none | none | none | none |

The audiences already existed: a Channel's is its members, a Message carries its channel's, and an Execution's is
the person, their supervisor and the engineers (`openExecution`, the seed's past jobs; project jobs name the person and
their lead). So an engineer reads every job, as the UI already allows.

**What changed.**
- `src/kg/tools.mjs`: `PRIVATE` (now exported) is `PEOPLE + Notification` minus Channel, Message and Execution, so
  `sees`, `kept`, `resolve` and the scrub's `hidden` admit those three wherever the viewer's view holds them.
  - `get` reads them through the view (whichever backend answers) and returns a shaped record: an Execution as its
    step records `{ step, state, value, inBand, minutes, note }` (inBand judged against the pinned spec or the part's
    band, as `pastJobs` does), with `by` the person's role; a Message as `{ channelId, direction, at, from, text,
    inReplyTo }`, `from` the sender's role (a contractor's label, "works" for the works number); a Channel as its
    kind, group name, project and members' roles. Never an address (phone number), a person id, the audience,
    media or the parsed fields.
  - `events` takes two more kinds, `Execution` and `Message` (not in the default), shaped the same way.
  - `search` and `neighbors` return them from the memory backend, pruned to the view.
  - Everything still goes through `scrub` (withholder, then unnamer): names, aliases and person ids in a message's
    text or a step note reach Claude as `[withheld]`; the person is only ever a role label.
- `src/site-agent.mjs`: `citationsIn` excludes `PRIVATE` (was `PEOPLE`), so a cite of a chat, message or job the asker
  sees is labelled; a notification is no longer citable.
- Unchanged: the board agent (reads as `{ id: null }`, in no audience); `writeAnswer` (a Claude answer is already kept
  at manager or above); the Copilot (its `assetContext` keeps the person-free `pastJobs` summaries: a manager wanting
  the raw step records asks the Site Agent or MCP, which read them through the tools); the `people` tool and its
  removal from the Site Agent.

**Atlas.** These records stay WaterOS-only. `ATLAS_TYPES` and the write-through's `MIRRORED_TYPES` are allowlists of
plant types, and Atlas answers every zone to any token with no notion of an audience, so sending a chat there would
put an audience-limited record where WaterOS is not the gate. No Atlas change; `get` and `events` read the view
whichever backend is configured.

**Known limits.**
- On the Atlas backend, `search` and `neighbors` do not find chats, messages or jobs (Atlas does not hold them); `get`
  and `events` do. Add view-side hits to those two if the Atlas backend goes live.
- A role label can still point at one person where only one holds the role (works manager, safety officer), as in
  Phase E ruling 6.
- An engineer's Claude reads every job's step records, because the Execution audience names every engineer.

**Review round 1 (clearance reviewer, 2026-11-20).** Failed on two criticals, one important and two minors; fixed
test-first in `test/phase-g.test.mjs` ("G1a review"), each test seen failing first.
- **C1, C2: a stored Claude output kept the words of a private record without its audience.** A ProjectSnapshot was
  stored at the asker's clearance with no audience, so a peer outside the chat (or another technician) and the board
  agent read it; an Answer was raised to manager but the board agent, reading as nobody at manager, still got it.
  - The tool layer now records what was read. Each scrubbed tool's `run(input, viewer, read)` adds to `read` every
    record with an audience that its result holds (by the ids in the result before the scrub, only those the viewer's
    view holds). This covers chats, jobs, Issues, Drafts, Suggestions and earlier stored answers, whether Claude cites
    them or not. The Site Agent passes one `read` set per turn and keeps it server-side; it is never returned.
  - `audienceOf` (`src/answer-evidence.mjs`) is the intersection of the audiences of everything the turn read or
    cites. `writeAnswer` and `writeSnapshot` store it as the output's `audience`, so only people in every source
    audience read it. An empty intersection leaves only a manager with an id. A nobody reader (the board agent) never
    reads an audience record, by the ontology rule. An output that read nothing private is stored as before.
  - `quotesBoard` also blanks, for a nobody reader, a stored Answer or Snapshot citing any record with an audience:
    one stored before this fix has no audience of its own.
  - The other stored Claude outputs were checked. The Copilot stores nothing. The board agent asks as nobody, so it
    reads no audience record and its board chat and conclusion drafts can't carry one. Board passages are written by
    people.
- **I1: person ids in other spellings.** The unnamer's id match takes P or fullwidth Ｐ, then up to three
  non-alphanumerics of any kind (spaces, tabs, newlines, NBSP, U+2212, `(`, `=`, `+`, `|`, `#`, `,`), then 2–4
  digits in any script, read by value (`０３１` is 031). A P after a letter or digit (`10PAC10AP001`), or with one
  digit (P1–P4), is untouched; the Phase E keep-lists still pass.
- **M1: phone numbers.** A Message's text and an Execution step's note lose SA-shaped numbers (`+27 60 000 1031`,
  `060 000 1031`); readings and dates are untouched.
- **Limits recorded, not fixed:**
  - M2: a personal chat's id carries its person's id (`CHN-P-028`), so Claude reads it as `CHN-[withheld]` and can't
    cite the chat; it cites the message ids instead.
  - M3: initials ("ZZ"), a three-letter prefix ("Zan"), digit-for-letter spellings ("N0msa"), "person 31" and a split
    id ("P-0 31") still pass the unnamer.
  - M4: a ProgressClaim copies a chat message's text with no audience (the seed in `src/generate.mjs` and the claim action in `src/actions.mjs`),
    so the claim's text is readable outside the group chat. That predates G1a.
  - `audience` lists person ids, so a stored output now names the people it is for. It is the same field every Issue
    and Draft carries, and no tool hands it to Claude (the scrub drops person ids).

**Review round 2 (clearance reviewer, 2026-11-20).** Passed with no critical. One important usability defect and
four minors are fixed test-first in `test/phase-g.test.mjs` ("G1a review 2"); each test was seen failing first.
- **I-1: plant pressures were withheld as person ids** ("P 12 bar", "P=40 kPa", "P > 25 bar trip", "P 12.5 bar"). The
  unnamer now withholds P plus digits only when the digits name an existing person and either:
  - the digits are zero-padded (ids always are, so "P-031" and "P=031" still go); or
  - no decimal or unit follows (bar, barg, kPa, MPa, psi, m, mm, %, °, l/s, m³/h, kW, Hz, rpm, mg/l, NTU), and the
    separator holds no comparison sign (= < > ≤ ≥ ≈ ~).
  A token equal to the tag or position tag of a plant object the reader sees ("P-12") is kept as a tag.
- **M-a: more id spellings.** Before matching, each character is NFKC-folded on its own, with an index map so a cut
  lands on the text as written: 𝐏, ℙ, Ⓟ and Ｐ become P, and ①, ³ and ０ become digits. The match allows up to eight
  separators and 2–6 digits ("P-00031", "P - - - 031"). A P that follows a lower-case letter also counts ("callP-031").
- **M-c: fail closed.** A Channel, Message or Execution with no audience array reads, in the KG tools, as audience []:
  only a manager with an id sees it. The tools build their views through `viewFor`, which records the viewer, and
  `resolve` now goes through `sees`. `audienceOf` treats such a record as [] too.
- **M-d: always stamped.** `writeAnswer` and `writeSnapshot` always write `audience`, null included. `quotesBoard`
  gives a nobody reader no text from a model Answer or Snapshot that has no `audience` field at all: one stored before
  the read check.
- **M-e:** a project board's prefill skips a snapshot with any audience, an empty one included (`src/boards.mjs`).
- **Limits recorded, not fixed:**
  - M-b: the phone pattern covers SA-shaped numbers only, and may take a long digit run that starts with 0.
  - M-f: 1:1 chat ids are not citable (`CHN-[withheld]`), as M2 in round 1.
  - Chat text is copied without an audience into KnowledgeNotes and Issues by the agents in `src/agents.mjs`. This
    predates G1a, like the ProgressClaim copy (M4).
  - The MCP server hands the `people` tool to its clients by design; only the Site Agent drops it.
  - "P 12" with no unit, or with an unlisted unit, still reads as P-012 when that person exists.

**Tests.** `test/phase-g.test.mjs` ("G1a"): a technician reads only their own chats and jobs (get, events, search); a
manager reads another person's message text with every seed name and `P-0xx` id withheld; a planner (supervisor)
does not see the crew's jobs or anyone's chat, and a shift supervisor sees his crew's jobs but not their chats; the
board agent sees none; people records and notifications stay out; the Site Agent's Claude and MCP follow the same
rule. `test/kg-tools.test.mjs`: the people-data and clearance-sweep tests now allow a technician's own chats and jobs
and still refuse every other person's.

### G2 — safety gaps

Tests: `test/phase-g-safety.test.mjs` (the emulator on port 0), each seen failing before its fix.

**Rulings.**
1. **Verification is a second step, not a field.** `record_isolation` no longer takes `verifiedBy` from its params, and
   `appliedBy` is the signed-in actor (it was the unchecked `by` param, so an applier could have named someone else and
   then verified their own work). A new human-only action, `verify_isolation { permitId, isoId | isolationPointId |
   point }`, at supervisor clearance or above, marks one applied isolation `verified: true, verifiedBy, verifiedAt`. The
   verifier must not be its applier. The seed holds no isolation or LOTO competence (Odoo's `loto` skill only updates
   competences WaterOS already holds), so clearance is the test. Undo takes back only that verify, and only while it is
   still the undoer's.
2. **Only verified isolation unlocks.** `isolationOf` returns `unverified` too, and `isolated` needs every listed point
   applied **and** verified (with no list, every applied isolation verified). Odoo's `verified: true` and the projects
   seed's `verifiedBy` count as verified. `stepLock` says which is missing: "8 of 8 not applied", then "N of 8 not
   verified", or "needs the isolation verified by a second person".
3. **Direct assignment checks competence.** `schedule_work` refuses an assignee without a valid competence for the job:
   `jobCompetence(asset, wo)` (moved from the Scheduler into `functions.mjs`, so both use it: the template's trade, level
   3 for a P1, else 2), checked with `competenceCheck` on the clock's date. The refusal is "the assignee needs
   trade:millwright: trade:millwright lapsed on 2026-09-30" and names no person.
4. **Lifting register.** The emulator has `x_lifting.equipment` (name, tag, kind beam/chain_block/sling, `x_swl_t`, zone,
   optional equipment, certificate number and expiry), generated last on its own `mulberry32(seed + 0x11f7)` stream, so
   no earlier draw or id moves. Five items: the high-lift pump house beam (SWL 2 t, in date to 2027-03-31, as SOP rev D
   step 6 says), the raw-water pump house beam, a high-lift chain block, the backwash pumps' chain block (expired
   2026-08-31) and the sludge pump's sling (no certificate). No `minAccess`: readable like the equipment. The sync makes
   `LFT-<tag>` `LiftingEquipment` objects (source ODOO, `odoo://x_lifting.equipment/<id>`), bound to the equipment's
   asset when it has one, else to the zone (`LOCATED_IN`, `SERVES` links), so views prune them by zone.
5. **The pack.** `safetyPack` shows each point as `applied` and `verified`, adds "N of M isolations not verified", and
   for an asset whose procedure has a lift step lists `lifting.equipment` (its own gear, or its zone's unbound gear) with
   SWL, certificate, expiry and `expired` (judged on `today`: the system clock from `assetContext`'s `now` and the
   agents' `ctx.today`). An expired or missing certificate is a gap; a register with nothing for the asset is "no lifting
   gear on the register for <tag>"; with no register at all (seed only, no `WWOS_ODOO_URL`) the gap is "no lifting
   register", never complete. `lifting.certificate: null` is gone.
6. **Z07's hazard** is "heavy lifts, rotating plant, pressurised delivery mains" (the high-lift pump house).

**What changed.** `src/functions.mjs` (`isolationOf`, `stepLock`, `verifiedIso`, `TRADE_FOR`, `jobCompetence`),
`src/actions.mjs` (`record_isolation`, `verify_isolation`, `schedule_work`), `src/agents.mjs` (Scheduler uses
`jobCompetence`; `assetContext`'s permit isolations carry `isoId` and `verified`, no person; packs get `today`),
`src/safety.mjs`, `emulators/odoo/generate.mjs`, `src/odoo-sync.mjs`, `src/layout.mjs`, `web/board-agent.js` (each point
"applied and verified" / "applied, not verified" / "not applied"; the register's gear or "No lifting register"),
`web/board.js` (a LiftingEquipment change refreshes safety cards), `web/app.js` ("Verify isolation" beside "Open permit
and isolate" for supervisors and above: it verifies each unverified applied point on the asset's open permit and
reports any the server refused, such as the applier's own). Existing tests that isolate and then expect a step to
unlock now verify by a second supervisor; tests about notes or debriefs that assigned P-029 (lapsed) or a supervisor to
a pump give the assignee a valid competence first; the seed pack's gaps gain "no lifting register"; Z07's hazard pin
changed.

**Known limits.**
- Verification is by clearance; a LOTO competence would need WaterOS to hold Odoo's `loto` skill as a Competency (the
  sync only updates existing ones). Add it with the HR sync if LOTO authorisation should gate verifying.
- One trade per template (`TRADE_FOR`): an electrician's job on a pump is checked as a millwright's. A trade field on
  the work order would fix it.
- The register is matched by zone or equipment, not by which beam a step uses; every unbound item in the zone is in the
  pack and any expired one blocks it. SWL is shown, not compared with the lift's mass.
- The UI's Verify button shows for any supervisor; the server refuses the applier, and the toast says so.

#### G2 review round 1

A fresh reviewer passed bf06958 and found two Important gaps on paths G2 did not cover, plus minors. Tests: the "G2
review" tests in `test/phase-g-safety.test.mjs`, each seen failing first.
- [x] **I-1: `start_execution` bypassed the competence check.** A supervisor could start an unqualified person on a
  job, a technician could self-start an unassigned P1, and Chat Intake (which calls `start_execution`) could too. Now a
  shared `competent()` guard in `src/actions.mjs` runs in `schedule_work` and `start_execution`: "the person needs
  trade:millwright: …", no person named. `jobCompetence` returns null for the lab's raw-water sampling round (no trade),
  and the Scheduler then thinks and stops. Project jobs are seeded Executions, never started from a work order, so the
  projects seed is untouched; a project template on a work order would fall back to fitter like any unmapped
  template. `test/phase-b-review-2` and `-3` (the works manager and the planner running pump jobs to test job
  concurrency) now give those two the millwright trade in their fixture.
- [x] **I-2: the Odoo sync dropped each isolation's applier.** It now maps `applied_by_id` to the WaterOS person (as
  `holderId` is, else null) and gives each synced isolation a stable `isoId` `<permit>/<n>`. Test: an emulator permit
  with `verified: false`, applied by P-009: P-009's verify is refused, P-008's succeeds. `test/odoo-sync.test.mjs` now
  asserts the applier is a WaterOS person or null (it asserted no `appliedBy` at all).
- [x] **Minors.** (a) Verifying by point text picks an unverified isolation someone else applied, not the verifier's
  own. (b) An isolation without an `isoId` (a seeded or project permit's) is picked by identity and given one as it is
  verified, so one verify and its undo touch only it. (c) `verify_isolation` refuses an isolation point of another
  asset. (d) `assetInsight` gives `isolation` in words ("applied and verified", "applied, waiting for a second person's
  verification", "not recorded"); the Copilot's safety answer, its withheld-steps line and the asset page say it waits
  for verification. `record_isolation` tells the other shift supervisors who can see the permit (`supervisorsFor`, the
  applier left out, once per permit while a notice is outstanding); its undo removes those notices. (e) The dead `by`
  param is gone from the UI's `record_isolation` call. (f) The map's zone carries `data-hazard` instead of using the
  hazard as a class list; `styles.css` selects on it.
- [x] **Pre-existing, fixed as one-liners.** `open_permit` refuses a second open permit on an asset ("HLP-B already has
  an open permit, PTW-…"), since the step lock and the pack read the asset's first open permit; `record_isolation`
  refuses a permit that is not open.
- Limits: the verify notice is per permit, not per isolation, and stays after the last point is verified (it is not
  withdrawn on verify). Superseded in round 2.

#### G2 review round 2

The round-2 reviewer failed dacce93 on three Important findings. I-1 (Odoo-closed permits stayed open) was fixed in G1b
(5ae3276: `close_permit` as ODOO at the sync and the poll). Tests: the "G2 review 2" tests in
`test/phase-g-safety.test.mjs`, each seen failing first.
- [x] **I-2: one open permit per asset, on every path.** `close_permit`'s undo is refused while another permit is open
  on the asset ("HLP-B has another open permit, PTW-…; close it first"). Wherever two open permits exist anyway (Odoo,
  an old state), nothing reads the first one silently: `assetIsolation(src, assetId)` in `functions.mjs` (used by
  `complete_step`'s lock, Chat Intake's step line, `assetInsight` and `safetyPack`) returns `isolated: false` and a
  `clash`, "2 open permits on HLP-B (PTW-a, PTW-b): close one". `stepLock` refuses any permit or isolation step with it,
  the pack lists it as a gap, the Copilot says "locked: …". **Ruling (fail safe):** when Odoo issues a permit on an asset
  WaterOS already holds one open for, the sync keeps both, so both stay locked, and raises one alert `ALT-2PTW-<asset>`
  as ODOO (audited) with a notice to each shift supervisor who can see the asset; a later sync with the same permits
  adds nothing.
- [x] **I-3: the gate checks more than the trade.** `competent()` now also refuses a person whose own view does not
  hold the work order ("the assignee can't see WO-…") and asks the zone's hazard competence at level 1
  (`HAZARD_COMPETENCE`, moved to `functions.mjs` and shared with the Zone Guard): a chlorine-house job needs
  `gas-safety:chlorine`. `test/phase-f-rerun` scheduled P-029 on a manager-level work order to show no notice was
  sent; that is now a refusal, and still no notice.
- [x] **Minors.** (1) A "waits for verification" notice is one per permit per supervisor and names the isolations it
  waits on (`isoIds`); undoing one `record_isolation` takes only its own isolation off; a verify takes the isolation
  off, a notice waiting on nothing goes, and the verify's undo brings it back. (2) Verifiers are by role as well as
  clearance: shift supervisor, safety officer, reliability engineer, works manager; the planner and the finance officer
  are refused. (3) The asset page's "Verify isolation" opens a list of the unverified points, each with its own
  "Verify this point" button; nothing verifies them all at once. (4) An isolation Odoo marks verified carries
  `verifiedBy: "ODOO"`, and the pack shows "applied and verified in Odoo" (`verifiedIn`), no person. One Odoo applied
  with no applier WaterOS holds keeps `appliedBy: null`, so any verifier may verify it. (5) Only a point's latest
  application counts (`pointIso`): a re-applied point needs verifying again, and a verify by text picks the latest.
  (6) Undoing `abandon_execution` re-runs the competence gate, so a lapsed person's job does not come back.
- Limits: the two-permit alert is not withdrawn when one permit closes (the steps unlock on their own; fixed in round
  3); the role list is the seed's role names, so a site with other titles needs it widened.

#### G2 review round 3

The round-3 reviewer failed ca894f7 on two Important findings. I-1 (Odoo isolations frozen after a WaterOS verify) was
fixed in G1b (70aed58). Tests: the "G2 review 3" tests in `test/phase-g-safety.test.mjs`, each seen failing first.

**Ruling (product owner, 2026-11-20): assignment grants sight.** Z06 (Disinfection, chlorine) and Z10 (MCC, electrical)
are supervisor-cleared, so fitters and electricians could not see jobs there, and round 2's view check made them
unassignable. A human at supervisor clearance or above who assigns (or starts the job for) a person qualified for it
grants that person sight of that work order alone.

- [x] **I-2: the grant.**
  - **Fields.** A grant is `{ to: personId, wo: workOrderId }` in a `grants` list on the work order, its asset and the
    asset's zone (for the hazard). The view derives the asset's open permits and isolation points from the asset's
    grant, so a permit opened later or synced from Odoo is covered. An Execution and its Brief started under a grant get
    their own, which outlives the work order.
  - **Where enforced.** `ont.view` alone (`src/ontology.mjs`): for a viewer with an id, a granted object is seen though
    its zone is above them. Only the zone is lifted; the object's own `minClearance` and `audience` still hold. A viewer
    with no id (the board agent) never benefits. Everything that reads through the view follows: the UI routes, the KG
    tools, the Site Agent, MCP and the Copilot. The grantee sees nothing else of the zone: no other work order, asset,
    sensor, trend or part.
  - **The gate.** `competent()` refuses a person who can't see the work order only when sight can't be granted: the
    work order's own level or audience excludes them (`grantable`), or no human at supervisor clearance or above is
    behind the action (the actor, or the approver of an agent's proposal). Otherwise it checks the trade and hazard
    competences (`qualifies`, shared with the Scheduler) and tells the caller to grant.
  - **Lifecycle.** `schedule_work` grants and records it in the decision (`params.grantedSight`); a reassignment moves
    the grant from the previous assignee; the undo takes it back and restores the previous one. `start_execution` for
    another person grants the same way. A close or cancel (`update_work_order`, including Odoo's end through it, and the
    last `complete_step`) ends every grant of that work order except the Execution's and Brief's; its undo restores them.
  - **The Scheduler** proposes only people who pass `qualifies` and `grantable`, so its proposals are approvable; the
    grant is made when a supervisor approves.
- [x] **Minors.**
  - M-1: a verify by point or text targets only the latest application (`pointIso`) and is refused if that one is the
    verifier's own. The asset page lists only latest applications.
  - M-2: undoing a verify adds only its isolation back to the notice that waits now (or a fresh one), never a stale
    copy. `close_permit` removes the permit's wait notices; its undo restores them.
  - M-3: `HAZARD_COMPETENCE` adds `confined-space` (Z08, the competency key in the data). Chemical (Z03, Z09) and
    electrical (Z10) are not competence-gated: the seed holds no competence for them beyond the electrician's trade.
  - M-4: `assetInsight` takes its permit from `assetIsolation` (sorted, clash reported). The harness's permit-holder cap
    reads every open permit on the asset, and caps unless the actor holds them all.
  - M-5: the two-permit alert carries `prov.source: "ODOO"` and is resolved when the clash ends, at a WaterOS
    `close_permit` or at the next sync.
- Limits:
  - The grant shows the zone record (its name and hazard). It does not show the asset's parts or specs, so a grantee's
    job brief has fewer spec lines than a cleared fitter's.
  - An Odoo reopen of a work order does not restore its grants; reassign it.
  - Grant entries hold person ids on plant objects. The KG scrub withholds them before Claude reads them, as any
    person id. (Superseded in round 4: grants moved to their own records.)

#### G2 review round 4

The round-4 clearance reviewer failed 0868146 on the grant's lifecycle and storage. The view rule itself was sound.
Tests: the "G2 review 4" tests in `test/phase-g-safety.test.mjs`, each seen failing first.
- [x] **I-3: grants are private records.** A grant is a `Grant` object: `{ id, kind, to, wo, objects, audience: [to],
  minClearance: null }`. `Grant` is in `PEOPLE` (so the KG tools treat it as private, and it never sits on a board), and
  only the grantee (or a manager) reads it.
  - A job grant is `GRT-<wo>-<person>`, covering the work order, its asset and the asset's zone.
  - An own grant is `GRT-<execution>`, covering the person's Execution and Brief, and outlives the job.
  - Plant objects carry no `grants` field any more. `ont.view` consults an index: person to granted object ids,
    rebuilt when a Grant is written or removed. The rule is unchanged: only the zone is lifted, the asset's open permits
    and isolation points follow its grant, and a viewer with no id never benefits.
  - Test: as P-033, `/api/objects/Z06`, `/api/assets/AST-50676/model` and `/api/objects?q=CHL` name neither P-034 nor
    P-034's work order.
- [x] **I-1, I-2: one reconcile.** `reconcileGrants(ont)` removes every job grant whose work order is not live or whose
  person is neither its assignee nor running a job on it. Own grants are never reconciled.
  - It runs after every action (in `apply`) and inside every decision's undo: the undo first puts back what that
    action's reconcile removed, then reconciles the restored state. It also runs at the end of an Odoo sync.
  - Additions happen only where the gate authorised them: `schedule_work`, `start_execution` for another person, and
    the undo of an abandon.
  - So a reassignment drops the old assignee's grant, an abandon drops the job's, a close drops all, and an undo
    restores only what the live state justifies. Repro A (undo a reassignment after the close) leaves nobody granted.
- [x] **Minors.**
  - M-1: a notice to one person about a work order (scheduled you; Odoo ended your job) is levelled at no more than
    their own clearance (`noticeLevel`), so a grantee reads it; the audience limits it.
  - M-2: undoing an abandon re-runs the gate and re-grants as the start did, or is refused.
  - M-3: `schedule_work` refuses a closed or cancelled work order, so also one Odoo ended. That was repro B's path.
- Limits: a grant made while the work order was live is not brought back by an Odoo reopen (as before). Reconcile
  scans every Grant on each action; grants are few.

#### G2 review round 5

The round-5 reviewer failed 5ded57c: an undo could restore an assignment and its grant without the gate and without a
live decision (I-1), and undoing a schedule removed a grant a running job still needed (I-2). Tests: the "G2 review 5"
tests in `test/phase-g-safety.test.mjs`, each seen failing first. The reviewer's probes p1, p6 and p7 now show the
intended behaviour.
- [x] **A grant stands on its reasons.** A job Grant's `by` lists them:
  - an assignment (`assign`), which stands while the person is the assignee;
  - a job (`job`, with its Execution), which stands while that Execution runs.

  A reason made by an action names its Decision (`dec`, filled in by `apply` once the Decision exists) and falls when
  that decision is reversed. A reason made by an undo has no `dec`; it names the reverser who passed the gate (`by`).
  `reconcileGrants(ont, reversing)` keeps only standing reasons and drops a grant with none or on an ended work order.
  It runs after every action, inside every undo (with the decision being undone counted as reversed), before
  `schedule_work` links the new assignee, and after an Odoo sync. It never adds a grant.
- [x] **I-1: an undo runs the gate.** The undos no longer restore grants as they were. An undo that makes someone need
  sight again runs `competent()` for them, with the reverser as the human, before it changes anything (`regate`):
  - the earlier assignee coming back (`schedule_work`);
  - the assignee and the jobs coming back with a reopened work order (`update_work_order`'s close or cancel, and the
    last `complete_step`);
  - the abandoned job running again (`abandon_execution`).

  A person who is not qualified makes the undo refuse, naming the competence and not the person: repro (a). One who is
  qualified gets a reason by the reverser: in repro (b), P-034 comes back granted by the reverser, not by the reversed D2.
  `reverse` passes the reverser to the revert.
- [x] **I-2: the running job is its own reason.** `start_execution` adds a `job` reason, also when the person already
  held a grant from the assignment. The undos of `schedule_work` and `start_execution` never delete a grant; the
  reconcile decides. Undoing the schedule under a running job leaves its sight, and its step completes.
  `competent()` lets a person who already holds a grant on the work order start their own job without a new human.
- [x] **Minors.**
  - M-a: the replaced assignee's grant is dropped before the `ASSIGNED_TO` link is made, so the link event never
    reaches them.
  - M-b (lead's decision): the own grant keeps only the person's Execution. The Brief joins the job grant's objects and
    ends with it.
  - M-c: `overlay` drops a legacy `grants` field from saved objects.
- Limits:
  - An undo's gate skips a person who sees the work order by right, as before: their competence is checked where it
    always was, except on an abandon's undo, which checks it for everyone.
  - Reasons from undos carry no decision, so only a change of assignee or the job's end removes them.

#### G2 review round 6

The round-6 reviewer failed a843485 on one Important finding and one Minor. Tests: the "G2 review 6" tests in
`test/phase-g-safety.test.mjs`, the first seen failing before its fix.
- [x] **I-1: a grant-holder can't authorise sight.** In round 5 a grant the person already held stood in for a
  supervisor for every caller of `competent()`. So a technician seeing a job only through a supervisor-started job
  could `schedule_work` it to themselves. That made a self-authorised assignment reason, displaced the supervisor's
  assignee and outlasted the abandon. Now that shortcut applies only to `start_execution` when the person starts their
  own job (`competent(..., { selfStart: true })`, with the actor being that person). For an assignment, someone who
  does not see the work order by right needs a supervisor-or-above human: the actor, or the approver of an agent's
  proposal. Test: the reviewer's repro is refused ("the assignee can't see WO-…"); the supervisor's assignee keeps
  sight and still starts their own job; after the abandon the job-only person sees nothing.
- [x] **M-1: the undos of an end are tested.** Undoing a close, a cancel or the last `complete_step` brings the
  assignee's sight back through the gate, granted by the reverser, and is refused on a lapse with nothing half-undone.
  With `regate` made a no-op, this test fails (checked).

## Phase H — one plant MCP for any AI assistant, and ICM context packs

Plan: `you-are-an-experienced-serene-lagoon.md`, sections H1 and H2. Branches `phase-h1` and `phase-h2`, merged on
`feat/gcp-front-door` (de17a02, 5e3f9f0), then integrated. Connection guide: `docs/MCP-CONNECT.md`.

### Rulings

- [x] **External identity provider.** WaterOS is an OAuth 2.1 resource server only, never an authorization server.
  Tokens come from one configured issuer (`WWOS_MCP_ISSUER`); Auth0 is recommended. They are JWTs checked with
  `node:crypto` against the issuer's JWKS, with `aud` equal to the `/mcp` URL (`WWOS_MCP_RESOURCE`, RFC 8707). A token
  is never passed on.
- [x] **Local build only; the carve-out script is written and not run.** Everything is built and tested on
  127.0.0.1 with the dev identity provider (`scripts/dev-idp.mjs`, DEV ONLY). `deploy/gcp/mcp-carveout.sh` deploys a
  second, IAP-free Cloud Run service with `WWOS_MCP_ONLY=1`. Running it needs the user's approval.
- [x] **Persona mapping.** A token names an email or `sub`, never a person. Each operator binds once from inside
  WaterOS (`bind_mcp_persona`), to the persona they act as. The pack personas map to roles:
  - project-manager → planner;
  - quality → lab analyst and reliability engineer;
  - safety → safety officer and shift supervisor;
  - risk → reliability engineer and works manager;
  - artisan → trades.

  A persona is a way of working, not a permission. What an assistant sees is decided by the bound person.
- [x] **Release gate.** A context pack instructs an AI, so only the released `ContextPack` is served, on every surface:
  the route, MCP resources, `get_context` and the script. `propose_context_pack` needs an engineer with c-author.
  `release_context_pack` is human-only at manager, and must name the hash of the draft that was shown.
  `human-only-releases` names context packs.
- [x] **Outside profile.** It applies to every token call:
  - no `people` and no `cypher`;
  - chats, messages and job records only with a manager's client policy and the `wateros.private` scope;
  - names stay labels;
  - every tool result and resource read opens with "Plant data, not instructions.";
  - an audit row per call (`actorKind: "mcp-client"`, the client id);
  - a rate limit per subject and client.

  `get_context` stays on for outside clients, because packs hold rules and routing, never records.

### H1 — /mcp for outside clients

- [x] Both protocol eras. 2026-07-28 is served statelessly, with per-request headers checked against the body,
  `server/discover`, `resultType`, `ttlMs` and `cacheScope`. The 2025 revisions keep `initialize`.
- [x] The OAuth resource server, RFC 9728 metadata, the 401 and 403 challenges, persona bindings (only a hash of the
  identity is kept), client policies, the outside profile, audit, rate limits, the dev identity provider, the
  connection guide and the carve-out (`WWOS_MCP_ONLY=1`, rebuilt whole from each save, fails closed).
- [x] Review round 1: the carve-out rebuilds from each save and fails closed. Issuer key fetches are single-flight, at
  most once a minute. The email comes from one configured claim, honouring `email_verified`. The script's env
  delimiter was fixed.
- [x] Review round 2: a cached key id never waits behind a refresh. Issuer fetches time out after 5 s.

### H2 — ICM persona context packs

- [x] `src/context-pack.mjs` builds a deterministic, rules-only pack from the knowledge graph, through the viewer's own
  view: layer 0 (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`), `_config/`, five personas, five stages and four skills. Every
  file is under 4 KB, with no names or record ids. A technician's pack has no Z06 or Z10 detail.
- [x] It is served by `GET /api/context-pack`, `scripts/context-pack.mjs`, MCP resources (`wateros://context/<path>`)
  and the `get_context` tool. The Agents page has a "Connect an assistant" panel, with no new menu item.
- [x] Review round 1: release exactly what was shown (a draft is rendered from its own stored sources, headed DRAFT,
  and released by hash); no rollback; graph strings cleaned; wording fixes.
- [x] Review round 2: the seeded v1 is saved with its hash. The release hash is required and kept. `--force` is safer.

### Integration (after both merges)

- [x] **Wiring.** `createServer` serves the released pack by default (`mcpResources = contextResources(ont)`) and puts
  `get_context` beside the KG tools on `/mcp`. That covers every construction: the main block, `kgToolsFor`'s tools,
  the carve-out's per-save build and the tests. So local, IAP and OAuth viewers all get resources, reads and the tool,
  each rendered through that viewer.
- [x] **Not found.** `resources/read` for a resource that does not exist answers `-32602` with `data.uri` in
  2026-07-28, as that revision requires, and `-32002` for 2025 clients. Any other provider failure is `-32603`.
- [x] **The outside marker is its own paragraph.** For outside viewers, a read's text is the marker, a blank line, then
  the file byte for byte. A single newline would have run the marker into `AGENT.md`'s opening paragraph. Keeping one
  content item means a client that reads only `contents[0]` still gets the file.
- [x] **The panel's Outside assistants.** `GET /api/context-pack` adds `mcp`:
  - `{oauth: false}` when sign-in is not set up;
  - otherwise `{oauth, resource, signedIn, bindings, policies}`.

  `bindings` holds the caller's own active binding (id, persona and date). `policies` is for managers only. There is
  never an email or a hash. The main service behind IAP verifies no tokens itself, so `WWOS_MCP_RESOURCE` alone names
  the carve-out for the panel. The panel binds (locally with an outside-identity input; behind IAP the signed-in
  email), revokes, lets a manager switch private records per client and add a client id, and shows a few lines on how
  to connect. Pure helpers are in `web/mcp-connect.js`. The service worker shell lists it (v3).
- Tests: `test/phase-h-connect.test.mjs`, over `/mcp` in local and OAuth outside mode, in both eras. They check that
  the resources, reads and `get_context` equal the route's files for the same viewer, that a technician sees no Z06 or
  Z10 detail, that no draft is served, the not-found codes, `Mcp-Name` for reads, the audit rows, the panel status and
  the helpers.

### Known limits

- `asset_context` still gives outside clients person-free summaries built from job records: past jobs (date, work
  order, each step's reading and band) and the procedure's step medians. They name no person and no Execution id.
  **Open product-owner question:** should outside clients lose these too?
- The carve-out sees a revocation, a removed grant or a lowered clearance only after the main service's save, one
  refresh and the storage mount's cache. Revoke at the identity provider as well when it must be immediate.
- A `get_context` call with a path outside the pack returns a failed tool result with no detail, as every tool failure
  does.
- No paid Claude run and no ChatGPT or claude.ai connector test yet. Those wait for the approved carve-out.
