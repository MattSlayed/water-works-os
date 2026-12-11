// HTTP API, server-sent events and static web for Water Works OS.
// Usage: node apps/server/server.mjs [port]  (default 8830). Every response is pruned to the acting person (x-acting-user).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSystem } from "../../src/system.mjs";
import { PACK } from "../../src/register.mjs";
import { loadState, saveState } from "../../src/state.mjs";
import { dropPackEvidence, approverRole, RUN_SCOPE } from "../../src/agents.mjs";
import { SETTINGS, adaptFor } from "../../src/agent-release.mjs";
import { jobBrief, correctionsFor, pastJobs, noteScopeText, roleOf } from "../../src/brief.mjs";
import { runEvals } from "../../src/evals.mjs";
import { rank, CLEARANCES } from "@novatek/core/ontology.mjs";
import { controlMode, FUNCTIONS } from "@novatek/core/registry.mjs";
import { aboutIds, applyOp, freeSpot, neededLevel } from "../../src/boards.mjs";
import { assess, ASSESS_KINDS } from "../../src/assess.mjs";
import { llmEnabled, askClaude } from "@novatek/core/llm.mjs";
import { costOf } from "@novatek/core/spend.mjs";
import { forClaude } from "@novatek/core/kg/privacy.mjs";
import { createMediaStore } from "../../src/media.mjs";
import { perceiveMedia, captureFrom, expireCaptures, CAPTURE_NOTICE } from "../../src/capture.mjs";
import { dueStudioAgents, screen, planFromText, composeWithClaude, validateStatement, statementFromSentences, replay } from "../../src/studio.mjs";
import { competenceCounts, procedureOnAsset, currentProcedure, uncoveredSteps, taughtStale, isStale, performanceFor, projectStatus, graphFrom, upstreamOf, downstreamOf, processPaths, travelWindow } from "../../src/functions.mjs";
import { currentPlantModel, plantId } from "../../src/plant.mjs";
import { sheetSvg } from "../../src/drawings/sheet.mjs";
import { cadSvg } from "../../src/drawings/cad.mjs";
import { sheetOf } from "../../src/drawings/make.mjs";
import { siteBounds, toLocal, toLonLat, CAPACITY_MLD } from "@novatek/pack-water/layout.mjs";
import { regionPayload, sinceYouLeft, supplyRisks, focusOf, projectPanel } from "../../src/regionview.mjs";
import { sceneGrid } from "../../src/scenes.mjs";
import { liveStats } from "../../src/geolive.mjs";
import { handleMcp } from "@novatek/core/mcp-server.mjs";
import { createKgTools } from "../../src/kg/tools.mjs";
import { createSiteAgent, SITE_AGENT_DAILY, SITE_AGENT_CAP_REFUSAL } from "../../src/site-agent.mjs";
import { createBoardAgent, ASK_LIMIT, saToday } from "../../src/board-agent.mjs";
import { projectIndicators } from "../../src/project-indicators.mjs";
import { figureFor, figureSensors } from "../../src/figures.mjs";
import { nOf, changedAreas } from "../../src/project-snapshot.mjs";
import { lessonsAt, creditOf, beyondRefusal, leavesSite, exportNote, BEYOND_NOTICE, basisOf } from "../../src/lessons.mjs";
import { stepsFromTranscript, TEACH_NOTICE } from "../../src/teach.mjs";
import { wordDream } from "../../src/dream.mjs";
import { createMemoryBackend } from "@novatek/core/kg/backend-memory.mjs";
import { connectMcp } from "../../src/timebase/mcp.mjs";
import { pulseToken } from "../../src/timebase/pulse.mjs";
import { createAtlasBackend, createHybridBackend } from "@novatek/core/kg/backend-atlas.mjs";
import { restCall } from "../../src/timebase/rest.mjs";
import { profiles, profileOf, peopleFor, resolvePlant } from "../../src/people.mjs";
import { createAtlasSync, atlasWriteThrough } from "../../src/timebase/atlas-sync.mjs";
import { readHistory, WINDOWS, SOURCES } from "../../src/history.mjs";
import { applyTimeouts, matchShadow, specFor, statementSentences, shadowRecord, promotionGap, MODES } from "@novatek/core/harness.mjs";
import { verifyIapJwt, googleIapKeys, parseOperators, mayActAs } from "@novatek/core/iap.mjs";
import { createMcpAuth, policyId } from "@novatek/core/mcp-auth.mjs";
import { createPresence } from "@novatek/core/presence.mjs";
import { connectOdoo } from "../../src/connectors/odoo.mjs";
import { syncFromOdoo, odooWriteBack } from "../../src/odoo-sync.mjs";
import { servedPack, packControls, draftView, contextResources, getContextTool } from "../../src/context-pack.mjs";
import { ROUTES, SCHEDULES, MODULES, PROFILES } from "@novatek/core";
import { overview, PERIODS, soonestLimit } from "../../src/overview.mjs";
import { healthOf, worstReading, topAlert, nextDue, faultParts, alertOrder, lastResolved, runProfile } from "../../src/asset-health.mjs";
import { classSummary, statusByClass, dueSoon, DUE_WITHIN } from "../../src/asset-classes.mjs";
import { placeOf } from "../../src/asset-place.mjs";
import { ASSESS_NOTICE, assessmentOf, trendOf, phraseAssessment } from "../../src/asset-assessment.mjs";
import { opcuaConfig, parseNodeMap } from "@novatek/core/opcua/config.mjs";
import { createOpcuaGateway } from "@novatek/core/opcua/gateway.mjs";
import { createFakeSession } from "@novatek/core/opcua/fake-session.mjs";
import { connectNodeOpcua } from "@novatek/core/opcua/node-opcua-session.mjs";
import { attachOpcua } from "@novatek/core/opcua/attach.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(here, "..", "..", "web");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png", ".md": "text/markdown; charset=utf-8" };
const SYSTEM_USER = { id: "SYSTEM", kind: "person", clearance: "manager", role: "system" };

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
// A board action's refusal as a status code (Industrial Canvas phase 2).
const boardStatus = (reason) => / not found$/.test(reason) ? 404 : /no longer on the board|is closed|is already archived|is presenting/.test(reason) ? 409 : /only the |not presenting| needs \w+ clearance$/.test(reason) ? 403 : 400;
// GET ?level=<clearance> draws as the viewer capped at that level (a card on a lower board); it never raises.
const capLevel = (v, url) => { const l = url.searchParams.get("level"); return CLEARANCES.includes(l) && rank(l) < rank(v.clearance) ? { ...v, clearance: l } : v; };

// @agent in a comment, at the start or after whitespace (plan phase 4, ruling 6)
const AT_AGENT = /(^|\s)@agent\b/i, AT_AGENT_ALL = /(^|\s)@agent\b/gi;
export const disclosureFor = (rev) => `Generated from plant model rev ${rev} (drawing set RB-DS rev ${rev}). Template geometry, not survey or CAD. Synthetic works.`;
// Liang–Barsky: the parameter range [t0, t1] of segment a→b inside rect [x, y, w, h], or null.
function segInside(a, b, [rx, ry, w, h]) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, a[0] - rx], [dx, rx + w - a[0]], [-dy, a[1] - ry], [dy, ry + h - a[1]]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return t1 > t0 ? [t0, t1] : null;
}
// The visible parts of a polyline [[x, y, z]...] after cutting out every hidden rect; z is interpolated at the cut.
export function clipPath(path, rects) {
  const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  let parts = [path];
  for (const r of rects) parts = parts.flatMap((pts) => {
    const out = [];
    let cur = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], cut = segInside(a, b, r);
      if (!cut) { if (!cur.length) cur.push(a); cur.push(b); continue; }
      if (cut[0] > 0) { if (!cur.length) cur.push(a); cur.push(lerp(a, b, cut[0])); }
      if (cur.length >= 2) out.push(cur);
      cur = cut[1] < 1 ? [lerp(a, b, cut[1]), b] : [];
    }
    if (cur.length >= 2) out.push(cur);
    return out;
  });
  return parts.filter((p) => p.length >= 2);
}

const loadCrosswalk = () => JSON.parse(fs.readFileSync(new URL("crosswalk.json", PACK.dataDir), "utf8"));

// The KG tools for the MCP endpoint. Memory by default; WWOS_KG_BACKEND=atlas reads Timebase through its MCP, =hybrid keeps
// the graph in memory and reads readings from Historian, and any failure to connect logs one line (no token, no secret) and falls back to memory. With fallback: false (the eval run,
// which must not grade memory as atlas) the failure throws that same line instead.
// writeThrough (the running server): in atlas mode, Atlas is synced from this process's ontology at start (the store is
// reseeded every start) and again after each change to a mirrored object (src/timebase/atlas-sync.mjs).
export async function kgToolsFor(sys, env = process.env, { fallback = true, writeThrough = false } = {}) {
  const crosswalk = loadCrosswalk();
  let backend, sync = null;
  const mode = env.WWOS_KG_BACKEND;
  if (mode === "atlas" || mode === "hybrid") {
    try {
      const getToken = () => pulseToken({ pulseUrl: env.TIMEBASE_PULSE_URL ?? "https://localhost:4542", clientId: env.TIMEBASE_CLIENT_ID, secretFile: env.TIMEBASE_SECRET_FILE });
      const atlasUrl = env.TIMEBASE_ATLAS_URL ?? "https://localhost:4552", branch = env.TIMEBASE_ATLAS_BRANCH ?? "riverbend";
      const historian = await connectMcp(env.TIMEBASE_HISTORIAN_URL ?? "https://localhost:4512", getToken);
      backend = mode === "hybrid" ? createHybridBackend({ ont: sys.ont, tel: sys.tel, historian }) : createAtlasBackend({ atlas: await connectMcp(atlasUrl, getToken), historian, branch });
      sys.historian = historian; // the trend route reads through this same connection
      if (mode === "atlas" && writeThrough && env.WWOS_ATLAS_SYNC !== "0") {
        const call = async (method, p, body) => restCall(atlasUrl, method, p, body, { token: await getToken() });
        sync = atlasWriteThrough(sys.ont, createAtlasSync({ call, branch, log: console.log }));
        sync.now();
      }
    } catch (e) {
      const why = e?.code ?? String(e?.message).slice(0, 120);
      if (!fallback) throw new Error(`KG backend ${mode} unavailable: ${why}`);
      console.error(`KG backend ${mode} unavailable, using memory: ${why}`);
    }
  }
  const tools = createKgTools({ backend: backend ?? createMemoryBackend(sys), ont: sys.ont, tel: sys.tel, crosswalk, env, index: sys.index });
  tools.sync = sync; // the graph view reports whether Atlas is in step
  return tools;
}

// OPC UA (read-only): with WWOS_OPCUA_ENDPOINT set, the gateway polls the mapped nodes and the readings land in tel for the
// sensors the map names; the rest stay synthetic. Unset, nothing here runs. A bad configuration throws (fail closed); a PLC that
// cannot be reached does not: the first connect logs one line, the panel says "backing off" and the server carries on.
// WWOS_OPCUA_ENDPOINT=fake: (needs WWOS_OPCUA_LAB=1) stands in for a PLC, driven by the synthetic values, so the demo needs no plant.
const OPCUA_MAP = () => new URL("riverbend/opcua-map.csv", PACK.dataDir); // through the pack manifest, as the rest of the server reads pack data
export async function startOpcua(sys, env = process.env) {
  const fake = env.WWOS_OPCUA_ENDPOINT === "fake:";
  if (fake && env.WWOS_OPCUA_LAB !== "1") throw new Error("WWOS_OPCUA_ENDPOINT=fake: is a lab stand-in and needs WWOS_OPCUA_LAB=1");
  const cfg = opcuaConfig(fake ? { ...env, WWOS_OPCUA_ENDPOINT: "opc.tcp://fake:4840", WWOS_OPCUA_SECURITY_MODE: "None" } : env);
  if (!cfg) return null;
  const { rows, rejected } = parseNodeMap(fs.readFileSync(cfg.mapFile ?? OPCUA_MAP(), "utf8"), sys.ont);
  if (rejected.length) console.error(`OPC UA map: ${rejected.length} row(s) rejected (lines ${rejected.map((r) => r.line).join(", ")}), those sensors stay as they were`);
  const synthetic = sys.tel.latest; // taken before attachOpcua replaces it
  const connect = fake
    ? async () => createFakeSession({ clock: sys.tel.now, nodes: new Map(rows.map((r) => [r.nodeId, () => { const v = synthetic(r.sensorId)?.value; return { value: v == null ? null : (v - r.offset) / r.scale }; }])) })
    : () => connectNodeOpcua(cfg);
  // the lab runs on the plant clock, one poll per plant minute (the 2 s tick); a real PLC runs on wall time
  const gateway = createOpcuaGateway({ connect, rows, audit: sys.audit, endpoint: cfg.endpoint, lab: cfg.lab, unencrypted: cfg.securityMode === "None", pollMs: cfg.pollMs, staleAfter: cfg.staleAfter, ...(fake ? { now: sys.tel.now } : {}) });
  attachOpcua(sys.tel, gateway);
  sys.opcua = gateway;
  const first = gateway.poll().then(() => { if (gateway.status().state === "backing off") console.error("OPC UA: first connect failed, backing off"); });
  if (fake) await first;
  const timer = setInterval(() => gateway.poll().catch(() => {}), fake ? 2000 : cfg.pollMs).unref();
  return { gateway, stop: async () => { clearInterval(timer); await first.catch(() => {}); await gateway.stop(); } };
}

// Odoo (plan phase A2, ruling 2): with WWOS_ODOO_URL set, pull the CMMS/ERP into the ontology once at start and write back
// what WaterOS makes. Any failure logs one line (never the key) and the server runs as without it. Unset, nothing here runs.
// emulator: how the key is derived for a loopback URL; the image ships no emulators/ folder, so that import can fail.
export async function odooFor(sys, env = process.env, { log: log0 = console.log, emulator = () => import("../../emulators/odoo/server.mjs") } = {}) {
  const raw = env.WWOS_ODOO_URL;
  if (!raw) return null;
  // a URL's user and password are dropped before use (Odoo authenticates by key), so no message can echo them
  let u;
  try { u = new URL(raw); } catch { log0("Odoo sync off: WWOS_ODOO_URL is not a URL"); return null; }
  u.username = ""; u.password = "";
  const url = u.href.replace(/\/$/, ""), host = u.hostname, log = (l) => log0(String(l).split(raw).join(url));
  const login = env.WWOS_ODOO_LOGIN || "admin";
  let key = env.WWOS_ODOO_KEY;
  if (!key && !["localhost", "127.0.0.1", "[::1]"].includes(host)) { log("Odoo sync off: WWOS_ODOO_KEY is not set (a key is derived only for an emulator on a loopback URL)"); return null; }
  try {
    key ||= (await emulator()).apiKey(login); // the emulator's documented scheme (plan A1, ruling 4)
    const odoo = connectOdoo({ url, db: env.WWOS_ODOO_DB || "riverbend", login, key });
    const r = await syncFromOdoo(sys, odoo, { log });
    log(`Odoo sync from ${url}: ${r.changed} changed in ${r.ms} ms`);
    const writeBack = odooWriteBack(sys, odoo, { log });
    writeBack.catchUp(); // what a failed write-back left behind (ruling 19)
    // Odoo's Done or Cancelled arrives without a restart (Phase G1b): every WWOS_ODOO_POLL_S seconds, 60 by default, 0 off,
    // at least 5; through the write-back's queue, one poll at a time (a failure is its one log line)
    const raw = env.WWOS_ODOO_POLL_S ?? "60", n = Number(raw), bad = String(raw).trim() === "" || !Number.isFinite(n) || n < 0;
    if (bad) log(`WWOS_ODOO_POLL_S is not a number of seconds; polling every 60`);
    const every = bad ? 60 : n === 0 ? 0 : Math.max(5, n);
    const poll = every ? setInterval(() => writeBack.poll(), every * 1000).unref() : null;
    return { odoo, result: r, writeBack, poll, pollEvery: every };
  } catch (e) {
    log(`Odoo sync failed, running without it: ${String(e?.message).slice(0, 200)}`);
    return null;
  }
}

