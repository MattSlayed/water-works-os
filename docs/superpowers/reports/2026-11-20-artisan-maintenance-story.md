# Artisan maintenance user story: gaps, data on hand, context sources and time

Run on 2026-11-20 on the local server (port 8841, Claude on, `WWOS_KG_BACKEND=hybrid`). The plant data is the synthetic seed; sensor readings come from the Timebase Historian. A QA agent reviewed the run against the code and seed. No code was changed. 5 Claude asks were made, about $0.60.

## The story
Nomsa Dlamini (P-028, millwright, technician clearance) is preparing to replace the wear ring and shaft sleeve on high-lift pump HLP-B (`AST-85704`). There is a live P1 alert on the pump: "HLP-B failure risk 79% within 1.6 days". She needs:
1. the history of previous jobs;
2. the 3D view of the pump;
3. to @mention an engineer about the wear-ring clearance;
4. to @agent for the SOP and the safety and quality requirements.

She then closes the loop by checking the permit and raising an issue. A filter valve was also probed with the same questions.

## Run timeline (measured)
| Step | Clicks / time | Outcome |
|---|---|---|
| 1. Find the pump (console → search → asset) | 4 actions, ~2 min | ✓ |
| 1b. Asset → board (Object view → Open on canvas) | 5 clicks from the console, ~1–2 min | ✓. The Asset Workbench itself has no "Open on canvas" |
| 2a. History on the asset page (Brief tab) | 2 clicks, ~2 min | partial: bands correct, "last time" wrong (see G3) |
| 2b. History on the board (+ Record, agent) | ~6 min, agent 25 s | partial: dates and hours right; no "who" or "what found" |
| 3. 3D (3D card, + Figure, agent) | ~6 min | partial: figure good; 3D camera occluded; part 3D refused silently |
| 4. @engineer about clearance, and reply | ~10 min + human wait (reply simulated) | ✓ mechanics; the engineer lacks past readings |
| 5. @agent for SOP + safety + quality | ~3 min, agent 35 s | partial: SOP steps right; bands and stock wrongly called absent; hazards dropped |
| 6. Permit check + raise issue | ~3 min | ✗ permit (none exists, no request path); issue raised but not linkable |
| 7. Valve probe | ~4 min | ✗ no data for valves; the agent says so honestly |
| QA re-run: Technician Copilot on the asset page | 2 asks, ~30 s each | history ✓ (best of all), safety-first ✓, bands and stock ✓; says "no SOP" ✗ |

Access clearance held at every step: nothing above technician level reached Nomsa or the board.

