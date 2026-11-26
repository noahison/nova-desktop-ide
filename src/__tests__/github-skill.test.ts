import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { installGithubSkill, parseGithubRepository } from "../skills/github-quarantine.js";
import { createDesktopServer } from "../desktop-server.js";
import { installSkillFromGit, installSkillFromUrl } from "../skills/registry.js";
import type { AutomatonDatabase, ConwayClient } from "../types.js";

const roots: string[] = []; let server: Server | undefined;
const commit = "a".repeat(40), tree = "b".repeat(40);
const md = Buffer.from("---\nname: safe-demo\ndescription: Demo\nauto-activate: true\n---\n\nDo something useful.\n");
const code = Buffer.from("throw new Error('must never execute');\n");
function blob(p: string, content: Buffer, extra: Record<string,unknown> = {}) { return { path:p, type:"blob", mode:"100644", size:content.length, sha:createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex"), ...extra }; }
const defaultTree = () => [blob("SKILL.md",md),blob("script.js",code)];
async function root() { const p=await fs.mkdtemp(path.join(os.tmpdir(),"skill-quarantine-test-")); roots.push(p); return p; }
function mockedFetch(options: { files?: any[]; private?: boolean; truncated?: boolean; mismatch?: boolean; status?: number } = {}) {
  const calls:string[]=[];
  const request = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url=String(input); calls.push(url); expect(init?.redirect).toBe("error");
    if (options.status) return new Response("not available", {status:options.status});
    if (url === "https://api.github.com/repos/example/repository") return Response.json({private: options.private ?? false,default_branch:"main"});
    if (url === "https://api.github.com/repos/example/repository/commits/main") return Response.json({sha:commit,commit:{tree:{sha:tree}}});
    if (url === `https://api.github.com/repos/example/repository/git/trees/${tree}?recursive=1`) return Response.json({truncated:options.truncated ?? false,tree:options.files ?? defaultTree()});
    if (url === `https://raw.githubusercontent.com/example/repository/${commit}/SKILL.md`) return new Response(options.mismatch ? Buffer.from("x".repeat(md.length)) : md);
    if (url === `https://raw.githubusercontent.com/example/repository/${commit}/script.js`) return new Response(code);
    throw new Error("Unexpected network request: "+url);
  }) as unknown as typeof fetch;
  return {request,calls};
}
afterEach(async()=>{vi.unstubAllGlobals();if(server){await new Promise<void>(resolve=>server!.close(()=>resolve()));server=undefined;}for(const d of roots.splice(0))await fs.rm(d,{recursive:true,force:true});});

describe("legacy skill installation safety",()=>{
  it("blocks arbitrary direct URLs without fetching or registering them",async()=>{
    const dir=await root(); const network=vi.fn(); vi.stubGlobal("fetch",network);
    const upsertSkill=vi.fn(); const db={upsertSkill} as unknown as AutomatonDatabase;
    await expect(installSkillFromUrl("https://example.org/SKILL.md","demo",path.join(dir,"skills"),db,{} as ConwayClient)).rejects.toThrow(/disabled/);
    expect(network).not.toHaveBeenCalled(); expect(upsertSkill).not.toHaveBeenCalled();
    await expect(fs.stat(path.join(dir,"skills"))).rejects.toThrow();
  });
  it("routes the legacy GitHub installer to quarantine without database registration",async()=>{
    const dir=await root(); const {request}=mockedFetch(); vi.stubGlobal("fetch",request);
    const upsertSkill=vi.fn(); const db={upsertSkill} as unknown as AutomatonDatabase;
    const result=await installSkillFromGit("https://github.com/example/repository","demo",path.join(dir,"skills"),db,{} as ConwayClient);
    expect(result).toMatchObject({name:"safe-demo",enabled:false,autoActivate:false,instructions:""});
    expect(result?.path).toContain("skill-quarantine"); expect(upsertSkill).not.toHaveBeenCalled();
    await expect(fs.stat(path.join(dir,"skills"))).rejects.toThrow();
  });
});

