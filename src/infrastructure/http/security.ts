import type http from "node:http";
import { timingSafeEqual } from "node:crypto";

export const SESSION_TOKEN_PATTERN = /^[a-f0-9]{64}$/;

export function applySecurityHeaders(res: http.ServerResponse, scriptNonce: string): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", `default-src 'none'; script-src 'self' 'nonce-${scriptNonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
}

/** Constant-time comparison of the first path segment with the session token. */
export function hasSessionToken(pathname: string, token: string): boolean {
  const supplied = pathname.split("/")[1] || "";
  return SESSION_TOKEN_PATTERN.test(supplied) && timingSafeEqual(Buffer.from(supplied), Buffer.from(token));
}

/** Only same-port loopback requests carrying the session token reach the API (DNS-rebinding safe). */
export function isTrustedRequest(req: http.IncomingMessage, pathname: string, token: string, port: number | undefined): boolean {
  return req.headers.host === `127.0.0.1:${port}` && hasSessionToken(pathname, token);
}

/** Mutating requests must come from the app origin with the expected body type (CSRF guard). */
export function isSameOriginWrite(req: http.IncomingMessage, origin: string, contentType: string): boolean {
  return req.headers.origin === origin && req.headers["content-type"] === contentType;
}
