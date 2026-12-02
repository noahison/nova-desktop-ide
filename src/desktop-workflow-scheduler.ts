import type Database from "better-sqlite3";
import type { DesktopData } from "./desktop-data.js";
import type { DesktopWorkflowRunner } from "./desktop-workflows.js";
import { ensureSchema } from "./infrastructure/persistence/sqlite-schema.js";

const INTERVALS = ["15m", "30m", "hourly", "6h", "12h", "daily", "weekly", "monthly", "custom"] as const;
export type ScheduleInterval = (typeof INTERVALS)[number];
export type EveryUnit = "minutes" | "hours" | "days";

const SCHEDULE_SCHEMA = `CREATE TABLE IF NOT EXISTS nova_workflow_schedules (
    workflow_id TEXT PRIMARY KEY REFERENCES nova_workflows(id),
    enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
    interval TEXT NOT NULL CHECK(interval IN ('15m','30m','hourly','6h','12h','daily','weekly','monthly','custom')),
    daily_time TEXT NOT NULL,
    every_count INTEGER NOT NULL DEFAULT 1 CHECK(every_count BETWEEN 1 AND 525600),
    every_unit TEXT NOT NULL DEFAULT 'hours' CHECK(every_unit IN ('minutes','hours','days')),
    weekday INTEGER NOT NULL DEFAULT 1 CHECK(weekday BETWEEN 0 AND 6),
    month_day INTEGER NOT NULL DEFAULT 1 CHECK(month_day BETWEEN 1 AND 28),
    input TEXT NOT NULL DEFAULT '',
    last_run_at TEXT,
    next_run_at TEXT
  );
  CREATE TABLE IF NOT EXISTS nova_workflow_schedule_settings (id INTEGER PRIMARY KEY CHECK(id=1), daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 1 AND 100));
  INSERT OR IGNORE INTO nova_workflow_schedule_settings(id,daily_limit) VALUES(1,10);
  CREATE TABLE IF NOT EXISTS nova_workflow_schedule_attempts (id INTEGER PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES nova_workflows(id), local_day TEXT NOT NULL, claimed_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS nova_workflow_schedule_attempt_day ON nova_workflow_schedule_attempts(local_day);`;

const FIXED_MS: Partial<Record<ScheduleInterval, number>> = {
  "15m": 15 * 60_000,
  "30m": 30 * 60_000,
  hourly: 3_600_000,
  "6h": 6 * 3_600_000,
  "12h": 12 * 3_600_000,
};
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const UNIT_MAX: Record<EveryUnit, number> = { minutes: 525_600, hours: 8_760, days: 366 };

type Row = {
  workflow_id: string;
  enabled: number;
  interval: ScheduleInterval;
  daily_time: string;
  every_count: number;
  every_unit: EveryUnit;
  weekday: number;
  month_day: number;
  input: string;
  last_run_at: string | null;
  next_run_at: string | null;
};

export type ScheduleClock = { everyCount?: number; everyUnit?: string; weekday?: number; monthDay?: number };

function isInterval(value: unknown): value is ScheduleInterval {
  return typeof value === "string" && (INTERVALS as readonly string[]).includes(value);
}

function isUnit(value: unknown): value is EveryUnit {
  return value === "minutes" || value === "hours" || value === "days";
}

function clockOf(dailyTime: string): [number, number] {
  if (!TIME.test(dailyTime)) throw new Error("Ungültiger Zeitplan.");
  const [hour, minute] = dailyTime.split(":").map(Number);
  return [hour!, minute!];
}

function atClock(base: Date, hour: number, minute: number): Date {
  const next = new Date(base);
  next.setHours(hour, minute, 0, 0);
  return next;
}

