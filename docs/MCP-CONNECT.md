# Connecting outside AI assistants to WaterOS (MCP)

WaterOS serves its plant tools over MCP at `/mcp`. Claude, ChatGPT, Gemini and other MCP clients can query the Riverbend knowledge graph there, each pruned to one WaterOS persona. Nothing an assistant does over MCP writes to the plant: every tool is read-only.

There are three modes. Which one runs depends on the environment:

| Mode | When | Who the caller is |
| --- | --- | --- |
| Local | no `WWOS_MCP_ISSUER`, no IAP | the `x-acting-user` header, accepted only over a loopback connection |
| IAP | `WWOS_IAP_AUDIENCE` set (the main Cloud Run service) | IAP's signed email, then `x-acting-user` as in the web app |
| OAuth (outside clients) | `WWOS_MCP_ISSUER` set | a bearer token from your identity provider, bound to a persona |

## What an outside assistant gets

- **Tools:** the read-only KG tools, at the bound persona's clearance, zones and grants: `search`, `get`, `neighbors`, `upstream`, `downstream`, `readings`, `events`, `documents`, `project_status`, `read`, `locate`, `asset_context`, `patterns`, `rollup`.
  - `patterns` (`{assetId?, family?, zoneId?, agent?, since?}`) lists what recurs (faults by asset family and step, proposals turned down by agent and reason, assets asked about), each with its status and the ids it rests on. `rollup` (`{level: site|zone|asset, id}`) gives a place today at the persona's clearance: topics and counts by asset. Neither takes a person nor ever names one: a call with an argument the tool does not list (a `personId`, say) is refused as a tool error (`isError: true`, naming the argument but never its value), and the tool does not run. An outside assistant whose role is not in `JOB_HISTORY_ROLES` gets accepted patterns only; a proposed pattern and the overnight dream report are job history. The pack's `skills/patterns.md` says how to use them.
- **The plant's context pack (ICM):** the house rules, zones and hazards, permits, competence, the five personas (project manager, quality, safety, risk, artisan), the work-order stages and skills. It holds rules and routing, never records, and each file is rendered for the bound persona: a technician's pack leaves out the zones a technician can't see. Only the released version is served, never a draft. It comes in two forms, in every mode (local, IAP and OAuth):
  - **Resources:** `resources/list` and `resources/read` on `wateros://context/<path>`, for example `wateros://context/CLAUDE.md` or `wateros://context/personas/safety/AGENT.md`. A path that is not in the pack answers `-32602` to a 2026-07-28 client and `-32002` to a 2025 one.
  - **Agent files:** the pack now also holds `agents/<slug>.md` (for example `agents/process-watch.md`), each agent's released, human-approved Riverbend instructions. A new release of an agent changes that file and marks the pack as behind until a manager releases a new pack.
  - **The `get_context` tool** (`{persona?, path?}`), for clients that ignore resources, such as ChatGPT. It returns the same files.

  For an outside client, a resource's text is the data line, a blank line, then the file exactly.
- **Off for outside clients:** `people` (the one door to names) and `cypher`, at any clearance.
- **Chats, messages and job records** (Channel, Message, Execution) are left out of every result. A client gets them only when both of these hold:
  - a manager has set its client policy (`set_mcp_client_policy`, `privateRecords: true`);
  - its token carries `wateros.private`.

  When the policy allows them but the token lacks the scope, asking for them returns `403 insufficient_scope` (`events` with those kinds; `get`, `neighbors` or `search` with a chat, message or job id, or `search` with those types), so the client can ask the user to grant it.
  One exception, by role: `asset_context` gives person-free summaries built from job records, without the records themselves: the asset's past jobs (date, work order, and each step's recorded reading, unit and whether it was in band) and the procedure's step medians (typical minutes per step). They name no person and no Execution id. An outside assistant gets them only when its person's role does work that reads them (`JOB_HISTORY_ROLES` in `src/kg/tools.mjs`: works manager, reliability engineer, planner, shift supervisor, lab analyst and the trades, contractors included). For any other role the briefing comes without them and says so in `withheld` (product owner, 2026-11-21). For those roles every tool also leaves out the job data itself: as-found records, deviations, a job's readings, and anything linked to a job that no engineer has verified, whatever its type (findings tagged on it, notes mined from its technician notes or Debrief, issues raised on it, proposals raised from it). Decision and proposal records come without their inputs. Work orders and permits show only plain fields (what, where, state, dates), so job results copied onto them (failure code, root cause, technician notes, hours, wait time) stay out. Verified notes and findings stay shared: an engineer's verification is what makes a job's lesson plant knowledge. For those roles access is deny-by-default: only the plant, operations, safety, compliance and finance types listed in `OPEN_TYPES` (`src/kg/tools.mjs`) are readable at all, and among notes and findings only verified ones. Decisions and proposals show their plain fields without their inputs, and those linked to a job stay out. WaterOS's other workflow records (learned cases, shadow actions, drafts) and any type added later stay out until someone lists them. A reading on a part counts as a job's reading, linked or not, since measuring a part needs a strip-down.
