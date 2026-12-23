import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { QbittorrentError, unreachable } from '../api/qbittorrent'
import { UnauthorizedError } from '../api/qbittorrent/errors'
import { MIN_QBITTORRENT_PASSWORD_LENGTH, SettingsError, setQbittorrentPassword } from '../api/settings'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { failureOf } from '../api/connectionFailure'
import { failureText } from '../lib/failureText'
import { unreachableText } from '../lib/unreachable'
import { throttledText } from '../logic/throttledText'
import { updateSettings } from '../settings/settings'

export interface QbittorrentPasswordFormProps {
  /** qBittorrent's username, for the browser's password manager to file the new password under. */
  username?: string
  /**
   * The current password, when the page still holds the one just typed (onboarding, right after the
   * login): sent as it is, so the form doesn't ask for it again. Without it the server build asks.
   */
  knownCurrent?: string
  /** Under the button: onboarding's Skip. */
  secondary?: ReactNode
  /** qBittorrent took the password, and on the server Kinopeer keeps it as its login. */
  onChanged: () => void
  /**
   * qBittorrent took the password, but Kinopeer's server didn't keep it as its login (`not-kept`), or
   * qBittorrent refused the login it has (`login-rejected`): what the caller asks for next is the login.
   */
  onLoginNeeded: (why: 'not-kept' | 'login-rejected') => void
  /**
   * In the WebUI build, qBittorrent's session ended: checks it again, so qBittorrent's login shows,
   * where no poll would (onboarding's step). Without it the form says qBittorrent didn't take the
   * password, and the poll's own 403 brings the login back (Settings).
   */
  onSessionEnded?: () => void
}

type FormError =
  | 'no-current'
  | 'invalid'
  | 'stale'
  | 'too-short'
  | 'mismatch'
  | 'throttled'
  | 'no-saved-login'
  | 'auth-off'
  | 'unreachable'
  | 'not-taken'
  | 'failed'
  | null

/**
 * Sets qBittorrent's own Web UI password: on the server after the current one, which it checks
 * against the saved login's, in the WebUI build with the browser's session. Says under the fields
 * that the password changes in qBittorrent itself, for whatever else signs in to it.
 */
