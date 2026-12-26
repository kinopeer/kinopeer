import { getTorrentFiles, getTorrents, recheckTorrents, removeTags, setFilePriority, type Torrent, type TorrentFile } from '../api/qbittorrent'
import { RECHECK_TAG, awaitsRecheck, temporaryFor } from './deleteUnselected'
import { readRefreshInterval, stateLag } from './stateLag'
import { downloadStatus, isRechecking } from './status'
import type { SyncState } from './sync'
import { unselectedOnDisk } from './unselectedFiles'

/** The rechecks of one torrent a page knows of, at most: a second for a disk that removed the files only after the first read them. */
const MAX_RECHECKS = 2

type Renewed = Pick<TorrentFile, 'index' | 'priority'>

/** How renewing the priorities went. */
export interface Renewal {
  /** The file it was done by, as it was before, when it failed: it may have been left with another priority. */
  leftover?: Renewed
}

/** The priority set for a moment. A page gone meanwhile leaves the file with it: High for Normal, Normal for the others. */
const otherThan = (priority: number) => (priority === 1 ? 6 : 1)

/**
 * The file whose priority to renew the others by: a selected one, or with none the smallest, since a page
 * gone halfway leaves it selected, to be downloaded.
 */
const toRenew = (files: readonly TorrentFile[]): Renewed =>
  files.find((file) => file.priority > 0) ?? files.reduce((least, file) => (file.size < least.size ? file : least))

/** Sets the file's priority to another and back, which has qBittorrent go by every file's again. */
async function renewPriorities(hash: string, { index, priority }: Renewed): Promise<void> {
  await setFilePriority(hash, [index], otherThan(priority))
  await setFilePriority(hash, [index], priority)
}

/**
 * Whether a check has begun, by qBittorrent's answers rather than the poll's, which show it only at
 * qBittorrent's next refresh. The files' progress is 0 from the moment it takes the recheck until then, so
 * they're read first: a refresh between the two answers is in the second. With nothing downloaded there is
 * nothing to recheck either.
 */
async function hasBegun(hash: string, files: readonly TorrentFile[]): Promise<boolean> {
  if (files.every((file) => file.progress === 0)) return true
  const [torrent] = await getTorrents({ hashes: [hash] })
  return torrent !== undefined && (isRechecking(torrent) || torrent.state === 'checkingResumeData')
}

/**
 * Rechecks a torrent whose files were deleted, unless a check has begun already: one asked for during
 * another leaves the torrent checking until it's stopped and started (seen on 4.6.0, 5.2.0 and 5.3.1).
 *
 * Of a torrent it had whole, qBittorrent forgets in a recheck which files aren't selected, though it still
 * says so of them, and downloads the deleted ones again: libtorrent before 2.0.12, which 4.6.0 and 5.2.0
 * have, makes its list of the pieces to download anew without the files' priorities. It takes requests in
 * turn, so a priority changed after the recheck, however soon, is applied to the new list: the priorities
 * are renewed right after it, before anything can be downloaded, by a page that finds a check another began
 * as it sees it, and at the check's end (`step`), so a failure here is left to that. With no file selected only then:
 * during the check 5.3.1 stops the torrent with an error.
 */
export async function recheckDeleted(hash: string): Promise<Renewal> {
  const files = await getTorrentFiles(hash)
  if (!(await hasBegun(hash, files))) await recheckTorrents([hash])
  return renewDuringCheck(hash, files)
}

/** Renews the priorities by a selected file, if any (see `recheckDeleted`). */
async function renewDuringCheck(hash: string, files: readonly TorrentFile[]): Promise<Renewal> {
  const by = toRenew(files)
  if (by.priority === 0) return {}
  return renewPriorities(hash, by).then(
    () => ({}),
    () => ({ leftover: by }),
  )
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
  /** This page renewed the priorities during the check, or tried to. */
  renewal?: Renewal
  /** The tag is taken off. */
  done: boolean
}

