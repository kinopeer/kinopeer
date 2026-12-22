import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { getSpeedAndQueue, setSpeedAndQueue, unreachable, type GlobalSpeedLimits, type SpeedAndQueue, type SpeedAndQueueChange } from '../api/qbittorrent'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { Sheet, SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { Toggle } from '../components/Toggle'
import { unreachableText } from '../lib/unreachable'
import { useRequest } from '../lib/useRequest'
import { useSaves } from '../lib/useSaves'
import { countToField, fieldToCount, fieldToMinutes, fieldToRatio, MAX_COUNT, MAX_HOURS, MAX_RATIO, minutesToField, ratioToField } from '../torrents/queue'
import { fieldToLimit, globalLimitToField, isUnfinished, MAX_MB, MIN_MB } from '../torrents/speedLimits'
import './SpeedQueueSheet.css'

/** The saves of qBittorrent's speed limits and queue (`useSaves`), its one target, with what's sent. */
const SPEED_SAVES = 'speedLimits'
const QBITTORRENT = 'qbittorrent'

type Limit = keyof GlobalSpeedLimits
/** The groups in the sheet's order, each with its download and upload limit. */
const GROUPS = [
  { key: 'global', title: 'speed.regular', hint: 'limits.hint', download: 'download', upload: 'upload' },
  { key: 'alt', title: 'speed.alternative', hint: 'speed.altHint', download: 'altDownload', upload: 'altUpload' },
] as const satisfies { key: string; title: string; hint: string; download: Limit; upload: Limit }[]
type Count = 'activeDownloads' | 'activeUploads' | 'activeTorrents'
const COUNTS: Count[] = ['activeDownloads', 'activeUploads', 'activeTorrents']
type Seeding = 'ratioLimit' | 'seedingLimit'
type Field = Limit | Count | Seeding
const SEEDING: Seeding[] = ['ratioLimit', 'seedingLimit']

/** Whether qBittorrent's action at a seeding limit removes the torrent, with its files or without. */
function removes(action: SpeedAndQueue['limitAction']): boolean {
  return action === 'remove' || action === 'removeFiles'
}
/** Each field: its text for qBittorrent's value, and what its text sends (null when it's wrong). */
const FIELDS: Record<Field, { toField: (value: number, language: string) => string; parse: (text: string) => number | null }> = {
  download: { toField: globalLimitToField, parse: fieldToLimit },
  upload: { toField: globalLimitToField, parse: fieldToLimit },
  altDownload: { toField: globalLimitToField, parse: fieldToLimit },
  altUpload: { toField: globalLimitToField, parse: fieldToLimit },
  activeDownloads: { toField: countToField, parse: fieldToCount },
  activeUploads: { toField: countToField, parse: fieldToCount },
  activeTorrents: { toField: countToField, parse: fieldToCount },
  ratioLimit: { toField: ratioToField, parse: fieldToRatio },
  seedingLimit: { toField: minutesToField, parse: fieldToMinutes },
}
const FIELD_KEYS = Object.keys(FIELDS) as Field[]

export interface SpeedQueueSheetProps {
  open: boolean
  onClose: () => void
}

/**
 * qBittorrent's own speed limits, from Settings: the global ones and the alternative ones the
 * switch puts in force, then its queue and when seeding stops, loaded when the sheet opens. A save outlives the sheet (`useSaves`): opened
 * again while it's on its way, the sheet shows what's sent; its outcome closes the sheet or says
 * the failure in it while it's open, else it's a toast.
 */
export function SpeedQueueSheet({ open, onClose }: SpeedQueueSheetProps) {
  const { t, i18n } = useTranslation()
  const toast = useToast()
  const formId = useId()
  // Opened again, it shows nothing from before until qBittorrent answers.
  const limits = useRequest(open ? 'qbt|speed-limits' : null, (signal) => getSpeedAndQueue(signal), { forgetOnLeave: true })
  // The last save's failure, with what it sent, while the sheet is open.
  const [failure, setFailure] = useState<{ sent: SpeedAndQueueChange; error: unknown }>()
  const close = () => {
    setFailure(undefined)
    onClose()
  }
  const saves = useSaves<SpeedAndQueueChange>(SPEED_SAVES, (outcome, sent) => {
    if (!open) return false
    if (outcome.ok) close()
    else setFailure({ sent, error: outcome.error })
    return true
  })
  const pending = saves.pending(QBITTORRENT)

  const save = async (change: SpeedAndQueueChange) => {
    setFailure(undefined)
    const settled = await saves.send(QBITTORRENT, change, () => setSpeedAndQueue(change))
    if (!settled) return
    if (settled.ok) toast.show(t('speed.saved'), { icon: 'gauge' })
    else if (!settled.taken) toast.show(t('speed.failedClosed'), { icon: 'alert' })
  }

  const language = i18n.resolvedLanguage ?? i18n.language
  const data = limits.data
  // The fields, from each answer as it comes (the state of the answer before is dropped): what they
  // showed then, an unchanged one isn't sent, and what they read now, from what's being sent if a
  // save is on its way.
  const [fields, setFields] = useState<{ over: SpeedAndQueue; initial: Fields; text: Fields; queueing: boolean }>()
  if (data && fields?.over !== data) {
    const initial = fieldsOf(data, language)
    const text = pending ? { ...initial, ...fieldsOf(pending, language) } : initial
    setFields({ over: data, initial, text, queueing: pending?.queueing ?? data.queueing })
  }
  // A new answer's fields are set in the same render, which React runs again before showing it.
  const shown = data ? fields : undefined
  const saving = pending !== undefined
  // A field a failed save sent goes out again even when its text is back as it was, since
  // qBittorrent may have taken it.
  // The counts of a queue turned off aren't shown, nor sent.
  const sent = (key: Field) => !!shown && (shown.queueing || !COUNTS.includes(key as Count))
  const values =
    shown && (Object.fromEntries(FIELD_KEYS.map((key) => [key, sent(key) ? changed(key, shown.initial[key], shown.text[key], failure?.sent[key] !== undefined) : undefined])) as Values)
  // While qBittorrent's action at a seeding limit removes torrents, a limit set here would set it
  // off: a new one isn't sent, so nothing Kinopeer sends removes a torrent. Emptying one is.
  const refused = !!values && !!data && removes(data.limitAction) && SEEDING.some((key) => (values[key] ?? -1) >= 0)
  const valid = !!values && FIELD_KEYS.every((key) => values[key] !== null) && !refused

  const edit = (key: Field, value: string) => setFields((current) => current && { ...current, text: { ...current.text, [key]: value } })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    // Sent again while one is on its way, `saves` sends nothing and answers nothing.
    if (!values || !valid) return
    const change: SpeedAndQueueChange = Object.fromEntries(FIELD_KEYS.filter((key) => values[key] !== undefined).map((key) => [key, values[key]]))
    if (shown && data && (shown.queueing !== data.queueing || failure?.sent.queueing !== undefined)) change.queueing = shown.queueing
    if (Object.keys(change).length === 0) return close()
    void save(change)
  }

  return (
    <SheetPresence>
      <Sheet
        open={open}
        onClose={close}
        title={t('speed.title')}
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
          {/* Above the fields, so it's in sight rather than under the pinned Save, and whether or not
              the limits came: a save sent before the sheet was opened again may fail meanwhile. */}
          {failure && <Banner tone="error">{t('speed.failed', { context: unreachableText(unreachable(failure.error)) })}</Banner>}
          {limits.loading && <span className="ks-spin folders-loading" role="status" aria-label={t('speed.loading')} />}
          {shown && values && data && (
            <>
              {GROUPS.map((group) => (
                <SpeedGroup key={group.key} group={group} text={shown.text} values={values} readOnly={saving} onChange={edit} />
              ))}
              <QueueGroup
                queueing={shown.queueing}
                text={shown.text}
                values={values}
                readOnly={saving}
                onQueueing={(queueing) => setFields((current) => current && { ...current, queueing })}
                onChange={edit}
              />
              <SeedingGroup action={data.limitAction} refused={refused} text={shown.text} values={values} readOnly={saving} onChange={edit} />
            </>
          )}
        </form>
      </Sheet>
    </SheetPresence>
  )
}

