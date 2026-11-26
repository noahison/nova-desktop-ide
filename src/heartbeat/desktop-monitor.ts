/** Read-only desktop monitoring. This does not run tasks or bypass spending/approval locks. */
export type DesktopMonitorStatus = { active: boolean; intervalMs: number; lastCheck: string | null; lastError: string | null };
export class DesktopMonitor {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private lastCheck: string | null = null;
  private lastError: string | null = null;
  constructor(private readonly check: () => Promise<void>, readonly intervalMs = 600_000, private readonly onChange: () => void = () => {}) {
    if (!Number.isInteger(intervalMs) || intervalMs < 1000 || intervalMs > 86_400_000) throw new Error("Invalid background monitor interval");
  }
  status(): DesktopMonitorStatus { return {active: !!this.timer, intervalMs: this.intervalMs, lastCheck: this.lastCheck, lastError: this.lastError}; }
  setActive(active: boolean): DesktopMonitorStatus {
    if (active && !this.timer) { this.timer = setInterval(() => { void this.tick(); }, this.intervalMs); this.timer.unref(); }
    if (!active && this.timer) { clearInterval(this.timer); this.timer = undefined; }
    this.onChange();
    return this.status();
  }
  async tick(): Promise<void> {
    if (!this.timer || this.running) return;
    this.running = true;
    try { await this.check(); this.lastError = null; }
    catch { this.lastError = "Hintergrundprüfung fehlgeschlagen."; }
    finally { this.lastCheck = new Date().toISOString(); this.running = false; this.onChange(); }
  }
  close(): void { this.setActive(false); }
}
