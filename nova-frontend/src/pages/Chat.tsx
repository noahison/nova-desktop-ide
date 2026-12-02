import { useEffect, useRef, useState, type FormEvent, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { apiGet, apiPost, apiDelete, apiUpload } from "@/lib/api";
import { claimChatLaunch, completeChatLaunch, peekChatLaunch, releaseChatLaunch, type ChatLaunch } from "@/lib/chat-launch";
import { clearChatDraft, getLastActiveChatId, moveChatDraft, rememberActiveChat, setChatDraft, useChatDraft } from "@/lib/chat-drafts";
import Markdown from "@/components/nova/Markdown";
import { useSidebarPreference } from "@/lib/sidebar";
import { ArrowUp, PanelLeftClose, PanelLeftOpen, MessageSquare, Paperclip, Plus } from "lucide-react";
import DictationButton from "@/components/DictationButton";
import SkillSuggestions from "@/components/SkillSuggestions";
import { parseSkillSuggestions, suggestionsPath, type SkillSuggestion } from "@/lib/skill-suggestions";
import BudgetNotice from "@/components/nova/BudgetNotice";
import { notifyBudgetChanged } from "@/lib/budget";
import { errorText } from "@/lib/errors";

type Agent = { id:string; name:string };
type ChatItem = { id:string; name:string };
type Message = { id?:string; role:"user"|"assistant"|"error"; text:string; agentName?:string|null };
type Attachment = { id:string; name:string; mime:string; size:number; sections?:number };
const mimeByExtension:Record<string,string> = {txt:"text/plain",md:"text/markdown",csv:"text/csv",json:"application/json",js:"text/plain",ts:"text/plain",tsx:"text/plain",jsx:"text/plain",py:"text/plain",html:"text/plain",css:"text/plain",sql:"text/plain",java:"text/plain",go:"text/plain",rs:"text/plain",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",pdf:"application/pdf",docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"};
const DEFAULT_CHAT_NAME = "Neuer Chat";

export default function Chat() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const launchAtStart = useRef(peekChatLaunch());
  const draftLaunch = launchAtStart.current?.send === false;
  const sidebar=useSidebarPreference("chat");
  useEffect(()=>{const key=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.shiftKey&&!e.altKey&&e.key.toLowerCase()==="b"){e.preventDefault();void sidebar.toggle();}};window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);},[sidebar.collapsed,sidebar.loading]);
  const [agents,setAgents] = useState<Agent[]>([]), [chats,setChats] = useState<ChatItem[]>([]);
  const [active,setActive] = useState(() => launchAtStart.current?.chatId || getLastActiveChatId());
  const [agent,setAgent] = useState(params.get("a") ?? "automatic");
  const [input,setInput] = useChatDraft(active);
  const [messages,setMessages] = useState<Message[]>([]), [files,setFiles] = useState<Attachment[]>([]);
  const [busy,setBusy] = useState(false), [error,setError] = useState(""), [uploadStatus,setUploadStatus] = useState("");
  const [renameId,setRenameId] = useState(""), [renameName,setRenameName] = useState(""), [deleteId,setDeleteId] = useState(""), [deleteFileId,setDeleteFileId] = useState("");
  const [suggestions,setSuggestions] = useState<SkillSuggestion[]>([]);
  const [browserTask,setBrowserTask] = useState("");
  const [browserResult,setBrowserResult] = useState("");
  const [hydrated,setHydrated] = useState(false);
  const [rag, setRag] = useState(false);
  const ragTouched = useRef(false);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const query = params.toString();
  const userChoseChat = useRef(Boolean(launchAtStart.current));
  const ownedSend = useRef(launchAtStart.current && !draftLaunch ? launchAtStart.current.chatId : "");
  const sendLaunchRef = useRef<(job: ChatLaunch) => Promise<void>>(async () => {});
  const titleWatch = useRef(0);
  const titleTimers = useRef<number[]>([]);
  useEffect(() => () => {
    titleWatch.current += 1;
    for (const timer of titleTimers.current) window.clearTimeout(timer);
  }, []);
  useEffect(() => { if (hydrated) rememberActiveChat(active); }, [active, hydrated]);
  useEffect(() => {
    let live = true;
    apiGet<unknown>("/code/rag").then((body) => {
      if (!live || ragTouched.current || !body || typeof body !== "object" || Array.isArray(body)) return;
      const enabled = (body as { enabled?: unknown }).enabled;
      if (typeof enabled === "boolean") setRag(enabled);
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    const job = claimChatLaunch();
    if (!job) return;
    let alive = true;
    let started = false;
    void (async () => {
      await Promise.resolve();
      if (!alive) return;
      started = true;
      completeChatLaunch(job.chatId);
      if (job.send === false) {
        const chatName = job.name || DEFAULT_CHAT_NAME;
        setChats((list) => list.some((item) => item.id === job.chatId) ? list : [{ id: job.chatId, name: chatName }, ...list]);
        selectChat(job.chatId);
        setChatDraft(job.chatId, job.text);
        return;
      }
      await sendLaunchRef.current(job);
    })();
    return () => {
      alive = false;
      if (!started) releaseChatLaunch(job.chatId);
    };
  }, [hydrated]);
  useEffect(()=>{
    let live=true;
    Promise.all([apiGet<Agent[]>("/agents"),apiGet<ChatItem[]>("/chats")]).then(([a,c])=>{
      if(!live) return;
      setAgents(a);
      setChats(c);
      if (userChoseChat.current) return;
      const remembered = getLastActiveChatId();
      const next = c.some((item) => item.id === remembered) ? remembered : (c[0]?.id ?? "");
      setActive(next);
    }).catch(e=>{if(live)setError(errorText(e)||t("chat.loadFailed"));}).finally(()=>{if(live)setHydrated(true);});
    return()=>{live=false;};
  },[t, query]);
  useEffect(() => {
    let live = true;
    if (ownedSend.current && ownedSend.current === active) return () => { live = false; };
    setMessages([]);
    setFiles([]);
    if (active) Promise.all([apiGet<Message[]>(`/chats/messages?id=${encodeURIComponent(active)}`), apiGet<Attachment[]>(`/chats/files?id=${encodeURIComponent(active)}`)]).then(([m, f]) => { if (live) { setMessages(m); setFiles(f); } }).catch((e) => { if (live) setError(errorText(e) || t("chat.openFailed")); });
    return () => { live = false; };
  }, [active, t]);
  useEffect(()=>{const thread=threadRef.current; if(thread) thread.scrollTop=thread.scrollHeight;},[messages,busy,suggestions]);
  useEffect(() => {
    const field = messageRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, 160)}px`;
  }, [input]);
  const suggestionText = [...messages].reverse().find((m) => m.role === "user")?.text ?? "";
  useEffect(() => {
    let live = true;
    void apiGet<unknown>(suggestionsPath(suggestionText)).then((body) => { if (live) setSuggestions(parseSkillSuggestions(body)); }).catch(() => { if (live) setSuggestions([]); });
    return () => { live = false; };
  }, [suggestionText]);
  function selectChat(id: string) { userChoseChat.current = true; setActive(id); }
  function stopTitleWatch() {
    titleWatch.current += 1;
    for (const timer of titleTimers.current) window.clearTimeout(timer);
    titleTimers.current = [];
  }
  function watchTitle(id: string, previousName: string) {
    stopTitleWatch();
    const token = titleWatch.current;
    const poll = (attempt: number) => {
      const timer = window.setTimeout(() => {
        void apiGet<ChatItem[]>("/chats").then((list) => {
          if (token !== titleWatch.current) return;
          setChats((current) => current.map((item) => {
            const match = list.find((row) => row.id === item.id);
            return match ? { ...item, name: match.name } : item;
          }));
          const fresh = list.find((item) => item.id === id);
          if (!fresh || fresh.name !== previousName || attempt >= 8) return;
          poll(attempt + 1);
        }).catch(() => undefined);
      }, attempt === 0 ? 120 : 350);
      titleTimers.current.push(timer);
    };
    poll(0);
  }
  async function createChat() {
    const c = await apiPost<ChatItem>("/chats", {});
    moveChatDraft("", c.id);
    setChats(list => [c, ...list]);
    selectChat(c.id);
    return c;
  }
  async function newChat(){try{setError("");await createChat();}catch(e){setError(errorText(e)||t("chat.createFailed"));}}
  async function rename(c:ChatItem){const name=renameName.trim();if(!name){setError(t("chat.nameRequired"));return;}try{await apiPost("/chats/rename",{id:c.id,name});setChats(list=>list.map(x=>x.id===c.id?{...x,name}:x));setRenameId("");}catch(e){setError(errorText(e)||t("chat.renameFailed"));}}
  async function remove(c:ChatItem){try{await apiDelete("/chats",{id:c.id});const rest=chats.filter(x=>x.id!==c.id);setChats(rest);setDeleteId("");if(active===c.id)selectChat(rest[0]?.id??"");clearChatDraft(c.id);}catch(e){setError(errorText(e)||t("chat.deleteFailed"));}}
  async function addFiles(list:FileList|File[]){if(busy)return;setBusy(true);setError("");setUploadStatus("");try{let id=active;if(!id)id=(await createChat()).id;for(const f of Array.from(list)){const ext=f.name.split(".").pop()?.toLowerCase()??"",mime=mimeByExtension[ext];if(!mime)throw new Error(t("chat.typeUnsupported"));const image=mime.startsWith("image/");const limit=image?200000:150000000;if(f.size>limit||!f.size)throw new Error(t("chat.tooLarge",{limit:image?"200 KB":"150 MB"}));setUploadStatus(f.size>1000000?t("chat.indexing"):t("chat.processing"));const result=await apiUpload<Attachment>(id,f,mime);setUploadStatus(result.sections?t("chat.indexed",{count:result.sections}):t("chat.ready"));}setFiles(await apiGet<Attachment[]>(`/chats/files?id=${encodeURIComponent(id)}`));}catch(e){setError(errorText(e)||t("chat.attachFailed"));setUploadStatus("");}finally{setBusy(false);}}
  async function removeFile(file:Attachment){try{await apiDelete("/chats/files",{chatId:active,id:file.id});setFiles(x=>x.filter(f=>f.id!==file.id));setDeleteFileId("");}catch(e){setError(errorText(e)||t("chat.removeFailed"));}}
  async function send(event?: FormEvent, launch?: ChatLaunch) {
    event?.preventDefault();
    const text = (launch?.text ?? input).trim();
    if (!text || busy) {
      if (launch && ownedSend.current === launch.chatId) ownedSend.current = "";
      return;
    }
    setBusy(true);
    setError("");
    let id = launch?.chatId || active;
    let previousName = launch?.name || chats.find((item) => item.id === id)?.name || "";
    try {
      if (!id) {
        const created = await createChat();
        id = created.id;
        previousName = created.name;
      } else if (launch) {
        const chatId = id;
        const chatName = previousName || DEFAULT_CHAT_NAME;
        setChats((list) => list.some((item) => item.id === chatId) ? list : [{ id: chatId, name: chatName }, ...list]);
        if (active !== chatId) selectChat(chatId);
        setChatDraft(chatId, text);
      }
      setMessages((m) => [...m, { role: "user", text }]);
      await apiPost<{ answer: string; agent: { id: string; name: string } | null }>("/chat", { text, chatId: id, ...(rag ? { rag: true } : {}), ...(agent === "automatic" ? { automatic: true } : agent ? { agentId: agent } : {}) });
      clearChatDraft(id);
      setMessages(await apiGet<Message[]>(`/chats/messages?id=${encodeURIComponent(id)}`));
      if (!previousName || previousName === DEFAULT_CHAT_NAME) watchTitle(id, previousName || DEFAULT_CHAT_NAME);
    } catch (e) {
      setError(errorText(e) || t("chat.sendFailed"));
      if (launch && id) setChatDraft(id, text);
      if (id) { try { setMessages(await apiGet<Message[]>(`/chats/messages?id=${encodeURIComponent(id)}`)); } catch { /* Fehler bleibt sichtbar */ } }
    } finally {
      if (launch && ownedSend.current === id) ownedSend.current = "";
      setBusy(false);
      notifyBudgetChanged();
    }
  }
  sendLaunchRef.current = (job) => send(undefined, job);
  function drop(e:DragEvent){e.preventDefault();if(e.dataTransfer.files.length)void addFiles(e.dataTransfer.files);}
  function grow(event: FormEvent<HTMLTextAreaElement>) {
    const field = event.currentTarget;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, 160)}px`;
  }
  function applySuggestion(prompt: string) {
    setInput(prompt);
    window.setTimeout(() => {
      const field = messageRef.current;
      if (!field) return;
      field.focus();
      field.style.height = "auto";
      field.style.height = `${Math.min(field.scrollHeight, 160)}px`;
    }, 0);
  }
  function onComposerKey(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }
  const activeName = chats.find(c => c.id === active)?.name ?? t("chat.newChat");
  return (
    <div className="flex h-full min-h-0 bg-page" data-testid="chat-view">
      <aside className="flex min-h-0 shrink-0 flex-col border-r border-line bg-panel" style={{ width: sidebar.collapsed ? 48 : 220 }}>
        <div className={`flex items-center ${sidebar.collapsed ? "justify-center" : "justify-between"} px-2 py-2`}>
          {!sidebar.collapsed && <p className="px-2 text-[12px] text-ink-3">{t("chat.yours")}</p>}
          <button type="button" title={t("chat.barTitle")} aria-label={sidebar.collapsed ? t("chat.barExpand") : t("chat.barCollapse")} aria-expanded={!sidebar.collapsed} disabled={sidebar.loading} onClick={() => void sidebar.toggle()} className="rounded-md p-1.5 text-ink-3 hover:bg-raised hover:text-ink">{sidebar.collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}</button>
        </div>
        <div className="px-2">
          <button className={`flex h-8 w-full items-center justify-center gap-2 rounded-lg text-[13px] text-ink-2 hover:bg-raised hover:text-ink disabled:opacity-40 ${sidebar.collapsed ? "" : "px-2"}`} title={t("chat.newTitle")} aria-label={t("chat.newTitle")} onClick={() => void newChat()} disabled={busy}>{sidebar.collapsed ? <Plus size={16} /> : t("chat.newButton")}</button>
        </div>
        <nav aria-label={t("chat.chats")} className="mt-2 min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
          {!sidebar.collapsed && !chats.length && <p className="px-2 py-3 text-[13px] text-ink-3">{t("chat.empty")}</p>}
          {chats.map(c => (
            <div key={c.id} className={`px-2 py-1.5 ${c.id === active ? "bg-raised" : "hover:bg-raised"}`}>
              <button className="w-full truncate text-left text-[13px] text-ink" title={c.name} aria-label={c.name} disabled={busy} onClick={() => selectChat(c.id)} aria-current={c.id === active ? "page" : undefined}>{sidebar.collapsed ? <MessageSquare size={16} className="mx-auto text-ink-3" /> : c.name}</button>
              {!sidebar.collapsed && (renameId === c.id ? (
                <div className="mt-2 space-y-2">
                  <input aria-label={t("chat.renameLabel")} className="w-full border border-line bg-page px-2 py-1 text-[13px] text-ink" maxLength={100} value={renameName} onChange={e => setRenameName(e.target.value)} />
                  <div className="flex gap-3 text-[12px] text-ink-2"><button disabled={busy} onClick={() => void rename(c)}>{t("chat.save")}</button><button onClick={() => setRenameId("")}>{t("chat.cancel")}</button></div>
                </div>
              ) : deleteId === c.id ? (
                <div className="mt-2 space-y-2 text-[12px] text-ink-2">
                  <p>{t("chat.confirmDelete")}</p>
                  <button disabled={busy} onClick={() => void remove(c)}>{t("chat.deleteForever")}</button>
                  <button className="ml-3" onClick={() => setDeleteId("")}>{t("chat.cancel")}</button>
                </div>
              ) : (
                <div className="mt-1 flex gap-3 text-[11px] text-ink-3">
                  <button disabled={busy} onClick={() => { setRenameId(c.id); setRenameName(c.name); setDeleteId(""); }}>{t("chat.rename")}</button>
                  <button disabled={busy} onClick={() => { setDeleteId(c.id); setRenameId(""); }}>{t("chat.delete")}</button>
                </div>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 px-5 py-2">
          <h1 className="truncate text-[14px] font-medium text-ink">{activeName}</h1>
          <label className="flex shrink-0 items-center gap-2 text-[12px] text-ink-3" htmlFor="chat-agent">
            {t("chat.assistant")}
            <select id="chat-agent" className="max-w-56 bg-transparent text-[13px] text-ink outline-none" value={agent} onChange={e => setAgent(e.target.value)} disabled={busy}>
              <option value="automatic">{t("chat.automatic")}</option>
              <option value="">{t("chat.standard")}</option>
              {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        </header>
        {(error || sidebar.error) && <p role="alert" className="px-5 text-[13px] text-err">{error || sidebar.error}</p>}
        <div ref={threadRef} className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 py-6">
            {messages.length === 0 && (
              <div className="flex flex-col items-center gap-4 pt-16">
                <p className="text-center text-[15px] text-ink-3">{t("chat.noMessages")}</p>
                <SkillSuggestions items={suggestions} disabled={busy} onPick={applySuggestion} />
              </div>
            )}
            {messages.map((m, i) => {
              const mine = m.role === "user";
              const label = mine ? t("chat.you") : m.role === "error" ? t("chat.notice") : m.agentName ? `NOVA · ${m.agentName}` : "NOVA";
              return (
                <article key={m.id ?? i} className={mine ? "ml-auto max-w-[min(100%,36rem)]" : "max-w-3xl"}>
                  <p className={`mb-1 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3 ${mine ? "text-right" : ""} ${m.role === "error" ? "text-err" : ""}`}>{label}</p>
                  <div className={mine ? "bg-raised px-3 py-2 text-[14px] leading-6" : "text-[14px] leading-6 text-ink"}>
                    <Markdown text={m.text} />
                  </div>
                </article>
              );
            })}
            {!busy && messages.length > 0 && messages[messages.length - 1]?.role === "assistant" && <SkillSuggestions items={suggestions} disabled={busy} onPick={applySuggestion} />}
            {busy && <p className="text-[13px] text-ink-3">{t("chat.wait")}</p>}
          </div>
        </div>
        <div id="chat-upload" className="border-t border-line bg-panel" onDragOver={e => e.preventDefault()} onDrop={drop}>
          <div className="mx-auto w-full max-w-3xl px-4 py-2">
          <form className="mb-2 flex gap-2" data-testid="browser-task" onSubmit={(event) => { event.preventDefault(); const task = browserTask.trim(); if (!task || busy) return; setBusy(true); setBrowserResult(""); setError(""); void apiPost<{ answer: string }>("/browser/task", { task }).then((result) => setBrowserResult(result.answer)).catch((e: unknown) => setError(errorText(e) || t("chat.browserFailed"))).finally(() => { setBusy(false); setBrowserTask(""); }); }}>
            <label className="sr-only" htmlFor="browser-task-input">{t("chat.browserTitle")}</label>
            <input id="browser-task-input" className="h-8 min-w-0 flex-1 border border-line bg-page px-2 text-[13px] text-ink outline-none placeholder:text-ink-3" value={browserTask} onChange={(e) => setBrowserTask(e.target.value)} maxLength={2000} placeholder={t("chat.browserPlaceholder")} aria-label={t("chat.browserTitle")} disabled={busy} />
            <button type="submit" className="h-8 shrink-0 rounded-md border border-line px-2 text-[12px] text-ink-2 hover:bg-raised hover:text-ink disabled:opacity-40" disabled={busy || !browserTask.trim()}>{t("chat.browserRun")}</button>
          </form>
          {browserResult && <p role="status" className="mb-2 px-2 text-[12px] text-ink-2">{browserResult}</p>}
          <BudgetNotice className="mb-2 px-2" />
          {files.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {files.map(f => (
                <div key={f.id} className="flex items-center gap-2 rounded-full bg-raised px-3 py-1 text-[12px] text-ink-2">
                  <span>{f.name} · {Math.ceil(f.size / 1000)} KB{f.sections ? ` · ${t("chat.indexedShort", { count: f.sections })}` : ""}</span>
                  {deleteFileId === f.id ? (
                    <span>
                      <button disabled={busy} onClick={() => void removeFile(f)}>{t("chat.removeForever")}</button>
                      <button className="ml-2" onClick={() => setDeleteFileId("")}>{t("chat.cancel")}</button>
                    </span>
                  ) : <button disabled={busy} onClick={() => setDeleteFileId(f.id)}>{t("chat.remove")}</button>}
                </div>
              ))}
            </div>
          )}
          <form id="chat-input" onSubmit={send} className="border border-line bg-page px-2 py-1">
            <label className="sr-only" htmlFor="chat-message">{t("chat.message")}</label>
            <textarea id="chat-message" ref={messageRef} rows={1} className="max-h-40 w-full resize-none bg-transparent px-2 py-2 text-[15px] leading-6 text-ink outline-none placeholder:text-ink-3" value={input} onChange={e => setInput(e.target.value)} onInput={grow} onKeyDown={onComposerKey} maxLength={4000} aria-label={t("chat.message")} placeholder={t("chat.messagePlaceholder")} />
            <div className="flex items-center gap-1 px-1 pb-0.5">
              <label className="grid size-8 cursor-pointer place-items-center rounded-full text-ink-3 hover:bg-raised hover:text-ink">
                <Paperclip size={16} aria-hidden="true" />
                <span className="sr-only">{t("chat.attach")}</span>
                <input className="sr-only" type="file" multiple accept=".txt,.md,.csv,.json,.js,.ts,.tsx,.jsx,.py,.html,.css,.sql,.java,.go,.rs,.pdf,.docx,.png,.jpg,.jpeg,.webp" onChange={e => { if (e.target.files) void addFiles(e.target.files); e.target.value = ""; }} disabled={busy} />
              </label>
              <span className="text-[12px] text-ink-3">{t("chat.drop")}</span>
              <label className="ml-2 flex items-center gap-1.5 text-[12px] text-ink-3" title={t("chat.ragHint")}>
                <input type="checkbox" data-testid="chat-rag-toggle" checked={rag} disabled={busy} onChange={(event) => {
                  const enabled = event.target.checked;
                  ragTouched.current = true;
                  setRag(enabled);
                  void apiPost("/code/rag", { enabled }).catch((error: unknown) => setError(errorText(error) || t("chat.ragFailed")));
                }} />
                {t("chat.rag")}
              </label>
              <div className="ml-auto flex items-center gap-1">
                <DictationButton compact fieldRef={messageRef} getValue={() => input} setValue={setInput} maxLength={4000} disabled={busy} />
                <button type="submit" className="grid size-8 place-items-center rounded-full bg-ink text-page transition-opacity disabled:opacity-30" disabled={busy || !input.trim()} aria-label={t("chat.send")}>
                  <ArrowUp size={16} aria-hidden="true" />
                  <span className="sr-only">{t("chat.send")}</span>
                </button>
              </div>
            </div>
          </form>
          <p role="status" className="mt-1 min-h-4 px-2 text-[11px] text-ink-3">{uploadStatus}</p>
          <p className="line-clamp-2 px-2 text-[11px] leading-4 text-ink-3">{t("chat.automaticHint")} {t("chat.attachHelp")}</p>
          </div>
        </div>
      </section>
    </div>
  );
}
