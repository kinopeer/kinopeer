import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  SettingsError,
  forgetLiveActivity,
  saveLiveActivity,
  testLiveActivity,
  type LiveActivityStatus,
  type ServerSettings,
} from '../api/settings'
import { unreachable } from '../api/qbittorrent'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { useToast } from '../components/Toast'
import { notifyLanguage } from '../i18n/language'
import { unreachableText } from '../lib/unreachable'
import { useSaves, type SaveOutcome } from '../lib/useSaves'
import { saveKey, saves } from '../logic/saves'
import { throttledText } from '../logic/throttledText'
import { captureUsage } from '../telemetry/usage'

/**
 * A save or a test that went through answers with the settings, which the client keeps as the page's
 * (`saved` in src/api/settings/client.ts), so Settings follows them without a callback.
 */
export interface LiveActivityFormProps {
  liveActivity: LiveActivityStatus
  /** The device was forgotten. */
  onTurnedOff: (settings: ServerSettings) => void
  /**
   * Notify! refused the test of `device`: the server keeps which of the two it refused, as for a
   * download's activity, while that device is still the one set up.
   */
  onRefused: (refused: 'token' | 'device', device: string | null) => void
}

type Request = 'device' | 'test' | 'off'

/** What a request sends: its kind, and the device set up as it's sent, which a test's refusal is for. */
interface Sent {
  kind: Request
  device: string | null
}

type Failure =
  | 'invalid'
  | 'bad-format'
  | 'token-rejected'
  | 'device-rejected'
  | 'rate-limited'
  | 'unreachable'
  | 'storage'
  | 'kinopeer'
  | 'failed'

/** Why a request failed, and with `rate-limited`, how long Apple holds new ones back. */
interface FormError {
  failure: Failure
  waitMs?: number
}

/** A failure as shown, with the request that failed, which names it. */
interface ShownError extends FormError {
  kind: Request
}

/** The device's requests (`useSaves`): one target, since they all change or use what the server keeps for it. */
const LIVE_ACTIVITY_SAVES = 'liveActivity'
const DEVICE = 'device'

const KNOWN_ERRORS = new Set<string | undefined>(['token-rejected', 'device-rejected', 'rate-limited', 'unreachable', 'storage'])

function formError(e: unknown, kind: Request): FormError {
  const code = e instanceof SettingsError ? e.code : undefined
  // No answer, or one without the server's code (a proxy's page): Kinopeer didn't answer.
  if (unreachableText(unreachable(e)) === 'kinopeer' || (e instanceof SettingsError && !code)) return { failure: 'kinopeer' }
  // Only the device's save checks an ID and a token: another request refused so is a failure of its own.
  if (code === 'invalid-key') return { failure: kind === 'device' ? 'invalid' : 'failed' }
  if (code === 'bad-request') return { failure: kind === 'device' ? 'bad-format' : 'failed' }
  // Only the server's SettingsError carries this code.
  if (code === 'rate-limited') return { failure: 'rate-limited', waitMs: (e as SettingsError).retryAfterMs }
  // Anything else, a failure in the page included, is the request's own.
  return { failure: KNOWN_ERRORS.has(code) ? (code as Failure) : 'failed' }
}

/**
 * Live Activities through Notify!, set up on the server: the device ID and token from Notify!'s app,
 * checked with Notify! as they're saved. Once set up it offers a test Live Activity, another device,
 * and turning it off. A request goes on when the sheet is closed: a toast then says how it went, and
 * the sheet opened again meanwhile opens at the step that sent it and shows it on its way.
 */