export function QbittorrentPasswordForm({ username, knownCurrent, secondary, onChanged, onLoginNeeded, onSessionEnded }: QbittorrentPasswordFormProps) {
  const { t } = useTranslation()
  const [current, setCurrent] = useState(knownCurrent ?? '')
  // The server build asks for the current password unless it was handed one, and asks after all when that one is refused.
  const [asksCurrent, setAsksCurrent] = useState(!__WEBUI__ && knownCurrent === undefined)
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<FormError>(null)
  // Who didn't answer, and why where Kinopeer's server could tell.
  const [noAnswer, setNoAnswer] = useState('')
  const [waitMs, setWaitMs] = useState(0)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    if (asksCurrent && !current) return setError('no-current')
    if (password.length < MIN_QBITTORRENT_PASSWORD_LENGTH) return setError('too-short')
    if (repeat !== password) return setError('mismatch')
    setSubmitting(true)
    setError(null)
    try {
      await setQbittorrentPassword(current, password)
      // Set here or in Settings, it's permanent: no login after it needs the offer (#800).
      updateSettings({ passwordOfferAnswered: true })
      onChanged()
    } catch (e) {
      setSubmitting(false)
      const code = e instanceof SettingsError ? e.code : undefined
      if (code === 'not-kept' || code === 'login-rejected') return onLoginNeeded(code)
      if (e instanceof UnauthorizedError && onSessionEnded) return onSessionEnded()
      setWaitMs(e instanceof SettingsError ? (e.retryAfterMs ?? 0) : 0)
      if (code === 'invalid-password') {
        // The password signed in with no longer works: the field comes, saying why.
        if (!asksCurrent) setCurrent('')
        setAsksCurrent(true)
        setError(asksCurrent ? 'invalid' : 'stale')
      }
      else if (code === 'too-short' || code === 'throttled' || code === 'no-saved-login' || code === 'auth-off' || code === 'not-taken') setError(code)
      else if (code === 'unreachable') {
        // The server reached no qBittorrent, and says why where it could tell.
        setNoAnswer(failureText(t, 'qbittorrent', failureOf(e)) ?? t('noAnswer.qbittorrent'))
        setError('unreachable')
      } else if (e instanceof SettingsError) {
        // No code: something in front of Kinopeer's server answered for it. Another code: a refusal this form has no words for.
        if (code === undefined) {
          setNoAnswer(t('noAnswer.qbittorrent_kinopeer'))
          setError('unreachable')
        } else setError('failed')
      } else {
        // Nothing answered, or in the WebUI build qBittorrent itself answered the page's call.
        const who = unreachableText(unreachable(e))
        if (who === undefined && e instanceof QbittorrentError) setError('not-taken')
        else {
          setNoAnswer(t('noAnswer.qbittorrent', { context: who }))
          setError('unreachable')
        }
      }
    }
  }

  const fieldChanged = () => {
    if (error === 'no-current' || error === 'invalid' || error === 'stale' || error === 'too-short' || error === 'mismatch') setError(null)
  }

  return (
    <form className="key-form" onSubmit={handleSubmit} noValidate>
      <p className="t-body c2">{t('qbtPassword.body')}</p>
      {(error === 'throttled' || ((error === 'invalid' || error === 'stale') && waitMs > 0)) && <Banner tone="error">{throttledText(t, waitMs)}</Banner>}
      {error === 'no-saved-login' && <Banner tone="error">{t('qbtPassword.noSavedLogin')}</Banner>}
      {error === 'auth-off' && <Banner tone="error">{t('qbtPassword.authOff')}</Banner>}
      {error === 'unreachable' && <Banner tone="error">{noAnswer}</Banner>}
      {error === 'not-taken' && <Banner tone="error">{t('qbtPassword.notTaken')}</Banner>}
      {error === 'failed' && <Banner tone="error">{t('qbtPassword.failed')}</Banner>}

      {/* For the browser's password manager: whose password this is. */}
      {username && <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />}
      {asksCurrent && (
        <Input
          label={t('qbtPassword.current')}
          name="current-password"
          type="password"
          autoComplete="current-password"
          required
          value={current}
          onChange={(event) => {
            setCurrent(event.target.value)
            fieldChanged()
          }}
          help={t('qbtPassword.currentHelp')}
          error={(error === 'no-current' && t('settings.currentPasswordMissing')) || (error === 'invalid' && t('signIn.invalid')) || (error === 'stale' && t('qbtPassword.stale'))}
        />
      )}
      <Input
        label={t('signIn.newPassword')}
        name="new-password"
        type="password"
        autoComplete="new-password"
        required
        value={password}
        onChange={(event) => {
          setPassword(event.target.value)
          fieldChanged()
        }}
        help={t('qbtPassword.lengthHelp', { count: MIN_QBITTORRENT_PASSWORD_LENGTH })}
        error={error === 'too-short' && t('qbtPassword.lengthHelp', { count: MIN_QBITTORRENT_PASSWORD_LENGTH })}
      />
      <Input
        label={t('signIn.repeatPassword')}
        name="repeat-password"
        type="password"
        autoComplete="new-password"
        required
        value={repeat}
        onChange={(event) => {
          setRepeat(event.target.value)
          fieldChanged()
        }}
        help={t('qbtPassword.everywhere')}
        error={error === 'mismatch' && t('signIn.mismatch')}
      />

      <div className="key-form-actions">
        <Button type="submit" size="lg" block loading={submitting}>
          {t('qbtPassword.set')}
        </Button>
        {secondary}
      </div>
    </form>
  )
}
