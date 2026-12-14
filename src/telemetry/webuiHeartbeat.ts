import { statusDirect } from '../api/prowlarr/direct'
import { loadClientData, storeClientData } from '../api/qbittorrent/webui'
import { SERVER_SETTINGS_FRESH_MS, SERVER_SETTINGS_KEY, getServerSettings } from '../api/settings'
import { HEARTBEAT_CHECK_MS, factOf, heartbeatDue, heartbeatProperties, sameUtcDay, type HeartbeatFacts } from '../logic/heartbeat'
import { sharedRequests } from '../logic/sharedRequests'
import { captureUsage, usageAllowed } from './usage'

/**
 * The WebUI build's daily heartbeat (#648): with no server of Kinopeer's, the page sends it, at most
 * once per UTC day per install, however many browsers sign in to that qBittorrent. When the last one went
 * is kept in qBittorrent's `clientdata` (`HEARTBEAT_STAMP_KEY`), shared by every browser, as the
 * build's settings are.
 *
 * It checks once the poll has answered (the torrents' count is the poll's, so it asks qBittorrent
 * for no list of its own), so only while a screen polls. A check reads the stamp and, when a
 * heartbeat is due, the facts, queues the event with the page's other events, which go as the page
 * is hidden or every few minutes (`./usage.ts`), and stamps the store. Once a check has sent one or
 * found another browser's of today, the page checks no more until the next UTC day; after one that
 * couldn't read the stamp, at most every `HEARTBEAT_CHECK_MS`, as the matches' hourly check does in
 * this build, and at once past UTC midnight.
 */

/** When the install's last heartbeat went, by the clock of the browser that sent it (ms since epoch). */
export const HEARTBEAT_STAMP_KEY = 'kinopeer.telemetry.heartbeatAt'

export interface WebuiHeartbeatOptions {
  /** Calls `listener` on each change of the poll's state without starting it (`MainDataStore.watch`). */
  readonly watch: (listener: () => void) => () => void
  /** How many torrents the poll's last answer has; undefined before its first. */
  readonly torrents: () => number | undefined
  /** qBittorrent's version, as the session check read it. */
  readonly qbittorrentVersion: string
  readonly now?: () => number
}

/** Starts the checks; gives back the stop, after which no check runs and none in flight queues an event. */
export function startWebuiHeartbeat(options: WebuiHeartbeatOptions): () => void {
  const { now = Date.now } = options
  let checkedAt: number | undefined
  // When this page queued one, or found another browser's of today: it checks the store again
  // only on another UTC day.
  let sentAt: number | undefined
  let checking = false
  let stopped = false
  const check = async () => {
    if (stopped || checking || !usageAllowed()) return
    const startedAt = now()
    // A new UTC day, or a clock set back, counts as a check that's due, rather than one that waits
    // for the hour: a visit just past midnight is that day's.
    if (checkedAt !== undefined && sameUtcDay(checkedAt, startedAt) && startedAt >= checkedAt && startedAt - checkedAt < HEARTBEAT_CHECK_MS) return
    if (sentAt !== undefined && !heartbeatDue(sentAt, startedAt)) return
    // Read only once a check runs: the poll calls back many times a minute.
    const torrents = options.torrents()
    if (torrents === undefined) return
    checking = true
    checkedAt = startedAt
    try {
      const stamp = (await loadClientData([HEARTBEAT_STAMP_KEY]))[HEARTBEAT_STAMP_KEY]
      const stampedAt = typeof stamp === 'number' ? stamp : undefined
      if (stopped) return
      if (!heartbeatDue(stampedAt, startedAt)) {
        sentAt = stampedAt
        return
      }
      const facts = await readWebuiHeartbeatFacts(options.qbittorrentVersion, torrents)
      if (stopped) return
      // The time the event is dated, which the stamp takes too, so both fall on one UTC day even
      // when the facts come past midnight.
      const capturedAt = now()
      if (!captureUsage('heartbeat', heartbeatProperties(facts))) {
        // Turned off meanwhile: checked again as soon as it may be sent, not an hour later.
        checkedAt = undefined
        return
      }
      sentAt = capturedAt
      // Stamped once the event is queued, so no stamp is kept for one the capture dropped. A store
      // that fails leaves the event queued: another browser, or this page after a reload, may send a
      // second that day, which counts the install once still.
      await storeClientData({ [HEARTBEAT_STAMP_KEY]: capturedAt }).catch((error: unknown) => {
        console.warn("[kinopeer] the usage heartbeat is queued, but qBittorrent didn't keep its stamp:", error)
      })
    } catch (error) {
      console.warn('[kinopeer] could not check whether the usage heartbeat is due:', error)
    } finally {
      checking = false
    }
  }
  const unwatch = options.watch(() => void check())
  void check()
  return () => {
    stopped = true
    unwatch()
  }
}

/**
 * What the heartbeat says in this build: the settings kept in qBittorrent and Prowlarr's status, each
 * read on its own; also what Settings shows a heartbeat not yet sent with (`./shownHeartbeat.ts`).
 */
export async function readWebuiHeartbeatFacts(qbittorrentVersion: string | undefined, torrents: number | undefined): Promise<HeartbeatFacts> {
  const [settings, prowlarr] = await Promise.all([
    // Waits with the fact's signal, so a fact given up for time leaves the shared read, which stops once
    // no one else waits for it (#760).
    factOf((signal) => sharedRequests.get(SERVER_SETTINGS_KEY, (shared) => getServerSettings(shared), { freshFor: SERVER_SETTINGS_FRESH_MS, signal })),
    // No address or key kept, or Prowlarr not answering: the heartbeat goes without it. Straight to
    // Prowlarr, as this build's `getProwlarrStatus` does, with what it says about FlareSolverr.
    factOf((signal) => statusDirect(signal, { flaresolverr: true })),
  ])
  return { installMethod: 'webui', settings, qbittorrentVersion, torrents, prowlarr }
}