export function LiveActivityForm({ liveActivity, onTurnedOff, onRefused }: LiveActivityFormProps) {
  const { t, i18n } = useTranslation()
  const toast = useToast()
  // Opened while a device is being saved, the sheet starts at the form that sent it (with Cancel
  // only when there's a device to go back to).
  const [changing, setChanging] = useState(
    () => (saves.getSnapshot().get(saveKey(LIVE_ACTIVITY_SAVES, DEVICE)) as Sent | undefined)?.kind === 'device',
  )
  const editing = changing || liveActivity.device === null
  const [device, setDevice] = useState('')
  const [token, setToken] = useState('')
  const [error, setError] = useState<ShownError | null>(null)
  const language = notifyLanguage(i18n.resolvedLanguage)

  const goTo = (change: boolean) => {
    setChanging(change)
    setError(null)
  }

  /** What Settings learns from an outcome, whether or not the sheet is still there to show it. */
  const apply = ({ kind, device: tested }: Sent, outcome: SaveOutcome) => {
    if (outcome.ok) {
      if (kind === 'off') onTurnedOff(outcome.result as ServerSettings)
    } else {
      // Only a test is refused so: a save's refusals are its own codes.
      const { failure } = formError(outcome.error, kind)
      if (failure === 'token-rejected') onRefused('token', tested)
      if (failure === 'device-rejected') onRefused('device', tested)
    }
  }

  // Open, the sheet takes every outcome: what it moves to, or why it failed.
  const saving = useSaves<Sent>(LIVE_ACTIVITY_SAVES, (outcome, sent) => {
    const { kind } = sent
    apply(sent, outcome)
    if (!outcome.ok) setError({ ...formError(outcome.error, kind), kind })
    else if (kind === 'test') toast.show(t('liveActivity.testShown'), { icon: 'check' })
    else {
      // Saved or turned off: the step the settings are at, with nothing typed (Settings closes the
      // sheet once it's off).
      setDevice('')
      setToken('')
      goTo(false)
    }
    return true
  })
  // One request at a time, from this sheet or one opened before it.
  const busy = saving.pending(DEVICE)?.kind ?? null

  const run = async (sent: Sent, request: () => Promise<unknown>) => {
    const { kind } = sent
    setError(null)
    const settled = await saving.send(DEVICE, sent, request)
    // Counted in usage statistics whichever sheet shows the outcome, never the device or the token.
    if (settled?.ok && kind === 'device') captureUsage('notifications_set_up', { channel: 'live_activities' })
    // Closed meanwhile: Settings learns it, and a toast says it.
    if (!settled || settled.taken) return
    apply(sent, settled)
    if (!settled.ok) toast.show(errorText({ ...formError(settled.error, kind), kind }, true), { icon: 'alert' })
    else if (kind !== 'off') toast.show(t(kind === 'test' ? 'liveActivity.testShown' : 'liveActivity.saved'), { icon: 'check' })
  }

  const saveDevice = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void run({ kind: 'device', device: liveActivity.device }, () => saveLiveActivity(device.trim(), token.trim(), language))
  }

  /** What a failure says, in the sheet or, once it's closed, in a toast, which names what failed. */
  function errorText({ failure, waitMs, kind }: ShownError, named = false): string {
    if (failure === 'invalid') return t('liveActivity.invalid')
    if (failure === 'bad-format') return t('liveActivity.badFormat')
    if (failure === 'token-rejected') return t('liveActivity.tokenRejected')
    if (failure === 'device-rejected') return t('liveActivity.deviceRefused')
    if (failure === 'rate-limited') return throttledText(t, waitMs ?? 0, 'liveActivity.rateLimited')
    if (failure === 'unreachable') return t('liveActivity.unreachable')
    if (failure === 'storage') return t('keyForm.storage')
    if (failure === 'kinopeer') return t('noAnswer.qbittorrent_kinopeer')
    // A failure of its own says what failed: the save, the test or turning off.
    if (kind === 'test') return t(named ? 'liveActivity.testFailedNamed' : 'liveActivity.testFailed')
    if (kind === 'off') return t('liveActivity.turnOffFailed')
    return t(named ? 'liveActivity.failedNamed' : 'telegram.failed')
  }
  // The ID and token's refusals go under the token's field; the rest over the form.
  const fieldError = error?.failure === 'invalid' || error?.failure === 'bad-format' ? errorText(error) : undefined
  // A refused device is a warning, as the card and the refusal the server keeps show it.
  const banner = error && !fieldError ? <Banner tone={error.failure === 'device-rejected' ? 'warning' : 'error'}>{errorText(error)}</Banner> : null

  if (editing) {
    return (
      <form className="key-form" onSubmit={saveDevice}>
        <p className="t-body c2">{t('liveActivity.help')}</p>
        {banner}
        <Input
          label={t('liveActivity.deviceLabel')}
          name="notify-device-id"
          mono
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          value={device}
          onChange={(event) => {
            setDevice(event.target.value)
            if (fieldError) setError(null)
          }}
        />
        <Input
          label={t('liveActivity.tokenLabel')}
          name="notify-token"
          mono
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          value={token}
          onChange={(event) => {
            setToken(event.target.value)
            if (fieldError) setError(null)
          }}
          error={fieldError}
        />
        <p className="t-cap c3">{t('liveActivity.privacy')}</p>
        <div className="key-form-actions">
          <Button type="submit" size="lg" block loading={busy === 'device'}>
            {t('common.save')}
          </Button>
          {/* Turned off elsewhere meanwhile, there's no device to go back to. */}
          {changing && liveActivity.device !== null && (
            <Button type="button" variant="secondary" size="lg" block disabled={busy !== null} onClick={() => goTo(false)}>
              {t('common.cancel')}
            </Button>
          )}
        </div>
      </form>
    )
  }

  return (
    <div className="key-form">
      <p className="t-body c2">{t('liveActivity.connectedTo', { device: liveActivity.device })}</p>
      {error === null && liveActivity.refused === 'token' && <Banner tone="error">{t('liveActivity.tokenRejected')}</Banner>}
      {error === null && liveActivity.refused === 'device' && <Banner tone="warning">{t('liveActivity.deviceRefused')}</Banner>}
      {banner}
      <div className="key-form-actions">
        <Button
          size="lg"
          block
          loading={busy === 'test'}
          disabled={busy !== null && busy !== 'test'}
          onClick={() => void run({ kind: 'test', device: liveActivity.device }, () => testLiveActivity(language))}
        >
          {t('liveActivity.sendTest')}
        </Button>
        <Button variant="secondary" size="lg" block disabled={busy !== null} onClick={() => goTo(true)}>
          {t('liveActivity.changeDevice')}
        </Button>
        <Button
          variant="secondary"
          size="lg"
          block
          loading={busy === 'off'}
          disabled={busy !== null && busy !== 'off'}
          onClick={() => void run({ kind: 'off', device: liveActivity.device }, forgetLiveActivity)}
        >
          {t('telegram.turnOff')}
        </Button>
      </div>
    </div>
  )
}
