import type {
  AddTorrentOptions,
  Category,
  FilePriority,
  Folders,
  MainData,
  SaveLocations,
  Torrent,
  TorrentFile,
  TorrentTracker,
  TorrentsQuery,
} from './types'
import { KinopeerUnreachableError, QbittorrentError, TorrentFileUnreadableError, TorrentRefusedError } from './errors'
import { bridgeTransport, webuiTransport } from './transport'
import { sharedRequests } from '../../logic/sharedRequests'
import { subcategoriesUnderParent } from '../../torrents/qbittorrentVersion'

export * from './errors'
export { BRIDGE_HEADER, FAILURE_HEADER, NO_ADDRESS, QBITTORRENT_BASE, SOURCE_HEADER } from './transport'

type Params = Record<string, string | number | boolean | undefined>

function toSearchParams(params: Params): URLSearchParams {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value))
  }
  return search
}

async function request(
  path: string,
  init: { method?: 'GET' | 'POST'; params?: Params; form?: FormData; signal?: AbortSignal } = {},
): Promise<Response> {
  const { method = init.form ? 'POST' : 'GET', params = {} } = init
  const search = toSearchParams(params)
  const target = method === 'GET' && [...search].length ? `${path}?${search}` : path
  // The build's way to qBittorrent, read with each call so a test can stub `__WEBUI__`: in a build
  // it's a constant, and the way the build doesn't take is left out of it.
  return (__WEBUI__ ? webuiTransport : bridgeTransport)(target, { method, body: method === 'POST' ? (init.form ?? search) : undefined, signal: init.signal })
}

/**
 * qBittorrent version, e.g. "5.0.4": qBittorrent answers "v5.0.4", and the "v" goes so it's written
 * like Kinopeer's and Prowlarr's. Also a cheap way to check the session is valid.
 */
export async function getAppVersion(signal?: AbortSignal): Promise<string> {
  const response = await request('/app/version', { signal })
  return (await response.text()).trim().replace(/^v/, '')
}

/** The key qBittorrent's version is shared under on the page (`sharedRequests`). */
export const APP_VERSION_KEY = 'qbt|app/version'

/**
 * How long the page takes a version it has instead of asking qBittorrent again: a minute, so Settings
 * opened as the app opens, or a tab away, shows the session check's answer, while Settings opened
 * later checks the connection again, which is what its check is for.
 */
export const APP_VERSION_FRESH_MS = 60_000

/**
 * The tag of a torrent Kinopeer adds for a moment to have qBittorrent delete files (#875,
 * `src/torrents/deleteUnselected.ts`): nobody's download, so nothing shows or counts it.
 */
export const TEMPORARY_TAG = 'kinopeer:temporary'

/**
 * A temporary torrent's name says whose files it describes. Given as it's added: with no folder of its
 * own, qBittorrent calls a torrent by the one its files share.
 */
export const temporaryName = (hash: string): string => `Kinopeer temporary ${hash}`

/**
 * Whether a torrent is one Kinopeer added for a moment (`TEMPORARY_TAG`), for a torrent that `has` says
 * is there. Left behind by one that's gone, it's shown like any other, or nobody would ever remove it.
 */
export const isTemporary = (torrent: Pick<Torrent, 'tags' | 'name'>, has: (hash: string) => boolean): boolean =>
  (torrent.tags ?? '').split(',').some((tag) => tag.trim() === TEMPORARY_TAG) &&
  torrent.name.startsWith(temporaryName('')) &&
  has(torrent.name.slice(temporaryName('').length))

/** qBittorrent's torrents, without Kinopeer's temporary ones unless `temporary` asks for them too. */
export async function getTorrents({ temporary, ...query }: TorrentsQuery = {}, signal?: AbortSignal): Promise<Torrent[]> {
  const { hashes, ...rest } = query
  const response = await request('/torrents/info', {
    params: { ...rest, hashes: hashes?.join('|') },
    signal,
  })
  const torrents = (await response.json()) as Torrent[]
  if (temporary) return torrents
  const listed = new Set(torrents.map((torrent) => torrent.hash))
  return torrents.filter((torrent) => !isTemporary(torrent, (hash) => listed.has(hash)))
}

