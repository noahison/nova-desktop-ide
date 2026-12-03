import {useEffect,useState,type FormEvent} from "react";
import {Link} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {QueryClientProvider} from "@tanstack/react-query";
import {apiPost} from "@/lib/api";
import {errorText} from "@/lib/errors";
import {queryClient} from "@/lib/queryClient";
import {useDesktopConfig,usePrompts} from "@/lib/queries";
import {Bento,CardHead} from "@/components/nova/visual";
import {PageHeader,btn} from "@/components/nova/primitives";
type Result={answer:string;model:string;durationMs:number;usage:{total_tokens?:number}|null};
function PromptStudioView(){
 const {t}=useTranslation();
 const promptsQuery=usePrompts();
 const configQuery=useDesktopConfig();
 const prompts=promptsQuery.data??[];
 const [id,setId]=useState("");const [name,setName]=useState("");const [body,setBody]=useState("");const [selection,setSelection]=useState("");const [model,setModel]=useState("");const [input,setInput]=useState("");const [message,setMessage]=useState("");const [results,setResults]=useState<Result[]>([]);const [busy,setBusy]=useState(false);
 async function load(){const result=await promptsQuery.refetch();if(result.error)setMessage(errorText(result.error)||t("prompts.unavailable"));}
 useEffect(()=>{const next=configQuery.data?.model;if(next)setModel(current=>current||next);},[configQuery.data]);
 useEffect(()=>{if(promptsQuery.error)setMessage(errorText(promptsQuery.error)||t("prompts.unavailable"));else if(configQuery.error)setMessage(errorText(configQuery.error)||t("prompts.modelUnavailable"));},[promptsQuery.error,configQuery.error,t]);
 function select(value:string){setId(value);const p=prompts.find(x=>x.id===value);setName(p?.name??"");setBody(p?.versions[0]?.body??"")}
 async function save(e:FormEvent){e.preventDefault();try{const p=await apiPost<{id:string;version:number}>("/prompts",{...(id?{id}:{}),name,body});await load();setId(p.id);setSelection(`${p.id}|${p.version}`);setMessage(t("prompts.saved",{version:p.version}))}catch(e){setMessage(errorText(e)||t("prompts.saveFailed"))}}
 async function run(){const [pid,v]=selection.split("|");if(!pid||!v||!input.trim())return;if(!window.confirm(t("prompts.confirm")))return;setBusy(true);setMessage(t("prompts.running"));try{const r=await apiPost<Result>("/prompts/test",{id:pid,version:Number(v),model,input});setResults(old=>[r,...old]);setMessage(t("prompts.done"))}catch(e){setMessage(errorText(e)||t("prompts.failed"))}finally{setBusy(false)}}
 const f="mt-2 w-full rounded-lg border border-line bg-page p-3 text-ink";
 return <div className="flex h-full min-h-0" data-testid="customize-hub"><aside className="flex w-52 shrink-0 flex-col gap-1 border-r border-line bg-panel p-3"><h2 className="text-[13px] font-medium text-ink">{t("workbench.customize.title")}</h2><a className="px-1 py-1 text-[13px] text-ink-2 hover:text-ink" href="#customize-prompts">{t("workbench.customize.prompts")}</a><Link className="px-1 py-1 text-[13px] text-ink-2 hover:text-ink" to="/assistants">{t("workbench.customize.skills")}</Link><Link className="px-1 py-1 text-[13px] text-ink-2 hover:text-ink" to="/security">{t("workbench.customize.policies")}</Link><Link className="px-1 py-1 text-[13px] text-ink-2 hover:text-ink" to="/security">{t("workbench.customize.tools")}</Link></aside><div id="customize-prompts" className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4"><div className="space-y-6"><PageHeader title={t("nav.prompts")} description={t("prompts.description")}/><p role="status" className="text-ink-2">{message}</p><div className="grid gap-4 lg:grid-cols-2"><Bento><CardHead title={t("prompts.version")}/><form onSubmit={save} className="space-y-4"><label className="block">{t("prompts.prompt")}<select className={f} value={id} onChange={e=>select(e.target.value)}><option value="">{t("prompts.newPrompt")}</option>{prompts.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label className="block">{t("prompts.name")}<input className={f} required maxLength={200} value={name} onChange={e=>setName(e.target.value)}/></label><label className="block">{t("prompts.body")}<textarea className={f} required maxLength={10000} value={body} onChange={e=>setBody(e.target.value)}/></label><button className={btn.primary}>{t("prompts.save")}</button></form></Bento><Bento><CardHead title={t("prompts.test")}/><p className="text-sm text-ink-3">{t("prompts.testHint")}</p><label className="block mt-4">{t("prompts.pick")}<select className={f} value={selection} onChange={e=>setSelection(e.target.value)}><option value="">{t("prompts.pickPlaceholder")}</option>{prompts.flatMap(p=>p.versions.map(v=><option key={`${p.id}|${v.version}`} value={`${p.id}|${v.version}`}>{p.name} · {v.version}</option>))}</select></label><label className="block mt-4">{t("prompts.model")}<input className={f} value={model} onChange={e=>setModel(e.target.value)}/></label><label className="block mt-4">{t("prompts.input")}<textarea className={f} maxLength={4000} value={input} onChange={e=>setInput(e.target.value)}/></label><button className={`${btn.primary} mt-4`} disabled={busy||!selection||!input.trim()} onClick={()=>void run()}>{t("prompts.send")}</button>{results.map((r,i)=><article key={i} className="border-t border-line py-4"><strong>{r.model}</strong><p className="whitespace-pre-wrap">{r.answer}</p><p className="text-sm text-ink-3">{t("prompts.tokens",{ms:r.durationMs,tokens:r.usage?.total_tokens??t("prompts.unreported")})}</p></article>)}</Bento></div></div></div></div>
}

export default function PromptStudio(){
 return <QueryClientProvider client={queryClient}><PromptStudioView /></QueryClientProvider>;
}
