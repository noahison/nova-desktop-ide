import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("novaDesktop", {
  setLocale(locale: unknown) {
    if (locale === "de" || locale === "en") ipcRenderer.send("nova-locale", locale);
  },
  pickDirectory(): Promise<string | null> {
    return ipcRenderer.invoke("nova-pick-directory").then((value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 1024 && !value.includes("\0") ? value : null);
  },
});
