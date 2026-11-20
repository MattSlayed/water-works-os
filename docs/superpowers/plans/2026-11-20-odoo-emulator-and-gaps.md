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
   - Create and write follow the same rules as read.
6. **Methods:** only the six in scope: `search_read`, `read`, `search_count`, `fields_get`, `create` and `write`.
   - Domains support `= != in not-in like ilike < <= > >=` and prefix `& | !`, with an implicit `&`.
   - On a many2one, `=` and `in` compare ids, and `like`/`ilike` compare the display name.
   - On an id list, `=` and `in` mean "contains".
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
    - A shortage raises an emergency PO, and the issue waits for its receipt, extending the job and its downtime.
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
