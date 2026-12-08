// The product's spend meter (floor story design, budget defaults): every paid call (Claude, Gemini, the embedder) is
// checked against a monthly cap per site and recorded after. At the cap, allow() is false and callers answer
// deterministically. One KG object per month, SPD-<YYYY-MM>, for managers, holding totals only: no prompt, person or id.
// The month is the wall clock's, not the plant clock's: the bill is real money.

// USD per token for Claude: $4 in, $20 out per MTok; cache writes at 1.25x input, cache reads at 0.05x (priced at Opus 5.5
// rates whichever model answered: an over-count at worst)
export const costOf = (u = {}) => (((u?.input_tokens || 0) * 4 + (u?.output_tokens || 0) * 20 + (u?.cache_creation_input_tokens || 0) * 5 + (u?.cache_read_input_tokens || 0) * 0.2) / 1e6);

// USD per MTok for Gemini (aistudio.google.com/docs/pricing, 2026-11-22, Standard paid tier). Hydrogen lists no separate
// audio input price, so audio is priced as text. Thinking tokens bill as output.
const GEMINI_PRICES = { "gemini-4-hydrogen": { in: 1.5, out: 7.5 } };
// shortcut: an unlisted model is priced at Hydrogen rates; add its row when the model changes
export const geminiCostOf = (u = {}, model) => {
  const p = GEMINI_PRICES[model] || GEMINI_PRICES["gemini-4-hydrogen"];
  return ((u?.promptTokenCount || 0) * p.in + ((u?.candidatesTokenCount || 0) + (u?.thoughtsTokenCount || 0)) * p.out) / 1e6;
};

const KINDS = ["claude", "gemini", "embed"];
const monthOf = (at) => String(at || new Date().toISOString()).slice(0, 7);

export function createSpend({ ont, audit = null, capUsd = Number(process.env.WWOS_MONTHLY_CAP_USD || 20) }) {
  const id = (m) => `SPD-${m}`;
  const month = () => ({ usd: ont.get(id(monthOf()))?.usd || 0, cap: capUsd });
  const allow = () => month().usd < capUsd;
  function record({ kind, usd, at } = {}) {
    if (!KINDS.includes(kind)) throw new Error(`spend kind must be one of ${KINDS.join(", ")}`);
    const m = monthOf(at), prev = ont.get(id(m)), cost = Number.isFinite(usd) && usd > 0 ? usd : 0;
    const byKind = { ...Object.fromEntries(KINDS.map((k) => [k, 0])), ...prev?.byKind };
    byKind[kind] += cost;
    ont.upsert({ id: id(m), type: "Spend", month: m, usd: (prev?.usd || 0) + cost, byKind, calls: (prev?.calls || 0) + 1, minClearance: "manager", at: new Date().toISOString() });
    if (!prev) audit?.append({ actor: "SYSTEM", action: "open_spend_month", ref: id(m) });
  }
  return { allow, record, month };
}
