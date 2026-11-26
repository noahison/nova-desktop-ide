import {describe,it,expect,vi} from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {DesktopData} from "../desktop-data.js";
import {PulseNewsService} from "../desktop-pulse-service.js";
import type {LocalProvider} from "../local-provider.js";

const article=(id:number,title:string)=>({id,title,articleUrl:`https://example.org/${id}`,discussionUrl:`https://example.org/${id}`,publishedAt:"2026-11-26T10:00:00.000Z",snippet:"Snippet",sourceName:"Test"});
const output=(value:unknown)=>({completion:{choices:[{message:{content:JSON.stringify(value)}}]}});
describe("local Pulse background service",()=>{
 it("is opt-in, runs no more than hourly, and stores only positively classified news",async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"nova-pulse-service-"));const data=new DesktopData(dir);let now=Date.parse("2026-11-26T12:00:00Z");
  const complete=vi.fn().mockResolvedValueOnce(output({isAiRelevant:true,reason:"KI"})).mockResolvedValueOnce(output({isAiRelevant:false,reason:"Gadget"})).mockResolvedValue(output({isAiRelevant:false,reason:"kein KI-Thema"}));
  const factory=vi.fn().mockReturnValue({model:"mock",complete,getMonthlyEstimate:()=>0} as LocalProvider);
  const search=vi.fn().mockResolvedValue([article(1,"KI-Modell"),article(2,"Bürosoftware")]);
  try {
   const service=new PulseNewsService(data,factory,search,()=>now);
   expect(service.status().enabled).toBe(false);await service.runIfDue();expect(search).not.toHaveBeenCalled();
   service.setEnabled(true);await service.runIfDue();expect(search).toHaveBeenCalledTimes(1);expect(service.list()).toMatchObject([{title:"KI-Modell",reason:"KI"}]);expect(JSON.stringify(service.list())).not.toContain("Bürosoftware");
   now+=3_599_999;await service.runIfDue();expect(search).toHaveBeenCalledTimes(1);
   now+=1;await service.runIfDue();expect(search).toHaveBeenCalledTimes(2);
   service.setEnabled(false);now+=3_600_000;await service.runIfDue();expect(search).toHaveBeenCalledTimes(2);
   const reloaded=new PulseNewsService(data,factory,search,()=>now);expect(reloaded.status().enabled).toBe(false);expect(reloaded.list()).toHaveLength(1);
  }finally{data.close();fs.rmSync(dir,{recursive:true,force:true});}
 });
 it("fails closed on malformed JSON and rate-limits unsuccessful attempts",async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"nova-pulse-fail-"));const data=new DesktopData(dir);let now=Date.parse("2026-11-26T12:00:00Z");
  const complete=vi.fn().mockResolvedValue({completion:{choices:[{message:{content:"not JSON"}}]}});
  const factory=vi.fn().mockReturnValue({model:"mock",complete,getMonthlyEstimate:()=>0} as LocalProvider);
  const search=vi.fn().mockResolvedValue([article(1,"Verdächtiger Beitrag")]);
  try{const service=new PulseNewsService(data,factory,search,()=>now);service.setEnabled(true);await service.runIfDue();expect(service.list()).toEqual([]);expect(service.status().lastError).toContain("fehlgeschlagen");now+=60_000;await service.runIfDue();expect(search).toHaveBeenCalledTimes(1);}finally{data.close();fs.rmSync(dir,{recursive:true,force:true});}
 });
});
