import { test } from "node:test";
import { inspect } from "node:util";
import assert from "node:assert/strict";
import { createOntology } from "../ontology.mjs";
import { opcuaConfig, parseNodeMap } from "../opcua/config.mjs";

const files = { "/c.pem": "CERT", "/k.pem": "KEY", "/p.txt": "s3cret!\n", "/s.der": "SRVCERT" };
const readFile = (p) => { if (!(p in files)) throw new Error(`ENOENT ${p}`); return files[p]; };
const base = { WWOS_OPCUA_ENDPOINT: "opc.tcp://plc.local:4840", WWOS_OPCUA_CERT_FILE: "/c.pem", WWOS_OPCUA_KEY_FILE: "/k.pem", WWOS_OPCUA_SERVER_CERT_FILE: "/s.der" };
const cfg = (extra = {}) => opcuaConfig({ ...base, ...extra }, readFile);

test("unset endpoint means no connector", () => assert.equal(opcuaConfig({}), null));

test("defaults are SignAndEncrypt and Basic256Sha256", () => {
  const c = cfg();
  assert.equal(c.securityMode, "SignAndEncrypt");
  assert.equal(c.securityPolicy, "Basic256Sha256");
  assert.equal(c.pollMs, 60000);
  assert.equal(c.staleAfter, 3);
  assert.equal(c.lab, false);
  assert.deepEqual(c.certificate, Buffer.from("CERT"));
  assert.deepEqual(c.privateKey, Buffer.from("KEY"));
});

test("None is refused without the lab flag", () => {
  assert.throws(() => cfg({ WWOS_OPCUA_SECURITY_MODE: "None" }), /WWOS_OPCUA_SECURITY_MODE/);
  assert.throws(() => cfg({ WWOS_OPCUA_SECURITY_MODE: "None", WWOS_OPCUA_LAB: "0" }), /WWOS_OPCUA_SECURITY_MODE/);
  const c = cfg({ WWOS_OPCUA_SECURITY_MODE: "None", WWOS_OPCUA_LAB: "1" });
  assert.equal(c.lab, true);
  assert.equal(c.securityMode, "None");
});

test("unknown modes are refused", () => assert.throws(() => cfg({ WWOS_OPCUA_SECURITY_MODE: "Maybe" }), /WWOS_OPCUA_SECURITY_MODE/));

test("weak policies are refused, strong ones accepted", () => {
  for (const p of ["Basic128Rsa15", "Basic256", "None", "nope"]) assert.throws(() => cfg({ WWOS_OPCUA_SECURITY_POLICY: p }), /WWOS_OPCUA_SECURITY_POLICY/);
  for (const p of ["Basic256Sha256", "Aes128_Sha256_RsaOaep", "Aes256_Sha256_RsaPss"]) assert.equal(cfg({ WWOS_OPCUA_SECURITY_POLICY: p }).securityPolicy, p);
});

test("endpoint refuses credentials, junk and a missing host, without echoing it", () => {
  for (const e of ["opc.tcp://user:pass@host:4840", "opc.tcp://h junk", "opc.tcp://h:4840/x@y", "opc.tcp:///x"]) {
    assert.throws(() => cfg({ WWOS_OPCUA_ENDPOINT: e }), (err) => /WWOS_OPCUA_ENDPOINT/.test(err.message) && !err.message.includes("pass") && !err.message.includes(e));
  }
  assert.equal(cfg({ WWOS_OPCUA_ENDPOINT: "opc.tcp://h:4840/path" }).endpoint, "opc.tcp://h:4840/path");
});

test("empty certificate, key or password files are refused", () => {
  files["/empty"] = "";
  for (const v of ["WWOS_OPCUA_CERT_FILE", "WWOS_OPCUA_KEY_FILE", "WWOS_OPCUA_SERVER_CERT_FILE"]) assert.throws(() => cfg({ [v]: "/empty" }), new RegExp(v));
  files["/nl"] = "\n";
  for (const f of ["/empty", "/nl"]) assert.throws(() => cfg({ WWOS_OPCUA_USER: "svc", WWOS_OPCUA_PASSWORD_FILE: f }), /WWOS_OPCUA_PASSWORD_FILE/);
});

