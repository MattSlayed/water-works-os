// Wires the works together: ontology, telemetry, audit, actions, agents.
import { PACK } from "./register.mjs";
import { AGENT_SPECS } from "@novatek/core/registry.mjs";
import { specFromManifest } from "@novatek/core/harness.mjs";
import { createOntology } from "@novatek/core/ontology.mjs";
import { createTelemetry } from "@novatek/core/telemetry.mjs";
import { createAudit } from "@novatek/core/audit.mjs";
import { createActionService, actionIds } from "./actions.mjs";
import { createRuntime, debriefClosed } from "./agents.mjs";
import { createCopilot } from "./copilot.mjs";
import { createChannels, channelIds } from "./channels.mjs";
import { seedPlant, createPlantService } from "./plant.mjs";
import { seedContextPack } from "./context-pack.mjs";
import { createTrackers } from "./trackers.mjs";
import { createConnectors } from "./connectors/index.mjs";
import { ensureReleases } from "./agent-release.mjs";
import { ensureSiteAgentRelease, migrateAskSpec } from "./site-agent-release.mjs";
import { overlay, trackChanges } from "./state.mjs";
import { createSpend } from "@novatek/core/spend.mjs";
import { createMediaStore } from "./media.mjs";
import { perceive as geminiPerceive } from "./perception.mjs";
import { perceiveMedia } from "./capture.mjs";
import { createIndex } from "@novatek/core/kg/index.mjs";
import { createEmbedder } from "@novatek/core/kg/embed.mjs";
import { keepRollupsFresh } from "./rollup.mjs";

// state: a saved snapshot (src/state.mjs), laid over a fresh seed so a redeploy's new seed objects still appear.
// The start-of-shift events at the end are already in it, so they run only on a fresh start.
// media: where capture bytes are kept (src/media.mjs); perceive: perception.mjs's, a test passes its own.
// embedder: what the semantic index embeds with (packages/core/kg/embed.mjs: WWOS_EMBED_URL, else the word hash).
// pack: v1 runs exactly one pack per instance, the one src/register.mjs loaded.
export function createSystem({ pack = PACK, seed = 7, state = null, media = createMediaStore(), perceive = geminiPerceive, embedder = createEmbedder() } = {}) {
  if (pack !== PACK) throw new Error(`createSystem: pack ${pack?.id} is not the loaded pack ${PACK.id} (one pack per instance)`);
  const works = pack.seed(seed);
  const ont = createOntology(works);
  // one decision statement per agent (agents design §4.1), seeded here so the pack needs no registry and each module brings its own
  for (const m of AGENT_SPECS) { const s = specFromManifest(m); ont.upsert({ ...s, prov: { source: "SYNTH-HARNESS", source_uri: `synth://synth-harness/${s.id}`, source_version: "v1", extracted_at: works.clock, confidence: 1 } }); }
  seedPlant(ont);
  pack.seedKg(ont);
  const changes = trackChanges(ont);
  if (state) { overlay(ont, state.ont, changes); actionIds.reserve(state.ids.actions); channelIds.reserve(state.ids.channels); }
  const index = createIndex({ ont, embedder }); // embeds on the first search, then only what changed
  keepRollupsFresh(ont); // after the overlay: a saved rollup is rebuilt when what it cites changes
  ensureReleases(ont, "2026-10-01T00:00:00Z"); // after the state overlay, so a resumed system has it too; before the pack, which holds the released skill text
  ensureSiteAgentRelease(ont, "2026-10-01T00:00:00Z");
  migrateAskSpec(ont); // the Site Agent replaced Ask (floor story design §1)
  if (!ont.get("CTX-v1")) seedContextPack(ont); // tracked, so it is saved with the hash it was released with
  const tel = createTelemetry({ ont, seed, start: "2026-10-01T00:00:00Z", startCursorMin: state?.cursor, model: pack.telemetry });
  const trackers = createTrackers({ ont, seed, start: "2026-10-01T00:00:00Z", minutes: 14 * 24 * 60 });
  const audit = createAudit(state?.audit);
  const connectors = createConnectors({ seed, nowIso: tel.now, ont });
  trackers.syncTo(ont, tel.cursor(), audit);
  const actions = createActionService({ ont, audit, clock: tel.now, tel, connectors, media });
  const runtime = createRuntime({ ont, tel, actions, audit, connectors, state: state?.runtime, index });
  runtime.debriefClosed = (ids, user) => debriefClosed(runtime, ont, ids, user); // Debrief on a closed work order (Phase E ruling 8)
  const copilot = createCopilot({ ont, tel, actions, runtime });
  const spend = createSpend({ ont, audit }); // the monthly cap every paid call checks first
  const channels = createChannels({ ont, tel, actions, runtime, copilot, audit, sense: (md) => perceiveMedia({ media, spend, perceive }, md) });
  const plant = createPlantService({ ont, tel, actions, audit });
  // historian: the Timebase Historian MCP client, set by kgToolsFor when hybrid or atlas mode connects one
  if (state) return { pack, seed, ont, changes, tel, trackers, connectors, audit, actions, runtime, copilot, channels, plant, spend, media, perceive, index, historian: null };
  // the clerk photographed a paper invoice at the stores counter and sent it on the works chat (plan 3b Task 1)
  const cp = connectors.chatPhoto;
  ont.upsert({ id: "MSG-CHAT-PHOTO", type: "Message", channelId: cp.channelId, direction: "in", from: "P-043", at: cp.at, text: "Invoice from the stores counter, photo attached", media: [cp.attachmentId], audience: ont.get(cp.channelId).audience,
    prov: { source: "CHANNEL-STUB", source_uri: "synth://channel-stub/MSG-CHAT-PHOTO", source_version: "v1", extracted_at: cp.at, confidence: 1 } });
  ont.link("MSG-CHAT-PHOTO", "IN", cp.channelId);
  // the RES-2 contractor's open issue, raised through the action service so it has its audit entry (Region design §4.4)
  actions.invoke({ action: "raise_issue", params: { title: "Liner seam test failed on panel 14: re-weld before the cure", projectId: "PRJ-RES2" }, actor: { kind: "person", id: "P-004", clearance: ont.get("P-004").clearance } });
  // scenes already processed when the shift starts have been through Geo Watch (Region design §5.4)
  runtime.run("Geo Watch", { actingUser: { id: "SYSTEM", kind: "person", clearance: "manager", role: "system" }, trigger: { kind: "event", on: "Scene ingested" }, chain: false });
  return { pack, seed, ont, changes, tel, trackers, connectors, audit, actions, runtime, copilot, channels, plant, spend, media, perceive, index, historian: null };
}
