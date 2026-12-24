import { hasOnlyKeys } from "../../core/validation.js";
import { CodingAgentError, runCodingAgent } from "../../coding/agent-loop.js";
import { CodingGitError, commitGitWorkspace, diffGitFile, draftCommitMessage, readGitWorkspace } from "../../coding/git-workspace.js";
import { CodingCommandError, inspectWorkspaceCommand, runWorkspaceCommand, type CommandRisk } from "../../coding/terminal.js";
import { collectProjectContext } from "../../coding/project-context.js";
import type { WorkspaceIndexStatus } from "../../memory/workspace-indexer.js";
import { CodingWorkspaceError, createProjectFile, deleteProjectFile, openWorkspace, readCodeFile, renameProjectFile, scanProjectTree, scanWorkspace, writeCodeFile } from "../../coding/workspace.js";
import { badRequest } from "../../infrastructure/http/http-error.js";
import { describeProviderError, problemBody } from "../../infrastructure/llm/provider-errors.js";
import { suggestSkills } from "../../skills/suggestions.js";
import { reply, type Route } from "../router.js";
import { CODING_COMPLETE_OPTIONS, completeText, type DesktopServices } from "../services.js";

const PROVIDER_BUSY = "Eine Anfrage läuft bereits.";
const MESSAGE_SYSTEM = "Schreibe genau eine Git-Commit-Nachricht im Conventional-Commit-Stil. Keine Anführungszeichen, kein Markdown, keine Erklärung. Höchstens 72 Zeichen.";
const workspaceMessage = (error: unknown, fallback: string) => error instanceof CodingWorkspaceError ? error.message : fallback;
const commandMessage = (error: unknown, fallback: string) =>
  error instanceof CodingCommandError || error instanceof CodingGitError || error instanceof CodingWorkspaceError ? error.message : fallback;

function acknowledgedRisk(body: Record<string, unknown>, risk: CommandRisk): CommandRisk | undefined {
  if ("risk" in body && body.risk !== "read" && body.risk !== "test" && body.risk !== "build" && body.risk !== "install") {
    throw badRequest("Unbekannte Freigabe.");
  }
  if (typeof body.risk === "string" && body.risk !== risk) throw badRequest("Die Freigabe passt nicht zum Befehl.");
  if ((risk === "build" || risk === "install") && body.risk !== risk) {
    throw badRequest(risk === "install" ? "Paketinstallationen brauchen eine ausdrückliche Freigabe." : "Builds brauchen eine ausdrückliche Freigabe.");
  }
  return risk === "build" || risk === "install" ? risk : undefined;
}

async function contextPreview(s: DesktopServices, root: string) {
  const paths = s.data.projectContext();
  const preview = await collectProjectContext(root, paths, s.data.dir);
  return { paths, tokens: preview.tokens, budget: preview.budget, files: preview.files, omitted: preview.omitted };
}

function scheduleIndex(s: DesktopServices, root: string): void {
  void s.workspaceIndex().indexWorkspace(root).catch(() => undefined);
}

