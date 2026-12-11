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

test("the adapter calls only connect, createSession, read, close and disconnect on the client and session", () => {
  const text = fs.readFileSync(SRC, "utf8");
  const members = [...text.matchAll(/\b(client|session)\??\.(\w+)/g)].map((m) => m[2]);
  assert.ok(members.length >= 5);
  assert.deepEqual([...new Set(members)].filter((n) => !["connect", "createSession", "read", "close", "disconnect"].includes(n)), []);
  assert.doesNotMatch(text, /\b(client|session)\??\[/); // no bracket access, so no computed method names
  assert.deepEqual([...text.matchAll(/\b(OPCUAClient)\.(\w+)/g)].map((m) => m[2]), ["create"]);
});

test("missing library gives the D1 message", async (t) => {
  if (await has("node-opcua-client")) return t.skip("node-opcua-client is installed");
  await assert.rejects(connectNodeOpcua({ securityMode: "None", endpoint: "opc.tcp://127.0.0.1:1" }), /OPC UA client not installed \(decision D1\)/);
});

test("reads a real server with SignAndEncrypt, and never sends a write, call or subscription", async (t) => {
  if (!(await has("node-opcua-client")) || !(await has("node-opcua-server"))) return t.skip("node-opcua client or server is not installed");
  const { Variant, DataType } = await import("node-opcua-client");
  const { OPCUACertificateManager } = await import("node-opcua-certificate-manager"); // transitive: it ships with the client
  const { OPCUAServer } = await import("node-opcua-server");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wwos-opcua-test-"));
  const mk = (name) => new OPCUACertificateManager({ rootDir: path.join(dir, name), automaticallyAcceptUnknownCertificate: true });
  const serverCm = mk("server"), clientCm = mk("client"), keyCm = mk("own");
  let server;
  try {
    await Promise.all([serverCm, clientCm, keyCm].map((cm) => cm.initialize()));
    // throwaway self-signed client identity, written to disk only so the config can read it back as Buffers
    const certFile = path.join(dir, "client-cert.pem");
    await keyCm.createSelfSignedCertificate({ outputFile: certFile, subject: "/CN=wwos-test", applicationUri: "urn:wwos:test", dns: ["localhost"], validity: 1 });
    const files = { WWOS_OPCUA_CERT_FILE: certFile, WWOS_OPCUA_KEY_FILE: keyCm.privateKey, WWOS_OPCUA_PASSWORD_FILE: path.join(dir, "pw") };
    fs.writeFileSync(files.WWOS_OPCUA_PASSWORD_FILE, "s3cret\n");

    const seen = [];
    server = new OPCUAServer({
      port: 0, hostname: "127.0.0.1", serverCertificateManager: serverCm,
      securityModes: [2 + 1], securityPolicies: ["Basic256Sha256"], allowAnonymous: false,
      userManager: { isValidUser: (u, p) => u === "operator" && p === "s3cret" }
    });
    await server.initialize();
    const ns = server.engine.addressSpace.getOwnNamespace();
    ns.addVariable({ organizedBy: server.engine.addressSpace.rootFolder.objects, browseName: "V1", nodeId: "ns=1;s=V1", dataType: "Double",
      value: { get: () => new Variant({ dataType: DataType.Double, value: 42 }) } });
    server.on("request", (req) => seen.push(req.constructor.name));
    await server.start();
    const endpoint = server.getEndpointUrl().replace("localhost", "127.0.0.1");

    const tmpBefore = fs.readdirSync(os.tmpdir()).sort();
    const cfg = opcuaConfig({ WWOS_OPCUA_ENDPOINT: endpoint, WWOS_OPCUA_USER: "operator", ...files });
    const session = await connectNodeOpcua(cfg, { clientCertificateManager: clientCm });
    const [r] = await session.read(["ns=1;s=V1"]);
    assert.deepEqual({ nodeId: r.nodeId, value: r.value, status: r.status }, { nodeId: "ns=1;s=V1", value: 42, status: "Good" });
    await session.close();
    assert.deepEqual(fs.readdirSync(os.tmpdir()).sort(), tmpBefore); // the key and certificate never touch disk

    assert.ok(seen.includes("ReadRequest"));
    assert.deepEqual(seen.filter((n) => /^(Write|Call|CreateSubscription|CreateMonitoredItems|HistoryUpdate|AddNodes|DeleteNodes)/.test(n)), []);
  } finally {
    await server?.shutdown(0);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed connect gives a fixed message and no secret", async (t) => {
  if (!(await has("node-opcua-client"))) return t.skip("node-opcua-client is not installed");
  const cfg = { securityMode: "None", lab: true, endpoint: "opc.tcp://127.0.0.1:1", user: "u", password: "hunter2" };
  await assert.rejects(connectNodeOpcua(cfg), (e) => e.message === "OPC UA connect failed");
});

test("a key that is not PEM is refused with a fixed message, never echoed", async (t) => {
  if (!(await has("node-opcua-client"))) return t.skip("node-opcua-client is not installed");
  const cfg = { securityMode: "SignAndEncrypt", securityPolicy: "Basic256Sha256", endpoint: "opc.tcp://127.0.0.1:1", certificate: Buffer.from("c"), privateKey: Buffer.from("PRIVATE-KEY-BYTES") };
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
