import { useTranslation } from 'react-i18next'
import type { Torrent } from '../api/qbittorrent'
import { useToast } from '../components/Toast'
import { qbtFailedText } from '../lib/unreachable'
import { cancelDeletion } from '../torrents/deleteUnselected'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { TOAST_KEYS } from './toastKeys'
import { useTorrentAction } from './useTorrentAction'

export interface CancelDeletion {
  /** It's on its way for the torrent, sent from anywhere. */
  busy: boolean
  cancel: () => Promise<void>
}

/**
 * Ending a deletion of the torrent's files that isn't through (`cancelDeletion`). Once it's done the
 * poll, asked again at once, has no such deletion, so nothing else says it; a failure is a toast.
 */
export function useCancelDeletion(torrent: Torrent): CancelDeletion {
  const { t } = useTranslation()
  const toast = useToast()
  const { busy, send } = useTorrentAction(REQUEST_KINDS.cancelDeletion)
  const cancel = async () => {
    toast.dismiss(TOAST_KEYS.cancelDeletion)
    const settled = await send(torrent, true, () => cancelDeletion(torrent.hash), { expect: (current) => current })
    if (settled && !settled.ok) toast.show(qbtFailedText(t, settled.error), { icon: 'alert', key: TOAST_KEYS.cancelDeletion })
  }
  return { busy: busy(torrent.hash), cancel }
}
