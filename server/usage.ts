import type { ServerSettings, TelemetryConsent } from '../src/api/settings/types.ts'
import { FACT_TIMEOUT_MS, HEARTBEAT_CHECK_MS, SHOWN_HEARTBEAT_PATH, factOf, heartbeatDue, heartbeatProperties, type HeartbeatFacts } from '../src/logic/heartbeat.ts'
import type { InstallMethod } from '../src/logic/installMethod.ts'
import { postHogBatchTransport } from '../src/logic/posthogBatch.ts'
import { POSTHOG_HOST, POSTHOG_PROJECT_KEY } from '../src/logic/telemetryConfig.ts'
import { createUsageCapture, type ShownEvent, type UsageCapture } from '../src/logic/usageCapture.ts'
import { readProwlarrStatus, type Middleware } from './prowlarr.ts'
import { sendJson } from './json.ts'
import { USER_AGENT } from './tmdb.ts'
import { VERSION } from './version.ts'

/**
 * The server build's daily heartbeat (#648), sent by the server itself, straight to PostHog EU (the
 * server is the relay itself), through the event contract's capture (`src/logic/usageCapture.ts`)
 * and PostHog's batch API (`src/logic/posthogBatch.ts`).
 *
 * The first check runs `HEARTBEAT_FIRST_MS` after the jobs start, so qBittorrent and Prowlarr started
 * beside Kinopeer have answered by then, and the next ones every `HEARTBEAT_CHECK_MS`: a check sends
 * when usage statistics may be sent and none went on this UTC day (`heartbeatDue`), as PostHog counts
 * active days, and as the WebUI build does. So an install told about telemetry later sends within the
 * hour, one that runs on a day sends that day whatever the time of the last (a machine that slept
 * through it without a restart included), one with the switch off sends nothing, and a restart sends
 * again (in memory only: active installs are counted by their install IDs).
 */

/** How long after the jobs start the first check runs. */
export const HEARTBEAT_FIRST_MS = 10 * 60_000

/** Where the server sends: PostHog EU's batch endpoint. */
export const SERVER_BATCH_URL = `${POSTHOG_HOST}/batch/`

export interface HeartbeatOptions {
  /** The server's telemetry consent (`KinopeerServer.telemetry.consent`), read at each check and each send. */
  readonly consent: () => TelemetryConsent | undefined
  /** Reads what the heartbeat says; a fact it couldn't read is left out. */
  readonly facts: () => Promise<HeartbeatFacts>
  /** Kinopeer's project key, apart for tests: none sends nothing. */
  readonly apiKey?: string
  readonly fetch?: typeof fetch
  readonly firstMs?: number
  readonly checkMs?: number
  /** A server whose build isn't an official one (`isOfficialBuild`), a checkout's: no checks, and nothing shown as going (#838). */
  readonly silent?: boolean
}

export interface ServerHeartbeat {
  /** Starts the checks, none where it's silent or without a key; gives back the stop, after which nothing more is sent. */
  start(): () => void
  /**
   * The heartbeat as Settings shows it (#652): the last one sent, else one made now from the facts
   * as it would go, through the same capture, so it says what a sent one would. When it was sent is
   * kept in memory only, so after a restart it's one made now until the next goes. Undefined where
   * none goes at all (a build that isn't official, no project key).
   */
  shown(): Promise<ShownEvent | undefined>
}

/** The server's heartbeat: its checks, and what it sent for Settings to show. */
export function serverHeartbeat(options: HeartbeatOptions): ServerHeartbeat {
  const { consent } = options
  const apiKey = options.apiKey ?? POSTHOG_PROJECT_KEY
  const allowed = () => consent()?.usage === true
  const sends = Boolean(apiKey) && !options.silent
  let last: ShownEvent | undefined
  let reading: Promise<HeartbeatFacts> | undefined
  const capture = createUsageCapture({
    transport: postHogBatchTransport({
      url: SERVER_BATCH_URL,
      apiKey,
      // Kinopeer and its version, as its other calls say; nothing about the install.
      headers: { 'User-Agent': USER_AGENT },
      fetch: options.fetch,
    }),
    allowed,
    installId: () => consent()?.installId ?? null,
    version: VERSION,
    build: 'server',
    onSend: (batch, sentAt) => {
      last = { event: batch[batch.length - 1], sentAt }
    },
  })
  return {
    start: () => (sends ? startChecks(options, capture, allowed) : () => {}),
    async shown() {
      if (!sends) return undefined
      if (last) return last
      // One read of the facts at a time, however many Settings ask while it's on its way.
      reading ??= options.facts().finally(() => (reading = undefined))
      // The contract names the heartbeat, so the capture always makes one.
      return { event: capture.preview('heartbeat', heartbeatProperties(await reading))! }
    },
  }
}