test("secrets never print: JSON, inspect, String and Object.keys carry none", () => {
  const c = cfg({ WWOS_OPCUA_USER: "svc", WWOS_OPCUA_PASSWORD_FILE: "/p.txt" });
  assert.equal(c.password, "s3cret!"); // still readable by the connector
  const shown = [JSON.stringify(c), inspect(c, { showHidden: true, depth: 5 }), String(c), Object.keys(c).join(","), JSON.stringify({ c })];
  for (const t of shown) for (const secret of ["s3cret!", "CERT", "KEY"]) assert.ok(!t.includes(secret), `${secret} leaked`);
  assert.ok(!Object.keys(c).some((k) => ["password", "privateKey", "certificate", "serverCertificate"].includes(k)));
});

test("lab enabled is not the same as unencrypted", () => {
  const c = cfg({ WWOS_OPCUA_LAB: "1" });
  assert.equal(c.lab, true);
  assert.equal(c.securityMode, "SignAndEncrypt");
});

test("only opc.tcp endpoints", () => {
  assert.throws(() => cfg({ WWOS_OPCUA_ENDPOINT: "http://x:4840" }), /WWOS_OPCUA_ENDPOINT/);
  assert.throws(() => cfg({ WWOS_OPCUA_ENDPOINT: "opc.tcp://" }), /WWOS_OPCUA_ENDPOINT/);
});

test("a secure mode needs its certificate and key", () => {
  assert.throws(() => opcuaConfig({ WWOS_OPCUA_ENDPOINT: base.WWOS_OPCUA_ENDPOINT }, readFile), /WWOS_OPCUA_CERT_FILE/);
  assert.throws(() => cfg({ WWOS_OPCUA_KEY_FILE: "/missing" }), /WWOS_OPCUA_KEY_FILE/);
});

test("a secure mode outside the lab needs the pinned server certificate; a lab may go without", () => {
  assert.deepEqual(cfg().serverCertificate, Buffer.from("SRVCERT"));
  for (const mode of ["SignAndEncrypt", "Sign"]) {
    assert.throws(() => cfg({ WWOS_OPCUA_SECURITY_MODE: mode, WWOS_OPCUA_SERVER_CERT_FILE: "" }), /WWOS_OPCUA_SERVER_CERT_FILE: a file path is required/);
    assert.equal(cfg({ WWOS_OPCUA_SECURITY_MODE: mode, WWOS_OPCUA_SERVER_CERT_FILE: "", WWOS_OPCUA_LAB: "1" }).serverCertificate, undefined);
  }
  assert.throws(() => cfg({ WWOS_OPCUA_SERVER_CERT_FILE: "/missing" }), /WWOS_OPCUA_SERVER_CERT_FILE: file could not be read/);
});

test("secrets come from files and never appear in errors", () => {
  const c = cfg({ WWOS_OPCUA_USER: "svc", WWOS_OPCUA_PASSWORD_FILE: "/p.txt" });
  assert.equal(c.user, "svc");
  assert.equal(c.password, "s3cret!");
  for (const bad of [{ WWOS_OPCUA_SECURITY_POLICY: "Basic256" }, { WWOS_OPCUA_ENDPOINT: "http://x" }, { WWOS_OPCUA_POLL_MS: "x" }, { WWOS_OPCUA_KEY_FILE: "/missing" }]) {
    assert.throws(() => cfg({ WWOS_OPCUA_USER: "svc", WWOS_OPCUA_PASSWORD_FILE: "/p.txt", ...bad }), (e) => !e.message.includes("s3cret!") && !e.message.includes("CERT"));
  }
  assert.throws(() => cfg({ WWOS_OPCUA_USER: "svc" }), /WWOS_OPCUA_PASSWORD_FILE/);
});