async function indexStatus(s: DesktopServices): Promise<WorkspaceIndexStatus> {
  const indexer = s.workspaceIndex();
  const stored = s.data.codeWorkspace();
  if (!stored) return indexer.status();
  try {
    const root = await openWorkspace(stored, s.data.dir);
    const status = indexer.status();
    if (status.root !== root || status.state === "idle") {
      scheduleIndex(s, root);
      return { ...status, state: "indexing", root, files: status.root === root ? status.files : 0, chunks: status.root === root ? status.chunks : 0, message: undefined };
    }
    return status;
  } catch (error) {
    return { state: "error", root: null, files: 0, chunks: 0, message: workspaceMessage(error, "Arbeitsordner ungültig.") };
  }
}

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
          const saved = s.data.setCodeWorkspace(root);
          void s.workspaceIndex().indexWorkspace(root).catch(() => undefined);
          return saved;
        } catch (error) { throw badRequest(workspaceMessage(error, "Arbeitsordner abgelehnt.")); }
      },
    },
    {
      method: "GET",
      path: "/code/tree",
      handle: async () => {
        try { return scanProjectTree(await codingRoot(), s.data.dir); }
        catch (error) { throw badRequest(workspaceMessage(error, "Projektordner konnte nicht gelesen werden.")); }
      },
    },
    {
      method: "GET",
      path: "/code/file",
      handle: async ({ query }) => {
        const filePath = query("path") ?? "";
        try { return { path: filePath, content: await readCodeFile(await codingRoot(), filePath, s.data.dir) }; }
        catch (error) { throw badRequest(workspaceMessage(error, "Datei konnte nicht gelesen werden.")); }
      },
    },
    {
      method: "POST",
      path: "/code/file",
      handle: async ({ body }) => {
        if (!hasOnlyKeys(body, ["action", "path", "to", "content", "confirmed"]) || body.confirmed !== true || typeof body.path !== "string") throw badRequest("Bitte die Dateiaktion bestätigen.");
        const action = body.action;
        const filePath = body.path;
        try {
          const root = await codingRoot();
          if (action === "create") {
            if (typeof body.content !== "string") throw badRequest("Dateiinhalt fehlt.");
            const created = await createProjectFile(root, filePath, body.content, s.data.dir);
            scheduleIndex(s, root);
            return created;
          }
          if (action === "write") {
            if (typeof body.content !== "string") throw badRequest("Dateiinhalt fehlt.");
            const written = await writeCodeFile(root, filePath, body.content, s.data.dir);
            scheduleIndex(s, root);
            return { path: filePath, bytes: written.bytes };
          }
          if (action === "rename") {
            if (typeof body.to !== "string") throw badRequest("Neuer Name fehlt.");
            const renamed = await renameProjectFile(root, filePath, body.to, s.data.dir);
            scheduleIndex(s, root);
            return renamed;
          }
          if (action === "delete") {
            const deleted = await deleteProjectFile(root, filePath, s.data.dir);
            scheduleIndex(s, root);
            return deleted;
          }
          throw badRequest("Unbekannte Dateiaktion.");
        } catch (error) {
          if (error instanceof CodingWorkspaceError) throw badRequest(error.message);
          throw error;
        }
      },
    },
    {
      method: "GET",
      path: "/code/context",
      handle: async () => {
        try { return contextPreview(s, await codingRoot()); }
        catch (error) { throw badRequest(workspaceMessage(error, "Projektkontext konnte nicht gelesen werden.")); }
      },
    },
    {
      method: "POST",
      path: "/code/context",
      handle: async ({ body }) => {
        if (!hasOnlyKeys(body, ["paths", "confirmed"]) || body.confirmed !== true || !Array.isArray(body.paths)) throw badRequest("Bitte die Kontextauswahl bestätigen.");
        try {
          s.data.setProjectContext(body.paths);
          return contextPreview(s, await codingRoot());
        } catch (error) { throw badRequest(workspaceMessage(error, "Kontextauswahl abgelehnt.")); }
      },
    },
    {
      method: "GET",
      path: "/code/index",
      handle: async () => indexStatus(s),
    },
    {
      method: "GET",
      path: "/code/rag",
      handle: () => ({ enabled: s.data.workspaceRag() }),
    },
    {
      method: "POST",
      path: "/code/rag",
      handle: ({ body }) => {
        if (!hasOnlyKeys(body, ["enabled"]) || typeof body.enabled !== "boolean") throw badRequest("Ungültige Smart-RAG-Einstellung.");
        return { enabled: s.data.setWorkspaceRag(body.enabled) };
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
      path: "/code/plan",
      handle: async ({ body }) => {
        if (!hasOnlyKeys(body, ["command"]) || typeof body.command !== "string") throw badRequest("Ungültiger Befehl.");
        try {
          const inspected = await inspectWorkspaceCommand(await codingRoot(), body.command, s.data.dir);
          return { command: inspected.command, risk: inspected.risk };
        } catch (error) {
          throw badRequest(commandMessage(error, "Befehl abgelehnt."));
        }
      },
    },
    {
      method: "POST",
      path: "/code/exec",
      handle: ({ body }) => {
        if (!hasOnlyKeys(body, ["command", "confirmed", "risk"]) || body.confirmed !== true || typeof body.command !== "string") throw badRequest("Bitte den Befehl bestätigen.");
        const command = body.command;
        return s.requests.run(PROVIDER_BUSY, async () => {
          try {
            const root = await codingRoot();
            const inspected = await inspectWorkspaceCommand(root, command, s.data.dir);
            const risk = acknowledgedRisk(body, inspected.risk);
            const result = await (s.options.runCommand ?? runWorkspaceCommand)(root, inspected.argv, { dataDir: s.data.dir, risk });
            s.data.log(`Code-Agent: ${result.command} (${inspected.risk}) beendet (${result.exitCode}).`);
            return { ...result, risk: inspected.risk };
          } catch (error) {
            throw badRequest(commandMessage(error, "Befehl abgelehnt."));
          }
        });
      },
    },
    {
      method: "GET",
      path: "/code/git",
      handle: async () => {
        try { return await readGitWorkspace(await codingRoot(), { dataDir: s.data.dir }); }
        catch (error) { throw badRequest(commandMessage(error, "Git-Status konnte nicht gelesen werden.")); }
      },
    },
    {
      method: "GET",
      path: "/code/git/diff",
      handle: async ({ query }) => {
        const relative = query("path") ?? "";
        try { return await diffGitFile(await codingRoot(), relative, { dataDir: s.data.dir }); }
        catch (error) { throw badRequest(commandMessage(error, "Diff konnte nicht gelesen werden.")); }
      },
    },
    {
      method: "POST",
      path: "/code/git/message",
      handle: ({ body }) => {
        if (!hasOnlyKeys(body, ["confirmed"]) || body.confirmed !== true) throw badRequest("Bitte die Commit-Nachricht bestätigen.");
        return s.requests.run(PROVIDER_BUSY, async () => {
          try {
            const snapshot = await readGitWorkspace(await codingRoot(), { dataDir: s.data.dir });
            if (!snapshot.available) throw new CodingGitError("Dieser Ordner ist kein Git-Repository.");
            const draft = draftCommitMessage(snapshot.files);
            if (!draft) throw new CodingGitError("Keine Änderungen zum Committen.");
            try {
              const complete = s.options.codeCompleter ?? (async (system: string, user: string) => completeText(await s.session().open(), system, user, CODING_COMPLETE_OPTIONS));
              const listed = snapshot.files.map((file) => `${file.status} ${file.path}`).join("\n");
              const raw = await complete(MESSAGE_SYSTEM, `Branch: ${snapshot.branch}\nDateien:\n${listed}`);
              const line = raw.trim().split(/\r?\n/).map((item) => item.trim()).find(Boolean) ?? "";
              const cleaned = line.replace(/^["'`]+|["'`]+$/g, "");
              if (cleaned && cleaned.length <= 100 && !cleaned.startsWith("-") && !/[\0\r\n;&|`$<>^%!\\]/.test(cleaned)) {
                return { message: cleaned, source: "model" as const };
              }
            } catch { /* the local draft still describes the change */ }
            return { message: draft, source: "draft" as const };
          } catch (error) {
            throw badRequest(commandMessage(error, "Commit-Nachricht konnte nicht erzeugt werden."));
          }
        });
      },
    },
    {
      method: "POST",
      path: "/code/git/commit",
      handle: ({ body }) => {
        if (!hasOnlyKeys(body, ["message", "confirmed"]) || body.confirmed !== true || typeof body.message !== "string") throw badRequest("Bitte den Commit bestätigen.");
        const message = body.message;
        return s.requests.run(PROVIDER_BUSY, async () => {
          try {
            const result = await commitGitWorkspace(await codingRoot(), message, undefined, { dataDir: s.data.dir });
            s.data.log(`Code-Agent: Commit ${result.hash} angelegt.`);
            return result;
          } catch (error) {
            throw badRequest(commandMessage(error, "Commit abgelehnt."));
          }
        });
      },
    },
    {
      method: "POST",
      path: "/code/run",
      handle: ({ body }) => {
        if (!hasOnlyKeys(body, ["task", "confirmed", "allowCommit"]) || body.confirmed !== true || typeof body.task !== "string" || !body.task.trim() || body.task.length > 4000) throw badRequest("Bitte die Aufgabe bestätigen.");
        if ("allowCommit" in body && typeof body.allowCommit !== "boolean") throw badRequest("Bitte die Aufgabe bestätigen.");
        const task = body.task;
        const allowCommit = body.allowCommit === true;
        return s.requests.run(PROVIDER_BUSY, async () => {
          const session = s.session();
          try {
            const result = await runCodingAgent({
              task,
              root: await codingRoot(),
              dataDir: s.data.dir,
              allowCommit,
              runCommand: s.options.runCommand,
              complete: s.options.codeCompleter ?? (async (system, user) => completeText(await session.open(), system, user, CODING_COMPLETE_OPTIONS)),
            });
            s.data.log(result.finished ? "Code-Agent: Aufgabe abgeschlossen." : "Code-Agent: Schrittlimit erreicht.");
            return result;
          } catch (error) {
            if (error instanceof CodingWorkspaceError || error instanceof CodingAgentError || error instanceof CodingCommandError || error instanceof CodingGitError) {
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
