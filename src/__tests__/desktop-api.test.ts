import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createDesktopServer } from "../desktop-server.js";
import { createDatabase } from "../state/database.js";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { DesktopData, type SecretVault } from "../desktop-data.js";
import { APIError, APIConnectionError } from "openai";
import type { LocalProvider } from "../local-provider.js";
import { vi } from "vitest";

const testKey = randomBytes(32);
const vault: SecretVault = {
  async available() { return true; },
  async encrypt(value) { const iv = randomBytes(12); const c = createCipheriv("aes-256-gcm", testKey, iv); const encrypted = Buffer.concat([c.update(value, "utf8"), c.final()]); return Buffer.concat([iv, c.getAuthTag(), encrypted]).toString("base64"); },
  async decrypt(value) { const b = Buffer.from(value, "base64"); const c = createDecipheriv("aes-256-gcm", testKey, b.subarray(0, 12)); c.setAuthTag(b.subarray(12, 28)); return Buffer.concat([c.update(b.subarray(28)), c.final()]).toString("utf8"); },
};

const dirs: string[] = []; let server: Server | undefined;
const token = "d".repeat(64);
const oldEnv = { ...process.env };
afterEach(async () => { if (server) await new Promise<void>(resolve => server!.close(() => resolve())); server = undefined; process.env = { ...oldEnv }; for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
async function launch(seed?: (db: ReturnType<typeof createDatabase>) => void, extras: { vault?: SecretVault; providerFactory?: typeof import("../local-provider.js").createLocalOpenRouterProvider; pulseSearch?: (topics: import("../desktop-pulse.js").PulseTopic[]) => Promise<import("../desktop-pulse.js").PulseSource[]>; webSearch?: (query: string) => Promise<import("../infrastructure/web/web-search.js").WebSearchResult> } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "automaton-desktop-api-")); dirs.push(dir);
  delete process.env.OPENAI_API_KEY; delete process.env.OPENAI_BASE_URL; delete process.env.OPENAI_MODEL;
  if (seed) { const db = createDatabase(path.join(dir, "state.db")); try { seed(db); } finally { db.close(); } }
  server = createDesktopServer(token, { dataDir: dir, vault, ...extras });
  await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const root = `${origin}/${token}/api`;
  function request(route: string, method = "GET", body?: unknown, customOrigin = origin) {
    return fetch(root + route, method === "GET" ? {} : { method, headers: { origin: customOrigin, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  }
  return { dir, origin, root, request };
}

describe("desktop command center APIs", () => {
  it("persists tour completion across server sessions and rejects unsafe writes", async () => {
    const {request,dir} = await launch();
    expect(await (await request("/onboarding")).json()).toEqual({completed:false});
    expect((await request("/onboarding", "POST", {completed:true}, "https://attacker.invalid")).status).toBe(403);
    expect((await request("/onboarding", "POST", {completed:false})).status).toBe(400);
    expect((await request("/onboarding", "POST", {completed:true, extra:true})).status).toBe(400);
    expect(await (await request("/onboarding", "POST", {completed:true})).json()).toEqual({completed:true});
    await new Promise<void>(resolve => server!.close(() => resolve())); server = undefined;
    const reopened = new DesktopData(dir);
    try { expect(reopened.onboardingCompleted()).toBe(true); } finally { reopened.close(); }
    server = createDesktopServer(token, {dataDir:dir, vault});
    await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    expect(await (await fetch(`http://127.0.0.1:${port}/${token}/api/onboarding`)).json()).toEqual({completed:true});
  });
  it("persists Pro tour completion independently and validates requests", async () => {
    const {request,dir}=await launch();
    expect(await (await request("/onboarding")).json()).toEqual({completed:false});
    expect(await (await request("/onboarding/pro")).json()).toEqual({completed:false});
    expect((await request("/onboarding/pro","POST",{completed:true},"https://attacker.invalid")).status).toBe(403);
    expect((await request("/onboarding/pro","POST",{completed:false})).status).toBe(400);
    expect((await request("/onboarding/pro","POST",{completed:true,extra:true})).status).toBe(400);
    expect(await (await request("/onboarding/pro","POST",{completed:true})).json()).toEqual({completed:true});
    expect(await (await request("/onboarding")).json()).toEqual({completed:false});
    await new Promise<void>(resolve=>server!.close(()=>resolve())); server=undefined;
    const reopened=new DesktopData(dir); try {expect(reopened.proOnboardingCompleted()).toBe(true);expect(reopened.onboardingCompleted()).toBe(false);} finally {reopened.close();}
  });
  it("persists both sidebar states and rejects invalid requests", async () => {
    const {request,dir}=await launch();
    expect(await (await request("/sidebar")).json()).toEqual({navigation:false,chat:false});
    expect((await request("/sidebar","POST",{name:"chat",collapsed:true})).status).toBe(200);
    expect((await request("/sidebar","POST",{name:"navigation",collapsed:true})).status).toBe(200);
    expect((await request("/sidebar","POST",{name:"other",collapsed:true})).status).toBe(400);
    expect((await request("/sidebar","POST",{name:"chat",collapsed:"true"})).status).toBe(400);
    await new Promise<void>(resolve=>server!.close(()=>resolve()));server=undefined;
    const reopened=new DesktopData(dir);try {expect(reopened.sidebarPreferences()).toEqual({navigation:true,chat:true})} finally {reopened.close()}
  });
  it("persists isolated chats and attached text, routes locally, and deletes only the selected chat", async () => {
    const complete = vi.fn().mockResolvedValue({completion:{choices:[{message:{content:"Antwort"}}]},estimatedMonthlySpendUsd:0});
    const factory = vi.fn().mockImplementation(options => ({model:options.model || "gpt-4o",complete,getMonthlyEstimate:()=>0} as LocalProvider));
    const {request,dir} = await launch(undefined,{providerFactory:factory});
    const agent = await (await request("/agents","POST",{name:"Code-Profi",description:"Software Programmierung",systemPrompt:"Hilf beim Programmieren.",model:"gpt-4o",skills:[]})).json();
    const chat1 = await (await request("/chats","POST",{name:"Erster"})).json();
    const chat2 = await (await request("/chats","POST",{name:"Zweiter"})).json();
    expect((await request("/chats/rename","POST",{id:chat1.id,name:"Projekt"})).status).toBe(200);
    const file = await (await request("/chats/files","POST",{chatId:chat1.id,name:"brief.txt",mime:"text/plain",data:Buffer.from("Vertraulicher Kontext").toString("base64")})).json();
    expect(file.name).toBe("brief.txt");
    expect((await request("/chats/files","POST",{chatId:chat2.id,name:"malware.exe",mime:"application/octet-stream",data:"AA=="})).status).toBe(400);
    expect((await request("/chats/files","POST",{chatId:chat1.id,name:"x.txt",mime:"text/plain",data:"eA=="},"https://attacker.invalid")).status).toBe(403);
    const result = await (await request("/chat","POST",{chatId:chat1.id,text:"Bitte programmiere Python Code",automatic:true})).json();
    expect(result).toMatchObject({answer:"Antwort",agent:{id:agent.id,name:"Code-Profi"}});
    const firstCall = complete.mock.calls[0][0]; expect(JSON.stringify(firstCall)).toContain("Vertraulicher Kontext");
    expect(JSON.stringify(firstCall)).toContain("Du bist NOVA Desktop");
    expect(JSON.stringify(firstCall)).toContain("STRIKTE SPRACH-ADAPTION");
    expect(JSON.stringify(firstCall)).toContain("SILENT PROMPT-ENHANCER");
    await request("/chat","POST",{chatId:chat2.id,text:"Hallo"});
    expect(JSON.stringify(complete.mock.calls[1][0])).not.toContain("Vertraulicher Kontext");
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(complete).toHaveBeenCalledTimes(2);
    expect(await (await request(`/chats/files?id=${chat2.id}`)).json()).toEqual([]);
    expect(await (await request(`/chats/messages?id=${chat1.id}`)).json()).toMatchObject([{role:"user"},{role:"assistant",agentName:"Code-Profi"}]);
    expect((await (await request("/chats")).json())).toEqual(expect.arrayContaining([expect.objectContaining({ id: chat1.id, name: "Projekt" }), expect.objectContaining({ id: chat2.id, name: "Zweiter" })]));
    await new Promise<void>(resolve=>server!.close(()=>resolve()));server=undefined;
    const reopened = new DesktopData(dir);
    try {expect(reopened.chats().list()).toEqual(expect.arrayContaining([expect.objectContaining({id:chat1.id,name:"Projekt"})]));expect(reopened.chats().messages(chat1.id)).toHaveLength(2);reopened.chats().remove(chat1.id);expect(reopened.chats().messages(chat2.id)).toHaveLength(2);expect(reopened.chats().list()).toHaveLength(1);} finally {reopened.close();}
  });
  it("accepts scoped images, blocks invalid types, and records provider errors", async () => {
    const complete=vi.fn().mockRejectedValue(new APIError(401,{message:"Unauthorized"},undefined,undefined));
    const {request}=await launch(undefined,{providerFactory:()=>({model:"gpt-4o",complete,getMonthlyEstimate:()=>0} as LocalProvider)});
    const chat=await (await request("/chats","POST",{})).json();
    const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aW0AAAAASUVORK5CYII=","base64");
    expect((await request("/chats/files","POST",{chatId:chat.id,name:"bild.png",mime:"image/png",data:png.toString("base64")})).status).toBe(200);
    expect((await request("/chats/files","POST",{chatId:chat.id,name:"wrong.png",mime:"image/png",data:Buffer.from("not png").toString("base64")})).status).toBe(400);
    const r=await request("/chat","POST",{chatId:chat.id,text:"Was zeigt das Bild?",automatic:true});expect(r.status).toBe(500);
    const body=await r.json();expect(body).toMatchObject({code:"provider_error"});expect(body.error).toContain("401");
    expect(JSON.stringify(complete.mock.calls[0][0])).toContain("data:image/png;base64,");
    expect(await (await request(`/chats/messages?id=${chat.id}`)).json()).toMatchObject([{role:"user"},{role:"error"}]);
  });
  it("names a new chat in the background and keeps a chosen title", async () => {
    let releaseTitle = () => {};
    const titleGate = new Promise<void>((resolve) => { releaseTitle = resolve; });
    const complete = vi.fn(async (messages: unknown) => {
      if (JSON.stringify(messages).includes("Benenne diesen Chat")) {
        await titleGate;
        return { completion: { choices: [{ message: { content: "\"Login Fehler beheben\"\nBitte ignorieren" } }] }, estimatedMonthlySpendUsd: 0 };
      }
      return { completion: { choices: [{ message: { content: "Antwort" } }] }, estimatedMonthlySpendUsd: 0 };
    });
    const { request } = await launch(undefined, { providerFactory: () => ({ model: "gpt-4o", complete, getMonthlyEstimate: () => 0 } as LocalProvider) });
    const names = async () => await (await request("/chats")).json() as { id: string; name: string }[];
    const chat = await (await request("/chats", "POST", {})).json();
    const sent = await request("/chat", "POST", { chatId: chat.id, text: "Bitte repariere den Login Fehler sofort heute extra" });
    expect(sent.status).toBe(200);
    expect((await sent.json()).answer).toBe("Antwort");
    const answer = complete.mock.calls.find((call) => !JSON.stringify(call[0]).includes("Benenne diesen Chat"));
    expect(answer?.[0][0]).toMatchObject({ role: "system" });
    expect(JSON.stringify(answer?.[0])).toContain("Du bist NOVA Desktop");
    expect(JSON.stringify(answer?.[0])).toContain("STRIKTE SPRACH-ADAPTION");
    expect(JSON.stringify(answer?.[0])).toContain("SILENT PROMPT-ENHANCER");
    expect(JSON.stringify(answer?.[0])).toContain("Behaupte keine nicht ausgeführten Aktionen");
    expect((await names()).find((item) => item.id === chat.id)?.name).toBe("Neuer Chat");
    await vi.waitFor(() => expect(complete.mock.calls.some((call) => JSON.stringify(call[0]).includes("Benenne diesen Chat"))).toBe(true));
    expect((await names()).find((item) => item.id === chat.id)?.name).toBe("Neuer Chat");
    releaseTitle();
    await vi.waitFor(async () => expect((await names()).find((item) => item.id === chat.id)?.name).toBe("Login Fehler beheben"));
    const callsAfterTitle = complete.mock.calls.length;
    expect((await request("/chat", "POST", { chatId: chat.id, text: "Und danach den Test ergänzen" })).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(complete.mock.calls.slice(callsAfterTitle).some((call) => JSON.stringify(call[0]).includes("Benenne diesen Chat"))).toBe(false);
    expect((await names()).find((item) => item.id === chat.id)?.name).toBe("Login Fehler beheben");
    const custom = await (await request("/chats", "POST", { name: "Projektplan" })).json();
    expect((await request("/chat", "POST", { chatId: custom.id, text: "Hallo" })).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect((await names()).find((item) => item.id === custom.id)?.name).toBe("Projektplan");
    complete.mockImplementation(async (messages: unknown) => {
      if (JSON.stringify(messages).includes("Benenne diesen Chat")) throw new Error("title offline");
      return { completion: { choices: [{ message: { content: "Antwort" } }] }, estimatedMonthlySpendUsd: 0 };
    });
    const plain = await (await request("/chats", "POST", {})).json();
    expect((await request("/chat", "POST", { chatId: plain.id, text: "Bitte repariere den Login Fehler sofort heute extra" })).status).toBe(200);
    await vi.waitFor(async () => expect((await names()).find((item) => item.id === plain.id)?.name).toBe("Bitte repariere den Login"));
  });
  it("runs optional webSearch with injected results and skips the network when omitted", async () => {
    const complete = vi.fn().mockResolvedValue({ completion: { choices: [{ message: { content: "Mit Quellen" } }] }, estimatedMonthlySpendUsd: 0 });
    const webSearch = vi.fn().mockResolvedValue({
      sources: [{ title: "Nova Docs", url: "https://example.com/nova" }],
      context: "[1] Titel: Nova Docs\nURL: https://example.com/nova\nTextauszug: Nova Desktop IDE.",
      hitCount: 1,
      provider: "duckduckgo-html",
    });
    const { request } = await launch(undefined, {
      providerFactory: () => ({ model: "gpt-4o", complete, getMonthlyEstimate: () => 0 } as LocalProvider),
      webSearch,
    });
    const chat = await (await request("/chats", "POST", {})).json();

    const answerCalls = () => complete.mock.calls.filter((call) => !JSON.stringify(call[0]).includes("Benenne diesen Chat"));
    const off = await request("/chat", "POST", { chatId: chat.id, text: "Was ist Nova ohne Web?" });
    expect(off.status).toBe(200);
    const offBody = await off.json();
    expect(offBody.sources).toBeUndefined();
    expect(offBody.webSearch).toBeUndefined();
    expect(webSearch).not.toHaveBeenCalled();
    expect(JSON.stringify(answerCalls()[0][0])).toContain("Ohne aktive Websuche");
    expect(JSON.stringify(answerCalls()[0][0])).not.toContain("Aktuelle Web-Recherche");

    const on = await request("/chat", "POST", { chatId: chat.id, text: "Was ist Nova mit Web?", webSearch: true });
    expect(on.status).toBe(200);
    const onBody = await on.json();
    expect(onBody).toMatchObject({
      answer: "Mit Quellen",
      sources: [{ title: "Nova Docs", url: "https://example.com/nova" }],
      webSearch: { attempted: true, used: true, provider: "duckduckgo-html" },
    });
    expect(webSearch).toHaveBeenCalledOnce();
    expect(JSON.stringify(answerCalls()[1][0])).toContain("Aktuelle Web-Recherche");
    expect(JSON.stringify(answerCalls()[1][0])).toContain("AUSSCHLIESSLICH auf Basis");
    expect(JSON.stringify(answerCalls()[1][0])).toContain("https://example.com/nova");

    const idle = await (await request("/inference")).json();
    expect(idle.activity?.phase).toBe("idle");

    const completeBeforeFail = complete.mock.calls.length;
    webSearch.mockResolvedValueOnce({ sources: [], context: "", error: "Keine Suchergebnisse gefunden.", hitCount: 0 });
    const fail = await request("/chat", "POST", { text: "aktuelles Produkt X", webSearch: true });
    expect(fail.status).toBe(200);
    const failBody = await fail.json();
    expect(failBody.sources).toEqual([]);
    expect(failBody.webSearch).toMatchObject({ attempted: true, used: false, error: expect.stringMatching(/Keine Suchergebnisse/) });
    expect(failBody.answer).toMatch(/^Websuche konnte keine Ergebnisse abrufen:/);
    expect(complete.mock.calls.length).toBe(completeBeforeFail);

    expect((await request("/chat", "POST", { text: "hi", webSearch: "yes" })).status).toBe(400);
  });
  it("generates a source-linked Pulse on demand through the configured provider only", async () => {
    const sources = [{id:1,title:"AI model announced",publishedAt:new Date().toISOString(),discussionUrl:"https://news.ycombinator.com/item?id=42",articleUrl:"https://example.org/article"}];
    const search=vi.fn().mockResolvedValue(sources);
    const complete=vi.fn().mockResolvedValueOnce({completion:{choices:[{message:{content:JSON.stringify({isAiRelevant:true,reason:"KI-Modell"})}}]}}).mockResolvedValueOnce({completion:{choices:[{message:{content:JSON.stringify({items:[{title:"Neues Modell",summary:"Ein Modell wurde angekündigt.",sourceIds:[1]}]})}}],usage:{prompt_tokens:10,completion_tokens:7,total_tokens:17}},estimatedMonthlySpendUsd:0});
    const factory=vi.fn().mockReturnValue({model:"gpt-4o",complete,getMonthlyEstimate:()=>0} as LocalProvider);
    const {request}=await launch(undefined,{providerFactory:factory,pulseSearch:search});
    expect((await request("/pulse/generate","POST",{topics:["models"],depth:"simple"},"https://attacker.invalid")).status).toBe(403);
    expect((await request("/pulse/generate","POST",{topics:["../../admin"],depth:"simple"})).status).toBe(400);
    const res=await request("/pulse/generate","POST",{topics:["models"],depth:"simple"});expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({sourceWindowDays:7,items:[{sourceIds:[1]}],sources});
    expect(search).toHaveBeenCalledOnce();expect(complete).toHaveBeenCalledTimes(2);expect(complete.mock.calls[0][1]).toEqual([]);
    expect(complete.mock.calls[0][0][0].content).toContain("nicht vertrauenswürdige Daten");expect(complete.mock.calls[1][0][0].content).toContain("untrusted data");
    expect((await (await request("/pulse/news")).json()).items).toMatchObject([{title:"AI model announced"}]);
  });
  it("executes an approved document proposal atomically and never executes a rejected proposal", async () => {
    const { request } = await launch();
    const proposal = { action: "save_document", detail: "Review proposed note", payload: { collection: "notes", title: "Approved", content: "original" } };
    const first = await (await request("/approvals", "POST", proposal)).json();
    const second = await (await request("/approvals", "POST", { ...proposal, payload: { ...proposal.payload, title: "Rejected" } })).json();
    expect(await (await request("/documents")).json()).toEqual([]);
    expect((await request("/approvals/decision", "POST", { id: first.id, decision: "approved" }, "https://attacker.invalid")).status).toBe(403);
    const result = await (await request("/approvals/decision", "POST", { id: first.id, decision: "approved" })).json();
    expect(result).toMatchObject({ status: "approved", executed: true, execution: { type: "save_document" } });
    expect((await request("/approvals/decision", "POST", { id: first.id, decision: "approved" })).status).toBe(400);
    expect(await (await request("/approvals/decision", "POST", { id: second.id, decision: "denied" })).json()).toMatchObject({ status: "denied", executed: false });
    expect(await (await request("/documents")).json()).toMatchObject([{ id: result.execution.documentId, title: "Approved", content: "original" }]);
    expect(await (await request("/approvals")).json()).toEqual(expect.arrayContaining([expect.objectContaining({ id: first.id, status: "approved", execution: { type: "save_document", documentId: result.execution.documentId } })]));
    expect((await request("/approvals", "POST", { action: "activate_skill", detail: "blocked", payload: { path: "../x" } })).status).toBe(400);
    expect((await request("/approvals", "POST", { ...proposal, payload: { ...proposal.payload, id: "overwrite" } })).status).toBe(400);
  });
  it("tests a saved prompt version through the budgeted provider and reports actual usage", async () => {
    const complete = vi.fn().mockResolvedValue({ completion: { choices: [{ message: { content: "result" } }], usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 } }, tokensChargedToRun: 17, estimatedMonthlySpendUsd: 0.02 });
    const factory = vi.fn().mockImplementation(options => ({ model: options.model || "gpt-4o", getMonthlyEstimate: () => 0, complete } as LocalProvider));
    const { request } = await launch(undefined, { providerFactory: factory });
    const prompt = await (await request("/prompts", "POST", { name: "Draft", body: "version one" })).json();
    await request("/prompts", "POST", { id: prompt.id, name: "Draft", body: "version two" });
    const body = { id: prompt.id, version: 1, input: "hello", model: "gpt-4o" };
    expect((await request("/prompts/test", "POST", body, "https://attacker.invalid")).status).toBe(403);
    expect((await request("/prompts/test", "POST", { ...body, version: 99 })).status).toBe(404);
    const r = await (await request("/prompts/test", "POST", body)).json();
    expect(r).toMatchObject({ answer: "result", usage: { total_tokens: 17 }, estimatedMonthlySpendUsd: 0.02 });
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
    expect(complete.mock.calls[0][0][0].content).toContain("version one");
    expect(complete.mock.calls[0][0][0].content).not.toContain("version two");
    expect(complete.mock.calls[0][1]).toEqual([]);
  });
  it("reports sanitized provider errors for prompt tests", async () => {
    const secret = "secret-for-test-not-real";
    const fake = { model: "gpt-4o", getMonthlyEstimate: () => 0, complete: vi.fn().mockRejectedValue(new APIError(401, { message: `Unauthorized ${secret}` }, undefined, undefined)) } as LocalProvider;
    const { request } = await launch(undefined, { providerFactory: () => fake });
    await request("/config", "POST", { apiKey: secret, model: "gpt-4o" });
    const p = await (await request("/prompts", "POST", { name: "P", body: "test" })).json();
    const r = await (await request("/prompts/test", "POST", { id: p.id, version: 1, input: "hi", model: "gpt-4o" })).json();
    expect(r).toMatchObject({ code: "provider_error" }); expect(r.error).toContain("HTTP 401"); expect(r.error).not.toContain(secret);
  });
  it("simulates Pulse from supplied text and produces unpublished social drafts without contacting an AI provider", async () => {
    const factory = vi.fn();
    const { request } = await launch(undefined, { providerFactory: factory as unknown as typeof import("../local-provider.js").createLocalOpenRouterProvider });
    const pulse = await (await request("/pulse/simulate", "POST", { source: "Robotics improved. Local models changed. Robotics costs fell.", topics: ["Robotics"], complexity: "simple", length: "short" })).json();
    expect(pulse).toMatchObject({ simulated: true, sourceBased: true, matchedSentences: 2, summary: "Robotics improved. Robotics costs fell." });
    const social = await (await request("/social/format", "POST", { summary: pulse.summary, format: "carousel" })).json();
    expect(social).toMatchObject({ published: false, simulated: true, sections: [{ label: "Folie 1", text: "Robotics improved." }, { label: "Folie 2", text: "Robotics costs fell." }] });
    const instagram = await (await request("/social/format", "POST", { summary: pulse.summary, format: "instagram" })).json();
    expect(instagram).toMatchObject({ published: false, simulated: true, format: "instagram", sections: [{ label: "Bildtext", text: pulse.summary }, { label: "Hashtags", text: "#Robotics #Robotics" }] });
    expect(factory).not.toHaveBeenCalled();
    expect((await request("/social/format", "POST", { summary: "x", format: "publish" })).status).toBe(400);
    expect((await request("/pulse/simulate", "POST", { source: "x", topics: [], complexity: "simple", length: "short" }, "https://attacker.invalid")).status).toBe(403);
  });
  it("stores searchable local documents and immutable prompt versions", async () => {
    const { request, dir } = await launch();
    expect((await request("/documents", "POST", { title: "bad", content: "x", collection: "invalid" })).status).toBe(400);
    const doc = await (await request("/documents", "POST", { title: "Roadmap", content: "literal 100%", collection: "projects" })).json();
    expect(await (await request("/documents?q=%25")).json()).toMatchObject([{ id: doc.id }]);
    expect(await (await request("/documents?q=missing")).json()).toEqual([]);
    expect((await request("/documents", "DELETE", { id: doc.id }, "https://attacker.invalid")).status).toBe(403);
    const temporary = await (await request("/documents", "POST", { title: "Remove", content: "temporary", collection: "notes" })).json();
    expect(await (await request("/documents", "DELETE", { id: temporary.id })).json()).toEqual({ deleted: true });
    expect((await request("/documents", "DELETE", { id: temporary.id })).status).toBe(404);
    const p = await (await request("/prompts", "POST", { name: "Draft", body: "first" })).json();
    expect(p.version).toBe(1);
    expect((await (await request("/prompts", "POST", { id: p.id, name: "Draft", body: "second" })).json()).version).toBe(2);
    await new Promise<void>(resolve => server!.close(() => resolve())); server = undefined;
    const data = new DesktopData(dir);
    try { expect(data.documents()).toMatchObject([{ id: doc.id, content: "literal 100%" }]); expect(data.prompts()[0].versions).toMatchObject([{ version: 2, body: "second" }, { version: 1, body: "first" }]); } finally { data.close(); }
  });
  it("persists workflow graphs and records approval decisions without executing them", async () => {
    const { request, dir } = await launch();
    const graph = { nodes: [{ id: "trigger", type: "manual" }, { id: "action", type: "review" }], edges: [{ source: "trigger", target: "action" }] };
    expect((await request("/workflows", "POST", { name: "bad", graph: { ...graph, edges: [{ source: "unknown", target: "action" }] } })).status).toBe(400);
    expect((await request("/workflows", "POST", { name: "Flow", graph }, "https://attacker.invalid")).status).toBe(403);
    const workflow = await (await request("/workflows", "POST", { name: "Flow", graph })).json();
    expect(workflow).toMatchObject({ name: "Flow", graph, executed: false });
    const approval = await (await request("/approvals", "POST", { action: "file change", detail: "Requires review" })).json();
    expect(approval).toMatchObject({ status: "pending", executed: false });
    expect((await request("/approvals/decision", "POST", { id: approval.id, decision: "approved" }, "https://attacker.invalid")).status).toBe(403);
    expect(await (await request("/approvals/decision", "POST", { id: approval.id, decision: "approved" })).json()).toMatchObject({ status: "approved", executed: false });
    expect((await request("/approvals/decision", "POST", { id: approval.id, decision: "denied" })).status).toBe(400);
    await new Promise<void>(resolve => server!.close(() => resolve())); server = undefined;
    const reopened = new DesktopData(dir);
    try { expect(reopened.workflows()[0]).toMatchObject({ id: workflow.id, graph }); expect(reopened.approvals()[0]).toMatchObject({ id: approval.id, status: "approved" }); } finally { reopened.close(); }
  });
  it("persists editable agents and isolates selected-agent chats without running skills", async () => {
    const complete = vi.fn().mockResolvedValue({ completion: { choices: [{ message: { content: "test answer" } }] }, estimatedMonthlySpendUsd: 0 });
    const factory = vi.fn().mockImplementation((options) => ({ model: options.model, getMonthlyEstimate: () => 0, complete } as LocalProvider));
    const { request, dir } = await launch(undefined, { providerFactory: factory });
    const payload = { name: "Researcher", description: "Research", systemPrompt: "Answer carefully", model: "gpt-4o", skills: ["research"] };
    expect((await request("/agents", "POST", payload, "https://attacker.invalid")).status).toBe(403);
    expect((await request("/agents", "POST", { ...payload, model: "unsafe model" })).status).toBe(400);
    const first = await (await request("/agents", "POST", payload)).json();
    const second = await (await request("/agents", "POST", { ...payload, name: "Writer", systemPrompt: "Write briefly", model: "gpt-4.1" })).json();
    expect(first.skills).toEqual(["research"]);
    expect((await request("/chat", "POST", { text: "unknown", agentId: "bad" })).status).toBe(404);
    expect((await request("/chat", "POST", { text: "private research", agentId: first.id })).status).toBe(200);
    expect((await request("/chat", "POST", { text: "writer question", agentId: second.id })).status).toBe(200);
    expect(complete.mock.calls[0][0][0].content).toContain("Answer carefully");
    expect(complete.mock.calls[0][0][0].content).toContain("Behaupte keine nicht ausgeführten Aktionen");
    expect(complete.mock.calls[1][0][0].content).toContain("Write briefly");
    expect(complete.mock.calls[1][0][1]).toEqual({ role: "user", content: "writer question" });
    expect(complete.mock.calls[1][0]).toHaveLength(2);
    expect(complete.mock.calls[0][1]).toEqual([]);
    expect(factory.mock.calls[1][0].model).toBe("gpt-4.1");
    expect((await request("/agents", "POST", { ...payload, id: first.id, name: "Updated" })).status).toBe(200);
    await new Promise<void>(resolve => server!.close(() => resolve())); server = undefined;
    const reopened = new DesktopData(dir);
    try { expect(reopened.agent(first.id)).toMatchObject({ name: "Updated", systemPrompt: "Answer carefully", skills: ["research"] }); expect(reopened.agents()).toHaveLength(2); } finally { reopened.close(); }
  });
  it("persists the Simple/Pro mode without changing unrelated data and rejects unsafe writes", async () => {
    const { request, dir } = await launch(db => db.setKV("unrelated_test", "untouched"));
    expect(await (await request("/mode")).json()).toEqual({ mode: "simple" });
    expect((await request("/mode", "POST", { mode: "pro" }, "https://attacker.invalid")).status).toBe(403);
    expect((await request("/mode", "POST", { mode: "invalid" })).status).toBe(400);
    expect((await request("/mode", "POST", { mode: "pro", extra: true })).status).toBe(400);
    expect(await (await request("/mode", "POST", { mode: "pro" })).json()).toEqual({ mode: "pro" });
    await new Promise<void>(resolve => server!.close(() => resolve())); server = undefined;
    const reopened = new DesktopData(dir);
    expect(reopened.mode()).toBe("pro");
    expect(JSON.parse(fs.readFileSync(path.join(dir, "desktop-config.json"), "utf8")).uiMode).toBe("pro");
    expect(reopened.setMode("simple")).toBe("simple");
    expect(JSON.parse(fs.readFileSync(path.join(dir, "desktop-config.json"), "utf8")).uiMode).toBe("simple");
    reopened.close();
    const db = createDatabase(path.join(dir, "state.db"));
    try { expect(db.getKV("desktop_ui_mode")).toBe("simple"); expect(db.getKV("unrelated_test")).toBe("untouched"); } finally { db.close(); }
  });
  it("migrates a legacy key only after successful encryption and fails closed when vault is unavailable", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "automaton-vault-")); dirs.push(dir);
    const file = path.join(dir, "desktop-config.json"); const secret = "legacy-test-key-never-real";
    fs.writeFileSync(file, JSON.stringify({ apiKey: secret, model: "gpt-4o" }));
    const unavailable = new DesktopData(dir, { ...vault, async available() { return false; } });
    await expect(unavailable.publicConfig()).rejects.toThrow();
    expect(JSON.parse(fs.readFileSync(file, "utf8")).apiKey).toBe(secret);
    const data = new DesktopData(dir, vault);
    const info = await data.publicConfig(); expect(info).toMatchObject({ hasApiKey: true, maskedApiKey: "••••••••", keySource: "safeStorage" });
    const disk = fs.readFileSync(file, "utf8"); expect(disk).not.toContain(secret);
    expect((await data.providerConfig()).apiKey).toBe(secret);
    const disconnected = new DesktopData(dir);
    await expect(disconnected.providerConfig()).rejects.toThrow();
    await expect(disconnected.saveConfig({ apiKey: "another-test-key" })).rejects.toThrow();
    expect(fs.readFileSync(file, "utf8")).toBe(disk);
  });
  it("saves config without ever returning the API key and retains it when blank", async () => {
    const { request, dir } = await launch();
    const secret = "example-test-only-key-123";
    const saved = await request("/config", "POST", { apiKey: secret, model: "gpt-4o", baseURL: "https://api.example.org/v1", dailyLimitUsd: 0.2 });
    const body = await saved.text(); expect(saved.status).toBe(200); expect(body).not.toContain(secret); expect(JSON.parse(body)).toMatchObject({ hasApiKey: true, dailyLimitUsd: 0.2 });
    expect((await request("/config", "POST", { apiKey: "", dailyLimitUsd: 0.3 })).status).toBe(200);
    const disk = fs.readFileSync(path.join(dir, "desktop-config.json"), "utf8");
    expect(disk).not.toContain(secret);
    const config = JSON.parse(disk); expect(config.apiKey).toBeUndefined(); expect(await vault.decrypt(config.encryptedApiKey)).toBe(secret);
    expect(await (await request("/config")).text()).not.toContain(secret);
    expect((await request("/config", "POST", { baseURL: "https://user:pass@example.org/v1" })).status).toBe(400);
    expect((await request("/config", "POST", { dailyLimitUsd: 6 })).status).toBe(400);
    expect((await request("/config", "POST", { apiKey: "bad\nvalue" })).status).toBe(400);
  });
  it("stores a model-specific pair of prices and the opt-in setting", async () => {
    const { request } = await launch();
    expect((await request('/config','POST',{model:'vendor/new',inputPriceUsdPerMillion:2,outputPriceUsdPerMillion:4,allowUnknownModelPrices:true})).status).toBe(200);
    expect(await (await request('/config')).json()).toMatchObject({inputPriceUsdPerMillion:2,outputPriceUsdPerMillion:4,allowUnknownModelPrices:true});
    expect((await request('/config','POST',{inputPriceUsdPerMillion:2,outputPriceUsdPerMillion:null})).status).toBe(400);
    expect((await request('/config','POST',{model:'vendor/other'})).status).toBe(200);
    expect(await (await request('/config')).json()).toMatchObject({inputPriceUsdPerMillion:null,outputPriceUsdPerMillion:null});
  });
  it("reports a missing model price and rejects before contacting the provider", async () => {
    const { request } = await launch();
    await request('/config','POST',{apiKey:'test-only-key',model:'vendor/unknown',baseURL:'https://openrouter.ai/api/v1'});
    const response = await request('/chat','POST',{text:'hello'}); const json = await response.json();
    expect(json.code).toBe('missing_prices'); expect(json.error).toContain('vendor/unknown');
    expect(JSON.stringify(await (await request('/logs')).json())).toContain('vendor/unknown');
  });
  it("reports failed key decryption without exposing key material", async () => {
    const broken: SecretVault = { ...vault, async decrypt() { throw new Error('private detail'); } };
    const { request } = await launch(undefined,{vault:broken});
    await request('/config','POST',{apiKey:'test-only-key',model:'gpt-4o'});
    const response = await request('/chat','POST',{text:'hello'}); const json = await response.json();
    expect(json.code).toBe('secret_decryption'); expect(json.error).toContain('entschlüsselt'); expect(JSON.stringify(json)).not.toContain('private detail');
  });
  it.each([401,402,404])("reports provider HTTP %s and sanitizes secrets in response and log", async status => {
    const secret='secret-for-test-not-real';
    const fake = { model:'gpt-4o', getMonthlyEstimate:()=>0, complete:vi.fn().mockRejectedValue(new APIError(status,{message:`Provider rejected ${secret}`},undefined,undefined)) } as LocalProvider;
    const {request} = await launch(undefined,{providerFactory:()=>fake});
    await request('/config','POST',{apiKey:secret,model:'gpt-4o'});
    const json=await (await request('/chat','POST',{text:'hello'})).json();
    const logs=JSON.stringify(await (await request('/logs')).json());
    expect(json.code).toBe('provider_error'); expect(json.error).toContain(`HTTP ${status}`); expect(json.error).toContain('Provider rejected'); expect(json.error).not.toContain(secret); expect(logs).toContain(`HTTP ${status}`); expect(logs).not.toContain(secret);
  });
  it("distinguishes network errors", async () => {
    const fake = { model:'gpt-4o', getMonthlyEstimate:()=>0, complete:vi.fn().mockRejectedValue(new APIConnectionError({message:'private network detail'})) } as LocalProvider;
    const {request}=await launch(undefined,{providerFactory:()=>fake});
    const json=await (await request('/chat','POST',{text:'hello'})).json();
    expect(json.code).toBe('network_error'); expect(json.error).toContain('Netzwerkfehler'); expect(json.error).not.toContain('private network detail');
  });
  it("rejects cross-origin writes and unsafe autonomous controls", async () => {
    const { request } = await launch();
    expect((await request("/config", "POST", { model: "gpt-4o" }, "https://attacker.invalid")).status).toBe(403);
    for (const route of ["/agent/toggle", "/heartbeat/toggle", "/security/self-modification"]) expect((await request(route, "POST", { enabled: true })).status).toBe(409);
    const status = await (await request("/status")).json(); expect(status).toMatchObject({ agent: "stopped", heartbeat: "stopped", autonomousAvailable: false, monthlyLimitUsd: 5 });
  });
  it("searches and deletes only one named memory entry", async () => {
    const { request } = await launch(db => {
      db.raw.prepare("INSERT INTO working_memory (id,session_id,content,content_type) VALUES (?,?,?,?)").run("test-a", "session", "alpha % literal", "note");
      db.raw.prepare("INSERT INTO working_memory (id,session_id,content,content_type) VALUES (?,?,?,?)").run("test-b", "session", "unrelated", "note");
    });
    const before = await (await request("/memory?q=alpha")).json(); expect(before).toHaveLength(1); expect(before[0].id).toBe("test-a");
    const percent = await (await request("/memory?q=%25")).json(); expect(percent).toHaveLength(1);
    expect((await request("/memory", "DELETE", { kind: "constructor", id: "test-a" })).status).toBe(400);
    expect((await request("/memory", "DELETE", { kind: "working", id: "test-a" }, "https://attacker.invalid")).status).toBe(403);
    expect((await request("/memory", "DELETE", { kind: "working", id: "test-a" })).status).toBe(200);
    const remaining = await (await request("/memory")).json(); expect(remaining).toHaveLength(1); expect(remaining[0].id).toBe("test-b");
  });
  it("serves local tasks, audit and logs without leaking config", async () => {
    const { request } = await launch(db => {
      db.raw.prepare("INSERT INTO goals (id,title,description,created_at) VALUES ('goal1','Example goal','description','2026-01-01')").run();
      db.raw.prepare("INSERT INTO task_graph (id,goal_id,title,description,created_at) VALUES ('task1','goal1','Example task','description','2026-01-01')").run();
      db.raw.prepare("INSERT INTO policy_decisions (id,tool_name,tool_args_hash,risk_level,decision,reason) VALUES ('audit1','test','hash','safe','deny','blocked')").run();
    });
    expect((await (await request("/tasks")).json())[0]).toMatchObject({ title: "Example task", goal_title: "Example goal" });
    expect((await (await request("/audit")).json())[0]).toMatchObject({ decision: "deny" });
    expect((await (await request("/logs")).json()).length).toBeGreaterThan(0);
  });
});
