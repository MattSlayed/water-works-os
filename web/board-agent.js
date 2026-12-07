// The chat card's ask form (Industrial Canvas plan, phase 4, Task 4.10, rulings 7, 21, 29, 34): the chat card is the Ask
// box. A turn is posted to /ask, never through the board's send, so it is on no one's undo stack. Every API string
// reaches the DOM through textContent.
const enc = encodeURIComponent;

export const asksLeftText = ({ left, limit }) => (left > 0 ? `${left} of ${limit} asks left today` : "No asks left today; more tomorrow.");
// ruling 21: one line by the form, and it must be true
export const noticeFor = (llm) => (llm ? "Asking sends this board's text to Claude, outside South Africa (POPIA s72)."
  : "Claude is off here: answers come from the works' own records, and nothing leaves the site.");
// What a turn put on the board, over the live cards found (a card since removed isn't named). badge: kind → its label
// (board.js passes its BADGE, so this module imports nothing from board.js).
// tried: a brainstorm turn's ideas from closed boards, counted after what it put up
export function madeText(made, cards, badge = {}, tried = []) {
  const live = (made || []).map((id) => cards.find((c) => c.id === id)).filter(Boolean);
  return [live.length ? `Put on the board: ${live.map((c) => `${badge[c.kind] || c.kind} ${c.id}`).join(", ")}` : "", tried?.length ? `${tried.length} tried on earlier boards` : ""].filter(Boolean).join("; ");
}
// A brainstorm's idea card (floor story Task 9): the idea, its evidence, what it would take and who would approve it
export const ideaHtml = (card, esc) => {
  const o = card.opts || {};
  return `<div class="bidea"><p><b>${esc(o.title || "Idea")}</b></p><p class="banswer-t">${esc(o.text || "")}</p>
  <p class="meta"><b>Takes:</b> ${esc(o.takes || "not said")} · <b>Approved by:</b> ${esc(o.approverRole || "not said")}</p>
  ${o.cites?.length ? `<p class="bh">Citations</p><ul class="bli bcites">${o.cites.map((c) => `<li>${c.label ? `${esc(c.label)} · ` : ""}<a href="#/object/${esc(enc(String(c.id).split(/[@#]/)[0]))}">${esc(c.id)}</a></li>`).join("")}</ul>` : ""}
  <p class="bprov">An idea, not a proposal: turning it into work is a person's action.</p></div>`;
};
// What closed boards already tried, under a brainstorm turn; nothing when none did
export const triedHtml = (tried, esc) => (tried?.length ? `<p class="bh">Already tried on earlier boards</p><ul class="bli btried">${tried.map((t) => `<li>${esc(t.text)} · <a href="#/board/${esc(enc(t.boardId))}">Open board</a></li>`).join("")}</ul>` : "");

// ---- the chips (2026-11-20 plan, Phase B ruling 8): on the chat card and the Technician Copilot; none calls Claude ----
export const CHIPS = [{ id: "sop", label: "What is the SOP for this?" }, { id: "steps", label: "Create a list of instructions" },
  { id: "safety", label: "Safety pack" }, { id: "past", label: "Past jobs" }, { id: "spares", label: "Spares" }];
// off: every chip disabled (a closed board)
export const chipsHtml = (esc, off = false) => `<div class="btns bchips" role="group" aria-label="Quick looks, from the records (no Claude)">${CHIPS.map((c) => `<button type="button" class="btn" data-chip="${c.id}"${c.disabled || off ? " disabled" : ""}${c.note ? ` title="${esc(c.label)}: ${c.note}"` : ""}>${esc(c.label)}${c.note ? ` (${c.note})` : ""}</button>`).join("")}</div>`;
// The asset a board's chips are about: its origin when an asset or position, else the asset on a procedure, spec or figure
// card, else a 3D card's one plant item (a work order's board shows its position). The server resolves a position.
export function chipSubject(board) {
  if (["Asset", "Position"].includes(board.origin?.type)) return board.origin.id;
  const c = board.cards.find((x) => ["procedure", "spec", "figure", "safety"].includes(x.kind));
  if (c) return c.kind === "procedure" ? c.ref.ids[1] : c.ref.ids[0];
  return board.cards.find((x) => x.kind === "model3d" && x.ref.ids.length === 1)?.ref.ids[0] ?? null;
}
// Closed work orders newest first (by closing date), none private to named people. Mirrors lastClosed in src/boards.mjs.
export const lastClosed = (wos, n = Infinity) => wos.filter((w) => w.state === "closed" && !w.audience?.length)
  .sort((a, b) => String(b.closed || b.planned || "").localeCompare(String(a.closed || a.planned || "")) || b.id.localeCompare(a.id)).slice(0, n);
