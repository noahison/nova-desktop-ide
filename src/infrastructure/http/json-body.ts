import type http from "node:http";
import { isPlainObject } from "../../core/validation.js";
import { HttpError } from "./http-error.js";

export const DEFAULT_JSON_BODY_LIMIT = 16_384;

/**
 * Reads a JSON object body with a hard byte limit.
 *
 * On overflow the stream is paused rather than destroyed so the 413 response
 * still reaches the client; a client that disconnects mid-body rejects the
 * promise instead of leaving it pending.
 */
export function readJsonObject(req: http.IncomingMessage, maxBytes = DEFAULT_JSON_BODY_LIMIT): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const cleanup = () => {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onAbort);
      req.off("close", onAbort);
    };
    const fail = (error: HttpError) => {
      if (settled) return;
      settled = true;
      cleanup();
      req.pause();
      reject(error);
    };
    function onData(chunk: Buffer | string) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > maxBytes) { fail(new HttpError(413, "Anfrage zu groß.")); return; }
      chunks.push(bytes);
    }
    function onEnd() {
      if (settled) return;
      settled = true;
      cleanup();
      let parsed: unknown;
      try { parsed = JSON.parse(Buffer.concat(chunks, size).toString("utf8")); }
      catch { reject(new HttpError(400, "Ungültige Anfrage.")); return; }
      if (isPlainObject(parsed)) resolve(parsed);
      else reject(new HttpError(400, "Ungültige Anfrage."));
    }
    function onAbort() { fail(new HttpError(400, "Ungültige Anfrage.")); }
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onAbort);
    req.on("close", onAbort);
  });
}