/** Incremental sync: pass the `rid` from the previous response (0 for a full snapshot). */
export async function getMainData(rid = 0, signal?: AbortSignal): Promise<MainData> {
  const response = await request('/sync/maindata', { params: { rid }, signal })
  return (await response.json()) as MainData
}

/** A .torrent made in the page, as `addTorrents` takes one. */
export const torrentFile = (bytes: Uint8Array, name: string): File => new File([bytes as Uint8Array<ArrayBuffer>], name)

/**
 * Adds torrents from .torrent files and/or magnet or HTTP links. When none of them could be added
 * (the torrent is already there, a link qBittorrent doesn't take) it throws `TorrentRefusedError`,
 * its `TorrentFileUnreadableError` for a .torrent file qBittorrent can't read.
 */
export async function addTorrents(options: AddTorrentOptions): Promise<void> {
  const {
    files = [],
    urls = [],
    tags = [],
    category,
    savePath,
    stopped,
    stopCondition,
    sequentialDownload,
    firstLastPiecePrio,
    addToTopOfQueue,
    inPlace,
    name,
  } = options
  const form = new FormData()
  for (const file of files) form.append('torrents', file, file.name)
  if (urls.length) form.append('urls', urls.join('\n'))
  if (tags.length) form.append('tags', tags.join(','))
  if (category) form.append('category', category)
  if (name) form.append('rename', name)
  if (savePath) form.append('savepath', savePath)
  if (stopCondition) form.append('stopCondition', stopCondition)
  if (sequentialDownload) form.append('sequentialDownload', 'true')
  if (firstLastPiecePrio) form.append('firstLastPiecePrio', 'true')
  if (addToTopOfQueue) form.append('addToTopOfQueue', 'true')
  if (inPlace) {
    // `seedMode` is what makes it complete unchecked on 5.3; before it `skip_checking` alone does.
    form.append('skip_checking', 'true')
    form.append('seedMode', 'true')
    form.append('contentLayout', 'NoSubfolder')
    form.append('autoTMM', 'false')
    form.append('useDownloadPath', 'false')
  }
  if (stopped !== undefined) {
    // qBittorrent 5 renamed "paused" to "stopped"; send both so 4.x works too.
    form.append('stopped', String(stopped))
    form.append('paused', String(stopped))
  }
  const response = await request('/torrents/add', { form }).catch((error: unknown) => {
    if (error instanceof QbittorrentError && !(error instanceof KinopeerUnreachableError)) {
      if (error.status === 409) throw new TorrentRefusedError(409)
      if (error.status === 415) throw new TorrentFileUnreadableError()
    }
    throw error
  })
  if ((await response.text()).trim() === 'Fails.') throw new TorrentRefusedError(200)
}

export async function getCategories(signal?: AbortSignal): Promise<Category[]> {
  const response = await request('/torrents/categories', { signal })
  return Object.values((await response.json()) as Record<string, Category>)
}

/** Where torrents go without a category or a save path of their own. */
export async function getDefaultSavePath(signal?: AbortSignal): Promise<string> {
  const response = await request('/app/defaultSavePath', { signal })
  return (await response.text()).trim()
}

/** The preferences that decide where qBittorrent puts a category's torrents. */
interface FolderPreferences {
  /** The default save path. */
  save_path?: string
  /** "When Default Save Path changed": relocate the affected torrents (true) or switch them to manual mode. */
  save_path_changed_tmm_enabled?: boolean
  /** "When Category Save Path changed", the same. */
  category_changed_tmm_enabled?: boolean
  auto_tmm_enabled?: boolean
  /** qBittorrent 4.4+. */
  use_category_paths_in_manual_mode?: boolean
  /** Up to qBittorrent 5.1: from 5.2 subcategories are always on and it isn't reported. */
  use_subcategories?: boolean
  /** "When Torrent Category changed": relocate the torrent (true) or switch it to manual mode. */
  torrent_changed_tmm_enabled?: boolean
  /** "Keep incomplete torrents in". */
  temp_path_enabled?: boolean
  /** That folder, kept while it's off too. */
  temp_path?: string
}

