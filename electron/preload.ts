import { contextBridge, ipcRenderer } from "electron";

/** Replaced in the shipped preload.cjs by scripts/copy-preload.mjs. */
const NOVA_BUILD_ID = "__NOVA_BUILD_ID_PLACEHOLDER__";

const novaDesktop = {
  setLocale(locale: unknown) {
    if (locale === "de" || locale === "en") ipcRenderer.send("nova-locale", locale);
  },
  pickDirectory(): Promise<string | null> {
    return ipcRenderer.invoke("nova-pick-directory").then((value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 1024 && !value.includes("\0") ? value : null);
  },
  pickModelFile(): Promise<string | null> {
    return ipcRenderer.invoke("nova-pick-model").then((value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 1024 && !value.includes("\0") && value.toLowerCase().endsWith(".gguf") ? value : null);
  },
  onDictationToggle(callback: unknown): () => void {
    if (typeof callback !== "function") return () => undefined;
    const listener = (_event: unknown, action: unknown) => {
      if (action === "start" || action === "stop" || action === "cancel") callback(action);
    };
    ipcRenderer.on("nova-dictation-toggle", listener);
    return () => { ipcRenderer.removeListener("nova-dictation-toggle", listener); };
  },
  reportDictation(payload: unknown): void {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
    const phase = (payload as { phase?: unknown }).phase;
    if (phase !== "listening" && phase !== "active" && phase !== "transcribing" && phase !== "done" && phase !== "error") return;
    ipcRenderer.send("nova-dictation-report", payload);
  },
  cancelDictation(): void {
    ipcRenderer.send("nova-dictation-cancel");
  },
  getBuildId(): string {
    return NOVA_BUILD_ID;
  },
  openPath(target: unknown): Promise<boolean> {
    return ipcRenderer.invoke("nova-open-path", target).then((value: unknown) => value === true);
  },
};

contextBridge.exposeInMainWorld("novaDesktop", novaDesktop);
// Alias for hybrid UI tolerance (HANDOFF); same channels as novaDesktop.
contextBridge.exposeInMainWorld("electronAPI", novaDesktop);
contextBridge.exposeInMainWorld("__NOVA_BUILD_ID__", NOVA_BUILD_ID);
