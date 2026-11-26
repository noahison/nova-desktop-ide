import {describe,it,expect,vi} from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {AddressInfo} from "node:net";
import {createDesktopServer} from "../desktop-server.js";
import {DesktopMonitor} from "../heartbeat/desktop-monitor.js";
import type {LocalProvider} from "../local-provider.js";

describe("desktop streaming upload and monitor endpoints",()=>{
  it("indexes a large upload, sends only relevant chunks, and synchronizes monitor status",async()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),"nova-upload-test-"));
    const token="e".repeat(64), monitor=new DesktopMonitor(async()=>{},1000);
    const complete=vi.fn().mockResolvedValue({completion:{choices:[{message:{content:"OK"}}]},estimatedMonthlySpendUsd:0});
    const server=createDesktopServer(token,{dataDir:dir,desktopMonitor:monitor,providerFactory:()=>({model:"gpt-4o",complete} as unknown as LocalProvider)});
    try {
      await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
      const origin=`http://127.0.0.1:${(server.address() as AddressInfo).port}`, api=`${origin}/${token}/api`;
      const post=(route:string,body:unknown,caller=origin)=>fetch(api+route,{method:"POST",headers:{origin:caller,"content-type":"application/json"},body:JSON.stringify(body)});
      const chat=await (await post("/chats",{})).json();
      expect((await post("/background",{active:true})).status).toBe(200);
      expect((await (await fetch(api+"/background")).json()).active).toBe(true);
      expect((await post("/background",{active:false},"https://attacker.invalid")).status).toBe(403);
      const bytes=Buffer.from("common filler words for local content ".repeat(145000)+" uniquefindingzeta answer");
      expect(bytes.length).toBeGreaterThan(5_000_000);
      const query=new URLSearchParams({chatId:chat.id,name:"large.txt",mime:"text/plain"});
      const upload=await fetch(api+"/chats/upload?"+query,{method:"POST",headers:{origin,"content-type":"application/octet-stream"},body:bytes});
      expect(upload.status).toBe(200); expect((await upload.json()).sections).toBeGreaterThan(2);
      expect((await post("/chat",{chatId:chat.id,text:"uniquefindingzeta"})).status).toBe(200);
      const sent=JSON.stringify(complete.mock.calls[0][0]); expect(sent).toContain("uniquefindingzeta"); expect(sent.length).toBeLessThan(50000);
      expect(fs.readdirSync(dir).filter(n=>n.startsWith(".nova-upload-"))).toEqual([]);
    } finally {monitor.close(); await new Promise<void>(resolve=>server.close(()=>resolve())); fs.rmSync(dir,{recursive:true,force:true});}
  },60000);
});