async function getFolderPreferences(signal?: AbortSignal): Promise<FolderPreferences> {
  return (await request('/app/preferences', { signal })).json() as Promise<FolderPreferences>
}

/**
 * The version the last session check brought, however old: it doesn't change under an open page but by
 * an update, which only the folders shown would miss until the next check. Undefined while a check is on
 * its way, which a screen may open beside (#906) and which may be of another address, and after one
 * that failed: nothing waits for it.
 */
function knownVersion(): string | undefined {
  return sharedRequests.peek<string>(APP_VERSION_KEY, Infinity)?.data
}

/** Categories by name, the default save path and how qBittorrent uses category folders. */
export async function getSaveLocations(signal?: AbortSignal): Promise<SaveLocations> {
  const [categories, defaultPath, preferences] = await Promise.all([
    getCategories(signal).catch(() => []),
    getDefaultSavePath(signal).catch(() => ''),
    // qBittorrent's defaults: manual mode, no subcategories.
    getFolderPreferences(signal).catch((): FolderPreferences => ({ use_subcategories: false })),
  ])
  return saveLocations(categories, defaultPath, preferences, knownVersion())
}

/**
 * The folders Settings shows and changes: as `getSaveLocations` reads them, the default save path
 * from the preferences, and with what a change of a folder does to the torrents in it. Fails when
 * qBittorrent doesn't send its categories or preferences, rather than showing part of them.
 */
export async function getFolders(signal?: AbortSignal): Promise<Folders> {
  const [categories, preferences] = await Promise.all([getCategories(signal), getFolderPreferences(signal)])
  return {
    ...saveLocations(categories, preferences.save_path ?? '', preferences, knownVersion()),
    relocateOnDefaultPathChange: preferences.save_path_changed_tmm_enabled === true,
    relocateOnCategoryPathChange: preferences.category_changed_tmm_enabled === true,
    autoTmm: preferences.auto_tmm_enabled === true,
    categoryPathsInManualMode: preferences.use_category_paths_in_manual_mode === true,
    subcategoryTree: preferences.use_subcategories ?? true,
    incompleteFolder: preferences.temp_path ?? '',
  }
}

function saveLocations(categories: Category[], defaultPath: string, preferences: FolderPreferences, version: string | undefined): SaveLocations {
  return {
    categories: categories.sort((a, b) => a.name.localeCompare(b.name)),
    defaultPath,
    categoryPaths: !!(preferences.auto_tmm_enabled || preferences.use_category_paths_in_manual_mode),
    subcategories: subcategoriesUnderParent(version, preferences.use_subcategories),
    // qBittorrent relocates by default.
    relocateOnCategoryChange: preferences.torrent_changed_tmm_enabled !== false,
    downloadPath: !!preferences.temp_path_enabled,
  }
}

/**
 * How often qBittorrent updates the torrents' states it reports (ms): its "Refresh interval", or
 * undefined when it doesn't say.
 */
export async function getRefreshInterval(): Promise<number | undefined> {
  const preferences = (await (await request('/app/preferences')).json()) as { refresh_interval?: unknown }
  const interval = preferences.refresh_interval
  return typeof interval === 'number' && interval > 0 ? interval : undefined
}

/** What qBittorrent does with files on disk that a deletion has to know. */
export interface FileSettings {
  /** Files that aren't complete have `.!qB` after their names. */
  incompleteExtension: boolean
  /** Deleted files go to the trash (qBittorrent 5.1+). */
  toTrash: boolean
}

/** Reads `FileSettings`; qBittorrent leaves out a preference its version doesn't have, which is off then. */
export async function getFileSettings(signal?: AbortSignal): Promise<FileSettings> {
  const preferences = (await (await request('/app/preferences', { signal })).json()) as Record<string, unknown>
  return {
    incompleteExtension: preferences.incomplete_files_ext === true,
    toTrash: preferences.torrent_content_remove_option === 'MoveToTrash',
  }
}

