// The real OPC UA client behind the gateway's raw session. It only connects, creates a session, reads attribute Value and closes.
// node-opcua-client and node-opcua-common are optionalDependencies, so they are imported lazily and a missing install fails with one clear message.
// Security settings come from cfg only; the one extra option is a certificate manager, which decides which server certificates are trusted.
// The client key and certificate go to the library from memory (certificateKeyPairProvider): nothing is written to disk.
// Without a manager from the caller, an in-memory trust store trusts only the pinned server certificate (cfg.serverCertificate);
// a lab with no pin accepts any server. The library's own default store would accept any server, so it is never left to choose.

const PEM = /^-----BEGIN [A-Z ]+-----/;
const AUTO_ACCEPT = new Set(["true", "1", "yes", "on"]);
const OWN = new Set(["no user and not lab mode", "no pinned server certificate and not lab mode"]); // fixed texts, safe to pass on

export async function connectNodeOpcua(cfg, { clientCertificateManager } = {}) {
  // the library would trust any server certificate with this set: only a lab may run like that
  if (AUTO_ACCEPT.has(String(process.env.NODE_OPCUA_AUTO_ACCEPT_CERTS ?? "").toLowerCase()) && !cfg.lab) {
    throw new Error("OPC UA connect refused: NODE_OPCUA_AUTO_ACCEPT_CERTS is set outside lab mode");
  }
  let lib, common;
  try { [lib, common] = await Promise.all([import("node-opcua-client"), import("node-opcua-common")]); }
  catch { throw new Error("OPC UA client not installed (decision D1)"); }
  const { OPCUAClient, MessageSecurityMode, SecurityPolicy, UserTokenType, AttributeIds, crypto_utils } = lib;

  let client, session;
  try {
    const none = cfg.securityMode === "None";
    const der = (buf) => (PEM.test(buf.toString("latin1")) ? crypto_utils.convertPEMtoDER(buf.toString("latin1")) : Buffer.from(buf));
    let provider, trust = clientCertificateManager;
    if (!none) {
      // config refuses this too; checked here before any key is touched
      if (!trust && !cfg.serverCertificate && !cfg.lab) throw new Error("no pinned server certificate and not lab mode");
      const key = cfg.privateKey.toString("utf8");
      // shortcut: PEM keys only (certificates may be PEM or DER); upgrade if a site hands over DER keys
      if (!PEM.test(key)) throw new Error("key is not PEM");
      provider = new common.InMemoryCertificateKeyPairProvider([der(cfg.certificate)], crypto_utils.makePrivateKeyFromPem(key));
      if (!trust) {
        trust = new common.InMemoryCertificateStore({ autoAcceptUnknown: !cfg.serverCertificate });
        // shortcut: one certificate, matched by thumbprint against the one the server sends; upgrade if a site serves a chain
        if (cfg.serverCertificate) await trust.trustCertificate(der(cfg.serverCertificate));
      }
    }
    client = OPCUAClient.create({
      securityMode: MessageSecurityMode[cfg.securityMode],
      securityPolicy: none ? SecurityPolicy.None : SecurityPolicy[cfg.securityPolicy],
      ...(provider && { certificateKeyPairProvider: provider }),
      ...(trust && { clientCertificateManager: trust }),
      // the session outlives a poll gap and the stale window, so a server never drops it between reads
      requestedSessionTimeout: Math.max(300000, cfg.pollMs * ((cfg.staleAfter ?? 3) + 1) || 0),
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
    // library errors can quote paths, endpoints or key material; callers get a fixed message
    throw new Error(OWN.has(err?.message) ? err.message : "OPC UA connect failed");
  }

  return {
    async read(nodeIds) {
      let values;
      try { values = await session.read(nodeIds.map((nodeId) => ({ nodeId, attributeId: AttributeIds.Value }))); }
      catch { throw new Error("OPC UA read failed"); }
      return values.map((dv, i) => ({
        nodeId: nodeIds[i],
        value: dv.value?.value ?? null,
        status: dv.statusCode?.isGood?.() ? "Good" : dv.statusCode?.isBad?.() ? "Bad" : "Uncertain",
        sourceTimestamp: (dv.sourceTimestamp ?? new Date()).toISOString()
      }));
    },
    async close() {
      try { await session.close(); } catch { throw new Error("OPC UA close failed"); }
      finally { await client.disconnect().catch(() => {}); }
    }
  };
}
