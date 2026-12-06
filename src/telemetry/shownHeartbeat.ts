import { APP_VERSION_FRESH_MS, APP_VERSION_KEY, getAppVersion, getTorrents } from '../api/qbittorrent'
import { fetchKinopeer } from '../api/fetchKinopeer'
import { SHOWN_HEARTBEAT_PATH, factOf, heartbeatProperties } from '../logic/heartbeat'
import { sharedRequests } from '../logic/sharedRequests'
import type { ShownEvent } from '../logic/usageCapture'
import { previewUsage, shownUsage, usageStarted } from './usage'
import { readWebuiHeartbeatFacts } from './webuiHeartbeat'

/**
 * The heartbeat Settings shows (#652): the latest one sent, else one made now as it would go. In the
 * server's build the server sends it, so the server says it (`GET /api/telemetry/heartbeat`,
 * `server/usage.ts`); in the WebUI build the page does, so the page's own (`shownUsage`), else one
 * made from the facts read now through the page's capture (`previewUsage`). Read only when Settings
 * shows it, so opening Settings asks nothing more.
 */

/** Kinopeer's server didn't answer with the heartbeat (server's build only). */
export class HeartbeatUnavailableError extends Error {
  constructor() {
    super('Kinopeer did not answer with the usage heartbeat')
    this.name = 'HeartbeatUnavailableError'
  }
}

export interface ShownHeartbeatOptions {
  /** How many torrents the shared poll's last answer has, undefined before one (WebUI build). */
  readonly torrents?: () => number | undefined
}

/** Undefined where nothing would be sent at all (the WebUI build's dev server, a build with no project key). */
export async function loadShownHeartbeat(options: ShownHeartbeatOptions = {}, signal?: AbortSignal): Promise<ShownEvent | undefined> {
  if (!__WEBUI__) {
    const response = await fetchKinopeer(SHOWN_HEARTBEAT_PATH, { signal }).catch((error: unknown) => {
      if (signal?.aborted) throw error
      throw new HeartbeatUnavailableError()
    })
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new HeartbeatUnavailableError()
    // Null where the server sends none.
    return ((await response.json()) as ShownEvent | null) ?? undefined
  }
  // Nothing to make one with, and no request for it.
  if (!usageStarted()) return undefined
  const kept = shownUsage().heartbeat
  if (kept) return kept
  // Each fact as the heartbeat reads it: one that doesn't come is left out, as it would be.
  const [version, torrents] = await Promise.all([
    // Given up as the sheet closes (`signal`), or by the time limit the heartbeat's facts have.
    factOf(() => sharedRequests.get(APP_VERSION_KEY, (abort) => getAppVersion(abort), { freshFor: APP_VERSION_FRESH_MS, signal })),
    // The poll's count when there's one, else qBittorrent's list once, as the server's heartbeat reads it.
    options.torrents?.() ?? factOf(async () => (await getTorrents({}, signal)).length),
  ])
  const event = previewUsage('heartbeat', heartbeatProperties(await readWebuiHeartbeatFacts(version, torrents)))
  return event && { event }
}
