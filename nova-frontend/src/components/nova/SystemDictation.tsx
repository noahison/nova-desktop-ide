import { useEffect, useRef } from "react";
import { ApiError, apiGet, apiPost } from "@/lib/api";
import { errorText } from "@/lib/errors";
import i18n, { speechLocale } from "@/lib/i18n";
import { createMicrophoneCapture, type PcmCapture } from "@/lib/local-capture";
import { createWebSpeechSession, deadline, joinPieces, LOCAL_TRANSCRIBE_WAIT_MS, type SpeechLike } from "@/lib/speech-dictation";

type DictationAction = "start" | "stop";

type DesktopBridge = {
  onDictationToggle?: (callback: (action: DictationAction) => void) => () => void;
  reportDictation?: (payload: { phase: string; text?: string; message?: string }) => void;
};

function bridge(): DesktopBridge | undefined {
  return (window as Window & { novaDesktop?: DesktopBridge }).novaDesktop;
}

function dictationError(code: string): string {
  const key = `dictation.errors.${code}`;
  return i18n.exists(key) ? i18n.t(key) : i18n.t("dictation.errors.ended");
}

function dictationFailure(error: unknown): string {
  const raw = error instanceof ApiError ? error.code : undefined;
  const code = raw?.replace(/_/g, "-");
  if (code && i18n.exists(`dictation.errors.${code}`)) return i18n.t(`dictation.errors.${code}`);
  return errorText(error) || dictationError("local-failed");
}

/**
 * Listens for the global Ctrl+Space shortcut and returns the transcript to the
 * main process, which pastes it into the app that currently has the caret.
 */
export default function SystemDictation() {
  const captureRef = useRef<PcmCapture | null>(null);
  const speechRef = useRef<SpeechLike | null>(null);
  const spokenRef = useRef("");
  const modeRef = useRef<"idle" | "starting" | "local" | "speech" | "finishing">("idle");
  const generation = useRef(0);

  useEffect(() => {
    const desktop = bridge();
    const report = desktop?.reportDictation?.bind(desktop);
    if (!desktop?.onDictationToggle || !report) return;
    let chain = Promise.resolve();
    const unsubscribe = desktop.onDictationToggle((action) => {
      chain = chain.then(() => (action === "start" ? start() : stop())).catch(() => {
        modeRef.current = "idle";
        report({ phase: "error", message: i18n.t("dictation.errors.local-failed") });
      });
    });
    return () => {
      unsubscribe();
      generation.current += 1;
      const capture = captureRef.current;
      captureRef.current = null;
      void capture?.stop().catch(() => undefined);
      try { speechRef.current?.abort(); } catch { /* the recognizer may already be gone */ }
      speechRef.current = null;
      modeRef.current = "idle";
    };

    async function start(): Promise<void> {
      if (modeRef.current !== "idle") return;
      const token = generation.current;
      modeRef.current = "starting";
      report!({ phase: "listening" });
      try {
        const status = await apiGet<{ local?: { ready?: boolean } }>("/dictation");
        if (token !== generation.current) return;
        if (status?.local?.ready === true) {
          const capture = createMicrophoneCapture(() => {
            if (token === generation.current) report!({ phase: "active" });
          });
          await capture.start();
          if (token !== generation.current) {
            await capture.stop().catch(() => undefined);
            return;
          }
          captureRef.current = capture;
          modeRef.current = "local";
          return;
        }
        const speech = createWebSpeechSession();
        if (token !== generation.current) return;
        if (!speech) {
          modeRef.current = "idle";
          report!({ phase: "error", message: dictationError("unsupported") });
          return;
        }
        spokenRef.current = "";
        speech.lang = speechLocale();
        speech.continuous = true;
        speech.interimResults = true;
        speech.onresult = (event) => {
          if (token !== generation.current) return;
          let finalChunk = "";
          for (let index = event.resultIndex; index < event.results.length; index += 1) {
            const result = event.results[index];
            const transcript = result?.[0]?.transcript ?? "";
            if (result?.isFinal && transcript) finalChunk += transcript;
          }
          if (finalChunk) spokenRef.current = joinPieces(spokenRef.current, finalChunk);
          report!({ phase: "active" });
        };
        speech.onerror = (event) => {
          if (token !== generation.current || event.error === "aborted") return;
          generation.current += 1;
          modeRef.current = "idle";
          speechRef.current = null;
          report!({ phase: "error", message: dictationError(event.error || "ended") });
        };
        speech.onend = () => {
          if (token !== generation.current || modeRef.current !== "speech") return;
          try { speech.start(); } catch { /* stop reads whatever was captured */ }
        };
        speechRef.current = speech;
        speech.start();
        if (token !== generation.current) {
          try { speech.abort(); } catch { /* already stopped */ }
          speechRef.current = null;
          return;
        }
        modeRef.current = "speech";
      } catch {
        if (token !== generation.current) return;
        modeRef.current = "idle";
        report!({ phase: "error", message: dictationError("audio-capture") });
      }
    }

    async function stop(): Promise<void> {
      if (modeRef.current === "idle" || modeRef.current === "finishing") return;
      if (modeRef.current === "starting") {
        generation.current += 1;
        modeRef.current = "idle";
        report!({ phase: "error", message: dictationError("no-speech") });
        return;
      }
      modeRef.current = "finishing";
      generation.current += 1;
      report!({ phase: "transcribing" });
      try {
        let text = "";
        const capture = captureRef.current;
        captureRef.current = null;
        const speech = speechRef.current;
        speechRef.current = null;
        if (capture) {
          const audio = await capture.stop();
          if (audio.audioBase64) {
            const result = await deadline(
              apiPost<{ text?: string }>("/dictation/transcribe", { audioBase64: audio.audioBase64, sampleRate: 16000 }),
              LOCAL_TRANSCRIBE_WAIT_MS,
              () => new ApiError(504, { code: "dictation_timeout", error: i18n.t("dictation.errors.dictation-timeout") }),
            );
            text = result.text?.trim() ?? "";
          }
        } else if (speech) {
          try { speech.stop(); } catch { try { speech.abort(); } catch { /* already stopped */ } }
          await new Promise((resolve) => window.setTimeout(resolve, 280));
          text = spokenRef.current.trim();
          spokenRef.current = "";
        }
        if (!text) report!({ phase: "error", message: dictationError("no-speech") });
        else report!({ phase: "done", text });
      } catch (error) {
        report!({ phase: "error", message: dictationFailure(error) });
      } finally {
        modeRef.current = "idle";
      }
    }
  }, []);

  return null;
}
