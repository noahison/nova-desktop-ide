import { Titlebar } from '@/components/shell/Titlebar'
import { Sidebar } from '@/components/shell/Sidebar'
import { Statusbar } from '@/components/shell/Statusbar'
import { CommandPalette } from '@/components/shell/CommandPalette'
import { ConnectionBanner } from '@/components/shell/ConnectionBanner'
import { SystemDictation } from '@/components/dictation/SystemDictation'
import { useAppStore } from '@/stores/app-store'
import { DashboardView } from '@/views/dashboard/DashboardView'
import { ChatView } from '@/views/chat/ChatView'
import { CodeView } from '@/views/code/CodeView'
import { ModelsView } from '@/views/models/ModelsView'
import { DictationView } from '@/views/dictation/DictationView'
import { KnowledgeView } from '@/views/knowledge/KnowledgeView'
import { PulseView } from '@/views/pulse/PulseView'
import { SettingsView } from '@/views/settings/SettingsView'
import { FirstRunView } from '@/views/first-run/FirstRunView'
import { needsHybridFirstRun } from '@/lib/first-run'

export function AppShell() {
  const { view, connectionState, inference, apiMode } = useAppStore()
  const blocked = connectionState === 'unreachable'
  const setup = inference?.setup as { prompt?: boolean } | undefined
  const awaitingInference = connectionState === 'connected' && apiMode !== 'demo' && !inference
  const firstRun =
    !blocked &&
    view !== 'settings' &&
    (awaitingInference ||
      needsHybridFirstRun({
        apiMode,
        mode: inference?.mode,
        modelPhase: inference?.modelPhase,
        setupPrompt: Boolean(setup?.prompt),
      }))

  return (
    <div className="flex h-full flex-col overflow-hidden" style={{ background: 'var(--surface-glow)' }}>
      <Titlebar />
      <ConnectionBanner />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="min-w-0 flex-1 overflow-hidden">
          {blocked ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center" data-testid="backend-blocked">
              <p className="max-w-md text-sm text-[var(--muted-strong)]">Backend nicht erreichbar. Wechsle in den Demo-Modus oder versuche es erneut.</p>
            </div>
          ) : null}
          {firstRun ? <FirstRunView /> : null}
          {!blocked && !firstRun && view === 'dashboard' ? <DashboardView /> : null}
          {!blocked && !firstRun && view === 'chat' ? <ChatView /> : null}
          {!blocked && !firstRun && view === 'code' ? <CodeView /> : null}
          {!blocked && !firstRun && view === 'models' ? <ModelsView /> : null}
          {!blocked && !firstRun && view === 'dictation' ? <DictationView /> : null}
          {!blocked && !firstRun && view === 'knowledge' ? <KnowledgeView /> : null}
          {!blocked && !firstRun && view === 'pulse' ? <PulseView /> : null}
          {!blocked && view === 'settings' ? <SettingsView /> : null}
        </main>
      </div>
      <Statusbar />
      <CommandPalette />
      {/* Global Ctrl+Space listener — must stay mounted on every view. */}
      <SystemDictation />
    </div>
  )
}
