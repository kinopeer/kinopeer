import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../components/Button'
import { ProgressBar } from '../components/ProgressBar'
import { Sheet } from '../components/Sheet'
import { useFormatters } from '../lib/format'
import { freeSpace } from '../torrents/freeSpace'
import type { TorrentMeta } from '../torrents/torrentFile'
import { FileTree } from './FileTree'

export interface FilePickerProps {
  meta: TorrentMeta
  /** Indexes into `meta.files` that won't be downloaded. */
  skipped: ReadonlySet<number>
  onChange: (skipped: ReadonlySet<number>) => void
  /** Free space where the torrent goes, as qBittorrent reports it; 0 or less means it can't tell. */
  free?: number
  /** `free` is an estimate: qBittorrent hasn't measured the disk since a delete. */
  estimate?: boolean
  /** Opens Free up space, offered while the selected files don't fit. */
  onFreeUp?: () => void
  /** The folders to start with open, as the picker was left; else initiallyOpen's. */
  openFolders?: ReadonlySet<string>
  /** Each time a folder is opened or closed, so the picker can start as it was left. */
  onOpenFolders?: (open: ReadonlySet<string>) => void
  subtitle: string
  onDone: () => void
}

/** The torrent's files with its own folder, which .torrent paths leave out, as qBittorrent's have it. */
function filesOf(meta: TorrentMeta): TorrentMeta['files'] {
  const single = meta.files.length === 1 && meta.files[0].path === meta.name
  return single || !meta.name ? meta.files : meta.files.map((file) => ({ ...file, path: `${meta.name}/${file.path}` }))
}

/**
 * Full-height sheet to pick which files of a torrent to download, as a folder tree, over the add
 * sheet: Done, Escape, a swipe or the backdrop come back to it, with what's picked kept.
 */
export function FilePicker({ meta, skipped, onChange, free: reported, estimate, onFreeUp, openFolders, onOpenFolders, subtitle, onDone }: FilePickerProps) {
  const { t } = useTranslation()
  const format = useFormatters()
  const files = useMemo(() => filesOf(meta), [meta])

  const setFiles = (indexes: readonly number[], selected: boolean) => {
    const next = new Set(skipped)
    for (const index of indexes) {
      if (selected) next.delete(index)
      else next.add(index)
    }
    onChange(next)
  }
  const selectedCount = meta.files.length - skipped.size
  const selectedSize = meta.files.reduce((sum, file, index) => (skipped.has(index) ? sum : sum + file.size), 0)
  const free = freeSpace(reported)
  const tooBig = free !== undefined && selectedSize > free

  return (
    <Sheet
      open
      onClose={onDone}
      title={t('add.selectFiles')}
      subtitle={subtitle}
      size="lg"
      footer={
        <div className="fp-foot">
          <div className="fp-summary-row">
            <div className="fp-summary">
              <span className="t-label ks-num fp-count" aria-live="polite">
                {t('add.selectedSummary', {
                  selected: selectedCount,
                  count: meta.files.length,
                  size: format.size(selectedSize),
                })}
              </span>
              {free !== undefined && (
                <span className={tooBig ? 't-cap ks-num c-err' : 't-cap ks-num c3'}>
                  {tooBig
                    ? t('add.notEnough')
                    : t('common.freeSpace', {
                        size: estimate ? t('common.approximately', { value: format.size(free) }) : format.size(free),
                      })}
                </span>
              )}
            </div>
            {tooBig && onFreeUp && (
              <Button variant="secondary" size="sm" onClick={onFreeUp}>
                {t('freeUp.title')}
              </Button>
            )}
          </div>
          {free !== undefined && (
            <ProgressBar
              value={Math.min(1, selectedSize / free)}
              status={tooBig ? 'error' : 'downloading'}
              label={t('add.diskUsage')}
            />
          )}
          <Button variant="primary" block disabled={selectedCount === 0} onClick={onDone}>
            {t('common.done')}
          </Button>
        </div>
      }
    >
      <div className="fp-actions">
        <Button variant="secondary" size="sm" onClick={() => onChange(new Set())}>
          {t('common.selectAll')}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => onChange(new Set(meta.files.keys()))}>
          {t('common.selectNone')}
        </Button>
      </div>
      <FileTree
        files={files}
        isSelected={(index) => !skipped.has(index)}
        onSelect={setFiles}
        openFolders={openFolders}
        onOpenFolders={onOpenFolders}
      />
    </Sheet>
  )
}
