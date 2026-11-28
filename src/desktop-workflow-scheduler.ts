import type { DesktopData } from "./desktop-data.js";
import type { DesktopWorkflowRunner } from "./desktop-workflows.js";
import { ensureSchema } from "./infrastructure/persistence/sqlite-schema.js";

const SCHEDULE_SCHEMA = `CREATE TABLE IF NOT EXISTS nova_workflow_schedules (workflow_id TEXT PRIMARY KEY REFERENCES nova_workflows(id), enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)), interval TEXT NOT NULL CHECK(interval IN ('hourly','daily')), daily_time TEXT NOT NULL, input TEXT NOT NULL DEFAULT '', last_run_at TEXT, next_run_at TEXT);
  CREATE TABLE IF NOT EXISTS nova_workflow_schedule_settings (id INTEGER PRIMARY KEY CHECK(id=1), daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 1 AND 100));
  INSERT OR IGNORE INTO nova_workflow_schedule_settings(id,daily_limit) VALUES(1,10);
  CREATE TABLE IF NOT EXISTS nova_workflow_schedule_attempts (id INTEGER PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES nova_workflows(id), local_day TEXT NOT NULL, claimed_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS nova_workflow_schedule_attempt_day ON nova_workflow_schedule_attempts(local_day);`;

type Interval = "hourly" | "daily";
type Row = { workflow_id: string; enabled: number; interval: Interval; daily_time: string; input: string; last_run_at: string | null; next_run_at: string | null };

/** A daily time is interpreted in the computer's local time zone. Missed runs are not replayed. */
export function nextWorkflowRun(interval: Interval, dailyTime: string, after: Date): Date {
  if (!Number.isFinite(after.getTime())) throw new Error("Ungültige Zeit.");
  if (interval === "hourly") return new Date(after.getTime() + 3_600_000);
  if (interval !== "daily" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(dailyTime)) throw new Error("Ungültiger Zeitplan.");
  const [hour, minute] = dailyTime.split(":").map(Number);
  const next = new Date(after); next.setHours(hour!, minute!, 0, 0);
  if (next.getTime() <= after.getTime()) { next.setDate(next.getDate() + 1); next.setHours(hour!, minute!, 0, 0); }
  return next;
}
function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
}

/** Explicitly enabled schedules only; reserves each attempt atomically before executing it. */
export class DesktopWorkflowScheduler {
  constructor(private readonly data: DesktopData, private readonly runner: DesktopWorkflowRunner, private readonly now: () => number = Date.now) {}
  private db() {
    return ensureSchema(this.data.studioDatabase(), "nova-workflow-schedules", SCHEDULE_SCHEMA);
  }
  status() {
    const db = this.db();
    const limit = (db.prepare("SELECT daily_limit AS n FROM nova_workflow_schedule_settings WHERE id=1").get() as {n:number}).n;
    const count = (db.prepare("SELECT COUNT(*) AS n FROM nova_workflow_schedule_attempts WHERE local_day=?").get(localDay(new Date(this.now()))) as {n:number}).n;
    const rows = db.prepare("SELECT * FROM nova_workflow_schedules").all() as Row[];
    return { dailyLimit: limit, todayCount: count, schedules: rows.map(r => ({workflowId:r.workflow_id,scheduleEnabled:r.enabled===1,scheduleInterval:r.interval,dailyTime:r.daily_time,input:r.input,lastRunAt:r.last_run_at,nextRunAt:r.next_run_at})) };
  }
  setLimit(limit: unknown) {
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Tageslimit muss zwischen 1 und 100 liegen.");
    this.db().prepare("UPDATE nova_workflow_schedule_settings SET daily_limit=? WHERE id=1").run(limit);
    return this.status();
  }
  setSchedule(input: Record<string,unknown>) {
    if (Object.keys(input).some(k=>!["id","enabled","interval","dailyTime","input"].includes(k)) || typeof input.id !== "string" || !/^[0-9a-f-]{36}$/.test(input.id) || typeof input.enabled !== "boolean" || !["hourly","daily"].includes(input.interval as string) || typeof input.dailyTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.dailyTime) || typeof input.input !== "string" || input.input.length > 4000) throw new Error("Ungültiger Zeitplan.");
    const db=this.db();
    if (!db.prepare("SELECT id FROM nova_workflows WHERE id=?").get(input.id)) throw new Error("Workflow nicht gefunden.");
    const next = input.enabled ? nextWorkflowRun(input.interval as Interval,input.dailyTime,new Date(this.now())).toISOString() : null;
    db.prepare("INSERT INTO nova_workflow_schedules(workflow_id,enabled,interval,daily_time,input,next_run_at) VALUES(?,?,?,?,?,?) ON CONFLICT(workflow_id) DO UPDATE SET enabled=excluded.enabled,interval=excluded.interval,daily_time=excluded.daily_time,input=excluded.input,next_run_at=excluded.next_run_at").run(input.id,input.enabled?1:0,input.interval,input.dailyTime,input.input,next);
    return this.status();
  }
  /** Called by the existing background tick. A crash consumes the attempt rather than retrying it. */
  runIfDue(active: () => boolean): void {
    if (!active() || this.runner.isRunning()) return;
    const db=this.db(), now=new Date(this.now()), iso=now.toISOString(), day=localDay(now);
    const claim=db.transaction(() => {
      if (!active()) return undefined;
      const limit=(db.prepare("SELECT daily_limit AS n FROM nova_workflow_schedule_settings WHERE id=1").get() as {n:number}).n;
      const count=(db.prepare("SELECT COUNT(*) AS n FROM nova_workflow_schedule_attempts WHERE local_day=?").get(day) as {n:number}).n;
      if (count>=limit) return undefined;
      const row=db.prepare("SELECT * FROM nova_workflow_schedules WHERE enabled=1 AND next_run_at IS NOT NULL AND next_run_at<=? ORDER BY next_run_at,workflow_id LIMIT 1").get(iso) as Row | undefined;
      if (!row) return undefined;
      const next=nextWorkflowRun(row.interval,row.daily_time,now).toISOString();
      db.prepare("UPDATE nova_workflow_schedules SET last_run_at=?,next_run_at=? WHERE workflow_id=?").run(iso,next,row.workflow_id);
      db.prepare("INSERT INTO nova_workflow_schedule_attempts(workflow_id,local_day,claimed_at) VALUES(?,?,?)").run(row.workflow_id,day,iso);
      return row;
    });
    const row=claim.immediate();
    if (!row || !active()) return;
    try {
      this.runner.start(row.workflow_id,row.input,() => { try { return active() && !!db.prepare("SELECT enabled FROM nova_workflow_schedules WHERE workflow_id=? AND enabled=1").get(row.workflow_id); } catch { return false; } });
      this.data.log(`Geplanter Workflow ${row.workflow_id} gestartet.`);
    } catch { this.data.log(`Geplanter Workflow ${row.workflow_id} konnte nicht starten; Versuch zählt zum Tageslimit.`); }
  }
}
