import type http from "node:http";
import fs from "node:fs";
import path from "node:path";

const ASSET_NAME = /^[A-Za-z0-9_-]+\.(?:js|css|woff2)$/;

function assetMime(name: string): string {
  if (name.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (name.endsWith(".css")) return "text/css; charset=utf-8";
  return "font/woff2";
}

/** Inject CSP nonce onto every `<script>` so inline boot fallbacks survive `script-src 'nonce-…'`. */
function withScriptNonce(html: string, nonce: string): string {
  if (!nonce) return html;
  return html.replace(/<script(?![^>]*\bnonce=)/gi, `<script nonce="${nonce}"`);
}

/** Prefer Electron-injected build id; stamp into HTML as a belt-and-suspenders before the bundle runs. */
function withBuildId(html: string, buildId: string | undefined): string {
  if (!buildId) return html;
  const safe = buildId.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 32);
  if (!safe) return html;
  const tag = `<script>window.__NOVA_BUILD_ID__=${JSON.stringify(safe)};</script>`;
  if (html.includes("window.__NOVA_BUILD_ID__=")) return html;
  if (html.includes("</head>")) return html.replace("</head>", `${tag}</head>`);
  return `${tag}${html}`;
}

export type ServeFrontendOptions = {
  nonce?: string;
  buildId?: string;
};

/** Serves the built NOVA frontend under the session token prefix. Returns false when the path is not a frontend path. */
export function serveFrontend(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  token: string,
  frontendDir: string,
  options: ServeFrontendOptions = {},
): boolean {
  if (req.method !== "GET") return false;
  if (pathname === `/${token}` || pathname === `/${token}/`) {
    try {
      let html = fs.readFileSync(path.join(frontendDir, "index.html"), "utf8")
        .replaceAll("./assets/", `/${token}/assets/`)
        .replaceAll("./favicon.svg", `/${token}/favicon.svg`);
      html = withBuildId(html, options.buildId);
      html = withScriptNonce(html, options.nonce ?? "");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
    } catch {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" }).end("NOVA-Oberfläche fehlt. Bitte den Desktop-Build erneut erstellen.");
    }
    return true;
  }
  if (pathname === `/${token}/favicon.svg`) {
    try {
      const bytes = fs.readFileSync(path.join(frontendDir, "favicon.svg"));
      res.writeHead(200, { "Content-Type": "image/svg+xml" }).end(bytes);
    } catch { res.writeHead(404).end(); }
    return true;
  }
  const assetPrefix = `/${token}/assets/`;
  if (!pathname.startsWith(assetPrefix)) return false;
  const name = pathname.slice(assetPrefix.length);
  if (!ASSET_NAME.test(name)) { res.writeHead(404).end(); return true; }
  try {
    const bytes = fs.readFileSync(path.join(frontendDir, "assets", name));
    res.writeHead(200, { "Content-Type": assetMime(name) }).end(bytes);
  } catch { res.writeHead(404).end(); }
  return true;
}
