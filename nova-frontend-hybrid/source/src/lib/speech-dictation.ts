export type DictationPhase = "inactive" | "listening" | "active";

export type SpeechResult = { isFinal: boolean; 0?: { transcript?: string } };

export type SpeechResultEvent = {
  resultIndex: number;
  results: ArrayLike<SpeechResult>;
};

export type SpeechLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onresult: ((event: SpeechResultEvent) => void) | null;
};

export type DictationField = {
  value: string;
  selectionStart: number | null;
  selectionEnd: number | null;
  setSelectionRange?: (start: number, end: number) => void;
};

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechLike;
  webkitSpeechRecognition?: new () => SpeechLike;
};

export const DICTATION_IDLE_MS = 10_000;
/**
 * Above the backend whisper-cli limit (15 s) but below Electron main's transcribe watchdog (18 s),
 * so the renderer always reports a precise error before main gives up with a generic timeout.
 */
export const LOCAL_TRANSCRIBE_WAIT_MS = 16_500;

/**
 * Resolves with `work`, or rejects with `onTimeout()` after `ms`.
 * A result that arrives later cannot surface as an unhandled rejection.
 */
export function deadline<T>(work: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
  });
  work.catch(() => undefined);
  return Promise.race([work, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

const ERROR_TEXT: Record<string, string> = {
  "not-allowed": "Mikrofonzugriff wurde verweigert. Das Diktat ist beendet.",
  "service-not-allowed": "Spracherkennung ist in dieser Sitzung nicht erlaubt. Das Diktat ist beendet.",
  "audio-capture": "Kein Mikrofon erkannt. Das Diktat ist beendet.",
  network: "Die Verbindung zur Spracherkennung ist abgebrochen. Chromium erreicht seinen Sprachdienst nicht, zum Beispiel hinter einer Firewall oder einem VPN. Das Diktat ist beendet.",
  "language-not-supported": "Die Sprache Deutsch wird hier nicht unterstützt. Das Diktat ist beendet.",
  "no-speech": "Es wurde keine Sprache erkannt. Das Diktat ist beendet.",
  timeout: "Es wurde zu lange nichts erkannt. Das Diktat ist beendet.",
  unsupported: "Spracherkennung ist in diesem Fenster nicht verfügbar.",
  ended: "Das Diktat wurde beendet.",
  "start-failed": "Diktat konnte nicht gestartet werden.",
  "rapid-end": "Spracherkennung beendet sich sofort. Bitte Mikrofon und Berechtigung prüfen.",
  "resume-failed": "Diktat konnte nicht fortgesetzt werden.",
  "local-failed": "Die lokale Transkription ist fehlgeschlagen.",
};

function messageFor(code: string): string {
  return ERROR_TEXT[code] ?? "Das Diktat wurde beendet.";
}

export function createWebSpeechSession(): SpeechLike | null {
  const host = window as SpeechWindow;
  const Ctor = host.SpeechRecognition ?? host.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

export function joinPieces(left: string, right: string): string {
  const extra = right.trim();
  if (!extra) return left;
  if (!left) return extra;
  if (/\s$/.test(left)) return `${left}${extra}`;
  return `${left} ${extra}`;
}

export function composeDictation(prefix: string, committed: string, interim: string, suffix: string, maxLength: number): { value: string; caret: number } {
  const spoken = interim.trim() ? joinPieces(committed, interim) : committed.trim();
  const head = spoken ? joinPieces(prefix, spoken) : prefix;
  const tail = spoken && suffix && !/\s$/.test(head) && !/^\s/.test(suffix) ? ` ${suffix}` : suffix;
  const limitedHead = head.slice(0, maxLength);
  const room = Math.max(0, maxLength - limitedHead.length);
  const value = limitedHead + tail.slice(0, room);
  return { value, caret: Math.min(head.length, value.length) };
}

type DictationOptions = {
  create: () => SpeechLike | null;
  field: () => DictationField | null;
  getValue: () => string;
  setValue: (value: string, caret: number) => void;
  maxLength: () => number;
  onChange: (state: { phase: DictationPhase; error: string }) => void;
  message?: (code: string) => string;
  locale?: () => string;
};

export class DictationSession {
  phase: DictationPhase = "inactive";
  error = "";
  private wanted = false;
  private recognition: SpeechLike | null = null;
  private prefix = "";
  private suffix = "";
  private committed = "";
  private startedAt = 0;
  private rapidEnds = 0;
  private generation = 0;
  private ending = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly options: DictationOptions;

  constructor(options: DictationOptions) {
    this.options = options;
  }

  private say(code: string): string {
    try { return this.options.message?.(code) ?? messageFor(code); }
    catch { return messageFor(code); }
  }

  toggle(): void {
    try {
      if (this.wanted) this.finish("");
      else this.start();
    } catch {
      this.finish(this.say("ended"));
    }
  }

  release(): void {
    if (!this.wanted) return;
    this.finish("");
  }

  start(): void {
    if (this.wanted || this.ending) return;
    let recognition: SpeechLike | null = null;
    try { recognition = this.options.create(); }
    catch {
      this.publish("inactive", this.say("start-failed"));
      return;
    }
    if (!recognition) {
      this.publish("inactive", this.say("unsupported"));
      return;
    }
    const current = this.options.field();
    const value = current?.value ?? this.options.getValue();
    const start = current?.selectionStart ?? value.length;
    const end = current?.selectionEnd ?? start;
    this.prefix = value.slice(0, Math.max(0, start));
    this.suffix = value.slice(Math.max(start, end));
    this.committed = "";
    this.recognition = recognition;
    this.wanted = true;
    const generation = this.generation;
    const alive = () => this.wanted && !this.ending && generation === this.generation && this.recognition === recognition;
    try {
      try { recognition.lang = this.options.locale?.() || "de-DE"; } catch { recognition.lang = "de-DE"; }
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.onstart = () => {
        this.startedAt = Date.now();
        if (alive()) this.publish("listening", "");
      };
      recognition.onspeechstart = () => {
        if (!alive()) return;
        this.armIdle();
        this.publish("active", "");
      };
      recognition.onspeechend = () => { if (alive() && this.phase === "active") this.publish("listening", ""); };
      recognition.onresult = (event) => {
        try { this.consume(event); } catch { this.finish(this.say("ended")); }
      };
      recognition.onerror = (event) => {
        try {
          if (!alive()) return;
          const code = event.error || "unknown";
          if (code === "aborted") return;
          this.finish(this.say(code));
        } catch { this.finish(this.say("ended")); }
      };
      recognition.onend = () => {
        if (!alive()) return;
        const elapsed = Date.now() - this.startedAt;
        this.rapidEnds = elapsed < 400 ? this.rapidEnds + 1 : 0;
        if (this.rapidEnds >= 3) {
          this.finish(this.say("rapid-end"));
          return;
        }
        queueMicrotask(() => {
          if (!alive()) return;
          try { recognition.start(); this.armIdle(); }
          catch { this.finish(this.say("resume-failed")); }
        });
      };
      this.publish("listening", "");
      this.armIdle();
      recognition.start();
    } catch {
      this.finish(this.say("start-failed"));
    }
  }

  finish(error: string): void {
    if (this.ending) return;
    this.ending = true;
    this.wanted = false;
    this.generation += 1;
    this.clearIdle();
    const recognition = this.recognition;
    this.recognition = null;
    if (recognition) {
      recognition.onstart = null;
      recognition.onend = null;
      recognition.onerror = null;
      recognition.onspeechstart = null;
      recognition.onspeechend = null;
      recognition.onresult = null;
      try { recognition.abort(); } catch { /* already stopped */ }
    }
    this.ending = false;
    this.publish("inactive", error);
  }

  private armIdle(): void {
    this.clearIdle();
    const generation = this.generation;
    this.idleTimer = setTimeout(() => {
      if (generation !== this.generation || !this.wanted) return;
      this.finish(this.say("timeout"));
    }, DICTATION_IDLE_MS);
  }

  private clearIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private consume(event: SpeechResultEvent): void {
    if (!this.wanted) return;
    let finalChunk = "";
    let interim = "";
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const transcript = result?.[0]?.transcript ?? "";
      if (!transcript) continue;
      if (result?.isFinal) finalChunk += transcript;
      else interim += transcript;
    }
    if (!finalChunk && !interim) return;
    if (finalChunk) this.committed = joinPieces(this.committed, finalChunk);
    const next = composeDictation(this.prefix, this.committed, interim, this.suffix, this.options.maxLength());
    this.options.setValue(next.value, next.caret);
    this.rapidEnds = 0;
    this.armIdle();
    this.publish("active", "");
  }

  private publish(phase: DictationPhase, error: string): void {
    this.phase = phase;
    this.error = error;
    try { this.options.onChange({ phase, error }); }
    catch { /* the session itself stays inactive or listening */ }
  }
}
