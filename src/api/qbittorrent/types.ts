/** Torrent states reported by qBittorrent (Web API v2, qBittorrent 4.x and 5.x names). */
export type TorrentState =
  | 'error'
  | 'missingFiles'
  | 'uploading'
  | 'pausedUP'
  | 'stoppedUP'
  | 'queuedUP'
  | 'stalledUP'
  | 'checkingUP'
  | 'forcedUP'
  | 'allocating'
  | 'downloading'
  | 'metaDL'
  | 'forcedMetaDL'
  | 'pausedDL'
  | 'stoppedDL'
  | 'queuedDL'
  | 'stalledDL'
  | 'checkingDL'
  | 'forcedDL'
  | 'checkingResumeData'
  | 'moving'
  | 'unknown'

/**
 * The subset of /torrents/info fields Kinopeer uses. Sizes in bytes, speeds in bytes/s, times in Unix
 * seconds. The poll keeps only these, listed again in `TORRENT_FIELDS` (`src/torrents/sync.ts`): a
 * field added here and not there fails to compile.
 */
export interface Torrent {
  hash: string
  name: string
  state: TorrentState
  /** 0–1 */
  progress: number
  /** Selected size. */
  size: number
  total_size: number
  downloaded: number
  uploaded: number
  amount_left: number
  dlspeed: number
  upspeed: number
  /** Speed limits in bytes/s; 0 or -1 when there is none. */
  dl_limit: number
  up_limit: number
  /** Seconds; 8640000 means infinity. */
  eta: number
  ratio: number
  /** Connected seeds and peers. */
  num_seeds: number
  num_leechs: number
  /** Seeds and peers in the swarm, as last reported by trackers; -1 when unknown. */
  num_complete: number
  num_incomplete: number
  category: string
  /**
   * Automatic management: the category decides the folder, so changing the category moves the files
   * (or turns this off, as qBittorrent's preferences say: `SaveLocations.relocateOnCategoryChange`).
   */
  auto_tmm: boolean
  /** Sequential download: pieces in order rather than rarest first. */
  seq_dl: boolean
  /** The first and last pieces of each file before the others. */
  f_l_piece_prio: boolean
  /** Comma-separated. */
  tags: string
  save_path: string
  content_path: string
  /** Where its files are kept until it's complete, empty when that's its save path (qBittorrent 4.4+). */
  download_path?: string
  added_on: number
  completion_on: number
  /** Queue position; -1 when queueing is off or the torrent is seeding. */
  priority: number
  /**
   * Started past the queue (qBittorrent's force start): it downloads and seeds whatever the queue's
   * limits, and past the seeding limits, until it's put back under the queue.
   */
  force_start: boolean
}

export type TorrentFilter =
  | 'all'
  | 'downloading'
  | 'seeding'
  | 'completed'
  | 'stopped'
  | 'active'
  | 'inactive'
  | 'running'
  | 'stalled'
  | 'errored'

export interface TorrentsQuery {
  filter?: TorrentFilter
  category?: string
  tag?: string
  sort?: keyof Torrent
  reverse?: boolean
  limit?: number
  offset?: number
  hashes?: string[]
  /** Kinopeer's temporary torrents too (`TEMPORARY_TAG`), which are left out otherwise. */
  temporary?: boolean
}

/** The subset of server_state fields Kinopeer uses. Speeds in bytes/s, sizes in bytes. */
export interface ServerState {
  dl_info_speed: number
  up_info_speed: number
  free_space_on_disk: number
  /**
   * `firewalled`: no peer has connected from a public address since qBittorrent started or its
   * listening sockets were reopened, which isn't the same as a closed port (`src/torrents/incoming.ts`).
   * `disconnected`: it doesn't listen at all.
   */
  connection_status: 'connected' | 'firewalled' | 'disconnected'
  /** Bytes of torrents' data downloaded since qBittorrent started. */
  dl_info_data: number
  /** The same uploaded. */
  up_info_data: number
  /** qBittorrent applies its alternative speed limits instead of the global ones. */
  use_alt_speed_limits: boolean
  /** The download limit in force, the alternative one while those apply; 0 for none (4.6.0, 5.3.1). */
  dl_rate_limit: number
  /** The upload limit in force, as `dl_rate_limit`. */
  up_rate_limit: number
}

/**
 * Response of /sync/maindata. With `full_update` the maps are complete; otherwise they hold only
 * the fields that changed since the previous `rid`, and removed torrents are listed separately.
 */
