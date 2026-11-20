// DEV ONLY. A throwaway OAuth 2.1 authorization server for trying /mcp's resource server on one machine, with no account
// anywhere: authorization code + PKCE S256, Client ID Metadata Documents and dynamic registration, a login page that
// lists test emails (no passwords), RS256 access tokens with aud = the resource, rotating refresh tokens. Keys and
// clients live in memory and die with the process. It binds 127.0.0.1 only. Never deploy it; production uses a real
// identity provider (docs/MCP-CONNECT.md).
//   node scripts/dev-idp.mjs [port]      (default 8840; DEV_IDP_USERS=a@x,b@y, WWOS_MCP_RESOURCE=http://127.0.0.1:8830/mcp)
// Then run WaterOS with WWOS_MCP_ISSUER=http://127.0.0.1:8840 WWOS_MCP_RESOURCE=http://127.0.0.1:8830/mcp.
import http from "node:http";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCOPES = ["wateros.read", "wateros.private"];
const CODE_TTL = 60e3, TOKEN_TTL = 3600;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
// http is allowed for a loopback redirect or metadata URL only (a native app, or this machine's scripted client)
const loopback = (u) => { try { const x = new URL(u); return x.protocol === "https:" || (x.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(x.hostname)); } catch { return false; } };

export function createDevIdp({ host = "127.0.0.1", users = ["operator@example.co.za"], resource = null, fetchImpl = fetch } = {}) {
  if (host !== "127.0.0.1") throw new Error("the dev identity provider binds 127.0.0.1 only (DEV ONLY)");
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = crypto.randomBytes(8).toString("hex");
  const jwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" };
  const clients = new Map(), codes = new Map(), refreshes = new Map();
  let issuer = null;
  const sign = (claims) => {
    const h = b64({ alg: "RS256", typ: "at+jwt", kid }), p = b64(claims);
    return `${h}.${p}.${crypto.sign("sha256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url")}`;
  };
  const metadata = () => ({
    issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, registration_endpoint: `${issuer}/register`, jwks_uri: `${issuer}/jwks`,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"], scopes_supported: SCOPES, client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true
  });
  // a registered client, or a Client ID Metadata Document fetched from the URL that is its client_id
  const clientOf = async (id) => {
    if (clients.has(id)) return clients.get(id);
    if (!loopback(id) || !/^https?:\/\/[^/]+\/./.test(id)) return null;
    try {
      const r = await fetchImpl(id, { redirect: "error" });
      const doc = r.ok ? await r.json() : null;
      return doc && doc.client_id === id && Array.isArray(doc.redirect_uris) ? doc : null;
    } catch { return null; }
  };
  const issue = ({ email, clientId, scope, aud }) => {
    const now = Math.floor(Date.now() / 1000), refresh = crypto.randomBytes(24).toString("base64url");
    refreshes.set(refresh, { email, clientId, scope, aud });
    return { access_token: sign({ iss: issuer, sub: `dev|${email}`, email, aud, scope, client_id: clientId, azp: clientId, iat: now, nbf: now, exp: now + TOKEN_TTL, jti: crypto.randomUUID() }), token_type: "Bearer", expires_in: TOKEN_TTL, refresh_token: refresh, scope };
  };
  const json = (res, status, o) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(o)); };
  const oauthError = (res, error, description) => json(res, 400, { error, error_description: description });
  const body = (req) => new Promise((resolve, reject) => { let d = ""; req.on("data", (c) => { d += c; if (d.length > 1e5) req.destroy(); }); req.on("end", () => resolve(d)); req.on("error", reject); });

  // the authorization request, checked before any login is shown or code issued
  const checkAuthorize = async (q) => {
    if (q.get("response_type") !== "code") return "response_type must be code";
    const client = await clientOf(q.get("client_id") || "");
    if (!client) return "unknown client_id";
    if (!client.redirect_uris.includes(q.get("redirect_uri"))) return "redirect_uri is not registered for this client";
    if (q.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(q.get("code_challenge") || "")) return "PKCE S256 is required";
    if ((q.get("scope") || "wateros.read").split(" ").some((s) => !SCOPES.includes(s))) return "unknown scope";
    return null;
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    try {
      if (req.method === "GET" && ["/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"].includes(url.pathname)) return json(res, 200, metadata());
      if (req.method === "GET" && url.pathname === "/jwks") return json(res, 200, { keys: [jwk] });
      if (req.method === "POST" && url.pathname === "/register") {
        // dynamic registration, kept for clients that have no metadata document yet
        let b; try { b = JSON.parse(await body(req)); } catch { return oauthError(res, "invalid_client_metadata", "body is not JSON"); }
        if (!["web", "native"].includes(b.application_type)) return oauthError(res, "invalid_client_metadata", "application_type must be web or native");
        if (!Array.isArray(b.redirect_uris) || !b.redirect_uris.length || !b.redirect_uris.every(loopback)) return oauthError(res, "invalid_redirect_uri", "redirect_uris must be https, or http on loopback");
        const c = { client_id: `dev-${crypto.randomUUID()}`, client_name: String(b.client_name || "client").slice(0, 80), redirect_uris: b.redirect_uris, application_type: b.application_type, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] };
        clients.set(c.client_id, c);
        return json(res, 201, c);
      }
      if (url.pathname === "/authorize" && (req.method === "GET" || req.method === "POST")) {
        const q = req.method === "POST" ? new URLSearchParams(await body(req)) : url.searchParams;
        const bad = await checkAuthorize(q);
        if (bad) { res.writeHead(400, { "content-type": "text/plain" }); return res.end(bad); } // never redirect to an unchecked URI
        const email = q.get("email");
        if (req.method === "GET" || !users.includes(email)) {
          const keep = [...q].filter(([k]) => k !== "email").map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          return res.end(`<!doctype html><meta charset="utf-8"><title>WaterOS dev sign-in (DEV ONLY)</title><body style="font:16px system-ui;max-width:30rem;margin:3rem auto">
<h1>DEV ONLY sign-in</h1><p>A local test identity provider. Pick who you are; there are no passwords.</p>
<form method="post" action="/authorize">${keep}${users.map((u) => `<p><button name="email" value="${esc(u)}">${esc(u)}</button></p>`).join("")}</form></body>`);
        }
        const code = crypto.randomBytes(24).toString("base64url");
        codes.set(code, { email, clientId: q.get("client_id"), redirectUri: q.get("redirect_uri"), challenge: q.get("code_challenge"), scope: q.get("scope") || "wateros.read", resource: q.get("resource"), at: Date.now() });
        const back = new URL(q.get("redirect_uri"));
        back.searchParams.set("code", code);
        if (q.get("state") != null) back.searchParams.set("state", q.get("state"));
        back.searchParams.set("iss", issuer); // RFC 9207: which server answered
        res.writeHead(302, { location: back.href });
        return res.end();
      }
      if (req.method === "POST" && url.pathname === "/token") {
        const b = new URLSearchParams(await body(req)), grant = b.get("grant_type");
        if (grant === "authorization_code") {
          const c = codes.get(b.get("code") || "");
          codes.delete(b.get("code") || ""); // one use, right or wrong
          if (!c || Date.now() - c.at > CODE_TTL || c.clientId !== b.get("client_id") || c.redirectUri !== b.get("redirect_uri")) return oauthError(res, "invalid_grant", "code unknown, used, expired or not this client's");
          if (crypto.createHash("sha256").update(b.get("code_verifier") || "").digest("base64url") !== c.challenge) return oauthError(res, "invalid_grant", "code_verifier does not match");
          const aud = b.get("resource") || c.resource || resource;
          if (!aud || (c.resource && aud !== c.resource)) return oauthError(res, "invalid_target", "resource must be the one asked for at authorize");
          return json(res, 200, issue({ email: c.email, clientId: c.clientId, scope: c.scope, aud }));
        }
        if (grant === "refresh_token") {
          const r = refreshes.get(b.get("refresh_token") || "");
          refreshes.delete(b.get("refresh_token") || ""); // rotated: each refresh token works once
          if (!r || r.clientId !== b.get("client_id") || (b.get("resource") && b.get("resource") !== r.aud)) return oauthError(res, "invalid_grant", "refresh token unknown, used or not this client's");
          return json(res, 200, issue(r));
        }
        return oauthError(res, "unsupported_grant_type", "authorization_code or refresh_token");
      }
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
    } catch (e) {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("error");
    }
  });
  return {
    get issuer() { return issuer; },
    sign, // tests mint tokens with chosen claims (expired, another audience) under the real key
    start: (port = 0) => new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => { issuer = `http://127.0.0.1:${server.address().port}`; resolve(issuer); });
    }),
    close: () => server.close()
  };
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const users = (process.env.DEV_IDP_USERS || "operator@example.co.za").split(",").map((x) => x.trim()).filter(Boolean);
  const idp = createDevIdp({ users, resource: process.env.WWOS_MCP_RESOURCE || "http://127.0.0.1:8830/mcp" });
  const issuer = await idp.start(Number(process.argv[2]) || 8840);
  console.log(`DEV ONLY identity provider at ${issuer} (users: ${users.join(", ")}). Run WaterOS with WWOS_MCP_ISSUER=${issuer}`);
}
