import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '../components/Checkbox'
import { Icon } from '../components/Icon'
import { cx } from '../lib/cx'
import { useFormatters } from '../lib/format'
import { buildFileTree, fileName, initiallyOpen, type FileFolder } from '../releases/fileTree'
import './FileTree.css'

export interface FileTreeProps {
  /** Their paths start with the torrent's own folder, as qBittorrent's do. */
  files: readonly { path: string; size: number }[]
  /** Whether the file at this place in `files` is ticked. */
  isSelected: (position: number) => boolean
  /** A file's box, or every file's under a folder: also those that are that way already. */
  onSelect: (positions: readonly number[], selected: boolean) => void
  /** Whether the file's change is on its way: its box, and those of the folders above it, are off. */
  isBusy?: (position: number) => boolean
  disabled?: boolean
  /** The folders opened or closed by hand when the list was left, to start as it was. */
  toggledFolders?: ReadonlySet<string>
  /** Each time a folder is opened or closed: `toggledFolders` from now on. */
  onToggledFolders?: (toggled: ReadonlySet<string>) => void
  /** What goes under a file's name in place of its size beside it. */
  fileDetails?: (position: number) => ReactNode
  /** What goes under a folder's name in place of its count and size, outside the button that opens it. */
  folderDetails?: (folder: FileFolder) => ReactNode
}

/**
 * A torrent's files as its folder tree, each file and folder with a checkbox for whether it's
 * downloaded: a folder's covers every file under it and is mixed while they differ. The add sheet's
 * picker and the torrent page's Files share it; what a box does is the caller's.
 */
export function FileTree({
  files,
  isSelected,
  onSelect,
  isBusy = () => false,
  disabled,
  toggledFolders,
  onToggledFolders,
  fileDetails,
  folderDetails,
}: FileTreeProps) {
  const { t } = useTranslation()
  const format = useFormatters()
  const tree = useMemo(() => buildFileTree(files), [files])
  // Only what was opened or closed by hand, over the folders the files start with open, which follow
  // the files: they may be renamed while the list is there.
  const [toggled, setToggled] = useState<ReadonlySet<string>>(toggledFolders ?? new Set())
  const open = initiallyOpen(tree)

  const toggle = (path: string) => {
    const next = new Set(toggled)
    if (!next.delete(path)) next.add(path)
    setToggled(next)
    onToggledFolders?.(next)
  }

  const box = (label: string, positions: readonly number[]) => {
    const selected = positions.filter(isSelected).length
    const busy = positions.some(isBusy)
    return (
      <Checkbox
        label={label}
        checked={selected === 0 ? false : selected === positions.length ? true : 'mixed'}
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        onChange={(on) => onSelect(positions, on)}
      />
    )
  }

  const fileRow = (position: number) => {
    const file = files[position]
    const label = fileName(file.path)
    const name = (
      <span className="t-cap ks-trunc ft-file-name" title={label}>
        {label}
      </span>
    )
    return (
      <li key={position} className={cx('ft-file', fileDetails && 'has-details', !isSelected(position) && 'is-off')}>
        {box(label, [position])}
        {fileDetails ? (
          <div className="ft-file-body">
            {name}
            {fileDetails(position)}
          </div>
        ) : (
          <>
            {name}
            <span className="t-cap ks-num c3 ft-file-size">{format.size(file.size)}</span>
          </>
        )}
      </li>
    )
  }

  const folderRow = (folder: FileFolder) => {
    const selected = folder.all.filter(isSelected).length
    const expanded = open.has(folder.path) !== toggled.has(folder.path)
    return (
      <li key={folder.path} className="ft-group">
        <div className={cx('ft-group-head', folderDetails && 'has-details', selected === 0 && 'is-off')}>
          {box(folder.name, folder.all)}
          <div className="ft-group-main">
            <button type="button" className="ft-group-toggle" aria-expanded={expanded} onClick={() => toggle(folder.path)}>
              <Icon name="folder" className="c2" />
              <span className="ft-group-text">
                <span className="t-body ft-group-name ks-trunc">{folder.name}</span>
                {!folderDetails && (
                  <span className="t-cap c3 ks-num">
                    {t('add.files', { count: folder.all.length })} · {format.size(folder.size)}
                  </span>
                )}
              </span>
              {selected > 0 && selected < folder.all.length && (
                <span className="t-cap ks-num ca ft-group-count">
                  {selected}/{folder.all.length}
                </span>
              )}
              <Icon name="chevron-down" size={18} className="c3 ft-chevron" />
            </button>
            {folderDetails?.(folder)}
          </div>
        </div>
        {expanded && <ul className="ft-list ft-sub">{contents(folder)}</ul>}
      </li>
    )
  }

  const contents = (folder: FileFolder) => [...folder.folders.map(folderRow), ...folder.files.map(fileRow)]

  return <ul className="ft-list">{contents(tree)}</ul>
}
