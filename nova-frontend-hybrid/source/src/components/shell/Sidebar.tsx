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
import type { CSSProperties, MouseEvent as ReactMouseEvent, Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { useSubtleMagnetHover } from '@/components/ui/useSubtleMagnetHover'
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
  const toggleMagnet = useSubtleMagnetHover()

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
          ref={toggleMagnet.ref as Ref<HTMLButtonElement>}
          onClick={toggleSidebarCollapsed}
          className={cn(
            toggleMagnet.className,
            'inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] transition duration-150 hover:bg-[var(--elevated)] hover:text-[var(--fg)]',
          )}
          style={toggleMagnet.style as CSSProperties}
          onMouseMove={(event: ReactMouseEvent<HTMLButtonElement>) => toggleMagnet.onMouseMove(event)}
          onMouseLeave={() => toggleMagnet.onMouseLeave()}
          aria-label={sidebarCollapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
          title={sidebarCollapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
          data-testid="sidebar-toggle"
        >
          {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2">
        {items.map((item) => (
          <SidebarNavItem
            key={item.id}
            item={item}
            active={view === item.id}
            collapsed={sidebarCollapsed}
            label={t(item.key)}
            onSelect={() => setView(item.id)}
          />
        ))}
      </div>
    </nav>
  )
}

function SidebarNavItem({
  item,
  active,
  collapsed,
  label,
  onSelect,
}: {
  item: (typeof items)[number]
  active: boolean
  collapsed: boolean
  label: string
  onSelect: () => void
}) {
  const Icon = item.icon
  const magnet = useSubtleMagnetHover()
  return (
    <button
      type="button"
      ref={magnet.ref as Ref<HTMLButtonElement>}
      onClick={onSelect}
      className={cn(
        magnet.className,
        'flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors duration-150',
        active
          ? 'bg-[var(--accent-soft)] text-[var(--fg)] ring-1 ring-[var(--accent)]/35'
          : 'text-[var(--muted-strong)] hover:bg-[var(--elevated)] hover:text-[var(--fg)]',
        collapsed && 'justify-center px-2',
      )}
      style={magnet.style as CSSProperties}
      onMouseMove={(event: ReactMouseEvent<HTMLButtonElement>) => magnet.onMouseMove(event)}
      onMouseLeave={() => magnet.onMouseLeave()}
      title={label}
      aria-current={active ? 'page' : undefined}
    >
      <Icon className="h-4 w-4 shrink-0" />
      {!collapsed ? <span className="truncate">{label}</span> : null}
    </button>
  )
}
