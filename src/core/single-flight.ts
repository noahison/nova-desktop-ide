export class BusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BusyError";
  }
}

/**
 * Serialises expensive operations (provider calls, uploads, commands) so the
 * desktop backend never runs two of them concurrently. The flag is set
 * synchronously, before the first await, so concurrent requests cannot race.
 */
export class SingleFlight {
  private active = false;

  get busy(): boolean {
    return this.active;
  }

  /** Throws `BusyError` with `busyMessage` when another operation is running. */
  async run<T>(busyMessage: string, task: () => Promise<T> | T): Promise<T> {
    if (this.active) throw new BusyError(busyMessage);
    this.active = true;
    try {
      return await task();
    } finally {
      this.active = false;
    }
  }

  /** Throws `BusyError` without acquiring the lock (for operations that must not overlap a running one). */
  assertIdle(busyMessage: string): void {
    if (this.active) throw new BusyError(busyMessage);
  }
}
