import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { noticeTelemetry } from '../api/settings'
import { followTelemetryStatus, telemetryStatus } from '../api/settings/telemetryState'
import { Banner } from '../components/Banner'
import { PRIVACY_URL } from '../lib/links'
import type { SettingsLocationState } from './SettingsScreen'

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
  if (!status || status.noticed || !(status.errors.on || status.usage.on)) return null
  // The store shows the install told for the rest of the visit at once, so the line goes from every
  // layout; a save that fails brings it back on the next visit, which says it well enough.
  const dismiss = () => void noticeTelemetry().catch(() => {})
  return (
    <Banner tone="info" live={false} actionLabel={t('install.gotIt')} onAction={dismiss}>
      {t('telemetry.note')}{' '}
      <Link className="text-link" to="/settings" state={{ privacy: true } satisfies SettingsLocationState}>
        {t('telemetry.privacySettings')}
      </Link>
      {' · '}
      <a className="text-link" href={PRIVACY_URL} target="_blank" rel="noreferrer">
        {t('telemetry.whatsSent')}
        <span className="sr-only"> {t('settings.opensInNewTab')}</span>
      </a>
    </Banner>
  )
}