export interface RecheckAfterDeletion {
  /** This page deleted the files, and had qBittorrent recheck the torrent (`renewal`, what `recheckDeleted` answered) or not. */
  deleted: (hash: string, files: readonly { index: number }[], renewal: Renewal | undefined) => void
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
 * tag goes either way, or the checks would never end. A page that didn't delete the files gives the one that
 * did `stateLag` to ask for the recheck, since two asked for at one moment would leave it checking.
 *
 * A check is over when it was seen and then isn't. One too short to be seen, begun and done between two
 * refreshes of qBittorrent, counts as over by a poll sent `stateLag` after it was asked for. Should
 * qBittorrent refresh later than that, the files read as gone, since it zeroes their progress as it
 * takes the recheck: only the second check is missed, and nothing more is deleted. With no file selected
 * the priority is then changed during that check, for which 5.3.1 stops the torrent (SPEC's known limits).
 */
export function createRecheckAfterDeletion(): RecheckAfterDeletion {
  const followed = new Map<string, Followed>()

  const step = async (torrent: Torrent, own: Followed, onLeft: (torrent: Torrent, count: number) => void) => {
    const recheck = async () => {
      const { leftover } = await recheckDeleted(torrent.hash)
      own.renewal = { leftover: own.renewal?.leftover ?? leftover }
      own.rechecks++
      own.checked = false
    }
    if (own.rechecks === 0) return recheck()
    const files = await getTorrentFiles(torrent.hash)
    const left = unselectedOnDisk(files).filter((file) => own.deleted?.has(file.index) ?? file.progress >= 1)
    if (left.length > 0 && own.rechecks < MAX_RECHECKS) return recheck()
    const by = own.renewal?.leftover ?? toRenew(files)
    own.renewal = { leftover: by }
    await renewPriorities(torrent.hash, by)
    own.renewal = {}
    await removeTags([torrent.hash], [RECHECK_TAG])
    own.done = true
    own.checked = false
    // Another page's deletion may have left some on purpose, so only the one that deleted them can say.
    if (left.length > 0 && own.deleted) onLeft(torrent, left.length)
  }

  /** One thing at a time for a torrent. */
  const run = (own: Followed, work: () => Promise<void>) => {
    own.busy = true
    void work()
      // qBittorrent didn't answer: the next poll that is answered tries again.
      .catch(() => {})
      .finally(() => {
        own.busy = false
        own.since = Date.now()
      })
  }

  return {
    deleted(hash, files, renewal) {
      followed.set(hash, {
        rechecks: renewal ? 1 : 0,
        renewal,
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
        const settling = (of: Followed) => !of.checked && requestedAt < of.since + stateLag()
        // The page that deleted the files goes on though another took the tag off, as only it can say some are left.
        if (!awaitsRecheck(torrent) && (!own?.deleted || own.done)) {
          followed.delete(hash)
          continue
        }
        if (temporaryFor(Object.values(state.temporary), hash).length > 0) continue
        // Tagged again since: another deletion, from another page.
        if (!own || (own.done && !settling(own))) {
          // How long a check may not show yet (`stateLag`).
          void readRefreshInterval()
          followed.set(hash, (own = { rechecks: 0, since: Date.now(), checked: false, busy: false, done: false }))
        }
        if (downloadStatus(torrent) === 'checking') {
          // Being moved or loaded isn't a check, though its files can't be read meanwhile either.
          if (isRechecking(torrent)) {
            own.checked = true
            own.rechecks ||= 1
            const seen = own
            if (!seen.renewal) run(seen, async () => void (seen.renewal = await renewDuringCheck(hash, await getTorrentFiles(hash))))
          }
          continue
        }
        if (settling(own)) continue
        // No tag any more: another page saw a check through, whether or not this one could begin it.
        if (!awaitsRecheck(torrent)) own.rechecks ||= 1
        const current = own
        run(current, () => step(torrent, current, onLeft))
      }
    },
    clear: () => followed.clear(),
  }
}

/** The page's. */
export const recheckAfterDeletion = createRecheckAfterDeletion()