// What a chip puts on a board from the asset's context (GET /api/assets/:id/context) and its work orders; null: nothing.
export function chipCard(chip, ctx, wos = []) {
  const rec = (ids) => (ids.length ? { kind: "record", ref: { ids } } : null);
  if (chip === "sop" || chip === "steps") return ctx.procedure ? { kind: "procedure", ref: { ids: [ctx.procedure.id, ctx.asset.id] } } : null;
  if (chip === "safety") return { kind: "safety", ref: { ids: [ctx.asset.id] } };
  if (chip === "past") return rec(lastClosed(wos, 3).map((w) => w.id));
  // a card holds at most 20 records (src/boards.mjs)
  if (chip === "spares") return rec(ctx.parts.map((p) => (p.stock?.source === "StockItem" ? p.stock.stockItemId : p.id)).slice(0, 20));
  return null;
}
// A procedure's steps with what each needs, and the spec band and latest reading for the step's measure; ex: my running job.
// the procedure card's job (Phase B review 1, I1): my running job on this asset, whichever work order it is on; else the
// asset's open work orders to start, in asset_context's order (one is a button, several a choice); busy: someone else's
// job is under way on the asset (asset_context's underWay), so nothing starts (review 2, M-2)
export const jobChoice = (openWork = [], mine = [], assetId, underWay = null) => {
  const ex = mine.find((e) => e.assetId === assetId && e.state === "running") ?? null;
  return ex ? { ex, wo: ex.workOrderId, start: [] } : underWay ? { ex: null, wo: null, start: [], busy: underWay } : { ex: null, wo: null, start: openWork.map((w) => w.id) };
};
export const procedureRows = (proc, specs = [], ex = null) => proc.steps.map((st) => ({ step: st.step, text: st.text, hazard: st.hazard || null,
  permit: !!st.requires?.permit, isolation: !!st.requires?.isolation, reading: st.requires?.reading || null, minutes: st.expectedMinutes ?? null,
  specs: specs.filter((s) => s.step === st.step), done: ex?.steps.find((x) => x.step === st.step)?.state === "done", queued: ex?.steps.find((x) => x.step === st.step)?.state === "queued" }));
const inBand = (s, v) => v >= s.lo && v <= s.hi;
const specLine = (s, esc) => `${esc(s.measure)} ${esc(s.lo)}–${esc(s.hi)} ${esc(s.unit)}${s.target != null ? ` (target ${esc(s.target)})` : ""} · ${s.latest
  ? `latest ${esc(s.latest.value)} ${esc(s.latest.unit || s.unit)} · ${esc(String(s.latest.at).slice(0, 10))} · ${inBand(s, Number(s.latest.value)) ? "within band" : "outside band"}` : "no reading yet"}`;
// next: the step my running job is on, which gets its Done button (and the reading it takes); flags are words, not colour alone
export const procedureHtml = (rows, esc, { next = null } = {}) => `<ol class="bproc">${rows.map((r) => `<li${r.done ? ' class="done"' : ""}><p><b>Step ${esc(r.step)}.</b> ${esc(r.text)}${r.done ? " · done" : r.queued ? " · queued, syncs when back online" : ""}</p>
  <p class="meta">${[r.permit && `<span class="bflag">PERMIT</span>`, r.isolation && `<span class="bflag">ISOLATION</span>`, r.hazard && `Hazard: ${esc(r.hazard)}`, r.minutes != null && `${esc(r.minutes)} min`].filter(Boolean).join(" · ")}</p>
  ${r.specs.map((s) => `<p class="meta">Spec: ${specLine(s, esc)}</p>`).join("")}${r.step === next ? `<div class="btns">${r.reading ? `<label class="field">${esc(r.reading.measure)} (${esc(r.reading.unit)})<input data-val inputmode="decimal" autocomplete="off"></label>` : ""}<button class="btn primary" type="button" data-tick="${esc(r.step)}">Done</button></div>` : ""}</li>`).join("")}</ol>`;