// iap ({ audience, keys, operators }, hosted behind Google IAP): the acting persona must be one the signed-in email may act as.
// now: the wall clock board presence expires on (a test passes its own).
// siteAgentClient: a Claude-shaped client for the Site Agent, for tests only (plan phase 4, ruling 20).
// media: where capture bytes are kept (src/media.mjs; WWOS_MEDIA_DIR, default ./media): the system's, which a test sets.
// mcpAuth (packages/core/mcp-auth.mjs, WWOS_MCP_ISSUER): /mcp takes OAuth bearer tokens only, bound to personas (Phase H1).
// mcpOnly: serve /mcp and its discovery documents and nothing else (the carve-out service outside IAP).
// mcpResources: the MCP resources provider {list(viewer), read(uri, viewer)}; H2's released context pack by default, in
// every mode (local, IAP, OAuth and the carve-out), with its get_context tool beside the KG tools on /mcp.
// mcpResource: the outside /mcp URL (WWOS_MCP_RESOURCE) when another service verifies its tokens (the main service behind
// IAP, with the carve-out outside it): the Agents panel then offers binding. With mcpAuth it is that resource.
export function createServer(sys, { kgTools = createKgTools({ backend: createMemoryBackend(sys), ont: sys.ont, tel: sys.tel, crosswalk: loadCrosswalk(), index: sys.index }), iap, now = Date.now, siteAgentClient = null, mcpAuth = null, mcpOnly = false, mcpResources = contextResources(sys.ont), mcpResource = null, media = sys.media || createMediaStore(), ask = askClaude } = {}) {
  const { ont, tel, actions, runtime, copilot, audit, channels } = sys;
  const mcpTools = [...kgTools, getContextTool(ont)];
  // The panel's "Outside assistants": whether MCP sign-in is set up, my own active binding (ids and dates only: the
  // ontology keeps no email) and, for a manager, the client policies. Nothing a viewer could not read by right.
  const mcpUrl = mcpAuth?.metadata.resource ?? mcpResource;
  const mcpStatus = (v) => (!mcpUrl ? { oauth: false } : {
    oauth: true, resource: mcpUrl, signedIn: !!v.signedIn,
    bindings: ont.list("McpBinding", (b) => b.personId === v.id && b.state === "active").map((b) => ({ id: b.id, personId: b.personId, role: ont.get(b.personId)?.role ?? null, at: b.at })),
    policies: rank(v.clearance) >= rank("manager") ? ont.list("McpClientPolicy").map((p) => ({ clientId: p.clientId, privateRecords: p.privateRecords === true, at: p.at })) : null
  });
  const siteAgent = createSiteAgent({ ont, tel, tools: kgTools, client: siteAgentClient, actions, runtime, spend: sys.spend });
  // shortcut: the Site Agent's daily cap lives in memory like the board cap, so a restart resets it (a cost guard, not a safety rule)
  const asks = new Map();
  const countAsk = (v) => {
    const d = saToday(), k = `${v.id}|${d}`, n = asks.get(k) || 0;
    if (n >= SITE_AGENT_DAILY) throw new HttpError(429, SITE_AGENT_CAP_REFUSAL);
    for (const x of asks.keys()) if (!x.endsWith(`|${d}`)) asks.delete(x);
    asks.set(k, n + 1);
  };
  // an assessment artifact reads the board's own trend source, as the assess route does
  const boardAgent = createBoardAgent({ ont, tel, actions, siteAgent, runtime, tools: kgTools, read: (id, w) => readHistory({ tel, ont, historian: sys.historian }, id, w) });
  const workforce = () => [ont.list("Execution"), ont.list("Procedure"), ont.list("Issue"), ont.list("KnowledgeNote")];
  const clients = new Map(); // response -> viewer
  const muster = { on: false, since: null, checkins: new Set() };
  const presence = createPresence({ now }); // who is on each board: ids only, pruned by the board on every read below
  // Each client hears only about objects it may see; a board event (presence, view) only about a board it may see.
  const broadcast = (e) => {
    for (const [c, v] of clients) {
      const ref = e.partId || (String(e.kind).startsWith("ontology.") || e.kind === "message" ? e.id : e.boardId || null);
      if (ref && !ont.view(v).get(ref)) continue;
      if ((e.kind === "ontology.link" || e.kind === "ontology.unlink") && e.to &&!ont.view(v).get(e.to)) continue; // the far end of a link may be hidden too
      c.write(`data: ${JSON.stringify(e)}\n\n`);
    }
  };
  ont.on((e) => broadcast({ ...e, kind: `ontology.${e.kind}` }));
  copilot.on((e) => broadcast(e));
  channels.on((e) => broadcast(e));

  // Behind IAP: the verified email, once it may act as `id`. A write must be JSON with its person in a header, which a
  // cross-site form riding IAP's sign-in cookie cannot send.
  const signedInAs = async (req, id) => {
    let email;
    try { email = (await verifyIapJwt(req.headers["x-goog-iap-jwt-assertion"], iap)).email; } catch (e) { throw new HttpError(401, `not signed in through IAP: ${e.message}`); }
    const write = req.method !== "GET";
    if (write && String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase() !== "application/json") throw new HttpError(400, "a write must be sent as application/json");
    if (!id) throw new HttpError(400, write ? "say which person you are acting as, in a header: a write cannot use ?as=" : "say which person you are acting as");
    if (!mayActAs(iap.operators, email, id)) throw new HttpError(403, `${email} may not act as ${id}`);
    return email;
  };
  const viewerOf = async (req, url) => {
    const id = req.headers["x-acting-user"] || (iap && req.method !== "GET" ? null : url && url.searchParams.get("as"));
    const signedIn = iap ? await signedInAs(req, id) : undefined;
    return asViewer(id, signedIn);
  };
  const asViewer = (id, signedIn) => {
    const p = id && ont.get(id);
    if (!p || p.type !== "Person") throw new HttpError(401, "unknown acting user");
    return { id: p.id, kind: "person", role: p.role, clearance: p.clearance, name: p.name, ...(signedIn && { signedIn }) };
  };
  // An outside assistant's token: its bound persona, viewed exactly as viewerOf would, with the outside-client profile
  // (Phase H1). Chats and jobs open only when the client's policy and the token's scope both allow them.
  const outsideViewer = async (req) => {
    const t = await mcpAuth.authenticate(req);
    const b = mcpAuth.bound(ont, t);
    if (!b || ont.get(b.personId)?.type !== "Person") throw new HttpError(403, `bind a persona in WaterOS first: sign in to WaterOS, act as the persona your assistants should use, and run bind_mcp_persona (this token's identity: ${t.email ? "its email" : t.sub.slice(0, 120)})`);
    const policy = !!ont.get(policyId(t.clientId))?.privateRecords, scoped = t.scopes.includes("wateros.private");
    return { ...asViewer(b.personId), outside: { clientId: t.clientId, private: policy && scoped, stepUp: policy && !scoped } };
  };
  // max: bytes for this call (an upload carries base64 media); kept as Buffers so a multibyte character split across
  // chunks still decodes
  const body = (req, max = 1e6) => new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on("data", (c) => { n += c.length; if (n > max) { reject(new HttpError(413, "body too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { const data = Buffer.concat(chunks).toString("utf8"); try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new HttpError(400, "malformed JSON")); } });
    req.on("error", reject);
  });
  const latest = (s) => ({ id: s.id, name: s.name, unit: s.unit, ...(tel.latest(s.id) || {}), ...(tel.sourceOf ? { source: tel.sourceOf(s.id) ?? "synthetic" } : {}), alarmHi: s.alarmHi ?? null, alarmLo: s.alarmLo ?? null });
  // what the viewer sees about one asset: sensors, active alerts and work orders, and the health they give
  const factsOf = (view, a) => {
    const sensors = tel.sensorsFor(a.id).filter((s) => view.get(s.id)).map(latest);
    const alerts = view.list("Alert", (x) => x.assetId === a.id && x.state === "active");
    const workOrders = view.list("WorkOrder", (w) => w.assetId === a.id);
    return { sensors, alerts, workOrders, health: healthOf({ asset: a, sensors, alerts, workOrders, today: tel.now().slice(0, 10) }) };
  };
  // shortcut: an in-memory cache, lost on restart; persist it if reopen costs matter
  const assessCache = new Map();
  const brief = (o) => o && { id: o.id, type: o.type, name: o.name || o.title || o.tag || o.id };
  const ctxFor = (v) => {
    const view = ont.view(v);
    const today = tel.now().slice(0, 10);
    return { now: tel.now(), today, get: view.get, list: view.list, fn: (name, ...args) => FUNCTIONS[name](...args) };
  };

  function consolePayload(v) {
    const view = ont.view(v);
    const train = view.list("ProcessUnit").sort((a, b) => a.order - b.order).map((pu) => ({
      id: pu.id, stage: pu.stage, name: pu.name, zoneId: pu.zoneId,
      values: tel.sensorsFor(pu.id).filter((s) => view.get(s.id)).map(latest),
      assets: view.list("Position", (p) => p.stage === pu.stage).map((p) => { const a = view.list("Asset", (x) => x.positionId === p.id)[0]; return a && { id: a.id, tag: a.positionTag, state: a.state }; }).filter(Boolean),
      alerts: view.list("Alert", (a) => a.state === "active" && (ont.get(a.assetId) || {}).positionId && view.get(ont.get(a.assetId).positionId) && view.get(ont.get(a.assetId).positionId).stage === pu.stage).length
    }));
    const people = {};
    for (const pr of view.list("Presence")) {
      const p = ont.get(pr.personId);
      const z = (people[pr.zoneId] ||= { count: 0, roles: {} });
      z.count++;
      z.roles[p.role] = (z.roles[p.role] || 0) + 1;
    }
    return {
      clock: tel.now(), opcua: sys.opcua ? sys.opcua.status(new Set(view.list("Sensor").map((s) => s.id))) : null, llm: llmEnabled(), siteAgent: llmEnabled() || !!siteAgentClient, muster: muster.on, // the Site Agent can use Claude while the agents run deterministic (D-5)
      agentDrafts: rank(v.clearance) >= rank("manager") ? view.list("AgentRelease", (r) => r.state === "draft").length : 0, // for the Work badge: a manager releases these (D-3)
      train,
      alerts: view.list("Alert", (a) => a.state === "active").sort((a, b) => (b.score || 0) - (a.score || 0)),
      proposals: view.list("Proposal", (p) => p.state === "open").map(mayResolve(v)),
      runs: runtime.runs().filter((r) => view.get(r.id)).slice(-15).reverse().map((r) => ({ id: r.id, agent: r.agent, trigger: r.trigger, contextId: r.contextId, status: r.status, plantTime: r.plantTime, outputs: r.outputs.length, refusals: r.refusals.length, reasoning: r.reasoning.slice(0, 2) })),
      people,
      chemicals: view.list("Chemical"),
      workOrders: view.list("WorkOrder", (w) => !["closed", "cancelled"].includes(w.state)),
      drafts: view.list("Draft").slice(-10).reverse(),
      // spec changes waiting for the site manager (job brief design §8), for managers only
      specChanges: rank(v.clearance) >= rank("manager") ? ont.list("Proposal", (p) => p.action === "update_spec" && p.state === "open").length : null
    };
  }

  const withInherited = (cors, projectId) => cors.map((c) => ({ ...c, inheritedFrom: c.fromId && c.fromId !== projectId && (ont.get(c.fromId) || {}).type === "Project" ? c.fromId : null }));

  function mapPayload(v) {
    const view = ont.view(v);
    const zones = view.list("Zone", (z) => !z.remote).map((z) => {
      const [x, y, w, h] = z.rect;
      const positions = view.list("Position", (p) => p.zoneId === z.id);
      const cols = Math.max(1, Math.ceil(Math.sqrt(positions.length * (w / h))));
      const assets = positions.map((p, i) => {
        const a = view.list("Asset", (x2) => x2.positionId === p.id)[0];
        const col = i % cols, row = Math.floor(i / cols), rows = Math.ceil(positions.length / cols);
        return { id: a ? a.id : p.id, positionId: p.id, tag: p.tag, name: p.name, state: a ? a.state : "empty", alert: a ? view.list("Alert", (al) => al.assetId === a.id && al.state === "active").length : 0, xy: [x + ((col + 0.5) * w) / cols, y + ((row + 0.5) * h) / rows] };
      });
      const presence = view.list("Presence", (p) => p.zoneId === z.id);
      return { id: z.id, name: z.name, hazard: z.hazard, clearance: z.clearance, rect: z.rect, assets, people: presence.length };
    });
    const people = muster.on ? view.list("Presence").map((pr) => {
      const p = ont.get(pr.personId);
      return { id: p.id, name: p.name, role: p.role, zoneId: pr.zoneId, checkedIn: muster.checkins.has(p.id) };
    }) : null;
    return { site: ont.get("SITE-RB"), bounds: siteBounds(), zones, muster: { on: muster.on, since: muster.since, people }, permits: view.list("Permit", (p) => p.state === "open") };
  }

  // ---------- Plant (design §5.5, §7): the current released model, pruned on the server ----------
  const hiddenZones = (v) => ont.list("Zone", (z) => rank(z.clearance) > rank(v.clearance));
  // a remote zone covers several yards, so it has rects (site metres) instead of one rect
  const hiddenRects = (v) => hiddenZones(v).flatMap((z) => z.rects || [z.rect]);
  const currentModel = () => { const m = currentPlantModel(ont); if (!m) throw new HttpError(404, "no released plant model"); return m; };
  const pidSheets = () => currentModel().sources.filter((s) => s.kind === "pid").sort((a, b) => a.number.localeCompare(b.number));
  // the CAD card's drawings: the released model's DXF sources, matched by extension as boards.mjs matches them
  const cadSources = () => currentModel().sources.filter((s) => /\.dxf$/i.test(s.file)).sort((a, b) => a.number.localeCompare(b.number));
  // a sheet tag is seen if its structure or machine position is; a typical (15HFA##) if any of its instances is
  const sheetSeen = (v) => {
    const m = currentModel(), view = ont.view(v);
    return (tag) => (tag.includes("##")
      ? ont.list("Structure", (o) => o.modelId === m.id && String(o.tag).startsWith(tag.split("##")[0])).some((o) => view.get(o.id))
      : !!(view.get(plantId(m.id, "structure", tag)) || view.get(`POS-${tag}`)));
  };
  const tagId = (v, tag) => {
    if (tag.includes("##")) return null;
    const view = ont.view(v), sid = plantId(currentModel().id, "structure", tag);
    return view.get(sid) ? sid : view.get(`POS-${tag}`) ? `POS-${tag}` : null;
  };
  const modelSummary = (m) => {
    const open = {};
    for (const c of m.cells) if (!c.reviewed) open[c.grade] = (open[c.grade] || 0) + 1;
    return { id: m.id, type: m.type, name: m.name, rev: m.rev, status: m.status, governs: m.governs, release: m.release, packageHash: m.packageHash, sources: m.sources, reviews: m.reviews, cells: m.cells.length, unreviewed: open, ingestedBy: m.ingestedBy || null, disclosure: disclosureFor(m.rev) };
  };
  function plantPayload(v) {
    const m = currentModel(), view = ont.view(v), rects = hiddenRects(v);
    const objs = ont.list(null, (o) => o.modelId === m.id), seen = (id) => !!(id && view.get(id));
    const of = (t) => objs.filter((o) => o.type === t && view.get(o.id));
    // Lines are cut at a hidden zone's edge rather than dropped whole; endpoints the viewer may not see are blanked.
    const lines = [];
    for (const l of objs.filter((o) => o.type === "Line")) {
      const parts = clipPath(l.path || [], rects);
      if (!parts.length) continue;
      const { path, zones, ...rest } = l, a = seen(l.fromId), b = seen(l.toId);
      lines.push({ ...rest, from: a ? l.from : null, fromId: a ? l.fromId : null, to: b ? l.to : null, toId: b ? l.toId : null, normalDirection: a && b ? l.normalDirection : null,
        injectionAt: l.injectionAt && seen(`${m.id}:STR-${l.injectionAt}`) ? l.injectionAt : null, zones: (zones || []).filter((z) => view.get(z)), parts });
    }
    const machines = of("MachinePlacement").map((p) => {
      const a = ont.list("Asset", (x) => x.positionId === p.positionId)[0];
      if (!a || !view.get(a.id)) return { ...p };
      const f = factsOf(view, a);
      return { ...p, assetId: a.id, state: a.state, assetClass: a.assetClass, alerts: f.alerts.length, topAlert: topAlert(f.alerts), worst: worstReading(f.sensors), health: f.health };
    });
    return { model: { id: m.id, rev: m.rev, status: m.status, release: m.release && { ...m.release, byRole: roleOf(ont, m.release.by) }, georef: m.georef, disclosure: disclosureFor(m.rev) }, structures: of("Structure"), machines, lines, valves: of("Valve"),
      samplePoints: of("SamplePoint").map((sp) => { const s = sp.sensorId && view.get(sp.sensorId); return { ...sp, reading: s ? latest(s) : null }; }), bounds: siteBounds() };
  }
  // One revision with its cells, less the cells of items in (or drawn through, or attached to) a hidden zone.
  function modelDetail(v, id) {
    const m = ont.get(id);
    if (!m || m.type !== "PlantModel") throw new HttpError(404, "not found");
    const hz = hiddenZones(v), ids = new Set(hz.map((z) => z.id)), rects = hiddenRects(v), hidden = new Set();
    for (const { tag, fields: f } of m.items) {
      const through = f.path && f.path.some((p, i) => i > 0 && rects.some((r) => segInside(f.path[i - 1], p, r)));
      if (ids.has(f.zoneId) || through || [f.from, f.to, f.at, f.structure, f.filter, f.injectionAt, f.instrument, f.measuredAt].some((t) => hidden.has(t))) hidden.add(tag);
    }
    return { ...modelSummary(m), mayRelease: ont.list("Competency", (c) => c.personId === v.id && c.competency === "c-model" && competenceCounts(c, tel.now().slice(0, 10))).length > 0, cells: m.cells.filter((c) => !hidden.has(c.key.split("|")[0])) };
  }
  // Graph functions run over the viewer's pruned released model.
  function plantGraph(v) {
    const m = currentModel(), view = ont.view(v);
    return graphFrom(ont.list(null, (o) => o.modelId === m.id && view.get(o.id)));
  }
  const nodeOf = (g, id) => { const n = g.alias.get(id) || id; if (!id || !g.nodes.has(n)) throw new HttpError(404, "not found"); return n; };

  // A PlantModel's cells describe every zone; the generic routes give its summary only (cells come from /api/plant/models/:id, pruned).
  const shown = (o) => (o && o.type === "PlantModel" ? modelSummary(o) : o);
  // who may play a capture's raw recording or photo, and read its file name: its contributor, or an engineer or above who
  // can see the note it belongs to (the verifier) and is cleared for the Media record itself; never an archived one
  const mayPlay = (v, md) => md?.type === "Media" && md.state === "live" && (md.contributorId === v.id || (rank(v.clearance) >= rank("engineer") && rank(v.clearance) >= rank(md.minClearance) && ((!!md.noteId && !!ont.view(v).get(md.noteId)) || (!!md.procedureId && !!ont.view(v).get(md.procedureId)))));
  // an open proposal says whether this viewer may answer it and, as a role, who approves it (fix wave 2, U1)
  // a resolved one says why (its feedback's reason) and who resolved it, as a role (fix wave 2, U3)
  const whyOf = (p) => { const f = p.state === "open" ? null : ont.links(p.id, { rel: "ON", dir: "in" }).map((l) => ont.get(l.from)).find((x) => x?.type === "Feedback" && (x.comment || x.reasonCode)); return f ? { reasonCode: f.reasonCode || null, reason: f.comment || null } : null; };
  const mayResolve = (v) => (p) => ({ ...p, canResolve: p.state === "open" && actions.canResolve(p, v), approverRole: approverRole(ont, p), why: whyOf(p), resolvedRole: roleOf(ont, p.resolvedBy) });
  function objectPayload(v, cited) {
    const view = ont.view(v);
    // a windowed cite (SEN-…@from..to) names its sensor and keeps its window (fix wave 2, U3; D-5); a chunk's # is its own
    // id, so it resolves first; a procedure-step cite (PRC-…#<step id>) opens its procedure at that step (D-5)
    const [ref, win] = cited.split("@"), hash = ref.indexOf("#"), byStep = !view.get(ref) && hash > 0;
    const id = byStep ? ref.slice(0, hash) : ref, found = shown(view.get(id));
    const step = byStep ? (found?.steps || []).find((s) => s.id === ref.slice(hash + 1)) : null;
    if (!found || (byStep && !step)) throw new HttpError(404, "not found");
    // a run the viewer cannot open is not linked: its id goes, so the page shows no link to a Not found (D-4)
    const o = Object.fromEntries(Object.entries(found).map(([k, x]) => [k, typeof x === "string" && /^RUN-/.test(x) && !view.get(x) ? null : x]));
    const [from, to] = (win || "").split("..");
    const window = found.type === "Sensor" && from && to ? { from, to, values: tel.series(id, from, to) } : null;
    const links = view.links(id).map((l) => ({ rel: l.rel, dir: l.from === id ? "out" : "in", props: l.props || null, other: brief(view.get(l.from === id ? l.to : l.from)) }));
    const sensors = tel.sensorsFor(id).filter((s) => view.get(s.id)).map(latest);
    const runs = runtime.runs().filter((r) => r.read.includes(id) && view.get(r.id)).slice(-10).map((r) => ({ id: r.id, agent: r.agent, plantTime: r.plantTime }));
    const related = {
      alerts: view.list("Alert", (a) => a.assetId === id || a.targetId === id),
      workOrders: view.list("WorkOrder", (w) => w.assetId === id),
      findings: view.list("Finding", (f) => f.state !== "withdrawn" && (f.assetId === id || f.partId === id)),
      decisions: view.list("Decision", (d) => d.assetId === id || (d.objects || []).includes(id)).map((d) => ({ ...d, canReverse: actions.canReverse(d, v) }))
    };
    return { object: o, links, sensors, runs, related, ...(step && { step }), ...(window && { window }) };
  }

  // ---------- Region (Region design §6, §9): pruned like the plant; lines are cut at hidden zones in site metres ----------
  const lastSeen = new Map(); // person -> ISO time of their last "Mark seen"; in memory like the rest of the state
  const asked = new Map(); // person + question -> their last Site Agent answer; in memory, as a stored Answer never keeps its question
  const seenOf = (v) => lastSeen.get(v.id) || new Date(Date.parse(tel.now()) - 86400000).toISOString();
  const clipLineFor = (v) => { const rects = hiddenRects(v); return (coords) => clipPath(coords.map(toLocal), rects).map((part) => part.map(toLonLat)); };
  let live = null; // GEO_LIVE=1: real statistics for a user-supplied area, fetched once at start
  if (process.env.GEO_LIVE === "1") {
    let aoi = null;
    try { aoi = JSON.parse(fs.readFileSync(new URL("geo/live-aoi.geojson", PACK.dataDir), "utf8")); } catch (e) { live = { ok: false, reason: `live data unavailable: ${e.message}` }; }
    if (aoi) liveStats({ aoi }).then((r) => { live = r; broadcast({ kind: "region.live", ok: r.ok }); });
  }
  const notFound = (x) => { if (!x) throw new HttpError(404, "not found"); return x; };
  const boardAct = (v, action, params) => {
    const r = actions.invoke({ action, params, actor: v });
    if (r.status !== "done") throw new HttpError(boardStatus(r.reason), r.reason);
    return r.decision.objects[0];
  };
  const boardSeen = (v, id) => { const b = ont.view(v).get(id); if (b?.type !== "Board") throw new HttpError(404, "not found"); return b; };
  // Who is here (phase-3 ruling 15): only people whose own view still sees the board, so a raise drops the rest at once.
  const room = (board) => {
    for (const id of presence.here(board.id)) { const p = ont.get(id); if (p?.type !== "Person" || !ont.view({ id, kind: "person", clearance: p.clearance }).get(board.id)) presence.leave(board.id, id); }
    return { people: presence.here(board.id).map((id) => ({ id, name: ont.get(id).name })), presenter: presence.presenter(board.id) };
  };
  const tellRoom = (boardId) => { const b = ont.get(boardId); if (b?.type === "Board") broadcast({ kind: "board.presence", boardId, ...room(b) }); };
  const sweepRooms = () => { for (const id of presence.sweep()) tellRoom(id); };

  // A module's route handler, found in ROUTES at request time, so a module that is gone answers 404 (spec §6.10).
  const viaModule = (module, method, p) => (v, m, url, req) => {
    const r = ROUTES.find((x) => x.module === module && x.method === method && x.path === p);
    if (!r) throw new HttpError(404, `the ${module} module is not loaded`);
    return r.handler({ sys, viewer: v, params: m.slice(1).map(decodeURIComponent), url, body: () => body(req) });
  };

  // each of an agent's actions as one control word, by the dial as set (the words never change what is set)
  const controlsOf = (s) => Object.fromEntries(s.tools.map((t) => [t, controlMode(t, s.autonomy[t], specFor(ont, s.name))]));

  // the initial assessment: deterministic from the viewer's own records and sent nowhere. Only the POST (the person's click, after the POPIA s72
  // notice) may ask Claude to reword it, and only with a key and spend left (R8); a GET never calls the model, whatever its query says
  const assessFor = async (v, m, reword) => {
    const view = ont.view(v), a = view.get(decodeURIComponent(m[1]));
    if (!a || a.type !== "Asset") throw new HttpError(404, "not found");
    const f = factsOf(view, a), at = tel.now(), today = at.slice(0, 10), findings = view.list("Finding", (x) => x.assetId === a.id);
    const worst = worstReading(f.sensors), sensor = worst && f.sensors.find((s) => s.id === worst.sensorId);
    const pts = sensor ? tel.series(sensor.id, new Date(Date.parse(at) - 24 * 36e5).toISOString(), at) : [];
    const trend = pts.length && Date.parse(at) - Date.parse(pts.at(-1).t) <= 36e5 ? trendOf(pts, sensor) : null; // readings that stopped over an hour ago say nothing about now
    const { sections, citations } = assessmentOf({ asset: a, sensors: f.sensors, health: f.health, alerts: f.alerts, findings, partsById: Object.fromEntries(view.list("Part", (p) => p.assetId === a.id).map((p) => [p.id, p])),
      next: nextDue(f.workOrders, today), trend, limit: soonestLimit({ view, tel, at }, a.id), workOrders: f.workOrders, today });
    let text = null;
    const canReword = llmEnabled() && sys.spend.allow();
    if (canReword && reword) {
      const key = `${v.id}|${a.id}|${JSON.stringify(sections)}`;
      text = assessCache.get(key) ?? null;
      if (!text) {
        text = await phraseAssessment({ sections }, { ask, context: forClaude(ont, view)({ notice: ASSESS_NOTICE, sections, citations }), onUsage: (u) => sys.spend.record({ kind: "claude", usd: costOf(u) }) });
        if (text) { if (assessCache.size > 200) assessCache.clear(); assessCache.set(key, text); }
      }
    }
    return { at, notice: ASSESS_NOTICE, sections, citations, text, model: !!text, canReword };
  };

  const routes = [
    ["GET", /^\/api\/region$/, (v, m, url) => regionPayload(sys, v, { clipLine: clipLineFor(v), trails: (url.searchParams.get("trails") || "").split(",").filter(Boolean), live })],
    ["GET", /^\/api\/region\/since$/, (v) => sinceYouLeft(sys, v, seenOf(v))],
    ["POST", /^\/api\/region\/since$/, (v) => { lastSeen.set(v.id, tel.now()); return { lastSeen: tel.now() }; }],
    ["GET", /^\/api\/region\/risks$/, (v) => supplyRisks(sys, v)],
    ["GET", /^\/api\/region\/focus\/(alert|workorder|project|detection)\/([^/]+)$/, (v, m) => notFound(focusOf(sys, v, m[1], decodeURIComponent(m[2])))],
    ["GET", /^\/api\/region\/scenes\/([^/]+)\/grid$/, (v, m, url) => {
      const view = ont.view(v), s = view.get(decodeURIComponent(m[1])), index = url.searchParams.get("index") || "ndti";
      const g = s && s.type === "Scene" ? sceneGrid(s, index, 60, view.list("Scene")) : null;
      if (!g) throw new HttpError(404, "no grid for that scene and index");
      return { sceneId: g.sceneId, index: g.index, cellM: g.cellM, cells: g.cells, bands: g.band, usable: g.usable, note: g.note };
    }],
    ["GET", /^\/api\/projects\/([^/]+)\/panel$/, (v, m) => notFound(projectPanel(sys, v, decodeURIComponent(m[1])))],
    ["GET", /^\/api\/me$/, (v) => ({ ...v, autoSubmit: !!ont.get(v.id).autoSubmit, supervisorId: ont.get(v.id).supervisorId || null })],
    ["GET", /^\/api\/people$/, () => ont.list("Person").map((p) => ({ id: p.id, name: p.name, role: p.role, clearance: p.clearance }))],
    // worker profiles (src/people.mjs): the whole profile for oneself and for supervisors up; who, trade and where for the rest
    ["GET", /^\/api\/people\/profiles$/, (v) => ({ at: tel.now(), people: profiles(ont, v, tel.now()) })],
    ["GET", /^\/api\/people\/([^/]+)$/, (v, m) => {
      const p = profileOf(ont, v, decodeURIComponent(m[1]), tel.now());
      if (!p) throw new HttpError(404, "not found");
      return p;
    }],
    // the people relevant to a plant node, a line, or both ends of an edge (?id=a&id=b, or ?q=<tag>), with the reasons
    ["GET", /^\/api\/plant\/people$/, (v, m, url) => {
      const ids = [...url.searchParams.getAll("id"), ...url.searchParams.getAll("q").map((q) => resolvePlant(ont, v, q))].filter(Boolean);
      const r = ids.length ? peopleFor(ont, v, ids, tel.now()) : null;
      if (!r) throw new HttpError(404, "no plant object by that name that you can see");
      const view = ont.view(v), label = (id) => { const o = view.get(id); return o.tag || o.lineNumber || o.name || o.id; };
      return { ...r, labels: Object.fromEntries(r.ids.map((id) => [id, label(id)])), ends: Object.fromEntries(r.ids.filter((id) => view.get(id).type === "Line").map((id) => [id, [view.get(id).fromId, view.get(id).toId]])) };
    }],
    ["GET", /^\/api\/console$/, (v) => consolePayload(v)],
    // the executive overview, the first screen after sign-in: built from the pruned console payload and the viewer's view
    ["GET", /^\/api\/overview$/, async (v, m, url) => {
      const period = url.searchParams.get("period") || "7d";
      if (!Object.hasOwn(PERIODS, period)) throw new HttpError(400, `period must be one of ${Object.keys(PERIODS).join(", ")}`);
      const profile = notFound(PROFILES["command-centre"]), c = consolePayload(v), view = ont.view(v), consequences = {};
      // an alert Triage has ranked carries its own consequence; every other visible asset gets the assessment over this viewer's view
      const ids = new Set([...c.proposals, ...c.alerts].filter((x) => !x.consequence && view.get(x.assetId)?.type === "Asset").map((x) => x.assetId));
      for (const id of ids) {
        const r = await assess("consequence", { view, tel }, id);
        if (r.verdict !== "not enough data") consequences[id] = { label: r.numbers.label, supply: r.numbers.supply, storageHours: r.numbers.storageHours, score: r.numbers.score };
      }
      const assets = view.list("Asset"), due = dueSoon(assets, view.list("WorkOrder"), tel.now().slice(0, 10), DUE_WITHIN);
      return { ...overview({ c, view, tel, profile, period, sensors: ont.list("Sensor"), consequences }), assets: { byClass: statusByClass(assets), due, dueWithinDays: DUE_WITHIN } };
    }],
    ["GET", /^\/api\/map$/, (v) => mapPayload(v)],
    ["GET", /^\/api\/plant$/, (v) => plantPayload(v)],
    // boards: thin wrappers over the board actions, which do every check and write (src/actions.mjs)
    ["POST", /^\/api\/boards$/, async (v, m, url, req) => { const b = await body(req); return ont.view(v).get(boardAct(v, "create_board", { originId: b.originId, title: b.title })); }],
    ["GET", /^\/api\/boards$/, (v, m, url) => {
      const about = url.searchParams.get("about"), view = ont.view(v);
      if (!about) throw new HttpError(400, "say which object: ?about=<id>");
      notFound(view.get(about));
      return view.list("Board", (b) => aboutIds(b).includes(about)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .map((b) => ({ id: b.id, title: b.title, minClearance: b.minClearance, status: b.status, updatedAt: b.updatedAt, createdBy: b.createdBy }));
    }],
    ["GET", /^\/api\/boards\/([^/]+)$/, (v, m) => { const b = ont.view(v).get(decodeURIComponent(m[1])); if (!b || b.type !== "Board") throw new HttpError(404, "not found"); return b; }],
    ["POST", /^\/api\/boards\/([^/]+)\/(ops|close|reopen|delete)$/, async (v, m, url, req) => {
      const boardId = decodeURIComponent(m[1]), { version, ...op } = await body(req);
      const action = { ops: "update_board", close: "close_board", reopen: "reopen_board", delete: "delete_board" }[m[2]];
      boardAct(v, action, m[2] === "ops" ? { boardId, version, op } : m[2] === "close" ? { boardId, conclusion: op.conclusion } : { boardId });
      if (m[2] === "delete") { presence.drop(boardId); return { deleted: boardId }; }
      if (op.op === "set_level") tellRoom(boardId); // those below the new level leave the room at once
      return ont.get(boardId);
    }],
    // comments (phase-3 rulings 3-12): the comment actions do every check and write
    ["GET", /^\/api\/boards\/([^/]+)\/comments$/, (v, m) => {
      const b = boardSeen(v, decodeURIComponent(m[1]));
      return ont.view(v).list("BoardComment", (c) => c.boardId === b.id).sort((x, y) => String(x.at).localeCompare(String(y.at)) || x.id.localeCompare(y.id))
        .map((c) => ({ ...c, authorName: ont.get(c.authorId)?.name ?? c.authorId }));
    }],
    ["POST", /^\/api\/boards\/([^/]+)\/comments$/, async (v, m, url, req) => {
      const b = await body(req), boardId = decodeURIComponent(m[1]);
      const c = ont.view(v).get(boardAct(v, "comment_on_board", { boardId, text: b.text, cardId: b.cardId, mentions: b.mentions, replyTo: b.replyTo }));
      if (!AT_AGENT.test(c.text)) return c;
      // @agent (ruling 6): the comment stands; then one turn in the board's newest chat, and a refusal only says why
      try {
        const r = await boardAgent.ask(v, boardId, c.text.replace(AT_AGENT_ALL, "$1").trim(), { commentId: c.id });
        return { ...c, answer: { chatId: r.chatId, made: r.made, tried: r.tried } };
      } catch (e) { return { ...c, askError: e.message }; }
    }],
    // the agent on a board (plan phase 4, rulings 5-8, 21, 30): src/board-agent.mjs does every check, the cap and the write
    ["GET", /^\/api\/boards\/([^/]+)\/ask$/, (v, m) => {
      const b = ont.view(v).get(decodeURIComponent(m[1]));
      if (b?.type !== "Board" || b.status === "deleted") throw new HttpError(404, "This board was deleted, or you can no longer see it.");
      return { left: boardAgent.left(v), limit: ASK_LIMIT, llm: llmEnabled() || !!siteAgentClient };
    }],
    ["POST", /^\/api\/boards\/([^/]+)\/ask$/, async (v, m, url, req) => {
      const b = await body(req), chatId = typeof b.chatId === "string" && /^c\d{1,6}$/.test(b.chatId) ? b.chatId : null;
      const r = await boardAgent.ask(v, decodeURIComponent(m[1]), b.question, { chatId });
      return { ...r.board, chatId: r.chatId, made: r.made, tried: r.tried, asksLeft: boardAgent.left(v) };
    }],
    ["POST", /^\/api\/boards\/([^/]+)\/conclusion-draft$/, async (v, m) => ({ ...(await boardAgent.draftConclusion(v, decodeURIComponent(m[1]))), asksLeft: boardAgent.left(v) })],
    ["POST", /^\/api\/boards\/([^/]+)\/comments\/([^/]+)\/(archive|delete)$/, (v, m) => {
      const commentId = decodeURIComponent(m[2]);
      boardAct(v, `${m[3]}_comment`, { boardId: decodeURIComponent(m[1]), commentId });
      return { [m[3] === "archive" ? "archived" : "deleted"]: commentId };
    }],
    // mention autocomplete: only people who may open the board (spec §6.4)
    ["GET", /^\/api\/boards\/([^/]+)\/people$/, (v, m, url) => {
      const b = boardSeen(v, decodeURIComponent(m[1])), q = (url.searchParams.get("q") || "").toLowerCase();
      return ont.list("Person", (p) => rank(p.clearance) >= rank(b.minClearance) && (p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)))
        .sort((x, y) => x.name.localeCompare(y.name)).slice(0, 8).map((p) => ({ id: p.id, name: p.name, role: p.role, clearance: p.clearance }));
    }],
    ["GET", /^\/api\/me\/notifications$/, (v) => {
      const view = ont.view(v);
      return view.list("Notification", (n) => [].concat(n.to || []).includes(v.id)).sort((x, y) => String(y.at).localeCompare(String(x.at)) || y.id.localeCompare(x.id)).slice(0, 50)
        .map((n) => ({ id: n.id, message: n.message, aboutId: n.aboutId ?? null, aboutType: (n.aboutId && view.get(n.aboutId)?.type) || null, commentId: n.commentId ?? null, cardId: n.cardId ?? null, at: n.at }));
    }],
    // presence and the boardroom (rulings 15 and 16): in memory, not actions, never saved or audited
    ["GET", /^\/api\/boards\/([^/]+)\/presence$/, (v, m) => { const b = boardSeen(v, decodeURIComponent(m[1])); sweepRooms(); return room(b); }],
    ["POST", /^\/api\/boards\/([^/]+)\/presence$/, async (v, m, url, req) => {
      const b = boardSeen(v, decodeURIComponent(m[1])), { leave } = await body(req);
      sweepRooms();
      if (leave ? presence.leave(b.id, v.id) : presence.beat(b.id, v.id)) tellRoom(b.id);
      return room(b);
    }],
    ["POST", /^\/api\/boards\/([^/]+)\/present$/, async (v, m, url, req) => {
      const b = boardSeen(v, decodeURIComponent(m[1])), { on } = await body(req);
      sweepRooms();
      presence.beat(b.id, v.id);
      const cur = room(b).presenter, r = presence.present(b.id, v.id, !!on);
      tellRoom(b.id);
      if (!r.ok) { const why = on ? `${ont.get(cur)?.name ?? cur} is presenting this board` : "you are not presenting this board"; throw new HttpError(boardStatus(why), why); }
      return { presenter: r.presenter };
    }],
    // the presenter's view: centre and zoom in board coordinates, and a selection only as the board's level sees it
    ["POST", /^\/api\/boards\/([^/]+)\/view$/, async (v, m, url, req) => {
      const b = boardSeen(v, decodeURIComponent(m[1])), { cx, cy, k, sel, card } = await body(req);
      sweepRooms();
      if (room(b).presenter !== v.id) throw new HttpError(403, "you are not presenting this board");
      if (![cx, cy, k].every((n) => typeof n === "number" && Number.isFinite(n))) throw new HttpError(400, "a view is finite cx, cy and k");
      if (sel != null && !Array.isArray(sel)) throw new HttpError(400, "sel is a list of ids");
      const atLevel = ont.view({ clearance: b.minClearance }); // no id: nobody's private objects either
      broadcast({ kind: "board.view", boardId: b.id, by: v.id, cx, cy, k: Math.min(2, Math.max(0.25, k)),
        sel: (sel || []).filter((id) => typeof id === "string" && atLevel.get(id)).slice(0, 20), card: b.cards.some((c) => c.id === card) ? card : null });
      return { ok: true };
    }],
    // an assessment run as the viewer capped at the board's level for every read, landed as a server-made card through
    // update_board, so it is audited, levelled and redacted like any other op (spec §6.10, plan 2b ruling 3)
    ["POST", /^\/api\/boards\/([^/]+)\/assess$/, async (v, m, url, req) => {
      const b = await body(req), board = ont.view(v).get(decodeURIComponent(m[1]));
      if (!board || board.type !== "Board") throw new HttpError(404, "This board was deleted, or you can no longer see it.");
      if (board.status !== "open") throw new HttpError(409, `${board.id} is closed; reopen it to edit`);
      if (!ASSESS_KINDS.includes(b.kind)) throw new HttpError(400, `kind is one of ${ASSESS_KINDS.join(", ")}`);
      if (b.window != null && !Object.hasOwn(WINDOWS, b.window)) throw new HttpError(400, "window is 4h, 24h or 7d");
      // reads as nobody at the board's level, so a record private to the asker is never used (ruling 2); the action and
      // an RCA run (its Draft is theirs) keep the person
      const actor = rank(v.clearance) > rank(board.minClearance) ? { ...v, clearance: board.minClearance } : v, view = ont.view({ id: null, clearance: board.minClearance });
      if (typeof b.subjectId !== "string" || !view.get(b.subjectId)) throw new HttpError(404, `no object ${b.subjectId}`);
      // the add tried on a copy before the run (fit and card cap), so an RCA that can't land leaves no Draft
      try { applyOp(ont, board, { op: "add_card", card: { kind: "assessment", ref: { ids: [b.subjectId] }, opts: { result: {} } } }, { actor, at: tel.now(), version: board.version, serverMade: true }); } catch (e) { throw new HttpError(boardStatus(e.message), e.message); }
      let result;
      try { result = await assess(b.kind, { view, tel, read: (id, w) => readHistory({ tel, ont, historian: sys.historian }, id, w), runtime, actor }, b.subjectId, b.window); } catch (e) { throw new HttpError(400, e.message); }
      // the run can be slow (a Historian read): the board may have been deleted or closed meanwhile
      const still = ont.view(v).get(board.id);
      if (still?.type !== "Board") throw new HttpError(404, "This board was deleted, or you can no longer see it.");
      if (still.status !== "open") throw new HttpError(409, `${board.id} is closed; reopen it to edit`);
      const card = { kind: "assessment", ref: { ids: [b.subjectId] }, opts: { result: { ...result, by: v.id, at: tel.now() } } };
      const r = actions.invoke({ action: "update_board", params: { boardId: board.id, version: still.version, op: { op: "add_card", card } }, actor, serverMade: true });
      if (r.status !== "done") throw new HttpError(boardStatus(r.reason), r.reason);
      return { ...ont.view(v).get(board.id), cardId: r.decision.params.id }; // the card it made, so the client moves that one
    }],
    // raise an issue or draft a work order from a card (plan phase 5): the action runs as the person, unchanged; its
    // record is carded by their own add_card only when the board's level sees it, else they alone are told
    ["POST", /^\/api\/boards\/([^/]+)\/act$/, async (v, m, url, req) => {
      const b = await body(req), board = ont.view(v).get(decodeURIComponent(m[1]));
      if (board?.type !== "Board") throw new HttpError(404, "This board was deleted, or you can no longer see it.");
      if (board.status !== "open") throw new HttpError(409, `${board.id} is closed; reopen it to edit`);
      if (!["raise_issue", "create_work_order", "request_permit"].includes(b.action)) throw new HttpError(400, "a board raises an issue, drafts a work order or requests a permit, nothing else");
      const title = typeof b.title === "string" ? b.title.trim() : "";
      if (!title || title.length > 200) throw new HttpError(400, "a title is 1 to 200 characters");
      if (b.action === "create_work_order" && b.priority != null && !["P1", "P2", "P3", "P4"].includes(b.priority)) throw new HttpError(400, "priority is P1, P2, P3 or P4");
      // the part and the work order it is linked to (Phase C ruling 8): on the subject asset, seen at the board's level
      const atLevel = ont.view({ clearance: rank(v.clearance) > rank(board.minClearance) ? board.minClearance : v.clearance }); // no id: nobody's private objects (review 1, M-1)
      const link = Object.fromEntries(["partId", "workOrderId"].filter((k) => b[k] != null && (k === "workOrderId" ? b.action !== "create_work_order" : b.action === "raise_issue")).map((k) => {
        const o = typeof b[k] === "string" ? atLevel.get(b[k]) : null;
        if (!o || !b.assetId || o.assetId !== b.assetId) throw new HttpError(400, `${k} ${String(b[k]).slice(0, 40)} is not on this asset`);
        return [k, o.id];
      }));
      const params = b.action === "request_permit" ? { assetId: b.assetId ?? null, note: title, ...link }
        : { title, assetId: b.assetId ?? null, ...(b.action === "create_work_order" && b.priority ? { priority: b.priority } : {}), ...(b.action === "raise_issue" ? link : {}) };
      const made = boardAct(v, b.action, params);
      const need = neededLevel(ont, made), from = board.cards.find((c) => c.id === b.from);
      let cardId = null, note = null;
      if (!need || rank(need) > rank(board.minClearance)) note = `${made} is made, but it needs ${need ?? "more"} clearance and this board is ${board.minClearance}, so it is not on the board.`;
      else {
        const at = freeSpot(board.cards, { x: from ? from.x + from.w + 40 : 40, y: from ? from.y : 40, w: 340, h: 220 });
        const r = actions.invoke({ action: "update_board", params: { boardId: board.id, version: board.version, op: { op: "add_card", card: { kind: "record", ref: { ids: [made] }, ...at } } }, actor: v });
        if (r.status === "done") cardId = r.decision.params.id; else note = `${made} is made, but it is not on the board: ${r.reason}`;
      }
      return { ...ont.view(v).get(board.id), made, cardId, note };
    }],
    // the released model's P&ID sheets, drawn and pruned to the viewer like the 3D view (src/drawings/sheet.mjs)
    ["GET", /^\/api\/plant\/sheets$/, () => pidSheets().map((s) => ({ number: s.number, rev: s.rev }))],
    ["GET", /^\/api\/plant\/sheets\/([^/]+)$/, (v, m) => {
      const s = pidSheets().find((x) => x.number === decodeURIComponent(m[1])); // matched against the model's own list, never a path
      if (!s) throw new HttpError(404, "no such sheet in the released model");
      const { drawn, ...sheet } = sheetSvg(fs.readFileSync(new URL(s.file, PACK.drawings), "utf8"), sheetSeen(v));
      // each drawn tag's 3D id, so the drawer never guesses ids; a tag with no visible object (a typical) has none
      return { ...sheet, tags: Object.fromEntries(drawn.map((t) => [t, tagId(v, t)]).filter(([, id]) => id)) };
    }],
    // the released model's DXF drawings (GA, hydraulic profile) for the CAD card, pruned to the viewer like the sheets:
    // hidden structures, machines and levels are left out, and lines are cut at hidden zones as the 3D view cuts them
    ["GET", /^\/api\/plant\/cad$/, () => cadSources().map((s) => ({ number: s.number, rev: s.rev }))],
    ["GET", /^\/api\/plant\/cad\/([^/]+)$/, (v, m) => {
      const s = cadSources().find((x) => x.number === decodeURIComponent(m[1])); // matched against the model's own list, never a path
      if (!s) throw new HttpError(404, "no such drawing in the released model");
      const rects = hiddenRects(v);
      const { drawn, ...cad } = cadSvg(fs.readFileSync(new URL(s.file, PACK.drawings), "utf8"), { visible: sheetSeen(v), clip: (pts) => clipPath(pts.map(([x, y]) => [x, y, 0]), rects) });
      return { ...cad, tags: Object.fromEntries(drawn.map((t) => [t, tagId(v, t)]).filter(([, id]) => id)) };
    }],
    ["GET", /^\/api\/plant\/models$/, () => ont.list("PlantModel").sort((a, b) => a.rev.localeCompare(b.rev)).map(modelSummary)],
    ["GET", /^\/api\/plant\/models\/([^/]+)$/, (v, m) => modelDetail(v, decodeURIComponent(m[1]))],
    ["POST", /^\/api\/plant\/ingest$/, async (v, m, url, req) => {
      if (rank(v.clearance) < rank("engineer")) throw new HttpError(403, "engineer clearance needed to ingest drawings");
      const b = await body(req);
      try { return modelSummary(sys.plant.ingest(Array.isArray(b.drawingIds) ? b.drawingIds : [], v)); } catch (e) { throw new HttpError(409, e.message); }
    }],
    // the graph view's starting graph: Atlas's own, pruned to the viewer, when the KG backend is Atlas; else the view
    // draws the released model from /api/plant
    ["GET", /^\/api\/plant\/kg$/, async (v) => {
      const g = kgTools.graph ? await kgTools.graph(v) : null;
      return g ? { source: "atlas", ...g, sync: kgTools.sync ? kgTools.sync.status() : null } : { source: "memory" };
    }],
    ["GET", /^\/api\/plant\/graph\/(upstream|downstream)\/([^/]+)$/, (v, m, url) => {
      const g = plantGraph(v), id = nodeOf(g, decodeURIComponent(m[2])), mode = url.searchParams.get("mode") === "backwash" ? "backwash" : "normal";
      // each item also says its tag and the P&ID sheet it is drawn on, so the drawer can mark it or list it by sheet
      // a machine also names its host structure (the drawer leaves a structure's own machines out of its walk) and is
      // listed on its host's sheet, since sheets are indexed by structure
      const model = currentModel(), hostOf = (pid) => pid.startsWith("POS-") ? ont.list("MachinePlacement", (p) => p.modelId === model.id && p.positionId === pid)[0]?.structureId ?? null : null;
      const items = (m[1] === "upstream" ? upstreamOf : downstreamOf)(id, g, { mode }).map((x) => {
        const o = ont.get(x.id), tag = o?.tag ?? o?.positionTag ?? null;
        const host = hostOf(x.id);
        const n = (tag && sheetOf(tag)) || (host && sheetOf(ont.get(host)?.tag));
        return { ...x, tag, host, sheet: n ? `RB-PID-${n}` : null };
      });
      // where the walk starts in the works: structures with no flow in and a main-stream flow out (not a recycle or a dose)
      const flowIn = (n) => (g.in.get(n) || []).some((e) => e.kind === "flow" && (mode === "backwash" || e.mode !== "intermittent"));
      const sources = items.filter((x) => !x.recycle && g.nodes.get(x.id)?.type === "Structure" && !flowIn(x.id) && (g.out.get(x.id) || []).some((e) => e.kind === "flow" && !e.recycle)).map((x) => x.id);
      // host: the start machine's own structure (null for a structure), so the drawer leaves out its siblings and building
      return { id, host: ont.view(v).get(hostOf(id) ?? "") ? hostOf(id) : null, mode, items, sources };
    }],
    ["GET", /^\/api\/plant\/graph\/paths$/, (v, m, url) => {
      const g = plantGraph(v), from = nodeOf(g, url.searchParams.get("from")), to = nodeOf(g, url.searchParams.get("to"));
      return { from, to, paths: processPaths(from, to, g) };
    }],
    ["GET", /^\/api\/plant\/graph\/window$/, (v, m, url) => {
      const g = plantGraph(v), from = nodeOf(g, url.searchParams.get("from")), to = nodeOf(g, url.searchParams.get("to"));
      const [path] = processPaths(from, to, g);
      if (!path) throw new HttpError(404, "no process path between them");
      const given = Number(url.searchParams.get("flow")), meas = (tel.latest("SEN-RAW-flow") || {}).value;
      const flowMlD = given || Math.round(meas * 10) / 10 || CAPACITY_MLD;
      return { path, flowMlD, measured: !given && !!meas, window: travelWindow(path, g, { flowMlD, lagMin: Number(url.searchParams.get("lag")) || 0 }) };
    }],
    ["GET", /^\/api\/objects$/, (v, m, url) => { const view = ont.view(v); const q = url.searchParams.get("q"); const type = url.searchParams.get("type"); return (q ? view.search(q, 50, type ? [type] : null) : view.list(type || null)).filter((o) => !type || o.type === type).slice(0, 500).map(shown); }],
    ["GET", /^\/api\/objects\/([^/]+)$/, (v, m) => objectPayload(v, decodeURIComponent(m[1]))],
    ["GET", /^\/api\/schema$/, (v) => { const view = ont.view(v); const types = {}; for (const o of view.list()) types[o.type] = (types[o.type] || 0) + 1; return { types }; }],
    // the Assets page: every class the viewer can see, from the facts of each visible asset (Task 4)
    ["GET", /^\/api\/assets\/classes$/, (v, m, url) => {
      const raw = url.searchParams.get("days") ?? "365", days = Number(raw);
      if (!["30", "90", "365"].includes(raw)) throw new HttpError(400, "days is 30, 90 or 365");
      const view = ont.view(v), assets = view.list("Asset"), facts = assets.map((a) => [a, factsOf(view, a)]), ids = new Set(assets.map((a) => a.id));
      return { at: tel.now(), days, classes: classSummary({ assets, alerts: view.list("Alert", (x) => ids.has(x.assetId)), workOrders: facts.flatMap(([, f]) => f.workOrders),
        health: Object.fromEntries(facts.map(([a, f]) => [a.id, f.health])), today: tel.now().slice(0, 10), days }) };
    }],
    ["GET", /^\/api\/assets\/([^/]+)\/model$/, (v, m) => {
      const view = ont.view(v);
      const a = view.get(decodeURIComponent(m[1]));
      if (!a || a.type !== "Asset") throw new HttpError(404, "not found");
      const f = factsOf(view, a), findings = view.list("Finding", (x) => x.assetId === a.id);
      const alerts = f.alerts.map((x) => ({ ...x, partId: view.get(x.targetId)?.type === "Part" ? x.targetId : null })).sort(alertOrder);
      const pm = currentPlantModel(ont), fig = figureFor(a.id), at = tel.now(), cur = tel.sensorsFor(a.id).find((s) => s.key === "current" && view.get(s.id));
      return { asset: a, parts: view.list("Part", (p) => p.assetId === a.id), sensors: f.sensors, procedure: (procedureOnAsset(view.list("Procedure"), a.id, a.template) || { steps: [] }).steps, procedureId: (procedureOnAsset(view.list("Procedure"), a.id, a.template) || {}).id || null, findings, figure: fig && { ...fig, sensors: figureSensors(a.id, view) },
        alerts, workOrders: [...f.workOrders].sort((x, y) => String(y.closed || y.planned || y.requested).localeCompare(String(x.closed || x.planned || x.requested))),
        nextDue: nextDue(f.workOrders, at.slice(0, 10)), health: f.health, faultParts: faultParts({ alerts, findings }).filter((x) => view.get(x.partId)),
        lastResolved: lastResolved(view.list("Alert", (x) => x.assetId === a.id), f.workOrders, at), runProfile: cur ? runProfile(tel.series(cur.id, new Date(Date.parse(at) - 1439 * 6e4).toISOString(), at), cur, { at }) : null,
        place: pm ? placeOf({ objects: ont.list(null, (o) => o.modelId === pm.id && view.get(o.id)), cells: pm.cells, rev: pm.rev, positionId: a.positionId,
          assetAt: (pid) => view.list("Asset", (x) => x.positionId === pid)[0]?.id ?? null, roleOf: (id) => view.get(id)?.role ?? null }) : null };
    }],
    ["GET", /^\/api\/assets\/([^/]+)\/assessment$/, (v, m) => assessFor(v, m, false)],
    ["POST", /^\/api\/assets\/([^/]+)\/assessment$/, async (v, m, url, req) => {
      if (String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase() !== "application/json") throw new HttpError(400, "send the reword as application/json");
      await body(req); return assessFor(v, m, true);
    }],
    // ?window=4h|24h|7d&source=auto|historian|wateros reads from the Historian or the store and says which (src/history.mjs)
    ["GET", /^\/api\/telemetry\/([^/]+)$/, async (v, m, url) => {
      const id = decodeURIComponent(m[1]), window = url.searchParams.get("window"), source = url.searchParams.get("source") || "auto";
      if (!ont.view(v).get(id)) throw new HttpError(404, "not found");
      if (!window) return { id, now: tel.now(), values: tel.history(id, Math.min(20160, Number(url.searchParams.get("n")) || 240)) };
      if (!Object.hasOwn(WINDOWS, window) || !SOURCES.includes(source)) throw new HttpError(400, "window is 4h, 24h or 7d; source is auto, historian or wateros");
      return { id, now: tel.now(), ...(await readHistory({ tel, ont, historian: sys.historian }, id, window, source)) };
    }],
    ["GET", /^\/api\/context-pack$/, (v, m, url) => (url.searchParams.get("draft") ? draftView(ont, v, { persona: url.searchParams.get("persona") }) : { ...servedPack(ont, v, { persona: url.searchParams.get("persona") }), ...packControls(ont, v, tel.now()), mcp: mcpStatus(v) })],
    ["GET", /^\/api\/agents$/, (v) => { const view = ont.view(v); return runtime.specs().map((s) => {
      const props = ont.list("Proposal", (p) => p.actorId === s.name && !p.seeded); // seeded history is evidence, not a track record
      const decided = props.filter((p) => p.state !== "open");
      // runs counted as /api/runs lists them, through the viewer's view (fix wave 2, U2)
      return { ...s, control: controlsOf(s), adjustable: Object.hasOwn(SETTINGS, s.name), scope: RUN_SCOPE[s.name] ?? null, runs: runtime.runs().filter((r) => r.agent === s.name && view.get(r.id) && !r.preview).length, proposals: props.length, acceptance: decided.length ? Math.round((decided.filter((p) => p.state === "approved").length / decided.length) * 100) : null };
    }); }],
    // what the floor is telling an agent's adapters: engineer and above, roles only (adaptive fleet)
    ["GET", /^\/api\/agents\/([^/]+)\/adapt$/, (v, m) => {
      const agent = decodeURIComponent(m[1]);
      if (!Object.hasOwn(SETTINGS, agent)) throw new HttpError(404, "that agent has no adjustable settings");
      if (rank(v.clearance) < rank("engineer")) throw new HttpError(403, "adapt needs engineer clearance");
      return adaptFor(ont, agent, v, tel.now());
    }],
    // the decision statement read back, with the shadow record against the promotion criteria (agents design §4)
    ["GET", /^\/api\/agents\/([^/]+)\/spec$/, (v, m) => {
      const spec = specFor(ont, decodeURIComponent(m[1]));
      if (!spec || !ont.view(v).get(spec.id)) throw new HttpError(404, "unknown agent");
      const i = MODES.indexOf(spec.mode);
      return { spec, sentences: statementSentences(spec, ont), shadow: shadowRecord(ont, spec.name), promotion: { criteria: spec.promotion, gap: promotionGap(ont, spec), next: MODES[i + 1] || null, previous: MODES[i - 1] || null } };
    }],
    // root cause for the viewer: the agent runs as the person asking, so the report holds only what they may see
    // The Agent Studio (agents design §6): plan from words, read back, replay; creating goes through the action route.
    ["POST", /^\/api\/studio\/plan$/, async (v, m, url, req) => {
      const b = await body(req), builder = ont.get(v.id), text = String(b.text || "").slice(0, 2000);
      const sc = screen(text, b.answers || {}), claude = llmEnabled() ? "on" : "off";
      const keyword = planFromText(text, { builder, ont });
      const spec = (claude === "on" && sc.verdict !== "person" && (await composeWithClaude(text, { builder, ont }))) || keyword.spec || null;
      const plan = spec ? { template: spec.template, spec } : { template: null, reason: keyword.reason };
      return { screen: sc, plan, sentences: spec ? statementSentences(spec, ont) : [], problems: spec ? validateStatement(spec, { ont }).problems : [], claude };
    }],
    ["POST", /^\/api\/studio\/sentences$/, async (v, m, url, req) => {
      const b = await body(req);
      if (!b.spec || b.spec.builderId !== v.id) throw new HttpError(403, "only the builder edits their statement");
      const r = statementFromSentences(Array.isArray(b.sentences) ? b.sentences : [], b.spec, ont);
      return { spec: r.spec, sentences: statementSentences(r.spec, ont), problems: r.problems };
    }],
    ["POST", /^\/api\/studio\/replay$/, async (v, m, url, req) => {
      const b = await body(req);
      if (!b.spec || b.spec.builderId !== v.id) throw new HttpError(403, "a replay runs as its builder, so only the builder starts it");
      const check = validateStatement(b.spec, { ont });
      if (!check.ok) throw new HttpError(400, check.problems.join("; "));
      try { return replay(sys, b.spec); } catch (e) { throw new HttpError(403, e.message); }
    }],
    // IT's catalogue: IT administrators edit it (through the action route); the works manager reads it
    // the Specs module's routes at their old paths, so the console is unchanged
    ["GET", /^\/api\/assets\/([^/]+)\/specs$/, viaModule("specs", "GET", "/assets/:id")],
    ["POST", /^\/api\/assets\/([^/]+)\/recheck-specs$/, viaModule("specs", "POST", "/assets/:id/recheck")],
    // the chips and the procedure card (Phase B rulings 8–9): the asset_context tool itself, so it is read at the caller's
    // view (or ?level) and scrubbed as the agents get it: no person's name or id, not even a brief line's spec confirmer
    ["GET", /^\/api\/assets\/([^/]+)\/context$/, async (v, m) => {
      const c = await kgTools.find((t) => t.name === "asset_context").run({ asset: decodeURIComponent(m[1]) }, v);
      if (!c.found) throw new HttpError(404, "not found");
      return c;
    }],
    // the console's start of shift: the rollup tool itself at the caller's view, but not through /mcp, whose every call is an
    // audited outside-client row; the console re-renders on each SSE event
    ["GET", /^\/api\/rollup$/, (v, m, url) => kgTools.find((t) => t.name === "rollup").run({ level: url.searchParams.get("level"), id: url.searchParams.get("id") }, v)],
    ["GET", /^\/api\/workorders\/([^/]+)\/brief$/, (v, m) => {
      const view = ont.view(v), id = decodeURIComponent(m[1]), b = jobBrief(view, id, { now: tel.now(), jobs: pastJobs(ont, view, view.get(id)?.assetId) });
      if (!b) throw new HttpError(404, "not found");
      return { lines: b.lines, full: b.full };
    }],
    ["GET", /^\/api\/catalogue$/, (v) => {
      const me = ont.get(v.id);
      if (!me.itAdmin && me.role !== "works_manager") throw new HttpError(403, "the catalogue is for IT administrators and the works manager");
      return { connectors: ont.list("Connector"), canEdit: !!me.itAdmin, roles: [...new Set(ont.list("Person").map((p) => p.role))].sort() };
    }],
    ["GET", /^\/api\/suggestions$/, (v) => ont.view(v).list("Suggestion", (x) => x.personId === v.id && x.state === "open")],
    // a document beside its graded cells: the text layer is the page the reviewer sees
    ["GET", /^\/api\/intakes$/, (v) => ont.view(v).list("DocumentIntake", (d) => d.state !== "withdrawn").map((d) => ({ id: d.id, name: d.name, verdict: d.verdict, state: d.state, receivedAt: d.receivedAt, source: d.source, supplier: d.fields.supplier, total: d.fields.total, issues: d.match.issues.map((i) => i.kind) }))],
    ["GET", /^\/api\/intakes\/([^/]+)$/, (v, m) => {
      const d = ont.view(v).get(decodeURIComponent(m[1]));
      if (!d || d.type !== "DocumentIntake") throw new HttpError(404, "not found");
      const att = sys.connectors.attachment(d.attachmentId) || {};
      return { ...d, preview: { name: att.name || d.name, contentType: att.contentType || null, quality: att.quality || null, textLayer: att.textLayer || null } };
    }],
    // the Root Cause module's routes at their old paths, so the console is unchanged
    ["POST", /^\/api\/rca$/, viaModule("root-cause", "POST", "/run")],
    ["GET", /^\/api\/rca\/([^/]+)$/, viaModule("root-cause", "GET", "/reports/:id")],
    ["POST", /^\/api\/agents\/([^/]+)\/run$/, async (v, m, url, req) => {
      const name = decodeURIComponent(m[1]);
      if (!runtime.spec(name)) throw new HttpError(404, "unknown agent");
      const b = await body(req);
      const r = runtime.run(name, { actingUser: v, mission: b.mission, scope: b.scope, chain: b.chain !== false, trigger: { kind: "console", by: v.id } });
      // a studio agent runs as its builder: the log is the builder's (and approver's) to read
      return ont.view(v).get(r.id) ? r : { id: r.id, agent: r.agent, status: r.status, actingUserId: r.actingUserId, triggeredBy: r.triggeredBy, outputs: r.outputs.length, refusals: r.refusals.length, note: "Ran as its builder; the run log is theirs." };
    }],
    ["PUT", /^\/api\/agents\/([^/]+)\/autonomy$/, async (v, m, url, req) => {
      const name = decodeURIComponent(m[1]);
      if (!runtime.spec(name)) throw new HttpError(404, "unknown agent");
      if (rank(v.clearance) < rank("engineer")) throw new HttpError(403, "engineer clearance needed to change the autonomy dial");
      const b = await body(req);
      try { const s = runtime.setAutonomy(name, b.action, b.level); audit.append({ actor: v.id, actorKind: "person", signedIn: v.signedIn ?? null, action: "set_autonomy", ref: name, detail: `${b.action}=${b.level}` }); return { ...s, control: controlsOf(s) }; } catch (e) { throw new HttpError(400, e.message); }
    }],
    ["GET", /^\/api\/runs$/, (v) => { const view = ont.view(v); return runtime.runs().filter((r) => view.get(r.id)).slice(-100).reverse(); }],
    ["GET", /^\/api\/runs\/([^/]+)$/, (v, m) => { const id = decodeURIComponent(m[1]); if (!ont.view(v).get(id) || !runtime.getRun(id)) throw new HttpError(404, "not found"); return runtime.getRun(id); }],
    ["GET", /^\/api\/proposals$/, (v, m, url) => ont.view(v).list("Proposal", (p) => !url.searchParams.get("state") || p.state === url.searchParams.get("state")).map(mayResolve(v))],
    ["POST", /^\/api\/proposals\/([^/]+)\/resolve$/, async (v, m, url, req) => {
      const id = decodeURIComponent(m[1]);
      if (!ont.view(v).get(id)) throw new HttpError(404, "not found");
      const b = await body(req);
      const r = actions.resolve(id, { verdict: b.verdict, params: b.params, reason: b.reason, reasonCode: b.reasonCode, by: v });
      if (r.status === "refused") throw new HttpError(/already/.test(r.reason) ? 409 : actions.whyNotResolve(ont.get(id), v) ? 403 : 400, r.reason);
      if (r.status === "done") runtime.debriefClosed(r.decision.objects, v); // an approved close too (Phase E ruling 8)
      return r;
    }],
    ["POST", /^\/api\/actions\/([^/]+)$/, async (v, m, url, req) => {
      const b = await body(req);
      const action = decodeURIComponent(m[1]);
      const r = actions.invoke({ action, params: b.params || {}, actor: v });
      if (r.status === "refused") throw new HttpError(/ needs \w+ clearance$/.test(r.reason) ? 403 : 400, r.reason);
      if (action === "update_board" && r.status === "done" && b.params?.op?.op === "set_level") tellRoom(b.params.boardId); // as /ops does
      if (action === "update_issue" && b.params.patch && b.params.patch.state === "done") runtime.run("Scribe", { actingUser: v, scope: { issueId: b.params.issueId }, trigger: { kind: "event", on: "issue done" } });
      if (r.status === "done") runtime.debriefClosed(r.decision.objects, v); // a close runs Debrief (Phase E ruling 8)
      return r;
    }],
    ["POST", /^\/api\/decisions\/([^/]+)\/reverse$/, (v, m) => { const r = actions.reverse(decodeURIComponent(m[1]), v); if (r.status === "refused") throw new HttpError(409, r.reason); return r; }],
    // a capture's media: bytes to the store by hash, a Media record to the KG; the answer carries no bytes and no URL
    // (floor story design §3). 34e6 fits 25 MB of media as base64 in its JSON.
    ["POST", /^\/api\/media$/, async (v, m, url, req) => {
      const b = await body(req, 34e6);
      let put;
      try { put = media.put(b); } catch (e) { throw new HttpError(e.status || 400, e.message); }
      const n = Math.max(0, ...ont.list("Media").map((x) => Number(x.id.slice(4)) || 0)) + 1, id = `MED-${String(n).padStart(5, "0")}`;
      // the contributor's own until a note takes it in: a file name or a voice is personal data
      ont.upsert({ id, type: "Media", sha: put.sha, contentType: b.contentType, size: put.size, name: String(b.name || "capture").slice(0, 200), contributorId: v.id, at: tel.now(), minClearance: v.clearance, audience: [v.id], state: "live" });
      audit.append({ actor: v.id, action: "upload_media", ref: id });
      return ont.view(v).get(id);
    }],
    // Teach It Once: read the viewer's own voice note into steps they edit before they teach them. Perception crosses the
    // border only here, after the s72 notice the form shows, and under the spend cap; with no reader, no steps (they type them).
    ["POST", /^\/api\/assets\/([^/]+)\/teach\/read$/, async (v, m, url, req) => {
      const b = await body(req), id = decodeURIComponent(m[1]);
      if (typeof b?.mediaId !== "string") throw new HttpError(400, "mediaId is one media id");
      const md = ont.get(b.mediaId);
      if (ont.view(v).get(id)?.type !== "Asset" || md?.type !== "Media" || md.contributorId !== v.id || md.state !== "live" || !md.contentType?.startsWith("audio/") || md.noteId || md.procedureId) throw new HttpError(404, `media ${b.mediaId} not found`);
      const seen = await perceiveMedia({ media, spend: sys.spend, perceive: sys.perceive }, md);
      audit.append({ actor: v.id, action: "perceive_media", ref: md.id });
      const transcript = typeof seen?.transcript === "string" && seen.transcript.trim() ? seen.transcript.trim() : null;
      return { mediaId: md.id, transcript, steps: stepsFromTranscript(transcript), uncertain: Array.isArray(seen?.uncertain) ? seen.uncertain.map(String) : [], notice: TEACH_NOTICE };
    }],
    ["POST", /^\/api\/plant\/ask$/, async (v, m, url, req) => {
      // an ask may carry the asker's own uploads (floor story design §3): each is perceived once and becomes a candidate
      // note, and with them the words are optional
      const b = await body(req), q = b.question ?? "", ids = b.mediaIds ?? [];
      if (!Array.isArray(ids) || ids.length > 10 || ids.some((x) => typeof x !== "string")) throw new HttpError(400, "mediaIds is a list of up to 10 media ids");
      if (typeof q !== "string" || q.length > 500 || (!q.trim() && !ids.length)) throw new HttpError(400, "question must be 1-500 characters");
      if (b.consentBeyond !== undefined && typeof b.consentBeyond !== "boolean") throw new HttpError(400, "consentBeyond is true or false");
      const mds = [...new Set(ids)].map((id) => {
        const md = ont.get(id);
        if (md?.type !== "Media" || md.contributorId !== v.id || md.state !== "live") throw new HttpError(404, `media ${id} not found`);
        if (md.noteId) throw new HttpError(409, `${md.id} is already shared as ${md.noteId}`);
        return md;
      });
      countAsk(v);
      // each ask is a Site Agent run, read by the asker (managers see every audience); like an Answer it never keeps the question
      const run = runtime.open("Site Agent", { actingUser: v, trigger: { kind: "ask" }, audience: [v.id] });
      if (run.status === "skipped") { runtime.close(run, { status: "skipped" }); throw new HttpError(503, `${run.reasoning[0]} A manager can turn it back on.`); }
      let r;
      const captured = [];
      try {
        for (const md of mds) {
          const perception = await perceiveMedia({ media, spend: sys.spend, perceive: sys.perceive }, md);
          const consent = b.consentBeyond === true ? "beyond" : "site"; // the contributor's own choice; nothing an agent does supplies it
          captured.push({ noteId: captureFrom(sys, { media: md, perception, contributor: v, text: q.trim() || null, runId: run.id, consent }), mediaId: md.id, consent });
        }
        // with no words, the transcripts are the question (the asker's own), else a plain one
        const question = q.trim() || captured.map((c) => ont.get(c.noteId)?.transcript).filter(Boolean).join(" ").slice(0, 500) || "I shared a field capture. What should I check first?";
        r = await siteAgent.ask({ question, viewer: v, runId: run.id });
      } catch (e) { runtime.close(run, { status: "failed" }); throw e.status ? new HttpError(e.status, e.message) : e; }
      runtime.close(run, { outputs: [{ kind: "answer", ref: r.answerId, cites: r.citations.map((c) => c.id) }, ...captured.map((c) => ({ kind: "capture", ref: c.noteId }))], answerId: r.answerId });
      const out = { ...r, runId: run.id, ...(captured.length ? { captured, notice: CAPTURE_NOTICE } : {}) };
      if (q.trim()) { asked.delete(`${v.id}
${q.trim()}`); asked.set(`${v.id}
${q.trim()}`, out); }
      if (asked.size > 500) asked.delete(asked.keys().next().value); // shortcut: the 500 newest asks are kept in memory, lost on restart; keep them per person if that bites
      return out;
    }],
    // #/ask/<question> opened in a new tab: the asker's own last answer to it, while they can still open the stored Answer (D-5)
    ["GET", /^\/api\/plant\/ask$/, (v, m, url) => { const r = asked.get(`${v.id}\n${(url.searchParams.get("q") || "").trim()}`); if (!r || !ont.view(v).get(r.answerId)) throw new HttpError(404, "not asked"); return r; }],
    ["POST", /^\/api\/copilot\/open$/, async (v, m, url, req) => {
      const b = await body(req);
      try { const s = copilot.open({ ...b, user: v }); return { id: s.id, insight: s.insight }; } catch (e) { throw new HttpError(404, e.message); }
    }],
    ["POST", /^\/api\/copilot\/([^/]+)\/ask$/, async (v, m, url, req) => {
      const s = copilot.get(decodeURIComponent(m[1]));
      if (!s || s.user.id !== v.id) throw new HttpError(404, "session not found");
      const question = (await body(req)).question;
      // "brief me on DP-2": the brief for that asset's newest open job, from the asker's view (job brief design §6)
      const bm = String(question || "").match(/^brief me on (\S+)/i);
      if (bm) {
        const view = ont.view(v), a = view.list("Asset", (x) => x.positionTag && x.positionTag.toLowerCase() === bm[1].replace(/[?.!]$/, "").toLowerCase())[0];
        const wo = a && view.list("WorkOrder", (w) => w.assetId === a.id && !["closed", "cancelled"].includes(w.state)).sort((x, y) => String(y.planned).localeCompare(String(x.planned)))[0];
        const b = wo && jobBrief(view, wo.id, { now: tel.now(), jobs: pastJobs(ont, view, a.id) });
        return { answer: b && b.lines.length ? b.lines.filter((l) => !/^Reply "brief"/.test(l)).join("\n") : a ? `No open job on ${a.positionTag} to brief you on.` : `I do not know ${bm[1]}.`, citations: wo ? [{ id: wo.id, label: wo.title }] : [], lookHere: [] };
      }
      return copilot.ask(s.id, question);
    }],
    ["POST", /^\/api\/copilot\/([^/]+)\/tag$/, async (v, m, url, req) => {
      const s = copilot.get(decodeURIComponent(m[1]));
      if (!s || s.user.id !== v.id) throw new HttpError(404, "session not found");
      try { return copilot.tag({ sessionId: s.id, ...(await body(req)) }); } catch (e) { throw new HttpError(400, e.message); }
    }],
    ["GET", /^\/api\/evals\/([^/]+)$/, (v, m) => runEvals(() => createSystem({ seed: sys.seed }), decodeURIComponent(m[1]), ont)],
    // the Knowledge Hub (Phase E ruling 12): notes to verify, due again and verified, at the viewer's view; the author's
    // name is for this member's screen only (no Claude path reads this route)
    ["GET", /^\/api\/knowledge$/, (v) => {
      const view = ont.view(v), now = tel.now(), tag = (id) => view.get(id)?.positionTag || id;
      const notes = view.list("KnowledgeNote", (n) => n.state !== "withdrawn").sort((a, b) => String(b.at).localeCompare(String(a.at))).map((n) => ({
        id: n.id, text: n.text, status: n.status, sourceTag: n.assetId ? tag(n.assetId) : null, step: n.step ?? null, procedureId: n.procedureId || null, at: n.at,
        author: ont.get(n.authorId)?.name || n.authorLabel || null, group: !n.verified ? "verify" : isStale(n, now) ? "due" : "verified",
        consent: n.consent?.scope ?? null, mine: n.contributorId === v.id, beyond: n.beyond ? { role: n.beyond.basis?.role ?? null, at: n.beyond.at } : null,
        mayReviewBeyond: rank(v.clearance) >= rank("engineer") && beyondRefusal(ont, n, v.id, now) === null,
        scope: n.scope ? noteScopeText(view.get, n) : null, reach: n.reach ? n.reach.filter((id) => view.get(id)).length : null,
        scopes: ["asset", "family", "site"].filter((s) => s === "site" || (n.assetId && (s === "asset" || view.get(n.assetId)?.template))).map((s) => [s, noteScopeText(view.get, n, s)]),
        // a capture's provenance: its transcript, and each file by name with playback only for whom the raw route serves
        ...(n.source === "capture" ? { transcript: n.transcript ?? null, media: (n.mediaIds || []).map((id) => ont.get(id)).filter((md) => md?.type === "Media").map((md) => { const raw = mayPlay(v, md); return { id: md.id, name: raw ? md.name : null, contentType: md.contentType, raw }; }) } : {})
      }));
      return { findings: view.list("Finding", (f) => f.state !== "withdrawn"), feedback: view.list("Feedback"), notes, corrections: view.list("Correction"), issues: view.list("Issue", (i) => !["done", "dropped"].includes(i.state)), canVerify: rank(v.clearance) >= rank("engineer"), canExport: rank(v.clearance) >= rank("manager") };
    }],
    // what may leave the site (eon-borrow R3): the employer's decision, so a manager's; roles, never names; verified, consented and reviewed twice
    ["GET", /^\/api\/knowledge\/beyond-site$/, (v) => {
      if (rank(v.clearance) < rank("manager")) throw new HttpError(403, "manager clearance needed");
      const view = ont.view(v), now = tel.now();
      return { at: now, notice: BEYOND_NOTICE, notes: view.list("KnowledgeNote", (n) => leavesSite(n, now)).sort((a, b) => String(a.id).localeCompare(String(b.id))).map((n) => exportNote(n, view)) };
    }],
    ["GET", /^\/api\/compliance$/, (v) => ({ items: dropPackEvidence(ctxFor(v)), submissions: ont.list("Submission") })],
    ["GET", /^\/api\/audit$/, (v) => { if (rank(v.clearance) < rank("supervisor")) throw new HttpError(403, "supervisor clearance needed for the audit log"); // an entry naming an object hidden from the reader (a board above them, its decisions) is left out
      const view = ont.view(v), gone = new Map();
      // a deleted board leaves only its id; it stays hidden at the strictest level its levelled decisions still carry
      const goneLevel = (id) => { if (!gone.has(id)) gone.set(id, ont.list("Decision", (d) => d.objects?.includes(id)).reduce((a, d) => (d.minClearance && rank(d.minClearance) > rank(a) ? d.minClearance : a), "technician")); return gone.get(id); };
      const hidden = (id) => typeof id === "string" && (ont.get(id) ? !view.get(id) : rank(goneLevel(id)) > rank(v.clearance));
      return { verified: audit.verify(), entries: audit.all().filter((e) => !(e.level && rank(e.level) > rank(v.clearance)) && ![e.ref, ...(e.objects || [])].some(hidden)).slice(-200).reverse() }; }],
    ["POST", /^\/api\/muster$/, async (v, m, url, req) => {
      if (rank(v.clearance) < rank("supervisor")) throw new HttpError(403, "supervisor clearance needed");
      const b = await body(req);
      muster.on = !!b.on; muster.since = muster.on ? tel.now() : null; muster.checkins.clear();
      audit.append({ actor: v.id, actorKind: "person", signedIn: v.signedIn ?? null, action: "muster", detail: muster.on ? "on" : "off" });
      broadcast({ kind: "muster", on: muster.on });
      return { on: muster.on };
    }],
    ["POST", /^\/api\/muster\/checkin$/, async (v, m, url, req) => { const b = await body(req); if (!ont.get(b.personId)) throw new HttpError(404, "not found"); muster.checkins.add(b.personId); broadcast({ kind: "muster.checkin", personId: b.personId }); return { ok: true }; }],
    ["POST", /^\/api\/clock\/tick$/, async (v, m, url, req) => { const b = await body(req); tick(Math.max(1, Math.min(1440, Number(b.minutes) || 15))); return { clock: tel.now() }; }],

    // ---- Workforce intelligence (Phase 2) ----
    ["PUT", /^\/api\/me\/consent$/, async (v, m, url, req) => {
      const b = await body(req);
      if (typeof b.autoSubmit !== "boolean") throw new HttpError(400, "autoSubmit must be true or false");
      ont.upsert({ id: v.id, type: "Person", autoSubmit: b.autoSubmit });
      audit.append({ actor: v.id, actorKind: "person", signedIn: v.signedIn ?? null, action: "consent", detail: `autoSubmit=${b.autoSubmit}` });
      return { autoSubmit: b.autoSubmit };
    }],
    ["GET", /^\/api\/channels$/, (v) => {
      const view = ont.view(v);
      return view.list("Channel").map((c) => {
        const msgs = view.list("Message", (x) => x.channelId === c.id);
        const last = msgs[msgs.length - 1];
        return { ...c, label: c.groupName || (ont.get(c.personId) || {}).name || c.id, last: last ? { text: last.text, at: last.at, direction: last.direction } : null, count: msgs.length };
      });
    }],
    ["GET", /^\/api\/channels\/([^/]+)\/messages$/, (v, m) => {
      const view = ont.view(v), id = decodeURIComponent(m[1]);
      if (!view.get(id)) throw new HttpError(404, "not found");
      return view.list("Message", (x) => x.channelId === id).map((x) => ({ ...x, fromName: (ont.get(x.from) || {}).name || (ont.get(x.from) || {}).label || x.from }));
    }],
    ["GET", /^\/api\/executions$/, (v, m, url) => { const pid = url.searchParams.get("personId"); return ont.view(v).list("Execution", (e) => !pid || e.personId === pid); }],
    ["GET", /^\/api\/issues$/, (v) => ont.view(v).list("Issue")],
    ["GET", /^\/api\/procedures$/, (v) => ont.view(v).list("Procedure").map(({ steps, ...p }) => ({ ...p, steps: steps.length, stale: isStale(p, tel.now()), sourceBehind: !!(ont.get(p.documentId) || {}).sourceBehind, sourceRef: (ont.get(p.documentId) || {}).sourceRef || null }))],
    ["GET", /^\/api\/procedures\/([^/]+)$/, (v, m, url) => {
      const view = ont.view(v), id = decodeURIComponent(m[1]), assetId = url.searchParams.get("assetId");
      const p = view.get(id);
      if (!p || p.type !== "Procedure") throw new HttpError(404, "not found");
      return {
        // each step's lessons, for the asset asked about when one is (floor story Task 8)
        // a taught procedure: who may verify it, and each photo and the voice note with whether this viewer may play it
        procedure: { ...p, stale: isStale(p, tel.now()), ...(p.source === "teach-it-once" ? { uncovered: uncoveredSteps({ ...p, steps: p.steps.filter((s) => s.classStep == null) }, currentProcedure(ont.list("Procedure"), p.template)), taughtStale: p.state === "verified" && taughtStale(p, ont.list("Procedure")), mayVerifyTaught: (p.state === "candidate" || (p.state === "verified" && taughtStale(p, ont.list("Procedure")))) && rank(v.clearance) >= rank("engineer") && p.contributorId !== v.id && !!basisOf(ont, v.id, tel.now().slice(0, 10)).competencies.length, voice: p.voiceId ? { id: p.voiceId, raw: mayPlay(v, ont.get(p.voiceId)) } : null } : {}),
          steps: p.steps.map((st) => ({ ...st, ...(p.source === "teach-it-once" ? { photo: st.photoId ? { id: st.photoId, raw: mayPlay(v, ont.get(st.photoId)) } : null } : {}), lessons: lessonsAt(view, { procedureId: id, step: st.step, assetId }).map((n) => ({ id: n.id, text: n.text, credit: creditOf(n, view) })) })) }, document: view.get(p.documentId), versions: view.list("Procedure", (x) => x.template === p.template).map(({ steps, ...x }) => x),
        notes: view.list("KnowledgeNote", (n) => n.procedureId === id).map((n) => ({ ...n, stale: isStale(n, tel.now()) })), issues: view.list("Issue", (i) => i.procedureId === id),
        perf: rank(v.clearance) >= rank("engineer") ? performanceFor({ procedureId: id }, ...workforce()) : null
      };
    }],
    ["GET", /^\/api\/projects$/, (v) => { const view = ont.view(v); return view.list("Project").map((p) => ({ ...p, status: projectStatus(p, ont.list("ProgressClaim"), ont.list("Issue"), tel.now()) })); }],
    ["GET", /^\/api\/projects\/([^/]+)$/, (v, m) => {
      const view = ont.view(v), id = decodeURIComponent(m[1]);
      const p = view.get(id);
      if (!p || p.type !== "Project") throw new HttpError(404, "not found");
      // corrections that reach the project's assets, and its organisations' own (job brief design §4.5)
      const cors = new Map();
      for (const aid of new Set([...(p.assetIds || []), p.assetId].filter(Boolean))) { const a = view.get(aid); if (a) for (const c of correctionsFor(view, a)) cors.set(c.id, c); }
      for (const c of view.list("Correction", (x) => x.scope && [p.clientOrgId, p.contractorOrgId].includes(x.scope.orgId))) cors.set(c.id, c);
      return { project: p, status: projectStatus(p, ont.list("ProgressClaim"), ont.list("Issue"), tel.now()), claims: view.list("ProgressClaim", (c) => c.projectId === id), issues: view.list("Issue", (i) => i.projectId === id), channel: view.get(p.channelId),
        corrections: withInherited([...cors.values()], id) };
    }],
    ["GET", /^\/api\/projects\/([^/]+)\/indicators$/, (v, m) => {
      const r = projectIndicators(ont, tel, v, decodeURIComponent(m[1]));
      if (!r) throw new HttpError(404, "not found");
      return r;
    }],
    ["GET", /^\/api\/projects\/([^/]+)\/snapshots$/, (v, m) => {
      const view = ont.view(v), id = decodeURIComponent(m[1]);
      if (view.get(id)?.type !== "Project") throw new HttpError(404, "not found");
      // each row is diffed against the previous snapshot of its own clearance, as the agent does when it writes one
      const last = {};
      return view.list("ProjectSnapshot", (s) => s.projectId === id).sort((a, b) => nOf(a) - nOf(b)).map((s) => {
        const row = { id: s.id, at: s.at, minClearance: s.minClearance, model: s.model, areas: Object.fromEntries(Object.entries(s.areas).map(([k, a]) => [k, { status: a.status }])), changed: changedAreas(last[s.minClearance], s.areas) };
        last[s.minClearance] = s;
        return row;
      }).reverse();
    }],
    ["GET", /^\/api\/performance\/person\/([^/]+)$/, (v, m) => {
      const id = decodeURIComponent(m[1]), p = ont.get(id);
      if (!p || p.type !== "Person") throw new HttpError(404, "not found");
      if (v.id !== id && v.id !== p.supervisorId && rank(v.clearance) < rank("engineer")) throw new HttpError(403, "only the person, their supervisor, engineers and the manager");
      return { person: { id: p.id, name: p.name, role: p.role }, ...performanceFor({ personId: id }, ...workforce()) };
    }],
    ["GET", /^\/api\/performance\/procedure\/([^/]+)$/, (v, m) => {
      if (rank(v.clearance) < rank("engineer")) throw new HttpError(403, "engineer clearance needed");
      const id = decodeURIComponent(m[1]);
      if ((ont.get(id) || {}).type !== "Procedure") throw new HttpError(404, "not found");
      return performanceFor({ procedureId: id }, ...workforce());
    }],
    // Crew rollup: per procedure, never per person.
    ["GET", /^\/api\/performance\/crew$/, (v) => {
      if (rank(v.clearance) < rank("supervisor")) throw new HttpError(403, "supervisor clearance needed");
      const w = workforce();
      return { procedures: ont.list("Procedure", (p) => p.state === "released").map((p) => { const f = performanceFor({ procedureId: p.id }, ...w); return { procedureId: p.id, title: p.title, version: p.version, executions: f.executions, firstTimeRight: f.firstTimeRight, issues: f.issuesRaised, notes: f.notesContributed, longSteps: f.steps.filter((s) => s.ratio >= 1.5).map((s) => ({ step: s.step, ratio: s.ratio })) }; }) };
    }],
  ];
  // the modules and why any failed, for the console; each module's routes under /api/m/<id>, ":name" segments as params
  routes.push(["GET", /^\/api\/modules$/, () => [...MODULES.values()].map(({ manifest: m, status, reason }) => ({ id: m.id, name: m.name, painPoint: m.painPoint, version: m.version, status, reason }))]);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const r of ROUTES) routes.push([r.method, new RegExp(`^/api/m/${r.module}${r.path.split("/").map((s) => (s.startsWith(":") ? "([^/]+)" : esc(s))).join("/")}$`), viaModule(r.module, r.method, r.path)]);

  // Plant clock: scheduled agents run every 15 plant minutes, as the system user; Project Watch every plant hour
  // (it posts the weekly status from Friday 15:00), Procedure Steward each plant day (it notifies once a week).
  let since = 0, hour = tel.now().slice(0, 13), day = tel.now().slice(0, 10);
  // the Recommender, once each plant day, for each person as that person; its runs are theirs alone (agents design §9)
  const recommendAll = () => { for (const p of ont.list("Person")) runtime.run("Recommender", { actingUser: { id: p.id, kind: "person", clearance: p.clearance, role: p.role }, chain: false, audience: [p.id], trigger: { kind: "schedule" } }); };
  recommendAll();
  // module schedules: once now when atStart, then each plant day; one that throws or rejects is logged, not fatal (spec §6.10)
  const runSchedules = (due) => {
    for (const s of SCHEDULES) if (due(s)) {
      const log = (e) => console.error(`[modules] ${s.module} schedule ${s.id}: ${e?.message ?? e}`);
      try { Promise.resolve(s.run(sys)).catch(log); } catch (e) { log(e); } // a synchronous run still runs now
    }
  };
  runSchedules((s) => s.atStart);
  // a scene is processed 3 h after acquisition; Geo Watch runs when one becomes due (Region design §5.4)
  const dueScenes = () => ont.list("Scene", (s) => s.inWindow && Date.parse(s.acquiredAt) + 3 * 3600000 <= Date.parse(tel.now())).length;
  // the plant dream, after the stewards (floor story design §8); Claude rewords its items afterwards, metered, when a provider is set
  const dreamNight = () => {
    runtime.run("Plant Dream", { actingUser: SYSTEM_USER, chain: false, trigger: { kind: "schedule" } });
    if (llmEnabled()) wordDream({ ont, reportId: `DRM-${tel.now().slice(0, 10)}`, spend: sys.spend }).catch((e) => console.warn(`[dream] ${String(e?.message).slice(0, 200)}`));
  };
  function tick(minutes) {
    const before = dueScenes(), last = tel.now();
    tel.tick(minutes);
    sys.trackers.syncTo(ont, tel.cursor(), audit); // pings and geofence events reach viewers as pruned ontology updates
    applyTimeouts(ont, tel.now()); // unanswered proposals are dropped or held, never applied (agents design §4.5)
    matchShadow(ont, tel.now()); // shadow actions against what people did (agents design §4.2)
    for (const name of dueStudioAgents(ont, tel.now(), last)) runtime.run(name, { actingUser: SYSTEM_USER, trigger: { kind: "schedule" } }); // as their builders
    if (dueScenes() > before) runtime.run("Geo Watch", { actingUser: SYSTEM_USER, trigger: { kind: "event", on: "Scene ingested" } });
    if (tel.now().slice(0, 13) !== hour) { hour = tel.now().slice(0, 13); runtime.run("Project Watch", { actingUser: SYSTEM_USER, trigger: { kind: "schedule" } }); }
    if (tel.now().slice(0, 10) !== day) { day = tel.now().slice(0, 10); runtime.run("Procedure Steward", { actingUser: SYSTEM_USER, trigger: { kind: "schedule" } }); runtime.run("Agent Steward", { actingUser: SYSTEM_USER, trigger: { kind: "schedule" } }); dreamNight(); recommendAll(); runSchedules((s) => s.every === "plant-day"); expireCaptures(ont, tel.now(), audit); }
    since += minutes;
    if (since >= 15) {
      since = 0;
      for (const a of ["Process Watch", "Asset Watch", "Permit Guard"]) runtime.run(a, { actingUser: SYSTEM_USER, trigger: { kind: "schedule" } });
    }
    sweepRooms();
    broadcast({ kind: "clock", clock: tel.now() });
  }

  function serveStatic(url, res) {
    let rel;
    try { rel = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname); } catch {
      res.writeHead(400, { "content-type": "text/plain" });
      return res.end("bad request");
    }
    const file = path.resolve(WEB, "." + rel);
    if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404, { "content-type": "text/plain" });
      return res.end("not found");
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream", "cache-control": "no-cache" });
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    // RFC 9728: where an outside client learns which issuer signs tokens for /mcp (public metadata, so any origin may read it)
    if (mcpAuth?.isMetadataPath(url.pathname) && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
      return res.end(JSON.stringify(mcpAuth.metadata));
    }
    if (mcpOnly && url.pathname !== "/mcp") { res.writeHead(404, { "content-type": "text/plain" }); return res.end("not found"); }
    if (!url.pathname.startsWith("/api/") && url.pathname !== "/mcp") return serveStatic(url, res);
    try {
      if (url.pathname === "/mcp") {
        // DNS rebinding: a browser page rebound to 127.0.0.1 sends a foreign Origin; CLI clients send none. No ?as= here.
        // Behind IAP the web app's own https origin is allowed too: a rebinding page cannot get an IAP token for this audience.
        const port = req.socket.localPort, origin = req.headers.origin, self = (iap || mcpAuth) && origin === `https://${req.headers.host}`;
        if (origin !== undefined && !self && origin !== `http://localhost:${port}` && origin !== `http://127.0.0.1:${port}`) throw new HttpError(403, "origin not allowed");
        // local mode trusts x-acting-user, so only over a loopback connection; IAP and OAuth modes check their own tokens
        if (!mcpAuth && !iap && !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.localAddress)) throw new HttpError(403, "x-acting-user is trusted on a loopback connection only: set WWOS_MCP_ISSUER to serve outside clients");
        const v = mcpAuth ? await outsideViewer(req) : await viewerOf(req, null);
        // each call and read is audited as the persona; the carve-out keeps no state, so it logs the row too (Cloud Logging)
        const onUse = (kind, ref, argsHash) => { const row = audit.append({ actor: v.id, actorKind: "mcp-client", signedIn: v.signedIn ?? null, clientId: v.outside?.clientId ?? null, action: `mcp.${kind}`, ref, ...(argsHash && { argsHash }) }); if (mcpOnly) console.log(JSON.stringify({ mcpAudit: row })); };
        const stepUp = (r, scope) => { const e = mcpAuth.stepUp(scope); r.writeHead(e.status, { "content-type": "application/json", ...e.headers }); r.end(JSON.stringify({ error: e.message })); };
        return await handleMcp(req, res, { tools: mcpTools, viewer: v, resources: mcpResources, onUse, stepUp, plantTime: () => tel.now() });
      }
      // The chat stub's webhook: the sender is the channel member, not a console user.
      // shortcut: header-trusted sender, like x-acting-user; a real WhatsApp webhook verifies Meta's signature.
      const inbound = req.method === "POST" && url.pathname.match(/^\/api\/channels\/([^/]+)\/inbound$/);
      if (inbound) {
        const sender = req.headers["x-channel-sender"];
        const signedIn = iap ? await signedInAs(req, sender) : undefined;
        if (!sender || !ont.get(sender)) throw new HttpError(401, "unknown sender");
        const b = await body(req);
        let out;
        try { out = await channels.inbound(decodeURIComponent(inbound[1]), sender, { text: b.text, media: b.media, signedIn }); } catch (e) {
          throw new HttpError(/not a member/.test(e.message) ? 403 : /not found/.test(e.message) ? 404 : 400, e.message);
        }
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify(out));
      }
      if (url.pathname === "/api/events") {
        const sv = await viewerOf(req, url);
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.write(`data: ${JSON.stringify({ kind: "hello", clock: tel.now() })}\n\n`);
        clients.set(res, sv);
        req.on("close", () => clients.delete(res));
        return;
      }
      // a raw recording or photo: only its contributor, or an engineer or above who can see the note it belongs to (the
      // verifier) and is cleared for the Media record itself; everyone else, and an archived or missing one, gets the same 404
      const raw = req.method === "GET" && url.pathname.match(/^\/api\/media\/([^/]+)\/raw$/);
      if (raw) {
        const v = capLevel(await viewerOf(req, url), url), md = ont.get(decodeURIComponent(raw[1]));
        const bytes = mayPlay(v, md) && media.read(md.sha);
        if (!bytes) throw new HttpError(404, "not found");
        res.writeHead(200, { "content-type": md.contentType, "content-length": bytes.length, "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "sandbox" });
        return res.end(bytes);
      }
      const route = routes.find(([mth, re]) => mth === req.method && re.test(url.pathname));
      if (!route) throw new HttpError(404, "no such route");
      const v = req.method === "GET" ? capLevel(await viewerOf(req, url), url) : await viewerOf(req, url);
      const out = await route[2](v, url.pathname.match(route[1]), url, req);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(out, (k, val) => (val === Infinity ? null : val)));
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      res.writeHead(status, { "content-type": "application/json", ...e.headers }); // an OAuth challenge or Retry-After (packages/core/mcp-auth.mjs)
      res.end(JSON.stringify({ error: e.message }));
    }
  });
  server.tick = tick;
  return server;
}

