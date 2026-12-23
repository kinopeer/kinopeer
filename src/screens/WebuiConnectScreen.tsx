import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { QbittorrentError, type Unreachable } from '../api/qbittorrent'
import { logIn } from '../api/qbittorrent/webui'
import { dismissTelemetry } from '../api/settings'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { Preferences } from './Preferences'
import { TelemetryNote } from './TelemetryNote'
import { UnreachableState } from './UnreachableState'
import { UnsupportedQbittorrent } from './UnsupportedQbittorrent'

export interface WebuiConnectScreenProps {
  /**
   * Who didn't answer the session check: shown in place of the form, with Retry. Always qBittorrent
   * here, and with no cause, which only Kinopeer's bridge can tell.
   */
  unreachable?: Unreachable
  /** The version of a qBittorrent older than the WebUI build works with: said in place of the form. */
  unsupported?: string
  /** Checks the session again: Retry. */
  onRetry: () => void
  /** A login went through, with what was typed for it: the app checks the session again and may offer to set a permanent password (#800). */
  onSignedIn: (username: string, password: string) => void
}

/**
 * The WebUI build's connect screen, where qBittorrent itself serves Kinopeer: its own login, which
 * the browser keeps a session of (`logIn`), and nothing about an address or Kinopeer's server, which
 * this build has none of. Shown again when qBittorrent's session ends (an hour unused by default).
 */
export function WebuiConnectScreen({ unreachable, unsupported, onRetry, onSignedIn }: WebuiConnectScreenProps) {
  const notice =
    unsupported !== undefined ? (
      <UnsupportedQbittorrent version={unsupported} onRetry={onRetry} />
    ) : (
      unreachable && <UnreachableState unreachable={unreachable} onRetry={onRetry} texts="connect" />
    )
  return (
    <main className="screen connect">
      {notice ? <section className="connect-form connect-unreachable">{notice}</section> : <QbittorrentSignInForm onSignedIn={onSignedIn} />}
      <Preferences />
      <TelemetryNote />
    </main>
  )
}

/** Why qBittorrent didn't let the browser in: the login, the address banned, no answer, or another refusal. */
type FormError = 'invalid' | 'banned' | 'unreachable' | 'failed' | null

/**
 * qBittorrent's login, sent from the browser: a real form with a username and a current password,
 * so the browser's password manager offers and saves them.
 */
function QbittorrentSignInForm({ onSignedIn }: { onSignedIn: (username: string, password: string) => void }) {
  const { t } = useTranslation()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<FormError>(null)
  // The last login's password was refused, perhaps qBittorrent's temporary one from before a restart
  // (#830): apart from `error`, which goes as the fields change, so the form doesn't jump under the typing.
  const [refused, setRefused] = useState(false)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    // `loading` doesn't stop Enter in a field.
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const result = await logIn(username, password)
      if (result === 'ok') {
        // Signed in under the line about telemetry: the install has been told, so Downloads needs no line about it (`dismissTelemetry`).
        dismissTelemetry().catch(() => {})
        return onSignedIn(username, password)
      }
      setError(result)
      setRefused(result === 'invalid')
    } catch (e) {
      // qBittorrent refusing in some other way, else nothing answered (fetch's TypeError, or the login's time limit).
      setError(e instanceof QbittorrentError ? 'failed' : 'unreachable')
      setRefused(false)
    }
    setSubmitting(false)
  }

  const clearLoginError = () => {
    if (error === 'invalid') setError(null)
  }

  return (
    <form className="connect-form" onSubmit={handleSubmit}>
      <div className="connect-intro">
        <h1 className="t-h1">{t('webui.signInTitle')}</h1>
        <p className="t-body c2">{t('webui.signInBody')}</p>
      </div>

      {refused && <Banner tone="info">{t('webui.temporaryPassword')}</Banner>}
      {error === 'banned' && <Banner tone="error">{t('connect.banned')}</Banner>}
      {error === 'unreachable' && (
        <Banner tone="error" title={t('noAnswer.qbittorrent')}>
          {t('connect.unreachableBody')}
        </Banner>
      )}
      {error === 'failed' && <Banner tone="error">{t('webui.signInFailed')}</Banner>}

      <div className="connect-fields">
        <Input
          label={t('connect.username')}
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          value={username}
          onChange={(e) => {
            setUsername(e.target.value)
            clearLoginError()
          }}
          error={error === 'invalid'}
        />
        <Input
          label={t('connect.password')}
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            clearLoginError()
          }}
          error={error === 'invalid' && t('connect.invalidCredentials')}
        />
      </div>

      <Button type="submit" size="lg" block loading={submitting}>
        {t('signIn.submit')}
      </Button>
    </form>
  )
}
