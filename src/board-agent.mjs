// The Site Agent on a board (Industrial Canvas spec §6.7, plan phase 4, Task 4.6). A turn reads as nobody at the
// board's level (ruling 2), its reply and every artifact are scrubbed at that level (rulings 4 and 26), and it lands as
// one server-made agent_turn of the asking person, so it is audited, levelled and redacted like any card (ruling 23).
import { withholder, unnamer, forClaude } from "./kg/tools.mjs";
import { citationsIn, citeIds, routeByIds, MAX_DELEGATIONS } from "./site-agent.mjs";
import { aboutIds, checkCard, NOT_CARDS, ARTIFACT_KINDS } from "./boards.mjs";
import { assess, ASSESS_KINDS } from "./assess.mjs";
import { readHistory, WINDOWS } from "./history.mjs";
import { llmModel } from "@novatek/core/llm.mjs";
import { approverRole } from "./agents.mjs";
import { verifiedLive } from "./brief.mjs";

export const ASK_LIMIT = 30;
export const CAP_REFUSAL = `You have asked the agent ${ASK_LIMIT} times on boards today; you can ask again tomorrow.`;
// the cap's day is the real calendar day in South Africa, so advancing the plant clock never resets it (ruling 7)
export const saToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
export const DRAFT_QUESTION = "Draft this board's conclusion for the people on it to edit: what was decided, on what evidence, and what was tried and dropped. At most five sentences; cite every fact.";
// "@agent brainstorm <topic>" (floor story Task 9): at most four idea cards, never proposals
export const BRAINSTORM = /^\s*brainstorm\b/i;
export const MAX_IDEAS = 4;
const GONE = "This board was deleted, or you can no longer see it.";
const CHANGED = "the board changed while I was answering; ask again";
const NOTHING = "Nothing on this board to conclude from yet: add notes or ask the agent, then draft again.";

const atLevel = (board) => ({ id: null, clearance: board.minClearance });
// who a delegated run acts as on a board: the board at its level, never the person who asked (design §2); ont.view reads BOARD: ids as nobody
export const boardPrincipal = (board) => ({ id: `BOARD:${board.id}`, kind: "board", clearance: board.minClearance, role: "board" });
const num = (id) => Number(String(id).replace(/\D/g, "")); // c7 → 7, BCM-00012 → 12
const newestChat = (board) => board.cards.filter((c) => c.kind === "chat").sort((a, b) => num(b.id) - num(a.id))[0] ?? null;
const isArrow = (a) => a.item.from !== undefined;
const fail = (status, message) => Object.assign(new Error(message), { status });
// a cut never ends inside a word: the partial last word goes, so no fragment of a name or hidden term is left for a scrub
// to miss, whichever scrubs ran before it (Phase E review 12); a single word longer than n is cut as it is
const cut = (s, n) => { const t = String(s ?? ""); if (t.length <= n) return t; const c = t.slice(0, n); if (/\s/.test(t[n])) return c.trimEnd(); const i = c.search(/\S+$/); return i > 0 ? c.slice(0, i).trimEnd() : i < 0 ? c.trimEnd() : c; };
// a card as one line, without its id: what it shows, never its stored result or reply
// w scrubs the text before it is cut, so no piece of a hidden term is left at the cut (Phase E review 9)
const cardLine = (c, w = (s) => s) => c.kind === "note" ? `note: ${cut(w(String(c.opts?.text ?? "")), 500)}`
  : c.kind === "answer" ? (c.opts?.question == null ? "answer" : `answer to "${cut(w(String(c.opts.question)), 500)}"`)
  : c.kind === "chat" ? (c.opts?.turns?.length ? `chat, last asked "${c.opts.turns.at(-1).question}"` : "chat, empty")
  : `${c.kind}${c.ref?.sheet ? ` ${c.ref.sheet}` : ""}${c.ref?.ids?.length ? `: ${c.ref.ids.join(", ")}` : ""}${c.opts?.parts?.length ? `, parts lit: ${c.opts.parts.join(", ")}` : ""}`;
