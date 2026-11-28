/**
 * Local price protection policy. Pure functions over a ledger snapshot; the
 * file-backed ledger and its lock live in `local-provider.ts`.
 *
 * Error messages stay in English and end with "no provider request was sent":
 * autonomous runs and tests match on them.
 */

export const LOCAL_SPEND_LIMIT_USD = 5;
export const COST_SAFETY_MULTIPLIER = 2;

export type ModelRates = { input: number; output: number };
export type Ledger = { month: string; spentUsd: number; day: string; daySpentUsd: number };
export type Reservation = { month: string; day: string; beforeUsd: number; beforeDayUsd: number; reservedUsd: number };

export type BudgetReason =
  | "monthly_limit"
  | "daily_limit"
  | "insufficient"
  | "run_allowance"
  | "ledger_invalid"
  | "ledger_busy"
  | "ledger_unwritable";

export class LocalBudgetError extends Error {
  constructor(readonly reason: BudgetReason, message: string) {
    super(message);
    this.name = "LocalBudgetError";
  }
}

export function monthKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function dayKey(now = new Date()): string {
  return `${monthKey(now)}-${String(now.getDate()).padStart(2, "0")}`;
}

const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Validates a parsed ledger file and rolls it over to the requested month/day. `null` means no ledger yet. */
export function normalizeLedger(data: unknown, month: string, day: string): Ledger {
  if (data === null) return { month, spentUsd: 0, day, daySpentUsd: 0 };
  if (!data || typeof data !== "object") throw new LocalBudgetError("ledger_invalid", "The local usage ledger is invalid; no provider request was sent.");
  const entry = data as Partial<Ledger>;
  if (typeof entry.month !== "string" || !isAmount(entry.spentUsd)) {
    throw new LocalBudgetError("ledger_invalid", "The local usage ledger is invalid; no provider request was sent.");
  }
  if (entry.day !== undefined && (typeof entry.day !== "string" || !isAmount(entry.daySpentUsd))) {
    throw new LocalBudgetError("ledger_invalid", "The local daily usage ledger is invalid; no provider request was sent.");
  }
  const spentUsd = entry.month === month ? entry.spentUsd : 0;
  // Old ledgers have no day field: count the entire current month against today, conservatively.
  const daySpentUsd = entry.day === day ? entry.daySpentUsd! : entry.day === undefined && entry.month === month ? spentUsd : 0;
  return { month, spentUsd, day, daySpentUsd };
}

export type ReservationRequest = {
  rates: ModelRates;
  promptTokens: number;
  requestedOutput: number;
  remainingRunTokens?: number;
  dailyLimitUsd?: number;
  /** A recognised zero-cost endpoint may pass an exhausted budget. */
  trustedFree?: boolean;
};

/** Computes how many output tokens fit the remaining budget and the resulting ledger. Throws `LocalBudgetError`. */
export function planReservation(ledger: Ledger, request: ReservationRequest): { maxOutputTokens: number; reservation: Reservation; ledger: Ledger } {
  const { rates, promptTokens, requestedOutput, remainingRunTokens, dailyLimitUsd, trustedFree = false } = request;
  const monthlyLeft = LOCAL_SPEND_LIMIT_USD - ledger.spentUsd;
  const dailyLeft = dailyLimitUsd === undefined ? Infinity : dailyLimitUsd - ledger.daySpentUsd;
  const left = Math.min(monthlyLeft, dailyLeft);
  if (left <= 0 && !trustedFree) {
    if (dailyLeft < monthlyLeft) throw new LocalBudgetError("daily_limit", `Local estimated usage limit reached ($${dailyLimitUsd!.toFixed(2)} per day); no provider request was sent.`);
    throw new LocalBudgetError("monthly_limit", `Local estimated usage limit reached ($${LOCAL_SPEND_LIMIT_USD.toFixed(2)} per month); no provider request was sent.`);
  }
  const inRate = rates.input * COST_SAFETY_MULTIPLIER / 1_000_000;
  const outRate = rates.output * COST_SAFETY_MULTIPLIER / 1_000_000;
  const inputReserve = promptTokens * inRate;
  if (!trustedFree && inputReserve > left) throw new LocalBudgetError("insufficient", "Local budget is insufficient for the input; no provider request was sent.");
  const outputByBudget = outRate === 0 ? requestedOutput : Math.floor((left - inputReserve) / outRate);
  const outputByRun = remainingRunTokens === undefined ? requestedOutput : remainingRunTokens - promptTokens;
  const maxOutputTokens = Math.min(requestedOutput, outputByBudget, outputByRun);
  if (maxOutputTokens < 1) {
    throw new LocalBudgetError(outputByRun < 1 ? "run_allowance" : "insufficient", "Local budget or per-run token allowance is insufficient; no provider request was sent.");
  }
  const reservedUsd = inputReserve + maxOutputTokens * outRate;
  return {
    maxOutputTokens,
    reservation: { month: ledger.month, day: ledger.day, beforeUsd: ledger.spentUsd, beforeDayUsd: ledger.daySpentUsd, reservedUsd },
    ledger: { month: ledger.month, spentUsd: ledger.spentUsd + reservedUsd, day: ledger.day, daySpentUsd: ledger.daySpentUsd + reservedUsd },
  };
}

/** Replaces a reservation with the provider-reported usage. Returns `null` when the period rolled over. */
export function settleReservation(ledger: Ledger, reservation: Reservation, rates: ModelRates, inputTokens: number, outputTokens: number): Ledger | null {
  if (ledger.month !== reservation.month || ledger.day !== reservation.day) return null;
  const actual = (inputTokens * rates.input + outputTokens * rates.output) / 1_000_000 * COST_SAFETY_MULTIPLIER;
  return {
    month: ledger.month,
    spentUsd: Math.max(reservation.beforeUsd, ledger.spentUsd - reservation.reservedUsd + actual),
    day: ledger.day,
    daySpentUsd: Math.max(reservation.beforeDayUsd, ledger.daySpentUsd - reservation.reservedUsd + actual),
  };
}

export type BudgetUsage = { monthlyUsd: number; dailyUsd: number; monthlyLimitUsd: number; dailyLimitUsd: number | null };
export type BudgetState = "ok" | "warning" | "exhausted";

/** Share of the tighter limit that triggers a warning in the UI. */
export const BUDGET_WARNING_RATIO = 0.8;

export function budgetState(usage: BudgetUsage): BudgetState {
  const ratios = [usage.monthlyLimitUsd > 0 ? usage.monthlyUsd / usage.monthlyLimitUsd : 1];
  if (usage.dailyLimitUsd !== null) ratios.push(usage.dailyLimitUsd > 0 ? usage.dailyUsd / usage.dailyLimitUsd : 1);
  const worst = Math.max(...ratios);
  return worst >= 1 ? "exhausted" : worst >= BUDGET_WARNING_RATIO ? "warning" : "ok";
}
