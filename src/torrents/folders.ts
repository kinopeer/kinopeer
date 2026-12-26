import type { SaveLocations } from '../api/qbittorrent'

const ABSOLUTE = /^([/\\]|[A-Za-z]:[/\\])/
// What qBittorrent's Utils::Fs::toValidPath replaces in a category name used as a folder.
const INVALID = /[:?"*<>|]+/g

/** A full path qBittorrent can take as it is: from the root, or from a drive on Windows. */
export function isAbsolute(path: string): boolean {
  return ABSOLUTE.test(path)
}

/** Windows paths use \, which elsewhere is an ordinary character in a folder's name. */
export function isWindows(folder: string): boolean {
  return folder.includes('\\') && !folder.includes('/')
}

function withoutTrailingSeparator(folder: string): string {
  return folder.replace(isWindows(folder) ? /[/\\]+$/ : /\/+$/, '')
}

/** Joins a relative path to a folder with the folder's own separator. */
function join(folder: string, path: string): string {
  const windows = isWindows(folder)
  const separator = windows ? '\\' : '/'
  return `${withoutTrailingSeparator(folder)}${separator}${path.split(windows ? /[/\\]+/ : /\/+/).join(separator)}`
}

/**
 * Where qBittorrent keeps a category's torrents, following its Session::categorySavePath: the
 * category's path when absolute, else that path under the default save path; without a path, the
 * category's name made valid, under the default save path or, with subcategories, under the
 * parent's folder. Empty when that can't be known.
 */
export function categoryFolder(name: string, locations: SaveLocations): string {
  const path = locations.categories.find((category) => category.name === name)?.savePath
  if (path && isAbsolute(path)) return path
  let base = locations.defaultPath
  let relative = path
  if (!relative) {
    const parent = name.lastIndexOf('/')
    if (locations.subcategories && parent > 0) {
      base = categoryFolder(name.slice(0, parent), locations)
      relative = name.slice(parent + 1).replace(INVALID, ' ')
    } else {
      relative = name.replace(INVALID, ' ')
    }
  }
  return base ? join(base, relative) : ''
}

/** Where a torrent added with `category` (or none) goes when Kinopeer sends no save path. */
export function addFolder(category: string, locations: SaveLocations): string {
  if (!category || !locations.categoryPaths) return locations.defaultPath
  return categoryFolder(category, locations) || locations.defaultPath
}

/** The default save path, then each category's folder, without empties or repeats. */
export function knownFolders(locations: SaveLocations): string[] {
  const folders: string[] = []
  const seen = new Set<string>()
  const all = [locations.defaultPath, ...locations.categories.map((category) => categoryFolder(category.name, locations))]
  for (const folder of all) {
    if (!folder || seen.has(sameFolder(folder))) continue
    seen.add(sameFolder(folder))
    folders.push(folder)
  }
  return folders
}

/** Whether a path is a folder or lies under it, compared as qBittorrent writes paths. */
export function inFolder(path: string, folder: string): boolean {
  if (!path || !folder) return false
  const base = sameFolder(folder)
  if (sameFolder(path) === base) return true
  const separators = isWindows(folder) ? ['/', '\\'] : ['/']
  return separators.some((separator) => path.startsWith(base.endsWith(separator) ? base : base + separator))
}

/**
 * Whether a torrent's files are in qBittorrent's folder for incomplete downloads rather than in
 * its save path, by where qBittorrent says they are (`content`): of the two folders, the deeper
 * one that holds them, since either may lie inside the other (`/downloads/temp` in `/downloads`,
 * or a category's `/downloads/movies` in a folder for incomplete downloads of `/downloads`), and
 * qBittorrent keeps naming the folder for incomplete downloads once a torrent is complete. The
 * same folder for both, or no content path (no metadata yet), says nothing.
 */
export function inIncompleteFolder(content: string, savePath: string, downloadPath: string): boolean {
  if (!inFolder(content, downloadPath) || sameFolder(downloadPath) === sameFolder(savePath)) return false
  return !inFolder(content, savePath) || inFolder(downloadPath, savePath)
}

/** A folder as qBittorrent treats it, for comparing: without a trailing separator. */
export function sameFolder(path: string): string {
  return path.length > 1 ? withoutTrailingSeparator(path) : path
}
