import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { dismissTelemetry, noticeTelemetry } from '../api/settings'
import { followTelemetryStatus, telemetryStatus } from '../api/settings/telemetryState'
import { Button } from '../components/Button'
import { Sheet, SheetPresence } from '../components/Sheet'
import { PRIVACY_URL } from '../lib/links'
import type { SettingsLocationState } from './SettingsScreen'
import './TelemetryNotice.css'

/**
 * The sheet about telemetry over Downloads, for an install that passed no first-run screen (Umbrel's,
 * whose addresses come from the environment) and one updated from a version without telemetry: the
 * first-run screens' line (`TelemetryNote`) with Got it, once per install rather than a line kept on
 * the screen (#723). Shown, it tells the install, so the senders may start (#679); it shows on each
 * visit until it's closed, which keeps it dismissed for every browser of the install. Any way it
 * closes counts as Got it: the button, its close button, Escape, the backdrop, a drag down, and the
 * link to the switches (a click that opens them in another tab too: they were reached). Shown only
 * once the settings say it wasn't dismissed, which the app knows before Downloads opens on a first
 * visit (on a later one, or where that answer failed, it opens over the drawn list), and not while both switches
 * are off, when nothing is sent.
 */
export function TelemetryNotice() {
  const { t } = useTranslation()
  const status = useSyncExternalStore(followTelemetryStatus, telemetryStatus)
  const gotIt = useRef<HTMLButtonElement>(null)
  const shown = !!status && !status.dismissed && (status.errors.on || status.usage.on)
  useEffect(() => {
    // Asks nothing once the install was told, or this visit asked; one that fails says nothing, and
    // the next visit's sheet tells it again.
    if (shown) noticeTelemetry().catch(() => {})
  }, [shown])
  // The store shows it dismissed for the rest of the visit at once, so the sheet closes in every
  // layout; a save that fails brings it back on the next visit, which says it well enough.
  const dismiss = () => void dismissTelemetry().catch(() => {})
  // Dismissed, it slides out on a phone before it goes.
  return (
    <SheetPresence>
      {shown && (
        <Sheet
          open
          onClose={dismiss}
          title={t('telemetry.title')}
          // It opens by itself, so a stray Enter answers it rather than following the first link.
          initialFocus={gotIt}
          footer={
            <Button ref={gotIt} variant="primary" size="lg" block onClick={dismiss}>
              {t('install.gotIt')}
            </Button>
          }
        >
          <div className="telemetry-notice">
            <p className="t-body">{t('telemetry.note')}</p>
            <p className="t-body telemetry-notice-links">
              <Link
                className="text-link"
                to="/settings"
                state={{ privacy: true } satisfies SettingsLocationState}
                onClick={dismiss}
              >
                {t('telemetry.privacySettings')}
              </Link>
              <a className="text-link" href={PRIVACY_URL} target="_blank" rel="noreferrer">
                {t('telemetry.whatsSent')}
                <span className="sr-only"> {t('settings.opensInNewTab')}</span>
              </a>
            </p>
          </div>
        </Sheet>
      )}
    </SheetPresence>
  )
}
