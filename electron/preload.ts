import { contextBridge, ipcRenderer } from "electron";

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
      if (action === "start" || action === "stop") callback(action);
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
};

contextBridge.exposeInMainWorld("novaDesktop", novaDesktop);
// Alias for hybrid UI tolerance (HANDOFF); same channels as novaDesktop.
contextBridge.exposeInMainWorld("electronAPI", novaDesktop);
