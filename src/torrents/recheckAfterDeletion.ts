import { addTags, getTorrentFiles, getTorrents, recheckTorrents, removeTags, toggleFirstLastPiecePrio, type Torrent, type TorrentFile } from '../api/qbittorrent'
import { RECHECK_TAG } from './deleteUnselected'
import { stateLag } from './stateLag'
import { downloadStatus, isRechecking } from './status'
import type { SyncState } from './sync'
import { unselectedOnDisk } from './unselectedFiles'

/**
 * Whether a check has begun, by qBittorrent's answers rather than the poll's, which show it only at
 * qBittorrent's next refresh. From the moment it takes the recheck until then the files' progress is 0 while
 * the torrent's is still what it was, so the files are read first: a refresh between the two answers is in the
 * second. Both are 0 of a torrent with nothing downloaded or its files missing, which a recheck is for when
 * they were put in place by hand.
 */
async function hasBegun(hash: string, files: readonly TorrentFile[]): Promise<boolean> {
  const [torrent] = await getTorrents({ hashes: [hash] })
  if (!torrent) return false
  return isRechecking(torrent) || torrent.state === 'checkingResumeData' || (torrent.progress > 0 && files.every((file) => file.progress === 0))
}

/**
 * Rechecks a torrent, every recheck Kinopeer asks for. None is asked for during a check: a second one may leave
 * it standing until the torrent is stopped and started (seen on 4.6.0, 5.2.0 and 5.3.1). The rest is done
 * then too, so one that failed half way is finished by asking again.
 *
 * Of a torrent it had whole, qBittorrent forgets in a recheck which files aren't selected, though it still
 * says so of them, and downloads the deleted ones again: libtorrent before 2.0.12, which 4.6.0 and 5.2.0
 * have, makes its list of the pieces to download anew without the files' priorities. The switch for the first
 * and last pieces, flipped and flipped back, sets every piece's priority anew by the files selected, and
 * libtorrent takes requests in turn, so sent after the recheck it always finds the new list. A file's own
 * priority set anew would do too, but from 5.0 with `.!qB` on that renames every file not checked yet, those
 * kept and one still being deleted, which then stays.
 */
export async function recheckTorrent(hash: string): Promise<void> {
  if (!(await hasBegun(hash, await getTorrentFiles(hash)))) await recheckTorrents([hash])
  await toggleFirstLastPiecePrio([hash])
  await toggleFirstLastPiecePrio([hash])
}

/**
 * Rechecks a torrent whose files were deleted, then takes its `RECHECK_TAG` off. Until then the torrent's page
 * offers this again on any device, so a call that fails leaves the tag.
 */
export async function recheckDeleted(hash: string): Promise<void> {
  await recheckTorrent(hash)
  await removeTags([hash], [RECHECK_TAG])
}

interface Followed {
  /** The files deleted, by index. */
  deleted: ReadonlySet<number>
  /** Rechecked a second time already. */
  again: boolean
  /** When the last request here settled (ms since epoch): a poll sent before says nothing of it. */
  since: number
  /** The check was seen. */
  checked: boolean
  busy: boolean
}

export interface RecheckAfterDeletion {
  /** This page deleted the files, and had qBittorrent recheck the torrent. */
  deleted: (hash: string, files: readonly { index: number }[]) => void
  /**
   * A poll's answer, sent at `requestedAt`. `onLeft` hears how many of the files deleted are still there
   * after the last check. A torrent `busy` says has another deletion on its way from here waits for it.
   */
  follow: (state: SyncState, requestedAt: number, busy: (hash: string) => boolean, onLeft: (count: number) => void) => void
  /** For tests. */
  clear: () => void
}

/**
 * Looks, on the page that deleted a torrent's files and only there, whether they're gone once the recheck is
 * over. qBittorrent drops the temporary torrent from its list before the files are off the disk, so the check
 * may still find them: then it's done once more, and files there after that are said not to be deleted. With
 * the page closed nobody says it, but the files show as on the disk again, to be deleted anew.
 *
 * A check is over when it was seen and then isn't, or, too short to be seen, by a poll sent `stateLag` after
 * it was asked for.
 */
export function createRecheckAfterDeletion(): RecheckAfterDeletion {
  const followed = new Map<string, Followed>()

  const step = async (hash: string, own: Followed, onLeft: (count: number) => void) => {
    /** Unless deleted from here again meanwhile. */
    const forget = () => void (followed.get(hash) === own && followed.delete(hash))
    const left = unselectedOnDisk(await getTorrentFiles(hash)).filter((file) => own.deleted.has(file.index))
    if (left.length > 0 && !own.again) {
      // For the torrent's page to offer the recheck if this one isn't through, as the first.
      await addTags([hash], [RECHECK_TAG])
      own.again = true
      own.checked = false
      await recheckDeleted(hash).catch(forget)
      return
    }
    forget()
    if (left.length > 0) onLeft(left.length)
  }

  return {
    deleted(hash, files) {
      followed.set(hash, { deleted: new Set(files.map((file) => file.index)), again: false, since: Date.now(), checked: false, busy: false })
    },
    follow(state, requestedAt, busy, onLeft) {
      for (const [hash, own] of followed) {
        const torrent: Torrent | undefined = state.torrents[hash]
        if (!torrent) {
          followed.delete(hash)
          continue
        }
        if (own.busy || busy(hash) || requestedAt < own.since) continue
        if (downloadStatus(torrent) === 'checking') {
          // Being moved or loaded isn't a check, though its files can't be read meanwhile either.
          own.checked ||= isRechecking(torrent)
          continue
        }
        if (!own.checked && requestedAt < own.since + stateLag()) continue
        own.busy = true
        void step(hash, own, onLeft)
          // qBittorrent didn't answer: the next poll that is answered tries again.
          .catch(() => {})
          .finally(() => {
            own.busy = false
            own.since = Date.now()
          })
      }
    },
    clear: () => followed.clear(),
  }
}

/** The page's. */
export const recheckAfterDeletion = createRecheckAfterDeletion()
