import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { setSpeedLimits, type Torrent } from '../api/qbittorrent'
import { SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { SpeedLimitsSheet, type SpeedLimitsChange } from './SpeedLimitsSheet'
import { useTorrentSheet } from './useTorrentSheet'

export interface SpeedLimits {
  /** Opens "Speed limits" for a torrent in `torrents`. */
  open: (hash: string, onDone?: () => void) => void
  /** The sheet, for the screen to render. */
  element: ReactNode
}

/**
 * "Speed limits" for a screen, in the shape of `useMoveTorrent`: the sheet for one of its torrents,
 * and the save itself, which outlives the sheet. A sheet for that torrent, the one that sent the save
 * or one opened again since (which starts from the limits being saved), shows it in flight, closes
 * when it's saved and says when it failed; with no such sheet, a failure is a toast.
 */
export function useSpeedLimits({ torrents, offline, refresh, titleOf }: {
  /** The screen's torrents: the sheet is for one of them, and closes when it's gone. */
  torrents: Record<string, Torrent> | undefined
  offline: boolean
  /** After a save, so the screen shows what qBittorrent took. */
  refresh: () => void
  /** The torrent's name as the screen shows it. */
  titleOf: (torrent: Torrent) => string
}): SpeedLimits {
  const { t } = useTranslation()
  const { torrent, open, close, pending, failure, send } = useTorrentSheet<SpeedLimitsChange>(REQUEST_KINDS.limits, torrents)
  const toast = useToast()

  const save = async (target: Torrent, limits: SpeedLimitsChange) => {
    const settled = await send(target, limits, () => setSpeedLimits([target.hash], limits))
    if (!settled) return
    // Either way, show what qBittorrent took: after a failure one of the two may have gone through.
    refresh()
    // A sheet that shows the torrent closed on its own, or kept the failure to say it.
    if (!settled.ok && !settled.showing) {
      toast.show(t('limits.failedClosed', { title: titleOf(target) }), { icon: 'alert' })
    }
  }

  const element = torrent && (
    <SpeedLimitsSheet
      key={torrent.hash}
      torrent={torrent}
      title={titleOf(torrent)}
      offline={offline}
      pending={pending(torrent.hash)}
      failure={failure}
      onSave={(limits) => void save(torrent, limits)}
      onClose={close}
    />
  )
  return { open, element: <SheetPresence>{element}</SheetPresence> }
}