type Fields = Record<Field, string>
type Values = Record<Field, number | null | undefined>

/** The fields' text for what's given, the language's decimal separator in the decimals. */
function fieldsOf(given: Partial<SpeedAndQueue>, language: string): Fields {
  return Object.fromEntries(FIELD_KEYS.filter((key) => given[key] !== undefined).map((key) => [key, FIELDS[key].toField(given[key] as number, language)])) as Fields
}

/**
 * What to send for a field: undefined when its text is as it was, so a value set elsewhere that the
 * field rounds (a limit in KiB/s, a time in odd minutes) stays exactly as it was; `resend` is for a
 * field a failed save sent, which qBittorrent may have taken, and goes out whatever its text.
 */
function changed(key: Field, initial: string, text: string, resend: boolean): number | null | undefined {
  return !resend && text.trim() === initial ? undefined : FIELDS[key].parse(text)
}

interface SpeedGroupProps {
  group: (typeof GROUPS)[number]
  text: Fields
  values: Values
  readOnly: boolean
  onChange: (key: Field, value: string) => void
}

/** One group's download and upload side by side, with its hint, or why a field is wrong in its place. */
function SpeedGroup({ group, text, values, readOnly, onChange }: SpeedGroupProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const language = i18n.resolvedLanguage ?? i18n.language
  const wrong = (key: Field) => values[key] === null && !isUnfinished(text[key])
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

interface QueueGroupProps extends Omit<SpeedGroupProps, 'group'> {
  queueing: boolean
  onQueueing: (queueing: boolean) => void
}

/**
 * qBittorrent's queue: on or off, and while it's on how many torrents download, seed and are active
 * in all at once, the total capping the other two, which its hint says.
 */
function QueueGroup({ queueing, text, values, readOnly, onQueueing, onChange }: QueueGroupProps) {
  const { t } = useTranslation()
  const id = useId()
  const wrong = (key: Count) => values[key] === null
  // A queue turned off sends no counts, so none of them is wrong then.
  const groupWrong = wrong('activeDownloads') || wrong('activeUploads') || wrong('activeTorrents')
  const field = (key: Count) => (
    <Input
      label={t(`queue.${key}`)}
      inputMode="numeric"
      value={text[key]}
      readOnly={readOnly}
      error={wrong(key)}
      onChange={(event) => onChange(key, event.target.value)}
    />
  )
  return (
    <section className="ks-field" role="group" aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`}>
      <h3 id={`${id}-title`} className="t-label">
        {t('queue.title')}
      </h3>
      {/* Settings' folders sheet's switch row, the same row here. */}
      <div className="folders-toggle">
        <span className="t-body">{t('queue.on')}</span>
        <Toggle label={t('queue.on')} checked={queueing} disabled={readOnly} onChange={onQueueing} />
      </div>
      {queueing && (
        <>
          <div className="ks-field-pair">
            {field('activeDownloads')}
            {field('activeUploads')}
          </div>
          {field('activeTorrents')}
        </>
      )}
      <p id={`${id}-hint`} className={groupWrong ? 't-cap c-err' : 't-cap c3'}>
        {groupWrong ? t('queue.invalid', { max: MAX_COUNT }) : t(queueing ? 'queue.hint' : 'queue.offHint')}
      </p>
    </section>
  )
}

interface SeedingGroupProps extends Omit<SpeedGroupProps, 'group'> {
  action: SpeedAndQueue['limitAction']
  /** A new limit typed while the action removes torrents, which isn't sent. */
  refused: boolean
}

/**
 * When seeding stops: at a ratio, after a time in hours, either or neither (seeding without end).
 * The hint says what qBittorrent does at the limit, as set there: Kinopeer only shows another
 * action, in the warning's color when it removes torrents.
 */
function SeedingGroup({ action, refused, text, values, readOnly, onChange }: SeedingGroupProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const language = i18n.resolvedLanguage ?? i18n.language
  const wrong = (key: Seeding) => values[key] === null && !isUnfinished(text[key])
  const groupWrong = wrong('ratioLimit') || wrong('seedingLimit')
  return (
    <section className="ks-field" role="group" aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`}>
      <h3 id={`${id}-title`} className="t-label">
        {t('seeding.title')}
      </h3>
      <div className="ks-field-pair">
        {(['ratioLimit', 'seedingLimit'] as const).map((key) => (
          <Input
            key={key}
            label={t(`seeding.${key}`)}
            inputMode="decimal"
            value={text[key]}
            readOnly={readOnly}
            error={wrong(key)}
            onChange={(event) => onChange(key, event.target.value)}
          />
        ))}
      </div>
      <p id={`${id}-hint`} className={groupWrong || refused ? 't-cap c-err' : removes(action) ? 't-cap c-warn' : 't-cap c3'}>
        {groupWrong
          ? t('seeding.invalid', { ratio: MAX_RATIO.toLocaleString(language, { useGrouping: false }), hours: MAX_HOURS })
          : refused
            ? t('seeding.removesRefused')
            : t('seeding.hint', { context: action === 'superSeed' ? 'unknown' : action })}
      </p>
    </section>
  )
}