test("poll interval has a floor and stale count must be positive", () => {
  assert.equal(cfg({ WWOS_OPCUA_POLL_MS: "10" }).pollMs, 1000);
  assert.equal(cfg({ WWOS_OPCUA_POLL_MS: "5000" }).pollMs, 5000);
  assert.throws(() => cfg({ WWOS_OPCUA_POLL_MS: "soon" }), /WWOS_OPCUA_POLL_MS/);
  assert.throws(() => cfg({ WWOS_OPCUA_STALE_AFTER: "0" }), /WWOS_OPCUA_STALE_AFTER/);
});

const ont = createOntology({ objects: [{ id: "S-1", type: "Sensor", unit: "bar" }, { id: "S-2", type: "Sensor", unit: "°C" }, { id: "A-1", type: "Asset" }], links: [] });
const csv = (...rows) => ["nodeId,sensorId,unit,scale,offset", ...rows].join("\n");

test("node map: good rows parse with scale and offset defaults", () => {
  const { rows, rejected } = parseNodeMap(csv("ns=2;s=S-1,S-1,bar,,", "ns=2;s=S-2,S-2,°C,0.1,5"), ont);
  assert.deepEqual(rejected, []);
  assert.deepEqual(rows, [{ nodeId: "ns=2;s=S-1", sensorId: "S-1", unit: "bar", scale: 1, offset: 0 }, { nodeId: "ns=2;s=S-2", sensorId: "S-2", unit: "°C", scale: 0.1, offset: 5 }]);
});

test("node map: unknown sensor is rejected, never created", () => {
  const { rows, rejected } = parseNodeMap(csv("ns=2;s=S-1,S-1,bar,1,0", "ns=2;s=X,SEN-NOPE,bar,1,0", "ns=2;s=A,A-1,bar,1,0"), ont);
  assert.equal(rows.length, 1);
  assert.deepEqual(rejected.map((r) => r.line), [3, 4]); // line 1 is the header
  assert.ok(!ont.get("SEN-NOPE")); // get returns null for an id that is not there
});

test("node map: unit mismatch rejects the row", () => {
  const { rows, rejected } = parseNodeMap(csv("ns=2;s=S-1,S-1,kPa,1,0"), ont);
  assert.equal(rows.length, 0);
  assert.match(rejected[0].reason, /unit/);
  assert.equal(rejected[0].line, 2);
});

test("node map: duplicate nodeId or sensorId is rejected (second occurrence only)", () => {
  const a = parseNodeMap(csv("ns=2;s=N,S-1,bar,1,0", "ns=2;s=N,S-2,°C,1,0"), ont);
  assert.deepEqual(a.rows.map((r) => r.sensorId), ["S-1"]);
  assert.deepEqual(a.rejected.map((r) => r.line), [3]);
  const b = parseNodeMap(csv("ns=2;s=N1,S-1,bar,1,0", "ns=2;s=N2,S-1,bar,1,0"), ont);
  assert.equal(b.rows[0].nodeId, "ns=2;s=N1");
  assert.deepEqual(b.rejected.map((r) => r.line), [3]);
});

test("node map: bad numbers, short rows and a wrong header are rejected", () => {
  const { rows, rejected } = parseNodeMap(csv("ns=2;s=N1,S-1,bar,abc,0", "ns=2;s=N2,S-2"), ont);
  assert.equal(rows.length, 0);
  assert.equal(rejected.length, 2);
  assert.throws(() => parseNodeMap("a,b\n1,2", ont), /header/);
});

test("node map: JSON form parses to the same rows as CSV", () => {
  const fromCsv = parseNodeMap(csv("ns=2;s=S-1,S-1,bar,2,1", "ns=2;s=S-2,S-2,°C,,"), ont);
  const fromJson = parseNodeMap(JSON.stringify([{ nodeId: "ns=2;s=S-1", sensorId: "S-1", unit: "bar", scale: 2, offset: 1 }, { nodeId: "ns=2;s=S-2", sensorId: "S-2", unit: "°C" }]), ont);
  assert.deepEqual(fromJson.rows, fromCsv.rows);
  assert.deepEqual(fromJson.rejected, []);
});
