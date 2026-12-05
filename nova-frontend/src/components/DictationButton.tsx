import { useEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Mic } from "lucide-react";
import { btn } from "@/components/nova/primitives";
import { ApiError, apiGet, apiPost } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { createMicrophoneCapture, type PcmCapture } from "@/lib/local-capture";
import { composeDictation, createWebSpeechSession, deadline, DictationSession, LOCAL_TRANSCRIBE_WAIT_MS, type DictationPhase } from "@/lib/speech-dictation";
import i18n, { speechLocale } from "@/lib/i18n";

const ENGINE_ISSUES = new Set(["missing_binary", "missing_model", "invalid_override", "removed"]);

/** Backend codes with a localized message; `fallback` means the local engine is unusable for now. */
const LOCAL_FAILURES: Record<string, { code: string; fallback: boolean }> = {
  not_configured: { code: "local-unavailable", fallback: true },
  model_invalid: { code: "model-invalid", fallback: true },
  busy: { code: "local-busy", fallback: false },
  storage: { code: "storage", fallback: false },
  dictation_timeout: { code: "dictation-timeout", fallback: false },
  transcription_failed: { code: "transcription-failed", fallback: false },
};

export default function DictationButton({
  fieldRef,
  getValue,
  setValue,
  maxLength,
  disabled = false,
  compact = false,
}: {
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  getValue: () => string;
  setValue: (value: string) => void;
  maxLength: number;
  disabled?: boolean;
  compact?: boolean;
}) {
  const [phase, setPhase] = useState<DictationPhase>("inactive");
  const [errorCode, setErrorCode] = useState("");
  const [foreignError, setForeignError] = useState("");
  const errorCodeRef = useRef("");
  const [offline, setOffline] = useState(false);
  const [engineIssue, setEngineIssue] = useState("");
  const options = useRef({ fieldRef, getValue, setValue, maxLength });
  options.current = { fieldRef, getValue, setValue, maxLength };
  const session = useRef<DictationSession | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  const localReady = useRef(false);
  const captureRef = useRef<PcmCapture | null>(null);
  const localMode = useRef<"idle" | "starting" | "recording" | "finishing">("idle");
  if (session.current === null) {
    session.current = new DictationSession({
      create: createWebSpeechSession,
      field: () => options.current.fieldRef.current,
      getValue: () => options.current.getValue(),
      maxLength: () => options.current.maxLength,
      setValue: (value, caret) => {
        options.current.setValue(value);
        const field = options.current.fieldRef.current;
        if (!field) return;
        field.value = value;
        field.setSelectionRange(caret, caret);
      },
      message: (code) => { errorCodeRef.current = code; return i18n.t(`dictation.errors.${code}`); },
      locale: speechLocale,
      onChange: (state) => {
        if (!mounted.current) return;
        setPhase(state.phase);
        setForeignError("");
        setErrorCode(state.error ? errorCodeRef.current : "");
      },
    });
  }

  async function finishLocal() {
    if (localMode.current !== "recording") return;
    localMode.current = "finishing";
    const capture = captureRef.current;
    captureRef.current = null;
    if (mounted.current) setPhase("listening");
    try {
      const audio = await capture?.stop();
      const result = audio?.audioBase64 ? await deadline(apiPost<{ text?: string }>("/dictation/transcribe", { audioBase64: audio.audioBase64, sampleRate: 16000 }), LOCAL_TRANSCRIBE_WAIT_MS, () => new ApiError(504, { code: "dictation_timeout", error: i18n.t("dictation.errors.dictation-timeout") })) : { text: "" };
      const text = result.text?.trim() ?? "";
      if (!text) { if (mounted.current) { setPhase("inactive"); setForeignError(""); setErrorCode("no-speech"); } return; }
      const field = options.current.fieldRef.current;
      const current = field?.value ?? options.current.getValue();
      const start = field?.selectionStart ?? current.length;
      const end = field?.selectionEnd ?? start;
      const next = composeDictation(current.slice(0, start), text, "", current.slice(end), options.current.maxLength);
      options.current.setValue(next.value);
      if (field) { field.value = next.value; field.setSelectionRange(next.caret, next.caret); }
      if (mounted.current) { setPhase("inactive"); setErrorCode(""); setForeignError(""); }
    } catch (error) {
      const known = error instanceof ApiError && error.code ? LOCAL_FAILURES[error.code] : undefined;
      if (known?.fallback) localReady.current = false;
      if (mounted.current) {
        setPhase("inactive");
        if (known?.fallback) setOffline(false);
        if (known) { setForeignError(""); setErrorCode(known.code); }
        else { setErrorCode(""); setForeignError(errorText(error) || i18n.t("dictation.errors.local-failed")); }
      }
    } finally { localMode.current = "idle"; }
  }
  async function startLocal() {
    if (localMode.current === "starting" || localMode.current === "finishing") return;
    if (localMode.current === "recording") { await finishLocal(); return; }
    localMode.current = "starting";
    setErrorCode(""); setForeignError("");
    setPhase("listening");
    const capture = createMicrophoneCapture(() => { if (mounted.current) setPhase("active"); });
    try {
      await capture.start();
      if (localMode.current !== "starting") { await capture.stop().catch(() => undefined); return; }
      captureRef.current = capture;
      localMode.current = "recording";
    } catch {
      localMode.current = "idle";
      if (mounted.current) { setPhase("inactive"); setForeignError(""); setErrorCode("audio-capture"); }
    }
  }
  function stopDictation() {
    if (localMode.current === "recording") { void finishLocal(); return; }
    try { session.current?.release(); } catch { /* release already resets the button */ }
  }
  useEffect(() => {
    let alive = true;
    apiGet<{ local?: { ready?: boolean; issue?: unknown } }>("/dictation").then((status) => {
      if (!alive) return;
      if (status?.local?.ready === true) { localReady.current = true; setOffline(true); }
      else if (typeof status?.local?.issue === "string" && ENGINE_ISSUES.has(status.local.issue)) setEngineIssue(status.local.issue);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (disabled) stopDictation();
  }, [disabled]);
  useEffect(() => {
    const field = options.current.fieldRef.current;
    if (!field) return;
    const onLeave = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (next instanceof Node && rootRef.current?.contains(next)) return;
      stopDictation();
    };
    field.addEventListener("blur", onLeave);
    return () => field.removeEventListener("blur", onLeave);
  }, []);
  useEffect(() => () => {
    mounted.current = false;
    const capture = captureRef.current;
    captureRef.current = null;
    localMode.current = "idle";
    void capture?.stop().catch(() => undefined);
    try { session.current?.release(); } catch { /* view is already gone */ }
  }, []);

  const { t } = useTranslation();
  const appearance = compact
    ? `grid size-8 shrink-0 place-items-center text-ink-3 transition-colors hover:bg-raised hover:text-ink disabled:opacity-40 ${phase === "inactive" ? "" : "bg-sky/15 text-sky"}`
    : phase === "active" ? btn.primary : phase === "listening" ? `${btn.ghost} border-amber text-amber` : btn.ghost;
  const error = errorCode ? t(`dictation.errors.${errorCode}`) : foreignError;
  return (
    <div ref={rootRef} className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        className={appearance}
        data-testid="dictation-button"
        data-state={phase}
        aria-pressed={phase !== "inactive"}
        aria-label={phase === "inactive" ? t("dictation.start") : t("dictation.stop")}
        title={offline ? t("dictation.titleLocal") : engineIssue ? `${t("dictation.titleWindow")} ${t(`dictation.engine.${engineIssue}`)}` : t("dictation.titleWindow")}
        disabled={disabled}
        onClick={() => {
          if (localReady.current) { void startLocal(); return; }
          try { session.current?.toggle(); } catch { /* DictationSession setzt den Status zurück */ }
        }}
      >
        <Mic size={16} aria-hidden="true" />
        <span className={compact ? "sr-only" : undefined} data-testid="dictation-state">{t(`dictation.phase.${phase}`)}</span>
      </button>
      {error ? <p role="alert" className="text-sm text-err">{error}</p> : null}
    </div>
  );
}
