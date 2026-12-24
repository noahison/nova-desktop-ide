import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { apiGet, apiPost } from "@/lib/api";
import { emptyGitView, parseGitView, type GitView } from "@/components/nova/GitPanel";
import { parseProjectTree, type TreeNode } from "@/components/nova/ProjectExplorer";
import PanelEmpty, { panelAction } from "@/components/nova/workbench/PanelEmpty";
import { cn } from "@/lib/utils";
import { useWorkbench, type SidebarTab } from "@/lib/workbench";
import { CHORDS, formatShortcut, parseApprovals, parseLogs, parseTitles, readRoot, type ApprovalLine, type LogLine, type TitleLine } from "@/lib/workbench-format";

const TABS: SidebarTab[] = ["explorer", "search", "git", "knowledge", "policies"];
const wrap = "whitespace-normal break-words";

function filterExplorer(nodes: readonly TreeNode[], query: string): { nodes: TreeNode[]; expand: Set<string> } {
  const expand = new Set<string>();
  const visit = (node: TreeNode): TreeNode | null => {
    const selfMatch = node.name.toLowerCase().includes(query) || node.path.toLowerCase().includes(query);
    const children = node.children.map(visit).filter((child): child is TreeNode => Boolean(child));
    if (!selfMatch && children.length === 0) return null;
    if (node.kind === "dir") expand.add(node.path);
    return { ...node, children: selfMatch && children.length === 0 ? node.children : children };
  };
  return { nodes: nodes.map(visit).filter((node): node is TreeNode => Boolean(node)), expand };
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
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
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
  const filtered = query ? filterExplorer(nodes, query) : { nodes, expand: new Set<string>() };
  const visible = filtered.nodes;

  function openCode() {
    bench.setPerspective("workbench");
    bench.setEditorTab("page");
    navigate("/code");
  }

  const setRootAction = (
    <button type="button" className={panelAction} data-testid="explorer-set-root" onClick={openCode}>{t("workbench.empty.setRoot")}</button>
  );

  return (
    <aside id="tour-mode" data-testid="sidebar" className="flex h-full min-h-0 flex-col bg-panel" aria-label={t("workbench.sidebar.label")}>
      <div className="flex shrink-0 flex-wrap content-start gap-1 border-b border-line px-1 py-1" role="tablist" aria-label={t("workbench.sidebar.label")}>
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={bench.sidebarTab === tab}
            data-testid={`sidebar-tab-${tab}`}
            title={t(`workbench.sidebar.${tab}`)}
            onClick={() => bench.setSidebarTab(tab)}
            className={cn("h-auto max-w-full whitespace-normal break-words rounded-[6px] px-1.5 py-1 text-left text-[11px] leading-4", bench.sidebarTab === tab ? "bg-amber-dim text-amber" : "text-ink-2 hover:bg-raised hover:text-ink")}
          >
            {t(`workbench.sidebar.${tab}`)}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {bench.sidebarTab === "explorer" ? (
          <>
            <label className="block shrink-0 border-b border-line px-2 py-1.5 text-[12px] text-ink-2">{t("workbench.sidebar.filter")}
              <input className="search-field mt-1 w-full border border-line bg-page px-2 py-1 font-mono text-[12px] text-ink outline-none" data-testid="explorer-filter" value={filter} onChange={(event) => setFilter(event.target.value)} />
            </label>
            <div className="flex shrink-0 justify-end px-2 py-1">
              <button type="button" className="font-mono text-[11px] text-ink-3 hover:text-ink" onClick={() => setExpanded({})}>{t("workbench.sidebar.collapseAll")}</button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto pb-2" data-testid="explorer-tree">
              {root ? (
                <p className={cn(wrap, "break-all px-2 py-1 font-mono text-[11px] leading-4 text-ink-3")} data-testid="explorer-root" title={root}>{root}</p>
              ) : (
                <PanelEmpty testId="explorer-root" title={t("workbench.empty.rootTitle")} body={t("workbench.empty.rootBody")} action={setRootAction} />
              )}
              {indexText ? <p className={cn(wrap, "px-2 pb-1 font-mono text-[11px] leading-4 text-ink-3")} data-testid="explorer-index">{indexText}</p> : null}
              {visible.length ? visible.map((node) => (
                <FileButton
                  key={node.path}
                  node={node}
                  depth={0}
                  expanded={expanded}
                  forceOpen={filtered.expand}
                  onToggle={(pathValue) => setExpanded((current) => ({ ...current, [pathValue]: !current[pathValue] }))}
                  onOpen={(path) => { bench.openFileTab(path); navigate("/code"); }}
                />
              )) : query ? <p className={cn(wrap, "px-2 text-[12px] leading-4 text-ink-3")}>{t("workbench.sidebar.empty")}</p> : root ? (
                <PanelEmpty title={t("workbench.empty.filesTitle")} body={t("workbench.empty.filesBody")} action={setRootAction} />
              ) : null}
            </div>
          </>
        ) : null}
        {bench.sidebarTab === "search" ? <GlobalSearch onOpen={(path) => { bench.openFileTab(path); navigate("/code"); }} /> : null}
        {bench.sidebarTab === "git" ? (
          <div className="min-h-0 flex-1 overflow-auto">
            <div className="flex justify-end px-2 pt-1">
              <button type="button" className="font-mono text-[11px] text-ink-3 hover:text-ink" onClick={loadTree}>{t("workbench.sidebar.refresh")}</button>
            </div>
            <GitSummary git={git} root={root} onOpenCode={openCode} />
          </div>
        ) : null}
        {bench.sidebarTab === "knowledge" ? (
          <div className="min-h-0 flex-1 overflow-auto px-2 py-2">
            <label className="flex items-center gap-2 text-[12px] text-ink-2">
              <input type="checkbox" data-testid="explorer-rag-toggle" checked={rag} onChange={() => void toggleRag()} />
              {t("workbench.agents.rag")}
            </label>
            <p className={cn(wrap, "mt-1 text-[12px] leading-4 text-ink-3")}>{t("workbench.sidebar.ragHint")}</p>
            {!docs.length && !memory.length ? (
              <PanelEmpty
                testId="knowledge-empty"
                title={t("workbench.empty.knowledgeTitle")}
                body={t("workbench.empty.knowledgeBody")}
                action={<button type="button" className={panelAction} onClick={() => { bench.setPerspective("workbench"); navigate("/knowledge"); }}>{t("workbench.empty.openKnowledge")}</button>}
              />
            ) : (
              <>
                <h3 className="mt-3 text-[12px] font-medium text-ink">{t("workbench.sidebar.documents")}</h3>
                {docs.length ? docs.map((doc) => <p key={doc.id} className={cn(wrap, "font-mono text-[12px] leading-4 text-ink-2")}>{doc.title}</p>) : <p className={cn(wrap, "text-[12px] leading-4 text-ink-3")}>{t("workbench.sidebar.noDocs")}</p>}
                <h3 className="mt-3 text-[12px] font-medium text-ink">{t("workbench.sidebar.memory")}</h3>
                {memory.length ? memory.map((item) => <p key={item.id} className={cn(wrap, "font-mono text-[12px] leading-4 text-ink-2")}>{item.title}</p>) : <p className={cn(wrap, "text-[12px] leading-4 text-ink-3")}>{t("workbench.sidebar.noDocs")}</p>}
                <button type="button" className={cn(wrap, "mt-3 text-left text-[12px] text-amber")} onClick={() => { bench.setPerspective("workbench"); navigate("/knowledge"); }}>{t("nav.knowledge")}</button>
              </>
            )}
          </div>
        ) : null}
        {bench.sidebarTab === "policies" ? (
          <div className="min-h-0 flex-1 overflow-auto px-2 py-2">
            {approvals.length ? (
              <>
                <h3 className="text-[12px] font-medium text-ink">{t("workbench.sidebar.approvals")}</h3>
                {approvals.slice(0, 12).map((item) => (
                  <p key={item.id} className={cn(wrap, "mt-1 font-mono text-[12px] leading-4 text-ink-2")}>{item.status} {item.action}</p>
                ))}
                <button type="button" className={cn(wrap, "mt-3 text-left text-[12px] text-amber")} onClick={() => { bench.setPerspective("workbench"); navigate("/security"); }}>{t("workbench.sidebar.openSecurity")}</button>
              </>
            ) : (
              <PanelEmpty
                testId="policy-empty"
                title={t("workbench.empty.policyTitle")}
                body={t("workbench.empty.policyBody")}
                action={<button type="button" className={panelAction} onClick={() => { bench.setPerspective("workbench"); navigate("/security"); }}>{t("workbench.empty.openSecurity")}</button>}
              />
            )}
          </div>
        ) : null}
      </div>
      <div className="shrink-0 border-t border-line">
        <button type="button" className={cn(wrap, "flex min-h-7 w-full items-center px-2 py-1.5 text-left font-mono text-[10px] leading-4 tracking-widest text-ink-3 hover:bg-raised hover:text-ink")} aria-expanded={outlineOpen} onClick={() => setOutlineOpen((open) => !open)}>{t("workbench.sidebar.outline")}</button>
        {outlineOpen ? (
          <div className={cn("overflow-auto px-2 pb-2", bench.outline.lines.length && "max-h-40")}>
            {bench.outline.lines.length ? bench.outline.lines.map((line) => <p key={line} className={cn(wrap, "font-mono text-[11px] leading-4 text-ink-2")}>{line}</p>) : (
              <PanelEmpty title={t("workbench.empty.outlineTitle")} body={t("workbench.empty.outlineBody")} action={<button type="button" className={panelAction} onClick={openCode}>{t("workbench.empty.openCode")}</button>} />
            )}
          </div>
        ) : null}
        <button type="button" className={cn(wrap, "flex min-h-7 w-full items-center border-t border-line px-2 py-1.5 text-left font-mono text-[10px] leading-4 tracking-widest text-ink-3 hover:bg-raised hover:text-ink")} aria-expanded={traceOpen} onClick={() => setTraceOpen((open) => !open)}>{t("workbench.sidebar.timeline")}</button>
        {traceOpen ? (
          <div className={cn("overflow-auto px-2 pb-2", trace.length && "max-h-40")}>
            {trace.length ? trace.map((line, index) => <p key={`${line.time}-${index}`} className={cn(wrap, "break-all font-mono text-[11px] leading-4 text-ink-2")}>{line.time} {line.message}</p>) : (
              <PanelEmpty title={t("workbench.empty.traceTitle")} body={t("workbench.empty.traceBody")} />
            )}
          </div>
        ) : null}
      </div>
    </aside>
  );
}

