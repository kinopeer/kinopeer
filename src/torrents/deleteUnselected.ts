import {
  TEMPORARY_TAG,
  addTags,
  addTorrents,
  deleteTorrents,
  getAppVersion,
  getFileSettings,
  getFolderFiles,
  getTorrentFiles,
  getTorrents,
  removeTags,
  temporaryName,
  torrentFile,
  type Torrent,
  type TorrentFile,
} from '../api/qbittorrent'
import { inIncompleteFolder, isWindows, sameFolder } from './folders'
import { tagsOf } from './notify'
import { listsFolders } from './qbittorrentVersion'
import { downloadStatus } from './status'
import { temporaryTorrent } from './temporaryTorrent'
import { bytesOnDisk, filesFolder, foldersOnDisk, losingPiece, pathsOnDisk, placeOnDisk, sharedWith, torrentsAround, unselectedOnDisk } from './unselectedFiles'

/*
 * Deletes a torrent's files that aren't selected from disk (#875). qBittorrent has no call that
 * deletes one file of a torrent, but it deletes a torrent with its files, so Kinopeer adds a stopped
 * one that describes exactly those files and has qBittorrent delete it. To be dropped once
 * qBittorrent has a call of its own.
 */

/**
 * On a torrent whose files were, or are about to be, deleted under it: qBittorrent goes on counting
 * them as downloaded until a recheck, which any page of Kinopeer sees through (`recheckAfterDeletion.ts`).
 */
export const RECHECK_TAG = 'kinopeer:recheck'

export const awaitsRecheck = (torrent: Pick<Torrent, 'tags'>): boolean => tagsOf(torrent).includes(RECHECK_TAG)

/** The torrent as qBittorrent lists it with `RECHECK_TAG`. */
export const withRecheck = (torrent: Torrent): Torrent => (awaitsRecheck(torrent) ? torrent : { ...torrent, tags: [...tagsOf(torrent), RECHECK_TAG].sort().join(', ') })

/** The temporary torrents left or being used for deleting files of the torrent. */
export const temporaryFor = (torrents: Iterable<Torrent>, hash: string): Torrent[] =>
  [...torrents].filter((torrent) => tagsOf(torrent).includes(TEMPORARY_TAG) && torrent.name === temporaryName(hash))

/**
 * Why nothing was deleted, other than qBittorrent not answering: where the files are isn't sure
 * (`place`), they aren't as the person saw them (`changed`), qBittorrent didn't do its part in time
 * (`slow`), another page canceled the deletion or began one of its own (`canceled`), or qBittorrent
 * runs on Windows (`windows`), where deleting this way was never tried.
 */
export type NotDeletedReason = 'windows' | 'place' | 'changed' | 'slow' | 'canceled'

export class NotDeletedError extends Error {
  readonly reason: NotDeletedReason
  constructor(reason: NotDeletedReason) {
    super(`The files weren't deleted: ${reason}`)
    this.reason = reason
  }
}

export interface Deletion {
  /** The files to delete, as qBittorrent lists them now. */
  files: TorrentFile[]
  /** What they take on disk (bytes). */
  bytes: number
  /** The files not selected that stay, since which file on disk is theirs isn't sure (`placeOnDisk`). */
  left: TorrentFile[]
  /** Those that stay since another torrent uses them, by the first that does. */
  shared: { by: Torrent; files: TorrentFile[] }[]
  /** qBittorrent moves deleted files to the trash. */
  toTrash: boolean
  /**
   * Once it has rechecked the torrent, qBittorrent may rename whole files kept, those that share a piece
   * with one deleted, or move the torrent to its folder for incomplete downloads.
   */
  neighborsMove: boolean
  /** The folder the files' paths start from, and those paths, in the files' order. */
  folder: string
  paths: string[]
  /** The torrent's content path the folder comes from. */
  contentPath: string
  /** Temporary torrents an earlier deletion left. */
  leftovers: string[]
}

