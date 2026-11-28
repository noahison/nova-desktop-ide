import { hasOnlyKeys } from "../../core/validation.js";
import { CodingAgentError, runCodingAgent } from "../../coding/agent-loop.js";
import { CodingCommandError, parseDevCommand, runWorkspaceCommand } from "../../coding/terminal.js";
import { CodingWorkspaceError, openWorkspace, scanWorkspace } from "../../coding/workspace.js";
import { badRequest } from "../../infrastructure/http/http-error.js";
import { describeProviderError, problemBody } from "../../infrastructure/llm/provider-errors.js";
import { suggestSkills } from "../../skills/suggestions.js";
import { reply, type Route } from "../router.js";
import { completeText, type DesktopServices } from "../services.js";

const PROVIDER_BUSY = "Eine Anfrage läuft bereits.";
const workspaceMessage = (error: unknown, fallback: string) => error instanceof CodingWorkspaceError ? error.message : fallback;

export function codeRoutes(s: DesktopServices): Route[] {
  async function codingRoot(): Promise<string> {
    const stored = s.data.codeWorkspace();
    if (!stored) throw new CodingWorkspaceError("Bitte zuerst einen Arbeitsordner festlegen.", "invalid");
    return openWorkspace(stored, s.data.dir);
  }

  return [
    {
      method: "GET",
      path: "/skills/suggestions",
      handle: async ({ query }) => {
        const text = query("text") ?? "";
        if (text.length > 4000 || text.includes("\0")) throw badRequest("Ungültige Vorschlagsanfrage.");
        let paths: string[] = [];
        const stored = s.data.codeWorkspace();
        if (stored) {
          try { paths = (await scanWorkspace(await openWorkspace(stored, s.data.dir), "", s.data.dir)).map((file) => file.path); }
          catch { paths = []; }
        }
        return { suggestions: suggestSkills({ text, paths }) };
      },
    },
    {
      method: "GET",
      path: "/code/workspace",
      handle: async () => {
        const stored = s.data.codeWorkspace();
        if (!stored) return { root: null };
        try { return { root: await openWorkspace(stored, s.data.dir) }; }
        catch (error) { return { root: null, error: workspaceMessage(error, "Arbeitsordner ungültig.") }; }
      },
    },
    {
      method: "POST",
      path: "/code/workspace",
      handle: async ({ body }) => {
        if (!hasOnlyKeys(body, ["root", "confirmed"]) || body.confirmed !== true || typeof body.root !== "string") throw badRequest("Bitte den Arbeitsordner bestätigen.");
        try {
          const root = await openWorkspace(body.root, s.data.dir);
          s.data.log("Code-Agent: Arbeitsordner festgelegt.");
          return s.data.setCodeWorkspace(root);
        } catch (error) { throw badRequest(workspaceMessage(error, "Arbeitsordner abgelehnt.")); }
      },
    },
    {
      method: "GET",
      path: "/code/scan",
      handle: async ({ query }) => {
        try { return { files: await scanWorkspace(await codingRoot(), query("q") || "", s.data.dir) }; }
        catch (error) { throw badRequest(workspaceMessage(error, "Arbeitsordner konnte nicht gelesen werden.")); }
      },
    },
    {
      method: "POST",
      path: "/code/exec",
      handle: ({ body }) => {
        if (!hasOnlyKeys(body, ["command", "confirmed"]) || body.confirmed !== true || typeof body.command !== "string") throw badRequest("Bitte den Befehl bestätigen.");
        const command = body.command;
        return s.requests.run(PROVIDER_BUSY, async () => {
          try {
            const argv = parseDevCommand(command);
            const result = await (s.options.runCommand ?? runWorkspaceCommand)(await codingRoot(), argv, { dataDir: s.data.dir });
            s.data.log(`Code-Agent: ${result.command} beendet (${result.exitCode}).`);
            return result;
          } catch (error) {
            throw badRequest(error instanceof CodingCommandError || error instanceof CodingWorkspaceError ? error.message : "Befehl abgelehnt.");
          }
        });
      },
    },
    {
      method: "POST",
      path: "/code/run",
      handle: ({ body }) => {
        if (!hasOnlyKeys(body, ["task", "confirmed"]) || body.confirmed !== true || typeof body.task !== "string" || !body.task.trim() || body.task.length > 4000) throw badRequest("Bitte die Aufgabe bestätigen.");
        const task = body.task;
        return s.requests.run(PROVIDER_BUSY, async () => {
          const session = s.session();
          try {
            const result = await runCodingAgent({
              task,
              root: await codingRoot(),
              dataDir: s.data.dir,
              runCommand: s.options.runCommand,
              complete: s.options.codeCompleter ?? (async (system, user) => completeText(await session.open(), system, user)),
            });
            s.data.log(result.finished ? "Code-Agent: Aufgabe abgeschlossen." : "Code-Agent: Schrittlimit erreicht.");
            return result;
          } catch (error) {
            if (error instanceof CodingWorkspaceError || error instanceof CodingAgentError || error instanceof CodingCommandError) {
              return reply(400, { error: error.message, code: "coding_error" });
            }
            const problem = describeProviderError(error, session.secret);
            s.data.log(problem.message);
            return reply(500, problemBody(problem));
          }
        });
      },
    },
  ];
}
