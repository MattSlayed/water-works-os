# OPC UA link: network patterns

Water Works OS reads plant values over OPC UA and never writes. The connector only dials out: it opens a connection to an OPC UA server or aggregator and reads values. It opens no port at the plant and accepts nothing inbound. Pick one of the three patterns below.

## 1. Server or aggregator in the plant DMZ

```
 control network          DMZ                    WaterOS
 PLC / SCADA  ---->  OPC UA server /   <----  connector (outbound only)
                     aggregator               opc.tcp :4840
```

The firewall allows outbound `opc.tcp` on port 4840 from WaterOS to that one host. Nothing is allowed inbound to the control network. The OPC UA server in the DMZ is the only thing that talks to the PLCs.

## 2. Data diode or one-way gateway

```
 control network      one-way link        IT side              WaterOS
 PLC / SCADA  ====>  diode / gateway ===> aggregator  <----  connector
                     (no return path)                          (outbound read)
```

The diode pushes values out of the control network, and an aggregator on the IT side holds them. WaterOS reads the aggregator, so no packet can travel back toward the plant. Use this where policy forbids any two-way path.

## 3. WaterOS on-prem in the DMZ

```
 control network         DMZ
 PLC / SCADA  ---->  OPC UA server  <----  WaterOS (on-prem)
```

For sites with no outbound internet, run WaterOS itself in the DMZ. It dials out to the OPC UA server on the same segment and needs no internet path for the link.

## Rules for every pattern

- **Read-only account.** Give the connector a server-side OPC UA user whose role can only read. The code refuses writes, method calls and subscriptions, and the server-side role is a second lock.
- **Pin the server certificate.** Export the OPC UA server's own certificate (PEM or DER), check its fingerprint with the server's owner, and mount it as a file named by `WWOS_OPCUA_SERVER_CERT_FILE`. The connector trusts that one certificate and nothing else: a server that presents any other certificate is refused before the password is sent. With `Sign` or `SignAndEncrypt` the setting is required outside the lab, and an empty file is refused. When the server's certificate is renewed, replace the file and restart. Only a lab (`WWOS_OPCUA_LAB=1`) may leave it unset, and the lab then accepts any server; the console says "lab mode, not for production". The connector also refuses to start with `NODE_OPCUA_AUTO_ACCEPT_CERTS` set unless `WWOS_OPCUA_LAB=1`.
- **Encryption.** Use `SignAndEncrypt`, or `Sign`. `None` is accepted only with `WWOS_OPCUA_LAB=1`, and the console then reads "lab: unencrypted". Never set the lab flag in production.
- **Secrets stay out of the repo.** The client certificate, private key, password and pinned server certificate come from files named in the environment, mounted from Secret Manager in Cloud Run. The private key is handed to the OPC UA library in memory and never written to disk.
- **Node 22.13 or later** (the Docker image runs 22.18). The client library `node-opcua-client` is an optional dependency, pinned at 2.192.0.

Environment variables: `WWOS_OPCUA_ENDPOINT` (`opc.tcp://host:4840`), `WWOS_OPCUA_SECURITY_MODE`, `WWOS_OPCUA_SECURITY_POLICY`, `WWOS_OPCUA_USER`, `WWOS_OPCUA_CERT_FILE`, `WWOS_OPCUA_KEY_FILE`, `WWOS_OPCUA_PASSWORD_FILE`, `WWOS_OPCUA_SERVER_CERT_FILE`, `WWOS_OPCUA_MAP_FILE`, `WWOS_OPCUA_POLL_MS` (default 60000), `WWOS_OPCUA_STALE_AFTER` (default 3 missed intervals), `WWOS_OPCUA_LAB`. The connector asks the server for a session timeout of at least 5 minutes (longer for a slow poll), so the session does not lapse between reads. With no endpoint set, nothing runs and the console says "No OPC UA server configured."

## Gate before live use: the plant clock

Today the plant runs on a replay clock. Live values from a PLC carry wall time. Current values are correct as they stand, but trends and time-to-limit need a real-time plant clock, and until the user decides how the two clocks are joined, treat live OPC UA as current-value only. This is a decision for the user, not a setting.
