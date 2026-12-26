import { getTorrentFiles, getTorrents, recheckTorrents, removeTags, startTorrents, toggleFirstLastPiecePrio, type Torrent, type TorrentFile } from '../api/qbittorrent'
import { RECHECK_TAG, awaitsRecheck, temporaryFor } from './deleteUnselected'
import { readRefreshInterval, stateLag } from './stateLag'
import { downloadStatus, isRechecking } from './status'
import type { SyncState } from './sync'
import { unselectedOnDisk } from './unselectedFiles'

/** The rechecks of one torrent a page knows of, at most: a second for a disk that removed the files only after the first read them. */
const MAX_RECHECKS = 2

/** How long a check stays at its start before it's taken for one that stands (`follow`). */
const STANDS_MS = 10_000

/** How renewing the files' priorities went (`renew`). */
export interface Renewal {
  /** qBittorrent's switch for the first and last pieces was flipped and not back yet. */
  flipped: boolean
}

/**
 * Has qBittorrent go by the files' priorities again: its switch for the first and last pieces, flipped and
 * flipped back, gives libtorrent each piece's priority anew by the files selected. A file's own priority set
 * anew would too, but from 5.0 with `.!qB` on it also renames every file not checked yet, those kept and
 * one still being deleted, which then stays. A try cut off halfway is finished by the next.
 */
async function renew(hash: string, renewal: Renewal): Promise<void> {
  if (!renewal.flipped) {
    await toggleFirstLastPiecePrio([hash])
    renewal.flipped = true
  }
  await toggleFirstLastPiecePrio([hash])
  renewal.flipped = false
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
 * another leaves the check standing (seen on 4.6.0, 5.2.0 and 5.3.1; `follow` sets it going).
 *
 * Of a torrent it had whole, qBittorrent forgets in a recheck which files aren't selected, though it still
 * says so of them, and downloads the deleted ones again: libtorrent before 2.0.12, which 4.6.0 and 5.2.0
 * have, makes its list of the pieces to download anew without the files' priorities. It takes requests in
 * turn, so priorities renewed after the recheck, however soon, are applied to the new list: that's done right
 * after it, before anything can be downloaded, by a page that finds a check another began as it sees it, and
 * at the check's end (`step`), so a failure here is left to that.
 */
export async function recheckDeleted(hash: string, renewal: Renewal = { flipped: false }): Promise<Renewal> {
  const files = await getTorrentFiles(hash)
  if (!(await hasBegun(hash, files))) await recheckTorrents([hash])
  return renewDuringCheck(hash, renewal)
}

const renewDuringCheck = (hash: string, renewal: Renewal = { flipped: false }): Promise<Renewal> =>
  renew(hash, renewal).then(
    () => renewal,
    () => renewal,
  )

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
  /** Since when the check has been at its start, with none on the move to wait for. */
  stillSince?: number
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
 * takes the recheck: only the second check is missed, and nothing more is deleted.
 *
 * Two rechecks asked for at once, by two pages some milliseconds apart, may leave qBittorrent's check standing
 * at its start: libtorrent pauses the torrent for it and nothing resumes it. Starting the torrent does, and
 * one that was stopped is stopped again once the check is over. One started past the queue isn't paused for
 * its check, and starting it would put it back in the queue. This can go once qBittorrent takes a second
 * recheck during a check.
 */
export function createRecheckAfterDeletion(): RecheckAfterDeletion {
  const followed = new Map<string, Followed>()

  const step = async (torrent: Torrent, own: Followed, onLeft: (torrent: Torrent, count: number) => void) => {
    const recheck = async () => {
      own.renewal = await recheckDeleted(torrent.hash, own.renewal)
      own.rechecks++
      own.checked = false
    }
    if (own.rechecks === 0) return recheck()
    const files = await getTorrentFiles(torrent.hash)
    const left = unselectedOnDisk(files).filter((file) => own.deleted?.has(file.index) ?? file.progress >= 1)
    if (left.length > 0 && own.rechecks < MAX_RECHECKS) return recheck()
    await renew(torrent.hash, (own.renewal ??= { flipped: false }))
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
            const waits = torrent.force_start || Object.values(state.torrents).some((other) => isRechecking(other) && other.progress > 0)
            own.stillSince = waits ? undefined : (own.stillSince ?? requestedAt)
            if (!seen.renewal) run(seen, async () => void (seen.renewal = await renewDuringCheck(hash)))
            else if (own.stillSince !== undefined && requestedAt - own.stillSince >= STANDS_MS) {
              own.stillSince = undefined
              run(own, () => startTorrents([hash]))
            }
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
