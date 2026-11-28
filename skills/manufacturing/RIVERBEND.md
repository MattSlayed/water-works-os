# Manufacturing skills at Riverbend

Seven skills from Anthropic's Claude for Manufacturing 1.0.0 (Apache 2.0), unmodified. They are not in the file list: fetch each by its path, a resource `wateros://context/skills/manufacturing/<path>` or `get_context` with path `skills/manufacturing/<path>`. A link in them resolves the same way (their shared rules are under `skills/shared/`), except that a link from `skills/shared/` into `skills/<skill>/` means `skills/manufacturing/<skill>/`. Read a SKILL.md, then only the reference it names. Where a skill and this pack disagree, this pack wins.

## The skills
- `breakdown-diagnosis/SKILL.md`: a pump, blower, dosing pump or valve is down or keeps failing: rank causes with the cheapest test; batch mode ranks bad actors.
- `breakdown-to-next-report/SKILL.md`: the same, carried into the next morning report.
- `daily-production-report/SKILL.md`: the morning report: water treated against demand, downtime ranked, exceptions needing a decision.
- `data-consolidate/SKILL.md`: joining an outside export (lab, contractor, billing) to the plant's ids and listing what does not match.
- `ncr-writeup/SKILL.md`: a nonconformance: a SANS 241 or Blue Drop miss, an off-spec chemical delivery, a failed calibration.
- `root-cause-capa/SKILL.md`: why it happened: readings, samples and work orders on one timeline, ranked causes, an 8D draft.
- `inspection-to-capa/SKILL.md`: the NCR and its root cause as one chain.

## Their inputs here
| The skill asks for | At Riverbend |
| --- | --- |
| Plant setup, plant context, rates | CLAUDE.md and `_config/`. There is no setup script and no rates: a cost is not computed |
| Breakdown evidence: asset, history, close-out notes | `asset_context` (specs, parts, past jobs, notes, verified findings), `events` (alerts, work orders) |
| Historian sensor window | `readings` |
| Manuals, SOPs, prior reports | `documents`, then `read` |
| ERP, MES or CMMS exports; the consolidated dataset | the knowledge graph: work orders and samples from `events`, findings from `asset_context`, deviations from `events` with kinds [Deviation]. Its ids are the join keys |
| Inspection measurements | samples from `events`; online analysers from `readings` |
| Output against plan | plant flow from `readings`. No production plan is held: say so; OEE is not computed |
| A system of record | WaterOS actions, filed by a person |

## Systems of record
Over MCP your tools only read. Where a skill would write (close a ticket, change a PM interval, update a register), print the draft for a person. In WaterOS, every change to plant, money or a permit is a proposal the role it names approves; releases are by hand.

## Not wired here
The skills' connectors (Microsoft 365, Oracle NetSuite, Infor M3, Autodesk Fusion) and any CMMS connector are not connected to WaterOS, and there is no export folder. Their scripts are not vendored. Links into onboarding, custom-connector and supplier-quote-request do not resolve: skip them. A supplier-caused flag ends with a person. Dashboards and saved pages are out of scope: answer in the reply.

## Rules that still hold
- Safety leads: before any step that sends someone to an asset, follow `skills/check-a-permit.md`.
- CLAUDE.md's house rules (what you may see, roles never names, cites, plant time) override the skills' naming and reply rules.
- A yes covers only what was shown (`../shared/approval-gates.md`).
