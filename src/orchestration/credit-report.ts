import type { Database } from "better-sqlite3";

const PREFIX = "child.credit_balance.";

export function creditBalanceKey(address: string): string {
  return `${PREFIX}${address}`;
}

/** Persists a balance a child reported in a status_report message. */
export function writeReportedCreditBalance(
  db: Database,
  address: string,
  cents: number,
  reportedAt: string,
): void {
  if (!address || !Number.isFinite(cents) || cents < 0) return;
  db.prepare(
    "INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, datetime('now'))",
  ).run(creditBalanceKey(address), JSON.stringify({
    cents: Math.floor(cents),
    reportedAt,
  }));
}

/** Returns the latest reported child balance, or null when the child has not reported one. */
export function readReportedCreditBalance(db: Database, address: string): number | null {
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(creditBalanceKey(address)) as
    | { value: string }
    | undefined;
  if (!row?.value) return null;
  try {
    const parsed = JSON.parse(row.value) as { cents?: unknown };
    if (typeof parsed.cents === "number" && Number.isFinite(parsed.cents) && parsed.cents >= 0) {
      return Math.floor(parsed.cents);
    }
  } catch {
    return null;
  }
  return null;
}
