import { hasOnlyKeys, hasSingleKey, resolveModel } from "../../core/validation.js";
import { generateWorkflowFromPrompt, WorkflowPlanError } from "../../desktop-workflow-generator.js";
import { badRequest } from "../../infrastructure/http/http-error.js";
import { describeProviderError, problemBody, type ProviderProblem } from "../../infrastructure/llm/provider-errors.js";
import { reply, type Route } from "../router.js";
import { completeText, type DesktopServices } from "../services.js";

const messageOf = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

export function workflowRoutes(s: DesktopServices): Route[] {
  return [
    { method: "GET", path: "/workflows", handle: () => s.data.workflows() },
    {
      method: "POST",
      path: "/workflows",
      handle: ({ body }) => {
        try { return s.data.saveWorkflow(body); } catch { throw badRequest("Ungültiger Workflow."); }
      },
    },
    { method: "GET", path: "/workflows/schedule", handle: () => s.scheduler.status() },
    {
      method: "POST",
      path: "/workflows/schedule/limit",
      handle: ({ body }) => {
        if (!hasOnlyKeys(body, ["limit", "confirmed"]) || body.confirmed !== true) throw badRequest("Bitte das Tageslimit bestätigen.");
        try { return s.scheduler.setLimit(body.limit); } catch (error) { throw badRequest(messageOf(error, "Ungültiges Tageslimit.")); }
      },
    },
    {
      method: "POST",
      path: "/workflows/schedule",
      handle: ({ body }) => {
        const { confirmed, ...setting } = body;
        // Enabling a background schedule requires explicit consent in the same request.
        if (setting.enabled === true && confirmed !== true) throw badRequest("Bitte den Hintergrundstart bestätigen.");
        if (confirmed !== undefined && typeof confirmed !== "boolean") throw badRequest("Ungültige Bestätigung.");
        try { return s.scheduler.setSchedule(setting); } catch (error) { throw badRequest(messageOf(error, "Ungültiger Zeitplan.")); }
      },
    },
    {
      method: "POST",
      path: "/workflows/run",
      handle: ({ body }) => {
        if (!hasOnlyKeys(body, ["id", "input"])) throw badRequest("Ungültiger Workflow-Start.");
        try { return reply(202, s.workflows.start(body.id, body.input)); }
        catch (error) { throw badRequest(messageOf(error, "Workflow konnte nicht gestartet werden.")); }
      },
    },
    {
      method: "GET",
      path: "/workflows/run",
      handle: ({ query }) => s.workflows.get(query("id") || "") ?? reply(404, { error: "Workflow-Lauf nicht gefunden." }),
    },
    {
      method: "POST",
      path: "/workflows/generate",
      handle: ({ body }) => {
        if (!hasSingleKey(body, "prompt") || typeof body.prompt !== "string") throw badRequest("Bitte beschreibe die Routine in einem Text.");
        const prompt = body.prompt;
        return s.requests.run("Eine Anfrage läuft bereits.", async () => {
          const session = s.session();
          try {
            const config = await session.config();
            const model = resolveModel(config.model, process.env);
            const provider = s.providerFactory(config);
            const built = await generateWorkflowFromPrompt(prompt, model, (system, user) => completeText(provider, system, user));
            const saved = s.data.saveWorkflow({ name: built.name, graph: built.graph });
            const status = built.schedule ? s.scheduler.setSchedule({ id: saved.id, enabled: false, interval: built.schedule.interval, dailyTime: built.schedule.dailyTime, input: built.schedule.input }) : null;
            const schedule = status?.schedules.find((item) => item.workflowId === saved.id) ?? null;
            if (schedule?.scheduleEnabled) throw new Error("Zeitplan darf nicht automatisch aktiv werden.");
            s.data.log("Workflow aus Beschreibung gespeichert.");
            return { id: saved.id, name: saved.name, description: built.description, graph: saved.graph, schedule, executed: false };
          } catch (error) {
            const problem: ProviderProblem = error instanceof WorkflowPlanError ? { code: "invalid_plan", message: error.message } : describeProviderError(error, session.secret);
            return reply(problem.code === "invalid_plan" || problem.code === "missing_key" ? 400 : 500, problemBody(problem));
          }
        });
      },
    },
  ];
}
