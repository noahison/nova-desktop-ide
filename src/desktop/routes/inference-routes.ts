import { BYOK_PRESETS, InferenceRuntimeError, isByokProvider, isGpuPreference, isInferenceMode } from "../../core/inference-runtime.js";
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
        if (body.action === "cancel") s.runtime.cancelDownload();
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
