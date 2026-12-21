import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { startTorrents, stopTorrents, type Torrent } from '../api/qbittorrent'
import { useToast } from '../components/Toast'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { readRefreshInterval, stateLag } from '../torrents/stateLag'
import { downloadStatus, isRunning, withRunning } from '../torrents/status'
import { requestKey, type Settled } from '../torrents/torrentRequests'
import { useTorrentRequests } from '../torrents/useTorrentRequests'
import { qbtFailedText } from '../lib/unreachable'
import { TOAST_KEYS } from './toastKeys'
import { useTorrentAction, type ActionWatcher } from './useTorrentAction'

export interface PauseResume {
  /** Whether a pause or resume, or a force start, is in flight for the torrent, sent from anywhere. */
  busy: (hash: string) => boolean
  /**
   * Pauses the torrents, or resumes them, in one request, without those with one in flight or a
   * force start on its way, which, either way, starts a stopped torrent and could undo it. Once
   * qBittorrent took it they show their new state until it reports theirs (`stateLag`); a failure
   * nothing showing them took is a toast.
   */
  set: (targets: readonly Torrent[], running: boolean) => Promise<Settled | undefined>
  /** Pauses a running torrent, resumes the others. */
  toggle: (torrent: Torrent) => Promise<Settled | undefined>
}

/**
 * Pausing and resuming through the app's torrent requests (`useTorrentAction`), so each place that
 * shows a torrent shows its pause or resume busy, wherever it was sent from, and it never goes out
 * twice. A failure is a toast, which the next try takes back, unless `watcher` shows the torrent and
 * takes the outcome itself.
 */
export function usePauseResume(watcher?: ActionWatcher): PauseResume {
  const { t } = useTranslation()
  const toast = useToast()
  const { busy: sending, send } = useTorrentAction(REQUEST_KINDS.pauseResume, watcher)
  // Download now and Back to the queue start a stopped torrent: one at a time with them, as the
  // More menu has it, since nothing orders two requests on their way to qBittorrent.
  const forcing = useTorrentAction(REQUEST_KINDS.forceStart).busy
  const busy = (hash: string) => sending(hash) || forcing(hash)
  // Read from the store when sent, so `set` and `toggle` stay the same from render to render.
  const requests = useTorrentRequests()

  const set = useCallback(
    async (all: readonly Torrent[], running: boolean) => {
      const inFlight = requests.getSnapshot()
      const targets = all.filter((torrent) => !inFlight.has(requestKey(REQUEST_KINDS.forceStart, torrent.hash)))
      if (targets.length === 0) return undefined
      toast.dismiss(TOAST_KEYS.pauseResume)
      // Alongside the request, so qBittorrent's interval is usually known by the time it answers;
      // if not, its default holds this one.
      void readRefreshInterval()
      const settled = await send(
        targets,
        running,
        (hashes) => (running ? startTorrents(hashes) : stopTorrents(hashes)),
        // qBittorrent reports the new state only once it updates the states, so the polls until
        // then don't undo it.
        { expect: (torrent) => withRunning(torrent, running), hold: stateLag },
      )
      if (settled && !settled.ok && !settled.showing) {
        toast.show(qbtFailedText(t, settled.error), { icon: 'alert', key: TOAST_KEYS.pauseResume })
      }
      return settled
    },
    [send, requests, toast, t],
  )

  // The same function from render to render, so Downloads' memoized rows can take it.
  const toggle = useCallback(
    (torrent: Torrent) => set([torrent], !isRunning(downloadStatus(torrent))),
    [set],
  )
  return { busy, set, toggle }
}
