import { APIConnectionError, APIError } from "openai";
import { LOCAL_SPEND_LIMIT_USD, LocalBudgetError, type BudgetReason } from "../../core/budget.js";
import { InferenceRuntimeError } from "../../core/inference-runtime.js";
import { LocalProviderError } from "../../local-provider.js";
import { DesktopSecretError } from "../persistence/desktop-config-store.js";

export type ProviderProblem = { code: string; message: string; reason?: BudgetReason };

const BUDGET_MESSAGES: Record<BudgetReason, string> = {
  monthly_limit: `Das lokale Monatsbudget von ${LOCAL_SPEND_LIMIT_USD.toFixed(2)} USD ist ausgeschöpft. Es wurde keine Anfrage gesendet.`,
  daily_limit: "Das lokale Tageslimit ist erreicht. Es wurde keine Anfrage gesendet. Das Limit lässt sich in den Einstellungen anpassen.",
  insufficient: "Das verbleibende lokale Budget reicht für diese Anfrage nicht aus. Es wurde keine Anfrage gesendet.",
  run_allowance: "Das Token-Kontingent dieses Laufs ist aufgebraucht. Es wurde keine Anfrage gesendet.",
  ledger_invalid: "Das lokale Kostenprotokoll ist beschädigt oder unlesbar. Es wurde keine Anfrage gesendet. Bitte lokale Daten prüfen.",
  ledger_busy: "Das lokale Kostenprotokoll ist gerade gesperrt. Bitte gleich erneut versuchen.",
  ledger_unwritable: "Das lokale Kostenprotokoll konnte nicht gespeichert werden. Bitte Speicherplatz und Berechtigungen prüfen. Es wurde keine Anfrage gesendet.",
};

export function budgetProblem(error: LocalBudgetError): ProviderProblem {
  return { code: "budget_error", message: BUDGET_MESSAGES[error.reason], reason: error.reason };
}

/** Removes control characters, bearer tokens, `sk-` keys and the configured secret from provider text. */
export function redactProviderText(raw: string, secret?: string): string {
  const clean = raw.replace(/[\x00-\x1f\x7f]+/g, " ").replace(/Bearer\s+\S+/gi, "Bearer [entfernt]").replace(/sk-[A-Za-z0-9_-]{8,}/g, "[entfernt]");
  return secret ? clean.split(secret).join("[entfernt]") : clean;
}

/** Maps any failure around a provider call to a stable code and a German message that never leaks secrets. */
export function describeProviderError(error: unknown, secret?: string): ProviderProblem {
  if (error instanceof InferenceRuntimeError) return { code: error.code, message: error.message };
  if (error instanceof DesktopSecretError) return { code: "secret_decryption", message: error.message };
  if (error instanceof LocalBudgetError) return budgetProblem(error);
  if (error instanceof LocalProviderError) return { code: error.code, message: error.message };
  if (error instanceof APIConnectionError) return { code: "network_error", message: "Netzwerkfehler: Der KI-Anbieter konnte nicht erreicht werden. Verbindung und Endpunkt prüfen." };
  if (error instanceof APIError && typeof error.status === "number") {
    const detail = error.error && typeof error.error === "object" && "message" in error.error && typeof error.error.message === "string" ? error.error.message : error.message;
    return { code: "provider_error", message: `Anbieterfehler HTTP ${error.status}: ${redactProviderText(detail, secret).slice(0, 500)}` };
  }
  return { code: "local_error", message: "Lokaler Fehler vor oder während der Anfrage. Bitte Einstellungen und sicheren Speicher prüfen." };
}

/** Response body for a provider problem; `reason` is only present for budget errors. */
export function problemBody(problem: ProviderProblem): Record<string, unknown> {
  return problem.reason ? { error: problem.message, code: problem.code, reason: problem.reason } : { error: problem.message, code: problem.code };
}
