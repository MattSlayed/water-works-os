// Where a trend reads from (Industrial Canvas §6.10): the Timebase Historian when one is connected, else the WaterOS store.
// The Historian is only read. Values come back as numbers, the shape tel.history returns, so the spark code is unchanged.
import { HISTORIAN_READ } from "@novatek/core/timebase/historian-read.mjs";
import { historianTags } from "./timebase/historian-tags.mjs";

export const WINDOWS = { "4h": 240, "24h": 1440, "7d": 10080 }; // minutes
export const SOURCES = ["auto", "historian", "wateros"];

// historian: a connected MCP client (connectMcp) or anything with callTool(name, args); window is a WINDOWS key.
// The window ends at the plant clock, or at the replay's last sample once the clock has run past it (held: true); the
// Historian holds the same replayed tags, so both reads use that anchor. first/last are the series' own timestamps.
export async function readHistory({ tel, ont, historian }, id, window, source = "auto") {
  const now = tel.now(), held = now > tel.end, to = held ? tel.end : now, from = new Date(Date.parse(to) - WINDOWS[window] * 60000).toISOString();
  const reply = (src, pts, fallback) => ({ source: src, from, to, values: pts.map((p) => p.v), first: pts[0]?.t ?? null, last: pts.at(-1)?.t ?? null, ...(held ? { held } : {}), ...(fallback ? { fallback } : {}) });
  const live = tel.sourceOf?.(id) === "opcua"; // a mapped sensor's trend is the connector's own samples, not the Historian's synthetic copy
  const store = (fallback) => reply(live ? "opcua" : "wateros", tel.series(id, from, to), fallback);
  if (source === "wateros" || (source === "auto" && (!historian || live))) return store();
  if (!historian) return store("no Historian connected");
  try {
    const tag = historianTags(ont).find((t) => t.sensorId === id)?.n;
    if (!tag) throw new Error(`no Historian tag for ${id}`);
    return reply("historian", await HISTORIAN_READ.read((tool, args) => historian.callTool(tool, args), tag, from, to));
  } catch (e) {
    return store(String(e?.message).slice(0, 120));
  }
}
