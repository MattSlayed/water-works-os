// Capture media bytes, stored in South Africa by content hash (floor story design §3, ruling 3): a local folder outside
// data/, git-ignored. The KG holds only a Media record (no bytes, no URL); bytes never reach SSE, the state file or a
// client except through the raw route's contributor-and-verifier check.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export const MEDIA_TYPES = ["audio/wav", "audio/mpeg", "audio/ogg", "audio/webm", "audio/mp4", "image/jpeg", "image/png", "application/pdf"];
export const MAX_MEDIA_BYTES = 25e6;

const fail = (status, msg) => Object.assign(new Error(msg), { status });
const SHA = /^[0-9a-f]{64}$/;

export function createMediaStore({ dir = process.env.WWOS_MEDIA_DIR || "media" } = {}) {
  const file = (sha) => (SHA.test(String(sha)) ? path.join(dir, sha) : null);
  function put({ contentType, contentBase64 } = {}) {
    if (!MEDIA_TYPES.includes(contentType)) throw fail(415, `media must be one of ${MEDIA_TYPES.join(", ")}`);
    const b64 = String(contentBase64 ?? "");
    // checked before decoding: Buffer.from silently skips what is not base64
    if (!b64 || b64.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) throw fail(400, "contentBase64 must be base64");
    if (b64.length * 0.75 > MAX_MEDIA_BYTES + 2) throw fail(413, `media is limited to ${MAX_MEDIA_BYTES / 1e6} MB`);
    const bytes = Buffer.from(b64, "base64");
    if (bytes.length > MAX_MEDIA_BYTES) throw fail(413, `media is limited to ${MAX_MEDIA_BYTES / 1e6} MB`);
    const sha = createHash("sha256").update(bytes).digest("hex"), f = file(sha);
    if (!fs.existsSync(f)) {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${f}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, f);
    }
    return { sha, size: bytes.length };
  }
  const read = (sha) => { const f = file(sha); try { return f ? fs.readFileSync(f) : null; } catch { return null; } };
  const remove = (sha) => { const f = file(sha); if (f) fs.rmSync(f, { force: true }); };
  return { put, read, remove, dir };
}
