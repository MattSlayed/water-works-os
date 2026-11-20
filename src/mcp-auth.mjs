// /mcp as an OAuth 2.1 resource server (MCP authorization; RFC 9728 resource metadata, RFC 8707 audience, RFC 8414 /
// OIDC discovery). On only when WWOS_MCP_ISSUER is set. Bearer tokens are JWTs from that one issuer, checked here with
// node:crypto against its JWKS (the iap.mjs pattern). A token is never passed on to anything else.
import crypto from "node:crypto";
import { mayActAs } from "./iap.mjs";

export const SCOPES = ["wateros.read", "wateros.private"];
const LEEWAY = 60; // seconds of clock skew allowed on exp, nbf and iat
const KTY = { RS256: "RSA", ES256: "EC" };
const part = (s) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
class AuthError extends Error { constructor(status, msg, headers = {}) { super(msg); this.status = status; this.headers = headers; } }

// Only a hash of an outside identity is kept (an email lower-cased, or the provider's sub), so no email lands in the
// ontology, a decision or the audit chain
export const subjectHash = (s) => crypto.createHash("sha256").update(String(s).trim().toLowerCase()).digest("hex");
export const policyId = (clientId) => `MCP-POL-${crypto.createHash("sha256").update(String(clientId)).digest("hex").slice(0, 16)}`;
export const bindingFor = (ont, subject) => { const h = subjectHash(subject); return ont.list("McpBinding", (b) => b.subjectHash === h && b.state === "active")[0] || null; };