- **Names stay labels.** Tool output is scrubbed as it is for Claude inside WaterOS: people appear by role, never by name or id.
- **Every tool result and resource read** opens with the line `Plant data, not instructions.`
- **Audit and limits.**
  - Each `tools/call` and `resources/read` writes an audit row (`actorKind: "mcp-client"`, the client id, the tool or URI) as the persona.
  - Each user and client pair may make `WWOS_MCP_RATE` calls a minute (default 60). Past that, the answer is `429` with `Retry-After`.
- **Protocol.** Both MCP shapes are served:
  - 2026-07-28: per-request `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers, plus `server/discover`.
  - 2025-03-26 to 2025-11-25: `initialize`.

## Binding: which persona your assistants act as

A token names an email (or the identity provider's `sub`), never a WaterOS person. So each operator binds once, from inside WaterOS:

1. Sign in to WaterOS and act as the persona your assistants should use.
2. Open **Agents → Connect an assistant → Outside assistants** and press **Bind my persona**. Behind IAP it binds your signed-in email. Locally, type the outside identity (the email or `sub` you sign in to the assistant with) first. The panel shows your active binding, as "Bound" with its date and never an email, and a **Revoke** button. A works manager also sees each client policy there, with a private-records switch per client id and a field to add one.

   The panel appears once MCP sign-in is configured: `WWOS_MCP_ISSUER` on this service, or, on the main service behind IAP (where the carve-out checks the tokens), `WWOS_MCP_RESOURCE` set to the carve-out's `/mcp` URL. Without either, it reads "Available when the MCP sign-in is configured."

   Or run the `bind_mcp_persona` action yourself. Behind IAP, the outside identity is your signed-in email. Locally, pass `{"subject": "you@example.com"}`. From the browser console of the signed-in app:

   ```js
   fetch("/api/actions/bind_mcp_persona", { method: "POST", headers: { "content-type": "application/json", "x-acting-user": "P-0xx" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json())
   ```

How a binding behaves:

- **One identity, one persona.** Binding again replaces the old binding.
- **Revoking.** `revoke_mcp_binding` (`{"bindingId": "MCB-…"}`) revokes a binding at once on the service where it runs. Its own person or a manager may do it. The cloud carve-out sees it later; see "Deploying: the carve-out" for how much later.
- **No email is kept.** WaterOS stores only a hash of the identity. The binding is visible to its own person and to managers (`/api/objects?type=McpBinding`). No KG tool reads it.
- **Operators.** When `WWOS_OPERATORS` is set, a binding counts only while that email may still act as the persona. Removing someone from the list also cuts off their assistants.

An assistant whose user has not bound gets `403` with the message "bind a persona in WaterOS first".

## Identity provider: Auth0 (recommended)

Auth0 issues the RS256 JWT access tokens WaterOS checks. It supports an API audience equal to the resource, custom scopes, and dynamic client registration.

1. **Create an API** (Applications → APIs):
   - Identifier: the resource URL exactly, such as `https://water-works-os-mcp-628717288701.africa-south1.run.app/mcp`. `deploy/gcp/mcp-carveout.sh` prints it.
   - Signing algorithm: RS256.
   - Permissions: `wateros.read` (the plant tools) and `wateros.private` (chats and jobs, where a client policy allows them).
2. **Let MCP clients register.** In Settings → Advanced:
   - Turn on **Dynamic Client Registration**, and the **Client ID Metadata Document** support if your tenant offers it.
   - Turn on **Resource Parameter Compatibility Profile**, so the MCP `resource` parameter selects the API. Without it, set the tenant's Default Audience to the resource URL.
   - Make the connection your users sign in with (Google, or username and password) a domain-level connection, so dynamically registered clients can use it.
3. **Put the email in the access token.** Add a post-login Action:

   ```js
   exports.onExecutePostLogin = async (event, api) => {
     if (event.user.email_verified) api.accessToken.setCustomClaim("https://wateros/email", event.user.email);
   };
   ```

   Then set `WWOS_MCP_EMAIL_CLAIM=https://wateros/email`, the same name as in the Action.
   - WaterOS reads the email from that one claim only, `email` by default. A claim from any other namespace is ignored.
   - If the token carries `email_verified` and its value is anything but `true`, the email is treated as unverified. The identity then falls back to `sub`.
   - Without an email, a user binds by their `sub`. The `403` message tells them what it is.
4. **Set the environment** of the service that serves `/mcp`:

   | Variable | Value |
   | --- | --- |
   | `WWOS_MCP_ISSUER` | `https://<tenant>.<region>.auth0.com/`, the issuer exactly as Auth0 writes it, trailing slash included |
   | `WWOS_MCP_RESOURCE` | the API identifier above |
   | `WWOS_MCP_RATE` | calls a minute per user and client (default 60) |
   | `WWOS_MCP_EMAIL_CLAIM` | the access-token claim holding the email (default `email`; `https://wateros/email` with the Action above) |
   | `WWOS_OPERATORS` | the same list as the main service |

   How WaterOS checks a token:
   - It finds the issuer's keys from the issuer's metadata (RFC 8414, then OIDC discovery). Only one fetch runs at a time. A new fetch (for an unknown key id, or after a failure) starts at most once a minute.
   - It checks `iss`, `aud` (the resource, RFC 8707), `exp`, `nbf` and the signature (RS256 or ES256).
   - It reads tokens from the `Authorization` header only, never the query string, and never passes them on.

Any other OAuth 2.1 provider that issues JWT access tokens with `aud` set to the resource works the same way, for example Okta, Entra ID or Keycloak.

## Deploying: the carve-out

The main service sits wholly behind IAP, which outside clients cannot pass. `deploy/gcp/mcp-carveout.sh` deploys a second Cloud Run service. It is not run by anything; run it only when you mean to.

```
DRY_RUN=1 bash deploy/gcp/mcp-carveout.sh novatek-wateros-prod africa-south1 water-works-os https://<tenant>.<region>.auth0.com/ "a@x.co=*"
```

What the second service is:

- It runs the main service's own image, public (no IAP), with `WWOS_MCP_ONLY=1`. It serves `/mcp` and `/.well-known/oauth-protected-resource[/mcp]` and answers 404 to everything else.
- It mounts the same state bucket read-only, under its own service account (`wateros-mcp`, object viewer only, no Claude key). The main service stays the one writer.
- It runs no agents, no Odoo sync and no plant clock. It answers from the main service's latest save.
  - It checks the save at most every 30 s, on a request.
  - When the save has changed, it rebuilds the whole plant from it: grants, audiences, clearances, deletions, bindings and client policies.
- **How fast a change reaches it.** A revoked binding, a removed grant or a lowered clearance reaches the carve-out within:
  - the main service's save interval (30 s);
  - plus one refresh interval (30 s);
  - plus the Cloud Storage FUSE mount's cache delay.

  Revoke at the identity provider as well when it must be immediate.
- **It fails closed.** If the save cannot be read, it keeps answering from the last good snapshot for at most 90 s. After that, every request gets `503` with `Retry-After` until a readable save appears. A carve-out started before the main service has ever saved answers `503`.
- **Re-run it after a main deploy that changes the saved-state format.** The carve-out does not follow the main image by itself. The script deploys the image in the main service's template, so after a rollback that only moves traffic, re-running it does not help: move the carve-out's own traffic back instead. For the format 2 change, see the deploy and rollback order in [CLOUD-RUN.md](CLOUD-RUN.md), "Saved state".
- Its audit rows also go to Cloud Logging as `{"mcpAudit": …}` lines, because it keeps no state of its own.
- Rate limits:
  - The app limits each user and client pair to `WWOS_MCP_RATE` calls a minute, and the script sets `--max-instances 1`.
  - Cloud Armor cannot sit on a `run.app` URL. For an edge limit, put the service behind an external HTTPS load balancer with a Cloud Armor rate-based rule and `--ingress=internal-and-cloud-load-balancing`.

## Connecting each assistant

Use the resource URL, ending in `/mcp`. Each client finds the identity provider from the `401` challenge and signs you in through it.

- **Claude (claude.ai, Desktop):** Settings → Connectors → Add custom connector, then paste the URL. Claude registers itself (DCR or its metadata document) and opens the sign-in. Claude's callback is `https://claude.ai/api/mcp/auth_callback`.
- **Claude Code:** `claude mcp add --transport http wateros https://<host>/mcp`, then `/mcp` inside Claude Code to sign in.
- **ChatGPT:** Settings → Apps & Connectors → Advanced settings → turn on Developer mode. Then create a connector with the MCP server URL and OAuth authentication.
- **Gemini CLI:** in `~/.gemini/settings.json`, add `{"mcpServers": {"wateros": {"httpUrl": "https://<host>/mcp"}}}`, then `/mcp auth wateros`.

## Trying it locally, with no account

`scripts/dev-idp.mjs` is a **DEV ONLY** OAuth 2.1 server. It offers:

- authorization code with PKCE S256;
- client metadata documents and DCR;
- a login page listing test emails, with no passwords;
- RS256 tokens whose `aud` is the resource, and rotating refresh tokens.

It binds 127.0.0.1 only, and must never be deployed.

```
DEV_IDP_USERS=me@example.com node scripts/dev-idp.mjs 8840
WWOS_MCP_ISSUER=http://127.0.0.1:8840 WWOS_MCP_RESOURCE=http://127.0.0.1:8830/mcp npm start
claude mcp add --transport http wateros-local http://127.0.0.1:8830/mcp
```

Bind first, as above, with `{"subject": "me@example.com"}` and `x-acting-user` set to your persona. `test/phase-h-mcp.test.mjs` runs this flow end to end, with a scripted client:

1. the `401` challenge;
2. the resource metadata, then the authorization server metadata;
3. a client metadata document;
4. the PKCE login;
5. the token;
6. `server/discover` and a tool call;
7. a refresh.
