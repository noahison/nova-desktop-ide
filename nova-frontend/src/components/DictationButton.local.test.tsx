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

  it("falls back to window speech recognition when the local model disappears", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).endsWith("/dictation/transcribe")) return { ok: false, status: 501, json: async () => ({ error: "entfernt", code: "not_configured" }) };
      return jsonResponse({ local: { ready: true } });
    }));
    render(<Field />);
    const button = () => screen.getByRole("button", { name: /Diktat/ });
    await waitFor(() => expect(button().getAttribute("title")).toMatch(/ohne Internet/));
    await act(async () => { fireEvent.click(button()); });
    await act(async () => { fireEvent.click(button()); });
    expect(screen.getByRole("alert").textContent).toMatch(/nicht mehr verfügbar/);
    expect(button().getAttribute("title")).toMatch(/Spracherkennung dieses Fensters/);
    expect((screen.getByLabelText("Nachricht") as HTMLTextAreaElement).value).toBe("Bestehender Text");
  });

  it("explains a partial local installation in the tooltip", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ local: { ready: false, issue: "missing_model" } })));
    render(<Field />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Diktat starten" }).getAttribute("title")).toMatch(/Modelldatei fehlt/));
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
