import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("novaDesktop", {
  setLocale(locale: unknown) {
    if (locale === "de" || locale === "en") ipcRenderer.send("nova-locale", locale);
  },
});
