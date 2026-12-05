import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { apiGet, apiPost } from "@/lib/api";
import { errorText } from "@/lib/errors";
import DictationButton from "@/components/DictationButton";
import { useOptionalRuntime } from "@/components/nova/RuntimeControls";
import { parseProjectTree, type TreeNode } from "@/components/nova/ProjectExplorer";
import { parseGitView } from "@/components/nova/GitPanel";
import { getLastActiveChatId } from "@/lib/chat-drafts";
import { useWorkbench, type Harness } from "@/lib/workbench";
import { clockNow } from "@/lib/workbench-format";
import PanelEmpty, { panelAction } from "@/components/nova/workbench/PanelEmpty";
import { cn } from "@/lib/utils";

interface ChatItem { id: string; name: string }
interface StreamMessage { role: "user" | "assistant" | "error"; text: string; at: string }
const HARNESSES: Harness[] = ["orchestrator", "coding", "general", "plan"];

function parseChats(value: unknown): ChatItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.name !== "string") return [];
    return [{ id: item.id, name: item.name }];
  });
}

function parseMessages(value: unknown): Omit<StreamMessage, "at">[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    const role = item.role === "user" || item.role === "assistant" || item.role === "error" ? item.role : null;
    if (!role || typeof item.text !== "string") return [];
    return [{ role, text: item.text }];
  });
}

function filesOf(nodes: TreeNode[], kind: "file" | "dir"): string[] {
  return nodes.flatMap((node) => {
    const own = node.kind === kind ? [node.path] : [];
    return [...own, ...filesOf(node.children, kind)];
  });
}

