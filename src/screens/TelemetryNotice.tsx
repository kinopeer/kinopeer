import { useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { dismissTelemetry, noticeTelemetry } from '../api/settings'
import { followTelemetryStatus, telemetryStatus } from '../api/settings/telemetryState'
import { Banner } from '../components/Banner'
import { PRIVACY_URL } from '../lib/links'
import type { SettingsLocationState } from './SettingsScreen'

/**
 * The line about telemetry in Downloads, for an install that passed no first-run screen (Umbrel's,
 * whose addresses come from the environment) and one updated from a version without telemetry: the
 * first-run screens' line (`TelemetryNote`) with Got it. Shown, it tells the install, so the senders
 * may start (#679); it shows on each visit until Got it, which keeps it dismissed for every browser of
 * the install. Shown only once the settings say it wasn't dismissed, so it never appears under a
 * screen already drawn, and not while both switches are off, when nothing is sent.
 */
export function TelemetryNotice() {
  const { t } = useTranslation()
  const status = useSyncExternalStore(followTelemetryStatus, telemetryStatus)
  const shown = !!status && !status.dismissed && (status.errors.on || status.usage.on)
  useEffect(() => {
    // Asks nothing once the install was told, or this visit asked; one that fails says nothing, and
    // the next visit's line tells it again.
    if (shown) noticeTelemetry().catch(() => {})
  }, [shown])
  if (!shown) return null
  // The store shows it dismissed for the rest of the visit at once, so the line goes from every
  // layout; a save that fails brings it back on the next visit, which says it well enough.
  const dismiss = () => void dismissTelemetry().catch(() => {})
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
