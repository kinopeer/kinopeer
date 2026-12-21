import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { setAutoManagement, type Torrent } from '../api/qbittorrent'
import { SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { withAutoManagement, type AutoManagementOn } from '../torrents/categoryChange'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { qbtFailedText } from '../lib/unreachable'
import { AutoManagementDialog } from './AutoManagementDialog'
import { TOAST_KEYS } from './toastKeys'
import { useTorrentSheet } from './useTorrentSheet'

export interface AutoManagement {
  /** What the switch shows: the value being sent while it is, from anywhere, else the torrent's. */
  value: (torrent: Torrent) => boolean
  /** Whether it's being sent for the torrent, from anywhere. */
  busy: (hash: string) => boolean
  /** Turning it on opens the confirmation; turning it off is sent at once. */
  set: (torrent: Torrent, on: boolean) => void
  /** The confirmation, for the screen to render. */
  element: ReactNode
}

/**
 * Automatic management for a screen's torrent, through the app's torrent requests
 * (`useTorrentSheet`), so the switch shows the value being sent from anywhere and keeps it until a
 * poll has it. qBittorrent sets the value rather than flipping it, so nothing is read first.
 * Turning it on moves the files to the category's folder, so it's confirmed first, saying which
 * folder; turning it off leaves them where they are. A failure stays in the confirmation that shows
 * the torrent, else it's a toast, which the next try takes back.
 */
export function useAutoManagement({ torrents, offline }: {
  /** The screen's torrents: the confirmation is for one of them, and closes when it's gone. */
  torrents: Record<string, Torrent> | undefined
  offline: boolean
}): AutoManagement {
  const { torrent, open, close, pending, failure, send } = useTorrentSheet<boolean>(REQUEST_KINDS.autoManagement, torrents)
  const { t } = useTranslation()
  const toast = useToast()

  const sendValue = async (target: Torrent, on: boolean, change?: AutoManagementOn) => {
    toast.dismiss(TOAST_KEYS.autoManagement)
    const settled = await send(target, on, () => setAutoManagement([target.hash], on), {
      expect: (item) => withAutoManagement(item, on, change),
    })
    if (!settled) return
    if (settled.ok) {
      if (change?.kind === 'move' && change.folder) toast.show(t('move.moved', { location: change.folder }), { icon: 'folder' })
    } else if (!settled.showing) {
      toast.show(qbtFailedText(t, settled.error), { icon: 'alert', key: TOAST_KEYS.autoManagement })
    }
  }

  const value = (item: Torrent) => pending(item.hash) ?? item.auto_tmm
  const set = (item: Torrent, on: boolean) => (on ? open(item.hash) : void sendValue(item, false))

  const element = torrent && (
    <AutoManagementDialog
      key={torrent.hash}
      torrent={torrent}
      busy={pending(torrent.hash) !== undefined}
      offline={offline}
      failure={failure}
      onConfirm={(change) => void sendValue(torrent, true, change)}
      onClose={close}
    />
  )
  return { value, busy: (hash) => pending(hash) !== undefined, set, element: <SheetPresence>{element}</SheetPresence> }
}
