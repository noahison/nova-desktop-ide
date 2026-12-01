import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { btn } from "@/components/nova/primitives";

export interface GitFileView { path: string; status: string }
export interface GitCommitView { hash: string; subject: string; date: string }
export interface GitView {
  available: boolean;
  branch: string;
  files: GitFileView[];
  commits: GitCommitView[];
  skipped: string[];
  error: string;
}

export function emptyGitView(): GitView {
  return { available: false, branch: "", files: [], commits: [], skipped: [], error: "" };
}

export function parseGitView(value: unknown): GitView {
  if (!value || typeof value !== "object" || Array.isArray(value)) return emptyGitView();
  const item = value as Record<string, unknown>;
  const files = Array.isArray(item.files) ? item.files.flatMap(parseFile) : [];
  const commits = Array.isArray(item.commits) ? item.commits.flatMap(parseCommit) : [];
  const skipped = Array.isArray(item.skipped) ? item.skipped.flatMap(parsePath).slice(0, 20) : [];
  return {
    available: item.available === true,
    branch: typeof item.branch === "string" ? item.branch.slice(0, 200) : "",
    files,
    commits,
    skipped,
    error: typeof item.error === "string" ? item.error.slice(0, 300) : "",
  };
}

function parsePath(value: unknown): string[] {
  return typeof value === "string" && value.trim() && value.length <= 240 ? [value] : [];
}

function parseFile(value: unknown): GitFileView[] {
  if (!value || typeof value !== "object") return [];
  const item = value as Record<string, unknown>;
  const path = typeof item.path === "string" ? item.path : "";
  const status = typeof item.status === "string" && /^[A-Z?]{1,2}$/.test(item.status) ? item.status : "";
  if (!path || path.length > 240 || !status) return [];
  return [{ path, status }];
}

function parseCommit(value: unknown): GitCommitView[] {
  if (!value || typeof value !== "object") return [];
  const item = value as Record<string, unknown>;
  const hash = typeof item.hash === "string" ? item.hash : "";
  const subject = typeof item.subject === "string" ? item.subject.slice(0, 120) : "";
  const date = typeof item.date === "string" ? item.date.slice(0, 10) : "";
  if (!/^[0-9a-f]{4,40}$/i.test(hash) || !subject) return [];
  return [{ hash, subject, date }];
}

export function GitPanel({ git, message, busy, onMessage, onSuggest, onCommit, onRefresh }: {
  git: GitView;
  message: string;
  busy: boolean;
  onMessage: (value: string) => void;
  onSuggest: () => void;
  onCommit: (event: FormEvent) => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const field = "mt-1.5 w-full border border-line bg-page px-2 py-1.5 font-mono text-[13px] text-ink outline-none focus:border-sky/50";
  return (
    <section className="max-h-52 overflow-auto border-b border-line px-3 py-2" data-testid="code-git" aria-label={t("code.git")}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-medium text-ink">{t("code.git")}</h3>
        <button type="button" className={btn.quiet} disabled={busy} onClick={onRefresh}>{t("code.gitRefresh")}</button>
      </div>
      {!git.available && <p className="mt-1 text-[13px] text-ink-body">{git.error || t("code.noGit")}</p>}
      {git.available && (
        <>
          <p className="mt-1 font-mono text-[13px] text-ink" data-testid="code-git-branch">{t("code.branch", { branch: git.branch || "—" })}</p>
          {!git.files.length && <p className="mt-1 text-[13px] text-ink-body">{t("code.clean")}</p>}
          <ul className="mt-1 space-y-0.5">
            {git.files.slice(0, 12).map((file) => (
              <li key={file.path} className="truncate font-mono text-[12px] text-ink-body" data-testid={`code-git-file-${file.path}`}>{file.status} {file.path}</li>
            ))}
          </ul>
          {git.files.length > 12 && <p className="mt-1 text-[12px] text-ink-body">{t("code.gitMore", { count: git.files.length - 12 })}</p>}
          {git.skipped.length > 0 && <p className="mt-1 text-[12px] leading-5 text-ink-body">{t("code.gitSkipped", { files: git.skipped.join(", ") })}</p>}
          {git.commits.length > 0 && (
            <>
              <p className="mt-2 text-[13px] font-medium text-ink">{t("code.history")}</p>
              <ul className="mt-1 space-y-0.5">
                {git.commits.slice(0, 6).map((commit) => (
                  <li key={commit.hash} className="truncate font-mono text-[12px] text-ink-body" data-testid={`code-git-commit-${commit.hash}`}>
                    {commit.hash.slice(0, 7)} {commit.subject}{commit.date ? ` · ${commit.date}` : ""}
                  </li>
                ))}
              </ul>
            </>
          )}
          <form onSubmit={onCommit} className="mt-2">
            <label className="block text-[13px] text-ink-body">{t("code.commitMessage")}
              <textarea className={`${field} min-h-14`} data-testid="code-commit-message" maxLength={100} value={message} onChange={(event) => onMessage(event.target.value)} />
            </label>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={btn.ghost} disabled={busy || !git.files.length} onClick={onSuggest}>{t("code.suggestMessage")}</button>
              <button className={btn.primary} data-testid="code-commit" disabled={busy || !git.files.length || !message.trim()}>{t("code.commit")}</button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
