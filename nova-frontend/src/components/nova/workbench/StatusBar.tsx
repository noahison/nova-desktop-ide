import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiGet } from "@/lib/api";
import { acceleratorSummary } from "@/components/nova/GpuAcceleration";
import { useOptionalRuntime } from "@/components/nova/RuntimeControls";
import { emptyGitView, parseGitView } from "@/components/nova/GitPanel";
import { useMode } from "@/lib/mode";
import { useWorkbench } from "@/lib/workbench";
import { baseName, isProblem, parseLogs, parseMonitorReadout, readRoot, sidecarText } from "@/lib/workbench-format";

export default function StatusBar() {
  const { t } = useTranslation();
  const { isPro } = useMode();
  const bench = useWorkbench();
  const runtime = useOptionalRuntime();
  const [root, setRoot] = useState("");
  const [branch, setBranch] = useState("");
  const [problems, setProblems] = useState(0);
  const [tokens, setTokens] = useState<number | null>(null);
  const [context, setContext] = useState<number | null>(null);
  const [sidecar, setSidecar] = useState("");

  useEffect(() => {
    let live = true;
    const load = () => {
      apiGet<unknown>("/code/workspace").then((body) => { if (live) setRoot(readRoot(body)); }).catch(() => { if (live) setRoot(""); });
      apiGet<unknown>("/code/git").then((body) => {
        if (!live) return;
        const git = parseGitView(body);
        setBranch(git.available ? git.branch : emptyGitView().branch);
      }).catch(() => { if (live) setBranch(""); });
      apiGet<unknown>("/logs").then((body) => {
        if (live) setProblems(parseLogs(body).filter((line) => isProblem(line.message)).length);
      }).catch(() => { if (live) setProblems(0); });
      apiGet<unknown>("/inference/monitor").then((body) => {
        if (!live) return;
        const readout = parseMonitorReadout(body);
        setTokens(readout?.tokens ?? null);
        setContext(readout?.context ?? null);
      }).catch(() => { if (live) { setTokens(null); setContext(null); } });
      apiGet<unknown>("/dictation").then((body) => {
        if (live) setSidecar(sidecarText(body, t("workbench.status.whisperReady"), t("workbench.status.whisperOff")));
      }).catch(() => { if (live) setSidecar(t("workbench.status.whisperOff")); });
    };
    load();
    const timer = window.setInterval(load, 8000);
    return () => { live = false; window.clearInterval(timer); };
  }, [t]);

  const modelName = runtime?.snapshot?.model?.label || t("workbench.settings.runtimeUnknown");
  const gpu = acceleratorSummary(runtime?.snapshot?.gpu ?? null, t);
  const hot = context !== null && context > bench.contextLimit;

  return (
    <footer className="flex h-6 shrink-0 items-center gap-4 overflow-hidden whitespace-nowrap border-t border-line bg-panel px-3 font-mono text-[11px] leading-6 text-ink-3" data-testid="status-bar" aria-label={t("workbench.status.label")}>
      <span className="text-ink-2">{branch ? t("workbench.status.branch", { branch }) : t("workbench.status.noBranch")}</span>
      <span>{t("workbench.status.problems", { count: problems })}</span>
      <span className="ml-auto">{t("workbench.status.harness", { name: t(`workbench.harness.${bench.harness}`) })}</span>
      <span className="max-w-[16rem] truncate text-ink-2" title={modelName}>{t("workbench.status.model", { name: modelName })}</span>
      <span className={cnStatus(hot)} title={gpu}>{gpu}</span>
      <span className="sr-only" data-testid="mode-explainer">{isPro ? t("shell.modePro") : t("shell.modeSimple")} · {root ? baseName(root) : t("workbench.noWorkspace")} · {tokens ?? "—"} · {sidecar || t("workbench.status.whisperOff")}</span>
    </footer>
  );
}

function cnStatus(hot: boolean): string {
  return hot ? "max-w-[18rem] truncate text-warn" : "max-w-[18rem] truncate";
}
