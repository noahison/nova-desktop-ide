import {useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent} from "react";
import {Link, useNavigate} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {Activity, ArrowRight, Bot, CircleCheck, Coins, FolderKanban, MessageSquare, Newspaper, ShieldCheck, Sparkles, Zap} from "lucide-react";
import {apiGet, apiPost} from "@/lib/api";
import {queueChatLaunch} from "@/lib/chat-launch";
import {rememberActiveChat, setChatDraft} from "@/lib/chat-drafts";
import {errorText} from "@/lib/errors";
import {useMode} from "@/lib/mode";
import {btn} from "@/components/nova/primitives";
import {Bento, CardHead, IconBadge, Pill, Ring, StatCard, ThickBar} from "@/components/nova/visual";

type Status={agent:string;heartbeat:string;monthlyEstimatedUsd:number;monthlyLimitUsd:number;dailyEstimatedUsd:number;reason:string};
type Log={time:string;message:string};
type Agent={id:string;name:string;description:string;model:string};
type Task={id:string;title:string;status:string;goal_title:string};
type Doc={id:string;title:string;content:string;collection:string};
const money=(x:number)=>`$${x.toFixed(4)}`;

export default function Dashboard(){
 const {t}=useTranslation();
 const {isPro}=useMode(); const navigate=useNavigate();
 const [status,setStatus]=useState<Status|null>(null); const [logs,setLogs]=useState<Log[]>([]); const [agents,setAgents]=useState<Agent[]>([]); const [tasks,setTasks]=useState<Task[]>([]); const [docs,setDocs]=useState<Doc[]>([]); const [error,setError]=useState(""); const [q,setQ]=useState(""); const [starting,setStarting]=useState(false); const [startError,setStartError]=useState(""); const [loaded,setLoaded]=useState(false);
 const startingRef=useRef(false);
 useEffect(()=>{let alive=true;const refresh=async()=>{try{const [s,l,a,taskRows,d]=await Promise.all([apiGet<Status>("/status"),apiGet<Log[]>("/logs"),apiGet<Agent[]>("/agents"),apiGet<Task[]>("/tasks"),apiGet<Doc[]>("/documents")]);if(alive){setStatus(s);setLogs(l);setAgents(a);setTasks(taskRows);setDocs(d.filter(x=>x.collection==="projects"));setError("");setLoaded(true)}}catch(e){if(alive){setError(errorText(e)||t("dashboard.unavailable"));setLoaded(true)}}};void refresh();const timer=window.setInterval(()=>void refresh(),3000);return()=>{alive=false;window.clearInterval(timer)}},[t]);
 const completed=tasks.filter(task=>task.status==="completed").length;const pct=tasks.length?Math.round(completed/tasks.length*100):0;const budget=status?.monthlyLimitUsd?Math.min(100,Math.round(status.monthlyEstimatedUsd/status.monthlyLimitUsd*100)):0;
 async function startTask(send=true){
  const text=q.trim();
  if(!text||startingRef.current)return;
  startingRef.current=true; setStarting(true); setStartError("");
  try{
   const created=await apiPost<{id?:unknown;name?:unknown}>("/chats",{});
   if(typeof created?.id!=="string"||!created.id)throw new Error(t("dashboard.startFailed"));
   const name=typeof created.name==="string"&&created.name?created.name:"Neuer Chat";
   rememberActiveChat(created.id);
   setChatDraft(created.id, text);
   queueChatLaunch({chatId:created.id,text,name,send});
   setQ("");
   navigate("/chat");
  }catch(err){setStartError(errorText(err)||t("dashboard.startFailed"));}
  finally{startingRef.current=false; setStarting(false);}
 }
 function ask(e:FormEvent){e.preventDefault();void startTask(true);}
 function openCard(path:string){
  return (event:ReactMouseEvent<HTMLElement>)=>{
   const target=event.target as HTMLElement|null;
   if(target?.closest("a,button"))return;
   navigate(path);
  };
 }
 function onAskKey(e:ReactKeyboardEvent<HTMLTextAreaElement>){
  if(e.key!=="Enter"||e.shiftKey||e.nativeEvent.isComposing)return;
  e.preventDefault();
  void startTask();
 }
 const quick=[{icon:Bot,label:t("dashboard.assistants"),value:loaded&&!error?String(agents.length):"—",to:"/assistants"},{icon:FolderKanban,label:t("dashboard.docs"),value:loaded&&!error?String(docs.length):"—",to:"/projects"},{icon:MessageSquare,label:t("dashboard.tasks"),value:loaded&&!error?String(tasks.length):"—",to:"/chat"}];
 return <div className="space-y-6" data-testid="dashboard-view">
  <Bento glow className="overflow-hidden p-8 xl:p-10" testId="dashboard-hero"><div className="grid grid-cols-12 items-center gap-8"><div className="col-span-12 xl:col-span-8"><div className="micro-label text-amber">{t("dashboard.eyebrow")}</div><h1 className={`mt-3 font-semibold leading-[1.08] tracking-[-0.035em] text-ink ${isPro?"text-[34px]":"text-[42px]"}`}>{t("nav.dashboard")}</h1><p className="mt-3 max-w-xl text-[17px] leading-relaxed text-ink-2">{t("dashboard.lead")}</p><p className="mt-7 text-sm font-medium text-ink" data-testid="composer-target">{t("dashboard.target",{name:t("chat.newChat")})}</p><form onSubmit={ask} className="mt-3 flex flex-wrap items-end gap-2"><textarea value={q} onChange={e=>setQ(e.target.value)} onKeyDown={onAskKey} rows={2} maxLength={4000} aria-label={t("dashboard.question")} placeholder={t("dashboard.placeholder")} className="min-h-12 min-w-[200px] flex-1 resize-none rounded-xl border border-line bg-page px-4 py-3 text-ink outline-none placeholder:text-ink-2 focus:border-amber"/><button type="button" className={btn.ghost} disabled={starting||!q.trim()} onClick={()=>void startTask(false)}>{t("dashboard.prepare")}</button><button type="submit" className={btn.primary} disabled={starting||!q.trim()}>{t("dashboard.start")} <ArrowRight className="size-4"/></button></form>{startError&&<p role="alert" className="mt-3 text-sm text-err">{startError}</p>}<p className="mt-3 text-sm leading-5 text-ink-2">{t("dashboard.prepareNote")} {t("dashboard.startNote")}</p></div><div className="col-span-12 grid grid-cols-1 gap-3 sm:grid-cols-3 xl:col-span-4 xl:grid-cols-1">{quick.map(m=><Link key={m.to} to={m.to} className="flex items-center gap-4 rounded-xl border border-line bg-page/50 px-4 py-3 hover:bg-raised"><IconBadge icon={m.icon} hue="amber"/><span className="flex-1 text-sm text-ink-2">{m.label}</span><strong className="num text-xl">{m.value}</strong></Link>)}</div></div></Bento>
  {error&&<p role="alert" className="text-err">{error}</p>}
  {isPro&&<div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4"><StatCard to="/analytics" testId="kpi-today" label={t("dashboard.today")} value={status?money(status.dailyEstimatedUsd):"—"} sub={t("dashboard.localEstimate")} icon={Coins}/><StatCard to="/analytics" testId="kpi-month" label={t("dashboard.month")} value={status?money(status.monthlyEstimatedUsd):"—"} sub={t("dashboard.notInvoice")} icon={Activity} hue="sage"/><StatCard to="/assistants" testId="kpi-assistants" label={t("dashboard.assistants")} value={loaded&&!error?String(agents.length):"—"} sub={t("dashboard.storedLocally")} icon={Bot} hue="sky"/><StatCard to="/projects#tasks" testId="kpi-tasks" label={t("dashboard.tasks")} value={loaded&&!error?String(tasks.length):"—"} sub={t("dashboard.lastLoaded")} icon={Zap} hue="coral"/></div>}
  <div className="grid grid-cols-12 gap-5" data-testid="dashboard-cards">
   <Bento hover className="col-span-12 flex cursor-pointer flex-col lg:col-span-6 xl:col-span-4" testId="active-focus-card" onClick={openCard("/projects#tasks")}><CardHead title={t("dashboard.focus")} icon={Zap} hue="amber" action={<Pill tone="neutral">{t("dashboard.local")}</Pill>}/><div className="flex flex-1 items-center gap-6"><Ring value={pct} size={148} stroke={12} testId="active-focus-ring"><div><div className="num text-[32px] font-semibold">{loaded&&!error&&tasks.length?`${pct}%`:"—"}</div><div className="mt-1 text-xs text-ink-3">{tasks.length?t("dashboard.doneWord"):t("dashboard.noTasks")}</div></div></Ring><div><p className="text-lg font-semibold">{loaded&&!error?t("dashboard.count",{done:completed,total:tasks.length}):t("dashboard.loading")}</p><p className="mt-2 text-sm text-ink-3">{t("dashboard.focusNote")}</p></div></div><Link to="/projects#tasks" className={`${btn.ghost} mt-6 self-start`}>{t("dashboard.viewTasks")} <ArrowRight className="size-4"/></Link></Bento>
   <Bento hover className="col-span-12 cursor-pointer lg:col-span-6 xl:col-span-4" testId="quick-assistants-card" onClick={openCard("/assistants")}><CardHead title={t("dashboard.yourAssistants")} icon={Sparkles} hue="sky" action={<Link to="/assistants" className={btn.quiet}>{t("dashboard.all")}</Link>}/>{agents.length?<div className="grid grid-cols-2 gap-3">{agents.slice(0,4).map(a=><Link key={a.id} to={`/chat?a=${encodeURIComponent(a.id)}`} className="rounded-xl border border-line bg-page/50 p-4 hover:bg-raised"><IconBadge icon={Bot} hue="sky"/><div className="mt-3 truncate font-semibold">{a.name}</div>{isPro&&<div className="mt-1 truncate text-xs text-ink-3">{a.model}</div>}</Link>)}</div>:<div className="rounded-xl border border-dashed border-line p-5 text-ink-3">{loaded&&!error?t("dashboard.noAssistants"):t("dashboard.loading")}</div>}<Link to="/assistants" className={`${btn.ghost} mt-5`}>{t("dashboard.manageAssistants")} <ArrowRight className="size-4"/></Link></Bento>
   <Bento hover className="col-span-12 flex cursor-pointer flex-col justify-between xl:col-span-4" testId="dashboard-pulse-teaser" onClick={openCard("/pulse")}><CardHead title={t("nav.pulse")} icon={Newspaper} hue="coral"/><div><p className="text-[22px] font-semibold">{t("dashboard.pulseLead")}</p><p className="mt-3 text-sm leading-relaxed text-ink-2">{t("dashboard.pulseBody")}</p></div><Link to="/pulse" className={`${btn.primary} mt-6 self-start`}>{t("dashboard.openPulse")} <ArrowRight className="size-4"/></Link></Bento>
   <Bento hover className="col-span-12 cursor-pointer lg:col-span-7" testId="dashboard-projects-card" onClick={openCard("/projects")}><CardHead title={t("dashboard.currentProjects")} icon={FolderKanban} hue="sage" action={<Link to="/projects" className={btn.quiet}>{t("dashboard.all")} <ArrowRight className="size-4"/></Link>}/>{docs.length?<div className="grid gap-3 md:grid-cols-2">{docs.slice(0,4).map(d=><Link key={d.id} to="/projects" className="rounded-xl border border-line bg-page/50 p-4 hover:bg-raised"><div className="flex items-center gap-3"><IconBadge icon={FolderKanban} hue="sage" size="sm"/><strong className="truncate">{d.title}</strong></div><p className="mt-3 line-clamp-2 text-sm text-ink-3">{d.content||t("dashboard.projectDoc")}</p></Link>)}</div>:<p className="text-ink-3">{loaded&&!error?t("dashboard.noProjects"):t("dashboard.loading")}</p>}</Bento>
   <Bento hover className="col-span-12 cursor-pointer lg:col-span-5" testId="dashboard-budget-card" onClick={openCard("/analytics")}><CardHead title={t("dashboard.budgetTitle")} icon={ShieldCheck} hue="amber"/><div className="flex items-center justify-between"><span className="text-ink-2">{t("dashboard.monthlyEstimated")}</span><strong>{status?`${money(status.monthlyEstimatedUsd)} / $${status.monthlyLimitUsd.toFixed(2)}`:"—"}</strong></div><ThickBar value={budget} className="mt-4"/><p className="mt-3 text-xs text-ink-3">{t("dashboard.budgetNote")}</p><div className="mt-6 flex items-center gap-2"><CircleCheck className="size-4 text-sage"/><span className="text-sm text-ink-2">{t("dashboard.budgetHint")}</span></div><Link to="/settings" className={`${btn.ghost} mt-4`}>{t("nav.settings")} <ArrowRight className="size-4"/></Link></Bento>
   {isPro&&<Bento hover className="col-span-12 cursor-pointer" testId="event-stream" onClick={openCard("/monitor")}><CardHead title={t("dashboard.activity")} icon={Activity} hue="sage" action={<Pill tone="ok">{t("dashboard.every3s")}</Pill>}/><div className="max-h-64 space-y-2 overflow-auto">{logs.length?logs.slice().reverse().map((l,i)=><div key={`${l.time}-${i}`} className="grid gap-2 rounded-lg bg-page/50 px-4 py-3 text-sm sm:grid-cols-[180px_1fr]"><time className="font-mono text-ink-3">{l.time}</time><span className="break-words text-ink-2">{l.message}</span></div>):<p className="text-ink-3">{t("dashboard.noActivity")}</p>}</div></Bento>}
  </div>
 </div>
}
