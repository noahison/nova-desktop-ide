export const DICTATION_ACCELERATOR = "CommandOrControl+Space";
export const MAX_DICTATION_CHARS = 8_000;

/** Push-to-talk taps shorter than this never reach Whisper. */
export const MIN_HOLD_MS = 350;
/** Hard cap on LISTENING; auto-stops with a user-visible note. */
export const MAX_LISTEN_MS = 75_000;
/** If the renderer never reports after stop/cancel, force ERROR_AUTO_CLOSE. */
export const TRANSCRIBE_WATCHDOG_MS = 18_000;
/** Max time INSERTING may wait for pasteKeys. */
export const INSERT_TIMEOUT_MS = 3_000;
/** How long error / too-short / blank overlays stay visible. */
export const ERROR_AUTO_CLOSE_MS = 1_600;
export const SHORT_AUTO_CLOSE_MS = 1_000;

export type DictationCopy = {
  listening: string;
  active: string;
  transcribing: string;
  done: string;
  copied: string;
  error: string;
  tooShort: string;
  blank: string;
  listenTimeout: string;
  transcribeTimeout: string;
  tray: string;
};

export type DictationReport =
  | { phase: "listening" | "active" | "transcribing" }
  | { phase: "done"; text: string; paste?: false }
  | { phase: "error"; message: string };

export type DictationAction = "start" | "stop" | "cancel";

export function dictationCopy(locale: "de" | "en"): DictationCopy {
  if (locale === "en") {
    return {
      listening: "Nova is listening…",
      active: "Nova is dictating…",
      transcribing: "Nova is writing…",
      done: "Inserted",
      copied: "Copied to clipboard — paste manually if needed",
      error: "Dictation cancelled",
      tooShort: "Too short — please hold the keys",
      blank: "Nothing recognized",
      listenTimeout: "Recording stopped (time limit)",
      transcribeTimeout: "Transcription timed out",
      tray: "Nova is dictating",
    };
  }
  return {
    listening: "Nova hört zu …",
    active: "Nova diktiert …",
    transcribing: "Nova schreibt …",
    done: "Eingefügt",
    copied: "In Zwischenablage kopiert",
    error: "Diktat abgebrochen",
    tooShort: "Zu kurz – bitte gedrückt halten",
    blank: "Nichts erkannt",
    listenTimeout: "Aufnahme gestoppt (Zeitlimit)",
    transcribeTimeout: "Zeitüberschreitung – Transkription fehlgeschlagen",
    tray: "Nova diktiert",
  };
}

function plainLine(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_DICTATION_CHARS);
}

/** Treat Whisper blank markers as empty transcripts. */
export function normalizeTranscript(raw: string): string {
  const text = plainLine(raw);
  if (!text) return "";
  if (/^\[?\s*BLANK_AUDIO\s*\]?$/i.test(text)) return "";
  if (/^\[?\s*Silence\s*\]?$/i.test(text)) return "";
  return text;
}

/** Accepts only a status or a single plain-text line. Control characters never survive. */
export function parseDictationReport(value: unknown): DictationReport | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const phase = (value as { phase?: unknown }).phase;
  if (phase === "listening" || phase === "active" || phase === "transcribing") return { phase };
  if (phase === "error") {
    const message = (value as { message?: unknown }).message;
    const text = typeof message === "string" ? plainLine(message).slice(0, 180) : "";
    return { phase: "error", message: text };
  }
  if (phase === "done") {
    const raw = (value as { text?: unknown }).text;
    if (typeof raw !== "string") return null;
    const text = normalizeTranscript(raw);
    return (value as { paste?: unknown }).paste === false ? { phase: "done", text, paste: false } : { phase: "done", text };
  }
  return null;
}

