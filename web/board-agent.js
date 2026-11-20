// The chat card's ask form (Industrial Canvas plan, phase 4, Task 4.10, rulings 7, 21, 29, 34): the chat card is the Ask
// box. A turn is posted to /ask, never through the board's send, so it is on no one's undo stack. Every API string
// reaches the DOM through textContent.
const enc = encodeURIComponent;

export const asksLeftText = ({ left, limit }) => (left > 0 ? `${left} of ${limit} asks left today` : "No asks left today; more from the next plant day.");
// ruling 21: one line by the form, and it must be true
export const noticeFor = (llm) => (llm ? "Asking sends this board's text to Claude, outside South Africa (POPIA s72)."
  : "Claude is off here: answers come from the works' own records, and nothing leaves the site.");
// What a turn put on the board, over the live cards found (a card since removed isn't named). badge: kind → its label
// (board.js passes its BADGE, so this module imports nothing from board.js).
export function madeText(made, cards, badge = {}) {
  const live = (made || []).map((id) => cards.find((c) => c.id === id)).filter(Boolean);
  return live.length ? `Put on the board: ${live.map((c) => `${badge[c.kind] || c.kind} ${c.id}`).join(", ")}` : "";
}

// onTurn(reply): the /ask reply (the board, chatId, made); the board redraws, then calls said() with madeText.
export function mountAsk(el, { board, chatId, api, toast, onTurn }) {
  let b = board, quota = null, busy = false, disposed = false;
  const id = `bask-${chatId}`;
  el.innerHTML = `<form class="bask-form"><label class="field" for="${id}">Ask the Site Agent about this board</label>
    <textarea id="${id}" rows="2" maxlength="500" aria-keyshortcuts="Control+Enter" aria-describedby="${id}-n"></textarea>
    <p class="meta bask-st" role="status"></p><p class="meta bask-left" aria-live="polite"></p><p class="bprov bask-n" id="${id}-n"></p>
    <div class="btns"><button class="btn primary" type="submit">Ask</button></div></form>`;
  const form = el.querySelector("form"), ta = form.querySelector("textarea"), btn = form.querySelector("button"), st = form.querySelector(".bask-st");
  const open = () => b.status === "open";
  function draw() {
    const can = open() && !busy && (!quota || quota.left > 0);
    ta.disabled = btn.disabled = !can;
    btn.textContent = busy ? "Asking…" : "Ask";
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
