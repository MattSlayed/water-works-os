import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectNodeOpcua } from "../opcua/node-opcua-session.mjs";
import { opcuaConfig } from "../opcua/config.mjs";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "opcua", "node-opcua-session.mjs");
const has = (name) => import(name).then(() => true, () => false);

// Tripwire on the adapter source: `client` and `session` may appear only as `X.member(` / `X?.member(` with an allowed member, or
// as `X = ` assignment targets. Any other use (destructuring, aliasing, Reflect, brackets, a space or newline before the dot) fails.
const ALLOWED = ["connect", "createSession", "read", "close", "disconnect"];
function scanAdapter(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").replace(/"(?:[^"\\\n]|\\.)*"/g, '""').replace(/^\s*let client, session;$/m, "");
  const bad = [];
  for (const m of code.matchAll(/\b(client|session)\b/g)) {
    const after = code.slice(m.index + m[0].length), call = /^\??\.(\w+)\(/.exec(after);
    if (call ? !ALLOWED.includes(call[1]) : !/^ = (?!=)/.test(after)) bad.push(code.slice(m.index, m.index + 30));
  }
  for (const re of [/\?\.\s*\[/, /\bReflect\b/, /[}\]]\s*=\s*(client|session)\b/, /\b(client|session)\s+\??\./]) if (re.test(code)) bad.push(String(re));
  return bad;
}

test("the adapter calls only connect, createSession, read, close and disconnect on the client and session", () => {
  const text = fs.readFileSync(SRC, "utf8");
  assert.ok([...text.matchAll(/\b(client|session)\??\.(\w+)\(/g)].length >= 5);
  assert.deepEqual(scanAdapter(text), []);
  assert.deepEqual([...text.matchAll(/\b(OPCUAClient)\.(\w+)/g)].map((m) => m[2]), ["create"]);
});

test("the tripwire catches every dodge it is meant to", () => {
  const text = fs.readFileSync(SRC, "utf8");
  const dodges = ['session.write(x);', 'client.call(x);', 'session?.["write"](x);', 'session["write"](x);', 'session .write(x);', 'session\n  .write(x);',
    "const { write } = session;", "const [w] = client;", 'Reflect.get(session, "write");', "const s = session; s.write(x);", "fn(session);", "x?.[k];"];
  for (const d of dodges) assert.notDeepEqual(scanAdapter(`${text}\n${d}\n`), [], d);
});

test("missing library gives the D1 message", async (t) => {
  if (await has("node-opcua-client")) return t.skip("node-opcua-client is installed");
  await assert.rejects(connectNodeOpcua({ securityMode: "None", endpoint: "opc.tcp://127.0.0.1:1" }), /OPC UA client not installed \(decision D1\)/);
});

test("reads a real server with SignAndEncrypt through the pinned certificate only, and never sends a write, call or subscription", async (t) => {
  if (!(await has("node-opcua-client")) || !(await has("node-opcua-server"))) return t.skip("node-opcua client or server is not installed");
  const { Variant, DataType } = await import("node-opcua-client");
  const { OPCUACertificateManager } = await import("node-opcua-certificate-manager"); // transitive: it ships with the client
  const { OPCUAServer } = await import("node-opcua-server");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wwos-opcua-test-"));
  // rootFolder (not rootDir, which the library ignores): every test PKI lives in the temp dir, never in the user profile
  const mk = (name) => new OPCUACertificateManager({ rootFolder: path.join(dir, name), automaticallyAcceptUnknownCertificate: true });
  const serverCm = mk("server"), keyCm = mk("own");
  let server;
  try {
    await Promise.all([serverCm, keyCm].map((cm) => cm.initialize()));
    // throwaway self-signed client identity, written to the test's own temp dir only so the config can read it back as Buffers
    const certFile = path.join(dir, "client-cert.pem");
    await keyCm.createSelfSignedCertificate({ outputFile: certFile, subject: "/CN=wwos-test", applicationUri: "urn:wwos:test", dns: ["localhost"], validity: 1 });
    const files = { WWOS_OPCUA_CERT_FILE: certFile, WWOS_OPCUA_KEY_FILE: keyCm.privateKey, WWOS_OPCUA_PASSWORD_FILE: path.join(dir, "pw") };
    fs.writeFileSync(files.WWOS_OPCUA_PASSWORD_FILE, "s3cret\n");

    const seen = [], timeouts = [];
    server = new OPCUAServer({
      port: 0, hostname: "127.0.0.1", serverCertificateManager: serverCm,
      securityModes: [2 + 1], securityPolicies: ["Basic256Sha256"], allowAnonymous: false,
      userManager: { isValidUser: (u, p) => u === "operator" && p === "s3cret" }
    });
    await server.initialize();
    const ns = server.engine.addressSpace.getOwnNamespace();
    ns.addVariable({ organizedBy: server.engine.addressSpace.rootFolder.objects, browseName: "V1", nodeId: "ns=1;s=V1", dataType: "Double",
      value: { get: () => new Variant({ dataType: DataType.Double, value: 42 }) } });
    server.on("request", (req) => { seen.push(req.constructor.name); if (req.requestedSessionTimeout !== undefined) timeouts.push(req.requestedSessionTimeout); });
    await server.start();
    const endpoint = server.getEndpointUrl().replace("localhost", "127.0.0.1");
    const pinned = path.join(dir, "server-cert.der");
    fs.writeFileSync(pinned, server.getCertificate());
    const env = { WWOS_OPCUA_ENDPOINT: endpoint, WWOS_OPCUA_USER: "operator", ...files };

    // a server whose certificate is not the pinned one is refused before any login (here the pin is some other certificate)
    await assert.rejects(connectNodeOpcua(opcuaConfig({ ...env, WWOS_OPCUA_SERVER_CERT_FILE: certFile })), (e) => e.message === "OPC UA connect failed");
    assert.equal(seen.includes("CreateSessionRequest"), false, "no session, so the password never went out");

    const tmpBefore = new Set(fs.readdirSync(os.tmpdir()));
    const session = await connectNodeOpcua(opcuaConfig({ ...env, WWOS_OPCUA_SERVER_CERT_FILE: pinned })); // no manager injected: the production path
    const [r] = await session.read(["ns=1;s=V1"]);
    assert.deepEqual({ nodeId: r.nodeId, value: r.value, status: r.status }, { nodeId: "ns=1;s=V1", value: 42, status: "Good" });
    await session.close();
    // the key and certificate never touch disk: nothing key- or PKI-like appears in the temp folder (other processes may add their own files)
    assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((n) => !tmpBefore.has(n) && /wwos|opcua|pki|private|key|pem/i.test(n)), []);

    // a lab with no pin may still accept the server, as before
    const lab = await connectNodeOpcua(opcuaConfig({ ...env, WWOS_OPCUA_LAB: "1" }));
    assert.equal((await lab.read(["ns=1;s=V1"]))[0].value, 42);
    await lab.close();

    assert.deepEqual(timeouts, [300000, 300000], "the session outlives the default 60 s poll with room to spare");
    assert.ok(seen.includes("ReadRequest"));
    assert.deepEqual(seen.filter((n) => /^(Write|Call|CreateSubscription|CreateMonitoredItems|HistoryUpdate|AddNodes|DeleteNodes)/.test(n)), []);
  } finally {
    await server?.shutdown(0);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("outside lab mode a secure link with no pinned server certificate is refused before dialling", async (t) => {
  if (!(await has("node-opcua-client"))) return t.skip("node-opcua-client is not installed");
  const cfg = { securityMode: "SignAndEncrypt", securityPolicy: "Basic256Sha256", endpoint: "opc.tcp://127.0.0.1:1", certificate: Buffer.from("c"), privateKey: Buffer.from("k"), user: "u", password: "p" };
  await assert.rejects(connectNodeOpcua(cfg), (e) => e.message === "no pinned server certificate and not lab mode");
});

test("a failed connect gives a fixed message and no secret", async (t) => {
  if (!(await has("node-opcua-client"))) return t.skip("node-opcua-client is not installed");
  const cfg = { securityMode: "None", lab: true, endpoint: "opc.tcp://127.0.0.1:1", user: "u", password: "hunter2" };
  await assert.rejects(connectNodeOpcua(cfg), (e) => e.message === "OPC UA connect failed");
});

test("a key that is not PEM is refused with a fixed message, never echoed", async (t) => {
  if (!(await has("node-opcua-client"))) return t.skip("node-opcua-client is not installed");
  const cfg = { securityMode: "SignAndEncrypt", securityPolicy: "Basic256Sha256", endpoint: "opc.tcp://127.0.0.1:1", certificate: Buffer.from("c"), privateKey: Buffer.from("PRIVATE-KEY-BYTES"), serverCertificate: Buffer.from("s") };
  await assert.rejects(connectNodeOpcua(cfg), (e) => e.message === "OPC UA connect failed");
});

test("auto-accepting server certificates is refused outside lab mode", async () => {
  const cfg = { securityMode: "None", lab: false, endpoint: "opc.tcp://127.0.0.1:1" };
  for (const v of ["true", "1", "TRUE"]) {
    process.env.NODE_OPCUA_AUTO_ACCEPT_CERTS = v;
    try { await assert.rejects(connectNodeOpcua(cfg), /NODE_OPCUA_AUTO_ACCEPT_CERTS is set outside lab mode/); }
    finally { delete process.env.NODE_OPCUA_AUTO_ACCEPT_CERTS; }
  }
});
