import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { apiGet, apiPost } from "@/lib/api";
import { emptyGitView, parseGitView, type GitView } from "@/components/nova/GitPanel";
import { parseProjectTree, type TreeNode } from "@/components/nova/ProjectExplorer";
import { cn } from "@/lib/utils";
import { useWorkbench, type SidebarTab } from "@/lib/workbench";
import { baseName, parseApprovals, parseLogs, parseTitles, readRoot, type ApprovalLine, type LogLine, type TitleLine } from "@/lib/workbench-format";

const TABS: SidebarTab[] = ["explorer", "search", "git", "knowledge", "policies"];

function flatten(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((node) => node.kind === "dir" ? [node, ...flatten(node.children)] : [node]);
}

export default function ExplorerSidebar() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const bench = useWorkbench();
  const [root, setRoot] = useState("");
  const [nodes, setNodes] = useState<TreeNode[]>([]);
  const [git, setGit] = useState<GitView>(emptyGitView());
  const [indexText, setIndexText] = useState("");
  const [filter, setFilter] = useState("");
  const [docs, setDocs] = useState<TitleLine[]>([]);
  const [memory, setMemory] = useState<TitleLine[]>([]);
  const [rag, setRag] = useState(false);
  const [approvals, setApprovals] = useState<ApprovalLine[]>([]);
  const [trace, setTrace] = useState<LogLine[]>([]);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);

  function loadTree() {
    apiGet<unknown>("/code/workspace").then((body) => setRoot(readRoot(body))).catch(() => setRoot(""));
    apiGet<unknown>("/code/tree").then((body) => setNodes(parseProjectTree(body))).catch(() => setNodes([]));
    apiGet<unknown>("/code/git").then((body) => setGit(parseGitView(body))).catch(() => setGit(emptyGitView()));
    apiGet<unknown>("/code/index").then((body) => {
      if (!body || typeof body !== "object" || Array.isArray(body)) return;
      const item = body as { state?: unknown; files?: unknown };
      if (item.state === "ready" && typeof item.files === "number") setIndexText(t("code.indexed", { count: item.files }));
      else if (item.state === "indexing") setIndexText(t("code.indexing"));
      else if (item.state === "error") setIndexText(t("code.indexFailed"));
      else setIndexText("");
    }).catch(() => setIndexText(""));
  }

  useEffect(() => { loadTree(); }, [t]);

  useEffect(() => {
    if (bench.sidebarTab !== "knowledge") return;
    let live = true;
    Promise.all([
      apiGet<unknown>("/documents?q=").catch(() => []),
      apiGet<unknown>("/memory?q=").catch(() => []),
      apiGet<unknown>("/code/rag").catch(() => null),
    ]).then(([documents, memories, ragBody]) => {
      if (!live) return;
      setDocs(parseTitles(documents));
      setMemory(parseTitles(memories));
      if (ragBody && typeof ragBody === "object" && !Array.isArray(ragBody) && typeof (ragBody as { enabled?: unknown }).enabled === "boolean") {
        setRag((ragBody as { enabled: boolean }).enabled);
      }
    });
    return () => { live = false; };
  }, [bench.sidebarTab]);

  useEffect(() => {
    if (bench.sidebarTab !== "policies") return;
    let live = true;
    apiGet<unknown>("/approvals").then((body) => { if (live) setApprovals(parseApprovals(body)); }).catch(() => { if (live) setApprovals([]); });
    return () => { live = false; };
  }, [bench.sidebarTab]);

  useEffect(() => {
    if (!traceOpen) return;
    let live = true;
    apiGet<unknown>("/logs").then((body) => { if (live) setTrace(parseLogs(body).slice(-12).reverse()); }).catch(() => { if (live) setTrace([]); });
    return () => { live = false; };
  }, [traceOpen]);

  async function toggleRag() {
    const next = !rag;
    setRag(next);
    try {
      const saved = await apiPost<{ enabled?: boolean }>("/code/rag", { enabled: next });
      if (typeof saved.enabled === "boolean") setRag(saved.enabled);
    } catch {
      setRag(!next);
    }
  }

  const query = filter.trim().toLowerCase();
  const visible = (bench.sidebarTab === "search" ? flatten(nodes) : nodes).filter((node) => !query || node.path.toLowerCase().includes(query) || node.name.toLowerCase().includes(query));
  const showTree = bench.sidebarTab === "explorer" || bench.sidebarTab === "search";

  return (
    <aside id="tour-mode" data-testid="sidebar" className="flex h-full min-h-0 flex-col bg-panel" aria-label={t("workbench.sidebar.label")}>
      <div className="flex h-8 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-line px-1" role="tablist" aria-label={t("workbench.sidebar.label")}>
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={bench.sidebarTab === tab}
            data-testid={`sidebar-tab-${tab}`}
            title={t(`workbench.sidebar.${tab}`)}
            onClick={() => bench.setSidebarTab(tab)}
            className={cn("h-6 shrink-0 px-1.5 text-[11px]", bench.sidebarTab === tab ? "bg-amber-dim text-amber" : "text-ink-2 hover:bg-raised hover:text-ink")}
          >
            {t(`workbench.sidebar.${tab}`)}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {showTree ? (
          <>
            <label className="block border-b border-line px-2 py-1.5 text-[12px] text-ink-2">{t("workbench.sidebar.filter")}
              <input className="mt-1 w-full border border-line bg-page px-2 py-1 font-mono text-[12px] text-ink outline-none" data-testid="explorer-filter" value={filter} onChange={(event) => setFilter(event.target.value)} />
            </label>
            <p className="truncate px-2 py-1 font-mono text-[11px] text-ink-3" data-testid="explorer-root">{root ? baseName(root) : t("workbench.sidebar.noRoot")}</p>
            {indexText ? <p className="px-2 pb-1 font-mono text-[11px] text-ink-3" data-testid="explorer-index">{indexText}</p> : null}
            <div className="min-h-0 flex-1 overflow-auto pb-2">
              {visible.length ? visible.map((node) => (
                <FileButton key={node.path} node={node} nested={bench.sidebarTab === "explorer"} onOpen={(path) => { bench.openFileTab(path); navigate("/code"); }} />
              )) : <p className="px-2 text-[12px] text-ink-3">{query ? t("workbench.sidebar.empty") : t("workbench.sidebar.noFiles")}</p>}
            </div>
          </>
        ) : null}
        {bench.sidebarTab === "git" ? (
          <div className="min-h-0 flex-1 overflow-auto">
            <div className="flex justify-end px-2 pt-1">
              <button type="button" className="font-mono text-[11px] text-ink-3 hover:text-ink" onClick={loadTree}>{t("workbench.sidebar.refresh")}</button>
            </div>
            <GitSummary git={git} />
            <button type="button" className="mx-2 mt-2 text-[12px] text-amber" onClick={() => { bench.setPerspective("workbench"); navigate("/code"); }}>{t("workbench.sidebar.openCode")}</button>
          </div>
        ) : null}
        {bench.sidebarTab === "knowledge" ? (
          <div className="min-h-0 flex-1 overflow-auto px-2 py-2">
            <label className="flex items-center gap-2 text-[12px] text-ink-2">
              <input type="checkbox" data-testid="explorer-rag-toggle" checked={rag} onChange={() => void toggleRag()} />
              {t("workbench.agents.rag")}
            </label>
            <p className="mt-1 text-[12px] leading-4 text-ink-3">{t("workbench.sidebar.ragHint")}</p>
            <h3 className="mt-3 text-[12px] font-medium text-ink">{t("workbench.sidebar.documents")}</h3>
            {docs.length ? docs.map((doc) => <p key={doc.id} className="truncate font-mono text-[12px] text-ink-2">{doc.title}</p>) : <p className="text-[12px] text-ink-3">{t("workbench.sidebar.noDocs")}</p>}
            <h3 className="mt-3 text-[12px] font-medium text-ink">{t("workbench.sidebar.memory")}</h3>
            {memory.length ? memory.map((item) => <p key={item.id} className="truncate font-mono text-[12px] text-ink-2">{item.title}</p>) : <p className="text-[12px] text-ink-3">{t("workbench.sidebar.noDocs")}</p>}
            <button type="button" className="mt-3 text-[12px] text-amber" onClick={() => { bench.setPerspective("workbench"); navigate("/knowledge"); }}>{t("nav.knowledge")}</button>
          </div>
        ) : null}
        {bench.sidebarTab === "policies" ? (
          <div className="min-h-0 flex-1 overflow-auto px-2 py-2">
            <h3 className="text-[12px] font-medium text-ink">{t("workbench.sidebar.approvals")}</h3>
            {approvals.length ? approvals.slice(0, 12).map((item) => (
              <p key={item.id} className="mt-1 font-mono text-[12px] text-ink-2">{item.status} {item.action}</p>
            )) : <p className="text-[12px] text-ink-3">{t("workbench.sidebar.noneApprovals")}</p>}
            <button type="button" className="mt-3 text-[12px] text-amber" onClick={() => { bench.setPerspective("workbench"); navigate("/security"); }}>{t("workbench.sidebar.openSecurity")}</button>
          </div>
        ) : null}
      </div>
      <div className="shrink-0 border-t border-line">
        <button type="button" className="flex h-7 w-full items-center px-2 text-left font-mono text-[10px] tracking-widest text-ink-3 hover:bg-raised hover:text-ink" aria-expanded={outlineOpen} onClick={() => setOutlineOpen((open) => !open)}>{t("workbench.sidebar.outline")}</button>
        {outlineOpen ? (
          <div className="max-h-28 overflow-auto px-2 pb-2">
            {bench.outline.lines.length ? bench.outline.lines.map((line) => <p key={line} className="truncate font-mono text-[11px] text-ink-2">{line}</p>) : <p className="text-[12px] text-ink-3">{t("workbench.sidebar.noOutline")}</p>}
          </div>
        ) : null}
        <button type="button" className="flex h-7 w-full items-center border-t border-line px-2 text-left font-mono text-[10px] tracking-widest text-ink-3 hover:bg-raised hover:text-ink" aria-expanded={traceOpen} onClick={() => setTraceOpen((open) => !open)}>{t("workbench.sidebar.timeline")}</button>
        {traceOpen ? (
          <div className="max-h-28 overflow-auto px-2 pb-2">
            {trace.length ? trace.map((line, index) => <p key={`${line.time}-${index}`} className="truncate font-mono text-[11px] text-ink-2">{line.time} {line.message}</p>) : <p className="text-[12px] text-ink-3">{t("workbench.sidebar.noTrace")}</p>}
          </div>
        ) : null}
      </div>
    </aside>
  );
}