/**
 * The names of the files in a folder on qBittorrent's machine, but hidden ones. Undefined when there's
 * no such folder, or the qBittorrent is older than 5.0, which has no such call: both answer 404.
 */
export async function getFolderFiles(folder: string, signal?: AbortSignal): Promise<string[] | undefined> {
  try {
    const response = await request('/app/getDirectoryContent', { params: { dirPath: folder, mode: 'files' }, signal })
    return ((await response.json()) as string[]).map((path) => path.slice(path.lastIndexOf('/') + 1))
  } catch (error) {
    if (error instanceof QbittorrentError && error.status === 404) return undefined
    throw error
  }
}

/** Files of a torrent, in index order. Empty until a magnet link's metadata has arrived. */
export async function getTorrentFiles(hash: string, signal?: AbortSignal): Promise<TorrentFile[]> {
  const response = await request('/torrents/files', { params: { hash }, signal })
  return (await response.json()) as TorrentFile[]
}

export async function setFilePriority(hash: string, ids: readonly number[], priority: FilePriority): Promise<void> {
  if (!ids.length) return
  await request('/torrents/filePrio', { method: 'POST', params: { hash, id: ids.join('|'), priority } })
}

/**
 * Renames a torrent's files one after another, each by its path as qBittorrent lists it to a new one,
 * which may put it in another folder (qBittorrent creates it and removes the folder a rename leaves
 * empty). qBittorrent renames in place and the torrent keeps seeding. One call per file rather than
 * `renameFolder`: qBittorrent applies a rename a moment after answering, and a folder's rename finds
 * its files by the paths it has then, so a file renamed just before would get its old name back.
 * qBittorrent answers 409 for a path it has no file at, or a new path another file has; the renames
 * before it stay.
 */
export async function renameFiles(hash: string, renames: readonly { from: string; to: string }[]): Promise<void> {
  for (const { from, to } of renames) {
    await request('/torrents/renameFile', { method: 'POST', params: { hash, oldPath: from, newPath: to } })
  }
}

/**
 * The torrent's .torrent file, as qBittorrent exports it: its metadata as it came, with the file
 * names it had before any rename (the info hash covers them). qBittorrent answers 409 for a torrent
 * without metadata yet.
 */
export async function exportTorrent(hash: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const response = await request('/torrents/export', { params: { hash }, signal })
  return response.arrayBuffer()
}

/** Posts to a qBittorrent 5 endpoint, falling back to its 4.x name when that one doesn't exist. */
async function postRenamed(path: string, legacyPath: string, params: Params): Promise<void> {
  try {
    await request(path, { method: 'POST', params })
  } catch (error) {
    if (!(error instanceof QbittorrentError && error.status === 404)) throw error
    await request(legacyPath, { method: 'POST', params })
  }
}

/** Starts (resumes) torrents: /torrents/start on qBittorrent 5, /torrents/resume on 4.x. */
export async function startTorrents(hashes: string[]): Promise<void> {
  await postRenamed('/torrents/start', '/torrents/resume', { hashes: hashes.join('|') })
}

/** Stops (pauses) torrents: /torrents/stop on qBittorrent 5, /torrents/pause on 4.x. */
export async function stopTorrents(hashes: string[]): Promise<void> {
  await postRenamed('/torrents/stop', '/torrents/pause', { hashes: hashes.join('|') })
}

/** Sets per-torrent speed limits in bytes/s; 0 removes a limit, and a limit left out stays as it is. */
export async function setSpeedLimits(hashes: string[], limits: { download?: number; upload?: number }): Promise<void> {
  const joined = hashes.join('|')
  const set = (path: string, limit: number | undefined) =>
    limit === undefined ? undefined : request(path, { method: 'POST', params: { hashes: joined, limit } })
  // Both run at once, and a failure waits for the other request, so a refresh after it sees both.
  const results = await Promise.allSettled([
    set('/torrents/setDownloadLimit', limits.download),
    set('/torrents/setUploadLimit', limits.upload),
  ])
  const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
  if (failed) throw failed.reason
}

