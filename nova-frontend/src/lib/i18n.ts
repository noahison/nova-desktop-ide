import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import deCommon from "@/locales/de/common.json";
import dePages from "@/locales/de/pages.json";
import enCommon from "@/locales/en/common.json";
import enPages from "@/locales/en/pages.json";

export const LOCALES = ["de", "en"] as const;
export type Locale = (typeof LOCALES)[number];

const STORAGE_KEY = "nova.locale";

export function isLocale(value: unknown): value is Locale {
  return value === "de" || value === "en";
}

const memory = new Map<string, string>();

function storage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  try {
    if (window.localStorage) return window.localStorage;
  } catch { /* Node can expose a missing storage object */ }
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => { memory.set(key, value); },
    removeItem: (key) => { memory.delete(key); },
  };
}

function readLocale(): Locale {
  try {
    const stored = storage()?.getItem(STORAGE_KEY);
    return isLocale(stored) ? stored : "de";
  } catch {
    return "de";
  }
}

function publishLocale(locale: Locale): void {
  const bridge = (window as Window & { novaDesktop?: { setLocale?: (locale: Locale) => void } }).novaDesktop;
  try { bridge?.setLocale?.(locale); } catch { /* the desktop shell is optional in tests */ }
}

function applyLocale(locale: string): void {
  const next: Locale = locale.startsWith("en") ? "en" : "de";
  document.documentElement.lang = next;
  try { storage()?.setItem(STORAGE_KEY, next); } catch { /* storage can be stubbed or private */ }
  publishLocale(next);
}

const resources = {
  de: { translation: { ...deCommon, ...dePages } },
  en: { translation: { ...enCommon, ...enPages } },
};

if (!i18n.isInitialized) {
  void i18n.use(initReactI18next).init({
    resources,
    lng: readLocale(),
    fallbackLng: "de",
    supportedLngs: [...LOCALES],
    interpolation: { escapeValue: false },
    react: { useSuspense: false },
  });
}

i18n.on("languageChanged", applyLocale);
applyLocale(i18n.language);

export function formatLocale(): string {
  return i18n.resolvedLanguage?.startsWith("en") ? "en" : "de";
}

export function speechLocale(): string {
  return formatLocale() === "en" ? "en-US" : "de-DE";
}

export default i18n;
