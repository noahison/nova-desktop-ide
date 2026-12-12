import { hasOnlyKeys, hasSingleKey } from "../../core/validation.js";
import { DesktopConfigError } from "../../desktop-data.js";
import { badRequest, HttpError } from "../../infrastructure/http/http-error.js";
import type { DesktopMonitor } from "../../heartbeat/desktop-monitor.js";
import { redactLogLines, writeDiagnosticZip } from "../diagnostics.js";
import { loadLicenseNotice } from "../licenses-notice.js";
import { checkForUpdate } from "../update-check.js";
import { reply, type Route } from "../router.js";
import type { DesktopServices } from "../services.js";

const AUTONOMOUS_CONTROLS = ["/agent/toggle", "/heartbeat/toggle", "/security/self-modification"];

/** `{ completed: true }` is the only accepted body for tour endpoints. */
function assertTourCompletion(body: Record<string, unknown>): void {
  if (!hasSingleKey(body, "completed") || body.completed !== true) throw badRequest("Ungültiger Tour-Status.");
}

export function systemRoutes(s: DesktopServices): Route[] {
  const monitor = (): DesktopMonitor => {
    if (!s.options.desktopMonitor) throw new HttpError(503, "Hintergrundprüfung nicht verfügbar.");
    return s.options.desktopMonitor;
  };

  return [
    { method: "GET", path: "/onboarding", handle: () => ({ completed: s.data.onboardingCompleted() }) },
    { method: "POST", path: "/onboarding", handle: ({ body }) => { assertTourCompletion(body); return s.data.completeOnboarding(); } },
    { method: "GET", path: "/onboarding/pro", handle: () => ({ completed: s.data.proOnboardingCompleted() }) },
    { method: "POST", path: "/onboarding/pro", handle: ({ body }) => { assertTourCompletion(body); return s.data.completeProOnboarding(); } },
    { method: "GET", path: "/sidebar", handle: () => s.data.sidebarPreferences() },
    {
      method: "POST",
      path: "/sidebar",
      handle: ({ body }) => {
        try {
          if (!hasOnlyKeys(body, ["name", "collapsed"])) throw new Error("unknown field");
          return s.data.setSidebarPreference(body.name, body.collapsed);
        } catch { throw badRequest("Seitenleiste konnte nicht gespeichert werden."); }
      },
    },
    { method: "GET", path: "/mode", handle: () => ({ mode: s.data.mode() }) },
    {
      method: "POST",
      path: "/mode",
      handle: ({ body }) => {
        if (!hasSingleKey(body, "mode") || (body.mode !== "simple" && body.mode !== "pro")) throw badRequest("Ungültiger Modus.");
        return { mode: s.data.setMode(body.mode) };
      },
    },
    { method: "GET", path: "/background", handle: () => monitor().status() },
    {
      method: "POST",
      path: "/background",
      handle: ({ body }) => {
        const target = monitor();
        if (!hasSingleKey(body, "active") || typeof body.active !== "boolean") throw badRequest("Ungültiger Status.");
        return target.setActive(body.active);
      },
    },
    { method: "GET", path: "/status", handle: () => s.data.status() },
    { method: "GET", path: "/licenses", handle: () => loadLicenseNotice() },
    { method: "GET", path: "/update", handle: () => checkForUpdate({ current: process.env.NOVA_APP_VERSION || "0.2.1" }) },
    {
      method: "POST",
      path: "/diagnostics/export",
      handle: async () => {
        const snapshot = await s.runtime.snapshot();
        const saved = writeDiagnosticZip({
          dir: s.data.dir,
          version: process.env.NOVA_APP_VERSION || "0.2.1",
          logs: redactLogLines(s.data.logs().map((entry) => `${entry.time} ${entry.message}`)),
          hardware: snapshot.hardware,
          runtimeHealth: snapshot.runtimeHealth,
          colibri: snapshot.colibri,
          engine: snapshot.engine,
          localEngine: snapshot.localEngine,
        });
        return { ...saved, redacted: true };
      },
    },
    { method: "GET", path: "/diagnostics/paths", handle: () => ({ logsDir: s.data.dir, modelsDir: s.runtime.managedModels().root }) },
    { method: "GET", path: "/config", handle: () => s.data.publicConfig() },
    {
      method: "POST",
      path: "/config",
      handle: async ({ body }) => {
        try {
          const previous = await s.data.publicConfig();
          const saved = await s.data.saveConfig(body);
          if (body.localEngine !== undefined && saved.localEngine !== previous.localEngine) {
            await s.runtime.applyLocalEngine(saved.localEngine);
          }
          return saved;
        }
        catch (error) {
          throw badRequest(error instanceof DesktopConfigError ? error.message : "Speichern fehlgeschlagen. Prüfe sichere Schlüsselspeicherung und Einstellungen.");
        }
      },
    },
    { method: "GET", path: "/logs", handle: () => s.data.logs() },
    { method: "GET", path: "/tasks", handle: () => s.data.tasks() },
    { method: "GET", path: "/audit", handle: () => s.data.audit() },
    { method: "GET", path: "/memory", handle: ({ query }) => s.data.memory(query("q") || "") },
    {
      method: "DELETE",
      path: "/memory",
      handle: ({ body }) => {
        if (typeof body.kind !== "string" || typeof body.id !== "string") throw badRequest("Ungültiger Eintrag.");
        const kind = body.kind, id = body.id;
        let deleted: boolean;
        try { deleted = s.data.deleteMemory(kind, id); } catch { throw badRequest("Ungültiger Eintrag."); }
        return reply(deleted ? 200 : 404, { deleted });
      },
    },
    ...AUTONOMOUS_CONTROLS.map((path): Route => ({
      method: "POST",
      path,
      handle: () => {
        s.data.log("Autonomer Steuerbefehl abgelehnt: Sicherheitsvoraussetzungen fehlen.");
        return reply(409, { error: "Nicht verbunden: Wallet-Ausgabenlimit und VM-Ziel fehlen." });
      },
    })),
  ];
}
