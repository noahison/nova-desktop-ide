import { useTranslation } from "react-i18next";
import type { SkillSuggestion } from "@/lib/skill-suggestions";

export default function SkillSuggestions({ items, disabled, onPick }: { items: SkillSuggestion[]; disabled?: boolean; onPick: (prompt: string) => void }) {
  const { t, i18n } = useTranslation();
  const visible = items.flatMap((item) => {
    const labelKey = `chat.suggestions.${item.id}.label`;
    const promptKey = `chat.suggestions.${item.id}.prompt`;
    if (!i18n.exists(labelKey) || !i18n.exists(promptKey)) return [];
    return [{ id: item.id, label: t(labelKey), prompt: t(promptKey) }];
  });
  if (!visible.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("chat.suggestions.label")} data-testid="skill-suggestions">
      {visible.map((item) => (
        <button
          key={item.id}
          type="button"
          disabled={disabled}
          className="rounded-sm border border-line px-2 py-0.5 font-mono text-[11px] text-ink-2 transition-colors hover:bg-raised hover:text-ink disabled:opacity-40"
          aria-label={t("chat.suggestions.apply", { label: item.label })}
          onClick={() => onPick(item.prompt)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
