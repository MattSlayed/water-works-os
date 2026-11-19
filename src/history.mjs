// Where a trend reads from (Industrial Canvas §6.10): the Timebase Historian when one is connected, else the WaterOS store.
// The Historian is only read. Values come back as numbers, the shape tel.history returns, so the spark code is unchanged.
import { HISTORIAN_READ } from "./timebase/historian-read.mjs";
import { historianTags } from "./timebase/historian-tags.mjs";

export const WINDOWS = { "4h": 240, "24h": 1440, "7d": 10080 }; // minutes
export const SOURCES = ["auto", "historian", "wateros"];

// historian: a connected MCP client (connectMcp) or anything with callTool(name, args); window is a WINDOWS key.
export async function readHistory({ tel, ont, historian }, id, window, source = "auto") {
  const to = tel.now(), from = new Date(Date.parse(to) - WINDOWS[window] * 60000).toISOString();
  const store = (fallback) => ({ source: "wateros", from, to, values: tel.series(id, from, to).map((p) => p.v), ...(fallback ? { fallback } : {}) });
  if (source === "wateros" || (source === "auto" && !historian)) return store();
  if (!historian) return store("no Historian connected");
  try {
    const tag = historianTags(ont).find((t) => t.sensorId === id)?.n;
    if (!tag) throw new Error(`no Historian tag for ${id}`);
    const pts = await HISTORIAN_READ.read((tool, args) => historian.callTool(tool, args), tag, from, to);
    return { source: "historian", from, to, values: pts.map((p) => p.v) };
  } catch (e) {
    return store(String(e?.message).slice(0, 120));
  }
}