/** The file as the person was shown it: the one at its index, under the name it had. */
export type ShownFile = Pick<TorrentFile, 'index' | 'name'>

/**
 * What deleting the torrent's files that aren't selected would delete, read from qBittorrent now:
 * of `shown` only those still not selected and on disk. A file another torrent uses, or whose place
 * isn't sure, stays; `files` is empty when all do. Throws `NotDeletedError` when none can be looked at.
 */
export async function planDeletion(hash: string, shown: readonly ShownFile[], signal?: AbortSignal): Promise<Deletion> {
  const [listed, files, settings] = await Promise.all([
    getTorrents({ temporary: true }, signal),
    getTorrentFiles(hash, signal),
    getFileSettings(signal),
  ])
  const torrent = listed.find((item) => item.hash === hash)
  if (torrent && isWindows(torrent.content_path)) throw new NotDeletedError('windows')
  // Its files are being moved or read: where they are, or what is on disk, isn't settled.
  if (!torrent || downloadStatus(torrent) === 'checking') throw new NotDeletedError('changed')
  const leftovers = temporaryFor(listed, hash).map((item) => item.hash)
  // Deleted already, its recheck still to come: until then qBittorrent counts the files as there.
  if (awaitsRecheck(torrent) && leftovers.length === 0) throw new NotDeletedError('changed')
  const names = new Map(shown.map((file) => [file.index, file.name]))
  const found = unselectedOnDisk(files).filter((file) => names.get(file.index) === file.name)
  if (found.length === 0) throw new NotDeletedError('changed')
  const folder = filesFolder(torrent.content_path, files.map((file) => file.name))
  if (folder === undefined) throw new NotDeletedError('place')

  const placeOf = await places(folder, found, settings.incompleteExtension, signal)
  const sure = found.filter((file) => placeOf(file) !== undefined)
  /** Where the file is and where it would be by its name, either of which may be another torrent's. */
  const pathsOf = (file: TorrentFile) => [folder + placeOf(file)!, folder + file.name]
  const others = await Promise.all(
    torrentsAround(listed.filter((item) => !tagsOf(item).includes(TEMPORARY_TAG)), hash, sure.flatMap(pathsOf)).map(async (other) => {
      const theirs = (await getTorrentFiles(other.hash, signal)).map((file) => file.name)
      const base = filesFolder(other.content_path, theirs)
      return { torrent: other, files: base === undefined ? undefined : theirs.flatMap(pathsOnDisk).map((path) => base + path) }
    }),
  )
  const userOf = new Map(sure.map((file) => [file, sharedWith(pathsOf(file), others)]))
  const own = sure.filter((file) => !userOf.get(file))

  const { content_path: content, save_path: save, download_path: incomplete } = torrent
  const apart = incomplete && sameFolder(incomplete) !== sameFolder(save) && !inIncompleteFolder(content, save, incomplete)
  const losing = losingPiece(files, own)
  // Any file is marked as incomplete, while a torrent is unfinished only by those that are selected.
  const unfinished = files.some((file) => file.priority > 0 && (file.progress < 1 || losing.includes(file)))

  return {
    files: own,
    bytes: own.reduce((sum, file) => sum + bytesOnDisk(file), 0),
    left: found.filter((file) => placeOf(file) === undefined),
    shared: [...new Set(userOf.values())].flatMap((by) => (by ? [{ by, files: sure.filter((file) => userOf.get(file) === by) }] : [])),
    toTrash: settings.toTrash,
    neighborsMove: (settings.incompleteExtension && losing.length > 0) || (Boolean(apart) && unfinished),
    folder,
    paths: own.map((file) => placeOf(file)!),
    contentPath: torrent.content_path,
    leftovers,
  }
}

/**
 * Where each of the files is under `folder`. qBittorrent 5.0 and later say what's in their folders;
 * an older one, which has no `.unwanted`, doesn't, so there a file is at its name, and an incomplete
 * one isn't sure while such files are marked.
 */
