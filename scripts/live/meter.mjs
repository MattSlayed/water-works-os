// A budget-capped Claude client for Track C: the shape createSiteAgent calls (client.beta.messages.create), every call
// priced at Opus 5.5 rates whichever model answered (ledger ruling: an over-count at worst) and kept in a spend file.
import fs from "node:fs";
import path from "node:path";
import { claudeClient } from "@novatek/core/llm.mjs";
import { costOf, geminiCostOf } from "@novatek/core/spend.mjs";

// the prices live with the product's spend meter (packages/core/spend.mjs), so the harness and the product agree
export { costOf, geminiCostOf };

const load = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return { total: 0, rounds: {}, calls: [] }; } };
const save = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = `${f}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(s, null, 2)); fs.renameSync(tmp, f); };
// whole, never clipped: QA checks claims against what the tool returned at test time, not the drifted plant
const whole = (c) => (typeof c === "string" ? c : JSON.stringify(c));

// inner: a first-party-shaped client (tests); else the configured provider's, or null when no credentials are set.
// The returned client also carries meter: { budgetStopped, take() } where take() hands back and clears the request log.
export async function createMeteredClient({ capRound = 1.0, capTotal = 5.0, spendFile = ".superpowers/live/spend.json", round, inner = null } = {}) {
  let c = inner, provider = "anthropic";
  if (!c) { const cc = await claudeClient(); if (!cc) return null; c = cc.client; provider = cc.provider; }
  let log = [];
  const meter = { budgetStopped: false, take: () => { const l = log; log = []; return l; } };
  async function create(req) {
    const s = load(spendFile), spent = s.rounds[round] || 0;
    if (spent >= capRound || s.total >= capTotal) {
      meter.budgetStopped = true;
      throw Object.assign(new Error(`budget cap: round ${round} spent $${spent.toFixed(4)} of $${capRound}, total $${s.total.toFixed(4)} of $${capTotal}`), { status: 402 });
    }
    // the Site Agent sends first-party extras for an injected client; Vertex serves neither
    const body = provider === "anthropic" ? req : (({ betas, fallbacks, ...rest }) => rest)(req);
    const r = await c.beta.messages.create(body);
    const u = r.usage || {}, usd = costOf(u), now = load(spendFile);
    now.total += usd;
    now.rounds[round] = (now.rounds[round] || 0) + usd;
    now.calls.push({ round, at: new Date().toISOString(), in: u.input_tokens || 0, out: u.output_tokens || 0, cacheR: u.cache_read_input_tokens || 0, cacheW: u.cache_creation_input_tokens || 0, usd });
    save(spendFile, now);
    const last = req.messages?.at(-1);
    log.push({ usd, stop: r.stop_reason, model: r.model || null,
      toolResults: Array.isArray(last?.content) ? last.content.filter((b) => b.type === "tool_result").map((b) => ({ id: b.tool_use_id, isError: !!b.is_error, content: whole(b.content) })) : [],
      toolUses: (r.content || []).filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, input: b.input })) });
    return r;
  }
  return { beta: { messages: { create } }, meter };
}

// The same spend file and caps for Gemini perception (Track F): perceive's meter, { allow(kind), record({ kind, usd }) },
// refusing before the call once the round or total cap is spent.
export function createGeminiMeter({ capRound = 1.0, capTotal = 5.0, spendFile = ".superpowers/live/spend.json", round } = {}) {
  const meter = {
    budgetStopped: false,
    allow() {
      const s = load(spendFile);
      if ((s.rounds[round] || 0) >= capRound || s.total >= capTotal) meter.budgetStopped = true;
      return !meter.budgetStopped;
    },
    record({ kind = "gemini", usd = 0 } = {}) {
      const now = load(spendFile);
      now.total += usd;
      now.rounds[round] = (now.rounds[round] || 0) + usd;
      now.calls.push({ round, at: new Date().toISOString(), kind, usd });
      save(spendFile, now);
    }
  };
  return meter;
}
