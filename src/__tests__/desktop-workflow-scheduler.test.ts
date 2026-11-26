import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DesktopData } from "../desktop-data.js";
import { DesktopWorkflowRunner } from "../desktop-workflows.js";
import { DesktopWorkflowScheduler, nextWorkflowRun } from "../desktop-workflow-scheduler.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir,{recursive:true,force:true}); });
function setup() {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"nova-scheduler-"));dirs.push(dir);
  const data=new DesktopData(dir);
  let now=new Date(2026,4,4,8,0,0).getTime();
  const provider=vi.fn(async () => { throw new Error("No real API calls"); });
  const runner=new DesktopWorkflowRunner(data,provider);
  const scheduler=new DesktopWorkflowScheduler(data,runner,()=>now);
  const graph={nodes:[{id:"a",type:"trigger"}],edges:[]};
  const workflow=data.saveWorkflow({name:"Test",graph});
  const configure=(id=workflow.id) => scheduler.setSchedule({id,enabled:true,interval:"hourly",dailyTime:"09:00",input:"test"});
  return {dir,data,runner,scheduler,workflow,graph,provider,configure,setNow:(n:number)=>{now=n},now:()=>now};
}
const finish=()=>new Promise<void>(resolve=>setImmediate(resolve));

describe("Desktop workflow schedules",()=>{
  it("calculates hourly and local daily future times",()=>{
    const now=new Date(2026,4,4,8,0,0);
    expect(nextWorkflowRun("hourly","09:00",now).getTime()).toBe(now.getTime()+3_600_000);
    expect(nextWorkflowRun("daily","09:15",now)).toEqual(new Date(2026,4,4,9,15,0));
    expect(nextWorkflowRun("daily","08:00",now)).toEqual(new Date(2026,4,5,8,0,0));
    expect(()=>nextWorkflowRun("daily","25:00",now)).toThrow();
  });
  it("persists opt-in, attempts, next time, input and daily limit in SQLite",async()=>{
    const t=setup(); expect(t.scheduler.status()).toMatchObject({dailyLimit:10,todayCount:0,schedules:[]});
    t.scheduler.setLimit(2);t.configure(); t.setNow(t.now()+3_600_000);
    t.scheduler.runIfDue(()=>false);expect(t.scheduler.status().todayCount).toBe(0);
    t.scheduler.runIfDue(()=>true);await finish();expect(t.scheduler.status().todayCount).toBe(1);
    const first=t.scheduler.status().schedules[0];expect(first).toMatchObject({scheduleEnabled:true,scheduleInterval:"hourly",input:"test",lastRunAt:new Date(t.now()).toISOString()});
    t.data.close();
    const reopened=new DesktopData(t.dir);const r=new DesktopWorkflowRunner(reopened,t.provider);const next=new DesktopWorkflowScheduler(reopened,r,()=>t.now());
    expect(next.status()).toMatchObject({dailyLimit:2,todayCount:1,schedules:[first]});reopened.close();
  });
  it("caps attempts across workflows, skips catch-up, and resumes on the next local day",async()=>{
    const t=setup();t.scheduler.setLimit(2);t.configure();
    const second=t.data.saveWorkflow({name:"Second",graph:t.graph});t.configure(second.id);
    t.setNow(t.now()+3_600_000);t.scheduler.runIfDue(()=>true);await finish();t.scheduler.runIfDue(()=>true);await finish();
    expect(t.scheduler.status().todayCount).toBe(2);
    t.setNow(t.now()+5*3_600_000);t.scheduler.runIfDue(()=>true);expect(t.scheduler.status().todayCount).toBe(2);
    t.setNow(new Date(2026,4,5,8,0,0).getTime());t.scheduler.runIfDue(()=>true);await finish();
    expect(t.scheduler.status().todayCount).toBe(1);expect(Date.parse(t.scheduler.status().schedules.find(s=>s.lastRunAt===new Date(t.now()).toISOString())!.nextRunAt!)).toBeGreaterThan(t.now());
    expect(t.provider).not.toHaveBeenCalled();t.data.close();
  });
  it("disables a schedule when its saved graph changes, requiring fresh consent",()=>{
    const t=setup();t.configure();t.data.saveWorkflow({id:t.workflow.id,name:"Test",graph:t.graph});expect(t.scheduler.status().schedules[0].scheduleEnabled).toBe(true);
    t.data.saveWorkflow({id:t.workflow.id,name:"Test",graph:{nodes:[{id:"b",type:"trigger"}],edges:[]}});
    expect(t.scheduler.status().schedules[0]).toMatchObject({scheduleEnabled:false,nextRunAt:null});t.data.close();
  });
  it("rejects invalid inputs and accounts for failed starts before retrying",()=>{
    const t=setup();expect(()=>t.scheduler.setLimit(101)).toThrow();expect(()=>t.scheduler.setLimit(0)).toThrow();
    expect(()=>t.scheduler.setSchedule({id:t.workflow.id,enabled:true,interval:"daily",dailyTime:"99:00",input:""})).toThrow();
    const start=vi.spyOn(t.runner,"start").mockImplementation(()=>{throw new Error("failed")});t.configure();t.setNow(t.now()+3_600_000);
    t.scheduler.runIfDue(()=>true);t.scheduler.runIfDue(()=>true);expect(start).toHaveBeenCalledTimes(1);expect(t.scheduler.status().todayCount).toBe(1);t.data.close();
  });
  it("never claims a due run while the runner is busy",()=>{
    const t=setup();t.configure();t.setNow(t.now()+3_600_000);vi.spyOn(t.runner,"isRunning").mockReturnValue(true);
    t.scheduler.runIfDue(()=>true);expect(t.scheduler.status().todayCount).toBe(0);t.data.close();
  });
  it("stops before the next KI step if a schedule is turned off",async()=>{
    const t=setup();t.data.saveWorkflow({id:t.workflow.id,name:"Test",graph:{nodes:[{id:"d",type:"delay",config:{duration:"40ms"}},{id:"ai",type:"llm",config:{model:"gpt-4o",prompt:"test"}}],edges:[{source:"d",target:"ai"}]}});t.configure();t.setNow(t.now()+3_600_000);t.scheduler.runIfDue(()=>true);await finish();
    t.scheduler.setSchedule({id:t.workflow.id,enabled:false,interval:"hourly",dailyTime:"09:00",input:"test"});await new Promise(r=>setTimeout(r,80));
    expect(t.provider).not.toHaveBeenCalled();expect(t.runner.isRunning()).toBe(false);t.data.close();
  });
});
