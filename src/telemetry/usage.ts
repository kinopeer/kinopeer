import { followTelemetryConsent, telemetryConsent } from '../api/settings/telemetry'
import { postHogBatchTransport } from '../logic/posthogBatch'
import { POSTHOG_PROJECT_KEY, RELAY_PATHS, TELEMETRY_RELAY } from '../logic/telemetryConfig'
import { createUsageCapture, type CapturedEvent, type ShownEvent, type UsageCapture } from '../logic/usageCapture'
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
  /** A build that isn't an official one (`isOfficialBuild`), which sends nothing (#838). */
  readonly silent?: boolean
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

let usage: { capture: UsageCapture; allowed: () => boolean; follow: UsageConsentSource['follow'] } | undefined

/** How many usage events Settings shows at most, the newest. */
export const SHOWN_EVENTS = 10

// What the page sent, in memory only, as Settings shows it: the newest events, the heartbeat apart
// (the WebUI build's page sends it), since one a day would soon be pushed out.
let sentEvents: ShownEvent[] = []
let sentHeartbeat: ShownEvent | undefined

function keepSent(batch: readonly CapturedEvent[], sentAt: string): void {
  for (const event of batch) {
    if (event.event === 'heartbeat') sentHeartbeat = { event, sentAt }
    else sentEvents.push({ event, sentAt })
  }
  sentEvents = sentEvents.slice(-SHOWN_EVENTS)
}

/**
 * What the page's usage statistics sent and what waits to go, as Settings shows them (#652): the
 * newest usage events first, those waiting before those sent, and the latest heartbeat the page
 * sent or queued (only the WebUI build's page sends one). Kept in memory only, so a reload starts
 * with none.
 */
export function shownUsage(): { readonly events: readonly ShownEvent[]; readonly heartbeat?: ShownEvent } {
  const waiting = usage?.capture.waiting() ?? []
  const waitingHeartbeat = waiting.findLast((event) => event.event === 'heartbeat')
  const events = [
    ...waiting
      .filter((event) => event.event !== 'heartbeat')
      .reverse()
      .map((event) => ({ event })),
    ...sentEvents.toReversed(),
  ].slice(0, SHOWN_EVENTS)
  const heartbeat = waitingHeartbeat ? { event: waitingHeartbeat } : sentHeartbeat
  return { events, ...(heartbeat && { heartbeat }) }
}

/** The event as the page's capture would queue it now, without queuing it (`UsageCapture.preview`); undefined before `startUsageStatistics`, or without a project key. */
export function previewUsage<E extends UsageEventName>(event: E, properties: UsageProperties<E>): CapturedEvent | undefined {
  return usage?.capture.preview(event, properties)
}

/** Whether the page's usage statistics started: none in a build that isn't official or without a project key. */
export function usageStarted(): boolean {
  return usage !== undefined
}

/** Forgets what the page sent, for tests. */
export function forgetShownUsage(): void {
  sentEvents = []
  sentHeartbeat = undefined
}

/** Queues the event with the page's others; whether it did (`UsageCapture.capture`), never before `startUsageStatistics`, or without a project key. */
export function captureUsage<E extends UsageEventName>(event: E, properties: UsageProperties<E>): boolean {
  return usage?.capture.capture(event, properties) ?? false
}

/** Whether an event captured now would be queued: the page's statistics started and allowed. */
export function usageAllowed(): boolean {
  return usage?.allowed() ?? false
}

/**
 * Calls `listener` on each change of the consent `usageAllowed` reads; gives back the unsubscribe. Never
 * called where the page's statistics didn't start.
 */
export function followUsageAllowed(listener: () => void): () => void {
  return usage?.follow(listener) ?? (() => {})
}

/**
 * Starts the page's usage statistics; gives back the stop, after which nothing is sent. One start
 * runs at a time (`main.tsx` starts it once): a later start takes `captureUsage` over from an earlier one.
 */
export function startUsageStatistics(options: UsageStatisticsOptions = {}): () => void {
  const { consent = SETTINGS_CONSENT } = options
  const apiKey = options.apiKey ?? POSTHOG_PROJECT_KEY
  // Without a key (a fork that empties it) there's nothing to send to.
  if (!apiKey || options.silent) return () => {}
  // Undefined until known, and false until the install has seen the notice: nothing is kept till then.
  const allowed = () => consent.current()?.usage === true
  const capture = createUsageCapture({
    // The batch sent as the page closes outlives it (`keepalive`): closing a tab ends the page's
    // other requests. As plain text it needs no CORS preflight in the WebUI build, whose relay is
    // on another origin, and a page on a public origin can send too. Not through `fetchKinopeer`:
    // a background send mustn't reload the page for a proxy's sign-in, so a redirect (the proxy's
    // cookie lapsed) gives the batch up.
    transport: postHogBatchTransport({ url: relayBatchUrl(__WEBUI__), apiKey, keepalive: true, plainText: true, redirect: 'manual', fetch: options.fetch }),
    allowed,
    installId: () => consent.current()?.installId ?? null,
    version: __APP_VERSION__,
    build: __WEBUI__ ? 'webui' : 'server',
    onSend: keepSent,
  })
  const started = { capture, allowed, follow: consent.follow }
  usage = started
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
    // Only its own: a stop of an earlier start mustn't silence a later one.
    if (usage === started) usage = undefined
    unfollow()
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', flush)
    clearInterval(timer)
  }
}
