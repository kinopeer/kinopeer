import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FilePriority, Torrent, TorrentFile } from '../api/qbittorrent'
import { Accordion } from '../components/Accordion'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Icon } from '../components/Icon'
import { ProgressBar } from '../components/ProgressBar'
import { useFormatters } from '../lib/format'
import { fileName, type FileFolder } from '../releases/fileTree'
import { isRechecking, type DownloadStatus } from '../torrents/status'
import { awaitsRecheck } from '../torrents/deleteUnselected'
import { bytesOnDisk, unselectedOnDisk } from '../torrents/unselectedFiles'
import { useTorrentFiles } from '../torrents/useTorrentFiles'
import { FileTree } from './FileTree'
import { useCancelDeletion } from './useCancelDeletion'
import { useDeleteUnselected } from './useDeleteUnselected'
import { useFilePriorities } from './useFilePriorities'
import { useFinishDeletion } from './useFinishDeletion'

export interface TorrentFilesProps {
  torrent: Torrent
  /** The torrent's status, for the color of the progress bars. */
  status: DownloadStatus
  /** qBittorrent is unreachable, or the torrent is being deleted: priorities can't be changed. */
  disabled?: boolean
  /** A deletion of its files that was begun, here or elsewhere, and isn't through: its temporary torrent is there. */
  interrupted?: boolean
}

/** A ticked file's priority: qBittorrent's 6 and 7 are both High here. */
type PriorityChoice = 'normal' | 'high'

const NORMAL: FilePriority = 1
const PRIORITY_VALUE: Record<PriorityChoice, FilePriority> = { normal: NORMAL, high: 6 }

function priorityChoice(priority: FilePriority): PriorityChoice {
  return priority === NORMAL ? 'normal' : 'high'
}

/** Whether qBittorrent downloads the file. */
const isSelected = (file: TorrentFile) => file.priority !== 0

interface PrioritySelectProps {
  label: string
  /** `mixed` for a folder whose files differ. */
  value: PriorityChoice | 'mixed'
  busy: boolean
  disabled?: boolean
  onChange: (priority: FilePriority) => void
}

/** The priority picker of a file or a folder, as a chip. */
function PrioritySelect({ label, value, busy, disabled, onChange }: PrioritySelectProps) {
  const { t } = useTranslation()
  return (
    <span className={value === 'high' ? 'ks-chip is-on tf-priority' : 'ks-chip tf-priority'}>
      <select
        aria-label={label}
        value={value}
        aria-busy={busy || undefined}
        disabled={disabled || busy}
        onChange={(event) => onChange(PRIORITY_VALUE[event.target.value as PriorityChoice])}
      >
        {value === 'mixed' && (
          <option value="mixed" disabled hidden>
            {t('torrent.priorityMixed')}
          </option>
        )}
        <option value="normal">{t('torrent.priorityNormal')}</option>
        <option value="high">{t('torrent.priorityHigh')}</option>
      </select>
      <Icon name="chevron-down" size={14} />
    </span>
  )
}

/**
 * A torrent's files as its folder tree (`FileTree`), ticked when qBittorrent downloads them, with
 * their progress and, for the ticked ones, their priority, in a section that's closed at first and
 * polls the files only while open; their count shows once the list has loaded. Ticking gives a file
 * the Normal priority, and a folder's box changes only the files that aren't that way yet, so those
 * on High stay there. A folder's priority is its ticked files', Mixed while they differ, and sets
 * only them, so it brings back nothing that was unticked. A change is on its way while the controls
 * of the files it's for are off, and of the folders above them (`useFilePriorities`), so two
 * changes never race for a file.
 *
 * Under the list, the files that aren't ticked and are on disk can be deleted (`useDeleteUnselected`),
 * whenever they were unticked, by a button that stays in view while the list scrolls (`.tf-delete`). From then until the recheck is asked for nothing in the list can be
 * changed, since qBittorrent still counts them as downloaded: one ticked again would stay broken. A
 * deletion cut off before it was through can be begun again there, or ended (`useCancelDeletion`), which
 * is the only way out when no file is left to delete. One cut off after that, with the files gone and no
 * recheck asked for, has a button for it (`useFinishDeletion`).
 */
