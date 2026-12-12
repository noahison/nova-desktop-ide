import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiGet } from '@/lib/api'

interface LicensePackageRef {
  name: string
  version: string
  license: string
  source: string
}

interface LicenseNotice {
  product: string
  appLicense: string
  generated: string | null
  inventoryAvailable: boolean
  inventoryFile: string
  counts: Record<string, number>
  copyleft: LicensePackageRef[]
  dual: LicensePackageRef[]
  unknown: LicensePackageRef[]
  bundled: { name: string; license: string }[]
}

export function AboutNotice() {
  const { t } = useTranslation()
  const [notice, setNotice] = useState<LicenseNotice | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    void apiGet<LicenseNotice>('/licenses')
      .then((next) => {
        if (!cancelled) setNotice(next)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const counts = notice
    ? Object.entries(notice.counts)
        .map(([name, count]) => `${name} ${count}`)
        .join(' · ')
    : ''

  return (
    <div className="space-y-3 text-sm text-[var(--muted-strong)]" data-testid="about-nova">
      <p className="text-[var(--fg)]">{t('about.lead')}</p>
      <p>{t('about.local')}</p>
      <p>{t('about.network')}</p>
      <p>{t('about.models')}</p>
      <p>
        {t('about.appLicense')}{' '}
        {notice?.inventoryAvailable
          ? t('about.inventory', { date: notice.generated ?? '', counts, file: notice.inventoryFile })
          : failed
            ? t('about.inventoryMissing')
            : t('about.inventoryLoading')}
      </p>
      {notice && notice.copyleft.length === 0 ? <p>{t('about.noCopyleft')}</p> : null}
      {notice && notice.copyleft.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5">
          {notice.copyleft.map((item) => (
            <li key={`${item.source}-${item.name}-${item.version}`}>
              {item.name}@{item.version} — {item.license} ({item.source})
            </li>
          ))}
        </ul>
      ) : null}
      {notice && notice.dual.length > 0 ? (
        <div>
          <p>{t('about.dual')}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {notice.dual.map((item) => (
              <li key={`${item.source}-${item.name}-${item.version}`}>
                {item.name}@{item.version} — {item.license}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {notice && notice.bundled.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5">
          {notice.bundled.map((item) => (
            <li key={item.name}>
              {item.name}: {item.license}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
