import { followTelemetryConsent, telemetryConsent } from '../api/settings/telemetry'
import { postHogBatchTransport } from '../logic/posthogBatch'
import { POSTHOG_PROJECT_KEY, RELAY_PATHS, TELEMETRY_RELAY } from '../logic/telemetryConfig'
import { createUsageCapture, type UsageCapture } from '../logic/usageCapture'
import type { UsageEventName, UsageProperties } from '../logic/usageEvents'

/**
 * The page's usage statistics (#647): events go through the capture's contract into a queue, which
 * is sent through Kinopeer's relay as one batch when the page is hidden or closes, or every
 * `FLUSH_EVERY_MS` while it stays open, so opening a screen sends no request of its own. Nothing is
 * kept in the browser: no cookie, no storage.
 */

/** What the usage statistics switch says, as the settings' telemetry consent gives it (#641, #642). */
export interface UsageConsentSource {
  /** Undefined until known; a null install ID where none could be kept. */
  current(): { usage: boolean; installId: string | null } | undefined
  /** Calls `listener` on every change; gives back the unsubscribe. */
  follow(listener: () => void): () => void
}

/** The settings' telemetry consent (`src/api/settings/telemetry.ts`), which the page's capture follows. */
export const SETTINGS_CONSENT: UsageConsentSource = { current: telemetryConsent, follow: followTelemetryConsent }

export interface UsageStatisticsOptions {
  /** The settings' telemetry consent unless a test gives its own. */
  readonly consent?: UsageConsentSource
  readonly apiKey?: string
  readonly fetch?: typeof fetch
  /** A checkout's dev server (`import.meta.env.DEV`), which sends nothing: only the builds do. */
  readonly dev?: boolean
}

/** How often a page that stays open sends what it has. */
export const FLUSH_EVERY_MS = 5 * 60_000

/**
 * The relay's batch endpoint: Kinopeer's own origin in the server's build, the relay worker in the
 * WebUI build, which has no server of Kinopeer's.
 */
export function relayBatchUrl(webui: boolean): string {
  return `${webui ? TELEMETRY_RELAY : ''}${RELAY_PATHS.posthog}/batch/`
}

/**
 * Whether a batch may outlive the page (`keepalive`), so the one sent as it closes still goes out:
 * in the server's build, whose relay is on the page's own origin. The WebUI build's relay is on
 * another origin, where a JSON body needs a CORS preflight, and a keepalive request behind a
 * preflight isn't relied on (its support across browsers wasn't checked); there the batch sent as
 * the page is hidden, before it closes, carries it.
 */
export function keepsAlive(webui: boolean): boolean {
  return !webui
}

let usage: UsageCapture | undefined

/** Queues an event of the contract; nothing before `startUsageStatistics`, or without a project key. */
export function captureUsage<E extends UsageEventName>(event: E, properties: UsageProperties<E>): void {
  usage?.capture(event, properties)
}

/** Starts the page's usage statistics; gives back the stop, which sends nothing more. */
export function startUsageStatistics(options: UsageStatisticsOptions = {}): () => void {
  const { consent = SETTINGS_CONSENT } = options
  const apiKey = options.apiKey ?? POSTHOG_PROJECT_KEY
  // Until Kinopeer's PostHog project exists there's no key, and nothing to send to.
  if (!apiKey || options.dev) return () => {}
  // Undefined until known, and false until the install has seen the notice: nothing is kept till then.
  const allowed = () => consent.current()?.usage === true
  const capture = createUsageCapture({
    transport: postHogBatchTransport({ url: relayBatchUrl(__WEBUI__), apiKey, keepalive: keepsAlive(__WEBUI__), fetch: options.fetch }),
    allowed,
    installId: () => consent.current()?.installId ?? null,
    version: __APP_VERSION__,
    build: __WEBUI__ ? 'webui' : 'server',
  })
  usage = capture
  const flush = () => void capture.flush()
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') flush()
  }
  // A switch turned off drops what waits at once.
  const unfollow = consent.follow(() => {
    if (!allowed()) flush()
  })
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', flush)
  const timer = setInterval(flush, FLUSH_EVERY_MS)
  return () => {
    unfollow()
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', flush)
    clearInterval(timer)
    if (usage === capture) usage = undefined
  }
}
