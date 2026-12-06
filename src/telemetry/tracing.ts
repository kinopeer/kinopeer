import { eventId, type ErrorBuild, type RoutePage } from '../logic/errorReports'
import {
  TRACES_SAMPLE_RATE,
  browserCall,
  endSpan,
  screenName,
  spanId,
  startSpan,
  traceHeader,
  traceId,
  transactionEnvelopeParts,
  transactionEvent,
  type BrowserServices,
  type SentrySpan,
  type SentryTransaction,
  type TracedTransaction,
} from '../logic/tracing'

/**
 * The browser builds' request tracing (#645): a transaction for each screen the app shows, sampled at
 * `TRACES_SAMPLE_RATE`, with a span for each call the page makes while it's open. Kinopeer's own, not
 * the SDK's `browserTracingIntegration`, whose spans record the page's and each call's URL: a span
 * here gets only what `startSpan` and `endSpan` set (`src/logic/tracing.ts`). In the server build a
 * call to Kinopeer's server carries `sentry-trace`, so the server's spans continue the trace.
 */
export interface TracingDeps {
  build: Exclude<ErrorBuild, 'server'>
  version: string
  dsn: string
  /** Whether error reports may be sent now, and the install ID (`telemetryConsent`), read as each transaction ends. */
  consent: () => { errors: boolean; installId?: string | null } | undefined
  page: RoutePage
  services: BrowserServices
  /** Hands an envelope to the SDK's transport, which sends it through the relay and keeps Sentry's waits. */
  send: (envelope: [ReturnType<typeof transactionEnvelopeParts>[0], [[ReturnType<typeof transactionEnvelopeParts>[1], SentryTransaction]]]) => void
  /** The object whose `fetch` is traced: the page's `globalThis`. */
  target?: { fetch: typeof fetch }
  /** For tests: the sampling, the clock (milliseconds since the epoch) and when the page was opened. */
  random?: () => number
  now?: () => number
  opened?: number
}

/** A screen's transaction ends once no call has been open for this long. */
export const IDLE_MS = 1000
/** And at most this long after it started: a screen that polls never goes idle. */
export const MAX_MS = 10_000

interface Screen extends TracedTransaction {
  open: Set<SentrySpan>
  idle?: ReturnType<typeof setTimeout>
  final?: ReturnType<typeof setTimeout>
}

export interface Tracer {
  /** The app is on `pathname`'s screen: the first starts the page load's transaction, each other path a navigation's. */
  screen: (pathname: string) => void
}

export function startTracing(deps: TracingDeps): Tracer {
  const now = deps.now ?? (() => performance.timeOrigin + performance.now())
  const random = deps.random ?? Math.random
  const target = deps.target ?? globalThis
  let pathname: string | undefined
  let current: Screen | undefined

  const finish = () => {
    const screen = current
    if (!screen) return
    current = undefined
    clearTimeout(screen.idle)
    clearTimeout(screen.final)
    // A call still open goes without its span: it didn't end while the screen was traced.
    const traced: TracedTransaction = { ...screen, end: now(), status: 'ok', spans: screen.spans.filter((span) => !screen.open.has(span)) }
    const consent = deps.consent()
    if (consent?.errors !== true) return
    const event = transactionEvent(traced, { build: deps.build, version: deps.version, installId: consent.installId ?? null, id: eventId() })
    const [header, item] = transactionEnvelopeParts(event, deps.dsn)
    deps.send([header, [[item, event]]])
  }
  const idle = (screen: Screen) => {
    clearTimeout(screen.idle)
    screen.idle = setTimeout(() => screen.open.size === 0 && current === screen && finish(), IDLE_MS)
  }

  const original = target.fetch
  target.fetch = function traced(this: unknown, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const screen = current
    const request = input instanceof Request ? input : undefined
    const call = screen && browserCall(request ? request.url : String(input), deps.page, deps.services)
    if (!screen || !call) return original.call(this, input, init)
    const span = startSpan(screen, { link: call.link, method: (init?.method ?? request?.method ?? 'GET').toUpperCase(), route: call.route }, now())
    screen.spans.push(span)
    screen.open.add(span)
    clearTimeout(screen.idle)
    if (call.link === 'kinopeer') {
      const headers = new Headers(init?.headers ?? request?.headers)
      headers.set('sentry-trace', traceHeader(screen.traceId, span.span_id))
      init = { ...init, headers }
    }
    const ended = (answer: Parameters<typeof endSpan>[2]) => {
      if (!screen.open.delete(span)) return
      endSpan(span, now(), answer)
      idle(screen)
    }
    return original.call(this, input, init).then(
      (response) => (ended({ status: response.status }), response),
      (error: unknown) => {
        const name = error instanceof Error || error instanceof DOMException ? error.name : ''
        ended({ failure: name === 'AbortError' ? 'cancelled' : name === 'TimeoutError' ? 'timeout' : 'other' })
        throw error
      },
    )
  }

  return {
    screen: (next) => {
      if (next === pathname) return
      const first = pathname === undefined
      pathname = next
      finish()
      if (random() >= TRACES_SAMPLE_RATE) return
      const start = first ? (deps.opened ?? performance.timeOrigin) : now()
      const screen: Screen = { traceId: traceId(), spanId: spanId(), op: first ? 'pageload' : 'navigation', name: screenName(next), start, end: start, status: 'ok', spans: [], open: new Set() }
      current = screen
      idle(screen)
      screen.final = setTimeout(() => current === screen && finish(), MAX_MS)
    },
  }
}

let tracer: Tracer | undefined

/** Starts tracing for the page, once: `startErrorReports` calls it once the SDK's client has started. */
export function startPageTracing(deps: TracingDeps): void {
  tracer ??= startTracing(deps)
}

/** The app is on `pathname`'s screen (`ScreenTraces`); nothing while tracing hasn't started. */
export function traceScreen(pathname: string): void {
  tracer?.screen(pathname)
}
