"use strict";

const { contextBridge, ipcRenderer } = require("electron");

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
      if (action === "start" || action === "stop") callback(action);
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
    ipcRenderer.send("nova-dictation-report", payload);
  },
};

contextBridge.exposeInMainWorld("novaDesktop", novaDesktop);
contextBridge.exposeInMainWorld("electronAPI", novaDesktop);
