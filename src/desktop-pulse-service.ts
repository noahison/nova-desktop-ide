import { createHash } from "node:crypto";
import { createLocalOpenRouterProvider, type LocalProvider } from "./local-provider.js";
import { filterPulseNews, generatePulse, searchPulseNews, type PulseSource, type PulseTopic } from "./desktop-pulse.js";
import type { DesktopData } from "./desktop-data.js";
import { ensureSchema } from "./infrastructure/persistence/sqlite-schema.js";

const HOUR = 3_600_000;
const PULSE_SCHEMA = `CREATE TABLE IF NOT EXISTS nova_pulse_settings (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0, last_attempt TEXT);
  INSERT OR IGNORE INTO nova_pulse_settings(id,enabled) VALUES(1,0);
  CREATE TABLE IF NOT EXISTS nova_pulse_news (key TEXT PRIMARY KEY, title TEXT NOT NULL, snippet TEXT NOT NULL, url TEXT NOT NULL, source TEXT NOT NULL, published_at TEXT NOT NULL, reason TEXT NOT NULL, classified_at TEXT NOT NULL);`;
/** The background news job is separate from task execution and is opt-in because LLM calls may cost money. */
export class PulseNewsService {
  private busy = false;
  private lastError: string | null = null;
  constructor(private readonly data: DesktopData, private readonly factory = createLocalOpenRouterProvider, private readonly search: (topics: PulseTopic[]) => Promise<PulseSource[]> = searchPulseNews, private readonly now: () => number = Date.now, private readonly opener?: () => Promise<LocalProvider>) {}
  private db() {
    return ensureSchema(this.data.pulseDatabase(), "nova-pulse", PULSE_SCHEMA);
  }
  status() {
    const s = this.db().prepare("SELECT enabled,last_attempt FROM nova_pulse_settings WHERE id=1").get() as {enabled:number;last_attempt:string|null};
    return { enabled: s.enabled === 1, lastAttempt: s.last_attempt, lastError: this.lastError, busy: this.busy, intervalMs: HOUR };
  }
  setEnabled(enabled: boolean) { this.db().prepare("UPDATE nova_pulse_settings SET enabled=? WHERE id=1").run(enabled ? 1 : 0); return this.status(); }
  list(): PulseSource[] {
    const rows = this.db().prepare("SELECT title,snippet,url,source,published_at AS publishedAt,reason FROM nova_pulse_news ORDER BY published_at DESC LIMIT 100").all() as {title:string;snippet:string;url:string;source:string;publishedAt:string;reason:string}[];
    return rows.map((r,i) => ({id:i+1,title:r.title,snippet:r.snippet,sourceName:r.source,publishedAt:r.publishedAt,reason:r.reason,articleUrl:r.url,discussionUrl:r.url}));
  }
  private save(sources: PulseSource[]) {
    const db = this.db(); const insert = db.prepare("INSERT INTO nova_pulse_news(key,title,snippet,url,source,published_at,reason,classified_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET title=excluded.title,snippet=excluded.snippet,source=excluded.source,published_at=excluded.published_at,reason=excluded.reason,classified_at=excluded.classified_at");
    db.transaction(() => { for (const s of sources) {
      if (!s.articleUrl || !s.reason) continue;
      const key = createHash("sha256").update(s.articleUrl).digest("hex");
      insert.run(key,s.title,s.snippet || "",s.articleUrl,s.sourceName || "Quelle",s.publishedAt,s.reason,new Date(this.now()).toISOString());
    } })();
  }
  private async provider() { return this.opener ? this.opener() : this.factory(await this.data.providerConfig()); }
  async generate(input: Record<string,unknown>) {
    if (this.busy) throw new Error("Eine Pulse-Prüfung läuft bereits.");
    this.busy = true;
    try { const result = await generatePulse(input, await this.provider(), this.search); this.save(result.sources); this.lastError = null; return result; }
    finally { this.busy = false; }
  }
  async runIfDue(shouldContinue: () => boolean = () => true): Promise<void> {
    const state = this.status();
    if (!state.enabled || this.busy || !shouldContinue() || (state.lastAttempt && this.now() - Date.parse(state.lastAttempt) < HOUR)) return;
    this.busy = true;
    // Persist the attempt before calling an external provider; crashes cannot trigger a rapid retry loop.
    this.db().prepare("UPDATE nova_pulse_settings SET last_attempt=? WHERE id=1").run(new Date(this.now()).toISOString());
    try {
      const candidates = await this.search(["models","agents","automation"]);
      if (!this.status().enabled || !shouldContinue() || !candidates.length) return;
      const relevant = await filterPulseNews(candidates, await this.provider(), () => this.status().enabled && shouldContinue());
      this.save(relevant); this.lastError = null;
    } catch { this.lastError = "News-Prüfung fehlgeschlagen; keine ungeprüften Meldungen gespeichert. Verbindung und Budget prüfen."; }
    finally { this.busy = false; }
  }
}
