import { useTranslation } from "react-i18next";
import { LOCALES, type Locale, isLocale } from "@/lib/i18n";

export default function LanguageSelect() {
  const { t, i18n } = useTranslation();
  const value: Locale = i18n.resolvedLanguage?.startsWith("en") ? "en" : "de";
  return (
    <label className="flex items-center gap-2 text-[13px] text-ink-2">
      <span className="sr-only">{t("language.label")}</span>
      <select
        aria-label={t("language.label")}
        data-testid="language-select"
        value={value}
        onChange={(event) => { if (isLocale(event.target.value)) void i18n.changeLanguage(event.target.value); }}
        className="h-6 rounded-sm border border-line bg-transparent px-1 font-mono text-[11px] uppercase text-ink outline-none hover:bg-raised"
      >
        {LOCALES.map((locale) => <option key={locale} value={locale}>{locale.toUpperCase()}</option>)}
      </select>
    </label>
  );
}
