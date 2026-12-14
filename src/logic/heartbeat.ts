import type { ServerSettings } from '../api/settings/types.ts'
import type { FlareSolverrFacts } from '../releases/prowlarrResults.ts'
import type { InstallMethod } from './installMethod.ts'
import type { UsageProperties } from './usageEvents.ts'

/**
 * The daily heartbeat's properties (#648): how many installs are active and how they're set up,
 * from what the sender read: the server's settings as `GET /api/settings` answers them (the WebUI
 * build's from qBittorrent's, `asServerSettings`), qBittorrent's and Prowlarr's versions and the
 * counts. Only switches and choices: whether a key or a channel is set up, never the key, an
 * address, a path, a category's name or a count as it is (the event contract's red line).
 *
 * Pure logic the server sends through too: `.ts` import paths, types only.
 */

/** How many torrents qBittorrent has, as the heartbeat sends it. */
export const TORRENT_BUCKETS = ['0', '1-10', '11-100', '101+'] as const

/** How many indexers Prowlarr has enabled, as the heartbeat sends it. */
export const INDEXER_BUCKETS = ['0', '1', '2-5', '6-10', '11+'] as const

export type TorrentBucket = (typeof TORRENT_BUCKETS)[number]
export type IndexerBucket = (typeof INDEXER_BUCKETS)[number]

export function torrentBucket(count: number): TorrentBucket {
  if (count <= 0) return '0'
  if (count <= 10) return '1-10'
  if (count <= 100) return '11-100'
  return '101+'
}

export function indexerBucket(count: number): IndexerBucket {
  if (count <= 0) return '0'
  if (count === 1) return '1'
  if (count <= 5) return '2-5'
  if (count <= 10) return '6-10'
  return '11+'
}

/** What a sender read for the heartbeat; what it couldn't read is left out, and its property with it. */
export interface HeartbeatFacts {
  readonly installMethod: InstallMethod
  readonly settings?: ServerSettings
  readonly qbittorrentVersion?: string
  readonly prowlarr?: {
    readonly version: string
    readonly indexers: number
    /** Left out when Prowlarr's proxies or indexer statuses weren't read. */
    readonly flaresolverr?: FlareSolverrFacts
  }
  readonly torrents?: number
}

export function heartbeatProperties(facts: HeartbeatFacts): UsageProperties<'heartbeat'> {
  const { settings } = facts
  const downloads = settings?.downloads
  return {
    install_method: facts.installMethod,
    ...(facts.qbittorrentVersion !== undefined && { qbittorrent_version: facts.qbittorrentVersion }),
    ...(facts.prowlarr && { prowlarr_version: facts.prowlarr.version, indexers: indexerBucket(facts.prowlarr.indexers) }),
    ...(facts.prowlarr?.flaresolverr && {
      flaresolverr_proxy: facts.prowlarr.flaresolverr.proxy,
      flaresolverr_indexers: indexerBucket(facts.prowlarr.flaresolverr.needing),
      flaresolverr_untagged: indexerBucket(facts.prowlarr.flaresolverr.untagged),
      flaresolverr_untagged_on_hold: indexerBucket(facts.prowlarr.flaresolverr.untaggedOnHold),
    }),
    ...(facts.torrents !== undefined && { torrents: torrentBucket(facts.torrents) }),
    ...(settings && {
      // A key of the user's own: saved from the app or in TMDB_API_KEY, not Kinopeer's shared one.
      own_tmdb_key: settings.tmdb.source === 'saved' || settings.tmdb.source === 'env',
      telegram: Boolean(settings.telegram?.chat),
      push: (settings.push?.devices ?? 0) > 0,
      live_activities: Boolean(settings.liveActivity?.device),
      kinopeer_login: settings.auth?.enabled === true,
      error_reports: settings.telemetry?.errors.on === true,
      // Each download default is off until saved on (`DEFAULT_SETTINGS`).
      start_paused: downloads?.startPaused === true,
      sequential: downloads?.sequential === true,
      first_last_pieces: downloads?.firstLastPieces === true,
      notify_by_default: downloads?.notify === true,
      media_names: downloads?.mediaNames === true,
      tmdb_ids: downloads?.tmdbIds === true,
    }),
  }
}

/** Where Settings reads the server's heartbeat (#652): `server/usage.ts` answers it, `src/telemetry/shownHeartbeat.ts` asks. */
export const SHOWN_HEARTBEAT_PATH = '/api/telemetry/heartbeat'

/** At most one heartbeat a day per install. */
export const HEARTBEAT_EVERY_MS = 24 * 60 * 60_000

/** How often a sender checks whether a heartbeat is due. */
export const HEARTBEAT_CHECK_MS = 60 * 60_000

/** How long a fact may take to read before the heartbeat goes without it. */
export const FACT_TIMEOUT_MS = 15_000

/**
 * `read`'s value, or undefined when it fails or takes longer than `ms`, when the signal it's given
 * aborts, so its requests don't stay open for an answer nothing waits for.
 */
export async function factOf<T>(read: (signal: AbortSignal) => Promise<T | undefined>, ms = FACT_TIMEOUT_MS): Promise<T | undefined> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      // `timeoutReason`'s (`withTimeout.ts`), so tracing reads the read as given up for time (#754): a
      // copy, since the server's image copies this file without that one.
      controller.abort(new DOMException('signal timed out', 'TimeoutError'))
      resolve(undefined)
    }, ms)
    // Node's timers keep the process alive unless unref'd; a browser's timer has no `unref`.
    timer.unref?.()
  })
  try {
    return await Promise.race([read(controller.signal).catch(() => undefined), late])
  } finally {
    clearTimeout(timer)
  }
}

/** A day's length, apart from `HEARTBEAT_EVERY_MS`, the server's interval, which may be tuned. */
const DAY_MS = 24 * 60 * 60_000

/** Whether `a` and `b` (ms since epoch) fall on the same UTC day, as PostHog counts active days by default. */
export function sameUtcDay(a: number, b: number): boolean {
  return Math.floor(a / DAY_MS) === Math.floor(b / DAY_MS)
}

/**
 * Whether a heartbeat is due at `now`, the last one stamped at `stampedAt` (none: undefined): once
 * per UTC day, so a visit on the next day sends whatever the time of the last. A stamp on a later
 * day is a clock set wrong, on this device or the one that stamped it, and doesn't hold the
 * heartbeat back: at worst two devices whose clocks disagree send twice a day.
 */
export function heartbeatDue(stampedAt: number | undefined, now: number): boolean {
  return stampedAt === undefined || !sameUtcDay(stampedAt, now)
}
