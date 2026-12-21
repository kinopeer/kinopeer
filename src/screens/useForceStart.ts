import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { setForceStart, type Torrent } from '../api/qbittorrent'
import { useToast } from '../components/Toast'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { readRefreshInterval, stateLag } from '../torrents/stateLag'
import { withForced } from '../torrents/status'
import type { Settled } from '../torrents/torrentRequests'
import { qbtFailedText } from '../lib/unreachable'
import { TOAST_KEYS } from './toastKeys'
import { useTorrentAction, type ActionWatcher } from './useTorrentAction'

export interface ForceStart {
  /** Whether a force start, or putting the torrent back under the queue, is in flight, sent from anywhere. */
  busy: (hash: string) => boolean
  /** Starts the torrent past the queue (`forced`), or puts it back under it. */
  set: (torrent: Torrent, forced: boolean) => Promise<Settled | undefined>
}

/**
 * qBittorrent's force start through the app's torrent requests (`useTorrentAction`), so a More menu
 * opened again shows it busy and it never goes out twice. Once qBittorrent took it the torrent shows
 * its new state until qBittorrent reports it (`stateLag`); a failure is a toast, which the next try
 * takes back, unless `watcher` shows the torrent and takes the outcome itself.
 */
export function useForceStart(watcher?: ActionWatcher): ForceStart {
  const { t } = useTranslation()
  const toast = useToast()
  const { busy, send } = useTorrentAction(REQUEST_KINDS.forceStart, watcher)

  const set = useCallback(
    async (torrent: Torrent, forced: boolean) => {
      toast.dismiss(TOAST_KEYS.forceStart)
      // qBittorrent reports the forced state only once it updates the states, as after a resume.
      void readRefreshInterval()
      const settled = await send(torrent, forced, (hashes) => setForceStart(hashes, forced), {
        expect: (item) => withForced(item, forced),
        hold: stateLag,
      })
      if (settled && !settled.ok && !settled.showing) {
        toast.show(qbtFailedText(t, settled.error), { icon: 'alert', key: TOAST_KEYS.forceStart })
      }
      return settled
    },
    [send, toast, t],
  )

  return { busy, set }
}
