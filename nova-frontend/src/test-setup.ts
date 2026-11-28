import { afterEach } from "vitest";
import i18n from "./lib/i18n";

afterEach(async () => {
  if (!i18n.resolvedLanguage?.startsWith("de")) await i18n.changeLanguage("de");
  try { window.localStorage.removeItem("nova.locale"); } catch { /* some tests replace localStorage */ }
});