// The carve-out (WWOS_MCP_ONLY=1) answers from the main service's latest save, whole: when the state file changes, a fresh
// system is built from it (build(state) -> a createServer server) and swapped in for the next request, so grants,
// audiences, clearances, deletions and bindings all follow the main service (review 1, I1). Checked at most every `every`
// ms, on a request (Cloud Run gives CPU only then). Fails closed: if the file cannot be read, the last good snapshot
// serves for at most `staleFor` ms after its last good check, then every request is 503 until a readable save appears.
export function carveoutHandler({ file, build, every = 30e3, staleFor = 90e3, now = Date.now }) {
  let current = null, seen = null, checked = -Infinity, good = -Infinity, pending = null;
  const refresh = async () => {
    try {
      const st = fs.statSync(file), mark = `${st.mtimeMs}:${st.size}`;
      if (mark !== seen || !current) { current = await build(loadState(file, 7)); seen = mark; }
      good = now();
    } catch (e) { console.error(`carve-out: state not refreshed (${String(e?.message).slice(0, 200)})`); }
    checked = now();
  };
  const handler = async (req, res) => {
    if (now() - checked >= every) await (pending ||= refresh().finally(() => { pending = null; }));
    if (!current || now() - good > staleFor) {
      res.writeHead(503, { "content-type": "application/json", "retry-after": "30" });
      return res.end(JSON.stringify({ error: "plant state unavailable; try again shortly" }));
    }
    current.emit("request", req, res); // the snapshot's own handler; one being replaced finishes what it started
  };
  handler.refresh = () => (pending ||= refresh().finally(() => { pending = null; }));
  return handler;
}

