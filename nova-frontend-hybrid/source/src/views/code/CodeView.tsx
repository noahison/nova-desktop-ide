import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { Tabs } from '@/components/ui/Tabs'
import { apiGet, apiPost, runApi } from '@/lib/api'
import { pickDirectory } from '@/lib/electron-bridge'
import { useToast } from '@/lib/toast'
import { useAppStore } from '@/stores/app-store'
import type { CodingRun, FileNode, GitSnapshot } from '@/types/nova'

type CodeTab = 'files' | 'task' | 'git' | 'terminal'

function flattenFiles(nodes: FileNode[], query: string): FileNode[] {
  const out: FileNode[] = []
  for (const node of nodes) {
    if (node.type === 'directory' && node.children) out.push(...flattenFiles(node.children, query))
    else if (!query || node.name.toLowerCase().includes(query.toLowerCase()) || node.path.toLowerCase().includes(query.toLowerCase())) {
      out.push(node)
    }
  }
  return out
}

export function CodeView() {
  const { t } = useTranslation()
  const { toast, toastError } = useToast()
  const { workspaceRoot, setWorkspaceRoot } = useAppStore()
  const [tab, setTab] = useState<CodeTab>('files')
  const [tree, setTree] = useState<FileNode[]>([])
  const [filter, setFilter] = useState('')
  const [newFile, setNewFile] = useState('')
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [openTabs, setOpenTabs] = useState<string[]>([])
  const [fileContent, setFileContent] = useState('')
  const [dirty, setDirty] = useState(false)
  const [task, setTask] = useState('')
  const [allowCommit, setAllowCommit] = useState(false)
  const [running, setRunning] = useState(false)
  const [runResult, setRunResult] = useState<CodingRun | null>(null)
  const [git, setGit] = useState<GitSnapshot | null>(null)
  const [selectedDiff, setSelectedDiff] = useState<{ path: string; diff: string } | null>(null)
  const [commitMessage, setCommitMessage] = useState('')
  const [command, setCommand] = useState('pnpm test')
  const [terminalOut, setTerminalOut] = useState('')
  const [pendingRisk, setPendingRisk] = useState<'build' | 'install' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const files = useMemo(() => flattenFiles(tree, filter), [filter, tree])

  async function refreshTreeForRoot(root: string | null) {
    if (!root) {
      setTree([])
      return
    }
    const next = await runApi(() => apiGet<FileNode[]>('/code/tree'), (message) => {
      setError(message)
      toastError(message)
    })
    // Adapter already unwraps `{ nodes }` → FileNode[].
    setTree(Array.isArray(next) ? next : [])
  }

  async function openFolder() {
    const path = await pickDirectory()
    if (!path) {
      setError(t('empty.noFolder'))
      return
    }
    const saved = await runApi(
      () => apiPost<{ root: string }>('/code/workspace', { root: path, confirmed: true }),
      (message) => {
        setError(message)
        toastError(message)
      },
    )
    if (!saved) return
    setWorkspaceRoot(saved.root)
    setError(null)
    setTab('files')
    // Load tree immediately after Windows/desktop folder pick (don't wait only on effect).
    await refreshTreeForRoot(saved.root)
    await refreshGitForRoot(saved.root)
  }

  async function refreshTree() {
    await refreshTreeForRoot(workspaceRoot)
  }

  async function refreshGitForRoot(root: string | null) {
    if (!root) {
      setGit(null)
      return
    }
    const next = await runApi(() => apiGet<GitSnapshot>('/code/git'))
    setGit(next ?? { available: false, branch: null, files: [], commits: [] })
  }

  async function refreshGit() {
    await refreshGitForRoot(workspaceRoot)
  }

  useEffect(() => {
    void refreshTree()
    void refreshGit()
  }, [workspaceRoot])

  async function openFile(path: string) {
    setSelectedPath(path)
    setOpenTabs((tabs) => (tabs.includes(path) ? tabs : [...tabs, path]))
    const file = await runApi(
      () => apiGet<{ content: string }>(`/code/file?path=${encodeURIComponent(path)}`),
      (message) => {
        setError(message)
        toastError(message)
      },
    )
    if (file) {
      setFileContent(file.content)
      setDirty(false)
    }
  }

  function closeTab(path: string) {
    setOpenTabs((tabs) => {
      const next = tabs.filter((tab) => tab !== path)
      if (selectedPath === path) {
        const fallback = next[next.length - 1] ?? null
        if (fallback) void openFile(fallback)
        else {
          setSelectedPath(null)
          setFileContent('')
        }
      }
      return next
    })
  }

  async function showDiff(path: string) {
    // Desktop has no GET /code/git/diff — soft-fail and show status-only placeholder.
    const diff = await runApi(() =>
      apiGet<{ path: string; diff: string }>(`/code/git/diff?path=${encodeURIComponent(path)}`),
    )
    if (diff?.diff) {
      setSelectedDiff(diff)
      return
    }
    const status = git?.files.find((file) => file.path === path)?.status ?? '?'
    setSelectedDiff({
      path,
      diff: t('code.diffUnavailable', { status }),
    })
  }

  async function createFile() {
    if (!newFile.trim()) return
    const created = await runApi(
      () => apiPost('/code/file', { action: 'create', path: newFile.trim(), content: '', confirmed: true }),
      (message) => {
        setError(message)
        toastError(message)
      },
    )
    if (created === null) return
    setNewFile('')
    await refreshTree()
  }

  async function saveFile() {
    if (!selectedPath || !dirty) return
    const saved = await runApi(
      () => apiPost('/code/file', { action: 'write', path: selectedPath, content: fileContent, confirmed: true }),
      (message) => {
        setError(message)
        toastError(message)
      },
    )
    if (saved === null) return
    setDirty(false)
    toast(selectedPath)
    await refreshGit()
  }

  async function runTask() {
    if (!task.trim()) return
    setRunning(true)
    setError(null)
    const result = await runApi(
      () =>
        apiPost<CodingRun>('/code/run', {
          task: task.trim(),
          confirmed: true,
          allowCommit,
        }),
      (message) => {
        setError(message)
        toastError(message)
      },
    )
    if (result) {
      setRunResult(result)
      await refreshGit()
      await refreshTree()
    }
    setRunning(false)
  }

  async function draftCommit() {
    const draft = await runApi(
      () => apiPost<{ message: string }>('/code/git/message', { confirmed: true }),
      (message) => toastError(message),
    )
    if (draft) setCommitMessage(draft.message)
  }

  async function commit() {
    if (!commitMessage.trim()) return
    const ok = await runApi(
      () => apiPost('/code/git/commit', { message: commitMessage.trim(), confirmed: true }),
      (message) => toastError(message),
    )
    if (ok === null) return
    setCommitMessage('')
    await refreshGit()
  }

  async function planAndExec(riskOverride?: 'build' | 'install') {
    const plan = await runApi(
      () =>
        apiPost<{ command: string; risk: 'read' | 'test' | 'build' | 'install' }>('/code/plan', {
          command,
        }),
      (message) => {
        setError(message)
        toastError(message)
      },
    )
    if (!plan) return
    if ((plan.risk === 'build' || plan.risk === 'install') && riskOverride !== plan.risk) {
      setPendingRisk(plan.risk)
      setTerminalOut(`Approval required for ${plan.risk}: ${plan.command}`)
      return
    }
    setPendingRisk(null)
    const result = await runApi(
      () =>
        apiPost<{ stdout?: string; stderr?: string; exitCode: number; command: string }>('/code/exec', {
          command: plan.command,
          confirmed: true,
          ...(riskOverride ? { risk: riskOverride } : {}),
        }),
      (message) => {
        setError(message)
        toastError(message)
      },
    )
    if (!result) return
    setTerminalOut(
      `$ ${result.command}\n${result.stdout ?? ''}${result.stderr ?? ''}\nexit ${result.exitCode}\n`,
    )
  }

  if (!workspaceRoot) {
    return (
      <EmptyState
        title={t('empty.noFolder')}
        actionLabel={t('empty.noFolderCta')}
        onAction={() => void openFolder()}
        className="h-full"
      />
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col fade-in">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-4 py-2">
        <Button onClick={() => void openFolder()}>{t('code.openFolder')}</Button>
        <span className="inline-flex items-center gap-1 text-xs text-[var(--muted)]">
          {t('info.sandbox')}
          <InfoPopover label={t('info.sandbox')}>{t('info.sandboxBody')}</InfoPopover>
        </span>
        {error ? <span className="text-xs text-red-300">{error}</span> : null}
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        className="px-4"
        items={[
          { id: 'files', label: t('code.tabs.files') },
          { id: 'task', label: t('code.tabs.task') },
          { id: 'git', label: t('code.tabs.git') },
          { id: 'terminal', label: t('code.tabs.terminal') },
        ]}
      />

      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === 'files' ? (
          <div className="grid h-full min-h-0 grid-cols-[280px_1fr]">
            <aside className="flex min-h-0 flex-col border-r border-[var(--border)] bg-[var(--panel)]/40">
              <div className="space-y-2 border-b border-[var(--border)] p-3">
                <input
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  placeholder={t('code.filter')}
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--elevated)] px-2 py-1.5 text-sm outline-none"
                />
                <div className="flex gap-2">
                  <input
                    value={newFile}
                    onChange={(event) => setNewFile(event.target.value)}
                    placeholder="src/Note.tsx"
                    className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--elevated)] px-2 py-1.5 text-sm outline-none"
                  />
                  <Button onClick={() => void createFile()}>{t('code.newFile')}</Button>
                </div>
              </div>
              <div className="flex-1 overflow-auto p-2 font-mono text-xs">
                {files.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => void openFile(file.path)}
                    className={`block w-full truncate rounded px-2 py-1 text-left transition duration-150 ${
                      selectedPath === file.path ? 'bg-[var(--elevated)] text-[var(--fg)]' : 'text-[var(--muted)] hover:bg-[var(--elevated)]/50'
                    }`}
                  >
                    {file.path}
                  </button>
                ))}
              </div>
            </aside>
            <div className="flex min-h-0 min-w-0 flex-col">
              {openTabs.length > 0 ? (
                <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border)] bg-[var(--panel)]/40 px-2 py-1">
                  {openTabs.map((tab) => (
                    <div
                      key={tab}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs transition duration-150 ${
                        selectedPath === tab ? 'bg-[var(--elevated)] text-[var(--fg)]' : 'text-[var(--muted)] hover:bg-[var(--elevated)]/50'
                      }`}
                    >
                      <button type="button" className="max-w-[10rem] truncate" onClick={() => void openFile(tab)}>
                        {tab.split('/').pop()}
                      </button>
                      <button type="button" className="text-[var(--muted)] hover:text-[var(--fg)]" onClick={() => closeTab(tab)} aria-label="Close tab">
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="flex shrink-0 items-center justify-end gap-2 border-b border-[var(--border)] px-2 py-1">
                <Button
                  variant="primary"
                  disabled={!selectedPath || !dirty}
                  onClick={() => void saveFile()}
                >
                  {t('code.save', { defaultValue: 'Speichern' })}
                </Button>
              </div>
              <textarea
                value={fileContent}
                onChange={(event) => {
                  setFileContent(event.target.value)
                  setDirty(true)
                }}
                spellCheck={false}
                className="min-h-0 flex-1 resize-none bg-transparent p-4 font-mono text-xs text-[var(--fg)] outline-none"
              />
            </div>
          </div>
        ) : null}

        {tab === 'task' ? (
          <div className="grid h-full min-h-0 gap-4 overflow-auto p-4 lg:grid-cols-[1fr_1fr]">
            <div className="space-y-3">
              <textarea
                value={task}
                onChange={(event) => setTask(event.target.value)}
                rows={8}
                placeholder={t('code.task')}
                className="w-full resize-none rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
              />
              <label className="flex items-center gap-2 text-sm text-[var(--muted)]">
                <input type="checkbox" checked={allowCommit} onChange={(event) => setAllowCommit(event.target.checked)} />
                {t('code.allowCommit')}
              </label>
              <div className="flex gap-2">
                <Button variant="primary" disabled={running || !task.trim()} onClick={() => void runTask()}>
                  {t('code.run')}
                </Button>
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-3">
              <div className="mb-2 text-sm font-medium">{t('code.trace')}</div>
              <div className="space-y-2 overflow-auto font-mono text-xs text-[var(--muted)]">
                {running ? <div className="animate-pulse-soft text-[var(--accent)]">Running…</div> : null}
                {runResult?.steps.map((step, index) => (
                  <div key={`${step.action}-${index}`}>
                    [{step.ok ? 'ok' : 'err'}] {step.action}: {step.detail}
                  </div>
                )) ?? '—'}
                {runResult?.changes?.map((change) => (
                  <pre key={change.path} className="whitespace-pre-wrap pt-2 text-[var(--fg)]">
                    {change.path} +{change.added} -{change.removed}
                    {change.preview ? `\n${change.preview}` : ''}
                  </pre>
                ))}
                {runResult?.summary ? <div className="pt-2 text-[var(--fg)]">{runResult.summary}</div> : null}
              </div>
            </div>
          </div>
        ) : null}

        {tab === 'git' ? (
          <div className="h-full overflow-auto p-4">
            {!git?.available ? (
              <EmptyState
                title={t('empty.noGit')}
                actionLabel={t('empty.noGitCta')}
                onAction={() => void refreshGit()}
              />
            ) : (
              <div className="mx-auto grid max-w-4xl gap-4">
                <div className="text-sm text-[var(--muted)]">
                  {t('footer.branch')}: <span className="text-[var(--fg)]">{git.branch}</span>
                </div>
                <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)]">
                  {git.files.length === 0 ? (
                    <div className="px-3 py-4 text-sm text-[var(--muted)]">Working tree clean</div>
                  ) : (
                    git.files.map((file) => (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() => void showDiff(file.path)}
                        className="flex w-full items-center justify-between border-b border-[var(--border)] px-3 py-2 font-mono text-xs last:border-b-0 transition duration-150 hover:bg-[var(--elevated)]/40"
                      >
                        <span>{file.path}</span>
                        <span className="text-[var(--muted)]">{file.status}</span>
                      </button>
                    ))
                  )}
                </div>
                {selectedDiff ? (
                  <pre className="overflow-auto rounded-lg border border-[var(--border)] bg-[var(--panel)] p-3 font-mono text-xs text-[var(--muted)]">
                    {selectedDiff.diff || 'No diff'}
                  </pre>
                ) : null}
                <div className="flex gap-2">
                  <input
                    value={commitMessage}
                    onChange={(event) => setCommitMessage(event.target.value)}
                    placeholder={t('code.commitMessage')}
                    className="flex-1 rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
                  />
                  <Button onClick={() => void draftCommit()}>Draft</Button>
                  <Button
                    variant="primary"
                    onClick={() => {
                      void commit().then(() => setSelectedDiff(null))
                    }}
                  >
                    {t('code.commit')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {tab === 'terminal' ? (
          <div className="flex h-full flex-col gap-3 p-4">
            {pendingRisk ? (
              <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
                <span className="flex-1">Risk: {pendingRisk}</span>
                <Button variant="primary" onClick={() => void planAndExec(pendingRisk)}>
                  {t('code.approve')}
                </Button>
                <Button
                  variant="danger"
                  onClick={() => {
                    setPendingRisk(null)
                    setTerminalOut((prev) => `${prev}\nRejected.\n`)
                  }}
                >
                  {t('code.reject')}
                </Button>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {['pnpm test', 'pnpm run build', 'git status', 'npm install'].map((preset) => (
                <Button
                  key={preset}
                  variant="subtle"
                  className="font-mono text-xs"
                  onClick={() => {
                    setCommand(preset)
                    void (async () => {
                      setCommand(preset)
                      const plan = await runApi(
                        () =>
                          apiPost<{ command: string; risk: 'read' | 'test' | 'build' | 'install' }>('/code/plan', {
                            command: preset,
                          }),
                        (message) => {
                          setError(message)
                          toastError(message)
                        },
                      )
                      if (!plan) return
                      if (plan.risk === 'build' || plan.risk === 'install') {
                        setPendingRisk(plan.risk)
                        setTerminalOut(`Approval required for ${plan.risk}: ${plan.command}`)
                        return
                      }
                      const result = await runApi(
                        () =>
                          apiPost<{ stdout?: string; stderr?: string; exitCode: number; command: string }>(
                            '/code/exec',
                            { command: plan.command, confirmed: true },
                          ),
                        (message) => {
                          setError(message)
                          toastError(message)
                        },
                      )
                      if (!result) return
                      setTerminalOut(
                        `$ ${result.command}\n${result.stdout ?? ''}${result.stderr ?? ''}\nexit ${result.exitCode}\n`,
                      )
                    })()
                  }}
                >
                  {preset}
                </Button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                value={command}
                onChange={(event) => setCommand(event.target.value)}
                className="flex-1 rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 font-mono text-sm outline-none"
              />
              <Button variant="primary" onClick={() => void planAndExec()}>
                Run
              </Button>
              <Button onClick={() => setTerminalOut('')}>{t('code.clear')}</Button>
            </div>
            <pre className="min-h-0 flex-1 overflow-auto rounded-lg border border-[var(--border)] bg-[var(--panel)] p-3 font-mono text-xs text-[var(--muted)]">
              {terminalOut || '—'}
            </pre>
          </div>
        ) : null}
      </div>
    </div>
  )
}