function FileButton({ node, depth, expanded, forceOpen, onToggle, onOpen }: {
  node: TreeNode;
  depth: number;
  expanded: Record<string, boolean>;
  forceOpen: ReadonlySet<string>;
  onToggle: (path: string) => void;
  onOpen: (path: string) => void;
}) {
  const pad = { paddingLeft: 8 + depth * 14 };
  const open = node.kind === "dir" && Boolean(expanded[node.path] || forceOpen.has(node.path));
  if (node.kind === "dir") {
    return (
      <div>
        <button type="button" className="relative block w-full truncate py-0.5 text-left font-mono text-[12px] leading-4 text-ink-3 hover:bg-raised" style={pad} title={node.path} onClick={() => onToggle(node.path)}>
          {depth > 0 ? <span aria-hidden className="absolute bottom-0 top-0 w-px bg-line" style={{ left: 8 + (depth - 1) * 14 + 6 }} /> : null}
          {open ? "▾" : "▸"} 📁 {node.name}
        </button>
        {open ? node.children.map((child) => (
          <FileButton key={child.path} node={child} depth={depth + 1} expanded={expanded} forceOpen={forceOpen} onToggle={onToggle} onOpen={onOpen} />
        )) : null}
      </div>
    );
  }
  return (
    <button type="button" className="relative block w-full cursor-pointer truncate py-0.5 text-left font-mono text-[12px] leading-4 text-ink hover:bg-raised" style={pad} title={node.path} onClick={() => onOpen(node.path)}>📄 {node.name}</button>
  );
}

