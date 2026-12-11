import fs from "node:fs";
import { inspect } from "node:util";

// Read-only OPC UA connector: configuration and node map. No library import; nothing here dials out.
const MODES = ["SignAndEncrypt", "Sign", "None"];
const POLICIES = ["Basic256Sha256", "Aes128_Sha256_RsaOaep", "Aes256_Sha256_RsaPss"]; // Basic128Rsa15 and Basic256 are deliberately absent
const HEADER = "nodeId,sensorId,unit,scale,offset";

// Errors name the env var only: never the value, never file contents.
const refuse = (name, why) => { throw new Error(`${name}: ${why}`); };

export function opcuaConfig(env, readFile = fs.readFileSync) {
  const endpoint = env.WWOS_OPCUA_ENDPOINT;
  if (!endpoint) return null;
  // anchored, and no '@' anywhere: credentials in the address would leak through logs and the status payload
  if (!/^opc\.tcp:\/\/[^\s/@]+(\/[^\s@]*)?$/.test(endpoint)) refuse("WWOS_OPCUA_ENDPOINT", "must be an opc.tcp://host:port address without credentials");
  const lab = env.WWOS_OPCUA_LAB === "1";
  const securityMode = env.WWOS_OPCUA_SECURITY_MODE || "SignAndEncrypt";
  if (!MODES.includes(securityMode)) refuse("WWOS_OPCUA_SECURITY_MODE", `must be one of ${MODES.join(", ")}`);
  if (securityMode === "None" && !lab) refuse("WWOS_OPCUA_SECURITY_MODE", "None is refused unless WWOS_OPCUA_LAB=1");
  const securityPolicy = env.WWOS_OPCUA_SECURITY_POLICY || "Basic256Sha256";
  if (!POLICIES.includes(securityPolicy)) refuse("WWOS_OPCUA_SECURITY_POLICY", `must be one of ${POLICIES.join(", ")}`);

  const load = (name, required) => {
    const file = env[name];
    if (!file) return required ? refuse(name, "a file path is required") : undefined;
    let buf;
    try { buf = Buffer.from(readFile(file)); } catch { return refuse(name, "file could not be read"); }
    return buf.length ? buf : refuse(name, "file is empty");
  };
  const secure = securityMode !== "None";
  const certificate = load("WWOS_OPCUA_CERT_FILE", secure);
  const privateKey = load("WWOS_OPCUA_KEY_FILE", secure);
  // the one server certificate the connector trusts; only a lab may go without it (and then accepts any server)
  const serverCertificate = load("WWOS_OPCUA_SERVER_CERT_FILE", secure && !lab);
  const user = env.WWOS_OPCUA_USER || undefined;
  const password = load("WWOS_OPCUA_PASSWORD_FILE", !!user)?.toString("utf8").replace(/\r?\n$/, "");
  if (password === "") refuse("WWOS_OPCUA_PASSWORD_FILE", "file is empty");

  const pollMs = env.WWOS_OPCUA_POLL_MS === undefined ? 60000 : Number(env.WWOS_OPCUA_POLL_MS);
  if (!Number.isFinite(pollMs)) refuse("WWOS_OPCUA_POLL_MS", "must be a number of milliseconds");
  const staleAfter = env.WWOS_OPCUA_STALE_AFTER === undefined ? 3 : Number(env.WWOS_OPCUA_STALE_AFTER);
  if (!Number.isInteger(staleAfter) || staleAfter < 1) refuse("WWOS_OPCUA_STALE_AFTER", "must be a whole number of at least 1");

  // `lab` only says the flag is on; the "unencrypted" wording must key on securityMode === "None".
  const cfg = { endpoint, securityMode, securityPolicy, lab, user, pollMs: Math.max(1000, pollMs), staleAfter, mapFile: env.WWOS_OPCUA_MAP_FILE || undefined };
  // secrets are non-enumerable, and the config prints without them under JSON and util.inspect
  const hidden = (value) => ({ value, enumerable: false });
  return Object.defineProperties(cfg, {
    certificate: hidden(certificate), privateKey: hidden(privateKey), password: hidden(password), serverCertificate: hidden(serverCertificate),
    toJSON: hidden(() => ({ ...cfg })),
    [inspect.custom]: hidden(() => ({ ...cfg })),
  });
}

// shortcut: CSV split on commas, no quoting; node ids and units carry no commas, upgrade if a map ever needs them
const fromCsv = (text) => {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0].trim() !== HEADER) throw new Error(`node map: header must be ${HEADER}`);
  return lines.flatMap((l, i) => (i === 0 || !l.trim() ? [] : [{ line: i + 1, cells: l.split(",").map((c) => c.trim()) }]));
};

export function parseNodeMap(text, ont) {
  const entries = text.trimStart().startsWith("[")
    ? JSON.parse(text).map((o, i) => ({ line: i + 1, cells: [o?.nodeId, o?.sensorId, o?.unit, o?.scale, o?.offset].map((v) => (v === undefined || v === null ? "" : String(v))) }))
    : fromCsv(text);
  const rows = [], rejected = [], nodes = new Set(), sensors = new Set();
  for (const { line, cells: [nodeId, sensorId, unit, scale, offset] } of entries) {
    const no = (reason) => rejected.push({ line, reason });
    const s = ont.get(sensorId);
    const sc = scale === "" || scale === undefined ? 1 : Number(scale), off = offset === "" || offset === undefined ? 0 : Number(offset);
    if (!nodeId || !sensorId) no("nodeId and sensorId are required");
    else if (!s || s.type !== "Sensor") no("unknown sensor");
    else if (unit !== s.unit) no("unit does not match the sensor's unit");
    else if (!Number.isFinite(sc) || sc === 0 || !Number.isFinite(off)) no("scale must be a non-zero number and offset a number");
    else if (nodes.has(nodeId)) no("duplicate nodeId");
    else if (sensors.has(sensorId)) no("duplicate sensorId");
    else { nodes.add(nodeId); sensors.add(sensorId); rows.push({ nodeId, sensorId, unit, scale: sc, offset: off }); }
  }
  return { rows, rejected };
}
