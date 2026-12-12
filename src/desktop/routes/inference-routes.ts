import { BYOK_PRESETS, InferenceRuntimeError, isByokProvider, isGpuPreference, isInferenceMode } from "../../core/inference-runtime.js";
import { isSafeModelDirectory } from "../../infrastructure/inference/model-library.js";
import { hasOnlyKeys, hasSingleKey } from "../../core/validation.js";
import { DesktopConfigError } from "../../desktop-data.js";
import { badRequest, conflict } from "../../infrastructure/http/http-error.js";
import type { Route } from "../router.js";
import type { DesktopServices } from "../services.js";

export function inferenceRoutes(s: DesktopServices): Route[] {
  return [
    { method: "GET", path: "/inference", handle: () => s.runtime.snapshot() },
    {
      method: "POST",
      path: "/inference/mode",
      handle: async ({ body }) => {
        if (!hasSingleKey(body, "mode") || !isInferenceMode(body.mode)) throw badRequest("Ungültiger Betriebsmodus.");
        try {
          await s.runtime.setMode(body.mode);
          return s.runtime.snapshot();
        } catch (error) {
          if (error instanceof InferenceRuntimeError && error.code === "session_locked") throw conflict(error.message, { code: error.code });
          throw badRequest("Ungültiger Betriebsmodus.");
        }
      },
    },
    {
      method: "POST",
      path: "/inference/setup",
      handle: async ({ body }) => {
        if (!hasSingleKey(body, "action") || (body.action !== "start" && body.action !== "cancel")) throw badRequest("Ungültige Modellaktion.");
        if (body.action === "cancel") await s.runtime.cancelDownload();
        else await s.runtime.startDownload();
        return s.runtime.snapshot();
      },
    },
    {
      method: "POST",
      path: "/inference/setup-choice",
      handle: async ({ body }) => {
        if (!hasSingleKey(body, "choice") || (body.choice !== "install" && body.choice !== "later" && body.choice !== "decline" && body.choice !== "prompt")) {
          throw badRequest("Ungültige Einrichtungswahl.");
        }
        try {
          await s.runtime.chooseSetup(body.choice);
          return s.runtime.snapshot();
        } catch (error) {
          if (error instanceof InferenceRuntimeError && error.code === "session_locked") throw conflict(error.message, { code: error.code });
          throw badRequest("Ungültige Einrichtungswahl.");
        }
      },
    },
    { method: "GET", path: "/inference/monitor", handle: () => s.runtime.monitor() },
    {
      method: "POST",
      path: "/inference/gpu",
      handle: async ({ body }) => {
        if (!hasSingleKey(body, "preference") || !isGpuPreference(body.preference)) throw badRequest("Ungültige GPU-Einstellung.");
        try {
          await s.runtime.setGpuPreference(body.preference);
          return s.runtime.snapshot();
        } catch (error) {
          if (error instanceof InferenceRuntimeError && error.code === "session_locked") throw conflict(error.message, { code: error.code });
          throw badRequest("Ungültige GPU-Einstellung.");
        }
      },
    },
    { method: "GET", path: "/inference/models/suggestions", handle: () => ({ models: s.runtime.suggestions() }) },
    { method: "GET", path: "/inference/models/files", handle: () => s.runtime.managedModels() },
    {
      method: "DELETE",
      path: "/inference/models/files",
      handle: ({ body }) => {
        if (!hasSingleKey(body, "id") || typeof body.id !== "string" || body.id.length > 120 || body.id.includes("..") || body.id.includes("/") || body.id.includes("\\")) {
          throw badRequest("Unbekanntes Modell.");
        }
        try {
          return s.runtime.deleteManagedModel(body.id);
        } catch (error) {
          if (error instanceof InferenceRuntimeError && error.code === "session_locked") throw conflict(error.message, { code: error.code });
          throw badRequest("Das Modell konnte nicht gelöscht werden.");
        }
      },
    },
    {
      method: "GET",
      path: "/inference/models/search",
      handle: async ({ query }) => {
        const text = query("q") ?? "";
        if (text.length > 80) throw badRequest("Die Modellsuche ist zu lang.");
        return { models: await s.runtime.searchModels(text) };
      },
    },
    {
      method: "POST",
      path: "/inference/models/scan",
      handle: ({ body }) => {
        if (!hasSingleKey(body, "directory") || typeof body.directory !== "string" || !isSafeModelDirectory(body.directory)) throw badRequest("Ungültiger Modellordner.");
        return { files: s.runtime.scanModels(body.directory) };
      },
    },
    {
      method: "POST",
      path: "/inference/models/import",
      handle: async ({ body }) => {
        const urlImport = hasOnlyKeys(body, ["url", "label"]) && typeof body.url === "string";
        const fileImport = hasSingleKey(body, "path") && typeof body.path === "string";
        if (!urlImport && !fileImport) throw badRequest("Modell-URL oder lokalen Pfad angeben.");
        if (urlImport && typeof body.label === "string" && (body.label.length > 120 || body.label.includes("\0"))) throw badRequest("Ungültiger Modellname.");
        try {
          if (urlImport && typeof body.url === "string") await s.runtime.importModelUrl(body.url, typeof body.label === "string" ? body.label : undefined);
          else if (typeof body.path === "string") await s.runtime.importModelFile(body.path);
          return s.runtime.snapshot();
        } catch (error) {
          if (error instanceof InferenceRuntimeError && error.code === "session_locked") throw conflict(error.message, { code: error.code });
          throw badRequest(error instanceof InferenceRuntimeError ? error.message : "Das Modell konnte nicht übernommen werden.");
        }
      },
    },
    {
      method: "POST",
      path: "/inference/model",
      handle: async ({ body }) => {
        if (!hasSingleKey(body, "id") || typeof body.id !== "string" || !/^[A-Za-z0-9._-]{1,80}$/.test(body.id)) throw badRequest("Unbekanntes Modell.");
        try {
          await s.runtime.setLocalModel(body.id);
          return s.runtime.snapshot();
        } catch (error) {
          if (error instanceof InferenceRuntimeError && error.code === "session_locked") throw conflict(error.message, { code: error.code });
          throw badRequest("Dieses Modell kann auf diesem Rechner nicht verwendet werden.");
        }
      },
    },
    {
      method: "GET",
      path: "/inference/models/colibri",
      handle: () => s.runtime.listColibriCatalog(),
    },
    {
      method: "POST",
      path: "/inference/models/colibri/download",
      handle: async ({ body }) => {
        if (!hasSingleKey(body, "id") || typeof body.id !== "string" || !/^[A-Za-z0-9._-]{1,80}$/.test(body.id)) {
          throw badRequest("Ungültige Colibri-Modell-ID.");
        }
        try {
          const previous = await s.data.publicConfig();
          const wasColibri = previous.localEngine === "colibri";
          if (!wasColibri) {
            await s.data.saveConfig({ localEngine: "colibri" });
            await s.runtime.applyLocalEngine("colibri");
          }
          const result = await s.runtime.downloadColibriModel(body.id, { waitForCompletion: false });
          if (!result.ok) throw badRequest(result.message ?? "Colibri-Download fehlgeschlagen.");
          return {
            ...result,
            ok: true,
            localEngine: "colibri",
            engineSwitched: !wasColibri,
            message: !wasColibri
              ? "Engine auf Colibri umgestellt. Download gestartet."
              : result.message,
            snapshot: await s.runtime.snapshot(),
          };
        } catch (error) {
          if (error instanceof InferenceRuntimeError && error.code === "session_locked") throw conflict(error.message, { code: error.code });
          throw error;
        }
      },
    },
    {
      method: "POST",
      path: "/inference/models/colibri/activate",
      handle: async ({ body }) => {
        if (!hasSingleKey(body, "id") || typeof body.id !== "string" || !/^[A-Za-z0-9._-]{1,80}$/.test(body.id)) {
          throw badRequest("Ungültige Colibri-Modell-ID.");
        }
        try {
          const previous = await s.data.publicConfig();
          const wasColibri = previous.localEngine === "colibri";
          if (!wasColibri) {
            await s.data.saveConfig({ localEngine: "colibri" });
            await s.runtime.applyLocalEngine("colibri");
          }
          const result = await s.runtime.activateColibriModel(body.id, {
            localEngine: wasColibri ? "colibri" : "llama",
            download: false,
          });
          if (!result.ok) throw badRequest(result.message ?? "Colibri-Modell konnte nicht aktiviert werden.");
          return { ...result, snapshot: await s.runtime.snapshot() };
        } catch (error) {
          if (error instanceof InferenceRuntimeError && error.code === "session_locked") throw conflict(error.message, { code: error.code });
          throw error;
        }
      },
    },
    {
      method: "POST",
      path: "/inference/byok",
      handle: async ({ body }) => {
        if (!hasOnlyKeys(body, ["provider", "apiKey", "model", "baseURL"])) throw badRequest("Unbekanntes Anbieterfeld.");
        if (!isByokProvider(body.provider)) throw badRequest("Unbekannter Anbieter.");
        const preset = body.provider === "custom" ? null : BYOK_PRESETS[body.provider];
        const model = body.model === undefined ? preset?.model : body.model;
        const baseURL = body.baseURL === undefined ? preset?.baseURL : body.baseURL;
        if (typeof model !== "string" || typeof baseURL !== "string") throw badRequest("Modell und Endpunkt angeben.");
        if (body.apiKey !== undefined && typeof body.apiKey !== "string") throw badRequest("Ungültiger API-Schlüssel.");
        const apiKey = typeof body.apiKey === "string" && body.apiKey.trim() ? body.apiKey : undefined;
        try {
          await s.runtime.activateByok({ provider: body.provider, apiKey, model, baseURL });
        } catch (error) {
          throw badRequest(error instanceof DesktopConfigError ? error.message : "Anbieter konnte nicht gespeichert werden.");
        }
        return s.runtime.snapshot();
      },
    },
  ];
}