/**
 * Flips sequential download: qBittorrent has no call that sets it, so a request sent twice undoes
 * itself, and the caller checks the torrent's value first.
 */
export async function toggleSequentialDownload(hashes: string[]): Promise<void> {
  await request('/torrents/toggleSequentialDownload', { method: 'POST', params: { hashes: hashes.join('|') } })
}

/**
 * The tag that switches on the notification when a torrent finishes. Kinopeer's server watches for
 * it and takes it off once it has notified (server/notifier.ts, `NOTIFY_TAG`, the same tag:
 * server/integration/notifications.test.ts switches it on here and sees the server notify).
 */
export const NOTIFY_TAG = 'kinopeer:notify'

/** Adds `tags` to torrents; qBittorrent creates a tag it doesn't have yet. */
export async function addTags(hashes: string[], tags: string[]): Promise<void> {
  await request('/torrents/addTags', { method: 'POST', params: { hashes: hashes.join('|'), tags: tags.join(',') } })
}

/** Takes `tags` off torrents; the tags themselves stay in qBittorrent's list. */
export async function removeTags(hashes: string[], tags: string[]): Promise<void> {
  await request('/torrents/removeTags', { method: 'POST', params: { hashes: hashes.join('|'), tags: tags.join(',') } })
}

/** Flips "first and last pieces first", which, like sequential download, can only be flipped. */
export async function toggleFirstLastPiecePrio(hashes: string[]): Promise<void> {
  await request('/torrents/toggleFirstLastPiecePrio', { method: 'POST', params: { hashes: hashes.join('|') } })
}

/**
 * Sets torrents' category, an empty one for none. Under automatic management qBittorrent then moves
 * their files to the category's folder, or turns automatic management off
 * (`SaveLocations.relocateOnCategoryChange`). It answers 409 for a category it doesn't have.
 */
export async function setCategory(hashes: string[], category: string): Promise<void> {
  await request('/torrents/setCategory', { method: 'POST', params: { hashes: hashes.join('|'), category } })
}

/**
 * Turns automatic management on or off for torrents: it sets the value rather than flipping it
 * (checked on 4.6.0 and 5.3.1). Turned on, qBittorrent moves the files to the category's folder at
 * once (`autoManagementOn`); turned off, they stay where they are.
 */
export async function setAutoManagement(hashes: string[], enable: boolean): Promise<void> {
  await request('/torrents/setAutoManagement', { method: 'POST', params: { hashes: hashes.join('|'), enable: String(enable) } })
}

/** Rechecks torrents' downloaded data against their hashes; qBittorrent shows them as checking meanwhile. */
export async function recheckTorrents(hashes: string[]): Promise<void> {
  await request('/torrents/recheck', { method: 'POST', params: { hashes: hashes.join('|') } })
}

/** Announces torrents to all their trackers right away, without waiting for the next interval. */
export async function reannounceTorrents(hashes: string[]): Promise<void> {
  await request('/torrents/reannounce', { method: 'POST', params: { hashes: hashes.join('|') } })
}

/**
 * Starts torrents past the queue, or puts them back under it: qBittorrent's force start, which sets
 * the value rather than flipping it.
 */
export async function setForceStart(hashes: string[], value: boolean): Promise<void> {
  await request('/torrents/setForceStart', { method: 'POST', params: { hashes: hashes.join('|'), value: String(value) } })
}

/** Removes torrents from qBittorrent, and with `deleteFiles` their downloaded data too. */
export async function deleteTorrents(hashes: string[], deleteFiles: boolean): Promise<void> {
  await request('/torrents/delete', { method: 'POST', params: { hashes: hashes.join('|'), deleteFiles } })
}

/**
 * Moves torrents' files to `location`, creating it if needed. qBittorrent answers 409 when it can't
 * create the folder; from 4.5.2 it takes an existing folder it can't write to (the torrent fails
 * later), so a 403 is only a lost session, as for every other call.
 */
export async function setTorrentLocation(hashes: string[], location: string): Promise<void> {
  await request('/torrents/setLocation', { method: 'POST', params: { hashes: hashes.join('|'), location } })
}