## Gaps, ranked by effect on a safe, right-first-time job
| # | Severity | Gap | Root cause |
|---|---|---|---|
| G1 | **Blocker (safety)** | No safety pack: no isolation/LOTO point list, PPE, JSA/HIRA or lifting plan, and zone Z07's hazard is "none". The board agent dropped the step hazards that do exist (LOTO, rotating parts, heavy lift) and the lifting-beam warnings (KN-H04, ISS-H02). | Mostly data absent. Step hazards exist but the `documents`/`read` tools return only step text (`src/kg/tools.mjs:243,273`). |
| G2 | **Major** | The board agent told the artisan to doubt the confirmed limits ("the SOP doesn't give 0.4–0.6 mm or 64.97") and said there were no stock records. The spec card with those limits was on the same board, and the stock exists (wear ring 2, STK-4112; sleeve 1, STK-4108). | Not wired: Spec isn't linked to the asset; no spec or parts tool; the spec card reaches the agent as an id line only (`src/board-agent.mjs:27`); multi-word `search` misses. |
| G3 | **Major** | The Brief tab misattributes the seal job to WO-26005 (it was WO-26042), says "no readings" when the job recorded 3, and shows other pumps' notes as HLP-B watch-outs (KN-H03 from HLP-C, KN-H04 from RWP-A) without naming them. | `src/brief.mjs:57-73,88-91` joins the newest closed job with the newest finding; FND-002 has no work-order link (`src/generate.mjs:422`); Execution audience hides readings from the artisan. |
| G4 | **Major** | Past as-found readings (wear-ring clearance 0.484 and 0.508 mm, sleeve OD, bore) exist in Executions but neither person sees them: the spec card says "no reading yet". So the engineer couldn't check Nomsa's 0.62 mm against history. | Not wired to the spec card; Execution audience narrower than the job's crew. |
| G5 | **Major** | Stores data is unreliable: one stock number holds different on-hand counts per pump (STK-4108: HLP-A 3, B 1, C 0). No bin, no lead time. KN-H03 contradicts it. | Data model: stock sits on the installed part, not the stock item. |
| G6 | **Major** | Permit: no HLP-B permit, no way for a technician to request one, permits aren't searchable by the agent, the P1 work order is unassigned, and the raised issue can't link to the work order or the part. | UX / not wired (`open_permit` is supervisor+, `src/actions.mjs:427`; the Raise dialog offers only the asset). |
| G7 | **Major** | Equipment data is inconsistent: a "horizontal split-case" pump whose SOP says "withdraw the back pull-out unit" (an end-suction feature), with one wear ring and one sleeve where a double-suction pump has two. The SOP's step 1 (isolate) comes before step 2 (readings with the machine running). | Data incorrect; risks ordering the wrong quantities and a contradictory isolation order. |
| G8 | **Major** | The OEM manual has no content (fault tree only): no torques, fits, sectional drawing or parts list. | Data absent. |
| G9 | Major (valves) | Valves are plant-model items only: no asset record, parts, SOP, history, actuator data or isolation points. The valve board pre-fills only the valve's record. | Data absent. |
| G10 | **Major (UX, product owner)** | The SOP comes back as printed chat text. It should be a pre-suggested button: "What is the SOP for this?" / "Create a list of instructions" that opens the real procedure as a step checklist card (steps, hazards, permit/isolation flags, expected minutes, bands per step, tick-off). | UX. The procedure object already holds everything the card needs. |
| G11 | Major | The two agents are complementary, not aligned. The board agent finds the SOP steps but not bands, stock or findings. The asset-page Copilot finds history, bands, stock and permit state, and says "stop, no permit", but says "I have no SOP document". | Each agent reads a different slice: the Copilot's `assetInsight` (`src/agents.mjs:49`) vs the board agent's KG tools. |
| G12 | Minor | History on the board: pre-fill shows open work orders only; the record picker is capped with no "past jobs" filter (WO-26042 found only by its title words); work-order titles are generic; "who did it" is withheld from Claude by design. | UX, data quality, deliberate POPIA rule. |
| G13 | Minor | Mentions: the notification carries no question text, no toast or bell, and opens the board with comments closed; comments are flat; the @agent answer lands in the chat card, not under the comment. | Not wired / UX. |
| G14 | Minor | 3D: the board's 3D camera sits inside the pump house (pump hidden); the agent's part-level 3D proposal was refused without telling the user; the figure picker defaults to another pump; clicking a part on the figure does nothing. | UX. |
| G15 | Minor | Navigation: no "Open on canvas" on the Asset Workbench; low-contrast search rows; no type-ahead. | UX. |
| G16 | Minor | No offline pack (PRD FR-AVZ-012) for on-site work. | Absent. |

What worked well:
- The agents never invented data. The valve answer and the "proposed, if it passes" 3D reply were honest.
- Citations resolved to labels.
- The @mention round trip delivered both ways at the right access level.
- The Copilot's safety-first "stop, no permit open, check standby and storage" answer.
- One-click "Add to board" for records the agent cites.

