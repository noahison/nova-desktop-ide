import { hasOnlyKeys, hasSingleKey } from "../../core/validation.js";
import { PulseNewsError } from "../../desktop-pulse.js";
import { badRequest } from "../../infrastructure/http/http-error.js";
import { describeProviderError, problemBody, type ProviderProblem } from "../../infrastructure/llm/provider-errors.js";
import { formatSocial, simulatePulse } from "../../nova-studio.js";
import { reply, type Route } from "../router.js";
import type { DesktopServices } from "../services.js";

const TOPICS = ["models", "agents", "automation"];
const DEPTHS = ["simple", "detailed"];

function isPulseRequest(body: Record<string, unknown>): boolean {
  const { topics, depth } = body;
  return hasOnlyKeys(body, ["topics", "depth"])
    && Array.isArray(topics) && topics.length >= 1 && topics.length <= 3 && new Set(topics).size === topics.length
    && topics.every((topic) => typeof topic === "string" && TOPICS.includes(topic))
    && DEPTHS.includes(depth as string);
}

export function pulseRoutes(s: DesktopServices): Route[] {
  return [
    { method: "GET", path: "/pulse/news", handle: () => ({ items: s.pulse.list(), status: s.pulse.status() }) },
    {
      method: "POST",
      path: "/pulse/settings",
      handle: ({ body }) => {
        if (!hasSingleKey(body, "enabled") || typeof body.enabled !== "boolean") throw badRequest("Ungültige Einstellung.");
        return s.pulse.setEnabled(body.enabled);
      },
    },
    {
      method: "POST",
      path: "/pulse/generate",
      handle: ({ body }) => {
        if (!isPulseRequest(body)) throw badRequest("Bitte mindestens ein Interesse und eine gültige Tiefe auswählen.");
        return s.requests.run("Eine Anfrage läuft bereits.", async () => {
          const session = s.session();
          try {
            if (s.runtime.mode() !== "local") await session.config();
            const result = await s.pulse.generate(body);
            s.data.log("NOVA Pulse: Wochenbericht erstellt.");
            return result;
          } catch (error) {
            const problem: ProviderProblem = error instanceof PulseNewsError ? { code: "pulse_error", message: error.message } : describeProviderError(error, session.secret);
            s.data.log(`NOVA Pulse: ${problem.message}`);
            return reply(500, problemBody(problem));
          }
        });
      },
    },
    {
      method: "POST",
      path: "/pulse/simulate",
      handle: ({ body }) => {
        try { return simulatePulse(body); } catch { throw badRequest("Ungültige Pulse-Eingabe."); }
      },
    },
    {
      method: "POST",
      path: "/social/format",
      handle: ({ body }) => {
        try { return formatSocial(body); } catch { throw badRequest("Ungültige Studio-Eingabe."); }
      },
    },
  ];
}
