// The board's comments panel (plan phase 3, Task 3.8): one thread per board, filterable to one card, with @mention
// autocomplete over the people who may open the board. Mentions go to the server as the ids picked from the list, never
// names parsed from the text (ruling 6). Every API string reaches the DOM through esc() or textContent.
export const DELETE_ASK = "Delete for good? This can't be undone, and it won't be in the agent's memory.";
const LEVELS = ["technician", "operator", "supervisor", "engineer", "manager"]; // CLEARANCES in packages/core/ontology.mjs
const when = (at) => String(at).slice(0, 16).replace("T", " ");
const enc = encodeURIComponent;

// The @word being typed before the caret: the @ starts a line or follows whitespace, and the word is at most 30 characters.
export function mentionAt(text, caret) {
  const m = /(^|\s)@([^\s@]{0,30})$/.exec(text.slice(0, caret));
  return m ? { q: m[2], start: m.index + m[1].length } : null;
}
export const insertMention = (text, start, caret, name) => ({ text: `${text.slice(0, start)}@${name} ${text.slice(caret)}`, caret: start + name.length + 2 });
// The ids of the people picked (name -> id) whose @name is still in the text.
export const mentionsIn = (text, picked) => [...new Set([...picked].filter(([name]) => text.includes(`@${name}`)).map(([, id]) => id))];

// Where a comment sits (ruling 12: a card later archived or deleted keeps its cardId).
export function whereOf(c, board, labelOf) {
  if (!c.cardId) return "on the board";
  const live = board.cards.find((x) => x.id === c.cardId);
  if (live) return `on ${labelOf(live)}`;
  return board.archived.some((a) => a.item.id === c.cardId && a.item.from === undefined) ? "on an archived card" : "on a removed card";
}
// The text, escaped, with the @Name of each of its mentions (names: id -> name) in bold.
function textHtml(c, names, esc) {
  let h = esc(c.text);
  const ns = (c.mentions || []).map((id) => names.get(id)).filter(Boolean).sort((a, b) => b.length - a.length);
  for (const n of ns) h = h.split(`@${esc(n)}`).join(`<b>@${esc(n)}</b>`);
  return h;
}
// Phase D ruling 3: each root, then its replies (one level); a reply whose root isn't shown stands at the top level.
export function threadOf(list) {
  const roots = new Set(list.filter((c) => !c.replyTo).map((c) => c.id));
  return list.filter((c) => !c.replyTo || !roots.has(c.replyTo)).flatMap((c) => [{ c, depth: 0 }, ...(c.replyTo ? [] : list.filter((r) => r.replyTo === c.id).map((r) => ({ c: r, depth: 1 })))]);
}
// The chat card whose turn answered this @agent comment (Phase D ruling 4), or null.
export const answerOf = (board, commentId) => board.cards.find((x) => x.kind === "chat" && (x.opts?.turns || []).some((t) => t.commentId === commentId))?.id ?? null;
// The bell (Phase D ruling 5): notifications newer than its last opening.
export const unreadCount = (list, seenAt) => list.filter((n) => String(n.at) > String(seenAt || "")).length;
export const commentHtml = (c, { esc, names, where, removable, archived = false, reply = false, answer = null, depth = 0 }) => `<li class="bcm${depth ? " bcm-reply" : ""}" id="bcm-${esc(c.id)}" tabindex="-1">${archived ? `<span class="bbadge">archived comment</span>` : ""}
  <div class="meta"><b class="bcm-who">${esc(c.authorName || c.authorId)}</b> · ${esc(when(c.at))}${where ? ` · ${esc(where)}` : ""}${archived ? ` · archived by ${esc(names.get(c.archived.by) || c.archived.by)} · ${esc(when(c.archived.at))}` : ""}</div>
  <p class="bcm-text">${textHtml(c, names, esc)}</p>${answer ? `<button class="linkbtn" type="button" data-goto="${esc(answer)}">Agent answered in the chat</button> ` : ""}${reply ? `<button class="linkbtn" type="button" data-reply="${esc(c.id)}">Reply</button> ` : ""}${removable ? `<button class="linkbtn" data-${archived ? "delcm" : "rmcm"}="${esc(c.id)}">${archived ? "Delete for good" : "Remove"}</button>` : ""}</li>`;

