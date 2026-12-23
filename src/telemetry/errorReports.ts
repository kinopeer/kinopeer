import {
  BrowserClient,
  breadcrumbsIntegration,
  captureException,
  dedupeIntegration,
  defaultStackParser,
  getClient,
  globalHandlersIntegration,
  httpContextIntegration,
  linkedErrorsIntegration,
  makeFetchTransport,
  SDK_VERSION,
  setCurrentClient,
  type Breadcrumb,
  type ErrorEvent,
} from '@sentry/react'
import { MAX_CAUSES, environmentOf, pageOf, scrubBreadcrumb, scrubEvent, type ErrorBuild, type RoutePage } from '../logic/errorReports'
import { exampleSdkEvent } from '../logic/exampleErrorReport'
import { QBITTORRENT_BASE, WEBUI_BASE } from '../api/qbittorrent/transport'
import { RELAY_BASE, RELAY_PATHS, SENTRY_DSN, TELEMETRY_RELAY } from '../logic/telemetryConfig'
import { TMDB_API } from '../api/tmdb/direct'
import { startPageTracing, type TracingDeps } from './tracing'

/**
 * The browser builds' error reports (#643), through Sentry's SDK for React: unhandled errors and
 * rejections, and the screens' crashes (`reportRenderError`, from the error boundary). Every event and
 * breadcrumb goes through the scrubber in pure logic (`scrubEvent`, `scrubBreadcrumb`), and only while
 * the error reports switch says so, read for every event, as the install ID is. Sent through the
 * relay: Kinopeer's server for its own build, the relay worker for the WebUI build.
 */
export interface ErrorReportsDeps {
  /**
   * Whether error reports may be sent now, and the install ID (#642) they go with (`telemetryConsent`):
   * undefined while the switch isn't known, when nothing is sent; no install ID sends events without a user.
   */
  consent: () => { errors: boolean; installId?: string | null } | undefined
  /**
   * Has the page learn the switch (`loadTelemetryConsent`), resolving once it has asked: called when
   * an error comes while it isn't known, so reporting adds no request as a screen opens.
   */
  load?: () => Promise<void>
  /** Kinopeer's version, with the commit for an edge build. */
  version: string
  webui: boolean
  /** A build that isn't an official one (`isOfficialBuild`), which reports nothing (#838). */
  silent?: boolean
  /** Kinopeer's Sentry DSN; empty starts nothing. */
  dsn?: string
  /** The page's address, which an event goes under as its route's template. */
  url?: () => string
  /** For tests: the SDK's start (`startClient`), tracing's (`startPageTracing`) and the clock. */
  start?: typeof startClient
  tracing?: (deps: TracingDeps) => void
  now?: () => number
}

/**
 * Starts the SDK's client as Sentry documents for leaving its default integrations out of the build:
 * `init` refers to every one of them, so the build would keep their code though none runs.
 */
export function startClient(options: ConstructorParameters<typeof BrowserClient>[0]): void {
  const client = new BrowserClient(options)
  setCurrentClient(client)
  client.init()
}

/** What the SDK's transport sends, as `@sentry/react` doesn't export its type. */
type Envelope = Parameters<NonNullable<ReturnType<BrowserClient['getTransport']>>['send']>[0]

/** At most this many breadcrumbs go with an event: the last pages and calls before it. */
export const MAX_BREADCRUMBS = 20

/**
 * How long after asking for the switch an error that finds it still unknown (before Kinopeer's sign-in
 * or qBittorrent's login, whose settings answer 401) asks again, so errors in a loop don't ask with each.
 */
export const LOAD_EVERY_MS = 60_000

/** What the started reports scrub every event against, which Settings' example is scrubbed against too. */
let reporting: { page: RoutePage; build: ErrorBuild; version: string; url: () => string } | undefined

