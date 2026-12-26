import type { Torrent, TorrentFile } from '../api/qbittorrent'
import { isUnder } from './freeUpSpace'

/*
 * Which of a torrent's files that aren't selected have data on disk, and where that data is, for
 * deleting it (#875). What it handles and what it leaves alone is in docs/SPEC.md's decision log.
 */

/**
 * How much of a file is on disk (bytes), 0 when it may be nothing but leftovers: a piece the file
 * shares with its neighbours is downloaded for them, whether the file is selected or not, and
 * qBittorrent counts it in the file's progress, often without the file being there. At most two of
 * a file's pieces are shared, its first and its last, and each is no larger than the file divided by
 * the pieces between them, so progress above two such pieces is the file's own data. A file with no
 * piece of its own is too small to tell, and too small to matter.
 */
export function bytesOnDisk(file: Pick<TorrentFile, 'size' | 'progress' | 'piece_range'>): number {
  // Not said: nothing to tell its own data by.
  if (!file.piece_range) return 0
  const [first, last] = file.piece_range
  const own = last - first - 1
  if (own < 1) return 0
  return file.progress >= 1 || file.progress * own > 2 ? file.size * file.progress : 0
}

/** The files that aren't selected and have data on disk. */
export function unselectedOnDisk(files: readonly TorrentFile[]): TorrentFile[] {
  return files.filter((file) => file.priority === 0 && bytesOnDisk(file) > 0)
}

/**
 * The whole files, selected or not, that stay and lose a piece they share with one of `deleted`, or may,
 * their pieces not being said: after a recheck qBittorrent counts them as incomplete.
 */
export function losingPiece(files: readonly TorrentFile[], deleted: readonly TorrentFile[]): TorrentFile[] {
  const gone = new Set(deleted.map((file) => file.index))
  const share = ({ piece_range: a }: TorrentFile, { piece_range: b }: TorrentFile) => !a || !b || (a[0] <= b[1] && b[0] <= a[1])
  return files.filter((file) => !gone.has(file.index) && file.progress >= 1 && deleted.some((other) => share(file, other)))
}

/** The folder every path is in, as qBittorrent finds a torrent's root folder: none when a file is in no folder. */
function rootFolder(names: readonly string[]): string | undefined {
  const root = names[0]?.split('/')[0]
  return names.every((name) => name.includes('/') && name.split('/')[0] === root) ? root : undefined
}

/**
 * The folder the torrent's files are in now, which their names (`torrents/files`) are relative to:
 * its content path, which qBittorrent gives by where the files are, whatever put them there (the
 * folder for incomplete downloads, automatic management, a move), with a "/" at its end and without
 * what the names repeat of it, the root folder or, for a torrent of one file, the file. Undefined when the
 * two don't agree, and on Windows, whose paths qBittorrent gives with "\".
 */
export function filesFolder(contentPath: string, names: readonly string[]): string | undefined {
  if (!contentPath.startsWith('/')) return undefined
  const repeated = names.length === 1 ? names[0] : rootFolder(names)
  if (repeated === undefined) return names.length > 0 ? contentPath.replace(/\/*$/, '/') : undefined
  if (!contentPath.endsWith(`/${repeated}`)) return undefined
  return contentPath.slice(0, -repeated.length)
}

const UNWANTED = '.unwanted/'
const INCOMPLETE = '.!qB'

/** A path's folder, with its "/", and the name in it. */
const split = (path: string): [folder: string, name: string] => {
  const at = path.lastIndexOf('/') + 1
  return [path.slice(0, at), path.slice(at)]
}

/**
 * Every path a file named `name` in the torrent may have on disk: qBittorrent puts `.!qB` after an
 * incomplete file's name and one that isn't selected in a `.unwanted` folder, each by a setting.
 */
export function pathsOnDisk(name: string): string[] {
  const [folder, own] = split(name)
  return [folder, folder + UNWANTED].flatMap((place) => [place + own, place + own + INCOMPLETE])
}

/** The folders `pathsOnDisk` of these names are in. */
export const foldersOnDisk = (names: readonly string[]): string[] => [
  ...new Set(names.flatMap((name) => [split(name)[0], split(name)[0] + UNWANTED])),
]

/**
 * Where the file is, by what is in its folders: the one path of `pathsOnDisk` that's there. None when
 * none is, or when several are, since one of them is somebody else's, and nothing tells which: the
 * settings may have been changed since the file was named, and qBittorrent leaves a file where it was
 * when its new place is taken.
 */
export function placeOnDisk(name: string, onDisk: ReadonlySet<string>): string | undefined {
  const there = pathsOnDisk(name).filter((path) => onDisk.has(path))
  return there.length === 1 ? there[0] : undefined
}

/** A path for comparing: in any case and either form of accented letters, since some disks tell neither apart. */
const comparable = (path: string) => path.normalize('NFC').toLowerCase()

/**
 * The other torrents that may have one of `paths` (full ones) among their files, by their content
 * paths: the ones to read the files of before deleting.
 */
export function torrentsAround<T extends Pick<Torrent, 'hash' | 'content_path'>>(torrents: Iterable<T>, hash: string, paths: readonly string[]): T[] {
  const ours = paths.map(comparable)
  return [...torrents].filter((other) => other.hash !== hash && ours.some((path) => isUnder(path, comparable(other.content_path))))
}

/**
 * The first of `others` with one of `paths` (one file's) among its files; one whose files aren't known
 * (`files` undefined) may have anything at or under its content path.
 */
export function sharedWith<T extends Pick<Torrent, 'hash' | 'content_path'>>(
  paths: readonly string[],
  others: readonly { torrent: T; files: readonly string[] | undefined }[],
): T | undefined {
  const ours = new Set(paths.map(comparable))
  return others.find(({ torrent, files }) => (files ? files.some((file) => ours.has(comparable(file))) : torrentsAround([torrent], '', paths).length > 0))?.torrent
}