export const sparesHtml = (parts, esc) => `<table class="bspec"><thead><tr><th scope="col">Part</th><th scope="col">On hand</th><th scope="col">Bin</th><th scope="col">Lead time</th></tr></thead><tbody>${parts.map((p) => {
  const s = p.stock || {};
  return `<tr><td>${esc(p.name)}</td><td>${esc(s.onHand ?? 0)}${s.reserved ? ` (${esc(s.reserved)} reserved)` : ""}</td><td>${s.bin ? esc(s.bin) : "—"}</td><td>${s.leadDays != null ? `${esc(s.leadDays)} d` : "—"}</td></tr>`;
}).join("")}</tbody></table>`;
// What a chip shows in the Technician Copilot: the same step list, the last three closed jobs, or the spares
export const chipAnswer = (chip, ctx, wos, esc) => chip === "safety" ? safetyHtml(ctx.safety.pack, esc) : chip === "past" ? pastHtml(lastClosed(wos, 3), esc)
  : chip === "spares" ? (ctx.parts.length ? sparesHtml(ctx.parts, esc) : `<p class="meta">No parts on record.</p>`)
  : ctx.procedure ? `<p class="meta">${esc(ctx.procedure.title)} v${esc(ctx.procedure.version)}</p>${procedureHtml(procedureRows(ctx.procedure, ctx.specs), esc)}` : `<p class="meta">No released procedure for this asset.</p>`;
// The safety pack (Phase C ruling 2), as the safety card and the Copilot show it: state in words, each source cited
const cite = (c, esc) => (c ? ` <span class="meta">[${esc(c)}]</span>` : "");
const sect = (h, items) => (items.length ? `<p class="bh">${h}</p><ul class="bli">${items.map((x) => `<li>${x}</li>`).join("")}</ul>` : "");
export const safetyHtml = (p, esc) => `<p class="${p.complete ? "meta" : "bverdict"}" role="status">${p.complete ? "Complete: permit open, every isolation applied and verified." : `Not complete: ${esc(p.gaps.join("; "))}.`}</p>
  <p class="meta">Permit: ${p.permit ? `${esc(p.permit.id)} (${esc(p.permit.kind || "general")}, ${esc(p.permit.state)})` : "none open"}${p.zoneHazard ? ` · zone hazard: ${esc(p.zoneHazard)}` : ""}</p>
  ${sect(`Isolation list · ${p.isolation.filter((x) => x.applied).length} of ${p.isolation.length} applied, ${p.isolation.filter((x) => x.verified).length} verified`, p.isolation.map((x) => `${esc(x.order)}. ${esc(x.point)}${x.kind ? ` <span class="meta">${esc(x.kind)}</span>` : ""} · ${x.verified ? `applied and verified${x.verifiedIn ? ` in ${esc(x.verifiedIn)}` : ""}` : x.applied ? "applied, not verified" : "not applied"}`))}
  ${sect("On the P&ID, the filter's other valves", p.pid.map((v) => `${esc(v.tag)} · ${esc(v.kind || "valve")}${v.normalState ? `, normally ${esc(v.normalState)}` : ""}`))}
  ${sect("Step hazards", p.hazards.map((h) => `Step ${esc(h.step)}: ${esc(h.hazard)}${h.permit ? " · PERMIT" : ""}${h.isolation ? " · ISOLATION" : ""}`))}
  ${p.jsa ? sect(`JSA: ${esc(p.jsa.title)}`, p.jsa.hazards.map((h) => esc(h))) + `<p class="meta">${cite(p.jsa.cite, esc)}</p>` : ""}
  ${p.ppe ? `<p class="meta"><b>PPE:</b> ${esc(p.ppe.text)}${cite(p.ppe.cite, esc)}</p>` : ""}
  ${p.lifting.lifts.length || p.lifting.masses.length ? `${sect("Lifting plan", [...p.lifting.lifts.map((l) => `Step ${esc(l.step)}: ${esc(l.text)}`), ...[...p.lifting.masses, ...p.lifting.swl].map((m) => `${esc(m.text)}${cite(m.cite, esc)}`)])}${p.lifting.equipment?.length ? sect("Lifting gear on the register", p.lifting.equipment.map((g) => `${esc(g.name)} · SWL ${esc(g.swlT ?? "?")} t · ${g.certificate ? `certificate ${esc(g.certificate)}, ${g.expired ? "EXPIRED on" : "in date to"} ${esc(g.expires)}` : "no certificate on record"}`)) : `<p class="meta">${p.lifting.register ? "No lifting gear on the register for this asset" : "No lifting register"}; check the tag on the beam.</p>`}` : ""}
  ${sect("MSDS on file", p.msds.map((m) => `${esc(m.title)}${cite(m.cite, esc)}`))}`;
