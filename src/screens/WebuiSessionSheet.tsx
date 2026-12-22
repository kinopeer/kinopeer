import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getWebuiSessionTimeout, setWebuiSessionTimeout } from '../api/qbittorrent/webui'
import { Banner } from '../components/Banner'
import { Segmented } from '../components/Segmented'
import { Sheet, SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { qbtFailedText } from '../lib/unreachable'
import { useRequest } from '../lib/useRequest'
import { useSaves } from '../lib/useSaves'
import { SESSION_CHOICES, sessionChoice, sessionLength, type SessionChoice } from '../logic/sessionLength'

const SESSION_SAVES = 'sessionTimeout'
const QBITTORRENT = 'qbittorrent'

export interface WebuiSessionSheetProps {
  open: boolean
  onClose: () => void
}

/**
 * Settings → Sign-in's Stay signed in in the WebUI build (#802): how long qBittorrent keeps a browser
 * signed in without a request, for every browser and program that signs in to it. Loaded when it
 * opens; a choice is sent at once through Settings' saves, so one opened again while it's on its way
 * shows it, and a failure is a toast, as the folders sheet's switches say theirs.
 */
export function WebuiSessionSheet({ open, onClose }: WebuiSessionSheetProps) {
  const { t, i18n } = useTranslation()
  const toast = useToast()
  const timeout = useRequest(open ? 'qbt|session-timeout' : null, (signal) => getWebuiSessionTimeout(signal), { forgetOnLeave: true })
  // What a save set, over the answer it was saved on, until the sheet closes: opened again, it shows
  // what qBittorrent answers then.
  const [saved, setSaved] = useState<{ seconds: number; over: number | undefined }>()
  const close = () => {
    setSaved(undefined)
    onClose()
  }
  const saves = useSaves<number>(SESSION_SAVES, () => false)
  const pending = saves.pending(QBITTORRENT)
  const data = timeout.data
  const seconds = pending ?? (saved && saved.over === data ? saved.seconds : data)

  const choose = async (choice: SessionChoice | 'other') => {
    const next = SESSION_CHOICES.find((option) => option.key === choice)?.seconds
    // Sent again while one is on its way, `saves` sends nothing and answers nothing.
    if (next === undefined) return
    const settled = await saves.send(QBITTORRENT, next, () => setWebuiSessionTimeout(next))
    if (!settled) return
    if (settled.ok) setSaved({ seconds: next, over: data })
    else toast.show(qbtFailedText(t, settled.error), { icon: 'alert' })
  }

  return (
    <SheetPresence>
      <Sheet open={open} onClose={close} title={t('webui.session')}>
        <div className="ks-field">
          {timeout.error !== undefined && (
            <Banner tone="error" actionLabel={t('common.retry')} onAction={timeout.retry}>
              {qbtFailedText(t, timeout.error)}
            </Banner>
          )}
          {timeout.loading && <span className="ks-spin" role="status" aria-label={t('webui.sessionLoading')} />}
          {seconds !== undefined && (
            <>
              <Segmented<SessionChoice | 'other'>
                options={SESSION_CHOICES.map(({ key }) => ({ value: key, label: t(`webui.session_${key}`) }))}
                value={sessionChoice(seconds) ?? 'other'}
                onChange={(choice) => void choose(choice)}
                label={t('webui.session')}
              />
              {sessionChoice(seconds) === undefined && <p className="ks-help">{otherText(seconds)}</p>}
              <p className="ks-help">{t('webui.sessionHint')}</p>
            </>
          )}
        </div>
      </Sheet>
    </SheetPresence>
  )

  /** A length set elsewhere, as qBittorrent keeps it. */
  function otherText(value: number): string {
    const length = sessionLength(value)
    if (length === 'unlimited') return t('webui.sessionUnlimited')
    const language = i18n.resolvedLanguage ?? i18n.language
    const formatted = new Intl.NumberFormat(language, { style: 'unit', unit: length.unit, unitDisplay: 'long' }).format(length.count)
    return t('webui.sessionOther', { length: formatted })
  }
}
