import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { getSaveLocations, type Torrent } from '../api/qbittorrent'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { qbtFailedText } from '../lib/unreachable'
import { useRequest } from '../lib/useRequest'
import { autoManagementOn, type AutoManagementOn } from '../torrents/categoryChange'

export interface AutoManagementDialogProps {
  torrent: Torrent
  /** Automatic management is being sent for the torrent, from here or elsewhere. */
  busy: boolean
  /** qBittorrent is unreachable: Turn on is off. */
  offline: boolean
  /** The last try failed while this showed the torrent, and why. */
  failure?: { error: unknown }
  /** Turns it on; `target` is where the files go, unknown when qBittorrent's folders didn't load. */
  onConfirm: (target: AutoManagementOn | undefined) => void
  onClose: () => void
}

/**
 * Confirms turning automatic management on, which has qBittorrent move the files to the category's
 * folder at once: it loads qBittorrent's folders to say which folder that is, and says the move
 * without naming it when they don't load.
 */
export function AutoManagementDialog({ torrent, busy, offline, failure, onConfirm, onClose }: AutoManagementDialogProps) {
  const { t } = useTranslation()
  const where = useRequest('qbt|save-locations', (signal) => getSaveLocations(signal))
  const target = where.data && autoManagementOn(torrent, where.data)
  const loading = !where.data && !where.error

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('autoManagement.confirmTitle')}
      icon="folder"
      actions={
        <>
          <Button variant="secondary" block onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" block loading={busy} disabled={busy || loading || offline} onClick={() => onConfirm(target)}>
            {t('autoManagement.confirm')}
          </Button>
        </>
      }
    >
      <p className="t-body c2">
        {loading ? t('folders.loading') : `${whereTo(target, t)} ${t('autoManagement.decides')}`}
      </p>
      {failure && <Banner tone="error">{qbtFailedText(t, failure.error)}</Banner>}
    </Dialog>
  )
}

function whereTo(target: AutoManagementOn | undefined, t: TFunction): string {
  if (!target?.folder) return t('category.movesToCategory')
  switch (target.kind) {
    case 'move':
      return t('category.moves', { folder: target.folder })
    case 'stay':
      return t('category.stays', { folder: target.folder })
    case 'incomplete':
      return t('autoManagement.incomplete', { folder: target.folder })
  }
}