export type DictationHost = {
  copy: () => DictationCopy;
  /** Starts watching Ctrl+Space. The returned function stops the watch. */
  watchKeys: (onHeld: (held: boolean) => void) => () => void;
  send: (action: DictationAction) => void;
  setOverlay: (message: string, visible: boolean) => void;
  hideLater: (ms: number) => void;
  setTray: (tip: string) => void;
  setBackgroundWork: (active: boolean) => void;
  /** Writes text; returns previous clipboard contents when available. */
  writeClipboard: (text: string) => string | void | Promise<string | void>;
  /** Restores a previously captured clipboard value. */
  restoreClipboard?: (previous: string) => void | Promise<void>;
  pasteKeys: () => Promise<void>;
  /** Optional: register Esc only while a session is active. */
  setCancelShortcut?: (active: boolean) => void;
  /** Optional diagnostics sink (never receives transcript text). */
  log?: (line: string) => void;
  now?: () => number;
};

export type DictationPhase = "idle" | "listening" | "transcribing" | "inserting" | "error";

/**
 * Deterministic push-to-talk controller:
 * IDLE → LISTENING → TRANSCRIBING → INSERTING → IDLE / ERROR_AUTO_CLOSE
 *
 * Guarantees: every non-idle path ends in settle()/fail() with overlay auto-close
 * and backgroundWork cleared. Missing renderer reports trip the watchdog.
 */
export class DictationHotkey {
  private phase: DictationPhase = "idle";
  private held = false;
  private stopWatch: (() => void) | null = null;
  private listenStartedAt = 0;
  private listenTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private lastTrail = "";

  constructor(private readonly host: DictationHost) {}

  getPhase(): DictationPhase {
    return this.phase;
  }

  register(): boolean {
    try {
      this.stopWatch = this.host.watchKeys((held) => this.noteHeld(held));
      return true;
    } catch {
      return false;
    }
  }

  unregister(): void {
    this.clearTimers();
    this.generation += 1;
    this.phase = "idle";
    this.held = false;
    try { this.stopWatch?.(); } catch { /* the watcher may already be gone */ }
    this.stopWatch = null;
    try { this.host.setBackgroundWork(false); } catch { /* the window may already be closing */ }
    try { this.host.setOverlay("", false); } catch { /* overlay is optional */ }
  }

  /** Push-to-talk: holding Ctrl and Space records; releasing either key stops. */
  noteHeld(held: boolean): void {
    if (held === this.held) return;
    this.held = held;
    if (held) this.begin();
    else this.release();
  }

  /** Esc / overlay click / explicit cancel while busy. */
  cancel(reason?: string): void {
    if (this.phase === "idle") return;
    const copy = this.host.copy();
    this.host.send("cancel");
    this.fail(reason || copy.error, ERROR_AUTO_CLOSE_MS);
  }

  private log(line: string): void {
    try { this.host.log?.(line); } catch { /* diagnostics are best-effort */ }
  }

  private now(): number {
    return this.host.now?.() ?? Date.now();
  }