async function places(folder: string, files: readonly TorrentFile[], marked: boolean, signal?: AbortSignal): Promise<(file: TorrentFile) => string | undefined> {
  const folders = foldersOnDisk(files.map((file) => file.name))
  const listed = await Promise.all(folders.map(async (path) => (await getFolderFiles(folder + path, signal))?.map((name) => path + name)))
  if (listed.every((names) => names === undefined) && !listsFolders(await getAppVersion(signal))) return (file) => (marked && file.progress < 1 ? undefined : file.name)
  const onDisk = new Set(listed.flatMap((names) => names ?? []))
  return (file) => placeOnDisk(file.name, onDisk)
}

/**
 * How often and how long qBittorrent is asked whether it took a torrent added or deleted, which it does
 * after answering. The time is a guess, and may be one only because nothing is deleted when it's up:
 * too short, it costs the person another try.
 */
const ASK_EVERY_MS = 300
const ASK_FOR_MS = 15_000

async function until<T>(ask: () => Promise<T | undefined>): Promise<T | undefined> {
  const end = Date.now() + ASK_FOR_MS
  for (;;) {
    const answer = await ask()
    if (answer !== undefined || Date.now() >= end) return answer
    await new Promise((resolve) => setTimeout(resolve, ASK_EVERY_MS))
  }
}

const findTorrent = async (hash: string) => (await getTorrents({ hashes: [hash], temporary: true })).find((item) => item.hash === hash)

const withoutSlash = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path)

/** Whether the two deletions are of the same files at the same places. */
const same = (a: Deletion, b: Deletion) =>
  a.contentPath === b.contentPath && a.paths.length === b.paths.length && a.paths.every((path, index) => path === b.paths[index])

/**
 * Deletes from disk the files the person `agreed` to, of the torrent's that aren't selected: all of
 * them, or none (`NotDeletedError`). In this order, so that wherever it stops nothing else is deleted
 * and the recheck isn't forgotten, an earlier deletion of the torrent's files that was cut off ended
 * first (`cancelDeletion`):
 *
 * 1. the temporary torrent is added, and what qBittorrent made of it checked (`compare`);
 * 2. the torrent gets `RECHECK_TAG`;
 * 3. the temporary torrent is deleted with its files.
 *
 * Failing before the last step leaves the files alone and takes the temporary torrent back. Up to then
 * another page may cancel it (`cancelDeletion`) or begin its own, or a file may be ticked again, so all
 * of it is looked at once more just before that step: the temporary torrent is there and the only one
 * for the files, the tag is on, and the files still aren't selected. When the last call's answer didn't come, qBittorrent is asked whether it took it; the tag stays then, since a
 * needless recheck costs time and a missed one broken files.
 */
