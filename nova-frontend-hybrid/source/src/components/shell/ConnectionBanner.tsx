import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { useAppStore } from '@/stores/app-store'

export function ConnectionBanner() {
  const { t } = useTranslation()
  const { connectionState, retryConnection, switchToDemo } = useAppStore()

  if (connectionState !== 'unreachable') return null

  return (
    <div
      className="flex flex-wrap items-center gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-[var(--fg)]"
      role="alert"
      data-testid="backend-unreachable"
    >
      <span className="flex-1">{t('app.backendUnreachable')}</span>
      <Button className="h-8" variant="subtle" onClick={() => void retryConnection()}>
        {t('app.retry')}
      </Button>
      <Button className="h-8" variant="primary" onClick={switchToDemo} data-testid="switch-to-demo">
        {t('app.switchToDemo')}
      </Button>
    </div>
  )
}
