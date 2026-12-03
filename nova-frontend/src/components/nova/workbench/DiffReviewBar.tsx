import { useState } from "react";
import { useTranslation } from "react-i18next";
import { btn } from "@/components/nova/primitives";

export default function DiffReviewBar({ files, activePath, onOpen, onReload, onKeep }: {
  files: string[];
  activePath: string;
  onOpen: (path: string) => void;
  onReload: () => void;
  onKeep: () => void;
}) {
  const { t } = useTranslation();
  const [cursor, setCursor] = useState(0);
  if (!files.length) return null;
  function reviewNext() {
    const next = files.length ? (cursor + 1) % files.length : 0;
    setCursor(next);
    const path = files[next];
    if (path) onOpen(path);
  }
  return (
    <div className="sticky top-0 z-10 mb-3 flex flex-wrap items-center justify-end gap-2 border border-line bg-panel px-2 py-1.5" data-testid="diff-review">
      <span className="mr-auto font-mono text-[11px] text-ink-3">{t("workbench.diff.count", { count: files.length })}</span>
      <button type="button" className={btn.primary} data-testid="diff-keep" onClick={onKeep}>{t("workbench.diff.keep")}</button>
      <button type="button" className={btn.ghost} data-testid="diff-next" onClick={reviewNext}>{t("workbench.diff.next")}</button>
      <button type="button" className={btn.ghost} data-testid="diff-revert" disabled={!activePath} onClick={onReload}>{t("workbench.diff.revert")}</button>
    </div>
  );
}
