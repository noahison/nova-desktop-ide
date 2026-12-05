import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { apiGet, apiPost } from "@/lib/api";
import { errorText } from "@/lib/errors";
import InfoTip from "@/components/nova/InfoTip";
import { btn } from "@/components/nova/primitives";
import PanelEmpty, { panelAction } from "@/components/nova/workbench/PanelEmpty";
import { cn } from "@/lib/utils";
import { useWorkbench, type DockTab } from "@/lib/workbench";
import { useOptionalRuntime } from "@/components/nova/RuntimeControls";
import { isProblem, parseAudit, parseLogs, readService, sidecarText, type AuditLine, type LogLine } from "@/lib/workbench-format";

type CommandRisk = "read" | "test" | "build" | "install";
interface TerminalResult { command: string; exitCode: number | null; output: string; risk: CommandRisk; timedOut: boolean }

function isRisk(value: unknown): value is CommandRisk {
  return value === "read" || value === "test" || value === "build" || value === "install";
}

const TABS: DockTab[] = ["problems", "output", "policy", "terminal", "ports"];

export default function DockPanel() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const bench = useWorkbench();
  const runtime = useOptionalRuntime();
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [audit, setAudit] = useState<AuditLine[]>([]);
  const [sidecar, setSidecar] = useState("");
  const [service, setService] = useState<{ agent: string; heartbeat: string } | null>(null);
  const [command, setCommand] = useState("");
  const [terminal, setTerminal] = useState<TerminalResult | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (bench.terminalFocus < 1) return;
    inputRef.current?.focus();
  }, [bench.terminalFocus]);

  useEffect(() => {
    if (bench.dockTab !== "problems" && bench.dockTab !== "output") return;
    let live = true;
    apiGet<unknown>("/logs").then((body) => { if (live) setLogs(parseLogs(body)); }).catch(() => { if (live) setLogs([]); });
    if (bench.dockTab === "output") {
      apiGet<unknown>("/dictation").then((body) => {
        if (live) setSidecar(sidecarText(body, t("workbench.status.whisperReady"), t("workbench.status.whisperOff")));
      }).catch(() => { if (live) setSidecar(t("workbench.status.whisperOff")); });
    }
    return () => { live = false; };
  }, [bench.dockTab, t]);

  useEffect(() => {
    if (bench.dockTab !== "policy") return;
    let live = true;
    apiGet<unknown>("/audit").then((body) => { if (live) setAudit(parseAudit(body)); }).catch(() => { if (live) setAudit([]); });
    return () => { live = false; };
  }, [bench.dockTab]);

  useEffect(() => {
    if (bench.dockTab !== "ports") return;
    let live = true;
    apiGet<unknown>("/status").then((body) => { if (live) setService(readService(body)); }).catch(() => { if (live) setService(null); });
    return () => { live = false; };
  }, [bench.dockTab]);

  async function runShell(event: FormEvent) {
    event.preventDefault();
    const requested = command.trim();
    if (!requested || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const plan = await apiPost<{ command?: string; risk?: string }>("/code/plan", { command: requested });
      if (!plan || !isRisk(plan.risk) || typeof plan.command !== "string") {
        setMessage(t("code.failed"));
        return;
      }
      if (!window.confirm(t(`code.confirmCommand.${plan.risk}`, { command: plan.command }))) {
        setMessage(t("code.commandCancelled"));
        return;
      }
      const result = await apiPost<{ command: string; exitCode: number | null; output: string; risk?: string; timedOut?: boolean }>("/code/exec", {
        command: plan.command,
        confirmed: true,
        risk: plan.risk,
      });
      setTerminal({
        command: result.command,
        exitCode: result.exitCode,
        output: result.output,
        risk: isRisk(result.risk) ? result.risk : plan.risk,
        timedOut: result.timedOut === true,
      });
      setMessage(t("code.commandDone"));
    } catch (error) {
      setMessage(errorText(error) || t("code.failed"));
    } finally {
      setBusy(false);
    }
  }

  const problems = logs.filter((line) => isProblem(line.message));
  function openPage(path: string) {
    bench.setPerspective("workbench");
    bench.setEditorTab("page");
    navigate(path);
  }
  return (
    <section className="flex h-full min-h-0 flex-col bg-panel" data-testid="dock-panel" aria-label={t("workbench.dock.label")}>
      <div className="flex h-8 shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-1" role="tablist" aria-label={t("workbench.dock.label")}>
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={bench.dockTab === tab}
            data-testid={`dock-tab-${tab}`}
            onClick={() => bench.setDockTab(tab)}
            className={cn("h-6 shrink-0 px-2 text-[12px]", bench.dockTab === tab ? "bg-amber-dim text-amber" : "text-ink-2 hover:bg-raised hover:text-ink")}
          >
            {t(`workbench.dock.${tab}`)}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-[12px] leading-5 text-ink-2">
        {bench.dockTab === "problems" ? (
          problems.length ? problems.map((line, index) => <p key={`${line.time}-${index}`} className="whitespace-normal break-words">{line.time} {line.message}</p>) : (
            <PanelEmpty title={t("workbench.empty.problemsTitle")} body={t("workbench.empty.problemsBody")} action={<button type="button" className={panelAction} onClick={() => openPage("/code")}>{t("workbench.empty.openCode")}</button>} />
          )
        ) : null}
        {bench.dockTab === "output" ? (
          <>
            <p className="whitespace-normal break-words text-ink">{sidecar || t("workbench.status.whisperOff")}</p>
            {logs.length ? logs.map((line, index) => <p key={`${line.time}-${index}`} className="whitespace-normal break-words">{line.time} {line.message}</p>) : (
              <PanelEmpty title={t("workbench.empty.outputTitle")} body={t("workbench.empty.outputBody")} action={<button type="button" className={panelAction} onClick={() => openPage("/settings")}>{t("workbench.empty.openSettings")}</button>} />
            )}
          </>
        ) : null}
        {bench.dockTab === "policy" ? (
          <>
            <p className="whitespace-normal break-words text-ink">{t("workbench.dock.policyLevel", { level: t(`workbench.policy.${bench.policyLevel}`) })}</p>
            {audit.length ? audit.map((line, index) => <p key={`${line.time}-${index}`} className="whitespace-normal break-words">{line.time} {line.tool} · {line.decision} {line.reason}</p>) : (
              <PanelEmpty title={t("workbench.empty.auditTitle")} body={t("workbench.empty.auditBody")} action={<button type="button" className={panelAction} onClick={() => openPage("/security")}>{t("workbench.empty.openSecurity")}</button>} />
            )}
          </>
        ) : null}
        {bench.dockTab === "terminal" ? (
          <form onSubmit={(event) => void runShell(event)} className="flex flex-wrap items-end gap-2">
            <div className="min-w-56 flex-1">
              <div className="flex items-center gap-1.5 font-sans text-[13px] text-ink">
                <span>{t("workbench.dock.terminalLabel")}</span>
                <InfoTip testId="dock-terminal-hint" label={t("code.hint")} text={t("code.commandHint")} />
              </div>
              <input ref={inputRef} aria-label={t("workbench.dock.terminalLabel")} className="mt-1 w-full border border-line bg-page px-2 py-1.5 font-mono text-[13px] text-ink outline-none" data-testid="dock-command" maxLength={240} spellCheck={false} autoComplete="off" value={command} onChange={(event) => setCommand(event.target.value)} placeholder={t("code.commandPlaceholder")} />
            </div>
            <button className={btn.primary} data-testid="dock-command-run" disabled={busy || !command.trim()}>{t("workbench.dock.run")}</button>
            {message ? <p role="status" className="w-full whitespace-normal break-words text-[12px] text-ink-body">{message}</p> : null}
            {terminal ? (
              <article className="w-full" data-testid="dock-command-output">
                <p>{t(`code.risk.${terminal.risk}`)} · {terminal.command} · {terminal.timedOut ? t("code.timedOut") : terminal.exitCode ?? "—"}</p>
                <pre className="whitespace-pre-wrap">{terminal.output || "—"}</pre>
              </article>
            ) : null}
          </form>
        ) : null}
        {bench.dockTab === "ports" ? (
          service ? (
            <>
              <p>{t("workbench.dock.agent")}: {service.agent}</p>
              <p>{t("workbench.dock.heartbeat")}: {service.heartbeat}</p>
              <p>{t("workbench.dock.runtime")}: {runtime?.snapshot?.runtime.phase ?? t("workbench.dock.unavailable")}</p>
            </>
          ) : (
            <PanelEmpty testId="ports-empty" title={t("workbench.empty.portsTitle")} body={t("workbench.empty.portsBody")} action={<button type="button" className={panelAction} onClick={() => openPage("/settings")}>{t("workbench.empty.openSettings")}</button>} />
          )
        ) : null}
      </div>
    </section>
  );
}