/**
 * Has qBittorrent create `location` when it isn't there, so a folder it can't create is refused
 * before Settings saves it: Move files' call for no torrents (never `all`, which would move every
 * one), since neither the preferences nor a category check a folder they're given. The folder is
 * left in place, as qBittorrent would make it for the first torrent anyway. qBittorrent 4.6 to 5.3
 * don't check whether they can write to a folder that's there, so a read-only one passes.
 */
export async function prepareFolder(location: string): Promise<void> {
  await setTorrentLocation([], location)
}

/** Sets qBittorrent's default save path. */
export async function setDefaultSavePath(path: string): Promise<void> {
  await request('/app/setPreferences', { method: 'POST', params: { json: JSON.stringify({ save_path: path }) } })
}

/**
 * Creates a category with a folder, or none: the default save path and its name. qBittorrent
 * answers 409 both for a name that's taken and for one it can't take (`a//b`), and makes no folder.
 */
export async function createCategory(name: string, savePath: string): Promise<void> {
  await request('/torrents/createCategory', { method: 'POST', params: { category: name, savePath } })
}

/**
 * Deletes categories. Their torrents stay, without a category, and those under automatic management
 * move to the default save path, files and all; with subcategories on, a category's subcategories
 * go with it (checked on qBittorrent 4.6.0, the setting off and on, and 5.3.1).
 */
export async function removeCategories(names: string[]): Promise<void> {
  await request('/torrents/removeCategories', { method: 'POST', params: { categories: names.join('\n') } })
}

/**
 * Turns qBittorrent's automatic torrent management for new torrents on or off ("Default Torrent
 * Management Mode"), which decides whether a category's folder is used. Torrents already there keep
 * their mode.
 */
export async function setAutoTmm(enabled: boolean): Promise<void> {
  await request('/app/setPreferences', { method: 'POST', params: { json: JSON.stringify({ auto_tmm_enabled: enabled }) } })
}

/**
 * Keeps incomplete torrents in a folder of their own until they're complete, or not ("Keep
 * incomplete torrents in"). qBittorrent moves the incomplete torrents under automatic management
 * at once, both ways, and leaves the others where they are (checked on 4.6.0 and 5.3.1).
 */
export async function setIncompleteApart(on: boolean): Promise<void> {
  await request('/app/setPreferences', { method: 'POST', params: { json: JSON.stringify({ temp_path_enabled: on }) } })
}

/**
 * Sets the folder for incomplete torrents. As "When Default Save Path changed" says, the incomplete
 * ones under automatic management in it move to the new one, or every torrent under automatic
 * management in no category or in a category that follows this folder goes to manual mode,
 * finished ones too (qBittorrent's `SessionImpl::setDownloadPath`).
 */
export async function setIncompleteFolder(path: string): Promise<void> {
  await request('/app/setPreferences', { method: 'POST', params: { json: JSON.stringify({ temp_path: path }) } })
}

/**
 * Sets a category's folder, empty for the default save path and the category's name. qBittorrent
 * before 5.3 sets a category's incomplete-downloads folder from the same call, to its default
 * when it's left out, so the one the category has is sent with it.
 */
export async function setCategoryFolder(category: Category, savePath: string): Promise<void> {
  const downloadPath = category.download_path
  await request('/torrents/editCategory', {
    method: 'POST',
    params: {
      category: category.name,
      savePath,
      ...(typeof downloadPath === 'string' && { downloadPathEnabled: true, downloadPath }),
      ...(downloadPath === false && { downloadPathEnabled: false }),
    },
  })
}

/** Trackers of a torrent, including the DHT, PeX and LSD pseudo-trackers. */
export async function getTorrentTrackers(hash: string, signal?: AbortSignal): Promise<TorrentTracker[]> {
  const response = await request('/torrents/trackers', { params: { hash }, signal })
  return (await response.json()) as TorrentTracker[]
}

/**
 * qBittorrent's global speed limits and its alternative ones, in bytes/s, 0 for no limit, which
 * the alternative speed limits switch puts in force in place of the global ones.
 */
