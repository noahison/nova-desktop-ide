import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import DictationButton from "./DictationButton";

const behavior = vi.hoisted(() => ({ fail: false }));
vi.mock("@/lib/local-capture", () => ({
  createMicrophoneCapture: (onAudio?: () => void) => ({
    start: async () => { if (behavior.fail) throw new Error("kein Mikrofon"); onAudio?.(); },
    stop: async () => ({ audioBase64: "AAAA", sampleRate: 16000 }),
  }),
}));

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

function jsonResponse(body: unknown) {
  return { ok: true, json: async () => body };
}

afterEach(() => { cleanup(); behavior.fail = false; vi.unstubAllGlobals(); });

describe("local dictation button", () => {
  it("records locally and inserts the transcript when the bundled model is ready", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).endsWith("/dictation/transcribe")) return jsonResponse({ text: "Prüfe lokal" });
      return jsonResponse({ local: { ready: true } });
    }));
    render(<Field />);
    const field = screen.getByLabelText("Nachricht") as HTMLTextAreaElement;
    field.setSelectionRange(field.value.length, field.value.length);
    await waitFor(() => expect(screen.getByRole("button", { name: "Diktat starten" }).getAttribute("title")).toMatch(/ohne Internet/));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Diktat starten" })); });
    expect(screen.getByTestId("dictation-state").textContent).toBe("Aktiv");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Diktat beenden" })); });
    expect((screen.getByLabelText("Nachricht") as HTMLTextAreaElement).value).toBe("Bestehender Text Prüfe lokal");
    expect(screen.getByTestId("dictation-state").textContent).toBe("Inaktiv");
  });

  it("returns to inactive when the microphone cannot be opened", async () => {
    behavior.fail = true;
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ local: { ready: true } })));
    render(<Field />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Diktat starten" }).getAttribute("title")).toMatch(/ohne Internet/));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Diktat starten" })); });
    expect(screen.getByRole("alert").textContent).toMatch(/Kein Mikrofon/);
    expect(screen.getByTestId("dictation-state").textContent).toBe("Inaktiv");
  });
});