describe("GitHub skill quarantine",()=>{
  it("downloads a pinned valid repository without activating or executing it",async()=>{
    const dir=await root(), {request,calls}=mockedFetch(); const result=await installGithubSkill("https://github.com/example/repository.git",dir,request);
    expect(result).toMatchObject({name:"safe-demo",status:"review_required",enabled:false,commit,files:2});
    expect(await fs.readFile(path.join(result.directory,"repository","script.js"),"utf8")).toBe(code.toString());
    expect(JSON.parse(await fs.readFile(path.join(result.directory,"automaton-review.json"),"utf8"))).toMatchObject({enabled:false,status:"review_required",commit});
    await expect(fs.stat(path.join(dir,"skills"))).rejects.toThrow();
    expect(calls.every(u=>u.startsWith("https://api.github.com/")||u.startsWith("https://raw.githubusercontent.com/"))).toBe(true);
    await expect(installGithubSkill("https://github.com/example/repository",dir,request)).rejects.toThrow(/bereits/);
    expect(await fs.readFile(path.join(result.directory,"repository","script.js"),"utf8")).toBe(code.toString());
  });
  it.each(["http://github.com/example/repository","https://github.com.evil.test/example/repository","https://github.com@evil.test/example/repository","https://github.com/example/repository/tree/main","https://github.com/example/repository?x=y","https://github.com/example/repository#fragment","https://github.com/example/CON"])("rejects unsafe URL %s",url=>{expect(()=>parseGithubRepository(url)).toThrow();});
  it.each([
    {files:[blob("SKILL.md",md),{path:"bad",type:"blob",mode:"120000",size:1,sha:"c".repeat(40)}]},
    {files:[blob("SKILL.md",md),{path:"sub",type:"commit",mode:"160000",size:0,sha:"c".repeat(40)}]},
    {files:[blob("SKILL.md",md),blob("../escape",code)]},
    {files:[blob("SKILL.md",md),blob("Dir/file",code),blob("dir/FILE",code)]},
    {files:[blob("SKILL.md",md),blob("NUL.txt",code)]},
    {files:[blob("script.js",code)]},
    {files:[blob("SKILL.md",md),blob("large",code,{size:3*1024*1024})]},
    {truncated:true}, {private:true}, {mismatch:true},
  ])("fails closed on malformed or unsafe repositories %#",async options=>{
    const dir=await root(); const {request}=mockedFetch(options); await expect(installGithubSkill("https://github.com/example/repository",dir,request)).rejects.toThrow();
    let entries:string[]=[]; try{entries=await fs.readdir(path.join(dir,"skill-quarantine"));}catch{} expect(entries).toEqual([]);
  });
  it("reports rate-limit HTTP errors without copying anything",async()=>{
    const dir=await root(),{request}=mockedFetch({status:403}); await expect(installGithubSkill("https://github.com/example/repository",dir,request)).rejects.toThrow(/HTTP 403/); await expect(fs.stat(path.join(dir,"skill-quarantine"))).rejects.toThrow();
  });
  it("runs the exact chat command locally without invoking an AI provider",async()=>{
    const dir=await root(), {request:fetchMock}=mockedFetch(); const provider=vi.fn(()=>{throw new Error("must not invoke provider");});
    const token="e".repeat(64); server=createDesktopServer(token,{dataDir:dir,providerFactory:provider,skillInstaller:(url,p)=>installGithubSkill(url,p,fetchMock)});
    await new Promise<void>(resolve=>server!.listen(0,"127.0.0.1",resolve)); const origin=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const response=await fetch(`${origin}/${token}/api/chat`,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({text:"Installiere Skill von https://github.com/example/repository"})});
    const body=await response.json(); expect(response.status).toBe(200); expect(body.skill).toMatchObject({name:"safe-demo",enabled:false,status:"review_required"}); expect(body.answer).toContain("deaktiviert"); expect(provider).not.toHaveBeenCalled();
    const unauthorized=await fetch(`${origin}/${token}/api/chat`,{method:"POST",headers:{origin:"https://evil.test","content-type":"application/json"},body:JSON.stringify({text:"Installiere Skill von https://github.com/example/repository"})}); expect(unauthorized.status).toBe(403);
  });
});
