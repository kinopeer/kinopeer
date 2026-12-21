import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { getGlobalSpeedLimits, setGlobalSpeedLimits, unreachable, type GlobalSpeedLimits } from '../api/qbittorrent'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { Sheet, SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { unreachableText } from '../lib/unreachable'
import { useRequest } from '../lib/useRequest'
import { useSaves } from '../lib/useSaves'
import { changedLimit, globalLimitToField, isUnfinished, MAX_MB, MIN_MB } from '../torrents/speedLimits'
import './SpeedQueueSheet.css'

/** The saves of qBittorrent's speed limits (`useSaves`), its one target, with the limits sent. */
const SPEED_SAVES = 'speedLimits'
const QBITTORRENT = 'qbittorrent'

type Limit = keyof GlobalSpeedLimits
/** The groups in the sheet's order, each with its download and upload limit. */
const GROUPS = [
  { key: 'global', title: 'speed.regular', hint: 'limits.hint', download: 'download', upload: 'upload' },
  { key: 'alt', title: 'speed.alternative', hint: 'speed.altHint', download: 'altDownload', upload: 'altUpload' },
] as const satisfies { key: string; title: string; hint: string; download: Limit; upload: Limit }[]
const LIMITS: Limit[] = ['download', 'upload', 'altDownload', 'altUpload']

export interface SpeedQueueSheetProps {
  open: boolean
  onClose: () => void
}

/**
 * qBittorrent's own speed limits, from Settings: the global ones and the alternative ones the
 * switch puts in force, loaded when the sheet opens. A save outlives the sheet (`useSaves`): opened
 * again while it's on its way, the sheet shows what's sent; its outcome closes the sheet or says
 * the failure in it while it's open, else it's a toast.
 */
export function SpeedQueueSheet({ open, onClose }: SpeedQueueSheetProps) {
  const { t, i18n } = useTranslation()
  const toast = useToast()
  const formId = useId()
  // Opened again, it shows nothing from before until qBittorrent answers.
  const limits = useRequest(open ? 'qbt|speed-limits' : null, (signal) => getGlobalSpeedLimits(signal), { forgetOnLeave: true })
  // The last save's failure, with what it sent, while the sheet is open.
  const [failure, setFailure] = useState<{ sent: Partial<GlobalSpeedLimits>; error: unknown }>()
  const close = () => {
    setFailure(undefined)
    onClose()
  }
  const saves = useSaves<Partial<GlobalSpeedLimits>>(SPEED_SAVES, (outcome, sent) => {
    // Only while it shows the limits, where a failure has its place, so one opened again whose
    // limits didn't load leaves the outcome to the toast.
    if (!open || !shown) return false
    if (outcome.ok) close()
    else setFailure({ sent, error: outcome.error })
    return true
  })
  const pending = saves.pending(QBITTORRENT)

  const save = async (change: Partial<GlobalSpeedLimits>) => {
    setFailure(undefined)
    const settled = await saves.send(QBITTORRENT, change, () => setGlobalSpeedLimits(change))
    if (!settled) return
    if (settled.ok) toast.show(t('speed.saved'), { icon: 'gauge' })
    else if (!settled.taken) toast.show(t('speed.failedClosed'), { icon: 'alert' })
  }

  const language = i18n.resolvedLanguage ?? i18n.language
  const data = limits.data
  // The fields, from each answer as it comes (the state of the answer before is dropped): what they
  // showed then, an unchanged one isn't sent, and what they read now, from what's being sent if a
  // save is on its way.
  const [fields, setFields] = useState<{ over: GlobalSpeedLimits; initial: Fields; text: Fields }>()
  if (data && fields?.over !== data) {
    const initial = fieldsOf(data, language)
    const text = pending ? { ...initial, ...fieldsOf(pending, language) } : initial
    setFields({ over: data, initial, text })
  }
  // A new answer's fields are set in the same render, which React runs again before showing it.
  const shown = data ? fields : undefined
  const saving = pending !== undefined
  // A field a failed save sent goes out again even when its text is back as it was, since
  // qBittorrent may have taken it.
  const values = shown && (Object.fromEntries(LIMITS.map((key) => [key, changedLimit(shown.initial[key], shown.text[key], failure?.sent[key] !== undefined)])) as Record<Limit, number | null | undefined>)
  const valid = !!values && LIMITS.every((key) => values[key] !== null)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    // Sent again while one is on its way, `saves` sends nothing and answers nothing.
    if (!values || !valid) return
    const change = Object.fromEntries(LIMITS.filter((key) => values[key] !== undefined).map((key) => [key, values[key]]))
    if (Object.keys(change).length === 0) return close()
    void save(change)
  }

  return (
    <SheetPresence>
      <Sheet
        open={open}
        onClose={close}
        title={t('limits.title')}
        // Pinned under the fields, as the torrent's limits have it.
        footer={
          shown && (
            <Button type="submit" form={formId} variant="primary" size="lg" block loading={saving} disabled={!valid || saving}>
              {t('common.save')}
            </Button>
          )
        }
      >
        {/* One form for the whole body, so its states and its groups share one gap. */}
        <form id={formId} className="limits-form" onSubmit={submit} noValidate>
          {limits.error !== undefined && (
            <Banner tone="error" actionLabel={t('common.retry')} onAction={limits.retry}>
              {t(unreachableText(unreachable(limits.error)) === 'kinopeer' ? 'common.qbtFailed_kinopeer' : 'speed.loadFailed')}
            </Banner>
          )}
          {limits.loading && <span className="ks-spin folders-loading" role="status" aria-label={t('speed.loading')} />}
          {shown && values && (
            <>
              {/* First, so it's in sight above the fields rather than under the pinned Save. */}
              {failure && <Banner tone="error">{t('speed.failed', { context: unreachableText(unreachable(failure.error)) })}</Banner>}
              {GROUPS.map((group) => (
                <SpeedGroup
                  key={group.key}
                  group={group}
                  text={shown.text}
                  values={values}
                  readOnly={saving}
                  onChange={(key, value) => setFields((current) => current && { ...current, text: { ...current.text, [key]: value } })}
                />
              ))}
            </>
          )}
        </form>
      </Sheet>
    </SheetPresence>
  )
}

