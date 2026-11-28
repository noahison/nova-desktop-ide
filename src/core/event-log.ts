export type EventLogEntry = { time: string; message: string };

/** Bounded in-memory activity log shown in the desktop UI. Never holds secrets. */
export class EventLog {
  private readonly entries: EventLogEntry[] = [];

  constructor(private readonly capacity = 200, private readonly now: () => Date = () => new Date()) {}

  add(message: string): void {
    this.entries.push({ time: this.now().toISOString(), message });
    if (this.entries.length > this.capacity) this.entries.shift();
  }

  recent(limit = 100): EventLogEntry[] {
    return this.entries.slice(-limit);
  }
}
