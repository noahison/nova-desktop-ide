import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { serveFrontend } from "../infrastructure/http/static-frontend.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dist = path.join(root, "nova-frontend-hybrid", "dist");
const token = "a".repeat(64);

const servers: http.Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

async function listen(): Promise<string> {
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (!serveFrontend(req, res, pathname, token, dist, { nonce: "n" })) res.writeHead(404).end();
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return `http://127.0.0.1:${address.port}`;
}

describe("hybrid frontend fonts are bundled for the strict CSP (style-src 'self', font-src 'self')", () => {
  it("references no external stylesheet, preconnect or font host", () => {
    for (const html of [fs.readFileSync(path.join(dist, "index.html"), "utf8"), fs.readFileSync(path.join(root, "nova-frontend-hybrid", "source", "index.html"), "utf8")]) {
      expect(html).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
      expect(html).not.toMatch(/<link[^>]+(?:rel="stylesheet"|rel="preconnect")[^>]+https?:/);
    }
    const css = fs.readdirSync(path.join(dist, "assets")).filter((name) => name.endsWith(".css"));
    expect(css.length).toBeGreaterThan(0);
    for (const name of css) expect(fs.readFileSync(path.join(dist, "assets", name), "utf8")).not.toMatch(/https?:\/\/fonts\./);
  });

  it("ships and serves IBM Plex Mono 400/500 and Sora 400/500/600/700 from the session origin", async () => {
    const base = await listen();
    const cssName = fs.readdirSync(path.join(dist, "assets")).find((name) => name.endsWith(".css"))!;
    const css = await (await fetch(`${base}/${token}/assets/${cssName}`)).text();
    const wanted = ["sora-latin-400", "sora-latin-500", "sora-latin-600", "sora-latin-700", "ibm-plex-mono-latin-400", "ibm-plex-mono-latin-500"];
    for (const family of wanted) {
      const match = css.match(new RegExp(`url\\(\\./(${family}-normal-[A-Za-z0-9_-]+\\.woff2)\\)`));
      expect(match, family).not.toBeNull();
      const response = await fetch(`${base}/${token}/assets/${match![1]}`);
      expect(response.status, family).toBe(200);
      expect(response.headers.get("content-type")).toBe("font/woff2");
      expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(5_000);
    }
  });
});