// Only with a key: without one (a fork that empties it) there's nothing to send to.
function startChecks(options: HeartbeatOptions, capture: UsageCapture, allowed: () => boolean): () => void {
  let sentAt: number | undefined
  let checking = false
  let stopped = false
  const check = async () => {
    if (checking || !allowed() || !heartbeatDue(sentAt, Date.now())) return
    checking = true
    try {
      const facts = await options.facts()
      if (stopped) return
      // The time the capture dates the event by (its clock is `Date`), so facts that come past
      // midnight UTC count for the day the event is dated.
      const capturedAt = Date.now()
      capture.capture('heartbeat', heartbeatProperties(facts))
      // Dropped when usage statistics stopped being allowed meanwhile: the next check tries again.
      if (capture.queued() === 0) return
      sentAt = capturedAt
      // A heartbeat that didn't go is dropped (the capture's rule), and the next goes the next UTC day.
      await capture.flush()
    } catch (error) {
      console.warn('[kinopeer] could not read what the usage heartbeat says:', error)
    } finally {
      checking = false
    }
  }
  let interval: ReturnType<typeof setInterval> | undefined
  const first = setTimeout(() => {
    void check()
    interval = setInterval(() => void check(), options.checkMs ?? HEARTBEAT_CHECK_MS)
    interval.unref?.()
  }, options.firstMs ?? HEARTBEAT_FIRST_MS)
  first.unref?.()
  return () => {
    stopped = true
    clearTimeout(first)
    clearInterval(interval)
  }
}

/**
 * Answers `GET /api/telemetry/heartbeat` (`SHOWN_HEARTBEAT_PATH`, behind Kinopeer's login as the rest
 * of `/api`) with the heartbeat as Settings shows it (`ServerHeartbeat.shown`), null where none goes.
 */
export function heartbeatMiddleware(heartbeat: Pick<ServerHeartbeat, 'shown'>): Middleware {
  return (request, response, next) => {
    const path = new URL(request.url ?? '/', 'http://kinopeer.local').pathname
    if (path !== SHOWN_HEARTBEAT_PATH) return next()
    if (request.method !== 'GET') return sendJson(response, 405, { error: 'bad-request' })
    heartbeat.shown().then(
      (shown) => sendJson(response, 200, shown ?? null),
      (error: unknown) => {
        console.warn('[kinopeer] could not read what the usage heartbeat says:', error)
        sendJson(response, 500, { error: 'unknown' })
      },
    )
  }
}

/** The qBittorrent bridge's `get`, given up when `signal` aborts. */
type QbittorrentGet = (path: string, signal?: AbortSignal) => Promise<Response>

/**
 * qBittorrent's version (`app/version`), through the server's session, without the "v" qBittorrent
 * writes, as the page's `getAppVersion` reads it, so both builds send one release as one value.
 */
export async function qbittorrentVersion(get: QbittorrentGet, signal?: AbortSignal): Promise<string | undefined> {
  const response = await get('/api/v2/app/version', signal)
  if (!response.ok) return undefined
  return (await response.text()).trim().replace(/^v/, '')
}

/** The tag of a torrent the page adds for a moment to delete files, `TEMPORARY_TAG` in src/api/qbittorrent/client.ts. */
const TEMPORARY_TAG = 'kinopeer:temporary'

/** How many torrents qBittorrent has, without the page's temporary ones (`torrents/info`, which the matches cleanup asks every hour too). */
export async function torrentCount(get: QbittorrentGet, signal?: AbortSignal): Promise<number | undefined> {
  const response = await get('/api/v2/torrents/info', signal)
  if (!response.ok) return undefined
  const torrents: unknown = await response.json()
  if (!Array.isArray(torrents)) return undefined
  return torrents.filter((torrent) => !String((torrent as { tags?: unknown } | null)?.tags ?? '').split(', ').includes(TEMPORARY_TAG)).length
}

export interface HeartbeatSources {
  readonly installMethod: InstallMethod
  /** The server's settings as `GET /api/settings` answers them. */
  readonly settings: () => Promise<ServerSettings>
  /** The qBittorrent bridge's `get`, with the server's session, given up with the fact it reads. */
  readonly qbittorrent: QbittorrentGet
  /** Prowlarr's address and key, undefined while either is missing. */
  readonly prowlarr: () => Promise<{ base: string; apiKey: string } | undefined>
  readonly timeoutMs?: number
}

/** What the heartbeat says, each fact read at once and on its own, left out when it isn't read in time. */
export async function readHeartbeatFacts(sources: HeartbeatSources): Promise<HeartbeatFacts> {
  const ms = sources.timeoutMs ?? FACT_TIMEOUT_MS
  const [settings, qbittorrentVersionNow, torrents, prowlarr] = await Promise.all([
    // Read from local files (settings.json, Prowlarr's config.xml): no request to give up.
    factOf(sources.settings, ms),
    factOf((signal) => qbittorrentVersion(sources.qbittorrent, signal), ms),
    factOf((signal) => torrentCount(sources.qbittorrent, signal), ms),
    factOf(async (signal) => {
      const target = await sources.prowlarr()
      if (!target) return undefined
      // The fact's own signal: a limit started here would run past it by the time the key took.
      const status = await readProwlarrStatus(target.base, target.apiKey, signal, { flaresolverr: true })
      return typeof status === 'string' ? undefined : status
    }, ms),
  ])
  return { installMethod: sources.installMethod, settings, qbittorrentVersion: qbittorrentVersionNow, torrents, prowlarr }
}