function FileButton({ node, nested, onOpen }: { node: TreeNode; nested: boolean; onOpen: (path: string) => void }) {
  if (!nested && node.kind === "dir") {
    return (
      <div>
        <p className="truncate px-2 py-0.5 font-mono text-[12px] text-ink-3">{node.path}</p>
      </div>
    );
  }
  if (node.kind === "dir") {
    return (
      <div>
        <p className="truncate px-2 py-0.5 font-mono text-[12px] text-ink-3">{node.name}</p>
        {node.children.map((child) => <FileButton key={child.path} node={child} nested onOpen={onOpen} />)}
      </div>
    );
  }
  return (
    <button type="button" className="block w-full truncate px-2 py-0.5 text-left font-mono text-[12px] text-ink hover:bg-raised" onClick={() => onOpen(node.path)}>{node.name}</button>
  );
}

function GitSummary({ git }: { git: GitView }) {
  const { t } = useTranslation();
  if (!git.available) return <p className="px-2 text-[12px] text-ink-3">{git.error || t("code.noGit")}</p>;
  return (
    <div className="px-2">
      <p className="font-mono text-[12px] text-ink">{t("code.branch", { branch: git.branch || "—" })}</p>
      {!git.files.length ? <p className="text-[12px] text-ink-3">{t("code.clean")}</p> : git.files.slice(0, 12).map((file) => (
        <p key={file.path} className="truncate font-mono text-[12px] text-ink-2">{file.status} {file.path}</p>
      ))}
    </div>
  );
}
