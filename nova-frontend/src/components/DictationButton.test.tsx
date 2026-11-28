import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRef, useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import DictationButton from "./DictationButton";
import type { SpeechLike, SpeechResultEvent } from "@/lib/speech-dictation";

class FakeRecognition implements SpeechLike {
  static latest: FakeRecognition | null = null;
  lang = "";
  continuous = false;
  interimResults = false;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;
  onspeechstart: (() => void) | null = null;
  onspeechend: (() => void) | null = null;
  onresult: ((event: SpeechResultEvent) => void) | null = null;
  aborted = false;
  constructor() { FakeRecognition.latest = this; }
  start(): void { this.onstart?.(); }
  stop(): void { this.onend?.(); }
  abort(): void { this.aborted = true; }
}

function Field() {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState("Bestehender Text");
  return (
    <>
      <textarea aria-label="Nachricht" ref={ref} value={value} onChange={(event) => setValue(event.target.value)} />
      <DictationButton fieldRef={ref} getValue={() => value} setValue={setValue} maxLength={4000} />
    </>
  );
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ local: { ready: false } }) })));
});
afterEach(() => {
  cleanup();
  FakeRecognition.latest = null;
  delete (window as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
  vi.unstubAllGlobals();
});

describe("Dictation button", () => {
  it("moves from inactive to listening and active, then writes the transcript", () => {
    (window as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition = FakeRecognition;
    render(<Field />);
    const field = screen.getByLabelText("Nachricht") as HTMLTextAreaElement;
    field.setSelectionRange(field.value.length, field.value.length);
    const button = screen.getByRole("button", { name: "Diktat starten" });
    expect(button.getAttribute("data-state")).toBe("inactive");
    expect(screen.getByTestId("dictation-state").textContent).toBe("Inaktiv");
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "Diktat beenden" }).getAttribute("data-state")).toBe("listening");
    expect(screen.getByTestId("dictation-state").textContent).toBe("Hört zu");
    act(() => { FakeRecognition.latest?.onspeechstart?.(); });
    expect(screen.getByTestId("dictation-state").textContent).toBe("Aktiv");
    act(() => { FakeRecognition.latest?.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "Prüfe neue Dateien" } }] }); });
    expect((screen.getByLabelText("Nachricht") as HTMLTextAreaElement).value).toBe("Bestehender Text Prüfe neue Dateien");
    fireEvent.click(screen.getByRole("button", { name: "Diktat beenden" }));
    expect(screen.getByTestId("dictation-state").textContent).toBe("Inaktiv");
  });

  it("stays inactive and explains when the window has no speech recognition", () => {
    render(<Field />);
    fireEvent.click(screen.getByRole("button", { name: "Diktat starten" }));
    expect(screen.getByRole("alert").textContent).toMatch(/nicht verfügbar/);
    expect(screen.getByTestId("dictation-state").textContent).toBe("Inaktiv");
  });

  it("returns to inactive with a message when recognition fails, and survives rapid clicks", () => {
    (window as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition = FakeRecognition;
    render(<Field />);
    const button = () => screen.getByTestId("dictation-button");
    fireEvent.click(button());
    fireEvent.click(button());
    fireEvent.click(button());
    fireEvent.click(button());
    expect(button().getAttribute("data-state")).toBe("inactive");
    fireEvent.click(button());
    act(() => { FakeRecognition.latest?.onerror?.({ error: "network" }); });
    expect(button().getAttribute("data-state")).toBe("inactive");
    expect(screen.getByRole("alert").textContent).toMatch(/abgebrochen/);
    fireEvent.click(button());
    act(() => { FakeRecognition.latest?.onerror?.({ error: "audio-capture" }); });
    expect(screen.getByRole("alert").textContent).toMatch(/Kein Mikrofon/);
    expect(button().getAttribute("data-state")).toBe("inactive");
  });

  it("stops dictation when the field blurs or the view closes", () => {
    (window as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition = FakeRecognition;
    const view = render(<Field />);
    const field = screen.getByLabelText("Nachricht");
    fireEvent.click(screen.getByRole("button", { name: "Diktat starten" }));
    fireEvent.blur(field, { relatedTarget: screen.getByRole("button", { name: "Diktat beenden" }) });
    expect(screen.getByTestId("dictation-state").textContent).toBe("Hört zu");
    fireEvent.blur(field);
    expect(screen.getByTestId("dictation-state").textContent).toBe("Inaktiv");
    fireEvent.click(screen.getByRole("button", { name: "Diktat starten" }));
    const running = FakeRecognition.latest;
    view.unmount();
    expect(running?.aborted).toBe(true);
  });
});
