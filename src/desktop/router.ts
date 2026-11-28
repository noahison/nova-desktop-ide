import type http from "node:http";

export type HttpMethod = "GET" | "POST" | "DELETE";

/** An explicit status/body pair; handlers that return anything else answer 200 with that value. */
export class Reply {
  constructor(readonly status: number, readonly body: unknown) {}
}
export const reply = (status: number, body: unknown) => new Reply(status, body);

export interface RouteContext {
  readonly req: http.IncomingMessage;
  readonly url: URL;
  /** Parsed JSON object for POST/DELETE routes; empty for GET and streaming routes. */
  readonly body: Record<string, unknown>;
  query(name: string): string | null;
}

export interface Route {
  readonly method: HttpMethod;
  readonly path: string;
  readonly handle: (ctx: RouteContext) => unknown;
  /** Maximum JSON body size in bytes. */
  readonly bodyLimit?: number;
  /** `stream` routes receive the raw request (`application/octet-stream`) instead of a parsed body. */
  readonly body?: "json" | "stream";
}

export function isHttpMethod(value: string | undefined): value is HttpMethod {
  return value === "GET" || value === "POST" || value === "DELETE";
}

export class RouteTable {
  private readonly routes = new Map<string, Route>();

  constructor(routes: readonly Route[]) {
    for (const route of routes) {
      const key = `${route.method} ${route.path}`;
      if (this.routes.has(key)) throw new Error(`Duplicate desktop route: ${key}`);
      this.routes.set(key, route);
    }
  }

  find(method: string | undefined, path: string): Route | undefined {
    return isHttpMethod(method) ? this.routes.get(`${method} ${path}`) : undefined;
  }
}
