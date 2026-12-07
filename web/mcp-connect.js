// The Agents panel's "Outside assistants" (Phase H): binding my persona for outside MCP clients, and a works manager's
// per-client private-records switches. Pure, so node --test can load it; app.js wires the events.
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const day = (t) => String(t ?? "").slice(0, 10);
// a binding acts as its person (role and id), not as a context-pack persona: "safety_officer" reads "Safety officer"
const roleLabel = (r) => { const s = String(r || "person").replace(/_/g, " "); return s[0].toUpperCase() + s.slice(1); };

// m: GET /api/context-pack's mcp field. Locally the outside identity is typed in; behind IAP the signed-in email is bound.
export const mcpView = (m) => ({ configured: !!m?.oauth, needsSubject: !!m?.oauth && !m.signedIn, bound: !!m?.bindings?.length, manager: Array.isArray(m?.policies) });

export function outsideHtml(m) {
  const v = mcpView(m);
  // the status as a pill, as elsewhere in the app (fix wave 2, U3)
  if (!v.configured) return `<p class="meta" id="ctxoutside"><span class="pill watch">not connected</span> Available when the MCP sign-in is configured.</p>`;
  const url = esc(m.resource);
  const binding = v.bound
    ? `<ul class="list">${m.bindings.map((b) => `<li class="row"><span>Bound: your outside assistants act as you, ${esc(roleLabel(b.role))} (${esc(b.personId)}), since ${esc(day(b.at))}</span><button class="btn" data-mcprevoke="${esc(b.id)}">Revoke</button></li>`).join("")}</ul>`
    : `<p class="meta">Not bound yet: an assistant you connect is told to bind a persona in WaterOS first.</p>`;
  const policies = v.manager ? `<h4>Client policies</h4>
    <p class="meta">Chats, messages and job records reach a client only when its switch is on and its token carries wateros.private.</p>
    <ul class="list" id="mcppolicies">${m.policies.map((p) => `<li class="row"><span class="mono">${esc(p.clientId)}</span><label><input type="checkbox" data-mcpclient="${esc(p.clientId)}"${p.privateRecords ? " checked" : ""}> Private records</label></li>`).join("") || `<li class="meta">No client policies yet: every client gets plant data without private records.</li>`}</ul>
    <form id="mcpaddclient" class="btns"><label class="field">Client id<input id="mcpclient" required maxlength="512" autocomplete="off" placeholder="The token's azp or client_id"></label><button class="btn">Add client</button></form>` : "";
  return `<div id="ctxoutside">${v.bound ? `<span class="pill done">bound</span>` : `<span class="pill watch">not bound</span>`}
    <p class="meta">An outside assistant signs in through your identity provider and acts as the persona you bind here: read-only, what that persona may see, and this context pack. WaterOS keeps no email, only a hash.</p>
    ${binding}
    <form id="mcpbind" class="btns">${v.needsSubject ? `<label class="field">Outside identity<input id="mcpsubject" required maxlength="320" autocomplete="off" placeholder="The email (or sub) you sign in to the assistant with"></label>` : ""}<button class="btn primary">Bind my persona</button>${v.needsSubject ? "" : `<span class="meta">Binds the email you are signed in with.</span>`}</form>
    ${policies}
    <details class="stmt"><summary>How to connect an assistant</summary><ul class="list">
      <li>Claude: Settings, Connectors, Add custom connector, then paste <span class="mono">${url}</span>.</li>
      <li>Claude Code: <span class="mono">claude mcp add --transport http wateros ${url}</span>, then /mcp to sign in.</li>
      <li>ChatGPT: turn on Developer mode, then create a connector with this URL and OAuth.</li>
      <li>Gemini CLI: add <span class="mono">{"mcpServers": {"wateros": {"httpUrl": "${url}"}}}</span> to ~/.gemini/settings.json, then /mcp auth wateros.</li>
      <li>The assistant reads this pack as wateros://context/ resources, or with the get_context tool.</li>
    </ul></details>
  </div>`;
}