  private clearTimers(): void {
    if (this.listenTimer) {
      clearTimeout(this.listenTimer);
      this.listenTimer = null;
    }
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private begin(): void {
    // Ignore re-triggers while busy (TRANSCRIBING / INSERTING / ERROR).
    if (this.phase !== "idle") return;
    const copy = this.host.copy();
    this.clearTimers();
    this.generation += 1;
    this.phase = "listening";
    this.listenStartedAt = this.now();
    this.lastTrail = "";
    this.log("begin: start sent to renderer");
    this.host.setBackgroundWork(true);
    try { this.host.setCancelShortcut?.(true); } catch { /* optional */ }
    this.host.setOverlay(copy.listening, true);
    this.host.setTray(copy.tray);
    this.host.send("start");
    this.listenTimer = setTimeout(() => {
      if (this.phase !== "listening") return;
      this.held = false;
      this.host.setOverlay(copy.listenTimeout, true);
      this.enterTranscribing();
    }, MAX_LISTEN_MS);
  }

  private release(): void {
    if (this.phase !== "listening") return;
    const heldFor = this.now() - this.listenStartedAt;
    if (this.listenTimer) {
      clearTimeout(this.listenTimer);
      this.listenTimer = null;
    }
    this.log(`release: held ${heldFor} ms`);
    if (heldFor < MIN_HOLD_MS) {
      this.host.send("cancel");
      this.fail(this.host.copy().tooShort, SHORT_AUTO_CLOSE_MS);
      return;
    }
    this.enterTranscribing();
  }

  private enterTranscribing(): void {
    if (this.phase !== "listening") return;
    this.phase = "transcribing";
    this.host.setOverlay(this.host.copy().transcribing, true);
    this.host.send("stop");
    const gen = this.generation;
    this.watchdogTimer = setTimeout(() => {
      if (gen !== this.generation) return;
      if (this.phase !== "transcribing") return;
      this.log(`watchdog: renderer sent no result within ${TRANSCRIBE_WATCHDOG_MS} ms`);
      this.host.send("cancel");
      this.fail(this.host.copy().transcribeTimeout, ERROR_AUTO_CLOSE_MS);
    }, TRANSCRIBE_WATCHDOG_MS);
  }

  async report(value: unknown): Promise<void> {
    const report = parseDictationReport(value);
    const trail = report ? `report: ${report.phase}${report.phase === "error" ? ` (${report.message})` : report.phase === "done" ? ` (${report.text.length} chars)` : ""}` : "report: invalid payload";
    if (trail !== this.lastTrail) this.log(trail);
    this.lastTrail = trail;
    if (!report) {
      if (this.phase === "transcribing" || this.phase === "inserting") this.fail(this.host.copy().error);
      return;
    }
    if (this.phase === "idle" || this.phase === "error") return;
    const copy = this.host.copy();
    if (report.phase === "listening" || report.phase === "active") {
      if (this.phase !== "listening") return;
      this.host.setOverlay(report.phase === "active" ? copy.active : copy.listening, true);
      return;
    }
    if (report.phase === "transcribing") {
      if (this.phase === "inserting") return;
      if (this.phase === "listening") this.phase = "transcribing";
      this.host.setOverlay(copy.transcribing, true);
      return;
    }
    if (report.phase === "error") {
      this.fail(report.message || copy.error);
      return;
    }
    if (report.phase !== "done") return;
    if (this.phase !== "listening" && this.phase !== "transcribing") return;
    const text = report.text;
    if (!text) {
      this.fail(copy.blank, ERROR_AUTO_CLOSE_MS);
      return;
    }
    this.clearTimers();
    this.phase = "inserting";
    let previous = "";
    try {
      const prior = await this.host.writeClipboard(text);
      if (typeof prior === "string") previous = prior;
    } catch {
      this.settle(copy.error);
      return;
    }
    if (report.paste === false) {
      this.settle(copy.copied);
      return;
    }
    const gen = this.generation;
    try {
      await Promise.race([
        this.host.pasteKeys(),
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error("insert-timeout")), INSERT_TIMEOUT_MS);
        }),
      ]);
      if (gen !== this.generation) return;
      try { await this.host.restoreClipboard?.(previous); } catch { /* restore is best-effort */ }
      this.settle(copy.done);
    } catch {
      if (gen !== this.generation) return;
      // Leave transcript on clipboard when paste is blocked (admin windows, UIPI, etc.).
      this.settle(copy.copied);
    }
  }

  private fail(message: string, hideMs = ERROR_AUTO_CLOSE_MS): void {
    if (this.phase === "idle") return;
    this.settle(message || this.host.copy().error, hideMs);
  }

  private settle(message: string, hideMs = ERROR_AUTO_CLOSE_MS): void {
    this.log(`settle: ${message}`);
    this.clearTimers();
    this.generation += 1;
    this.phase = "idle";
    this.held = false;
    try { this.host.setCancelShortcut?.(false); } catch { /* optional */ }
    try { this.host.setBackgroundWork(false); } catch { /* window may be closing */ }
    try { this.host.setTray("NOVA Desktop IDE"); } catch { /* tray optional */ }
    try {
      this.host.setOverlay(message, true);
      this.host.hideLater(hideMs);
    } catch { /* overlay optional */ }
  }
}
