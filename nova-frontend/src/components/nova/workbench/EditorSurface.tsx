import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Outlet, useLocation } from "react-router-dom";
import ErrorBoundary from "@/components/nova/ErrorBoundary";
import { cn } from "@/lib/utils";
import { useWorkbench } from "@/lib/workbench";
import AgentsWindow from "@/components/nova/workbench/AgentsWindow";
import BrowserTask from "@/components/nova/workbench/BrowserTask";

export default function EditorSurface() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const bench = useWorkbench();
  const mainRef = useRef<HTMLElement>(null);
  const agents = bench.perspective === "agents";
  const chatLayout = pathname === "/chat" || pathname.startsWith("/chat/");
  const fullBleed = pathname.startsWith("/automation") || pathname.startsWith("/code") || pathname.startsWith("/settings") || pathname.startsWith("/prompts") || chatLayout;
  const fill = chatLayout || pathname.startsWith("/code") || pathname.startsWith("/automation") || pathname.startsWith("/settings") || pathname.startsWith("/prompts");

  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [pathname]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-page">
      <div className={cn("flex h-8 shrink-0 items-end gap-3 overflow-x-auto px-3", agents && "hidden")}>
        <button
          type="button"
          data-testid="editor-tab-page"
          aria-pressed={bench.editorTab === "page"}
          onClick={() => bench.setEditorTab("page")}
          className={cn("h-7 border-b px-0.5 text-[12px]", bench.editorTab === "page" ? "border-ink text-ink" : "border-transparent text-ink-3 hover:text-ink")}
        >
          {t("workbench.editor.page")}
        </button>
        <button
          type="button"
          data-testid="editor-tab-browser"
          aria-pressed={bench.editorTab === "browser"}
          onClick={() => bench.setEditorTab("browser")}
          className={cn("h-7 border-b px-0.5 text-[12px]", bench.editorTab === "browser" ? "border-ink text-ink" : "border-transparent text-ink-3 hover:text-ink")}
        >
          {t("workbench.editor.browser")}
        </button>
        {bench.fileTabs.map((tab) => (
          <button
            key={tab.path}
            type="button"
            title={tab.path}
            onClick={() => bench.openFileTab(tab.path)}
            className="h-6 max-w-40 shrink-0 truncate px-2 font-mono text-[11px] text-ink-2 hover:bg-raised hover:text-ink"
          >
            {tab.path}
          </button>
        ))}
      </div>
      {agents ? <div className="min-h-0 flex-1"><AgentsWindow /></div> : null}
      <div className={cn("min-h-0 flex-1", (agents || bench.editorTab !== "page") && "hidden")}>
        <main
          ref={mainRef}
          data-testid="main-content"
          className={cn("h-full min-h-0", fill ? "flex flex-col overflow-hidden" : "overflow-y-auto", !fullBleed && "px-6 py-5")}
        >
          <div key={pathname} className={cn(!fullBleed && "mx-auto max-w-[1400px]", fullBleed && "h-full min-h-0", fill && "flex min-h-0 flex-1 flex-col")}>
            <ErrorBoundary>
              <Outlet />
            </ErrorBoundary>
          </div>
        </main>
      </div>
      {!agents && bench.editorTab === "browser" ? <div className="min-h-0 flex-1"><BrowserTask /></div> : null}
    </div>
  );
}
