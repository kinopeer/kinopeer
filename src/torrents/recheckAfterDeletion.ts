import { getTorrentFiles, recheckTorrents, removeTags, setFilePriority, type Torrent, type TorrentFile } from '../api/qbittorrent'
import { RECHECK_TAG, awaitsRecheck, temporaryFor } from './deleteUnselected'
import { stateLag } from './stateLag'
import { downloadStatus, isRechecking } from './status'
import type { SyncState } from './sync'
import { unselectedOnDisk } from './unselectedFiles'

/** The rechecks of one torrent a page knows of, at most: a second for a disk that removed the files only after the first read them. */
const MAX_RECHECKS = 2

/** Sets a file's priority to another and back, which has qBittorrent go by every file's again. */
async function renewPriorities(hash: string, { index, priority }: TorrentFile): Promise<void> {
  await setFilePriority(hash, [index], priority === 1 ? 6 : 1)
  await setFilePriority(hash, [index], priority)
}

/**
 * Rechecks a torrent whose files were deleted. Of a torrent it had whole, qBittorrent forgets in a
 * recheck which files aren't selected, though it still says so of them, and downloads the deleted ones
 * again (seen on 4.6.0 and 5.2.0, and on 5.3.1 with no file selected). So the priorities are renewed
 * right after the recheck is taken, before anything can be downloaded. With no file selected that waits
 * for the check's end (`step`): during it 5.3.1 stops the torrent with an error.
 */
export async function recheckDeleted(hash: string): Promise<void> {
  const selected = (await getTorrentFiles(hash)).find((file) => file.priority > 0)
  await recheckTorrents([hash])
  if (selected) await renewPriorities(hash, selected)
}

interface Followed {
  /** When this page's last recheck went out (ms since epoch): a poll sent before says nothing of it. */
  since: number
  /** The rechecks this page had qBittorrent take, or the one it saw that another page began. */
  rechecks: number
  /** The files deleted, by index, on the page that deleted them. */
  deleted?: ReadonlySet<number>
  /** A check was seen, whoever asked for it. */
  checked: boolean
  busy: boolean
  /** The tag is taken off. */
  done: boolean
}

export interface RecheckAfterDeletion {
  /** This page deleted the files, and had qBittorrent take the recheck or not. */
  deleted: (hash: string, files: readonly { index: number }[], rechecked: boolean) => void
  /**
   * A poll's answer, sent at `requestedAt`: takes each torrent with `RECHECK_TAG` one step on, but
   * those `busy` says are being deleted from here. `onLeft` hears how many of the files deleted are
   * still there after the last check.
   */
  follow: (state: SyncState, requestedAt: number, busy: (hash: string) => boolean, onLeft: (torrent: Torrent, count: number) => void) => void
  /** For tests. */
  clear: () => void
}

/**
 * Sees the recheck after deleted files through, on any page of Kinopeer: the one that deleted them,
 * another device, or one opened after that one was closed. A torrent with `RECHECK_TAG` is rechecked;
 * one whose temporary torrent is still there is left alone, since its files may be being deleted just
 * now. qBittorrent drops that torrent from its list before the files are off the disk, so a check may
 * still find them: then it's done once more, and files there after that are said not to be deleted. The
 * tag goes either way, or the checks would never end. A recheck sent twice is only a check begun again.
 *
 * A check is over when it was seen and then isn't. One too short to be seen, begun and done between two
 * refreshes of qBittorrent, counts as over by a poll sent `stateLag` after it was asked for. Should
 * qBittorrent refresh later than that, the files read as gone, since it zeroes their progress as it
 * takes the recheck: only the second check is missed, and nothing more is deleted.
 */
export function createRecheckAfterDeletion(): RecheckAfterDeletion {
  const followed = new Map<string, Followed>()

  const step = async (torrent: Torrent, own: Followed, onLeft: (torrent: Torrent, count: number) => void) => {
    const recheck = async () => {
      await recheckDeleted(torrent.hash)
      own.rechecks++
      own.checked = false
    }
    if (own.rechecks === 0) return recheck()
    const files = await getTorrentFiles(torrent.hash)
    const left = unselectedOnDisk(files).filter((file) => own.deleted?.has(file.index) ?? file.progress >= 1)
    if (left.length > 0 && own.rechecks < MAX_RECHECKS) return recheck()
    if (files.every((file) => file.priority === 0)) await renewPriorities(torrent.hash, files[0])
    await removeTags([torrent.hash], [RECHECK_TAG])
    own.done = true
    own.checked = false
    // Another page's deletion may have left some on purpose, so only the one that deleted them can say.
    if (left.length > 0 && own.deleted) onLeft(torrent, left.length)
  }

  return {
    deleted(hash, files, rechecked) {
      followed.set(hash, {
        rechecks: rechecked ? 1 : 0,
        since: Date.now(),
        deleted: new Set(files.map((file) => file.index)),
        checked: false,
        busy: false,
        done: false,
      })
    },
    follow(state, requestedAt, busy, onLeft) {
      for (const torrent of Object.values(state.torrents)) {
        const { hash } = torrent
        if (busy(hash)) continue
        let own = followed.get(hash)
        if (own && (own.busy || requestedAt < own.since)) continue
        const settling = own !== undefined && !own.checked && requestedAt < own.since + stateLag()
        // The page that deleted the files goes on though another took the tag off, as only it can say some are left.
        if (!awaitsRecheck(torrent) && (!own?.deleted || own.done)) {
          followed.delete(hash)
          continue
        }
        if (temporaryFor(Object.values(state.temporary), hash).length > 0) continue
        // Tagged again since: another deletion, from another page.
        if (!own || (own.done && !settling)) followed.set(hash, (own = { rechecks: 0, since: 0, checked: false, busy: false, done: false }))
        if (downloadStatus(torrent) === 'checking') {
          // Being moved or loaded isn't a check, though its files can't be read meanwhile either.
          if (isRechecking(torrent)) {
            own.checked = true
            own.rechecks ||= 1
          }
          continue
        }
        if (settling) continue
        // No tag any more: another page saw a check through, whether or not this one could begin it.
        if (!awaitsRecheck(torrent)) own.rechecks ||= 1
        const current = own
        current.busy = true
        void step(torrent, current, onLeft)
          // qBittorrent didn't answer: the next poll that is answered tries again.
          .catch(() => {})
          .finally(() => {
            current.busy = false
            current.since = Date.now()
          })
      }
    },
    clear: () => followed.clear(),
  }
}

/** The page's. */
export const recheckAfterDeletion = createRecheckAfterDeletion()
