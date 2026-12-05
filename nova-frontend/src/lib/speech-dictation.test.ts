import { afterEach, describe, expect, it, vi } from "vitest";
import { composeDictation, deadline, DICTATION_IDLE_MS, DictationSession, joinPieces, type SpeechLike, type SpeechResultEvent } from "./speech-dictation";

class FakeRecognition implements SpeechLike {
  lang = "";
  continuous = false;
  interimResults = false;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;
  onspeechstart: (() => void) | null = null;
  onspeechend: (() => void) | null = null;
  onresult: ((event: SpeechResultEvent) => void) | null = null;
  starts = 0;
  start(): void { this.starts += 1; this.onstart?.(); }
  stop(): void { this.onend?.(); }
  abort(): void { this.onend?.(); }
  emit(event: SpeechResultEvent): void { this.onresult?.(event); }
}

function harness(initial = "Bitte") {
  const field = { value: initial, selectionStart: initial.length, selectionEnd: initial.length, caret: initial.length, setSelectionRange(start: number, end: number) { this.caret = start; this.selectionStart = start; this.selectionEnd = end; } };
  const updates: { phase: string; error: string }[] = [];
  let recognition: FakeRecognition | null = null;
  const session = new DictationSession({
    create: () => { recognition = new FakeRecognition(); return recognition; },
    field: () => field,
    getValue: () => field.value,
    setValue: (value, caret) => { field.value = value; field.setSelectionRange(caret, caret); },
    maxLength: () => 20,
    onChange: (state) => updates.push(state),
  });
  return { field, updates, session, recognition: () => recognition };
}

describe("speech dictation", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("ends a stuck transcription so the caller can close the overlay", async () => {
    await expect(deadline(new Promise(() => undefined), 20, () => new Error("dictation_timeout"))).rejects.toThrow("dictation_timeout");
    await expect(deadline(Promise.resolve("Neue Datei"), 50, () => new Error("dictation_timeout"))).resolves.toBe("Neue Datei");
  });

  it("joins spoken words without duplicating spaces", () => {
    expect(joinPieces("Bitte", " prüfe ")).toBe("Bitte prüfe");
    expect(joinPieces("Bitte ", "prüfe")).toBe("Bitte prüfe");
    expect(composeDictation("Prüfe ", "Dateien", "heute", " lokal", 40)).toEqual({ value: "Prüfe Dateien heute lokal", caret: "Prüfe Dateien heute".length });
    expect(composeDictation("12345", "67890", "", "abc", 8).value).toBe("12345 67");
  });

  it("keeps listening, then inserts active speech at the caret", () => {
    const { field, updates, session, recognition } = harness("Bitte");
    field.selectionStart = 0;
    field.selectionEnd = 0;
    session.start();
    expect(recognition()?.lang).toBe("de-DE");
    expect(recognition()?.continuous).toBe(true);
    expect(recognition()?.interimResults).toBe(true);
    expect(updates.at(-1)).toEqual({ phase: "listening", error: "" });
    recognition()?.onspeechstart?.();
    recognition()?.emit({ resultIndex: 0, results: [{ isFinal: false, 0: { transcript: "schau" } }] });
    expect(field.value).toBe("schau Bitte");
    expect(updates.at(-1)?.phase).toBe("active");
    recognition()?.emit({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "Schau " } }] });
    expect(field.value).toBe("Schau Bitte");
    session.toggle();
    expect(updates.at(-1)).toEqual({ phase: "inactive", error: "" });
  });

  it("reports a missing recognizer and a network failure without calling fetch", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const missing = harness();
    const quiet = new DictationSession({
      create: () => null,
      field: () => null,
      getValue: () => "",
      setValue: () => undefined,
      maxLength: () => 100,
      onChange: (state) => missing.updates.push(state),
    });
    quiet.start();
    expect(missing.updates.at(-1)?.error).toMatch(/nicht verfügbar/);
    const { session, recognition, updates } = harness();
    session.start();
    recognition()?.onerror?.({ error: "network" });
    expect(updates.at(-1)?.phase).toBe("inactive");
    expect(updates.at(-1)?.error).toMatch(/Firewall oder einem VPN/);
    expect(session.phase).toBe("inactive");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("stops cleanly when the microphone is missing, speech times out, or recognition throws", () => {
    const missingMic = harness();
    missingMic.session.start();
    missingMic.recognition()?.onerror?.({ error: "audio-capture" });
    expect(missingMic.updates.at(-1)).toEqual({ phase: "inactive", error: "Kein Mikrofon erkannt. Das Diktat ist beendet." });

    const silence = harness();
    silence.session.start();
    silence.recognition()?.onerror?.({ error: "no-speech" });
    expect(silence.session.phase).toBe("inactive");
    expect(silence.session.error).toMatch(/keine Sprache erkannt/);

    vi.useFakeTimers();
    const timed = harness();
    timed.session.start();
    vi.advanceTimersByTime(DICTATION_IDLE_MS);
    expect(timed.session.phase).toBe("inactive");
    expect(timed.session.error).toMatch(/zu lange nichts erkannt/);

    const broken = new DictationSession({
      create: () => { throw new Error("engine broke"); },
      field: () => null,
      getValue: () => "",
      setValue: () => { throw new Error("field broke"); },
      maxLength: () => 100,
      onChange: () => undefined,
    });
    expect(() => broken.start()).not.toThrow();
    expect(broken.phase).toBe("inactive");
  });

  it("ignores a stale restart when the button is clicked again immediately", async () => {
    const created: FakeRecognition[] = [];
    const session = new DictationSession({
      create: () => {
        const recognition = new FakeRecognition();
        recognition.start = () => {
          recognition.starts += 1;
          recognition.onstart?.();
          recognition.onend?.();
        };
        recognition.abort = () => { throw new Error("abort failed"); };
        created.push(recognition);
        return recognition;
      },
      field: () => null,
      getValue: () => "",
      setValue: () => undefined,
      maxLength: () => 100,
      onChange: () => undefined,
    });
    expect(() => { session.toggle(); session.toggle(); session.toggle(); session.toggle(); }).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(session.phase).toBe("inactive");
    expect(created.reduce((sum, item) => sum + item.starts, 0)).toBeLessThan(4);
  });
});