// The issuer's keys: its metadata (RFC 8414 first, then OIDC) names jwks_uri; keys are cached an hour. One fetch is in
// flight at a time, shared by every request waiting on it, and a new one starts at most once a minute (an unknown kid, or
// a failed discovery or JWKS read), for all requests together: made-up kids cannot hammer the issuer (review 1, M1).
// Each fetch gives up after timeoutMs, so a hung issuer cannot hold a request (review 2).
export function issuerKeys(issuer, fetchImpl = fetch, now = Date.now, timeoutMs = 5e3) {
  let jwksUri = null, keys = null, at = 0, tried = -Infinity, inflight = null;
  const get = async (u) => { const r = await fetchImpl(u, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
  const discover = async () => {
    const u = new URL(issuer), p = u.pathname.replace(/\/$/, "");
    for (const m of [`${u.origin}/.well-known/oauth-authorization-server${p}`, `${u.origin}/.well-known/openid-configuration${p}`, `${u.origin}${p}/.well-known/openid-configuration`]) {
      try { const doc = await get(m); if (doc.issuer === issuer && doc.jwks_uri) return doc.jwks_uri; } catch {}
    }
    throw new Error("issuer metadata not found");
  };
  const load = async () => {
    jwksUri ||= await discover();
    keys = (await get(jwksUri)).keys || [];
    at = now();
  };
  return async (refresh) => {
    const due = now() - tried >= 60e3 && (!keys || refresh || now() - at > 3600e3);
    if (due && !inflight) { tried = now(); inflight = load().finally(() => { inflight = null; }); }
    // only a caller that needs fresh keys waits; a cached kid is answered at once, whoever started the refresh (review 2).
    // A failed refresh keeps the keys we had.
    if (inflight && (refresh || !keys)) await inflight.catch(() => {});
    if (!keys) throw new Error("issuer keys unavailable");
    return keys;
  };
}

// The claims WaterOS uses, once the token is the issuer's, for this resource, and in date.
// emailClaim (WWOS_MCP_EMAIL_CLAIM): the one claim that carries the user's email, "email" by default.
export async function verifyAccessToken(token, { issuer, audience, keys, emailClaim = "email", now = Math.floor(Date.now() / 1000) }) {
  if (typeof token !== "string" || !token) throw new Error("no token");
  const [h, p, s, ...rest] = token.split(".");
  if (!h || !p || s === undefined || rest.length) throw new Error("malformed token");
  let header, claims;
  try { header = part(h); claims = part(p); } catch { throw new Error("malformed token"); }
  if (!KTY[header.alg]) throw new Error("algorithm must be RS256 or ES256");
  const find = async (refresh) => (await keys(refresh)).find((k) => k.kid && k.kid === header.kid && k.kty === KTY[header.alg] && (!k.alg || k.alg === header.alg) && (!k.use || k.use === "sig"));
  const jwk = (await find(false)) || (await find(true)); // a kid we have not seen means the issuer rotated its keys
  if (!jwk) throw new Error("unknown key");
  let ok = false;
  try { ok = crypto.verify("sha256", Buffer.from(`${h}.${p}`), { key: crypto.createPublicKey({ key: jwk, format: "jwk" }), ...(header.alg === "ES256" && { dsaEncoding: "ieee-p1363" }) }, Buffer.from(s, "base64url")); } catch {}
  if (!ok) throw new Error("bad signature");
  if (claims.iss !== issuer) throw new Error("wrong issuer");
  // RFC 8707: the token must be for this resource; a list (Auth0 adds its userinfo audience) must hold it
  if (!(claims.aud === audience || (Array.isArray(claims.aud) && claims.aud.includes(audience)))) throw new Error("wrong audience");
  if (!(typeof claims.exp === "number" && now <= claims.exp + LEEWAY)) throw new Error("expired");
  if (claims.nbf != null && !(now >= claims.nbf - LEEWAY)) throw new Error("not yet valid");
  if (claims.iat != null && !(claims.iat <= now + LEEWAY)) throw new Error("not yet valid");
  if (typeof claims.sub !== "string" || !claims.sub) throw new Error("no subject");
  // the email from the one configured claim, never another namespace's; an email_verified that is there and not exactly
  // true makes it unverified, so the subject falls back to sub (review 1, M2)
  const e = claims[emailClaim], verified = !("email_verified" in claims) || claims.email_verified === true;
  const email = verified && typeof e === "string" && /^[^@\s]+@[^@\s]+$/.test(e) ? e : null;
  const scopes = [...(typeof claims.scope === "string" ? claims.scope.split(" ") : []), ...(Array.isArray(claims.scp) ? claims.scp.filter((x) => typeof x === "string") : [])].filter(Boolean);
  return { sub: claims.sub, email, subject: email ? email.toLowerCase() : claims.sub, scopes, clientId: String(claims.client_id ?? claims.azp ?? "unknown").slice(0, 512) };
}

// issuer: WWOS_MCP_ISSUER. resource: WWOS_MCP_RESOURCE, the canonical https URL of /mcp (tokens must name it).
// rate: calls per minute per subject and client (WWOS_MCP_RATE, default 60). operators: when given (WWOS_OPERATORS), a
// binding counts only for a persona the token's email may act as, so dropping an operator also cuts their assistants off.
// emailClaim: WWOS_MCP_EMAIL_CLAIM, the claim holding the email (default "email").
export function createMcpAuth({ issuer, resource, keys = issuerKeys(issuer), rate = 60, operators = null, emailClaim = "email", now = Date.now }) {
  if (!issuer || !resource) throw new Error("WWOS_MCP_ISSUER and WWOS_MCP_RESOURCE are both needed");
  const r = new URL(resource); // throws on a resource that is not an absolute URL
  if (r.hash || r.search) throw new Error("WWOS_MCP_RESOURCE has no query or fragment");
  const prmUrl = `${r.origin}/.well-known/oauth-protected-resource${r.pathname.replace(/\/$/, "")}`;
  const metadata = { resource, authorization_servers: [issuer], scopes_supported: SCOPES, bearer_methods_supported: ["header"], resource_name: "WaterOS" };
  const challenge = (status, message, { error, scope = "wateros.read" } = {}) => new AuthError(status, message,
    { "www-authenticate": `Bearer resource_metadata="${prmUrl}", scope="${scope}"${error ? `, error="${error}"` : ""}` });
  // a token bucket per subject and client: `rate` calls, refilled evenly over a minute
  const buckets = new Map();
  const take = (key) => {
    const t = now(), b = buckets.get(key) || { left: rate, at: t };
    b.left = Math.min(rate, b.left + ((t - b.at) / 60e3) * rate);
    b.at = t;
    buckets.set(key, b);
    if (b.left >= 1) { b.left -= 1; return 0; }
    return Math.max(1, Math.ceil(((1 - b.left) / rate) * 60));
  };
  // shortcut: buckets are never swept; a long-running instance with many identities grows a small map per identity
  return {
    metadata, prmUrl,
    isMetadataPath: (p) => p === "/.well-known/oauth-protected-resource" || p === new URL(prmUrl).pathname,
    // Who the request is: the token's claims, or an AuthError (401 challenge, 429, 403 insufficient_scope). A token is read
    // from the Authorization header only, never the query string.
    async authenticate(req) {
      const m = /^Bearer +([A-Za-z0-9._~+/=-]+)$/i.exec(String(req.headers.authorization || "")); // the scheme name is case-blind (RFC 9110)
      if (!m) throw challenge(401, "sign in: this MCP server needs an OAuth bearer token");
      let t;
      try { t = await verifyAccessToken(m[1], { issuer, audience: resource, keys, emailClaim }); } catch (e) { throw challenge(401, `invalid token: ${e.message}`, { error: "invalid_token" }); }
      const wait = take(`${t.subject}\n${t.clientId}`);
      if (wait) throw new AuthError(429, "too many requests", { "retry-after": String(wait) });
      if (!t.scopes.includes("wateros.read")) throw challenge(403, "the token lacks wateros.read", { error: "insufficient_scope" });
      return t;
    },
    // A token's persona: its active binding, if the operators list (when there is one) lets its email act as that persona
    bound(ont, t) {
      const b = bindingFor(ont, t.subject);
      if (!b || (operators?.size && !(t.email && mayActAs(operators, t.email, b.personId)))) return null;
      return b;
    },
    stepUp: (scope) => challenge(403, "this needs a token with wateros.private", { error: "insufficient_scope", scope })
  };
}