/** A clock time is interpreted in the computer's local time zone. Missed runs are not replayed. */
export function nextWorkflowRun(interval: string, dailyTime: string, after: Date, clock: ScheduleClock = {}): Date {
  if (!Number.isFinite(after.getTime()) || !isInterval(interval)) throw new Error("Ungültiger Zeitplan.");
  const fixed = FIXED_MS[interval];
  if (fixed) return new Date(after.getTime() + fixed);
  if (interval === "custom") {
    const count = clock.everyCount;
    const unit = clock.everyUnit;
    if (!isUnit(unit) || typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > UNIT_MAX[unit]) throw new Error("Ungültiger Zeitplan.");
    if (unit === "days") {
      const next = new Date(after);
      next.setDate(next.getDate() + count);
      return next;
    }
    return new Date(after.getTime() + count * (unit === "minutes" ? 60_000 : 3_600_000));
  }
  const [hour, minute] = clockOf(dailyTime);
  if (interval === "daily") {
    const next = atClock(after, hour, minute);
    if (next.getTime() <= after.getTime()) { next.setDate(next.getDate() + 1); next.setHours(hour, minute, 0, 0); }
    return next;
  }
  if (interval === "weekly") {
    const weekday = clock.weekday;
    if (typeof weekday !== "number" || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new Error("Ungültiger Zeitplan.");
    const next = atClock(after, hour, minute);
    next.setDate(next.getDate() + ((weekday - next.getDay() + 7) % 7));
    next.setHours(hour, minute, 0, 0);
    if (next.getTime() <= after.getTime()) { next.setDate(next.getDate() + 7); next.setHours(hour, minute, 0, 0); }
    return next;
  }
  const monthDay = clock.monthDay;
  if (interval !== "monthly" || typeof monthDay !== "number" || !Number.isInteger(monthDay) || monthDay < 1 || monthDay > 28) throw new Error("Ungültiger Zeitplan.");
  const next = new Date(after.getFullYear(), after.getMonth(), monthDay, hour, minute, 0, 0);
  if (next.getTime() <= after.getTime()) {
    next.setMonth(next.getMonth() + 1);
    next.setDate(monthDay);
    next.setHours(hour, minute, 0, 0);
  }
  return next;
}

function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function upgradeSchedules(db: Database.Database): void {
  const current = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='nova_workflow_schedules'").get() as { sql?: string } | undefined;
  if (!current?.sql || current.sql.includes("'custom'")) return;
  db.exec(`CREATE TABLE nova_workflow_schedules_v2 (
    workflow_id TEXT PRIMARY KEY REFERENCES nova_workflows(id),
    enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
    interval TEXT NOT NULL CHECK(interval IN ('15m','30m','hourly','6h','12h','daily','weekly','monthly','custom')),
    daily_time TEXT NOT NULL,
    every_count INTEGER NOT NULL DEFAULT 1 CHECK(every_count BETWEEN 1 AND 525600),
    every_unit TEXT NOT NULL DEFAULT 'hours' CHECK(every_unit IN ('minutes','hours','days')),
    weekday INTEGER NOT NULL DEFAULT 1 CHECK(weekday BETWEEN 0 AND 6),
    month_day INTEGER NOT NULL DEFAULT 1 CHECK(month_day BETWEEN 1 AND 28),
    input TEXT NOT NULL DEFAULT '',
    last_run_at TEXT,
    next_run_at TEXT
  );
  INSERT INTO nova_workflow_schedules_v2(workflow_id,enabled,interval,daily_time,every_count,every_unit,weekday,month_day,input,last_run_at,next_run_at)
    SELECT workflow_id,enabled,interval,daily_time,1,'hours',1,1,input,last_run_at,next_run_at FROM nova_workflow_schedules;
  DROP TABLE nova_workflow_schedules;
  ALTER TABLE nova_workflow_schedules_v2 RENAME TO nova_workflow_schedules;`);
}

function present(row: Row) {
  return {
    workflowId: row.workflow_id,
    scheduleEnabled: row.enabled === 1,
    scheduleInterval: row.interval,
    dailyTime: row.daily_time,
    everyCount: row.every_count,
    everyUnit: row.every_unit,
    weekday: row.weekday,
    monthDay: row.month_day,
    input: row.input,
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
  };
}

function clockFrom(row: Pick<Row, "every_count" | "every_unit" | "weekday" | "month_day">): ScheduleClock {
  return { everyCount: row.every_count, everyUnit: row.every_unit, weekday: row.weekday, monthDay: row.month_day };
}

/** Explicitly enabled schedules only; reserves each attempt atomically before executing it. */
export class DesktopWorkflowScheduler {
  constructor(private readonly data: DesktopData, private readonly runner: DesktopWorkflowRunner, private readonly now: () => number = Date.now) {}
  private db() {
    const db = ensureSchema(this.data.studioDatabase(), "nova-workflow-schedules", SCHEDULE_SCHEMA);
    upgradeSchedules(db);
    return db;
  }
  status() {
    const db = this.db();
    const limit = (db.prepare("SELECT daily_limit AS n FROM nova_workflow_schedule_settings WHERE id=1").get() as { n: number }).n;
    const count = (db.prepare("SELECT COUNT(*) AS n FROM nova_workflow_schedule_attempts WHERE local_day=?").get(localDay(new Date(this.now()))) as { n: number }).n;
    const rows = db.prepare("SELECT * FROM nova_workflow_schedules").all() as Row[];
    return { dailyLimit: limit, todayCount: count, schedules: rows.map(present) };
  }
  setLimit(limit: unknown) {
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Tageslimit muss zwischen 1 und 100 liegen.");
    this.db().prepare("UPDATE nova_workflow_schedule_settings SET daily_limit=? WHERE id=1").run(limit);
    return this.status();
  }
  setSchedule(input: Record<string, unknown>) {
    const keys = Object.keys(input);
    if (keys.some((key) => !["id", "enabled", "interval", "dailyTime", "input", "everyCount", "everyUnit", "weekday", "monthDay"].includes(key))) throw new Error("Ungültiger Zeitplan.");
    if (typeof input.id !== "string" || !/^[0-9a-f-]{36}$/.test(input.id) || typeof input.enabled !== "boolean" || !isInterval(input.interval) || typeof input.dailyTime !== "string" || !TIME.test(input.dailyTime) || typeof input.input !== "string" || input.input.length > 4000) throw new Error("Ungültiger Zeitplan.");
    const everyCount = input.everyCount === undefined ? 1 : input.everyCount;
    const everyUnit = input.everyUnit === undefined ? "hours" : input.everyUnit;
    const weekday = input.weekday === undefined ? 1 : input.weekday;
    const monthDay = input.monthDay === undefined ? 1 : input.monthDay;
    if (typeof everyCount !== "number" || !Number.isInteger(everyCount) || !isUnit(everyUnit) || typeof weekday !== "number" || !Number.isInteger(weekday) || weekday < 0 || weekday > 6 || typeof monthDay !== "number" || !Number.isInteger(monthDay) || monthDay < 1 || monthDay > 28) throw new Error("Ungültiger Zeitplan.");
    if (input.interval === "custom" && (everyCount < 1 || everyCount > UNIT_MAX[everyUnit])) throw new Error("Ungültiger Zeitplan.");
    const db = this.db();
    if (!db.prepare("SELECT id FROM nova_workflows WHERE id=?").get(input.id)) throw new Error("Workflow nicht gefunden.");
    const clock = { everyCount, everyUnit, weekday, monthDay };
    const next = input.enabled ? nextWorkflowRun(input.interval, input.dailyTime, new Date(this.now()), clock).toISOString() : null;
    db.prepare("INSERT INTO nova_workflow_schedules(workflow_id,enabled,interval,daily_time,every_count,every_unit,weekday,month_day,input,next_run_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(workflow_id) DO UPDATE SET enabled=excluded.enabled,interval=excluded.interval,daily_time=excluded.daily_time,every_count=excluded.every_count,every_unit=excluded.every_unit,weekday=excluded.weekday,month_day=excluded.month_day,input=excluded.input,next_run_at=excluded.next_run_at").run(input.id, input.enabled ? 1 : 0, input.interval, input.dailyTime, everyCount, everyUnit, weekday, monthDay, input.input, next);
    return this.status();
  }
  /** Called by the existing background tick. A crash consumes the attempt rather than retrying it. */
  runIfDue(active: () => boolean): void {
    if (!active() || this.runner.isRunning()) return;
    const db = this.db(), now = new Date(this.now()), iso = now.toISOString(), day = localDay(now);
    const claim = db.transaction(() => {
      if (!active()) return undefined;
      const limit = (db.prepare("SELECT daily_limit AS n FROM nova_workflow_schedule_settings WHERE id=1").get() as { n: number }).n;
      const count = (db.prepare("SELECT COUNT(*) AS n FROM nova_workflow_schedule_attempts WHERE local_day=?").get(day) as { n: number }).n;
      if (count >= limit) return undefined;
      const row = db.prepare("SELECT * FROM nova_workflow_schedules WHERE enabled=1 AND next_run_at IS NOT NULL AND next_run_at<=? ORDER BY next_run_at,workflow_id LIMIT 1").get(iso) as Row | undefined;
      if (!row) return undefined;
      const next = nextWorkflowRun(row.interval, row.daily_time, now, clockFrom(row)).toISOString();
      db.prepare("UPDATE nova_workflow_schedules SET last_run_at=?,next_run_at=? WHERE workflow_id=?").run(iso, next, row.workflow_id);
      db.prepare("INSERT INTO nova_workflow_schedule_attempts(workflow_id,local_day,claimed_at) VALUES(?,?,?)").run(row.workflow_id, day, iso);
      return row;
    });
    const row = claim.immediate();
    if (!row || !active()) return;
    try {
      this.runner.start(row.workflow_id, row.input, () => { try { return active() && !!db.prepare("SELECT enabled FROM nova_workflow_schedules WHERE workflow_id=? AND enabled=1").get(row.workflow_id); } catch { return false; } });
      this.data.log(`Geplanter Workflow ${row.workflow_id} gestartet.`);
    } catch { this.data.log(`Geplanter Workflow ${row.workflow_id} konnte nicht starten; Versuch zählt zum Tageslimit.`); }
  }
}
