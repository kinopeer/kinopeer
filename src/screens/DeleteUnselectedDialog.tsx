import { useTranslation } from 'react-i18next'
import type { TorrentFile } from '../api/qbittorrent'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { useFormatters } from '../lib/format'
import { useRequest } from '../lib/useRequest'
import { fileName } from '../releases/fileTree'
import { planDeletion } from '../torrents/deleteUnselected'
import { notDeletedText } from './notDeletedText'
import './DeleteUnselectedDialog.css'

/** The files named in the confirmation; the rest are counted. */
const NAMED = 5

function FileNames({ files }: { files: readonly TorrentFile[] }) {
  const { t } = useTranslation()
  return (
    <ul className="t-cap c2 delete-unselected-names">
      {files.slice(0, NAMED).map((file) => (
        <li key={file.index} className="ks-trunc">
          {fileName(file.name)}
        </li>
      ))}
      {files.length > NAMED && <li>{t('torrent.unselected.more', { count: files.length - NAMED })}</li>}
    </ul>
  )
}

export interface DeleteUnselectedDialogProps {
  hash: string
  /** The files to delete, as the list showed them when this opened. */
  files: TorrentFile[]
  /** They're being deleted. */
  busy: boolean
  /** Deleting them failed while this showed the torrent, and why. */
  failure?: { error: unknown }
  onConfirm: () => void
  onClose: () => void
}

/**
 * Confirms deleting a torrent's files that aren't selected. It asks qBittorrent first what would be
 * deleted (`planDeletion`), so what can't be is said before the person agrees to it; the deletion
 * asks again. `useDeleteUnselected` renders it and sends the deletion.
 */
export function DeleteUnselectedDialog({ hash, files, busy, failure, onConfirm, onClose }: DeleteUnselectedDialogProps) {
  const { t } = useTranslation()
  const format = useFormatters()
  const plan = useRequest(`qbt|delete-unselected|${hash}`, (signal) => planDeletion(hash, files, signal))
  const error = failure?.error ?? plan.error
  const found = plan.data

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('torrent.unselected.title')}
      icon="trash"
      tone="danger"
      actions={
        <>
          <Button variant="secondary" block onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" block loading={busy} disabled={busy || !found?.files.length} onClick={onConfirm}>
            {t('torrent.delete')}
          </Button>
        </>
      }
    >
      {!found && !plan.error && <p className="t-body c2">{t('torrent.unselected.looking')}</p>}
      {found && found.files.length > 0 && (
        <>
          <p className="t-label">{t('torrent.unselected.size', { count: found.files.length, size: format.size(found.bytes) })}</p>
          <FileNames files={found.files} />
          <p className="t-body c2">{t('torrent.unselected.recheck')}</p>
          {found.toTrash && <p className="t-body c2">{t('torrent.unselected.trash')}</p>}
        </>
      )}
      {found && found.left.length > 0 && (
        <>
          <p className="t-body c2">{t('torrent.unselected.unsure', { count: found.left.length })}</p>
          <FileNames files={found.left} />
        </>
      )}
      {error !== undefined && <Banner tone="error">{notDeletedText(t, error)}</Banner>}
    </Dialog>
  )
}
