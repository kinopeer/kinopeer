import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { deleteTorrents, type Torrent } from '../api/qbittorrent'
import { useToast } from '../components/Toast'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { forgetMatches } from '../torrents/serverMatches'
import { qbtFailedText } from '../lib/unreachable'
import { DeleteTorrentDialog } from './DeleteTorrentDialog'
import { TOAST_KEYS } from './toastKeys'
import { useTorrentAction } from './useTorrentAction'
import { findTorrent, refTo, type TorrentRef } from './useTorrentOverlay'

/** What a delete expects of its torrents: gone from every screen. */
const gone = () => undefined

export interface DeleteTorrents {
  /**
   * Opens the confirmation for torrents among `torrents`: a row's, or the selection. `onDone` runs
   * once the delete of those it shows went through, so the More menu under it closes too.
   */
  open: (targets: readonly Torrent[], onDone?: () => void) => void
  /** The confirmation, for the screen to render. */
  element: ReactNode
}

/**
 * Deleting torrents for a screen: the confirmation for some of its torrents, and the delete itself,
 * which outlives it (`useTorrentAction`), so a confirmation opened again for a torrent being deleted,
 * here or elsewhere, shows it busy and it never goes out twice. Once qBittorrent took it, a toast
 * says so, the torrents' titles are forgotten, they're gone from every screen until a poll sent
 * after has the final word, and the screen hears of it while it's here. A failure stays in the
 * confirmation that shows the torrents, else it's a toast, which the next try takes back.
 */
export function useDeleteTorrents({ torrents, titleOf, onDeleting, onDeleted, withFiles: filesAlways }: {
  /** The screen's torrents: the confirmation is for some of them, and closes when they're gone. */
  torrents: Record<string, Torrent> | undefined
  /** What a torrent is called on the screen. */
  titleOf: (torrent: Torrent) => string
  /** As this screen sends a delete, and with false once one failed or nothing was sent. */
  onDeleting?: (deleting: boolean) => void
  /** After qBittorrent deleted torrents this screen sent, while the screen is here: those it deleted. */
  onDeleted?: (deleted: readonly Torrent[]) => void
  /** Their files are always deleted too, so the confirmation says so rather than asking. */
  withFiles?: boolean
}): DeleteTorrents {
  const { t } = useTranslation()
  const toast = useToast()
  const [confirming, setConfirming] = useState<TorrentRef[] | null>(null)
  const [failure, setFailure] = useState<{ error: unknown }>()
  // Set by open, dropped with the confirmation: a delete that goes through after a cancel closes nothing more.
  const done = useRef<(() => void) | undefined>(undefined)
  // Without those that went away or were replaced since; none left, the confirmation is forgotten, so
  // it doesn't open again if the same torrent is back. Not before the screen's first answer.
  const shown = (confirming ?? []).flatMap((ref) => findTorrent(torrents, ref) ?? [])
  if (confirming && torrents && shown.length === 0) setConfirming(null)

  // The confirmation shows its torrents, so it says how a delete of them went, wherever it was sent
  // from: it keeps those left, closing once none is, or shows the failure.
  const { busy, send } = useTorrentAction(
    REQUEST_KINDS.delete,
    shown.length > 0
      ? {
          torrents: shown,
          settled: (outcome, targets) => {
            if (!outcome.ok) return setFailure({ error: outcome.error })
            const remaining = shown.filter((item) => !targets.some((target) => target.hash === item.hash))
            setConfirming((refs) => {
              const left = refs?.filter((ref) => !targets.some((item) => item.hash === ref.hash)) ?? []
              return left.length > 0 ? left : null
            })
            if (remaining.length === 0) {
              const then = done.current
              done.current = undefined
              then?.()
            }
          },
        }
      : undefined,
  )

  // Unset once the screen is gone, so a delete that settles after it (the torrent page left) doesn't
  // move the app.
  const deleted = useRef(onDeleted)
  useLayoutEffect(() => {
    deleted.current = onDeleted
    return () => {
      deleted.current = undefined
    }
  })

  const remove = async (targets: readonly Torrent[], withFiles: boolean) => {
    toast.dismiss(TOAST_KEYS.delete)
    setFailure(undefined)
    onDeleting?.(true)
    let sent: string[] = []
    const settled = await send(
      targets,
      withFiles,
      (hashes) => {
        sent = hashes
        return deleteTorrents(hashes, withFiles)
      },
      { expect: gone },
    )
    if (!settled?.ok) onDeleting?.(false)
    if (!settled) return
    if (!settled.ok) {
      if (!settled.showing) toast.show(qbtFailedText(t, settled.error), { icon: 'alert', key: TOAST_KEYS.delete })
      return
    }
    void forgetMatches(sent)
    toast.show(
      sent.length > 1
        ? t(withFiles ? 'downloads.deletedManyFiles' : 'downloads.deletedMany', { count: sent.length })
        : t(withFiles ? 'downloads.deletedFiles' : 'downloads.deleted'),
    )
    deleted.current?.(targets.filter((target) => sent.includes(target.hash)))
  }

  // The same function from render to render, so Downloads' memoized rows can take it.
  const open = useCallback((targets: readonly Torrent[], onDone?: () => void) => {
    done.current = onDone
    setConfirming(targets.map(refTo))
    setFailure(undefined)
  }, [])

  const element = shown.length > 0 && (
    <DeleteTorrentDialog
      torrents={shown}
      title={titleOf(shown[0])}
      busy={shown.some((item) => busy(item.hash))}
      failure={failure}
      withFiles={filesAlways}
      onConfirm={(withFiles) => void remove(shown, withFiles)}
      onClose={() => {
        done.current = undefined
        setConfirming(null)
      }}
    />
  )
  return { open, element }
}