/** Starts the SDK, unless there's no DSN yet or it isn't an official build; it sends nothing as it starts, only an event. */
export function startErrorReports(deps: ErrorReportsDeps): void {
  const dsn = deps.dsn ?? SENTRY_DSN
  if (!dsn || deps.silent) return
  const build: ErrorBuild = deps.webui ? 'webui' : 'app'
  const url = deps.url ?? (() => window.location.href)
  // The page the routes are read against, which a single-page app stays on, and Kinopeer's own services
  // the WebUI build calls, whose paths start at their API's: TMDB's, the TMDB proxy's and the relay's.
  const page = pageOf(url(), deps.webui, [TMDB_API, __TMDB_PROXY__, `${TELEMETRY_RELAY}${RELAY_BASE}`])
  reporting = { page, build, version: deps.version, url }
  const now = deps.now ?? Date.now
  let askedAt = -Infinity
  // The page learning the switch, which every error that comes meanwhile waits for.
  let asking: Promise<void> | undefined
  const send = (event: ErrorEvent, consent: ReturnType<ErrorReportsDeps['consent']>, address: string) =>
    consent?.errors === true ? (scrubEvent(event, { url: address, page, build, installId: consent.installId ?? null }) as unknown as ErrorEvent) : null
  ;(deps.start ?? startClient)({
    dsn,
    tunnel: deps.webui ? `${TELEMETRY_RELAY}${RELAY_PATHS.sentry}` : RELAY_PATHS.sentry,
    // What `init` would add; the client resolves the tunnel itself.
    transport: makeFetchTransport,
    stackParser: defaultStackParser,
    release: deps.version,
    environment: environmentOf(deps.version),
    // Only what's listed: no session (a request as each page opens), no console lines or clicks
    // (the page's text: console lines come with `consoleIntegration`, left out), no wrapping of the browser's APIs.
    integrations: [
      globalHandlersIntegration(),
      linkedErrorsIntegration({ limit: MAX_CAUSES }),
      dedupeIntegration(),
      httpContextIntegration(),
      breadcrumbsIntegration({ dom: false, sentry: false, fetch: true, xhr: true, history: true }),
    ],
    // SDK 11's form of `sendDefaultPii: false`: no user fields (with them, Sentry would take the IP
    // address), no cookies, headers but the User-Agent, query parameters or bodies.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: { request: { allow: ['User-Agent'] }, response: false }, urlQueryParams: false, httpBodies: [] },
    // Its outcome counts go as the page is hidden: a request no error asked for.
    sendClientReports: false,
    maxBreadcrumbs: MAX_BREADCRUMBS,
    // The scrubber's objects are new ones of the SDK's fields, which it reads loosely, so it imports nothing.
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb, page) as Breadcrumb | null,
    // The switch as it is now, never a copy: an error that comes while it isn't known waits for the
    // page to learn it, and goes only if it's on then.
    beforeSend: (event) => {
      // The page the error came on, though the person may move on while the switch is asked.
      const address = url()
      const consent = deps.consent()
      if (consent || !deps.load) return send(event, consent, address)
      if (!asking && now() - askedAt >= LOAD_EVERY_MS) {
        askedAt = now()
        asking = deps.load().finally(() => (asking = undefined))
      }
      return asking ? asking.then(() => send(event, deps.consent(), address)) : send(event, consent, address)
    },
  })
  // Request tracing (#645) goes with the error reports, through the client's transport, which keeps Sentry's waits.
  ;(deps.tracing ?? startPageTracing)({
    build,
    version: deps.version,
    dsn,
    consent: deps.consent,
    page,
    services: { tmdb: TMDB_API, tmdbProxy: __TMDB_PROXY__, relay: deps.webui ? `${TELEMETRY_RELAY}${RELAY_BASE}` : RELAY_BASE },
    send: (envelope) => getClient()?.getTransport()?.send(envelope as unknown as Envelope),
  })
}

/**
 * Settings' example error report (#652): a made-up error's event as the SDK would hand it over
 * (`exampleSdkEvent`), scrubbed as `beforeSend` scrubs every event, against the same page, build and
 * address, with the install ID the reports go with now. Undefined where no reports start (no DSN, a
 * build that isn't official).
 */
export function exampleErrorReport(installId: string | null, now = Date.now()): Record<string, unknown> | undefined {
  if (!reporting) return undefined
  const { page, build, version, url } = reporting
  // As the started client names itself: `BrowserClient`'s, not React's, which only its `init` sets.
  const sdk = getClient()?.getOptions()._metadata?.sdk ?? FALLBACK_SDK
  const address = url()
  // The page's own routes: after the `#` in the WebUI build, as a path in the server's.
  const at = (route: string) => (page.webui ? `${page.origin}${page.base}#${route}` : `${page.origin}${route}`)
  const calls = page.webui ? `${page.origin}${page.base}${WEBUI_BASE}` : `${page.origin}${QBITTORRENT_BASE}`
  const event = exampleSdkEvent({
    now,
    eventId: randomHex(16),
    traceId: randomHex(16),
    spanId: randomHex(8),
    parentSpanId: randomHex(8),
    release: version,
    environment: environmentOf(version),
    sdk,
    url: address,
    titleUrl: at('/title/movie/603?q=The%20Matrix'),
    callUrl: `${calls}/torrents/properties?hash=c9a3f0e1d2b4a5968778695a4b3c2d1e0f9a8b7c`,
    // The script this code came in, as the browser loaded it.
    script: new URL(import.meta.url, address).href,
    referrer: document.referrer,
    userAgent: navigator.userAgent,
  })
  const scrubbed = scrubEvent(event, { url: address, page, build, installId })
  // What the SDK adds to every event after `beforeSend`, as it puts it in the envelope (its
  // `_enhanceEventWithSdkInfo`): the client's packages and integrations beside the scrubbed name.
  scrubbed.sdk = { ...(scrubbed.sdk as object), integrations: [...(sdk.integrations ?? [])], packages: [...(sdk.packages ?? [])] }
  return scrubbed
}

/** The client's metadata where none started (the tests' own start): what `BrowserClient` gives. */
const FALLBACK_SDK = { name: 'sentry.javascript.browser', version: SDK_VERSION, integrations: [] as string[], packages: [{ name: 'npm:@sentry/browser', version: SDK_VERSION }] }

/** Random hex digits, `bytes` of them in pairs: `crypto.randomUUID` is only there in a secure context, which a LAN address over plain HTTP isn't. */
function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Reports a screen's crash, which the error boundary caught: the app went on, with its crash screen. */
export function reportRenderError(error: unknown): void {
  captureException(error, { mechanism: { type: 'react', handled: true } })
}
