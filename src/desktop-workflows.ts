import { randomUUID } from "node:crypto";
import type { DesktopData } from "./desktop-data.js";
import type { LocalProvider } from "./local-provider.js";
import { executionOrder, type WorkflowEdge as Edge, type WorkflowNode as Node } from "./core/workflow-graph.js";
import { isUuid } from "./core/validation.js";

type State = "waiting" | "running" | "success" | "error";
type Run = {id:string;workflowId:string;status:"running"|"success"|"error";nodes:Record<string,{status:State;message?:string;output?:string}>;createdAt:string};

/** Bounded workflow runner. No shell, webhook listener or external dispatch. */
export class DesktopWorkflowRunner {
  private runs = new Map<string, Run>();
  constructor(private data: DesktopData, private provider: (model:string) => Promise<LocalProvider>) {}
  get(id:string) { const run=this.runs.get(id); return run ? structuredClone(run) : undefined; }
  isRunning() { return [...this.runs.values()].some(r => r.status === "running"); }
  start(id:unknown,input:unknown,shouldContinue:()=>boolean=()=>true) {
    if(!isUuid(id) || typeof input!=="string" || input.length>4000) throw new Error("Ungültige Workflow-Eingabe.");
    if(this.isRunning()) throw new Error("Ein Workflow läuft bereits.");
    const saved=this.data.workflow(id); if(!saved) throw new Error("Workflow nicht gefunden.");
    const {order,edges}=executionOrder(saved.graph);
    const run:Run={id:randomUUID(),workflowId:id,status:"running",nodes:Object.fromEntries(order.map(n=>[n.id,{status:"waiting" as State}])),createdAt:new Date().toISOString()};
    if(this.runs.size>=100){const old=[...this.runs].find(([,r])=>r.status!=="running");if(old)this.runs.delete(old[0]);}
    this.runs.set(run.id,run); setImmediate(()=>void this.execute(run,order,edges,input,shouldContinue)); return this.get(run.id)!;
  }
  private async execute(run:Run,order:Node[],edges:Edge[],initial:string,shouldContinue:()=>boolean){
    for(const n of order){
      const state=run.nodes[n.id]!;
      if (!shouldContinue()) { state.status="error"; state.message="Hintergrund-Ausführung beendet."; continue; } const parents=edges.filter(e=>e.target===n.id).map(e=>run.nodes[e.source]!);
      if(parents.some(p=>p.status!=="success")){state.status="error";state.message="Nicht ausgeführt: Vorgänger fehlgeschlagen.";continue;}
      state.status="running";
      try{
        const text=parents.length?parents.map(p=>p.output??"").join("\n").slice(0,10000):initial; const c=n.config??{};let result=text;
        switch(n.type){
          case "trigger": state.message="Workflow gestartet; kein Webhook-Listener."; break;
          case "delay": {const m=String(c.duration??"").match(/^(\d{1,4})(ms|s)$/);if(!m)throw new Error("Dauer als 0ms bis 5s angeben.");const ms=Number(m[1])*(m[2]==="s"?1000:1);if(ms>5000)throw new Error("Maximal 5 Sekunden Verzögerung.");await new Promise(r=>setTimeout(r,ms));break;}
          case "filter": {const expression=String(c.expression??"");if(!expression.startsWith("contains:")||!expression.slice(9))throw new Error("Filterformat: contains:Suchtext");if(!text.includes(expression.slice(9)))throw new Error("Filterbedingung nicht erfüllt; Folgeschritte gestoppt.");break;}
          case "llm": {const model=String(c.model??"");const prompt=String(c.prompt??"");if(!/^[A-Za-z0-9._:/-]{1,120}$/.test(model)||!prompt.trim()||prompt.length>4000)throw new Error("Modell und Prompt prüfen.");try {const p=await this.provider(model);const r=await p.complete([{role:"system",content:"Du bist ein hilfreicher Assistent. Führe keine Aktionen aus."},{role:"user",content:prompt.replaceAll("{{body}}",text).slice(0,8000)}],[]);result=(r.completion.choices[0]?.message.content??"").slice(0,10000);} catch {throw new Error("Anbieteranfrage fehlgeschlagen. Konfiguration, Preise, Budget und Verbindung prüfen.");}break;}
          case "store": {const title=String(c.title??"Workflow-Vorschlag").slice(0,200);const proposed=this.data.createApproval({action:"save_document",detail:`Workflow ${run.workflowId}: ${title}`,payload:{collection:"notes",title,content:text}});state.message=`Dokument wartet auf Freigabe: ${proposed.id}`;break;}
          case "output": {if(String(c.channel??"") && c.channel!=="local")throw new Error("Externe Ausgaben sind gesperrt; Kanal muss local sein.");state.message="Nur lokales Ergebnis; nicht veröffentlicht.";break;}
          default: throw new Error(`Node-Typ ${n.type} wird nicht unterstützt.`);
        }
        state.output=result;state.status="success";
      }catch(e){state.status="error";state.message=e instanceof Error?e.message.slice(0,500):"Node fehlgeschlagen.";}
    }
    run.status=Object.values(run.nodes).some(n=>n.status==="error")?"error":"success";
    this.data.log(`Workflow ${run.workflowId} beendet: ${run.status}.`);
  }
}
