import { APP_VERSION_FRESH_MS, APP_VERSION_KEY, getAppVersion, getTorrents } from '../api/qbittorrent'
import { getShownHeartbeat } from '../api/settings/shownHeartbeat'
import { factOf, heartbeatProperties } from '../logic/heartbeat'
import { sharedRequests } from '../logic/sharedRequests'
import type { ShownEvent } from '../logic/usageCapture'
import { previewUsage, shownUsage, usageStarted } from './usage'
import { readWebuiHeartbeatFacts } from './webuiHeartbeat'

/**
 * The heartbeat Settings shows (#652): the latest one sent, else one made now as it would go. In the
 * server's build the server sends it, so the server says it (`getShownHeartbeat`, which asks
 * `GET /api/telemetry/heartbeat`); in the WebUI build the page does, so the page's own (`shownUsage`), else one
 * made from the facts read now through the page's capture (`previewUsage`). Read only when Settings
 * shows it, so opening Settings asks nothing more.
 */

export interface ShownHeartbeatOptions {
  /** How many torrents the shared poll's last answer has, undefined before one (WebUI build). */
  readonly torrents?: () => number | undefined
}

/** Undefined where nothing would be sent at all (a WebUI build that isn't official, a build with no project key). */
export async function loadShownHeartbeat(options: ShownHeartbeatOptions = {}, signal?: AbortSignal): Promise<ShownEvent | undefined> {
  if (!__WEBUI__) return getShownHeartbeat(signal)
  // Nothing to make one with, and no request for it.
  if (!usageStarted()) return undefined
  const kept = shownUsage().heartbeat
  if (kept) return kept
  // Each fact as the heartbeat reads it: one that doesn't come is left out, as it would be.
  // Each read given up as the sheet closes (`signal`), or by the time limit the heartbeat's facts have.
  const [version, torrents] = await Promise.all([
    factOf((late) => sharedRequests.get(APP_VERSION_KEY, (abort) => getAppVersion(abort), { freshFor: APP_VERSION_FRESH_MS, signal: either(late, signal) })),
    // The poll's count when there's one, else qBittorrent's list once, as the server's heartbeat reads it.
    options.torrents?.() ?? factOf(async (late) => (await getTorrents({}, either(late, signal))).length),
  ])
  // Closed meanwhile: nothing more to read for it.
  signal?.throwIfAborted()
  const event = previewUsage('heartbeat', heartbeatProperties(await readWebuiHeartbeatFacts(version, torrents)))
  return event && { event }
}

/**
 * Aborts as soon as either does, with its reason (the facts' time limit's a `TimeoutError`, #754).
 * `AbortSignal.any` would do it, but browsers the app supports (Safari before 17.4) don't have it.
 */
function either(first: AbortSignal, second: AbortSignal | undefined): AbortSignal {
  if (!second) return first
  const controller = new AbortController()
  const abort = () => controller.abort(first.aborted ? first.reason : second.reason)
  if (first.aborted || second.aborted) abort()
  first.addEventListener('abort', abort, { once: true })
  second.addEventListener('abort', abort, { once: true })
  return controller.signal
}