interface ScanHit { path: string }

function parseHits(value: unknown): ScanHit[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const files = (value as { files?: unknown }).files;
  if (!Array.isArray(files)) return [];
  return files.flatMap((item) => {
    if (!item || typeof item !== "object" || typeof (item as { path?: unknown }).path !== "string") return [];
    return [{ path: (item as { path: string }).path }];
  });
}

function GlobalSearch({ onOpen }: { onOpen: (path: string) => void }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ScanHit[]>([]);
  const [knowledge, setKnowledge] = useState<TitleLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const needle = query.trim().toLowerCase();
    if (needle.length < 2) return;
    let live = true;
    const timer = window.setTimeout(() => {
      setBusy(true);
      setFailed(false);
      Promise.all([
        apiGet<unknown>(`/code/scan?q=${encodeURIComponent(query.trim())}`).catch(() => null),
        apiGet<unknown>(`/documents?q=${encodeURIComponent(query.trim())}`).catch(() => []),
        apiGet<unknown>(`/memory?q=${encodeURIComponent(query.trim())}`).catch(() => []),
      ]).then(([files, documents, memories]) => {
        if (!live) return;
        if (files === null) setFailed(true);
        setHits(parseHits(files));
        const titles = [...parseTitles(documents), ...parseTitles(memories)];
        setKnowledge(titles.filter((item) => item.title.toLowerCase().includes(needle)));
        setBusy(false);
      });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const needle = query.trim();
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="global-search">
      <label className="block border-b border-line px-2 py-1.5 text-[12px] text-ink-2">{t("workbench.sidebar.searchLabel")}
        <input className="search-field mt-1 w-full border border-line bg-page px-2 py-1 font-mono text-[12px] text-ink outline-none" data-testid="sidebar-search" value={query} placeholder={t("workbench.sidebar.searchPlaceholder")} onChange={(event) => setQuery(event.target.value)} />
        <span className="mt-1 block font-mono text-[10px] text-ink-3" data-testid="sidebar-search-shortcut">{t("shell.paletteHint", { shortcut: formatShortcut(i18n.language, CHORDS.palette) })}</span>
      </label>
      <div className="min-h-0 flex-1 overflow-auto px-2 py-2">
        {needle.length < 2 ? <PanelEmpty testId="search-empty" title={t("workbench.empty.searchTitle")} body={t("workbench.empty.searchBody")} /> : null}
        {busy ? <p className="text-[12px] text-ink-3">{t("workbench.sidebar.searching")}</p> : null}
        {failed ? <p role="alert" className="text-[12px] text-err">{t("workbench.sidebar.searchFailed")}</p> : null}
        {needle.length >= 2 && !busy ? (
          <>
            <h3 className="text-[12px] font-medium text-ink">{t("workbench.sidebar.files")}</h3>
            {hits.length ? hits.map((hit) => (
              <button key={hit.path} type="button" className="mt-1 block w-full whitespace-normal break-all text-left font-mono text-[12px] leading-4 text-ink hover:bg-raised" onClick={() => onOpen(hit.path)}>{hit.path}</button>
            )) : <p className="text-[12px] text-ink-3">{t("workbench.sidebar.empty")}</p>}
            <h3 className="mt-3 text-[12px] font-medium text-ink">{t("workbench.sidebar.documents")}</h3>
            {knowledge.length ? knowledge.map((item) => (
              <button key={item.id} type="button" className="mt-1 block w-full whitespace-normal break-words text-left font-mono text-[12px] leading-4 text-ink-2 hover:bg-raised" onClick={() => navigate("/knowledge")}>{item.title}</button>
            )) : <p className="text-[12px] text-ink-3">{t("workbench.sidebar.noDocs")}</p>}
          </>
        ) : null}
      </div>
    </div>
  );
}

function GitSummary({ git, root, onOpenCode }: { git: GitView; root: string; onOpenCode: () => void }) {
  const { t } = useTranslation();
  const open = <button type="button" className={panelAction} onClick={onOpenCode}>{root ? t("workbench.empty.openCode") : t("workbench.empty.setRoot")}</button>;
  if (!root) {
    return <PanelEmpty testId="git-empty" title={t("workbench.empty.rootTitle")} body={t("workbench.empty.gitRootBody")} action={open} />;
  }
  if (!git.available) {
    return <PanelEmpty testId="git-empty" title={t("workbench.empty.gitMissingTitle")} body={git.error || t("workbench.empty.gitMissingBody")} action={open} />;
  }
  return (
    <div className="px-2">
      <p className="whitespace-normal break-words font-mono text-[12px] leading-4 text-ink">{t("code.branch", { branch: git.branch || "—" })}</p>
      {!git.files.length ? (
        <PanelEmpty testId="git-empty" className="mx-0" title={t("workbench.empty.gitCleanTitle")} body={t("workbench.empty.gitCleanBody")} action={open} />
      ) : git.files.slice(0, 12).map((file) => (
        <p key={file.path} className="whitespace-normal break-all font-mono text-[12px] leading-4 text-ink-2">{file.status} {file.path}</p>
      ))}
    </div>
  );
}