export interface MainData {
  rid: number
  full_update?: boolean
  torrents?: Record<string, Partial<Omit<Torrent, 'hash'>>>
  torrents_removed?: string[]
  server_state?: Partial<ServerState>
}

export interface AddTorrentOptions {
  /** .torrent files. */
  files?: File[]
  /** Magnet or HTTP(S) links. */
  urls?: string[]
  /** What qBittorrent calls the torrent, in place of its own name. */
  name?: string
  tags?: string[]
  category?: string
  savePath?: string
  /** Add without starting. */
  stopped?: boolean
  /**
   * Stop once the metadata has arrived (qBittorrent 4.5+), so a magnet link's files can be chosen
   * before anything downloads. A stopped magnet would never fetch its metadata.
   */
  stopCondition?: 'MetadataReceived' | 'FilesChecked'
  sequentialDownload?: boolean
  /** Fetch the first and last pieces of each file first. */
  firstLastPiecePrio?: boolean
  /** Put the torrent first in the download queue (qBittorrent 4.4+). */
  addToTopOfQueue?: boolean
  /**
   * The files are in `savePath` already, at their paths there: added as complete without a check,
   * with no folder of the torrent's own and nothing moved.
   */
  inPlace?: boolean
}

/** A qBittorrent category; an empty savePath means the default save path (plus the category name with automatic management). */
export interface Category {
  name: string
  savePath: string
  /**
   * Where its incomplete torrents are kept under automatic management (qBittorrent 4.4+): a folder
   * (empty for qBittorrent's default one), `false` for none, or null (or missing) for qBittorrent's
   * own setting (`SaveLocations.downloadPath`).
   */
  download_path?: string | false | null
}

/** Where qBittorrent saves torrents, as `getSaveLocations` reads it. */
export interface SaveLocations {
  categories: Category[]
  defaultPath: string
  /** New torrents go to their category's folder: automatic management by default, or category paths in manual mode. */
  categoryPaths: boolean
  /** A subcategory without a path of its own goes under its parent's folder. */
  subcategories: boolean
  /**
   * Changing the category of a torrent under automatic management moves its files to the new
   * category's folder; otherwise qBittorrent turns automatic management off and the files stay.
   */
  relocateOnCategoryChange: boolean
  /**
   * qBittorrent keeps incomplete torrents in a folder of their own ("Keep incomplete torrents in"),
   * so under automatic management a category change moves an incomplete torrent's files there.
   */
  downloadPath: boolean
}

/** qBittorrent's folders as Settings shows and changes them: `getFolders`. */
export interface Folders extends SaveLocations {
  /**
   * "When Default Save Path changed": the files of the torrents under automatic management that use
   * it move to the new folder; otherwise qBittorrent turns their automatic management off and the
   * files stay (its default).
   */
  relocateOnDefaultPathChange: boolean
  /** "When Category Save Path changed", the same for a category's folder and its torrents. */
  relocateOnCategoryPathChange: boolean
  /** New torrents are under automatic management by default, so they go to their category's folder. */
  autoTmm: boolean
  /** qBittorrent 4.4+'s "Use Category paths in Manual Mode": a category's folder is used without automatic management too. */
  categoryPathsInManualMode: boolean
  /**
   * qBittorrent's subcategories are on: a category named `a/b` is a subcategory of `a`, and goes
   * when `a` is deleted (on in 5.2+, which no longer reports it; off by default up to 5.1).
   */
  subcategoryTree: boolean
  /** The folder for incomplete torrents ("Keep incomplete torrents in"), used while `downloadPath` is on. */
  incompleteFolder: string
}

/** 0: skip, 1: normal, 6: high, 7: maximum. */
export type FilePriority = 0 | 1 | 6 | 7

/** The subset of /torrents/files fields Kinopeer uses. */
export interface TorrentFile {
  index: number
  /** Path inside the torrent, with "/" separators. */
  name: string
  size: number
  /** 0–1. */
  progress: number
  priority: FilePriority
  /** The first and the last of the torrent's pieces the file has data in; its neighbours may share both. */
  piece_range?: [first: number, last: number]
}

/** 0: disabled, 1: not contacted yet, 2: working, 3: updating, 4: not working. */
export type TrackerStatus = 0 | 1 | 2 | 3 | 4

/** The subset of /torrents/trackers fields Kinopeer uses. */
export interface TorrentTracker {
  /** Tracker URL, or "** [DHT] **", "** [PeX] **", "** [LSD] **" for the pseudo-trackers. */
  url: string
  status: TrackerStatus
  /** The tracker's last message, e.g. an error. */
  msg: string
}
