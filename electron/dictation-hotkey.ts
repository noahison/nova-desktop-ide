export const DICTATION_ACCELERATOR = "CommandOrControl+Space";
export const MAX_DICTATION_CHARS = 8_000;

export type DictationCopy = {
  listening: string;
  active: string;
  transcribing: string;
  done: string;
  copied: string;
  error: string;
  tray: string;
};

export type DictationReport =
  | { phase: "listening" | "active" | "transcribing" }
  | { phase: "done"; text: string; paste?: false }
  | { phase: "error"; message: string };

export function dictationCopy(locale: "de" | "en"): DictationCopy {
  if (locale === "en") {
    return {
      listening: "Nova is listening…",
      active: "Nova is dictating…",
      transcribing: "Nova is writing…",
      done: "Inserted",
      copied: "Text is on the clipboard",
      error: "Dictation cancelled",
      tray: "Nova is dictating",
    };
  }
  return {
    listening: "Nova hört zu …",
    active: "Nova diktiert …",
    transcribing: "Nova schreibt …",
    done: "Eingefügt",
    copied: "Text liegt in der Zwischenablage",
    error: "Diktat abgebrochen",
    tray: "Nova diktiert",
  };
}

function plainLine(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_DICTATION_CHARS);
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
    const text = plainLine(raw);
    return (value as { paste?: unknown }).paste === false ? { phase: "done", text, paste: false } : { phase: "done", text };
  }
  return null;
}

export type DictationHost = {
  copy: () => DictationCopy;
  /** Starts watching Ctrl+Space. The returned function stops the watch. */
  watchKeys: (onHeld: (held: boolean) => void) => () => void;
  send: (action: "start" | "stop") => void;
  setOverlay: (message: string, visible: boolean) => void;
  hideLater: (ms: number) => void;
  setTray: (tip: string) => void;
  setBackgroundWork: (active: boolean) => void;
  writeClipboard: (text: string) => void;
  pasteKeys: () => Promise<void>;
};

type Phase = "idle" | "listening" | "transcribing" | "inserting";

export class DictationHotkey {
  private phase: Phase = "idle";
  private held = false;
  private stopWatch: (() => void) | null = null;

  constructor(private readonly host: DictationHost) {}

  register(): boolean {
    try {
      this.stopWatch = this.host.watchKeys((held) => this.noteHeld(held));
      return true;
    } catch {
      return false;
    }
  }

  unregister(): void {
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

  private begin(): void {
    if (this.phase !== "idle") return;
    const copy = this.host.copy();
    this.phase = "listening";
    this.host.setBackgroundWork(true);
    this.host.setOverlay(copy.listening, true);
    this.host.setTray(copy.tray);
    this.host.send("start");
  }

  private release(): void {
    if (this.phase !== "listening") return;
    this.phase = "transcribing";
    this.host.setOverlay(this.host.copy().transcribing, true);
    this.host.send("stop");
  }

  async report(value: unknown): Promise<void> {
    const report = parseDictationReport(value);
    if (!report) {
      if (this.phase === "transcribing" || this.phase === "inserting") this.fail(this.host.copy().error);
      return;
    }
    if (this.phase === "idle") return;
    const copy = this.host.copy();
    if (report.phase === "listening" || report.phase === "active") {
      if (this.phase !== "listening") return;
      this.host.setOverlay(report.phase === "active" ? copy.active : copy.listening, true);
      return;
    }
    if (report.phase === "transcribing") {
      if (this.phase === "inserting") return;
      this.phase = "transcribing";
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
      this.fail(copy.error);
      return;
    }
    this.phase = "inserting";
    try {
      this.host.writeClipboard(text);
    } catch {
      this.settle(copy.error);
      return;
    }
    if (report.paste === false) {
      this.settle(copy.copied);
      return;
    }
    try {
      await this.host.pasteKeys();
      this.settle(copy.done);
    } catch {
      this.settle(copy.copied);
    }
  }

  private fail(message: string): void {
    if (this.phase === "idle") return;
    this.settle(message || this.host.copy().error);
  }

  private settle(message: string): void {
    this.phase = "idle";
    this.host.setBackgroundWork(false);
    this.host.setTray("Automaton");
    this.host.setOverlay(message, true);
    this.host.hideLater(1400);
  }
}
