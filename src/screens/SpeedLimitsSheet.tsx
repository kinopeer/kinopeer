import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { unreachable, type Torrent } from '../api/qbittorrent'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { Sheet } from '../components/Sheet'
import { unreachableText } from '../lib/unreachable'
import { changedLimit, isUnfinished, limitToField, MAX_MB, MIN_MB, ownLimits } from '../torrents/speedLimits'
import './SpeedLimitsSheet.css'

/** The limits a save sends, in bytes/s: 0 removes one, and one left out stays as it is. */
export interface SpeedLimitsChange {
  download?: number
  upload?: number
}

export interface SpeedLimitsSheetProps {
  torrent: Torrent
  title: string
  /** qBittorrent is unreachable: the fields stay editable, saving waits until it answers. */
  offline: boolean
  /** The limits being saved for this torrent, from this sheet or one closed before it opened, which
   *  this one then starts from. */
  pending?: SpeedLimitsChange
  /** The last save failed, having sent these limits (qBittorrent may have taken some), and why. */
  failure?: { sent: SpeedLimitsChange; error: unknown }
  /** Sends the changed limits; the screen closes the sheet once qBittorrent took them. */
  onSave: (limits: SpeedLimitsChange) => void
  /** Closed without saving: dismissed, or nothing changed. */
  onClose: () => void
}

type Direction = 'download' | 'upload'
const DIRECTIONS: Direction[] = ['download', 'upload']

/** Download and upload speed limits of one torrent; an empty field means no limit. */
export function SpeedLimitsSheet({ torrent, title, offline, pending, failure, onSave, onClose }: SpeedLimitsSheetProps) {
  const { t, i18n } = useTranslation()
  const formId = useId()
  // What the fields showed when the sheet opened: an unchanged field isn't sent.
  const language = i18n.resolvedLanguage ?? i18n.language
  const [initial] = useState(() => ({
    download: limitToField(torrent.dl_limit, language),
    upload: limitToField(torrent.up_limit, language),
  }))
  // Opened while a save is in flight, the fields show what it sends, as the sheet that sent it did.
  const [text, setText] = useState(() => ({
    download: pending?.download === undefined ? initial.download : limitToField(pending.download, language),
    upload: pending?.upload === undefined ? initial.upload : limitToField(pending.upload, language),
  }))
  const saving = pending !== undefined
  // A field a failed save sent goes out again even when its text is back as it was, since
  // qBittorrent may have taken it.
  const download = changedLimit(initial.download, text.download, failure?.sent.download !== undefined)
  const upload = changedLimit(initial.upload, text.upload, failure?.sent.upload !== undefined)
  const limits = { download, upload }
  const valid = download !== null && upload !== null
  const invalid = t('limits.invalid', { min: MIN_MB.toLocaleString(language), max: MAX_MB })

  // The torrent's own limits as qBittorrent has them now, not as the fields read.
  const limited = ownLimits(torrent) !== null
  // Empties the fields as it sends, so they show what's being saved, and Save after a failure sends
  // no limits again rather than the old ones back.
  const removeLimits = () => {
    setText({ download: '', upload: '' })
    onSave({ download: 0, upload: 0 })
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (!valid || offline || saving) return
    if (download === undefined && upload === undefined) return onClose()
    onSave({ download, upload })
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={t('limits.title')}
      subtitle={title}
      failure={failure && <Banner tone="error">{t('limits.failed', { context: unreachableText(unreachable(failure.error)) })}</Banner>}
      // Pinned under the fields, so it stays in sight when the keyboard leaves them too little room.
      footer={
        <Button
          type="submit"
          form={formId}
          variant="primary"
          size="lg"
          block
          loading={saving}
          disabled={!valid || saving || offline}
        >
          {t('common.save')}
        </Button>
      }
    >
      <form id={formId} className="limits-form" onSubmit={save}>
        {DIRECTIONS.map((direction) => (
          <Input
            key={direction}
            label={t(`limits.${direction}`)}
            inputMode="decimal"
            help={t('limits.hint')}
            value={text[direction]}
            // What's typed while the limits are saved would be lost when that closes the sheet.
            readOnly={saving}
            onChange={(event) => {
              const value = event.target.value
              setText((fields) => ({ ...fields, [direction]: value }))
            }}
            error={limits[direction] === null && !isUnfinished(text[direction]) ? invalid : false}
          />
        ))}
        {limited && !saving && (
          <Button variant="secondary" block disabled={offline} onClick={removeLimits}>
            {t('limits.remove')}
          </Button>
        )}
      </form>
    </Sheet>
  )
}
