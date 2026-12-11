"use strict";

const { contextBridge, ipcRenderer } = require("electron");

/** Replaced at copy time by scripts/copy-preload.mjs with `git rev-parse --short HEAD`. */
const NOVA_BUILD_ID = "__NOVA_BUILD_ID_PLACEHOLDER__";

const novaDesktop = {
  setLocale(locale) {
    if (locale === "de" || locale === "en") ipcRenderer.send("nova-locale", locale);
  },
  pickDirectory() {
    return ipcRenderer.invoke("nova-pick-directory").then((value) =>
      typeof value === "string" && value.length > 0 && value.length <= 1024 && !value.includes("\0") ? value : null,
    );
  },
  pickModelFile() {
    return ipcRenderer.invoke("nova-pick-model").then((value) =>
      typeof value === "string" && value.length > 0 && value.length <= 1024 && !value.includes("\0") && value.toLowerCase().endsWith(".gguf")
        ? value
        : null,
    );
  },
  onDictationToggle(callback) {
    if (typeof callback !== "function") return () => undefined;
    const listener = (_event, action) => {
      if (action === "start" || action === "stop" || action === "cancel") callback(action);
    };
    ipcRenderer.on("nova-dictation-toggle", listener);
    return () => {
      ipcRenderer.removeListener("nova-dictation-toggle", listener);
    };
  },
  reportDictation(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
    const phase = payload.phase;
    if (phase !== "listening" && phase !== "active" && phase !== "transcribing" && phase !== "done" && phase !== "error") return;
    const message = { phase };
    if (phase === "done" && typeof payload.text === "string") message.text = payload.text;
    if (phase === "done" && payload.paste === false) message.paste = false;
    if (phase === "error" && typeof payload.message === "string") message.message = payload.message;
    ipcRenderer.send("nova-dictation-report", message);
  },
  cancelDictation() {
    ipcRenderer.send("nova-dictation-cancel");
  },
  minimize() { ipcRenderer.send("nova-window-minimize"); },
  maximize() { ipcRenderer.send("nova-window-maximize"); },
  close() { ipcRenderer.send("nova-window-close"); },
  openExternal(url) {
    if (typeof url === "string") ipcRenderer.send("nova-open-external", url);
  },
  getBuildId() {
    return NOVA_BUILD_ID;
  },
};

contextBridge.exposeInMainWorld("novaDesktop", novaDesktop);
contextBridge.exposeInMainWorld("electronAPI", novaDesktop);
// Preferred contract for hybrid Titlebar / ErrorBoundary (takes precedence over VITE_NOVA_BUILD_ID).
contextBridge.exposeInMainWorld("__NOVA_BUILD_ID__", NOVA_BUILD_ID);