export interface GlobalSpeedLimits {
  download: number
  upload: number
  altDownload: number
  altUpload: number
}

/**
 * qBittorrent's queue: whether it's on, and how many torrents download, seed and are active in all
 * at once (-1 for no limit).
 */
export interface Queue {
  queueing: boolean
  activeDownloads: number
  activeUploads: number
  activeTorrents: number
}

/** The speed and queue sheet's settings, from one read of qBittorrent's preferences. */
export type SpeedAndQueue = GlobalSpeedLimits & Queue

/** What the sheet sets. */
export type SpeedAndQueueChange = Partial<SpeedAndQueue>

/** Each speed limit's preference. */
const SPEED_LIMIT_KEYS = {
  download: 'dl_limit',
  upload: 'up_limit',
  altDownload: 'alt_dl_limit',
  altUpload: 'alt_up_limit',
} as const satisfies Record<keyof GlobalSpeedLimits, string>

/** Each queue setting's preference. */
const QUEUE_KEYS = {
  queueing: 'queueing_enabled',
  activeDownloads: 'max_active_downloads',
  activeUploads: 'max_active_uploads',
  activeTorrents: 'max_active_torrents',
} as const

/** A limit as qBittorrent reports it: none (0, or -1, which it takes too) as 0. */
function limitOf(value: unknown): number {
  return typeof value === 'number' && value > 0 ? value : 0
}

/** A count as qBittorrent reports it: anything but a number of 0 or more as -1, none. */
function countOf(value: unknown): number {
  return typeof value === 'number' && value >= 0 ? value : -1
}

/** qBittorrent's speed limits and its queue, from its preferences. */
export async function getSpeedAndQueue(signal?: AbortSignal): Promise<SpeedAndQueue> {
  const preferences = (await (await request('/app/preferences', { signal })).json()) as Record<string, unknown>
  return {
    download: limitOf(preferences.dl_limit),
    upload: limitOf(preferences.up_limit),
    altDownload: limitOf(preferences.alt_dl_limit),
    altUpload: limitOf(preferences.alt_up_limit),
    // On unless qBittorrent says otherwise. Its own default is off; 5.0+ started with a settings file
    // already written, as the official image and Kinopeer's Compose file do, has it on.
    queueing: preferences.queueing_enabled !== false,
    activeDownloads: countOf(preferences.max_active_downloads),
    activeUploads: countOf(preferences.max_active_uploads),
    activeTorrents: countOf(preferences.max_active_torrents),
  }
}

/** The port qBittorrent listens for peers at, 0 when it picks one at every start; undefined when it doesn't say. */
export async function getListenPort(signal?: AbortSignal): Promise<number | undefined> {
  const { listen_port: port } = (await (await request('/app/preferences', { signal })).json()) as { listen_port?: unknown }
  return typeof port === 'number' ? port : undefined
}

/**
 * Sets what's given, in one call, leaving the rest as they are. qBittorrent 4.6 and 5.3 keep a
 * speed limit in whole KiB/s, rounded down, but at least 1 KiB/s (1000 B/s is kept as 1024).
 */
export async function setSpeedAndQueue(change: SpeedAndQueueChange): Promise<void> {
  const preferences: Record<string, number | boolean> = {}
  for (const key of Object.keys(SPEED_LIMIT_KEYS) as (keyof GlobalSpeedLimits)[]) {
    if (change[key] !== undefined) preferences[SPEED_LIMIT_KEYS[key]] = change[key]
  }
  for (const key of Object.keys(QUEUE_KEYS) as (keyof typeof QUEUE_KEYS)[]) {
    if (change[key] !== undefined) preferences[QUEUE_KEYS[key]] = change[key]
  }
  await request('/app/setPreferences', { method: 'POST', params: { json: JSON.stringify(preferences) } })
}

/** Switches between qBittorrent's global and alternative speed limits; `use_alt_speed_limits` shows which apply. */
export async function toggleSpeedLimitsMode(): Promise<void> {
  await request('/transfer/toggleSpeedLimitsMode', { method: 'POST' })
}