type Fields = Record<Limit, string>

/** The limits given as the fields' text, in MB/s, empty for no limit. */
function fieldsOf(limits: Partial<GlobalSpeedLimits>, language: string): Fields {
  return Object.fromEntries(LIMITS.filter((key) => limits[key] !== undefined).map((key) => [key, globalLimitToField(limits[key], language)])) as Fields
}

interface SpeedGroupProps {
  group: (typeof GROUPS)[number]
  text: Fields
  values: Record<Limit, number | null | undefined>
  readOnly: boolean
  onChange: (key: Limit, value: string) => void
}

/** One group's download and upload side by side, with its hint, or why a field is wrong in its place. */
function SpeedGroup({ group, text, values, readOnly, onChange }: SpeedGroupProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const language = i18n.resolvedLanguage ?? i18n.language
  const wrong = (key: Limit) => values[key] === null && !isUnfinished(text[key])
  const groupWrong = wrong(group.download) || wrong(group.upload)
  // A field of two: its title, the pair and its hint, spaced as a field is.
  return (
    <section className="ks-field" role="group" aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`}>
      <h3 id={`${id}-title`} className="t-label">
        {t(group.title)}
      </h3>
      <div className="ks-field-pair">
        {(['download', 'upload'] as const).map((direction) => {
          const key = group[direction]
          return (
            <Input
              key={key}
              label={t(`speed.${direction}`)}
              inputMode="decimal"
              value={text[key]}
              // What's typed while the limits are saved would be lost when that closes the sheet.
              readOnly={readOnly}
              error={wrong(key)}
              onChange={(event) => onChange(key, event.target.value)}
            />
          )
        })}
      </div>
      <p id={`${id}-hint`} className={groupWrong ? 't-cap c-err' : 't-cap c3'}>
        {groupWrong ? t('limits.invalid', { min: MIN_MB.toLocaleString(language), max: MAX_MB }) : t(group.hint)}
      </p>
    </section>
  )
}
