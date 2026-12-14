import { useState, type FormEvent } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { unreachable } from '../api/qbittorrent'
import { SettingsError, changeAllowedHosts, type AllowedHostsBody, type AllowedHostsStatus } from '../api/settings'
import { Button } from '../components/Button'
import { IconButton } from '../components/IconButton'
import { Input } from '../components/Input'
import { Sheet, SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { useFormatters } from '../lib/format'
import { unreachableText } from '../lib/unreachable'
import { useNow } from '../lib/useNow'
import { useSaves } from '../lib/useSaves'
import { ActionRow } from './ActionRow'

/** What a change of the allowed addresses failed with, as the translations name it. */
type ChangeFailure = 'invalid' | 'tooBroad' | 'alwaysAllowed' | 'inUse' | 'unreadable' | 'storage' | 'unreached' | 'failed'

function changeFailure(error: unknown): ChangeFailure {
  const code = error instanceof SettingsError ? error.code : undefined
  if (code === 'invalid-host') return 'invalid'
  if (code === 'too-broad') return 'tooBroad'
  if (code === 'always-allowed') return 'alwaysAllowed'
  if (code === 'in-use') return 'inUse'
  if (code === 'unreadable' || code === 'storage') return code
  return unreachableText(unreachable(error)) ? 'unreached' : 'failed'
}

/** The text of a failure: the server's storage and Kinopeer not answering say what they say elsewhere. */
function failureText(t: TFunction, failure: ChangeFailure): string {
  if (failure === 'storage') return t('keyForm.storage')
  if (failure === 'unreached') return t('common.qbtFailed', { context: 'kinopeer' })
  // The meaning Settings' other saves word so (Telegram's, Live Activity's).
  if (failure === 'failed') return t('telegram.failed')
  return t(`allowedHosts.${failure}`)
}

/**
 * Settings → Allowed addresses (#745): the names and domains Kinopeer's server answers at besides
 * the ones it always does, KINOPEER_ALLOWED_HOSTS's (shown, not changed) and the ones saved here,
 * and the names it refused lately, each offered with a button to allow it. One change at a time;
 * each answers with the server's settings, which the page keeps (`changeAllowedHosts`).
 */
export function AllowedHostsSettings({ hosts }: { hosts: AllowedHostsStatus }) {
  const { t } = useTranslation()
  const toast = useToast()
  const { since } = useFormatters()
  const now = useNow()
  const [busy, setBusy] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  /** Allows a refused name or removes a saved entry; a failure is a toast, as the row has no room for it. */
  const change = async (entry: string, body: AllowedHostsBody, done: 'allowed' | 'removed') => {
    if (busy !== null) return
    setBusy(entry)
    try {
      await changeAllowedHosts(body)
      toast.show(t(`allowedHosts.${done}`), { icon: 'check' })
    } catch (error) {
      toast.show(failureText(t, changeFailure(error)), { icon: 'alert' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      {hosts.refused.length > 0 && (
        <>
          <ul className="ks-card settings-rows" aria-label={t('allowedHosts.refusedLabel')}>
            {hosts.refused.map(({ name, at }) => (
              <li key={name} className="settings-row-static">
                <span className="settings-row-text">
                  <span className="t-mono allowed-hosts-name">{name}</span>
                  <span className="t-cap c3">{t('allowedHosts.refusedAt', { when: since(at, now) })}</span>
                </span>
                <Button
                  size="sm"
                  variant="tonal"
                  loading={busy === name}
                  disabled={busy !== null && busy !== name}
                  aria-label={t('allowedHosts.allowName', { name })}
                  onClick={() => void change(name, { add: name }, 'allowed')}
                >
                  {t('allowedHosts.allow')}
                </Button>
              </li>
            ))}
          </ul>
          <p className="t-cap c3 settings-hint">{t('allowedHosts.refusedHint')}</p>
        </>
      )}
      <ul className="ks-card settings-rows" aria-label={t('allowedHosts.title')}>
        {hosts.env.map((entry) => (
          <li key={`env:${entry}`} className="settings-row-static">
            <span className="settings-row-text">
              <span className="t-mono allowed-hosts-name">{entry}</span>
              <span className="t-cap c3">{t('allowedHosts.fromEnv')}</span>
            </span>
          </li>
        ))}
        {hosts.saved.map((entry) => (
          <li key={`saved:${entry}`} className="settings-row-static">
            <span className="settings-row-text">
              <span className="t-mono allowed-hosts-name">{entry}</span>
            </span>
            <IconButton
              icon="trash"
              label={t('allowedHosts.remove', { entry })}
              disabled={busy !== null}
              onClick={() => void change(entry, { remove: entry }, 'removed')}
            />
          </li>
        ))}
        <ActionRow icon="plus" label={t('allowedHosts.add')} hint={t('allowedHosts.addHint')} onClick={() => setAdding(true)} />
      </ul>
      <p className="t-cap c3 settings-hint">{t('allowedHosts.hint')}</p>
      <SheetPresence>
        <Sheet open={adding} onClose={() => setAdding(false)} title={t('allowedHosts.add')}>
          <AllowedHostForm
            onAdded={() => {
              setAdding(false)
              toast.show(t('allowedHosts.allowed'), { icon: 'check' })
            }}
          />
        </Sheet>
      </SheetPresence>
    </>
  )
}

/** The adds sent from the sheet (`useSaves`): one at a time, whichever sheet sent it. */
const ALLOWED_HOSTS_SAVES = 'allowed-hosts'
const ADD = 'add'

/**
 * The field that adds an address, saying in place why the server didn't take it. The add outlives
 * the sheet: one opened again shows it on its way and takes its outcome, and one that lands with no
 * sheet open is a toast.
 */
function AllowedHostForm({ onAdded }: { onAdded: () => void }) {
  const { t } = useTranslation()
  const toast = useToast()
  const [entry, setEntry] = useState('')
  const [failure, setFailure] = useState<ChangeFailure | null>(null)

  // Open, the sheet takes every add's outcome, with the address that add sent.
  const saving = useSaves<string>(ALLOWED_HOSTS_SAVES, (outcome, sent) => {
    if (outcome.ok) onAdded()
    else {
      setEntry(sent)
      setFailure(changeFailure(outcome.error))
    }
    return true
  })
  const sending = saving.pending(ADD)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFailure(null)
    const add = entry.trim()
    const settled = await saving.send(ADD, add, () => changeAllowedHosts({ add }))
    // Closed meanwhile: a toast says how it went.
    if (!settled || settled.taken) return
    if (settled.ok) toast.show(t('allowedHosts.allowed'), { icon: 'check' })
    else toast.show(failureText(t, changeFailure(settled.error)), { icon: 'alert' })
  }

  return (
    <form className="key-form" onSubmit={(event) => void handleSubmit(event)}>
      <Input
        label={t('allowedHosts.field')}
        name="allowed-host"
        mono
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        inputMode="url"
        required
        readOnly={sending !== undefined}
        value={sending ?? entry}
        onChange={(event) => {
          setEntry(event.target.value)
          setFailure(null)
        }}
        error={failure !== null && failureText(t, failure)}
        help={t('allowedHosts.fieldHelp')}
      />
      <div className="key-form-actions">
        <Button type="submit" size="lg" block loading={sending !== undefined}>
          {t('allowedHosts.allow')}
        </Button>
      </div>
    </form>
  )
}