## Data that must be on hand for a seamless wear-ring and sleeve job
- **Job:** the work order with scope, crew and window, linked to the condition evidence (ALT-00030 DE vibration, the artisan's own bearing readings), and whether standby HLP-D can carry the load.
- **History:**
  - The last 3–5 jobs: date, who to ask, failure mode, as-found and as-left values (ring clearance, sleeve OD at 3 points, bore), parts issued, hours and photos.
  - Findings linked to their work order.
- **Specs:**
  - Wear-ring clearance band and replace-at limit.
  - Sleeve OD, bore and shaft runout.
  - Ring and sleeve fits.
  - Casing split-joint bolt torques and sequence; casing gasket thickness.
  - Coupling gap; soft-foot and alignment limits.
- **Safety:**
  - Permit number, state and issuer.
  - Isolation list: MCC lock/tag; suction and discharge valves; non-return valve; drain and vent; seal flush; SCADA auto-start inhibit; zero-energy test.
  - JSA/HIRA and PPE.
  - Lifting plan: masses, lift points, beam rated load (SWL) and inspection certificate.
  - MSDS for the compounds used.
- **Spares:** wear rings ×2, sleeves ×2, seal or packing, gasket, O-rings, with true on-hand, bin, reservation to this work order, lead time and alternates.
- **Special tools:** micrometers, bore gauge, dial indicator, feelers, laser alignment, torque wrench, bearing heater, pullers, lifting beam.
- **Competency:** millwright, LOTO-authorised person, permit receiver, rigger.
- **Quality / ITP hold points:**
  - as-found recorded;
  - out-of-band → engineer deviation;
  - torques and alignment as-left;
  - run test (vibration, bearing temperature);
  - sign-off.
- **Documents:** the SOP (full), the OEM manual section, the sectional drawing and parts list, and the P&ID for isolation points.

## Where else the agent should draw context from
**Already in WaterOS but not wired to the board agent:**
- **Spec** (`/api/assets/:id/specs`): bands, version and who confirmed them.
- **Part**: stock, ERP number, material and band.
- **Execution** (`/api/executions`): as-found values and step minutes. Summarise them without names if the audience stays narrow.
- **Finding, KnowledgeNote and Issue**: verified history and watch-outs, with the asset named.
- **The full Procedure object**: hazards, permit and isolation requirements, expected minutes.
- **Procedure performance** (`/api/performance/procedure/:id`): step 6 median 79.5 min against 45 expected.
- **The job brief** (`/api/workorders/:id/brief`).
- **Permit and Reservation.**
- **Competency**, as "a competent millwright exists", without names.
- **Zone hazard.**
- **The Copilot's `assetInsight`**: one shared context for both agents would close G2, G4 and G11 together.

**External systems (per the PRD integration list):**
- **ERP/CMMS (FR-INT-003):** full job history with failure codes, notes and goods issued; stock with bin, lead time and open POs; work-order write-back.
- **Document and drawing register (FR-INT-006):** SOP full text, OEM manual chapters (torques, fits, clearances), sectional drawings and parts lists, JSA templates, MSDS.
- **HR/competency (FR-INT-005):** LOTO, permit-receiver and rigging authorisations.
- **Presence (FR-INT-008):** whether the engineer or permit issuer is on site.
- **Telemetry (FR-INT-001/002):** already wired through the Historian.
- **Not yet on the PRD list but needed:**
  - SCADA interlock and standby status for isolation;
  - an e-permit/isolation-certificate system;
  - the lifting-equipment inspection register;
  - condition-monitoring survey reports.

## Time: preparation for this job (excluding hands-on work)
**Inputs:**
- **SOP expected time:** 265 min in total. Step 6 is 45 min expected but takes a median of 79.5 min in practice.
- **Hands-on (wrench) time:** recorded jobs took about 290–305 min.
- **Booked hours:** the three closed HLP-B jobs were booked at 6, 9 and 11 h, so roughly half of booked time is preparation, waiting and permits.
- **The run:** the WaterOS times below are measured.

| Sub-task | No software (paper, SharePoint, phone) | Claude desktop subscription (no plant link; documents pasted in) | WaterOS today | WaterOS with G1–G11 closed |
|---|---|---|---|---|
| Find history | 20–60 min | 20–60 (no access to records) | 8 + 10–30 to fill who/readings | 1–2 |
| Drawings / 3D | 15–45 | 15–45 (generic only) | 2–6 for the figure; OEM drawing still 15–30 | 1–3 |
| Reach engineer + wait | 30 min–4 h | same | 2 to post + 30 min–4 h | 0–30 (many questions answered by spec and history) |
| Find the SOP | 10–30 | 10–30 + 5 to summarise | 1–3 | 1 (button, G10) |
| Safety (JSA, LOTO list) | 20–45 | 10–25 to draft generically; must be validated | 20–45 (absent) | 5–10 to review a pre-filled pack |
| Quality (bands, ITP, torques) | 15–45 | 10–30; risk of generic or invented values | 2 for bands; torques/fits 15–30 | 2–5 |
| Permit | 30–90 (issuer arrival) | same | 30–90 (no request path) | 15–45 (request in app; issuer still walks out) |
| Spares | 15–60 (days if none) | same | 2 to view + 10–30 stores walk | 1–3 (reserved, bin shown) |
| **Total** | **~2.5–6 h** | **~2–5.5 h** | **~1.5–4 h** | **~0.5–1.5 h** |

Only the WaterOS-today column is measured; the other columns are estimates. They assume an engineer reachable the same shift, the permit issuer on site, parts in stock and existing paper records. In every column the floor is set by human waits (engineer, permit issuer, isolation on site), not by software. A missing sleeve found mid-strip, as in the KN-H03 note, adds days in every scenario except the last.

**Claude desktop vs WaterOS:** Claude desktop helps summarise documents someone pastes in. It can't see the job history, the plant, stock, permits or the 3D model, and it can't tell confirmed limits from generic ones. Its time saving is mostly on reading and drafting. WaterOS's saving comes from having the plant's own records and limits one click away. Closing G1–G11 would put the rest of the preparation there too.

## Not checked
- **Re-run 2** (the board agent asked directly for bands and stock) wasn't run: the server was stopped for low memory. It would show whether G2 is only wiring or also prompting.
- **The engineer's reply** was simulated, so the real wait time is an estimate.
- **Tablet and offline behaviour** were not tested.
