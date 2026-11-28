import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

function Fallback({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex min-h-[40vh] items-center px-6" data-testid="view-error">
      <div className="max-w-md">
        <div className="mb-2 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-3">
          <span className="size-1.5 rounded-full bg-err" aria-hidden="true" />
          {t("errorBoundary.eyebrow")}
        </div>
        <h1 className="text-[15px] font-medium text-ink">{t("errorBoundary.title")}</h1>
        <p className="mt-2 text-[13px] leading-5 text-ink-2">{t("errorBoundary.body")}</p>
        <button type="button" onClick={onRetry} data-testid="view-error-retry" className="mt-4 inline-flex h-8 items-center rounded-md border border-line px-3 text-[13px] text-ink-2 transition-colors hover:bg-raised hover:text-ink">
          {t("errorBoundary.retry")}
        </button>
      </div>
    </div>
  );
}

/**
 * Contains a render failure to the current view so the shell, navigation and
 * other views keep working. Remounting (e.g. on navigation) resets it.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("NOVA view failed", error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.failed) return <Fallback onRetry={() => this.setState({ failed: false })} />;
    return this.props.children;
  }
}
