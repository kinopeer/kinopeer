import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { recheckTorrents, type Torrent, type TorrentFile } from '../api/qbittorrent'
import { SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { deleteUnselected, withRecheck } from '../torrents/deleteUnselected'
import { recheckAfterDeletion } from '../torrents/recheckAfterDeletion'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { readRefreshInterval, stateLag } from '../torrents/stateLag'
import { withChecking } from '../torrents/status'
import { DeleteUnselectedDialog } from './DeleteUnselectedDialog'
import { notDeletedText } from './notDeletedText'
import { TOAST_KEYS } from './toastKeys'
import { useTorrentSheet } from './useTorrentSheet'

export interface DeleteUnselected {
  /** Opens the confirmation for these files of the torrent, as the list shows them. */
  open: (files: TorrentFile[]) => void
  /** The files are being deleted, asked from here or elsewhere on the page. */
  busy: boolean
  /** The confirmation, for the list to render. */
  element: ReactNode
}

/**
 * Deleting a torrent's files that aren't selected: the confirmation, the deletion
 * (`deleteUnselected`) and the first recheck, which outlive it (`useTorrentSheet`). The rest of the
 * recheck is `recheckAfterDeletion`'s, which also begins it when it couldn't be here.
 */
export function useDeleteUnselected(target: Torrent): DeleteUnselected {
  const { t } = useTranslation()
  const toast = useToast()
  const torrents = useMemo(() => ({ [target.hash]: target }), [target])
  const { torrent, open, close, pending, failure, send } = useTorrentSheet<true>(REQUEST_KINDS.deleteUnselected, torrents)
  const [shown, setShown] = useState<TorrentFile[]>([])
  const busy = pending(target.hash) !== undefined

  const confirm = async (of: Torrent, agreed: TorrentFile[]) => {
    toast.dismiss(TOAST_KEYS.deleteUnselected)
    let rechecked = false
    const settled = await send(
      of,
      true,
      async () => {
        // How long after the recheck a poll may still show the torrent as it was.
        void readRefreshInterval()
        const deleted = await deleteUnselected(of.hash, agreed)
        rechecked = await recheckTorrents([of.hash]).then(
          () => true,
          () => false,
        )
        recheckAfterDeletion.deleted(of.hash, deleted, rechecked)
      },
      { expect: (current) => (rechecked ? withRecheck(withChecking(current)) : current), hold: stateLag },
    )
    if (!settled) return
    if (!settled.ok) {
      if (!settled.showing) toast.show(notDeletedText(t, settled.error, agreed.length), { icon: 'alert', key: TOAST_KEYS.deleteUnselected })
    } else if (rechecked) toast.show(t('torrent.unselected.deleting'))
    else toast.show(t('torrent.unselected.recheckLater'), { icon: 'alert' })
  }

  const element = torrent && (
    <DeleteUnselectedDialog
      key={torrent.hash}
      hash={torrent.hash}
      files={shown}
      busy={busy}
      failure={failure}
      onConfirm={(agreed) => void confirm(torrent, agreed)}
      onClose={close}
    />
  )
  return {
    open: (files) => {
      setShown(files)
      open(target.hash)
    },
    busy,
    element: <SheetPresence>{element}</SheetPresence>,
  }
}
