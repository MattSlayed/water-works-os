// The real OPC UA client behind the gateway's raw session. It only connects, creates a session, reads attribute Value and closes.
// node-opcua-client is an optionalDependency, so it is imported lazily and a missing install fails with one clear message.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// node-opcua wants key and certificate as file paths. They go to a private temp folder (0700, files 0600) that is deleted on close.
// Security settings come from cfg only; the one extra option is a certificate manager, which decides which server certificates are trusted.
export async function connectNodeOpcua(cfg, { clientCertificateManager } = {}) {
  let lib;
  try { lib = await import("node-opcua-client"); }
  catch { throw new Error("OPC UA client not installed (decision D1)"); }
  const { OPCUAClient, MessageSecurityMode, SecurityPolicy, UserTokenType, AttributeIds } = lib;

  let dir, client, session;
  const cleanup = () => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = undefined; };
  try {
    const none = cfg.securityMode === "None";
    const files = {};
    if (!none) {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "wwos-opcua-"));
      fs.chmodSync(dir, 0o700);
      for (const [key, name, buf] of [["certificateFile", "cert", cfg.certificate], ["privateKeyFile", "key", cfg.privateKey]]) {
        files[key] = path.join(dir, name);
        fs.writeFileSync(files[key], buf, { mode: 0o600 });
      }
    }
    client = OPCUAClient.create({
      securityMode: MessageSecurityMode[cfg.securityMode],
      securityPolicy: none ? SecurityPolicy.None : SecurityPolicy[cfg.securityPolicy],
      ...files,
      ...(clientCertificateManager && { clientCertificateManager }),
      endpointMustExist: true,
      connectionStrategy: { maxRetry: 0 } // retries are the gateway's job
    });
    await client.connect(cfg.endpoint);
    // anonymous only in lab mode; config already refuses a user without a password
    const identity = cfg.user ? { type: UserTokenType.UserName, userName: cfg.user, password: cfg.password } : cfg.lab ? { type: UserTokenType.Anonymous } : null;
    if (!identity) throw new Error("no user and not lab mode");
    session = await client.createSession(identity);
  } catch (err) {
    await client?.disconnect().catch(() => {});
    cleanup();
    // library errors can quote paths or endpoints; callers get a fixed message
    throw new Error(err?.message === "no user and not lab mode" ? err.message : "OPC UA connect failed");
  }

  return {
    async read(nodeIds) {
      const values = await session.read(nodeIds.map((nodeId) => ({ nodeId, attributeId: AttributeIds.Value })));
      return values.map((dv, i) => ({
        nodeId: nodeIds[i],
        value: dv.value?.value ?? null,
        status: dv.statusCode?.isGood?.() ? "Good" : dv.statusCode?.isBad?.() ? "Bad" : "Uncertain",
        sourceTimestamp: (dv.sourceTimestamp ?? new Date()).toISOString()
      }));
    },
    async close() {
      try { await session.close(); } finally {
        try { await client.disconnect(); } finally { cleanup(); }
      }
    }
  };
}