export async function deleteUnselected(hash: string, agreed: readonly ShownFile[]): Promise<TorrentFile[]> {
  const planned = await planDeletion(hash, agreed)
  if (planned.files.length !== agreed.length) throw new NotDeletedError('changed')
  if (planned.leftovers.length > 0) {
    // Gone since: its files may be deleted, or it was canceled.
    if (!(await cancelDeletion(hash))) throw new NotDeletedError('changed')
    const gone = await until(async () => ((await Promise.all(planned.leftovers.map(findTorrent))).some(Boolean) ? undefined : true))
    if (!gone) throw new NotDeletedError('slow')
  }

  // Each a byte too large on purpose, so qBittorrent finds the files missing. It renames the files of a
  // torrent it finds complete to its own rules, out of `.unwanted` and without `.!qB`, over whatever is
  // at that name (5.0 to 5.2) or beside it (5.3), and then deletes by the new name: somebody else's
  // file goes, or this one stays. A torrent with files missing it leaves as it was described.
  const temporary = await temporaryTorrent(
    temporaryName(hash),
    planned.files.map((file, index) => ({ path: planned.paths[index], size: file.size + 1 })),
  )
  let tagging = false
  const takeBack = () => deleteTorrents([temporary.hash], false).catch(() => {})
  try {
    await addTorrents({
      files: [torrentFile(temporary.bytes, 'kinopeer-temporary.torrent')],
      name: temporaryName(hash),
      savePath: planned.folder,
      tags: [TEMPORARY_TAG],
      stopped: true,
      inPlace: true,
    })
    await compare(temporary.hash, planned)
    // What the person or qBittorrent did meanwhile: a file ticked again, the files moved.
    if (!same(await planDeletion(hash, agreed), planned)) throw new NotDeletedError('changed')
    tagging = true
    await addTags([hash], [RECHECK_TAG])
    const [listed, files] = await Promise.all([getTorrents({ temporary: true }), getTorrentFiles(hash)])
    const going = temporaryFor(listed, hash).map((item) => item.hash)
    const marked = listed.some((item) => item.hash === hash && awaitsRecheck(item))
    if (!going.includes(temporary.hash) || going.length > 1 || !marked) throw new NotDeletedError('canceled')
    const still = new Set(unselectedOnDisk(files).map((file) => file.index))
    if (!planned.files.every((file) => still.has(file.index))) throw new NotDeletedError('changed')
  } catch (error) {
    // In this order, as in `cancelDeletion`. The tag may be on though its answer didn't come.
    if (tagging) await removeTags([hash], [RECHECK_TAG]).catch(() => {})
    await takeBack()
    throw error
  }

  try {
    await deleteTorrents([temporary.hash], true)
  } catch (error) {
    // Unknown whether it's gone: what's left of it says so on the torrent's page.
    const left = await findTorrent(temporary.hash).catch(() => {
      throw error
    })
    if (left) {
      await takeBack()
      throw error
    }
  }
  return planned.files
}

/**
 * Ends a deletion that was begun, here or elsewhere, and isn't through: takes its mark off and its
 * temporary torrent away, without the files. No recheck is needed: while qBittorrent lists that torrent,
 * it wasn't told to delete the files. It's asked anew, since the poll may be behind: with none listed
 * the files may be deleted, and the mark stays for the recheck. The mark goes first, since without the
 * temporary torrent any page would begin the recheck. A page still deleting them sees either gone.
 * Says whether there was one to end.
 */
export async function cancelDeletion(hash: string): Promise<boolean> {
  const left = temporaryFor(await getTorrents({ temporary: true }), hash)
  if (left.length === 0) return false
  await removeTags([hash], [RECHECK_TAG])
  await deleteTorrents(left.map((item) => item.hash), false)
  return true
}

/**
 * Waits for qBittorrent to have looked at the temporary torrent, and checks that it found the files
 * missing (their sizes are wrong), which is when it leaves their names alone, and describes the
 * planned ones where they are. Anything else, as a version that behaves otherwise, deletes nothing.
 */
async function compare(hash: string, planned: Deletion): Promise<void> {
  let listed = false
  const added = await until(async () => {
    const torrent = await findTorrent(hash)
    if (!torrent && listed) throw new NotDeletedError('canceled')
    listed = torrent !== undefined
    if (!torrent || downloadStatus(torrent) === 'checking') return undefined
    const files = await getTorrentFiles(hash)
    return files.length > 0 ? { torrent, files } : undefined
  })
  if (!added) throw new NotDeletedError('slow')
  // qBittorrent leaves `.unwanted` and `.!qB` out of the names it gives, so they read as the torrent's own.
  const right =
    added.torrent.state === 'missingFiles' &&
    withoutSlash(added.torrent.save_path) === withoutSlash(planned.folder) &&
    added.files.length === planned.files.length &&
    added.files.every((file, index) => file.name === planned.files[index].name)
  if (!right) throw new NotDeletedError('place')
}
