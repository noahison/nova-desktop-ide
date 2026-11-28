import {useEffect,useState} from "react";
import {useTranslation} from "react-i18next";
import {apiGet,apiPost} from "@/lib/api";
import {Bento,CardHead} from "@/components/nova/visual";
import {PageHeader,btn} from "@/components/nova/primitives";
type Approval={id:string;action:string;detail:string;status:string;createdAt:string;payload:unknown;execution:unknown};
type Audit={created_at:string;tool_name:string;decision:string;reason:string};
type Quarantine={id:string;name:string;repository:string;commit:string;digest:string;files:number;preview:string};
export default function Security(){
 const {t}=useTranslation();
 const [approvals,setApprovals]=useState<Approval[]>([]);const [audit,setAudit]=useState<Audit[]>([]);const [skills,setSkills]=useState<Quarantine[]>([]);const [message,setMessage]=useState("");
 async function load(){try{const [a,b,c]=await Promise.all([apiGet<Approval[]>("/approvals"),apiGet<Audit[]>("/audit"),apiGet<Quarantine[]>("/skills/quarantine")]);setApprovals(a);setAudit(b);setSkills(c)}catch(e){setMessage(e instanceof Error?e.message:t("security.loadFailed"))}}
 useEffect(()=>{void load()},[t]);
 async function propose(id:string){try{await apiPost("/skills/propose",{id});setMessage(t("security.proposed"));await load()}catch(e){setMessage(e instanceof Error?e.message:t("security.proposeFailed"))}}
 async function decide(a:Approval,decision:"approved"|"denied"){
  const explanation=a.action==="save_document"&&a.payload?t("security.saveDoc"):a.action==="activate_skill"?t("security.activate"):t("security.loggedOnly");
  if(!window.confirm(`${decision==="approved"?t("security.approve"):t("security.deny")}? ${decision==="approved"?explanation:t("security.notRun")}`))return;
  try{await apiPost("/approvals/decision",{id:a.id,decision});setMessage(t("security.saved"));await load()}catch(e){setMessage(e instanceof Error?e.message:t("security.decideFailed"))}
 }
 return <div className="space-y-6"><PageHeader title={t("nav.security")} description={t("security.description")}/><Bento><CardHead title={t("security.guardTitle")}/><p className="text-sm text-ink-2">{t("security.guardBody")}</p></Bento><p role="status" className="text-ink-2">{message}</p>
 <Bento><CardHead title={t("security.quarantine")}/><p className="text-sm text-ink-3">{t("security.quarantineHint")}</p>{!skills.length&&<p className="mt-3 text-ink-3">{t("security.noneQuarantine")}</p>}{skills.map(s=><article key={s.id} className="border-b border-line py-4"><strong>{s.name}</strong><p className="break-all text-sm text-ink-3">{t("security.files",{repository:s.repository,commit:s.commit,files:s.files,digest:s.digest})}</p><pre className="my-3 max-h-64 overflow-auto whitespace-pre-wrap text-sm text-ink-2">{s.preview}</pre><button className={btn.ghost} onClick={()=>void propose(s.id)}>{t("security.propose")}</button></article>)}</Bento>
 <Bento><CardHead title={t("security.approvals")}/><p className="text-sm text-ink-3">{t("security.approvalsHint")}</p>{!approvals.length&&<p className="mt-3 text-ink-3">{t("security.noneApprovals")}</p>}{approvals.map(a=><article key={a.id} className="border-b border-line py-4"><strong>{a.action} · {a.status}</strong><p>{a.detail}</p>{a.payload!==null&&<pre className="max-h-80 overflow-auto whitespace-pre-wrap text-sm text-ink-2">{JSON.stringify(a.payload,null,2)}</pre>}{a.execution!==null&&<pre className="overflow-auto whitespace-pre-wrap text-sm text-ink-2">{JSON.stringify(a.execution,null,2)}</pre>}{a.status==="pending"&&<div className="mt-3 flex gap-2"><button className={btn.primary} onClick={()=>void decide(a,"approved")}>{t("security.approve")}</button><button className={btn.ghost} onClick={()=>void decide(a,"denied")}>{t("security.deny")}</button></div>}</article>)}</Bento><Bento><CardHead title={t("security.audit")}/>{audit.length?audit.map((x,i)=><article key={i} className="border-b border-line py-3"><strong>{x.tool_name} · {x.decision}</strong><p>{x.reason}</p><small className="text-ink-3">{x.created_at}</small></article>):<p className="text-ink-3">{t("security.noneAudit")}</p>}</Bento></div>
}
