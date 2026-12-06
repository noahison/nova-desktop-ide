import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Tabs } from '@/components/ui/Tabs'
import { apiDelete, apiGet, apiPost, isDemoApi, runApi } from '@/lib/api'
import { pickDirectory } from '@/lib/electron-bridge'
import { useToast } from '@/lib/toast'
import { useAppStore } from '@/stores/app-store'
import type { DocumentItem, PromptItem, PublicConfig } from '@/types/nova'

type KnowledgeTab = 'hub' | 'prompts' | 'skills' | 'policies'

type IndexState = {
  state: string
  files?: number
  chunks?: number
  message?: string
  progress?: number
}

export function KnowledgeView() {
  const { t } = useTranslation()
  const { toast, toastError } = useToast()
  const { workspaceRoot, setWorkspaceRoot, inference } = useAppStore()
  const [tab, setTab] = useState<KnowledgeTab>('hub')
  const [docs, setDocs] = useState<DocumentItem[]>([])
  const [prompts, setPrompts] = useState<PromptItem[]>([])
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [search, setSearch] = useState('')
  const [memoryHits, setMemoryHits] = useState<{ title: string; content: string; kind: string }[]>([])
  const [promptName, setPromptName] = useState('')
  const [promptBody, setPromptBody] = useState('')
  const [audit, setAudit] = useState<unknown[]>([])
  const [skills, setSkills] = useState<unknown[]>([])
  const [indexState, setIndexState] = useState<IndexState | null>(null)
  const [configModel, setConfigModel] = useState<string | null>(null)

  async function reload() {
    setDocs((await runApi(() => apiGet<DocumentItem[]>('/documents'))) ?? [])
    setPrompts((await runApi(() => apiGet<PromptItem[]>('/prompts'))) ?? [])
    setAudit((await runApi(() => apiGet<unknown[]>('/audit'))) ?? [])
    setSkills((await runApi(() => apiGet<unknown[]>('/skills/quarantine'))) ?? [])
    setIndexState(await runApi(() => apiGet<IndexState>('/code/index')))
    const config = await runApi(() => apiGet<PublicConfig>('/config'))
    if (config?.model) setConfigModel(config.model)
  }

  useEffect(() => {
    void reload()
    const onIndex = () => {
      void reload()
    }
    window.addEventListener('nova-demo-index', onIndex)
    return () => window.removeEventListener('nova-demo-index', onIndex)
  }, [])

  async function addDocument() {
    if (!title.trim() || !content.trim()) return
    const created = await runApi(
      () =>
        apiPost('/documents', {
          collection: 'notes',
          title: title.trim(),
          content: content.trim(),
        }),
      (message) => toastError(message),
    )
    if (created === null) return
    setTitle('')
    setContent('')
    await reload()
  }

  async function runSearch() {
    const query = encodeURIComponent(search)
    const [documents, memory] = await Promise.all([
      runApi(
        () => apiGet<{ title: string; content: string }[]>(`/documents?q=${query}`),
        (message) => toastError(message),
      ),
      runApi(
        () => apiGet<{ title: string; content: string; kind: string }[]>(`/memory?q=${query}`),
        (message) => toastError(message),
      ),
    ])
    const docHits = (documents ?? []).map((item) => ({ ...item, kind: 'document' }))
    setMemoryHits([...docHits, ...(memory ?? [])])
  }

  async function savePrompt() {
    if (!promptName.trim() || !promptBody.trim()) return
    const saved = await runApi(
      () => apiPost('/prompts', { name: promptName.trim(), body: promptBody.trim() }),
      (message) => toastError(message),
    )
    if (saved === null) return
    setPromptName('')
    setPromptBody('')
    await reload()
  }

  async function reindex() {
    let root = workspaceRoot
    if (!root) {
      if (isDemoApi()) {
        root = '/Users/demo/nova-project'
      } else {
        root = await pickDirectory()
      }
    }
    if (!root) {
      toastError(t('empty.noFolder'))
      return
    }
    const saved = await runApi(
      () => apiPost<{ root: string }>('/code/workspace', { root, confirmed: true }),
      (message) => toastError(message),
    )
    if (!saved) return
    setWorkspaceRoot(saved.root)
    toast(t('knowledge.reindexStarted'))
    await reload()
  }

  function indexBarWidth(state: IndexState): number {
    if (typeof state.progress === 'number') return state.progress
    if (state.state === 'ready') return 100
    if (state.state === 'indexing') return 55
    if (state.state === 'error') return 100
    return 8
  }

  async function testPrompt(prompt: PromptItem) {
    const version = prompt.versions?.[0]?.version ?? 1
    const model =
      configModel ||
      inference?.byok?.model ||
      inference?.model ||
      (isDemoApi() ? 'qwen2.5-3b-instruct-q4_k_m' : null)
    if (!model) {
      toastError(t('knowledge.needModel'))
      return
    }
    const result = await runApi(
      () =>
        apiPost<{ answer: string }>('/prompts/test', {
          id: prompt.id,
          version,
          input: 'Summarize this prompt.',
          model,
        }),
      (message) => toastError(message),
    )
    if (result?.answer) toast(result.answer.slice(0, 80))
  }

  return (
    <div className="flex h-full flex-col fade-in">
      <Tabs
        value={tab}
        onChange={setTab}
        className="px-4 pt-2"
        items={[
          { id: 'hub', label: t('knowledge.hub') },
          { id: 'prompts', label: t('knowledge.prompts') },
          { id: 'skills', label: t('knowledge.skills') },
          { id: 'policies', label: t('knowledge.policies') },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {tab === 'hub' ? (
          <div className="mx-auto grid max-w-5xl gap-4 lg:grid-cols-[1fr_1fr]">
            <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Title"
                className="w-full rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
              />
              <textarea
                value={content}
                onChange={(event) => setContent(event.target.value)}
                rows={6}
                placeholder="Markdown / text / notes"
                className="w-full resize-none rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
              />
              <Button variant="primary" onClick={() => void addDocument()}>
                {t('knowledge.add')}
              </Button>
              <div className="border-t border-[var(--border)] pt-3">
                <div className="mb-2 text-xs text-[var(--muted)]">{t('knowledge.search')}</div>
                <div className="flex gap-2">
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    className="flex-1 rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
                  />
                  <Button onClick={() => void runSearch()}>Search</Button>
                </div>
                <div className="mt-3 space-y-2 text-xs text-[var(--muted)]">
                  {memoryHits.map((hit, index) => (
                    <div key={`${hit.title}-${index}`} className="rounded border border-[var(--border)] p-2">
                      <div className="font-medium text-[var(--fg)]">{hit.title}</div>
                      <div>{hit.content}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="space-y-3">
              {indexState ? (
                <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
                  <div className="mb-2 flex items-center justify-between text-sm">
                    <span>Index: {indexState.state}</span>
                    <span className="text-xs text-[var(--muted)]">
                      {indexState.files ?? 0} files · {indexState.chunks ?? 0} chunks
                    </span>
                  </div>
                  {indexState.message ? (
                    <div className="mb-2 text-xs text-[var(--muted)]">{indexState.message}</div>
                  ) : null}
                  <div className="h-2 overflow-hidden rounded-full bg-[var(--elevated)]">
                    <div
                      className={`h-full transition-all duration-150 ${
                        indexState.state === 'error' ? 'bg-red-400' : 'bg-[var(--accent)]'
                      }`}
                      style={{ width: `${indexBarWidth(indexState)}%` }}
                    />
                  </div>
                  <Button className="mt-3" onClick={() => void reindex()}>
                    Re-index
                  </Button>
                </div>
              ) : null}
              <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)]">
                {docs.length === 0 ? (
                  <EmptyState title={t('empty.noDocs')} actionLabel={t('empty.noDocsCta')} onAction={() => setTab('hub')} />
                ) : (
                  docs.map((doc) => (
                    <div key={doc.id} className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-4 py-3 last:border-b-0">
                      <div>
                        <div className="text-sm font-medium">{doc.title}</div>
                        <div className="mt-1 text-xs text-[var(--muted)]">{doc.collection}</div>
                        <div className="mt-2 line-clamp-3 text-xs text-[var(--muted)]">{doc.content}</div>
                      </div>
                      <Button
                        variant="danger"
                        onClick={() =>
                          void runApi(() => apiDelete('/documents', { id: doc.id }), toastError).then((ok) => {
                            if (ok !== null) void reload()
                          })
                        }
                      >
                        Delete
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : null}

        {tab === 'prompts' ? (
          <div className="mx-auto grid max-w-5xl gap-4 lg:grid-cols-[1fr_1fr]">
            <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <input
                value={promptName}
                onChange={(event) => setPromptName(event.target.value)}
                placeholder="Prompt name"
                className="w-full rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
              />
              <textarea
                value={promptBody}
                onChange={(event) => setPromptBody(event.target.value)}
                rows={8}
                className="w-full resize-none rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
              />
              <Button variant="primary" onClick={() => void savePrompt()}>
                Save version
              </Button>
            </div>
            <div className="space-y-2">
              {prompts.map((prompt) => (
                <div key={prompt.id} className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
                  <div className="font-medium">{prompt.name}</div>
                  <div className="mt-2 text-xs text-[var(--muted)]">
                    Versions: {prompt.versions?.length ?? 1}
                  </div>
                  <Button className="mt-3" onClick={() => void testPrompt(prompt)}>
                    Test
                  </Button>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {tab === 'skills' ? (
          <div className="mx-auto max-w-3xl rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4 text-sm text-[var(--muted)]">
            {skills.length === 0 ? 'No quarantined skills.' : JSON.stringify(skills, null, 2)}
          </div>
        ) : null}

        {tab === 'policies' ? (
          <div className="mx-auto max-w-3xl space-y-3">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4 text-sm">
              <div>• Always ask before deleting files</div>
              <div className="mt-1">• No external network calls without approval</div>
              <div className="mt-1">• Terminal installs require explicit risk acknowledgement</div>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <div className="mb-2 text-sm font-medium">{t('knowledge.audit')}</div>
              <pre className="overflow-auto text-xs text-[var(--muted)]">
                {audit.length ? JSON.stringify(audit, null, 2) : 'No audit entries.'}
              </pre>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
