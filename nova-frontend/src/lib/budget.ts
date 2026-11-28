export type BudgetLevel = "ok" | "warning" | "exhausted";
export type BudgetSnapshot = {
  monthlyUsd: number;
  monthlyLimitUsd: number;
  dailyUsd: number;
  dailyLimitUsd: number | null;
  level: BudgetLevel;
  /** True when the daily limit is the tighter one. */
  dailyBound: boolean;
};

/** Mirrors the backend's warning threshold in `core/budget.ts`. */
export const BUDGET_WARNING_RATIO = 0.8;
export const BUDGET_CHANGED_EVENT = "nova-budget-changed";

/** Ask budget displays to refresh, e.g. after a provider request. */
export function notifyBudgetChanged(): void {
  window.dispatchEvent(new Event(BUDGET_CHANGED_EVENT));
}

const amount = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

/** Validates `/status`; returns `null` for anything that is not a usable budget snapshot. */
export function parseBudget(body: unknown): BudgetSnapshot | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const status = body as Record<string, unknown>;
  const monthlyUsd = amount(status.monthlyEstimatedUsd), monthlyLimitUsd = amount(status.monthlyLimitUsd), dailyUsd = amount(status.dailyEstimatedUsd) ?? 0;
  if (monthlyUsd === null || monthlyLimitUsd === null) return null;
  const dailyLimitUsd = amount(status.dailyLimitUsd);
  const monthlyRatio = monthlyLimitUsd > 0 ? monthlyUsd / monthlyLimitUsd : 1;
  const dailyRatio = dailyLimitUsd === null ? 0 : dailyLimitUsd > 0 ? dailyUsd / dailyLimitUsd : 1;
  const worst = Math.max(monthlyRatio, dailyRatio);
  const computed: BudgetLevel = worst >= 1 ? "exhausted" : worst >= BUDGET_WARNING_RATIO ? "warning" : "ok";
  const level = status.budgetState === "ok" || status.budgetState === "warning" || status.budgetState === "exhausted" ? status.budgetState : computed;
  return { monthlyUsd, monthlyLimitUsd, dailyUsd, dailyLimitUsd, level, dailyBound: dailyRatio > monthlyRatio };
}

export function formatUsd(value: number): string {
  return `$${value.toFixed(value < 1 ? 4 : 2)}`;
}
