import { useTranslation } from 'react-i18next'
import { PRIVACY_URL } from '../lib/links'

/**
 * The line that tells a new install about telemetry (#641), with a link to what's sent, on the
 * screens a first run passes: Kinopeer's sign-in and set-up, the connect screen, and qBittorrent's
 * login in the WebUI build. No step or screen of its own: Settings has the switches.
 */
export function TelemetryNote() {
  const { t } = useTranslation()
  return (
    <p className="t-cap c3 telemetry-note">
      {t('telemetry.note')}{' '}
      <a className="text-link" href={PRIVACY_URL} target="_blank" rel="noreferrer">
        {t('telemetry.whatsSent')}
        <span className="sr-only"> {t('settings.opensInNewTab')}</span>
      </a>
    </p>
  )
}