// Where a notification opens: a mention its comment on the board (Phase D ruling 2), a procedure or an asset its own page
// (Phase C ruling 10), a board the board, anything else its record.
export function noteHref(n) {
  if (!n.aboutId) return null;
  const page = { Board: "board", Procedure: "procedure", Asset: "asset" }[n.aboutType] || "object";
  return `#/${page}/${enc(n.aboutId)}${page === "board" && n.commentId ? `/${enc(n.commentId)}` : ""}`;
}
// My notifications (GET /api/me/notifications), escaped.
export const notificationsHtml = (list, esc) => `<ul class="list">${list.map((n) => {
  const href = noteHref(n);
  return `<li>${href ? `<a href="${esc(href)}">${esc(n.message)}</a>` : esc(n.message)}<div class="meta">${esc(when(n.at))}</div></li>`;
}).join("") || `<li class="empty">No notifications.</li>`}</ul>`;

// onCount(counts, archived): live comments per card id, and the archived comments, for card headers and History.
// onTurn(answer): an @agent comment's turn landed ({ chatId, made }); onNames(): people's names arrived, for nameOf.
// onGoTo(cardId): the board goes to a card (the chat an @agent comment was answered in).
export function mountComments(el, { board, me, api, esc, toast, labelOf, onCount, onTurn = () => {}, onNames = () => {}, onGoTo = () => {} }) {
  let b = board, list = [], only = null, opts = [], active = -1, peopleT = 0, seq = 0, disposed = false, replying = null;
  const names = new Map(), picked = new Map(); // id -> name (for bold mentions); name -> id (picked this draft)
  const senior = LEVELS.indexOf(me.clearance) >= LEVELS.indexOf("supervisor");
  const open = () => b.status === "open";
  // ruling 4: the author or a supervisor and above deletes; ruling 5: on a closed board only the author
  const canDelete = (c) => c.authorId === me.id || (senior && open());
  el.innerHTML = `<h2 id="bcmh" tabindex="-1">Comments</h2><p class="meta bcm-scope"><span></span> <button class="linkbtn" data-all hidden>Show all</button></p>
    <ul class="list bcm-thread" aria-labelledby="bcmh"></ul>
    <form class="bcm-form"><label class="field" for="bcm-ta">Comment</label>
      <textarea id="bcm-ta" rows="3" maxlength="2000" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="bcm-opts" aria-describedby="bcm-hint"></textarea>
      <ul id="bcm-opts" class="bcm-opts" role="listbox" aria-label="People who can open this board" hidden></ul>
      <p class="meta bcm-to" hidden><span></span> <button class="linkbtn" type="button" data-noreply>Cancel reply</button></p>
      <p class="meta" id="bcm-hint"></p><div class="btns"><button class="btn primary" type="submit">Post</button></div></form>
    <dialog class="board-dlg" id="bcmrm" aria-labelledby="bcmrmh"><form method="dialog"><h3 id="bcmrmh">Remove comment</h3>
      <div class="btns"><button class="btn primary" value="archive" autofocus>Archive</button><button class="btn" value="delete">Delete for good</button><button class="btn" value="cancel">Cancel</button></div></form></dialog>`;
  const $ = (s) => el.querySelector(s), ta = $("#bcm-ta"), lb = $("#bcm-opts"), thread = $(".bcm-thread"), post = $(".bcm-form [type=submit]");

  function draw() {
    const live = list.filter((c) => !c.archived && (!only || c.cardId === only));
    $(".bcm-scope span").textContent = only ? `Comments ${whereOf({ cardId: only }, b, labelOf)}` : "All comments on this board";
    $("[data-all]").hidden = !only;
    thread.innerHTML = threadOf(live).map(({ c, depth }) => commentHtml(c, { esc, names, where: only || depth ? "" : whereOf(c, b, labelOf), removable: open() || canDelete(c), reply: open(), answer: answerOf(b, c.id), depth })).join("") || `<li class="empty">No comments yet.</li>`;
    if (replying && !live.some((c) => c.id === replying)) replying = null; // its comment went
    const to = list.find((c) => c.id === replying);
    $(".bcm-to").hidden = !to || !open();
    $(".bcm-to span").textContent = to ? `Replying to ${to.authorName || to.authorId}` : "";
    ta.disabled = post.disabled = !open();
    $("#bcm-hint").textContent = open() ? `Type @ to mention someone. Only people at ${b.minClearance} or above can open this board, so only they are offered. Type @agent to ask the Site Agent.` : "This board is closed; reopen it to comment.";
  }
  // History: archived comments, readable, and deletable for good by whoever may delete them
  const historyHtml = () => list.filter((c) => c.archived).map((c) => commentHtml(c, { esc, names, where: whereOf(c, b, labelOf), removable: canDelete(c), archived: true })).join("");
  async function refetch() {
    const n = ++seq;
    try {
      const next = await api(`/api/boards/${enc(b.id)}/comments`);
      if (disposed || n !== seq) return;
      list = next;
      for (const c of list) names.set(c.authorId, c.authorName);
      const counts = new Map();
      for (const c of list) if (!c.archived && c.cardId) counts.set(c.cardId, (counts.get(c.cardId) || 0) + 1);
      draw(); onCount(counts, list.filter((c) => c.archived));
    } catch { /* the board's own refetch says if it is gone */ }
  }

  // ---- autocomplete: an ARIA combobox on the textarea, its listbox from GET /api/boards/:id/people (at the board's level) ----
  const closeList = () => { opts = []; active = -1; lb.hidden = true; lb.innerHTML = ""; ta.setAttribute("aria-expanded", "false"); ta.removeAttribute("aria-activedescendant"); };
  function mark(i) {
    active = i;
    lb.querySelectorAll("[role=option]").forEach((o, k) => o.setAttribute("aria-selected", String(k === i)));
    if (i >= 0) { ta.setAttribute("aria-activedescendant", `bcm-opt-${i}`); lb.children[i].scrollIntoView({ block: "nearest" }); } else ta.removeAttribute("aria-activedescendant");
  }
  function pickPerson(i) {
    const p = opts[i], at = mentionAt(ta.value, ta.selectionStart);
    if (!p || !at) return closeList();
    const r = insertMention(ta.value, at.start, ta.selectionStart, p.name);
    picked.set(p.name, p.id); names.set(p.id, p.name);
    ta.value = r.text; ta.setSelectionRange(r.caret, r.caret);
    closeList();
  }
  ta.addEventListener("input", () => {
    clearTimeout(peopleT);
    const at = mentionAt(ta.value, ta.selectionStart);
    if (!at) return closeList();
    peopleT = setTimeout(async () => {
      const q = at.q, people = await api(`/api/boards/${enc(b.id)}/people?q=${enc(q)}`).catch(() => []);
      if (disposed || mentionAt(ta.value, ta.selectionStart)?.q !== q) return; // typed on meanwhile
      opts = people;
      if (!opts.length) return closeList();
      lb.innerHTML = opts.map((p, i) => `<li role="option" id="bcm-opt-${i}" aria-selected="false" data-i="${i}">${esc(p.name)} <span class="meta">${esc(p.role || "")} · ${esc(p.clearance)}</span></li>`).join("");
      lb.hidden = false; ta.setAttribute("aria-expanded", "true"); mark(0);
    }, 150);
  });
  ta.addEventListener("keydown", (e) => {
    if (lb.hidden) { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $(".bcm-form").requestSubmit(); } return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); mark((active + (e.key === "ArrowDown" ? 1 : opts.length - 1)) % opts.length); }
    else if ((e.key === "Enter" || e.key === "Tab") && active >= 0) { e.preventDefault(); pickPerson(active); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeList(); }
  });
  ta.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== ta) closeList(); }, 150));
  lb.addEventListener("pointerdown", (e) => { const o = e.target.closest("[role=option]"); if (o) { e.preventDefault(); pickPerson(Number(o.dataset.i)); } }); // keeps focus in the textarea

  $(".bcm-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = ta.value;
    if (!text.trim() || !open()) return;
    post.disabled = true;
    try {
      const c = await api(`/api/boards/${enc(b.id)}/comments`, { method: "POST", body: { text, ...(only ? { cardId: only } : {}), mentions: mentionsIn(text, picked), ...(replying ? { replyTo: replying } : {}) } });
      ta.value = ""; picked.clear(); closeList(); replying = null;
      // @agent (ruling 6): the comment stands; its turn is on the canvas, or the server says why there is none
      if (c.answer) onTurn(c.answer);
      if (c.askError) toast(`The agent didn't answer: ${c.askError}`);
      await refetch();
    } catch (err) { toast(err.message); }
    finally { post.disabled = !open(); ta.focus(); }
  });
  $("[data-all]").addEventListener("click", () => focusCard(null));

  // ---- remove: Archive (default) or Delete for good ----
  async function act(id, how) {
    try { await api(`/api/boards/${enc(b.id)}/comments/${enc(id)}/${how}`, { method: "POST", body: {} }); } catch (err) { toast(err.message); }
    await refetch();
  }
  const del = (id) => { if (confirm(DELETE_ASK)) act(id, "delete"); };
  $("[data-noreply]").addEventListener("click", () => { replying = null; draw(); ta.focus(); });
  thread.addEventListener("click", (e) => {
    const goto = e.target.closest("[data-goto]")?.dataset.goto, re = e.target.closest("[data-reply]")?.dataset.reply;
    if (goto) return onGoTo(goto);
    if (re) { replying = re; draw(); ta.focus(); return; }
    const id = e.target.closest("[data-rmcm]")?.dataset.rmcm, c = list.find((x) => x.id === id);
    if (!c) return;
    const dlg = $("#bcmrm");
    dlg.querySelector('[value="archive"]').hidden = !open(); // a closed board refuses archiving (ruling 5)
    dlg.querySelector('[value="delete"]').hidden = !canDelete(c);
    dlg.returnValue = ""; // Escape keeps the last returnValue
    dlg.onclose = () => {
      if (dlg.open) return; // a close still queued from a quick cancel is not this choice
      dlg.onclose = null;
      if (dlg.returnValue === "archive") act(id, "archive").then(() => ta.disabled ? $("#bcmh").focus() : ta.focus());
      else if (dlg.returnValue === "delete") del(id);
      else document.getElementById(`bcm-${id}`)?.querySelector("[data-rmcm]")?.focus();
    };
    dlg.showModal();
    if (!open()) dlg.querySelector('[value="cancel"]').focus();
  });

  // a mention's link (Phase D ruling 2): the comment's card, the comment scrolled to, marked and focused
  async function focusComment(id) {
    await refetch();
    if (disposed) return;
    const c = list.find((x) => x.id === id && !x.archived);
    only = c?.cardId && b.cards.some((x) => x.id === c.cardId) ? c.cardId : null;
    draw();
    const li = c && document.getElementById(`bcm-${id}`);
    if (!li) { $(".bcm-scope span").textContent = "That comment was removed, or you can no longer see it."; $("#bcmh").focus(); return; }
    li.classList.add("bcm-hit"); li.scrollIntoView({ block: "center" }); li.focus();
  }
  function focusCard(cardId) {
    only = cardId || null;
    draw();
    (ta.disabled ? $("#bcmh") : ta).focus();
  }
  draw();
  api("/api/people").then((ps) => { for (const p of ps) if (!names.has(p.id)) names.set(p.id, p.name); if (!disposed) { draw(); onNames(); } }, () => {});
  refetch();
  return {
    // a card that left takes the filter with it: posting to it would be refused
    update(next) { b = next; if (only && !b.cards.some((c) => c.id === only)) only = null; draw(); },
    refetch, focusCard, focusComment, historyHtml, del,
    nameOf: (id) => names.get(id) || id,
    dispose() { disposed = true; clearTimeout(peopleT); }
  };
}
