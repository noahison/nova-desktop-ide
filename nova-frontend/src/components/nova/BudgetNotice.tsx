import { useTranslation } from "react-i18next";
import { BUDGET_CHANGED_EVENT, formatUsd, parseBudget } from "@/lib/budget";
import { useApiResource } from "@/lib/use-api-resource";
import { cn } from "@/lib/utils";

const REFRESH_MS = 60_000;

/** One quiet line above LLM inputs once the local budget is nearly or fully used; hidden otherwise. */
export default function BudgetNotice({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { data } = useApiResource("/status", { parse: parseBudget, intervalMs: REFRESH_MS, refreshEvent: BUDGET_CHANGED_EVENT });
  if (!data || data.level === "ok") return null;
  const exhausted = data.level === "exhausted";
  const used = data.dailyBound ? data.dailyUsd : data.monthlyUsd;
  const limit = data.dailyBound && data.dailyLimitUsd !== null ? data.dailyLimitUsd : data.monthlyLimitUsd;
  const percent = limit > 0 ? Math.min(100, Math.round(used / limit * 100)) : 100;
  const key = `budget.${exhausted ? "exhausted" : "warning"}${data.dailyBound ? "Daily" : ""}`;
  return (
    <div role="status" data-testid="budget-notice" data-state={data.level} className={cn("flex items-center gap-2 text-[12px] text-ink-2", className)}>
      <span className={cn("size-1.5 shrink-0 rounded-full", exhausted ? "bg-err" : "bg-amber")} aria-hidden="true" />
      <span className="min-w-0 truncate">{t(key, { percent, used: formatUsd(used), limit: formatUsd(limit) })}</span>
      <a href="#/settings" className="ml-auto shrink-0 text-ink-3 transition-colors hover:text-ink">{t("budget.adjust")}</a>
    </div>
  );
}
