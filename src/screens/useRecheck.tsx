import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Torrent } from '../api/qbittorrent'
import { SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { recheckTorrent } from '../torrents/recheckAfterDeletion'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { readRefreshInterval, stateLag } from '../torrents/stateLag'
import { withChecking } from '../torrents/status'
import { qbtFailedText } from '../lib/unreachable'
import { RecheckDialog } from './RecheckDialog'
import { TOAST_KEYS } from './toastKeys'
import { useTorrentSheet } from './useTorrentSheet'

export interface Recheck {
  /** Opens the confirmation for a torrent in `torrents`. */
  open: (hash: string, onDone?: () => void) => void
  /** The confirmation, for the screen to render. */
  element: ReactNode
}

/**
 * A forced recheck for a screen: the confirmation for one of its torrents, and the recheck itself,
 * which outlives it (`useTorrentSheet`). Once qBittorrent took it, a toast says so and the torrent
 * shows as checking until a poll sent `stateLag` after has the final word. A failure stays in the confirmation
 * that shows the torrent, else it's a toast, which the next try takes back.
 */
export function useRecheck({ torrents, titleOf }: {
  /** The screen's torrents: the confirmation is for one of them, and closes when it's gone. */
  torrents: Record<string, Torrent> | undefined
  /** What a torrent is called on the screen. */
  titleOf: (torrent: Torrent) => string
}): Recheck {
  const { torrent, open, close, pending, failure, send } = useTorrentSheet<true>(REQUEST_KINDS.recheck, torrents)
  const { t } = useTranslation()
  const toast = useToast()

  const recheck = async (target: Torrent) => {
    toast.dismiss(TOAST_KEYS.recheck)
    // How long after the recheck a poll may still show the torrent as it was.
    void readRefreshInterval()
    const settled = await send(target, true, () => recheckTorrent(target.hash), { expect: withChecking, hold: stateLag })
    if (!settled) return
    // A confirmation that shows the torrent closed on its own, or kept the failure to say it.
    if (settled.ok) toast.show(t('torrent.rechecking'))
    else if (!settled.showing) toast.show(qbtFailedText(t, settled.error), { icon: 'alert', key: TOAST_KEYS.recheck })
  }

  const element = torrent && (
    <RecheckDialog
      key={torrent.hash}
      title={titleOf(torrent)}
      busy={pending(torrent.hash) !== undefined}
      failure={failure}
      onConfirm={() => void recheck(torrent)}
      onClose={close}
    />
  )
  return { open, element: <SheetPresence>{element}</SheetPresence> }
}
