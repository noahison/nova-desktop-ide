import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiPost } from '@/lib/api'
import { cn } from '@/lib/cn'
import { pickDirectory } from '@/lib/electron-bridge'
import { useAppStore } from '@/stores/app-store'
import type { AppView, SettingsCategory } from '@/types/nova'

type CommandKind = 'Navigation' | 'Settings' | 'Action' | 'Tool'

interface CommandItem {
  id: string
  label: string
  kind: CommandKind
  subtitle?: string
  shortcut?: string
  keywords?: string
  run: () => void
}

export function CommandPalette() {
  const { t } = useTranslation()
  const {
    commandOpen,
    setCommandOpen,
    setView,
    setSettingsCategory,
    setHarnessMode,
    setDraftChatPrompt,
    setPendingChatId,
    setWorkspaceRoot,
  } = useAppStore()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  const commands = useMemo<CommandItem[]>(() => {
    const views: { id: AppView; label: string; subtitle: string; shortcut?: string }[] = [
      { id: 'dashboard', label: t('nav.dashboard'), subtitle: t('command.sub.dashboard'), shortcut: 'G D' },
      { id: 'chat', label: t('nav.chat'), subtitle: t('command.sub.chat'), shortcut: 'G C' },
      { id: 'code', label: t('nav.code'), subtitle: t('command.sub.code'), shortcut: 'G E' },
      { id: 'models', label: t('nav.models'), subtitle: t('command.sub.models'), shortcut: 'G M' },
      { id: 'dictation', label: t('nav.dictation'), subtitle: t('command.sub.dictation') },
      { id: 'knowledge', label: t('nav.knowledge'), subtitle: t('command.sub.knowledge'), shortcut: 'G K' },
      { id: 'pulse', label: t('nav.pulse'), subtitle: t('command.sub.pulse') },
      { id: 'settings', label: t('nav.settings'), subtitle: t('command.sub.settings'), shortcut: 'G ,' },
    ]
    const settings: { id: SettingsCategory; label: string; subtitle: string }[] = [
      { id: 'general', label: t('settings.general'), subtitle: t('command.sub.settingsGeneral') },
      { id: 'appearance', label: t('settings.appearance'), subtitle: t('command.sub.settingsAppearance') },
      { id: 'agents', label: t('settings.agents'), subtitle: t('command.sub.settingsAgents') },
      { id: 'models', label: t('settings.models'), subtitle: t('command.sub.settingsModels') },
      { id: 'dictation', label: t('settings.dictation'), subtitle: t('command.sub.settingsDictation') },
      { id: 'git', label: t('settings.git'), subtitle: t('command.sub.settingsGit') },
      { id: 'browser', label: t('settings.browser'), subtitle: t('command.sub.settingsBrowser') },
      { id: 'rag', label: t('settings.rag'), subtitle: t('command.sub.settingsRag') },
      { id: 'security', label: t('settings.security'), subtitle: t('command.sub.settingsSecurity') },
      { id: 'about', label: t('settings.about'), subtitle: t('command.sub.settingsAbout') },
    ]
    const navigation = views.map((view) => ({
      id: `view-${view.id}`,
      label: view.label,
      kind: 'Navigation' as const,
      subtitle: view.subtitle,
      shortcut: view.shortcut,
      keywords: `nav view ${view.id}`,
      run: () => setView(view.id),
    }))
    const settingsItems = settings.map((category) => ({
      id: `settings-${category.id}`,
      label: category.label,
      kind: 'Settings' as const,
      subtitle: category.subtitle,
      keywords: `settings ${category.id}`,
      run: () => {
        setView('settings')
        setSettingsCategory(category.id)
      },
    }))
    const actions: CommandItem[] = [
      {
        id: 'action-new-chat',
        label: t('chat.new'),
        kind: 'Action',
        subtitle: t('command.sub.newChat'),
        shortcut: 'Ctrl+N',
        keywords: 'new chat neu',
        run: () => {
          void (async () => {
            const chat = await apiPost<{ id: string }>('/chats', {})
            setPendingChatId(chat.id)
            setDraftChatPrompt('')
            setView('chat')
          })()
        },
      },
      {
        id: 'action-open-folder',
        label: t('code.openFolder'),
        kind: 'Tool',
        subtitle: t('command.sub.openFolder'),
        shortcut: 'Ctrl+O',
        keywords: 'folder workspace ordner',
        run: () => {
          void (async () => {
            const path = await pickDirectory()
            if (!path) {
              setView('code')
              return
            }
            const saved = await apiPost<{ root: string }>('/code/workspace', { root: path, confirmed: true })
            setWorkspaceRoot(saved.root)
            setView('code')
          })()
        },
      },
      {
        id: 'harness-plan',
        label: t('chat.planMode'),
        kind: 'Action',
        subtitle: t('command.sub.planMode'),
        run: () => {
          setHarnessMode('Plan Mode')
          setView('chat')
        },
      },
      {
        id: 'harness-consensus',
        label: t('chat.consensus'),
        kind: 'Action',
        subtitle: t('command.sub.consensus'),
        run: () => {
          setHarnessMode('Consensus')
          setView('chat')
        },
      },
    ]
    // Actions/tools first so the empty palette isn't a wall of identical "Navigation" rows.
    return [...actions, ...navigation, ...settingsItems]
  }, [setDraftChatPrompt, setHarnessMode, setPendingChatId, setSettingsCategory, setView, setWorkspaceRoot, t])

  const filtered = commands.filter((item) => {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return [item.label, item.subtitle, item.kind, item.keywords, item.shortcut]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q)
  })

  useEffect(() => {
    if (!commandOpen) {
      setQuery('')
      setActive(0)
    }
  }, [commandOpen])

  useEffect(() => {
    setActive(0)
  }, [query])

  if (!commandOpen) return null

  function run(item: CommandItem) {
    item.run()
    setCommandOpen(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-6 pt-[12vh] backdrop-blur-sm" onClick={() => setCommandOpen(false)}>
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--panel)] shadow-2xl fade-in"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="border-b border-[var(--border)] px-4 py-3">
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setActive((i) => Math.min(i + 1, Math.max(filtered.length - 1, 0)))
              } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                setActive((i) => Math.max(i - 1, 0))
              } else if (event.key === 'Enter' && filtered[active]) {
                run(filtered[active])
              }
            }}
            placeholder={t('app.commandHint')}
            className="w-full bg-transparent text-sm outline-none placeholder:text-[var(--muted)]"
          />
        </div>
        <div className="max-h-80 overflow-auto p-2">
          {filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-sm text-[var(--muted)]">—</div>
          ) : (
            filtered.map((item, index) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActive(index)}
                onClick={() => run(item)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left transition-colors duration-150',
                  index === active ? 'bg-[var(--elevated)] text-[var(--fg)]' : 'text-[var(--muted)]',
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-[var(--fg)]">{item.label}</span>
                  {item.subtitle ? (
                    <span className="mt-0.5 block truncate text-[11px] text-[var(--muted)]">{item.subtitle}</span>
                  ) : null}
                </span>
                <span className="shrink-0 text-[10px] uppercase tracking-wide text-[var(--muted)]/80">{item.kind}</span>
                {item.shortcut ? (
                  <kbd className="shrink-0 rounded border border-[var(--border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--muted)]">
                    {item.shortcut}
                  </kbd>
                ) : (
                  <span className="w-10 shrink-0" />
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
