import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { BusyError } from "./core/single-flight.js";
import { LocalBudgetError } from "./core/budget.js";
import { HttpError } from "./infrastructure/http/http-error.js";
import { readJsonObject } from "./infrastructure/http/json-body.js";
import { applySecurityHeaders, isSameOriginWrite, isTrustedRequest, SESSION_TOKEN_PATTERN } from "./infrastructure/http/security.js";
import { serveFrontend } from "./infrastructure/http/static-frontend.js";
import { budgetProblem, problemBody } from "./infrastructure/llm/provider-errors.js";
import { Reply, RouteTable, type RouteContext } from "./desktop/router.js";
import { DesktopServices, type DesktopServerOptions } from "./desktop/services.js";
import { checkForUpdate } from "./desktop/update-check.js";
import { browserRoutes } from "./desktop/routes/browser-routes.js";
import { chatRoutes } from "./desktop/routes/chat-routes.js";
import { codeRoutes } from "./desktop/routes/code-routes.js";
import { dictationRoutes } from "./desktop/routes/dictation-routes.js";
import { pulseRoutes } from "./desktop/routes/pulse-routes.js";
import { studioRoutes } from "./desktop/routes/studio-routes.js";
import { inferenceRoutes } from "./desktop/routes/inference-routes.js";
import { systemRoutes } from "./desktop/routes/system-routes.js";
import { workflowRoutes } from "./desktop/routes/workflow-routes.js";

export type { DesktopServerOptions } from "./desktop/services.js";

/** Classic = existing nova-frontend; hybrid = v2-hybrid UI. Default on this branch: hybrid. Override with NOVA_UI=classic. */
export function resolveFrontendDir(root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")): string {
  const ui = (process.env.NOVA_UI || "hybrid").trim().toLowerCase();
  if (ui === "classic" || ui === "legacy" || ui === "v1") return path.join(root, "nova-frontend", "dist");
  return path.join(root, "nova-frontend-hybrid", "dist");
}

/** Short desktop build id for hybrid Titlebar (env from Electron main / CI). */
export function resolveNovaBuildId(): string {
  const raw = (process.env.NOVA_BUILD_ID || process.env.VITE_NOVA_BUILD_ID || "").trim();
  const cleaned = raw.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 32);
  return cleaned || "dev";
}

function sendJson(res: http.ServerResponse, status: number, value: unknown): void {
  if (res.headersSent) return;
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

/** Error boundary for every API route: expected failures keep their message, everything else is generic. */
function sendError(res: http.ServerResponse, error: unknown): void {
  if (error instanceof HttpError) sendJson(res, error.status, error.body());
  else if (error instanceof BusyError) sendJson(res, 409, { error: error.message });
  else if (error instanceof LocalBudgetError) sendJson(res, 500, problemBody(budgetProblem(error)));
  else sendJson(res, 500, { error: "Lokale Daten konnten nicht geladen werden." });
}

/** `/{token}/api/<route>` and the legacy `/{token}/chat` map to an API route; anything else is not an API path. */
function apiRoute(pathname: string, token: string): string | null {
  if (pathname === `/${token}/chat`) return "/chat";
  const prefix = `/${token}/api`;
  return pathname.startsWith(`${prefix}/`) ? pathname.slice(prefix.length) : null;
}

// local-web.ts is the public-web research tool. This separate server is the desktop UI.
export function createDesktopServer(token: string, options: DesktopServerOptions = {}): http.Server {
  if (!SESSION_TOKEN_PATTERN.test(token)) throw new Error("Invalid desktop session token");
  const nonce = randomBytes(16).toString("base64");
  const services = new DesktopServices(options);
  if (process.env.NOVA_UPDATE_CHECK === "1") {
    const current = process.env.NOVA_APP_VERSION || "0.2.1";
    void checkForUpdate({ current }).then((status) => {
      if (status.updateAvailable) console.info(`[nova] update ${status.latest ?? ""} ${status.url ?? ""}`.trim());
      else if (!status.ok && status.error) console.info(`[nova] ${status.error}`);
    }).catch(() => undefined);
  }
  const routes = new RouteTable([
    ...dictationRoutes(services),
    ...pulseRoutes(services),
    ...studioRoutes(services),
    ...workflowRoutes(services),
    ...chatRoutes(services),
    ...codeRoutes(services),
    ...systemRoutes(services),
    ...inferenceRoutes(services),
    ...browserRoutes(services),
  ]);

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const port = res.socket?.localPort;
    const origin = `http://127.0.0.1:${port}`;
    applySecurityHeaders(res, nonce);
    const url = new URL(req.url || "/", origin);
    if (!isTrustedRequest(req, url.pathname, token, port)) { res.writeHead(404).end(); return; }
    if (serveFrontend(req, res, url.pathname, token, resolveFrontendDir(), { nonce, buildId: resolveNovaBuildId() })) return;
    const routePath = apiRoute(url.pathname, token);
    if (routePath === null) { sendJson(res, 404, { error: "Nicht gefunden." }); return; }

    const route = routes.find(req.method, routePath);
    const mutating = req.method === "POST" || req.method === "DELETE";
    const streaming = route?.body === "stream";
    if (mutating && !isSameOriginWrite(req, origin, streaming ? "application/octet-stream" : "application/json")) { sendJson(res, 403, { error: "Anfrage abgelehnt." }); return; }
    if (req.method !== "GET" && !mutating) { sendJson(res, 405, { error: "Methode nicht erlaubt." }); return; }
    const body = mutating && !streaming ? await readJsonObject(req, route?.bodyLimit) : {};
    if (!route) { sendJson(res, 404, { error: "Nicht gefunden." }); return; }

    const context: RouteContext = { req, url, body, query: (name) => url.searchParams.get(name) };
    const result = await route.handle(context);
    if (result instanceof Reply) sendJson(res, result.status, result.body);
    else sendJson(res, 200, result);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error: unknown) => sendError(res, error));
  });
  server.on("close", () => services.close());
  return server;
}
