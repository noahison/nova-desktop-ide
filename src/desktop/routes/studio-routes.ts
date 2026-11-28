import { hasOnlyKeys, hasSingleKey, isModelId } from "../../core/validation.js";
import { badRequest, notFound } from "../../infrastructure/http/http-error.js";
import { describeProviderError, problemBody } from "../../infrastructure/llm/provider-errors.js";
import { reply, type Route } from "../router.js";
import { SYSTEM_PROMPT, type DesktopServices } from "../services.js";

/** Runs `operation` and maps any failure to a fixed 400 message (inputs are validated inside the repositories). */
function orBadRequest<T>(message: string, operation: () => T): T {
  try { return operation(); } catch { throw badRequest(message); }
}

function isPromptTest(body: Record<string, unknown>): body is Record<string, unknown> & { id: string; version: number; input: string; model: string } {
  return hasOnlyKeys(body, ["id", "version", "input", "model"])
    && typeof body.id === "string"
    && typeof body.version === "number" && Number.isInteger(body.version)
    && typeof body.input === "string" && body.input.trim().length > 0 && body.input.length <= 4000
    && isModelId(body.model);
}

export function studioRoutes(s: DesktopServices): Route[] {
  return [
    { method: "GET", path: "/documents", handle: ({ query }) => s.data.documents(query("q") || "") },
    { method: "POST", path: "/documents", handle: ({ body }) => orBadRequest("Ungültiges Dokument.", () => s.data.saveDocument(body)) },
    {
      method: "DELETE",
      path: "/documents",
      handle: ({ body }) => {
        if (!hasSingleKey(body, "id") || typeof body.id !== "string") throw badRequest("Ungültiges Dokument.");
        const id = body.id;
        const deleted = orBadRequest("Ungültiges Dokument.", () => s.data.deleteDocument(id));
        return reply(deleted ? 200 : 404, { deleted });
      },
    },
    { method: "GET", path: "/prompts", handle: () => s.data.prompts() },
    { method: "POST", path: "/prompts", handle: ({ body }) => orBadRequest("Ungültiger Prompt.", () => s.data.savePrompt(body)) },
    {
      method: "POST",
      path: "/prompts/test",
      handle: ({ body }) => {
        if (!isPromptTest(body)) throw badRequest("Ungültiger Prompt-Test.");
        const version = s.data.promptVersion(body.id, body.version);
        if (!version) throw notFound("Prompt-Version nicht gefunden.");
        return s.requests.run("Eine Anfrage läuft bereits.", async () => {
          const session = s.session();
          try {
            const provider = await session.open(body.model);
            const started = performance.now();
            const result = await provider.complete([{ role: "system", content: `${SYSTEM_PROMPT}\n\nTest-Prompt:\n${version.body}` }, { role: "user", content: body.input.trim() }], []);
            const durationMs = Math.round(performance.now() - started);
            s.data.log("Prompt-Test abgeschlossen.");
            return {
              answer: result.completion.choices[0]?.message.content || "Keine Textantwort erhalten.",
              model: provider.model,
              durationMs,
              usage: result.completion.usage ?? null,
              estimatedTokensCharged: result.tokensChargedToRun,
              estimatedMonthlySpendUsd: result.estimatedMonthlySpendUsd,
            };
          } catch (error) {
            const problem = describeProviderError(error, session.secret);
            s.data.log(problem.message);
            return reply(500, problemBody(problem));
          }
        });
      },
    },
    { method: "GET", path: "/approvals", handle: () => s.data.approvals() },
    { method: "POST", path: "/approvals", handle: ({ body }) => orBadRequest("Ungültige Freigabeanfrage.", () => s.data.createApproval(body)) },
    { method: "POST", path: "/approvals/decision", handle: ({ body }) => orBadRequest("Freigabe nicht offen oder ungültig.", () => s.data.decideApproval(body)) },
    { method: "GET", path: "/skills/quarantine", handle: () => s.data.quarantinedSkills() },
    {
      method: "POST",
      path: "/skills/propose",
      handle: ({ body }) => {
        if (!hasSingleKey(body, "id") || typeof body.id !== "string") throw badRequest("Ungültige Skill-ID.");
        const id = body.id;
        return orBadRequest("Skill konnte nicht zur Freigabe vorgeschlagen werden.", () => s.data.proposeSkill(id));
      },
    },
  ];
}
