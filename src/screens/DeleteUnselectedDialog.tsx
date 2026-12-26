import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import type { TorrentFile } from '../api/qbittorrent'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { useFormatters } from '../lib/format'
import { useRequest } from '../lib/useRequest'
import { fileName } from '../releases/fileTree'
import { NotDeletedError, planDeletion } from '../torrents/deleteUnselected'
import { notDeletedText, oneOrMore } from './notDeletedText'
import './DeleteUnselectedDialog.css'

/** The files named in the confirmation; the rest are counted. */
const NAMED = 3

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
  /** With the files the person was told are deleted. */
  onConfirm: (files: TorrentFile[]) => void
  onClose: () => void
}

/**
 * Confirms deleting a torrent's files that aren't selected. It asks qBittorrent first what would be
 * deleted (`planDeletion`), so what can't be is said before the person agrees to it; the deletion
 * asks again. With nothing to agree to, it says why and only closes. `useDeleteUnselected` renders it
 * and sends the deletion.
 */
export function DeleteUnselectedDialog({ hash, files, busy, failure, onConfirm, onClose }: DeleteUnselectedDialogProps) {
  const { t } = useTranslation()
  const format = useFormatters()
  const plan = useRequest(`qbt|delete-unselected|${hash}`, (signal) => planDeletion(hash, files, signal))
  const error = failure?.error ?? plan.error
  const found = plan.data
  const some = found !== undefined && found.files.length > 0
  const asked = found ? [found.files, found.left, ...found.shared.map((group) => group.files)].flat().length : files.length
  // For these two another try may do.
  const final = error instanceof NotDeletedError && error.reason !== 'slow' && error.reason !== 'canceled'
  const refused = final || (found !== undefined && !some)

  return (
    <Dialog
      open
      onClose={onClose}
      title={refused ? t('torrent.unselected.refusedTitle', { count: oneOrMore(asked) }) : t('torrent.unselected.title')}
      icon="trash"
      tone="danger"
      actions={
        refused ? (
          <Button variant="secondary" block onClick={onClose}>
            {t('common.close')}
          </Button>
        ) : (
          <>
            <Button variant="secondary" block onClick={onClose}>
              {/* What's being deleted goes on without this. */}
              {busy ? t('common.close') : t('common.cancel')}
            </Button>
            <Button variant="danger" block loading={busy} disabled={busy || !some} onClick={() => found && onConfirm(found.files)}>
              {t('torrent.delete')}
            </Button>
          </>
        )
      }
    >
      {plan.loading && <p className="t-body c2">{t('torrent.unselected.looking')}</p>}
      {final ? (
        <p role="alert" className="t-body c2">
          {notDeletedText(t, error, asked)}
        </p>
      ) : (
        <>
          {some && (
            <>
              <p className="t-label">
                {t('torrent.unselected.size', { count: found.files.length, size: format.size(found.bytes) })}
                {!found.toTrash && ` ${t('torrent.unselected.irreversible')}`}
              </p>
              <FileNames files={found.files} />
              <p className="t-body c2">{t('torrent.unselected.recheck')}</p>
              {found.neighborsMove && <p className="t-body c2">{t('torrent.unselected.neighborsMove')}</p>}
              {found.toTrash && <p className="t-body c2">{t('torrent.unselected.trash')}</p>}
            </>
          )}
          {found?.shared.map(({ by, files: theirs }) => (
            <Fragment key={by.hash}>
              <p className="t-body c2">
                {some ? t('torrent.unselected.sharedLeft', { count: theirs.length, name: by.name }) : t('torrent.unselected.shared', { count: oneOrMore(theirs.length), name: by.name })}
              </p>
              <FileNames files={theirs} />
            </Fragment>
          ))}
          {found && found.left.length > 0 && (
            <>
              <p className="t-body c2">{some ? t('torrent.unselected.unsure', { count: found.left.length }) : t('torrent.unselected.place', { count: oneOrMore(found.left.length) })}</p>
              <FileNames files={found.left} />
            </>
          )}
          {error !== undefined && (
            <Banner tone="error" actionLabel={plan.error ? t('common.retry') : undefined} onAction={plan.retry}>
              {notDeletedText(t, error, asked)}
            </Banner>
          )}
        </>
      )}
    </Dialog>
  )
}
