import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createDesktopServer } from "../desktop-server.js";

const token = "a".repeat(64);
let server: Server | undefined;
afterEach(async () => { if (server) await new Promise<void>((resolve, reject) => server!.close((err) => err ? reject(err) : resolve())); server = undefined; });
async function launch() {
  server = createDesktopServer(token);
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return { port, origin: `http://127.0.0.1:${port}` };
}

describe("desktop loopback dashboard", () => {
  it("binds a dynamic port and serves a restrictive page only with the session token", async () => {
    const { port, origin } = await launch();
    expect(port).toBeGreaterThan(0);
    const missing = await fetch(`${origin}/`);
    expect(missing.status).toBe(404);
    const page = await fetch(`${origin}/${token}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
    const html = await page.text();
    // Hybrid (default on feat/v2-hybrid-ui) or classic title, depending on NOVA_UI / available dist.
    expect(html.includes("NOVA Desktop IDE") || html.includes("Local Agent Command Center")).toBe(true);
  });
  it("serves only token-scoped bundled frontend assets with strict MIME types", async () => {
    const { origin } = await launch();
    const page = await (await fetch(`${origin}/${token}`)).text();
    const js = page.match(new RegExp(`/${token}/assets/[^\" ]+\\.js`))?.[0];
    expect(js).toBeDefined();
    const asset = await fetch(origin + js);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toContain("text/javascript");
    expect(asset.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await fetch(`${origin}/${"b".repeat(64)}/assets/${js!.split("/").pop()}`)).status).toBe(404);
    expect((await fetch(`${origin}/${token}/assets/file.html`)).status).toBe(404);
    expect((await fetch(`${origin}/${token}/assets/a%2fb.js`)).status).toBe(404);
  });
  it("rejects cross-origin requests and invalid tokens before accessing any provider", async () => {
    const { origin } = await launch();
    expect((await fetch(`${origin}/${token}/chat`, { method: "POST", headers: { origin: "https://attacker.example", "content-type": "application/json" }, body: '{"text":"hello"}' })).status).toBe(403);
    expect((await fetch(`${origin}/${"b".repeat(64)}/chat`, { method: "POST" })).status).toBe(404);
    expect((await fetch(`${origin}/${token}/chat`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: '{"text":""}' })).status).toBe(400);
  });
  it("rejects malformed tokens without crashing", async () => {
    const { origin } = await launch();
    expect((await fetch(`${origin}/${"é".repeat(64)}`)).status).toBe(404);
    expect((await fetch(`${origin}/${token}`)).status).toBe(200);
  });
});