export function TorrentFiles({ torrent, status, disabled: off, interrupted }: TorrentFilesProps) {
  const { t } = useTranslation()
  const format = useFormatters()
  const [open, setOpen] = useState(false)
  // Closed, the list isn't polled; the last one stays for the count and for opening it again.
  const list = useTorrentFiles(torrent.hash, open)
  const { failed } = list
  const priorities = useFilePriorities(torrent, list)
  const { files } = priorities

  const deletion = useDeleteUnselected(torrent)
  const cancellation = useCancelDeletion(torrent)
  const finishing = useFinishDeletion(torrent)
  // Once the recheck began, the temporary torrent is only still in the poll's last answer.
  const cutOff = interrupted && !isRechecking(torrent)
  const awaiting = awaitsRecheck(torrent) && !cutOff
  const disabled = off || deletion.busy || awaiting
  // What's on disk isn't known while it's being read or moved, but for the ones being deleted from here.
  const deletable = files && (deletion.busy || (status !== 'checking' && !awaiting)) ? unselectedOnDisk(files) : []
  // A check may be the recheck, its page about to take the tag off; one that didn't leaves it for after.
  const notRechecked = awaiting && !deletion.busy && status !== 'checking'

  const treeFiles = useMemo(() => files?.map((file) => ({ path: file.name, size: file.size })), [files])
  // Kept here, since the list itself goes when the section is closed.
  const [toggledFolders, setToggledFolders] = useState<ReadonlySet<string>>()

  // Positions in the list, which the tree is built from; the requests take qBittorrent's indexes.
  const filesAt = (positions: readonly number[]) => positions.map((position) => files![position])
  const send = (changed: TorrentFile[], priority: FilePriority) =>
    priorities.set(changed.map((file) => file.index), priority)

  const fileDetails = (position: number) => {
    const file = files![position]
    const label = fileName(file.name)
    const selected = isSelected(file)
    return (
      <div className="tf-details">
        <div className="tf-progress">
          <span className="t-cap ks-num c3 tf-size">
            {format.percent(file.progress)} · {format.size(file.size)}
          </span>
          <ProgressBar
            value={file.progress}
            status={!selected ? 'paused' : file.progress >= 1 ? 'completed' : status}
            label={t('common.progressOf', { name: label })}
            className={selected ? undefined : 'tf-bar-off'}
          />
        </div>
        {selected && (
          <PrioritySelect
            label={t('torrent.priorityOf', { name: label })}
            value={priorityChoice(file.priority)}
            busy={priorities.busy(file.index)}
            disabled={disabled}
            onChange={(priority) => send([file], priority)}
          />
        )}
      </div>
    )
  }

  const folderDetails = (folder: FileFolder) => {
    const inside = filesAt(folder.all)
    const done = inside.reduce((sum, file) => sum + file.size * file.progress, 0)
    const selected = inside.filter(isSelected)
    const choices = new Set(selected.map((file) => priorityChoice(file.priority)))
    return (
      <div className="tf-details tf-folder">
        <span className="t-cap ks-num c3 tf-progress">
          {/* Where they take two lines, a dot stays at the end of the first. */}
          {t('add.files', { count: folder.all.length })}
          {'\u00a0· '}
          {format.size(folder.size)}
          {'\u00a0· '}
          {format.percent(folder.size ? done / folder.size : 0)}
        </span>
        {selected.length > 0 && (
          <PrioritySelect
            label={t('torrent.priorityOfFolder', { name: folder.name })}
            value={choices.size === 1 ? [...choices][0] : 'mixed'}
            busy={inside.some((file) => priorities.busy(file.index))}
            disabled={disabled}
            onChange={(priority) => send(selected, priority)}
          />
        )}
      </div>
    )
  }

  return (
    <Accordion
      heading
      bodyClassName="tf-body"
      title={
        <>
          {t('torrent.files')} {files && <span className="c3 ks-num tf-count">{files.length}</span>}
        </>
      }
      open={open}
      onOpenChange={setOpen}
      aria-busy={open && files === undefined}
    >
      {failed && files === undefined && <Banner tone="error">{t('torrent.filesFailed')}</Banner>}
      {files === undefined ? (
        !failed && (
          <div role="status" className="tf-loading">
            <span className="sr-only">{t('torrent.filesLoading')}</span>
            {[0, 1, 2].map((row) => (
              <div key={row} className="ks-skel tf-skel" aria-hidden="true" />
            ))}
          </div>
        )
      ) : files.length === 0 ? (
        <p className="t-body c2">{t('torrent.filesMetadata')}</p>
      ) : (
        <>
          <FileTree
            files={treeFiles!}
            isSelected={(position) => isSelected(files[position])}
            onSelect={(positions, on) =>
              send(filesAt(positions).filter((file) => isSelected(file) !== on), on ? NORMAL : 0)
            }
            isBusy={(position) => priorities.busy(files[position].index)}
            disabled={disabled}
            toggledFolders={toggledFolders}
            onToggledFolders={setToggledFolders}
            fileDetails={fileDetails}
            folderDetails={folderDetails}
          />
          {((cutOff && !deletion.busy) || notRechecked) && (
            <div className="tf-notice">
              {cutOff ? (
                <Banner
                  icon="alert"
                  actionLabel={t('torrent.unselected.cancelDeletion')}
                  onAction={() => void cancellation.cancel()}
                  actionDisabled={off || cancellation.busy}
                  wrapActions
                >
                  {deletable.length > 0 ? t('torrent.unselected.interrupted') : t('torrent.unselected.interruptedNone')}
                </Banner>
              ) : (
                <Banner
                  icon="alert"
                  actionLabel={t('torrent.recheck')}
                  onAction={() => void finishing.finish()}
                  actionDisabled={off || finishing.busy}
                  wrapActions
                >
                  {t('torrent.unselected.notRechecked')}
                </Banner>
              )}
            </div>
          )}
          {deletable.length > 0 && (
            <div className="tf-delete">
              <Button
                variant="danger-ghost"
                icon="trash"
                block
                loading={deletion.busy}
                disabled={disabled || cancellation.busy || files.some((file) => priorities.busy(file.index))}
                onClick={() => deletion.open(deletable)}
              >
                {t('torrent.unselected.delete', {
                  count: deletable.length,
                  size: format.size(deletable.reduce((sum, file) => sum + bytesOnDisk(file), 0)),
                })}
              </Button>
            </div>
          )}
        </>
      )}
      {deletion.element}
    </Accordion>
  )
}
