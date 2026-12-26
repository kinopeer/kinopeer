import { useTranslation } from 'react-i18next'
import type { Torrent } from '../api/qbittorrent'
import { useToast } from '../components/Toast'
import { qbtFailedText } from '../lib/unreachable'
import { recheckDeleted } from '../torrents/recheckAfterDeletion'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { readRefreshInterval, stateLag } from '../torrents/stateLag'
import { withChecking } from '../torrents/status'
import { TOAST_KEYS } from './toastKeys'
import { useTorrentAction } from './useTorrentAction'

export interface FinishDeletion {
  /** A recheck is on its way for the torrent, sent from anywhere. */
  busy: boolean
  finish: () => Promise<void>
}

/**
 * The recheck of a torrent whose files were deleted by a page that didn't get to ask for it
 * (`recheckDeleted`). A toast says that it began, as after a forced recheck, or that it failed.
 */
export function useFinishDeletion(torrent: Torrent): FinishDeletion {
  const { t } = useTranslation()
  const toast = useToast()
  const { busy, send } = useTorrentAction(REQUEST_KINDS.recheck)
  const finish = async () => {
    toast.dismiss(TOAST_KEYS.recheck)
    // How long after the recheck a poll may still show the torrent as it was.
    void readRefreshInterval()
    const settled = await send(torrent, true, () => recheckDeleted(torrent.hash), { expect: withChecking, hold: stateLag })
    if (settled?.ok) toast.show(t('torrent.rechecking'))
    else if (settled) toast.show(qbtFailedText(t, settled.error), { icon: 'alert', key: TOAST_KEYS.recheck })
  }
  return { busy: busy(torrent.hash), finish }
}