export const pastHtml = (wos, esc) => (wos.length ? `<ul class="bli">${wos.map((w) => `<li><a href="#/object/${esc(encodeURIComponent(w.id))}">${esc(w.id)}</a> · ${esc(w.title || "")}${w.closed ? ` · closed ${esc(w.closed)}` : ""}</li>`).join("")}</ul>` : `<p class="meta">No closed jobs on record.</p>`);

// onTurn(reply): the /ask reply (the board, chatId, made); the board redraws, then calls said() with madeText.
// onChip(id): a chip was picked (board.js puts its card on the board)
export function mountAsk(el, { board, chatId, api, toast, onTurn, onChip, esc = (s) => s }) {
  let b = board, quota = null, busy = false, disposed = false;
  const id = `bask-${chatId}`;
  el.innerHTML = `${onChip ? chipsHtml(esc, board.status !== "open") : ""}<form class="bask-form"><label class="field" for="${id}">Ask the Site Agent about this board</label>
    <textarea id="${id}" rows="2" maxlength="500" aria-keyshortcuts="Control+Enter" aria-describedby="${id}-n"></textarea>
    <p class="meta bask-st" role="status"></p><p class="meta bask-left" aria-live="polite"></p><p class="bprov bask-n" id="${id}-n"></p>
    <div class="btns"><button class="btn primary" type="submit">Ask</button></div></form>`;
  const form = el.querySelector("form"), ta = form.querySelector("textarea"), btn = form.querySelector("button"), st = form.querySelector(".bask-st");
  const open = () => b.status === "open";
  function draw() {
    const can = open() && !busy && (!quota || quota.left > 0);
    ta.disabled = btn.disabled = !can;
    btn.textContent = busy ? "Asking…" : "Ask";
    el.querySelectorAll("[data-chip]").forEach((n) => { n.disabled = !open() || !!CHIPS.find((c) => c.id === n.dataset.chip).disabled; });
    form.querySelector(".bask-left").textContent = quota ? asksLeftText(quota) : "";
    form.querySelector(".bask-n").textContent = quota ? noticeFor(quota.llm) : "";
    if (!open()) st.textContent = "This board is closed; reopen it to ask.";
    else if (st.textContent === "This board is closed; reopen it to ask.") st.textContent = "";
  }
  async function refresh() {
    try { const q = await api(`/api/boards/${enc(b.id)}/ask`); if (!disposed) { quota = q; draw(); } } catch { /* the board's own refetch says if it is gone */ }
  }
  async function ask() {
    const q = ta.value.trim();
    if (!q || busy || !open()) return;
    busy = true; draw();
    st.textContent = `The agent is reading the board at ${b.minClearance}…`;
    try {
      const r = await api(`/api/boards/${enc(b.id)}/ask`, { method: "POST", body: { question: q, chatId } });
      if (disposed) return;
      ta.value = "";
      if (quota) quota = { ...quota, left: r.asksLeft };
      st.textContent = "";
      onTurn(r);
    } catch (e) {
      if (disposed) return;
      st.textContent = "";
      toast(e.message); // a full chat, the cap, or a closed board: the server's own sentence
      refresh();
    } finally {
      if (!disposed) { busy = false; draw(); ta.focus(); }
    }
  }
  form.addEventListener("submit", (e) => { e.preventDefault(); ask(); });
  el.querySelector(".bchips")?.addEventListener("click", (e) => { const c = e.target.closest("[data-chip]"); if (c && !c.disabled) onChip(c.dataset.chip); });
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ask(); } });
  draw(); refresh();
  return {
    update(next) { b = next; draw(); },
    refresh,
    said(text) { st.textContent = text || "The agent answered."; },
    focus() { ta.focus(); },
    dispose() { disposed = true; }
  };
}
