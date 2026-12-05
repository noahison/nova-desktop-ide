import {
  BookOpen,
  Cpu,
  HeartPulse,
  LayoutDashboard,
  MessageSquare,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  TerminalSquare,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/cn'
import { useAppStore } from '@/stores/app-store'
import type { AppView } from '@/types/nova'

const items: { id: AppView; icon: typeof LayoutDashboard; key: string }[] = [
  { id: 'dashboard', icon: LayoutDashboard, key: 'nav.dashboard' },
  { id: 'chat', icon: MessageSquare, key: 'nav.chat' },
  { id: 'code', icon: TerminalSquare, key: 'nav.code' },
  { id: 'models', icon: Cpu, key: 'nav.models' },
  { id: 'dictation', icon: Mic, key: 'nav.dictation' },
  { id: 'knowledge', icon: BookOpen, key: 'nav.knowledge' },
  { id: 'pulse', icon: HeartPulse, key: 'nav.pulse' },
  { id: 'settings', icon: Settings, key: 'nav.settings' },
]

export function Sidebar() {
  const { t } = useTranslation()
  const { view, setView, sidebarCollapsed, toggleSidebarCollapsed, narrowViewport } = useAppStore()

  return (
    <nav
      className="nova-sidebar flex shrink-0 flex-col border-r border-[var(--border)] bg-[var(--panel)]/70"
      data-collapsed={sidebarCollapsed ? 'true' : 'false'}
      data-user-expanded={!sidebarCollapsed && narrowViewport ? 'true' : 'false'}
      aria-label={t('nav.dashboard')}
    >
      <div className="flex items-center justify-between gap-1 border-b border-[var(--border)] p-2">
        {!sidebarCollapsed ? (
          <span className="truncate px-1 text-xs font-medium text-[var(--muted-strong)]">{t('app.name')}</span>
        ) : (
          <span className="sr-only">{t('app.name')}</span>
        )}
        <button
          type="button"
          onClick={toggleSidebarCollapsed}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] transition duration-150 hover:bg-[var(--elevated)] hover:text-[var(--fg)]"
          aria-label={sidebarCollapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
          title={sidebarCollapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
          data-testid="sidebar-toggle"
        >
          {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2">
        {items.map((item) => {
          const Icon = item.icon
          const active = view === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              className={cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors duration-150',
                active
                  ? 'bg-[var(--accent-soft)] text-[var(--fg)] ring-1 ring-[var(--accent)]/35'
                  : 'text-[var(--muted-strong)] hover:bg-[var(--elevated)] hover:text-[var(--fg)]',
                sidebarCollapsed && 'justify-center px-2',
              )}
              title={t(item.key)}
              aria-current={active ? 'page' : undefined}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed ? <span className="truncate">{t(item.key)}</span> : null}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
