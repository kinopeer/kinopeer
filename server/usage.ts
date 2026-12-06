import type { ServerSettings, TelemetryConsent } from '../src/api/settings/types.ts'
import { FACT_TIMEOUT_MS, HEARTBEAT_CHECK_MS, HEARTBEAT_EVERY_MS, factOf, heartbeatProperties, type HeartbeatFacts } from '../src/logic/heartbeat.ts'
import type { InstallMethod } from '../src/logic/installMethod.ts'
import { postHogBatchTransport } from '../src/logic/posthogBatch.ts'
import { POSTHOG_HOST, POSTHOG_PROJECT_KEY } from '../src/logic/telemetryConfig.ts'
import { createUsageCapture, type CapturedEvent, type ShownEvent, type UsageCapture } from '../src/logic/usageCapture.ts'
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
 * when usage statistics may be sent and nothing was sent in the last `HEARTBEAT_EVERY_MS`. So an
 * install told about telemetry later sends within the hour, one with the switch off sends nothing,
 * and a restart sends again (in memory only: active installs are counted by their install IDs).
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
  readonly now?: () => number
}

export interface ServerHeartbeat {
  /** Starts the checks; gives back the stop, after which nothing more is sent. */
  start(): () => void
  /**
   * The heartbeat as Settings shows it (#652): the last one sent, else one made now from the facts
   * as it would go, through the same capture, so it says what a sent one would. When it was sent is
   * kept in memory only, so after a restart it's one made now until the next goes.
   */
  shown(): Promise<ShownEvent>
}

/** The server's heartbeat: its checks, and what it sent for Settings to show. */
export function serverHeartbeat(options: HeartbeatOptions): ServerHeartbeat {
  const { consent, now = Date.now } = options
  const apiKey = options.apiKey ?? POSTHOG_PROJECT_KEY
  const allowed = () => consent()?.usage === true
  let last: CapturedEvent | undefined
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
    onSend: (batch) => {
      last = batch.at(-1)
    },
  })
  return {
    start: () => (apiKey ? startChecks(options, capture, allowed, now) : () => {}),
    async shown() {
      if (last) return { event: last, sent: true }
      const event = capture.preview('heartbeat', heartbeatProperties(await options.facts()))
      // The contract names the heartbeat, so the capture always makes one.
      if (!event) throw new Error('the heartbeat is not in the event contract')
      return { event, sent: false }
    },
  }
}

/** Starts the heartbeat's checks; gives back the stop, after which nothing more is sent. */
export function startHeartbeat(options: HeartbeatOptions): () => void {
  return serverHeartbeat(options).start()
}

// Only with a key: without one (a fork that empties it) there's nothing to send to.
function startChecks(options: HeartbeatOptions, capture: UsageCapture, allowed: () => boolean, now: () => number): () => void {
  let sentAt: number | undefined
  let checking = false
  let stopped = false
  const check = async () => {
    if (checking || !allowed() || (sentAt !== undefined && now() - sentAt < HEARTBEAT_EVERY_MS)) return
    checking = true
    // The day counts from the check, not from when the facts came, so the same hourly check is due a day later.
    const startedAt = now()
    try {
      const facts = await options.facts()
      if (stopped) return
      capture.capture('heartbeat', heartbeatProperties(facts))
      // Dropped when usage statistics stopped being allowed meanwhile: the next check tries again.
      if (capture.queued() === 0) return
      sentAt = startedAt
      // A heartbeat that didn't go is dropped (the capture's rule), and the next is a day later.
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

/** Where Settings reads the heartbeat (#652), behind Kinopeer's login as the rest of `/api`. */
export const HEARTBEAT_PATH = '/api/telemetry/heartbeat'

/** Answers `GET /api/telemetry/heartbeat` with the heartbeat as Settings shows it (`ServerHeartbeat.shown`). */
export function heartbeatMiddleware(heartbeat: Pick<ServerHeartbeat, 'shown'>): Middleware {
  return (request, response, next) => {
    const path = new URL(request.url ?? '/', 'http://kinopeer.local').pathname
    if (path !== HEARTBEAT_PATH) return next()
    if (request.method !== 'GET') return sendJson(response, 405, { error: 'bad-request' })
    heartbeat.shown().then(
      (shown) => sendJson(response, 200, shown),
      (error: unknown) => {
        console.warn('[kinopeer] could not read what the usage heartbeat says:', error)
        sendJson(response, 500, { error: 'unknown' })
      },
    )
  }
}

/**
 * qBittorrent's version (`app/version`), through the server's session, without the "v" qBittorrent
 * writes, as the page's `getAppVersion` reads it, so both builds send one release as one value.
 */
export async function qbittorrentVersion(get: (path: string) => Promise<Response>): Promise<string | undefined> {
  const response = await get('/api/v2/app/version')
  if (!response.ok) return undefined
  return (await response.text()).trim().replace(/^v/, '')
}

/** How many torrents qBittorrent has (`torrents/info`, which the matches cleanup asks every hour too). */
export async function torrentCount(get: (path: string) => Promise<Response>): Promise<number | undefined> {
  const response = await get('/api/v2/torrents/info')
  if (!response.ok) return undefined
  const torrents: unknown = await response.json()
  return Array.isArray(torrents) ? torrents.length : undefined
}

export interface HeartbeatSources {
  readonly installMethod: InstallMethod
  /** The server's settings as `GET /api/settings` answers them. */
  readonly settings: () => Promise<ServerSettings>
  /** The qBittorrent bridge's `get`, with the server's session. */
  readonly qbittorrent: (path: string) => Promise<Response>
  /** Prowlarr's address and key, undefined while either is missing. */
  readonly prowlarr: () => Promise<{ base: string; apiKey: string } | undefined>
  readonly timeoutMs?: number
}

/** What the heartbeat says, each fact read at once and on its own, left out when it isn't read in time. */
export async function readHeartbeatFacts(sources: HeartbeatSources): Promise<HeartbeatFacts> {
  const ms = sources.timeoutMs ?? FACT_TIMEOUT_MS
  const [settings, qbittorrentVersionNow, torrents, prowlarr] = await Promise.all([
    factOf(sources.settings, ms),
    factOf(() => qbittorrentVersion(sources.qbittorrent), ms),
    factOf(() => torrentCount(sources.qbittorrent), ms),
    factOf(async () => {
      const target = await sources.prowlarr()
      if (!target) return undefined
      const status = await readProwlarrStatus(target.base, target.apiKey, AbortSignal.timeout(ms))
      return typeof status === 'string' ? undefined : status
    }, ms),
  ])
  return { installMethod: sources.installMethod, settings, qbittorrentVersion: qbittorrentVersionNow, torrents, prowlarr }
}
