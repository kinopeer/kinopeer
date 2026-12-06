import { getProwlarrStatus } from '../api/prowlarr'
import { loadClientData, storeClientData } from '../api/qbittorrent/webui'
import { SERVER_SETTINGS_FRESH_MS, SERVER_SETTINGS_KEY, getServerSettings } from '../api/settings'
import { HEARTBEAT_CHECK_MS, factOf, heartbeatDue, heartbeatProperties, type HeartbeatFacts } from '../logic/heartbeat'
import { sharedRequests } from '../logic/sharedRequests'
import { captureUsage, usageAllowed } from './usage'

/**
 * The WebUI build's daily heartbeat (#648): with no server of Kinopeer's, the page sends it, at most
 * once a day per install, however many browsers sign in to that qBittorrent. When the last one went
 * is kept in qBittorrent's `clientdata` (`HEARTBEAT_STAMP_KEY`), shared by every browser, as the
 * build's settings are.
 *
 * It checks once the poll has answered (the torrents' count is the poll's, so it asks qBittorrent
 * for no list of its own), then at most every `HEARTBEAT_CHECK_MS` while the poll goes on, as the
 * matches' hourly check does in this build: so only while a screen polls. A check reads the stamp
 * and, when a heartbeat is due, the facts, stamps the store and queues the event with the page's
 * other events, which go as the page is hidden or every few minutes (`./usage.ts`).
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
  let checking = false
  let stopped = false
  const check = async () => {
    const torrents = options.torrents()
    if (stopped || checking || torrents === undefined || !usageAllowed()) return
    const startedAt = now()
    // A clock set back counts as a check that's due, rather than one that waits for the time it was.
    if (checkedAt !== undefined && Math.abs(startedAt - checkedAt) < HEARTBEAT_CHECK_MS) return
    checking = true
    checkedAt = startedAt
    try {
      const stamp = (await loadClientData([HEARTBEAT_STAMP_KEY]))[HEARTBEAT_STAMP_KEY]
      if (stopped || !heartbeatDue(typeof stamp === 'number' ? stamp : undefined, startedAt)) return
      const facts = await readFacts(options.qbittorrentVersion, torrents)
      if (stopped) return
      if (!usageAllowed()) {
        // Turned off meanwhile: checked again as soon as it may be sent, not an hour later.
        checkedAt = undefined
        return
      }
      // Stamped first, so another browser checking now finds it; a store that fails sends nothing,
      // so a heartbeat goes only with its stamp kept, and the next check tries again.
      await storeClientData({ [HEARTBEAT_STAMP_KEY]: startedAt })
      captureUsage('heartbeat', heartbeatProperties(facts))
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

/** What the heartbeat says in this build: the settings kept in qBittorrent and Prowlarr's status, each read on its own. */
async function readFacts(qbittorrentVersion: string, torrents: number): Promise<HeartbeatFacts> {
  const [settings, prowlarr] = await Promise.all([
    factOf(() => sharedRequests.get(SERVER_SETTINGS_KEY, (signal) => getServerSettings(signal), { freshFor: SERVER_SETTINGS_FRESH_MS })),
    // No address or key kept, or Prowlarr not answering: the heartbeat goes without it.
    factOf(() => getProwlarrStatus()),
  ])
  return { installMethod: 'webui', settings, qbittorrentVersion, torrents, prowlarr }
}