// Run directly: start the server and advance the plant clock one minute every two seconds.
const SELF = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === SELF.toLowerCase()) {
  const port = Number(process.argv[2]) || Number(process.env.PORT) || 8830;
  // WWOS_STATE_FILE: where changes are kept across restarts (docs/CLOUD-RUN.md); unset, every start is fresh as before.
  const stateFile = process.env.WWOS_STATE_FILE;
  const operators = parseOperators(process.env.WWOS_OPERATORS || "");
  // WWOS_MCP_ISSUER: /mcp becomes an OAuth resource server for outside assistants (docs/MCP-CONNECT.md)
  const mcpAuth = process.env.WWOS_MCP_ISSUER ? createMcpAuth({ issuer: process.env.WWOS_MCP_ISSUER, resource: process.env.WWOS_MCP_RESOURCE, rate: Number(process.env.WWOS_MCP_RATE) || 60, operators, emailClaim: process.env.WWOS_MCP_EMAIL_CLAIM || "email" }) : null;
  // WWOS_MCP_ONLY=1: the carve-out outside IAP (deploy/gcp/mcp-carveout.sh). It serves /mcp only from the main service's
  // latest save, rebuilt whole when the save changes, and runs nothing: no Odoo sync, agents, plant clock or saves.
  if (process.env.WWOS_MCP_ONLY === "1") {
    if (!mcpAuth || !stateFile) throw new Error("WWOS_MCP_ONLY=1 needs WWOS_MCP_ISSUER, WWOS_MCP_RESOURCE and WWOS_STATE_FILE");
    // one mcpAuth across rebuilds, so its key cache and rate buckets carry on
    const handler = carveoutHandler({ file: stateFile, build: async (state) => { const s = createSystem({ seed: 7, state }); return createServer(s, { kgTools: await kgToolsFor(s, process.env), mcpAuth, mcpOnly: true }); } });
    await handler.refresh();
    http.createServer(handler).listen(port, process.env.WWOS_HOST || "127.0.0.1", () => console.log(`Water Works OS MCP carve-out on port ${port} (state from ${stateFile})`));
  } else {
  const state = stateFile ? loadState(stateFile, 7, undefined, { setAside: true }) : null;
  const sys = createSystem({ seed: 7, state });
  await odooFor(sys, process.env); // before the agents' start-of-shift runs read the plant
  const opcua = await startOpcua(sys, process.env);
  const iap = process.env.WWOS_IAP_AUDIENCE ? { audience: process.env.WWOS_IAP_AUDIENCE, keys: googleIapKeys(), operators } : undefined;
  const server = createServer(sys, { kgTools: await kgToolsFor(sys, process.env, { writeThrough: true }), iap, mcpAuth, mcpResource: process.env.WWOS_MCP_RESOURCE || null });
  // a resumed shift has had its start-of-shift runs
  if (!state) for (const a of ["Shift Handover", "Process Watch", "Asset Watch", "Permit Guard", "Shift Cover", "Drop Pack", "Project Watch", "Procedure Steward"]) sys.runtime.run(a, { actingUser: SYSTEM_USER, trigger: { kind: "startup" } });
  server.on("close", () => opcua?.stop().catch(() => {}));
  setInterval(() => server.tick(1), 2000).unref();
  const save = () => { if (stateFile) try { saveState(stateFile, sys); } catch (e) { console.error(`state not saved: ${e.message}`); } };
  if (stateFile) setInterval(save, 30000).unref();
  // Cloud Run sends SIGTERM 10 s before it stops an instance: save, close the OPC UA session (at most 3 s), then exit
  if (stateFile || opcua) for (const sig of ["SIGTERM", "SIGINT"]) process.once(sig, () => { save(); Promise.race([opcua?.stop().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]).finally(() => process.exit(0)); });
  server.listen(port, process.env.WWOS_HOST || "127.0.0.1", () => console.log(`Water Works OS on http://localhost:${port}  (plant clock ${sys.tel.now()}, Claude ${llmEnabled() ? "on" : "off: deterministic agents"}, state ${stateFile ? (state ? `resumed from ${state.savedAt}` : "new") : "not kept"})`));
  }
}
