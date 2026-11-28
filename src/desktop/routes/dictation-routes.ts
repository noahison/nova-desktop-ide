import { dictationCapability, dictationHttpStatus, LocalDictationError, parseLocalTranscriptRequest } from "../../desktop-dictation.js";
import { HttpError } from "../../infrastructure/http/http-error.js";
import { reply, type Route } from "../router.js";
import type { DesktopServices } from "../services.js";

const MAX_TRANSCRIPT_CHARS = 4000;

export function dictationRoutes(s: DesktopServices): Route[] {
  return [
    { method: "GET", path: "/dictation", handle: () => dictationCapability(s.dictation) },
    {
      method: "POST",
      path: "/dictation/transcribe",
      bodyLimit: 1_500_000,
      handle: ({ body }) => {
        if (s.transcriptions.busy) throw new HttpError(409, "Eine lokale Transkription läuft bereits.", { code: "busy" });
        return s.transcriptions.run("", async () => {
          try {
            const request = parseLocalTranscriptRequest(body);
            if (!s.dictation.available()) {
              const status = s.dictation.describe();
              return reply(501, { error: status.reason, code: "not_configured", ...(status.issue ? { issue: status.issue } : {}) });
            }
            const text = (await s.dictation.transcribe(request)).replace(/\s+/g, " ").trim();
            if (!text) throw new LocalDictationError("failed", "Keine Sprache erkannt.");
            return { text: text.slice(0, MAX_TRANSCRIPT_CHARS) };
          } catch (error) {
            const problem = error instanceof LocalDictationError ? error : new LocalDictationError("failed", "Lokale Transkription fehlgeschlagen.");
            return reply(dictationHttpStatus(problem.code), { error: problem.message, code: problem.code });
          }
        });
      },
    },
  ];
}