const idLine = (c, w) => `${c.id} ${cardLine(c, w)}`;
const leaves = (v, w) => (typeof v === "string" ? w(v) : Array.isArray(v) ? v.map((x) => leaves(x, w))
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, leaves(x, w)])) : v);
// the cited objects that may sit on a board as the doc's refs (ruling 3); board cites stay in its citations only
const cardIds = (view, citations) => [...new Set(citations.map((c) => c.id.split(/[@#]/)[0]))]
  .filter((id) => { const o = view.get(id); return o && !NOT_CARDS.includes(o.type) && !o.audience?.length; }).slice(0, 20);
// A run is slow, so a board, note, conclusion or comment it cites, or a stored snapshot or answer quoting one, may be
// gone, or raised above this board, by the time it is written: such a turn is refused, not stored (review rounds 2, 3).
// A cite whose object changed during the run and is not there now is such a change; one that is not there and did not
// change never existed (Claude made it up): it quotes nothing, so the turn lands without it in its citations.
const TRACKED = /^(BRD|BCM|PSN|ANS)-/;
const there = (view, cite) => {
  const [id, part] = cite.split(/[@#]/), o = view.get(id);
  if (!o || o.status === "deleted" || (o.type === "BoardComment" && !o.text)) return false;
  return !part || (part === "conclusion" ? !!o.conclusion?.text : [...(o.cards || []), ...(o.archived || []).map((a) => a.item)].some((c) => c.id === part));
};
// a card number past the board's cardSeq was never made, so a board touched by someone else during the run is no change
const unmade = (view, cite) => { const [id, part = ""] = cite.split(/[@#]/), o = view.get(id); return !!o && /^c\d+$/.test(part) && num(part) > (o.cardSeq || 0); };
// Only what the board could see when the run started counts (review round 5): a board, comment, answer or snapshot hidden
// from it then, or made since, is no change, just withheld, so a 409 never tells that something above the board exists.
const seenAt = (ont, board) => { const v = ont.view(atLevel(board)); return new Set(["Board", "BoardComment", "Answer", "ProjectSnapshot"].flatMap((t) => v.list(t).map((o) => o.id))); };
// What Claude was handed during the run counts as seen too (review round 6): it was visible at the board's level when read,
// so a 409 when it is raised or deleted tells nothing, and without it the words read would land uncited. Only ids
// visible at that moment are added, so a guessed id in the question never arms a 409 for something made hidden later.
const reading = (ont, board, seen) => {
  // the whole Claude scrub at the board's level, withholder and unnamer, never the unnamer alone (Phase E review 8, C1)
  const view = ont.view(atLevel(board)), clean = forClaude(ont, view);
  return (s) => { for (const id of String(s).match(/\b(?:BRD|BCM|PSN|ANS)-[A-Za-z0-9-]*[A-Za-z0-9]/g) || []) if (view.get(id)) seen.add(id); return clean(String(s)); };
};
const changed = (ont, board, texts, touched, seen) => { const view = ont.view(atLevel(board)); return texts.some((t) => citeIds(t ?? "").some((c) => { const id = c.split(/[@#]/)[0]; return TRACKED.test(c) && seen.has(id) && touched.has(id) && !there(view, c) && !unmade(view, c); })); };
// a citation's label is the cited object's title, which a later raise could hide: scrubbed like the text
const cites = (view, w, text) => citationsIn(view, text).filter((c) => !TRACKED.test(c.id) || there(view, c.id)).map((c) => ({ ...c, label: w(c.label) }));

// The board as the agent reads it (rulings 9 and 31): plain text at the board's level, "Member <n>" for people, at most 12 000.
export function boardPreface(ont, board, chatId = null) {
  // no person's name or id goes to Claude: "Member <n>" by first appearance in this preface (product owner, 2026-11-20)
  const view = ont.view(atLevel(board)), w = withholder(ont, view), un = unnamer(ont), full = (s) => un(w(s)), members = new Map();
  const name = (id) => { if (!members.has(id)) members.set(id, `Member ${members.size + 1}`); return members.get(id); };
  const comments = view.list("BoardComment", (c) => c.boardId === board.id).sort((a, b) => String(a.at).localeCompare(String(b.at)) || num(a.id) - num(b.id));
  const chat = chatId == null ? null : board.cards.find((c) => c.id === chatId && c.kind === "chat");
  const section = (head, lines) => (lines.length ? [head, ...lines] : []);
  const out = [
    `Board "${w(board.title)}" (${board.id}) at ${board.minClearance} level, ${board.status === "open" ? "open" : "closed"}. Everyone on it can read your answer, so use only what the tools return at this level.`,
    `Origin: ${board.origin ? `${board.origin.type} ${w(board.origin.id)}` : "none"}.`,
    ...section("Cards:", board.cards.map((c) => w(idLine(c, full)))),
    ...section("Comments (newest last):", comments.filter((c) => !c.archived).slice(-20).map((c) => `${name(c.authorId)}: ${w(c.text)}`)),
    ...section("History (archived: tried or dropped, not current):", [
      ...board.archived.map((a) => w(isArrow(a) ? `archived arrow ${a.item.from} → ${a.item.to}${a.item.label ? `: ${a.item.label}` : ""}` : `archived: ${idLine(a.item, full)}${a.reason ? ` (${a.reason})` : ""}`)),
      ...comments.filter((c) => c.archived).map((c) => `archived comment, ${name(c.authorId)}: ${w(c.text)}`)]),
    ...section("This chat so far (oldest first):", (chat?.opts.turns || []).slice(-6).flatMap((t) => [`${name(t.by)} asked: ${w(t.question)}`, `You answered: ${cut(full(t.text), 600)}`]))
  ];
  // shortcut: cut at the end; drop the oldest history first if long boards lose what matters
  return unnamer(ont)(out.join("\n")).slice(0, 12000);
}

// The deterministic draft (ruling 10): the board's notes, the agent's last answers, and what was tried and dropped.
// w scrubs each text before it is cut (Phase E review 10)
export function draftFrom(board, w = (s) => s) {
  const notes = board.cards.filter((c) => c.kind === "note").slice(0, 5).map((c) => `- ${cut(w(String(c.opts?.text ?? "")), 300)}`);
  const answers = board.cards.flatMap((c) => (c.kind === "chat" ? c.opts.turns : c.kind === "answer" ? [c.opts] : [])).slice(-3).map((t) => `- ${t.question ?? "(question removed)"}: ${cut(w(String(t.text ?? "")), 200)}`);
  const dropped = board.archived.filter((a) => !isArrow(a)).slice(0, 5).map((a) => cardLine(a.item, w));
  const out = [...(notes.length ? ["Notes on the board:", ...notes] : []), ...(answers.length ? ["Agent answers:", ...answers] : []), ...(dropped.length ? [`Tried and dropped: ${dropped.join(", ")}`] : [])];
  return out.length ? out.join("\n") : NOTHING;
}

// Claude off, the request's words choose the artifacts (ruling 27): a trend of the reply's cited sensors that the request
// names by a word of their name, tag or key (so "chart the turbidity" never charts vibration), then a doc.
// a word is a hyphenated tag (VT-602, PS-1) and each of its parts; a request's words under 3 letters, or about the chart
// itself, name nothing ("chart in the last hour" is no sensor's "in")
const words = (s) => (String(s ?? "").toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || []).flatMap((t) => [t, ...(t.includes("-") ? t.split("-") : [])]);
const STOP = new Set(["the", "last", "over", "hour", "hours", "day", "days", "week", "chart", "plot", "trend", "show"]);
const names = (q, o) => { const own = words(`${o.name} ${o.tag} ${o.key}`); return words(q).filter((w) => w.length >= 3 && !STOP.has(w)).some((w) => own.includes(w) || (w.length >= 4 && own.some((x) => x.startsWith(w)))); };
export function proposalsFor(question, text, view) {
  const q = String(question), out = [];
  if (/\b(trends?|charts?|graphs?|plots?|visuali[sz]e)\b/i.test(q)) {
    const ids = [...new Set(citationsIn(view, text).map((c) => c.id.split(/[@#]/)[0]))].filter((id) => view.get(id)?.type === "Sensor" && names(q, view.get(id))).slice(0, 4);
    if (ids.length) out.push({ kind: "trend", ids, window: /\b(week|7d|7 days|seven days)\b/i.test(q) ? "7d" : /\b(4h|4 hours|four hours|hour)\b/i.test(q) ? "4h" : "24h" });
  }
  if (/\b(docs?|documents?|reports?|write[- ]?up|summary|summari[sz]e)\b/i.test(q)) out.push({ kind: "doc" });
  return out;
}

export function createBoardAgent({ ont, tel, actions, siteAgent, runtime = null, tools = [], read = (id, w) => readHistory({ tel, ont, historian: null }, id, w), today = saToday }) {
  // shortcut: the cap lives in memory, so a restart resets it (ruling 7: a cost guard, not a safety rule)
  const counts = new Map(), key = (viewer, d = today()) => `${viewer.id}|${d}`;
  const left = (viewer) => Math.max(0, ASK_LIMIT - (counts.get(key(viewer)) || 0));
  // counted when a turn starts, so parallel asks can't overshoot; other days' counts are dropped
  function count(viewer) {
    const d = today(), k = key(viewer, d), n = counts.get(k) || 0;
    if (n >= ASK_LIMIT) throw fail(429, CAP_REFUSAL);
    for (const x of counts.keys()) if (!x.endsWith(`|${d}`)) counts.delete(x);
    counts.set(k, n + 1);
    return k;
  }
  // a turn refused because the board changed under it is not the person's doing, so it gives the ask back
  const uncount = (k) => { if (counts.get(k) > 0) counts.set(k, counts.get(k) - 1); };
  // the ids each run in flight has seen written or removed, so a gone cite can be told from one never there
  const runs = new Set();
  ont.on((e) => { for (const s of runs) s.add(e.id); });
  const during = async (f) => { const s = new Set(); runs.add(s); try { return await f(s); } finally { runs.delete(s); } };
  function openBoard(viewer, boardId) {
    const b = ont.view(viewer).get(boardId);
    if (b?.type !== "Board" || b.status === "deleted") throw fail(404, GONE);
    if (b.status !== "open") throw fail(409, `${b.id} is closed; reopen it to edit`);
    return b;
  }
  // Closed boards about any of this one's things, visible at its level, newest first (ruling 10), at most two.
  const memory = (view, board) => {
    const mine = new Set(aboutIds(board));
    return view.list("Board", (o) => o.id !== board.id && o.status === "archived" && o.conclusion?.text && aboutIds(o).some((id) => mine.has(id)))
      .sort((a, b) => String(b.conclusion.at).localeCompare(String(a.conclusion.at))).slice(0, 2)
      .map((o) => `Earlier board "${o.title}" concluded: ${cut(unnamer(ont)(withholder(ont, view)(o.conclusion.text)), 300)} [${o.id}#conclusion]`);
  };

  // What closed boards about any of this one's things already tried: their idea cards, else their conclusion (design §5)
  const triedOn = (view, board) => {
    const mine = new Set(aboutIds(board)), w = withholder(ont, view), un = unnamer(ont);
    return view.list("Board", (o) => o.id !== board.id && o.status === "archived" && aboutIds(o).some((id) => mine.has(id)))
      .sort((a, b) => String(b.conclusion?.at ?? "").localeCompare(String(a.conclusion?.at ?? "")))
      .flatMap((o) => {
        const ideas = [...o.cards, ...o.archived.map((a) => a.item)].filter((c) => c.kind === "idea" && c.opts?.title).map((c) => c.opts.title);
        return (ideas.length ? ideas : o.conclusion?.text ? [o.conclusion.text] : []).map((t) => ({ text: cut(un(w(t)), 300), boardId: o.id }));
      }).slice(0, 8);
  };
  // A brainstorm's evidence (design §5): the delegable specialists the topic names, run in preview as the board (never the
  // asker, so nothing only they may see is read), KG search at the board's level, and closed boards' tries; then Claude
  // proposes idea cards. The cards are made in askIn after the run, scrubbed as the board's level stands then.
  async function brainstorm(board, topic, chat, seen) {
    const reader = atLevel(board), view = ont.view(reader), principal = boardPrincipal(board);
    const named = (s) => routeByIds(ont, view, s).filter((x) => runtime?.spec(x.agent)?.delegable);
    const routes = runtime ? (named(topic).length ? named(topic) : board.origin ? named(`[${board.origin.id}]`) : []).slice(0, MAX_DELEGATIONS) : [];
    const runs = routes.flatMap((x) => { try { return [runtime.run(x.agent, { actingUser: principal, scope: x.scope, chain: false, preview: true, trigger: { kind: "board", from: board.id } })]; } catch { return []; } })
      .map((r) => view.get(r.id)).filter((r) => r && !["REJECTED", "FAILED"].includes(r.state));
    const search = tools.find((t) => t.name === "search");
    const found = search ? ((await search.run({ q: topic, limit: 20 }, reader).catch(() => null))?.items || []).map((h) => h.id) : [];
    const citesOf = (r) => [...new Set([...r.artifacts.flatMap((a) => a.metadata.cites), ...r.sources.map((x) => x.id)])];
    const notes = [...new Set([...found, ...runs.flatMap(citesOf)])].map((id) => view.get(id)).filter((o) => o && ["KnowledgeNote", "Finding"].includes(o.type) && verifiedLive(o));
    const preface = [boardPreface(ont, board, chat?.id ?? null),
      "Specialists asked as this board, in preview (nothing was applied):", ...runs.map((r) => `${r.agent} [${r.id}]: ${r.reasoning.slice(0, 2).join(" ")} Would do: ${r.outputs.filter((o) => o.action).map((o) => `${o.action} at ${o.wouldBe?.level}`).join(", ") || "nothing"}. Cites: ${citesOf(r).slice(0, 12).join(", ")}.`),
      `Search hits: ${found.join(", ") || "none"}.`, `Verified notes: ${notes.map((n) => `[${n.id}] ${cut(n.text, 200)}`).join(" ") || "none"}.`,
      `Already tried on closed boards: ${triedOn(view, board).map((t) => `${t.text} (${t.boardId})`).join("; ") || "nothing"}.`].join("\n").slice(0, 16000);
    const question = `Brainstorm: ${topic}. Put at most ${MAX_IDEAS} idea cards on the board with put_on_board, none already tried: each a short title, a text that cites its evidence in square brackets, what it would take (takes) and who would approve it, by role (approverRole). Ideas are not proposals: turning one into work is a person's action.`;
    const r = await siteAgent.ask({ question: withholder(ont, view)(question), viewer: reader, preface, record: false, propose: true, scrub: reading(ont, board, seen) });
    return { r, runs, notes, citesOf };
  }
  // No Claude: an idea from each specialist's would-be output, then one from each verified note found
  const fallbackIdeas = ({ runs, notes, citesOf }) => [
    ...runs.filter((r) => r.outputs.length).map((r) => {
      const o = r.outputs.find((x) => x.action), t = o?.wouldBe?.params?.title;
      return { title: `${r.agent}: ${t || r.reasoning[0] || "what it found"}`, text: `${r.reasoning.slice(0, 2).join(" ")} [${[r.id, ...citesOf(r).slice(0, 5)].join("; ")}]`,
        takes: o ? `${o.action.replace(/_/g, " ")}, which ${r.agent} would do at ${o.wouldBe?.level}; nothing was applied` : "A look at the asset; it becomes work only when a person raises it",
        approverRole: approverRole(ont, { action: o?.action ?? "create_work_order" }) };
    }),
    ...notes.map((n) => ({ title: n.text, text: `${n.text} [${n.id}]`, takes: "What this verified note says, done at the asset", approverRole: approverRole(ont, { action: "create_work_order" }) }))
  ].slice(0, MAX_IDEAS);

  async function askIn(touched, viewer, boardId, question, { chatId = null, commentId = null } = {}) {
    const board = openBoard(viewer, boardId), q = typeof question === "string" ? question.trim() : "";
    if (!q || q.length > 500) throw fail(400, "a question is 1 to 500 characters");
    const chat = chatId == null ? newestChat(board) : board.cards.find((c) => c.id === chatId && c.kind === "chat");
    if (chatId != null && !chat) throw fail(400, `no chat ${chatId} on this board`);
    if (chat && chat.opts.turns.length >= 40) throw fail(400, "this chat holds 40 turns; archive it and start a new one");
    const k = count(viewer), seen = seenAt(ont, board);
    const reader = atLevel(board), view = ont.view(reader), at = tel.now();
    const topic = BRAINSTORM.test(q) ? q.replace(BRAINSTORM, "").trim() || q : null;
    const bs = topic == null ? null : await brainstorm(board, topic, chat, seen);
    // Claude reads the question as the preface shows it: no person's name or id (an @Full Name included); the board stores it with members named
    const r = bs ? bs.r : await siteAgent.ask({ question: withholder(ont, view)(q), viewer: reader, preface: boardPreface(ont, board, chat?.id ?? null), record: false, propose: true, scrub: reading(ont, board, seen) });
    const raw = r.model ? r.answer : bs ? `Brainstorm on "${topic}": ideas from ${bs.runs.length} specialist run${bs.runs.length === 1 ? "" : "s"} asked as this board in preview${bs.runs.length ? ` [${bs.runs.map((x) => x.id).join("; ")}]` : ""} and the verified notes found. Nothing was applied.` : [r.answer, ...memory(view, board)].join("\n");
    const props = bs ? [] : (r.model ? r.proposals : proposalsFor(q, raw, view)).slice(0, 4);
    const ideaProps = bs ? (r.model ? r.proposals.filter((p) => p.kind === "idea") : fallbackIdeas(bs)).slice(0, MAX_IDEAS) : [];
    // one assessment a turn, never an RCA (it writes a Draft as a person), read as nobody at the board's level (ruling 33);
    // it is the last await, so everything after it is scrubbed as the board's level stands when the turn lands (review round 7)
    const one = props.find((p) => p.kind === "assessment" && p.ids?.length && p.assess !== "rca" && ASSESS_KINDS.includes(p.assess) && !checkCard(ont, board, { kind: "assessment", ref: { ids: [p.ids[0]] } }));
    let ran = null;
    if (one) try { ran = await assess(one.assess, { view, tel, read, runtime: null, actor: reader }, one.ids[0], Object.hasOwn(WINDOWS, one.window) ? one.window : undefined); } catch { /* no card */ }
    const w = withholder(ont, view);
    // the board keeps the question scrubbed at its level, a member's name kept (product owner, 2026-11-20; ruling 22)
    const shown = withholder(ont, view, { members: board.minClearance })(q);
    // citations come from the uncut text, so a cut never drops a board cite whose words it keeps (review round 8): unquote follows every one
    const full = w(raw), text = full.slice(0, 4000);
    const citations = cites(view, w, full), model = r.model ? llmModel() : null;
    // each proposal as a card; agent_turn then checks each as a client's add_card at the board's level (ruling 25)
    const artifact = (p) => {
      const ids = p.ids || [];
      if (p.kind === "doc") {
        const all = p.text == null ? full : w(p.text), t = all.slice(0, 8000), cs = cites(view, w, all);
        return { kind: "answer", ref: { ids: cardIds(view, cs) }, opts: { question: shown, text: t, citations: cs, model, level: board.minClearance, by: viewer.id, at, commentId } };
      }
      // an idea comes only from a brainstorm, below
      if (!ARTIFACT_KINDS.includes(p.kind) || p.kind === "answer" || p.kind === "idea" || (!ids.length && p.kind !== "sheet" && p.kind !== "cad")) return null;
      if (p.kind === "trend") return { kind: "trend", ref: { ids: ids.slice(0, 4), ...(Object.hasOwn(WINDOWS, p.window) ? { window: p.window } : {}) } };
      if (p.kind === "sheet" || p.kind === "cad") return { kind: p.kind, ref: { ids, sheet: p.sheet } };
      // parts of one asset with a figure light on its figure, since the plant model has no parts (Phase D ruling 7)
      // the asset named beside its own parts is the same ask (Phase F re-run: Claude names the pump with the ring)
      // and so is its position (live run 2026-11-21 D1: Claude named POS-HLP-B with PRT-HLP-B-13)
      const partIds = p.kind === "model3d" ? ids.filter((id) => view.get(id)?.type === "Part") : [];
      const ofPart = (id, x) => view.get(x).assetId === id || view.get(view.get(x).assetId)?.positionId === id;
      const parts = partIds.length && ids.every((id) => partIds.includes(id) || partIds.some((x) => ofPart(id, x))) ? [...new Set(partIds.map((id) => view.get(id).assetId))] : [];
      if (parts.length === 1 && !checkCard(ont, board, { kind: "figure", ref: { ids: parts } })) return { kind: "figure", ref: { ids: parts }, opts: { parts: partIds.slice(0, 20) } };
      // an asset alone in 3D is its own position in the plant model, the plant item a 3D card shows
      if (p.kind === "model3d" && ids.every((id) => view.get(id)?.type === "Asset" && view.get(id).positionId)) return { kind: "model3d", ref: { ids: ids.map((id) => view.get(id).positionId) } };
      if (p.kind !== "assessment") return { kind: p.kind, ref: { ids } };
      return p === one && ran ? { kind: "assessment", ref: { ids: [ids[0]] }, opts: { result: { ...leaves(ran, w), by: viewer.id, at } } } : null;
    };
    // an idea stands only on evidence the board may see: one left with no cite is dropped
    const idea = (p) => {
      const it = w(String(p.text ?? "")).slice(0, 1000), cs = cites(view, w, it);
      return cs.length ? { kind: "idea", ref: { ids: cardIds(view, cs).filter((id) => view.get(id).type !== "AgentRun") }, opts: { title: cut(w(String(p.title ?? "")), 120) || "Idea", text: it, cites: cs,
        takes: cut(w(String(p.takes ?? "")), 300) || "Not said", approverRole: cut(w(String(p.approverRole ?? "")), 80) || approverRole(ont, { action: "create_work_order" }) } } : null;
    };
    const cards = [...props.map(artifact), ...ideaProps.map(idea)].filter(Boolean);
    // the run can be slow: the board may have been deleted, hidden, closed or re-levelled meanwhile, its chat filled, and
    // what it cites gone; a turn that can't land then isn't the person's doing, so it gives the ask back
    try {
      const still = openBoard(viewer, boardId);
      // an @agent comment deleted during the run takes its turn with it (ruling 29); it is on this board, so the 409 tells nothing.
      // The ask stays spent (review round 9): deleting your own comment mid-run would otherwise make the cap free (ruling 7).
      if (commentId != null && !ont.get(commentId)?.text) throw Object.assign(fail(409, CHANGED), { spent: true });
      if (still.minClearance !== board.minClearance || changed(ont, board, [r.answer, text, ...props.map((p) => p.text), ...ideaProps.map((p) => p.text)], touched, seen)) throw fail(409, CHANGED);
      const res = actions.invoke({ action: "update_board", actor: { ...viewer, clearance: still.minClearance }, serverMade: true,
        params: { boardId, version: still.version, op: { op: "agent_turn", chatId: chatId ?? newestChat(still)?.id ?? null, turn: { question: shown, text, citations, model, commentId, ...(bs ? { tried: triedOn(view, still) } : {}) }, cards } } });
      if (res.status !== "done") throw fail(/no longer|is closed/.test(res.reason) ? 409 : 400, res.reason);
    } catch (e) { if (!e.spent) uncount(k); throw e; }
    const after = ont.get(boardId), into = chatId ?? newestChat(after).id, turn = after.cards.find((c) => c.id === into).opts.turns.at(-1);
    return { chatId: into, made: turn.made, tried: turn.tried, board: ont.view(viewer).get(boardId) };
  }

  // Nothing is written: the person edits the draft and confirms it with close_board (ruling 8).
  async function draftIn(touched, viewer, boardId) {
    const board = openBoard(viewer, boardId);
    const k = count(viewer), seen = seenAt(ont, board);
    const r = await siteAgent.ask({ question: DRAFT_QUESTION, viewer: atLevel(board), preface: boardPreface(ont, board), record: false, scrub: reading(ont, board, seen) });
    // after the run: the board as it is now, scrubbed as its level stands now (review round 7)
    let still;
    try {
      still = openBoard(viewer, boardId);
      if (still.minClearance !== board.minClearance || (r.model && changed(ont, board, [r.answer], touched, seen))) throw fail(409, CHANGED);
    } catch (e) { uncount(k); throw e; }
    const view = ont.view(atLevel(still)), w = withholder(ont, view);
    if (!r.model) return { text: w(draftFrom(still, w)), citations: [], model: null };
    const text = w(r.answer).slice(0, 4000);
    return { text, citations: cites(view, w, text), model: llmModel() };
  }

  return { left, ask: (...a) => during((s) => askIn(s, ...a)), draftConclusion: (...a) => during((s) => draftIn(s, ...a)) };
}
