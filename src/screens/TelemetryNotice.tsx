import { useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { noticeTelemetry } from '../api/settings'
import { followTelemetryStatus, telemetryStatus } from '../api/settings/telemetryState'
import { Banner } from '../components/Banner'
import { PRIVACY_URL } from '../lib/links'

/**
 * The one-time line about telemetry in Downloads, for an install that passed no first-run screen
 * (Umbrel's, whose addresses come from the environment) and one updated from a version without
 * telemetry: the first-run screens' line (`TelemetryNote`) with Got it, which keeps it dismissed for
 * every browser of the install. Shown only once the settings say it wasn't, so it never appears
 * under a screen already drawn, and not while both switches are off, when nothing is sent.
 */
export function TelemetryNotice() {
  const { t } = useTranslation()
  const status = useSyncExternalStore(followTelemetryStatus, telemetryStatus)
  const [dismissed, setDismissed] = useState(false)
  if (dismissed || !status || status.noticed || !(status.errors.on || status.usage.on)) return null
  const dismiss = () => {
    setDismissed(true)
    // A save that fails brings the line back on the next visit, which says it well enough.
    noticeTelemetry().catch(() => {})
  }
  return (
    <Banner tone="info" live={false} actionLabel={t('install.gotIt')} onAction={dismiss}>
      {t('telemetry.note')}{' '}
      <a className="text-link" href={PRIVACY_URL} target="_blank" rel="noreferrer">
        {t('telemetry.whatsSent')}
        <span className="sr-only"> {t('settings.opensInNewTab')}</span>
      </a>
    </Banner>
  )
}