export default function AgentPanel() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const bench = useWorkbench();
  const runtime = useOptionalRuntime();
  const [chats, setChats] = useState<ChatItem[]>([]);
  const [active, setActive] = useState("");
  const [split, setSplit] = useState(false);
  const [second, setSecond] = useState("");
  const [messages, setMessages] = useState<StreamMessage[]>([]);
  const [secondMessages, setSecondMessages] = useState<StreamMessage[]>([]);
  const [input, setInput] = useState("");
  const [rag, setRag] = useState(false);
  const [paths, setPaths] = useState<string[]>([]);
  const [picker, setPicker] = useState(false);
  const [files, setFiles] = useState<string[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [diffs, setDiffs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const continueAgents = bench.continueAgents;

  useEffect(() => {
    let live = true;
    apiGet<unknown>("/chats").then((body) => {
      if (!live) return;
      const list = parseChats(body);
      setChats(list);
      setActive((current) => {
        if (current && list.some((chat) => chat.id === current)) return current;
        if (!continueAgents) return "";
        const remembered = getLastActiveChatId();
        return list.some((chat) => chat.id === remembered) ? remembered : "";
      });
    }).catch((reason: unknown) => { if (live) setError(errorText(reason) || t("chat.loadFailed")); });
    apiGet<unknown>("/code/rag").then((body) => {
      if (!live || !body || typeof body !== "object" || Array.isArray(body)) return;
      const enabled = (body as { enabled?: unknown }).enabled;
      if (typeof enabled === "boolean") setRag(enabled);
    }).catch(() => undefined);
    apiGet<unknown>("/code/context").then((body) => {
      if (!live || !body || typeof body !== "object" || Array.isArray(body)) return;
      const stored = (body as { paths?: unknown }).paths;
      if (Array.isArray(stored)) setPaths(stored.filter((path): path is string => typeof path === "string"));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [continueAgents, t]);

  useEffect(() => {
    const onNew = () => { void createThread(); };
    window.addEventListener("nova-new-thread", onNew);
    return () => window.removeEventListener("nova-new-thread", onNew);
  });

  useEffect(() => {
    if (!active) { setMessages([]); return; }
    let live = true;
    apiGet<unknown>(`/chats/messages?id=${encodeURIComponent(active)}`).then((body) => {
      if (live) setMessages(parseMessages(body).map((message) => ({ ...message, at: clockNow() })));
    }).catch((reason: unknown) => { if (live) setError(errorText(reason) || t("chat.openFailed")); });
    return () => { live = false; };
  }, [active, t]);

  useEffect(() => {
    if (!split || !second) { setSecondMessages([]); return; }
    let live = true;
    apiGet<unknown>(`/chats/messages?id=${encodeURIComponent(second)}`).then((body) => {
      if (live) setSecondMessages(parseMessages(body).map((message) => ({ ...message, at: clockNow() })));
    }).catch(() => { if (live) setSecondMessages([]); });
    return () => { live = false; };
  }, [split, second]);

  async function createThread() {
    try {
      const created = await apiPost<ChatItem>("/chats", {});
      if (!created || typeof created.id !== "string") return;
      const item = { id: created.id, name: typeof created.name === "string" ? created.name : created.id };
      setChats((list) => [item, ...list.filter((chat) => chat.id !== item.id)]);
      setActive(item.id);
      setError("");
    } catch (reason) {
      setError(errorText(reason) || t("chat.createFailed"));
    }
  }

  async function toggleRag() {
    const next = !rag;
    setRag(next);
    try {
      const saved = await apiPost<{ enabled?: boolean }>("/code/rag", { enabled: next });
      if (typeof saved.enabled === "boolean") setRag(saved.enabled);
    } catch (reason) {
      setRag(!next);
      setError(errorText(reason) || t("settings.changeFailed"));
    }
  }

  async function openPicker() {
    setPicker((open) => !open);
    try {
      const [tree, git] = await Promise.all([apiGet<unknown>("/code/tree"), apiGet<unknown>("/code/git")]);
      const nodes = parseProjectTree(tree);
      setFiles(filesOf(nodes, "file").slice(0, 40));
      setFolders(filesOf(nodes, "dir").slice(0, 20));
      setDiffs(parseGitView(git).files.map((file) => file.path).slice(0, 20));
    } catch {
      setFiles([]);
      setFolders([]);
      setDiffs([]);
    }
  }

  async function addContext(path: string) {
    const next = paths.includes(path) ? paths : [...paths, path].slice(0, 40);
    setPaths(next);
    setInput((current) => `${current}${current && !current.endsWith(" ") ? " " : ""}@${path} `);
    setPicker(false);
    try {
      await apiPost("/code/context", { paths: next, confirmed: true });
    } catch (reason) {
      setError(errorText(reason) || t("code.failed"));
    }
  }

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    if (bench.harness === "coding") {
      bench.requestCodeTask(text);
      setInput("");
      navigate("/code");
      return;
    }
    setBusy(true);
    setError("");
    const at = clockNow();
    try {
      let id = active;
      if (!id) {
        const created = await apiPost<ChatItem>("/chats", {});
        id = created.id;
        setChats((list) => [{ id: created.id, name: created.name }, ...list]);
        setActive(created.id);
      }
      setMessages((list) => [...list, { role: "user", text, at }]);
      setInput("");
      const answer = await apiPost<{ answer?: string }>("/chat", {
        text,
        chatId: id,
        ...((bench.harness === "orchestrator" || bench.harness === "plan") ? { automatic: true } : {}),
        ...(rag ? { rag: true } : {}),
      });
      setMessages((list) => [...list, { role: "assistant", text: typeof answer.answer === "string" ? answer.answer : "", at: clockNow() }]);
    } catch (reason) {
      setError(errorText(reason) || t("chat.sendFailed"));
      setInput(text);
    } finally {
      setBusy(false);
    }
  }

  const models = runtime?.snapshot?.models ?? [];
  const modelValue = runtime?.snapshot?.mode === "byok" ? "__cloud__" : runtime?.snapshot?.model?.id ?? "";
  const sendLabel = bench.harness === "coding" ? t("workbench.agents.toCode") : bench.harness === "plan" ? t("workbench.agents.sendPlan") : t("workbench.agents.send");

  return (
    <section className="flex h-full min-h-0 flex-col bg-panel" data-testid="agent-panel" aria-label={t("workbench.agents.threads")}>
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-line px-1">
        <button type="button" className="grid size-6 place-items-center text-ink-2 hover:bg-raised hover:text-ink" aria-label={t("workbench.agents.newThread")} title={t("workbench.agents.newThread")} onClick={() => void createThread()}><Plus size={14} /></button>
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto" aria-label={t("workbench.agents.history")}>
          {chats.map((chat) => (
            <button key={chat.id} type="button" title={chat.name} onClick={() => setActive(chat.id)} className={cn("h-6 max-w-28 shrink-0 truncate px-1.5 text-[12px]", chat.id === active ? "bg-amber-dim text-amber" : "text-ink-2 hover:bg-raised")}>{chat.name}</button>
          ))}
        </div>
        <button type="button" aria-pressed={split} className="h-6 shrink-0 px-1.5 text-[11px] text-ink-2 hover:bg-raised hover:text-ink" onClick={() => setSplit((open) => !open)}>{split ? t("workbench.agents.closeSplit") : t("workbench.agents.split")}</button>
      </div>
      {split ? (
        <label className="flex items-center gap-2 border-b border-line px-2 py-1 text-[12px] text-ink-2">{t("workbench.agents.pickSecond")}
          <select className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-ink outline-none" value={second} onChange={(event) => setSecond(event.target.value)}>
            <option value="">{t("workbench.agents.pickSecond")}</option>
            {chats.filter((chat) => chat.id !== active).map((chat) => <option key={chat.id} value={chat.id}>{chat.name}</option>)}
          </select>
        </label>
      ) : null}
      <div className={cn("min-h-0 flex-1 overflow-hidden", split && "grid grid-cols-2")}>
        <MessageList label={t("workbench.agents.stream")} messages={messages} harness={bench.harness} policy={bench.policyLevel} model={runtime?.snapshot?.model?.label ?? ""} onNewThread={() => void createThread()} />
        {split ? <MessageList label={t("workbench.agents.pickSecond")} messages={secondMessages} harness={bench.harness} policy={bench.policyLevel} model={runtime?.snapshot?.model?.label ?? ""} /> : null}
      </div>
      {error ? <p role="alert" className="px-2 text-[12px] text-err">{error}</p> : null}
      {bench.harness === "plan" ? <p className="px-2 text-[11px] leading-4 text-ink-3">{t("workbench.agents.planNote")}</p> : null}
      {bench.harness === "coding" ? <p className="px-2 text-[11px] leading-4 text-ink-3">{t("workbench.agents.codingNote")}</p> : null}
      <form onSubmit={(event) => void send(event)} className="shrink-0 border-t border-line p-2">
        <div className="mb-1 flex flex-wrap items-center gap-1">
          <label className="text-[11px] text-ink-3">{t("workbench.agents.harness")}
            <select data-testid="harness-select" className="ml-1 bg-transparent font-mono text-[11px] text-ink outline-none" value={bench.harness} onChange={(event) => bench.setHarness(event.target.value as Harness)}>
              {HARNESSES.map((item) => <option key={item} value={item}>{t(`workbench.harness.${item}`)}</option>)}
            </select>
          </label>
          <label className="text-[11px] text-ink-3">{t("workbench.agents.model")}
            <select data-testid="model-select" className="ml-1 max-w-36 bg-transparent font-mono text-[11px] text-ink outline-none" value={modelValue} disabled={!runtime?.snapshot} onChange={(event) => void pickModel(runtime, event.target.value)}>
              {!models.length ? <option value={modelValue}>{runtime?.snapshot?.model?.label || t("workbench.agents.noModel")}</option> : null}
              {models.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
              <option value="__cloud__">{t("workbench.agents.cloud")}</option>
            </select>
          </label>
          <button type="button" data-testid="context-picker" className="h-6 px-1.5 text-[11px] text-ink-2 hover:bg-raised hover:text-ink" aria-expanded={picker} onClick={() => void openPicker()}>{t("workbench.agents.context")}</button>
          <label className="flex items-center gap-1 text-[11px] text-ink-2">
            <input type="checkbox" data-testid="agent-rag-toggle" checked={rag} onChange={() => void toggleRag()} />
            {t("workbench.agents.rag")}
          </label>
        </div>
        {picker ? (
          <div className="mb-1 max-h-64 overflow-auto border border-line bg-page p-1" data-testid="context-menu">
            <ContextGroup title={t("workbench.agents.files")} items={files} onPick={(path) => void addContext(path)} />
            <ContextGroup title={t("workbench.agents.folders")} items={folders} onPick={(path) => void addContext(path)} />
            <ContextGroup title={t("workbench.agents.diffs")} items={diffs} onPick={(path) => void addContext(path)} />
            <button type="button" className="block w-full px-1 py-1 text-left text-[12px] text-ink-2 hover:bg-raised" onClick={() => { setPicker(false); void toggleRag(); }}>{t("workbench.agents.knowledge")}</button>
            {!files.length && !folders.length && !diffs.length ? (
              <PanelEmpty
                testId="context-empty"
                title={t("workbench.empty.contextTitle")}
                body={t("workbench.empty.contextBody")}
                action={<button type="button" className={panelAction} onClick={() => navigate("/code")}>{t("workbench.empty.setRoot")}</button>}
              />
            ) : null}
          </div>
        ) : null}
        {paths.length ? <p className="mb-1 truncate font-mono text-[10px] text-ink-3">{t("workbench.agents.tokens", { tokens: paths.length, budget: paths.length })}</p> : null}
        <div className="flex items-end gap-1">
          <textarea ref={fieldRef} aria-label={t("workbench.agents.composer")} data-testid="agent-composer" className="min-h-16 flex-1 resize-none bg-transparent px-1 py-1.5 text-[13px] text-ink outline-none" maxLength={4000} value={input} onChange={(event) => setInput(event.target.value)} />
          <DictationButton fieldRef={fieldRef} getValue={() => input} setValue={setInput} maxLength={4000} disabled={busy} compact />
        </div>
        <button className="mt-1 h-7 bg-amber px-2 text-[12px] font-medium text-page disabled:opacity-40" data-testid="agent-send" disabled={busy || !input.trim()}>{sendLabel}</button>
      </form>
    </section>
  );
}

function pickModel(runtime: ReturnType<typeof useOptionalRuntime>, id: string) {
  if (!runtime?.snapshot) return;
  if (id === "__cloud__") { void runtime.choose("byok"); return; }
  void runtime.configureModel(id).then(() => {
    if (runtime.snapshot?.mode !== "local") void runtime.choose("local");
  });
}

function ContextGroup({ title, items, onPick }: { title: string; items: string[]; onPick: (path: string) => void }) {
  if (!items.length) return null;
  return (
    <div className="mb-1">
      <p className="px-1 font-mono text-[10px] uppercase tracking-widest text-ink-3">{title}</p>
      {items.map((item) => <button key={item} type="button" className="block w-full whitespace-normal break-all px-1 py-0.5 text-left font-mono text-[12px] leading-4 text-ink hover:bg-raised" onClick={() => onPick(item)}>{item}</button>)}
    </div>
  );
}

function MessageList({ label, messages, harness, policy, model, onNewThread }: {
  label: string;
  messages: StreamMessage[];
  harness: Harness;
  policy: "ask" | "read";
  model: string;
  onNewThread?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="min-h-0 overflow-auto border-line px-2 py-2" aria-label={label}>
      <p className="whitespace-normal break-words font-mono text-[10px] uppercase leading-4 tracking-widest text-ink-3">{label}</p>
      {!messages.length ? (
        <PanelEmpty
          testId={onNewThread ? "thread-empty" : "thread-empty-second"}
          title={t("workbench.empty.threadTitle")}
          body={t("workbench.empty.threadBody")}
          action={onNewThread ? <button type="button" className={panelAction} onClick={onNewThread}>{t("workbench.empty.newThread")}</button> : undefined}
        />
      ) : messages.map((message, index) => (
        <article key={`${message.at}-${index}`} className="mt-4">
          <p className="font-mono text-[10px] text-ink-3">{message.role} · {message.at}</p>
          <p className="whitespace-pre-wrap text-[13px] leading-5 text-ink">{message.text}</p>
          <details className="mt-1">
            <summary className="cursor-pointer text-[11px] text-ink-3">{t("workbench.agents.details")}</summary>
            <p className="font-mono text-[11px] text-ink-3">{t("workbench.agents.loaded", { time: message.at })}</p>
            <p className="font-mono text-[11px] text-ink-3">{t(`workbench.harness.${harness}`)} · {model || "—"}</p>
            <p className="font-mono text-[11px] text-ink-3">{t("workbench.agents.policyLine", { level: t(`workbench.policy.${policy}`) })}</p>
            <p className="font-mono text-[11px] text-ink-3">{t("workbench.agents.noTools")}</p>
            <p className="font-mono text-[11px] text-ink-3">{t("workbench.agents.noTests")}</p>
          </details>
        </article>
      ))}
    </div>
  );
}
