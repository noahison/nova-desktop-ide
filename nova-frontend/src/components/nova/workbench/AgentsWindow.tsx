import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { apiGet, apiPost } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { btn } from "@/components/nova/primitives";
import PanelEmpty, { panelAction } from "@/components/nova/workbench/PanelEmpty";
import { useWorkbench } from "@/lib/workbench";
import { parseMonitorReadout, parseSchedule, parseWorkflows, type MonitorReadout, type NamedRecord } from "@/lib/workbench-format";
import BrowserTask from "@/components/nova/workbench/BrowserTask";

export default function AgentsWindow() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const bench = useWorkbench();
  const [flows, setFlows] = useState<NamedRecord[]>([]);
  const [schedule, setSchedule] = useState<string>("");
  const [monitor, setMonitor] = useState<MonitorReadout | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let live = true;
    apiGet<unknown>("/workflows").then((body) => { if (live) setFlows(parseWorkflows(body)); }).catch(() => { if (live) setFlows([]); });
    apiGet<unknown>("/workflows/schedule").then((body) => {
      if (!live) return;
      const parsed = parseSchedule(body);
      setSchedule(parsed ? t("workbench.command.schedule", { today: parsed.todayCount ?? "—", limit: parsed.dailyLimit ?? "—", enabled: parsed.enabled }) : t("workbench.command.scheduleUnknown"));
    }).catch(() => { if (live) setSchedule(t("workbench.command.scheduleUnknown")); });
    apiGet<unknown>("/inference/monitor").then((body) => { if (live) setMonitor(parseMonitorReadout(body)); }).catch(() => { if (live) setMonitor(null); });
    return () => { live = false; };
  }, [t]);

  async function run(flow: NamedRecord) {
    if (!window.confirm(t("workbench.command.confirmRun", { name: flow.name }))) return;
    try {
      await apiPost("/workflows/run", { id: flow.id, input: "" });
      setNotice(t("workbench.command.started"));
    } catch (error) {
      setNotice(errorText(error) || t("workbench.dock.unavailable"));
    }
  }

  function openStudio() {
    bench.setPerspective("workbench");
    navigate("/automation");
  }

  const telemetry = [
    t("workbench.status.tokens", { tokens: monitor?.tokens ?? "—" }),
    t("workbench.status.context", { percent: monitor ? Math.round(monitor.context ?? 0) : "—" }),
    t("workbench.settings.vramValue", { value: monitor?.vram === null || monitor?.vram === undefined ? "—" : `${Math.round(monitor.vram)}%` }),
  ].join("  ·  ");

  return (
    <div className="flex h-full min-h-0 flex-col bg-page" data-testid="agents-window">
      <header className="shrink-0 px-6 pt-5">
        <h2 className="text-[15px] font-medium text-ink">{t("workbench.command.title")}</h2>
        <p className="mt-1 max-w-2xl text-[13px] leading-5 text-ink-2">{t("workbench.command.body")}</p>
        <p className="mt-3 font-mono text-[11px] text-ink-3">{schedule || t("workbench.command.scheduleUnknown")}  ·  {telemetry}</p>
      </header>
      <div className="min-h-0 flex-1 overflow-auto px-6 py-4">
        <section aria-label={t("workbench.command.workflows")}>
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h3 className="text-[13px] font-medium text-ink">{t("workbench.command.workflows")}</h3>
            <button type="button" className="text-[12px] text-sky hover:text-ink" onClick={openStudio}>{t("workbench.command.openStudio")}</button>
          </div>
          {!flows.length ? (
            <PanelEmpty
              testId="flows-empty"
              title={t("workbench.empty.flowsTitle")}
              body={t("workbench.empty.flowsBody")}
              action={<button type="button" className={panelAction} onClick={openStudio}>{t("workbench.empty.openStudio")}</button>}
            />
          ) : (
            <ul>
              {flows.map((flow) => (
                <li key={flow.id} className="flex items-start justify-between gap-4 py-2">
                  <div className="min-w-0">
                    <p className="whitespace-normal break-words text-[13px] text-ink">{flow.name}</p>
                    {flow.nodes.length ? <p className="whitespace-normal break-words font-mono text-[11px] leading-4 text-ink-3">{flow.nodes.join("  →  ")}</p> : null}
                  </div>
                  <button type="button" className={btn.ghost} onClick={() => void run(flow)}>{t("workbench.command.run")}</button>
                </li>
              ))}
            </ul>
          )}
          {notice ? <p role="status" className="mt-2 text-[12px] text-ink-2">{notice}</p> : null}
        </section>
        <div className="mt-6">
          <BrowserTask />
        </div>
        <button type="button" className="mt-4 text-[12px] text-sky hover:text-ink" onClick={() => { bench.setPerspective("workbench"); navigate("/monitor"); }}>{t("nav.monitor")}</button>
      </div>
    </div>
  );
}
